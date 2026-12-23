import * as React from 'react'
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { TimeField } from '../../components/ui/TimeField'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Textarea } from '../../components/ui/input'
import {
  ApiError,
  type TripParticipantItem,
  type TripSummary,
  type UserProfile,
  parseTripInput,
  transcribeTripAudio,
} from '../../lib/api-client'
import {
  type CandidateDraft,
  MAX_AUDIO_BYTES,
  MAX_RECORDING_SECONDS,
  MAX_TEXT_LENGTH,
  type MicSessionTracker,
  type SupportedParseMimeType,
  appendTranscribedText,
  canSaveDrafts,
  createCandidateDrafts,
  extractPastedImageFile,
  formatCandidateSummaryMeta,
  formatMicrophoneErrorMessage,
  formatParseErrorMessage,
  formatRecordingDuration,
  formatTranscribeErrorMessage,
  getPendingSaveDrafts,
  hasDraftIssue,
  isDraftExpanded,
  pickSupportedRecordingMimeType,
  prepareParseImage,
  requestMicrophoneStreamWithGuard,
  resolveRecordingMimeType,
  saveCandidateDraft,
  saveSelectedDraftsSequentially,
  validateCandidateDraft,
} from '../../lib/parse-helpers'
import { formatLongDateWithWeekday, getWeekdayLabel } from '../../lib/format-date'
import { cn } from '../../lib/utils'

export interface VoiceInputSheetProps {
  open: boolean
  onClose: () => void
  trip: TripSummary
  participants: TripParticipantItem[]
  currentUser: UserProfile | null
  onSaved: () => Promise<void> | void
}

const KIND_META: Record<
  CandidateDraft['kind'],
  { label: string; variant: 'accent' | 'warn' | 'success' }
> = {
  itinerary: { label: '일정', variant: 'accent' },
  booking: { label: '예약', variant: 'warn' },
  expense: { label: '지출', variant: 'success' },
}

export function VoiceInputSheet({
  open,
  onClose,
  trip,
  participants,
  currentUser,
  onSaved,
}: VoiceInputSheetProps) {
  const { timeFormat } = useTimeFormat()
  const [text, setText] = React.useState('')
  const [attachedImage, setAttachedImage] = React.useState<{
    mimeType: SupportedParseMimeType
    base64: string
    previewUrl: string
  } | null>(null)
  const [preparingImage, setPreparingImage] = React.useState(false)

  const [parsing, setParsing] = React.useState(false)
  const [parseError, setParseError] = React.useState<string | null>(null)
  const [recording, setRecording] = React.useState(false)
  const [recordingSeconds, setRecordingSeconds] = React.useState(0)
  const [transcribing, setTranscribing] = React.useState(false)
  const [voiceError, setVoiceError] = React.useState<string | null>(null)
  const [drafts, setDrafts] = React.useState<CandidateDraft[] | null>(null)
  const [manuallyExpandedId, setManuallyExpandedId] = React.useState<string | null>(null)
  const [savingAll, setSavingAll] = React.useState(false)

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const micTrackerRef = React.useRef<MicSessionTracker>({ isOpen: open, sessionId: 0 })
  micTrackerRef.current.isOpen = open
  const requestingMicRef = React.useRef(false)
  const mediaStreamRef = React.useRef<MediaStream | null>(null)
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null)
  const audioChunksRef = React.useRef<Blob[]>([])
  const recordingTimerRef = React.useRef<number | null>(null)
  const maxDurationTimerRef = React.useRef<number | null>(null)
  const discardRecordingRef = React.useRef(false)
  const transcribeAbortRef = React.useRef<AbortController | null>(null)
  const chosenMimeTypeRef = React.useRef<string | null>(null)

  const clearRecordingTimers = React.useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = null
    }
    if (maxDurationTimerRef.current !== null) {
      window.clearTimeout(maxDurationTimerRef.current)
      maxDurationTimerRef.current = null
    }
  }, [])

  const stopMediaTracks = React.useCallback(() => {
    const stream = mediaStreamRef.current
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
      mediaStreamRef.current = null
    }
  }, [])

  const cleanupVoice = React.useCallback(
    (discard = true) => {
      micTrackerRef.current.sessionId += 1
      requestingMicRef.current = false
      discardRecordingRef.current = discard
      clearRecordingTimers()
      const recorder = mediaRecorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          // Ignore stop errors during cleanup
        }
      }
      mediaRecorderRef.current = null
      stopMediaTracks()
      audioChunksRef.current = []
      transcribeAbortRef.current?.abort()
      transcribeAbortRef.current = null
      setRecording(false)
      setRecordingSeconds(0)
      setTranscribing(false)
    },
    [clearRecordingTimers, stopMediaTracks],
  )

  const clearAttachedImage = React.useCallback(() => {
    setAttachedImage((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [])

  // 시트를 닫으면 원문/이미지/후보/음성 상태를 모두 폐기 및 마이크 트랙 해제 (개인정보 보호)
  React.useEffect(() => {
    if (!open) {
      micTrackerRef.current.isOpen = false
      abortRef.current?.abort()
      abortRef.current = null
      cleanupVoice(true)
      setVoiceError(null)
      setText('')
      clearAttachedImage()
      setPreparingImage(false)
      setParsing(false)
      setParseError(null)
      setDrafts(null)
      setManuallyExpandedId(null)
      setSavingAll(false)
    } else {
      micTrackerRef.current.isOpen = true
      micTrackerRef.current.sessionId += 1
    }
  }, [open, clearAttachedImage, cleanupVoice])

  React.useEffect(() => {
    if (open && drafts === null) {
      textareaRef.current?.focus()
    }
  }, [open, drafts])

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort()
      cleanupVoice(true)
    }
  }, [cleanupVoice])

  const remainingChars = Math.max(0, MAX_TEXT_LENGTH - text.length)
  const pendingDrafts = React.useMemo(
    () => (drafts ? getPendingSaveDrafts(drafts) : []),
    [drafts],
  )
  const savedCount = React.useMemo(
    () => (drafts ? drafts.filter((d) => d.saveStatus === 'saved').length : 0),
    [drafts],
  )
  const failedCount = React.useMemo(
    () => (drafts ? drafts.filter((d) => d.saveStatus === 'failed').length : 0),
    [drafts],
  )
  const saveEnabled = React.useMemo(
    () => (drafts ? !savingAll && canSaveDrafts(drafts) : false),
    [drafts, savingAll],
  )

  const attachImageFile = React.useCallback(async (file: File) => {
    setPreparingImage(true)
    setParseError(null)
    try {
      const prepared = await prepareParseImage(file)
      setAttachedImage((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
        return prepared
      })
    } catch (err) {
      setParseError(
        err instanceof ApiError
          ? err.message
          : '사진을 준비하지 못했습니다. 다른 사진을 선택하거나 직접 입력해 주세요.',
      )
    } finally {
      setPreparingImage(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }, [])

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await attachImageFile(file)
  }

  function handlePaste(e: React.ClipboardEvent) {
    if (parsing || preparingImage) return
    const imageFile = extractPastedImageFile(e.clipboardData)
    if (!imageFile) return
    e.preventDefault()
    void attachImageFile(imageFile)
  }

  async function handleParse(e: React.FormEvent) {
    e.preventDefault()
    if (parsing || preparingImage) return
    if (!attachedImage && !text.trim()) return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setParsing(true)
    setParseError(null)

    try {
      const payload = attachedImage
        ? {
            type: 'image' as const,
            mimeType: attachedImage.mimeType,
            base64: attachedImage.base64,
          }
        : {
            type: 'text' as const,
            text: text.trim().slice(0, MAX_TEXT_LENGTH),
          }

      const res = await parseTripInput(trip.id, payload, controller.signal)
      setDrafts(createCandidateDrafts(res.candidates))
      setManuallyExpandedId(null)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      if (err instanceof Error && err.name === 'AbortError') {
        return
      }
      setParseError(formatParseErrorMessage(err))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      setParsing(false)
    }
  }

  function handleCancelParse() {
    abortRef.current?.abort()
    abortRef.current = null
    setParsing(false)
  }

  function handleCancelTranscribe() {
    transcribeAbortRef.current?.abort()
    transcribeAbortRef.current = null
    setTranscribing(false)
  }

  async function transcribeRecordedBlob(blob: Blob, mimeType: string) {
    transcribeAbortRef.current?.abort()
    const controller = new AbortController()
    transcribeAbortRef.current = controller
    setTranscribing(true)
    setVoiceError(null)

    try {
      const res = await transcribeTripAudio(trip.id, blob, mimeType, controller.signal)
      if (!micTrackerRef.current.isOpen || controller.signal.aborted) return
      const trimmed = res.text.trim()
      if (!trimmed) {
        setVoiceError('인식된 음성이 없어요. 다시 말하거나 키보드로 입력해 주세요.')
        return
      }
      setText((prev) => appendTranscribedText(prev, trimmed, MAX_TEXT_LENGTH))
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (err instanceof Error && err.name === 'AbortError') return
      if (!micTrackerRef.current.isOpen || controller.signal.aborted) return
      setVoiceError(formatTranscribeErrorMessage(err))
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null
      }
      setTranscribing(false)
    }
  }

  function stopRecording() {
    clearRecordingTimers()
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
        return
      } catch {
        // Fall through to track cleanup
      }
    }
    mediaRecorderRef.current = null
    stopMediaTracks()
    setRecording(false)
    setRecordingSeconds(0)
  }

  async function startRecording() {
    if (parsing || preparingImage || transcribing || recording || requestingMicRef.current) return
    setVoiceError(null)

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setVoiceError('이 브라우저에서는 음성 녹음을 지원하지 않아요. 키보드로 입력해 주세요.')
      return
    }

    requestingMicRef.current = true
    const requestSessionId = ++micTrackerRef.current.sessionId

    try {
      const stream = await requestMicrophoneStreamWithGuard(
        () => navigator.mediaDevices.getUserMedia({ audio: true }),
        micTrackerRef.current,
        requestSessionId,
      )
      if (micTrackerRef.current.sessionId === requestSessionId) {
        requestingMicRef.current = false
      }
      if (!stream) return
      mediaStreamRef.current = stream

      const preferredMime = pickSupportedRecordingMimeType((m) =>
        MediaRecorder.isTypeSupported(m),
      )
      chosenMimeTypeRef.current = preferredMime
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream)

      mediaRecorderRef.current = recorder
      audioChunksRef.current = []
      discardRecordingRef.current = false

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data)
        }
      }

      recorder.onerror = () => {
        cleanupVoice(true)
        setVoiceError('녹음 중 문제가 발생했어요. 다시 시도하거나 키보드로 입력해 주세요.')
      }

      recorder.onstop = () => {
        clearRecordingTimers()
        stopMediaTracks()
        mediaRecorderRef.current = null
        setRecording(false)
        setRecordingSeconds(0)

        const chunks = audioChunksRef.current
        audioChunksRef.current = []
        if (
          discardRecordingRef.current ||
          !micTrackerRef.current.isOpen ||
          micTrackerRef.current.sessionId !== requestSessionId
        ) {
          return
        }

        const resolvedMime = resolveRecordingMimeType(
          recorder.mimeType,
          chosenMimeTypeRef.current,
          chunks[0]?.type,
        )
        if (!resolvedMime) {
          setVoiceError('이 브라우저의 녹음 형식을 지원하지 않아요. 키보드로 입력해 주세요.')
          return
        }

        const blob = new Blob(chunks, { type: resolvedMime })
        if (blob.size === 0) {
          setVoiceError('녹음된 소리가 없어요. 다시 시도하거나 키보드로 입력해 주세요.')
          return
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setVoiceError(
            '녹음 파일이 2MB를 넘어 처리할 수 없어요. 짧게 녹음하거나 키보드로 입력해 주세요.',
          )
          return
        }

        void transcribeRecordedBlob(blob, resolvedMime)
      }

      recorder.start()
      const startedAt = Date.now()
      setRecording(true)
      setRecordingSeconds(0)

      recordingTimerRef.current = window.setInterval(() => {
        const elapsed = Math.min(
          MAX_RECORDING_SECONDS,
          Math.floor((Date.now() - startedAt) / 1000),
        )
        setRecordingSeconds(elapsed)
      }, 250)

      maxDurationTimerRef.current = window.setTimeout(() => {
        stopRecording()
      }, MAX_RECORDING_SECONDS * 1000)
    } catch (err) {
      if (micTrackerRef.current.sessionId === requestSessionId) {
        requestingMicRef.current = false
      } else {
        return
      }
      stopMediaTracks()
      clearRecordingTimers()
      mediaRecorderRef.current = null
      setRecording(false)
      setRecordingSeconds(0)
      if (!micTrackerRef.current.isOpen) return
      setVoiceError(formatMicrophoneErrorMessage(err))
    }
  }

  function handleToggleRecording() {
    if (recording) {
      stopRecording()
    } else {
      void startRecording()
    }
  }

  function updateDraft(id: string, patch: Partial<CandidateDraft>) {
    setDrafts((prev) =>
      prev
        ? prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  ...patch,
                  saveStatus: d.saveStatus === 'failed' ? 'idle' : d.saveStatus,
                  saveError: d.saveStatus === 'failed' ? null : d.saveError,
                }
              : d,
          )
        : prev,
    )
  }

  function handleToggleExpand(id: string) {
    setManuallyExpandedId((prev) => (prev === id ? null : id))
  }

  async function handleSaveSelected() {
    if (!drafts || savingAll || !canSaveDrafts(drafts)) return
    setSavingAll(true)
    try {
      const result = await saveSelectedDraftsSequentially(
        drafts,
        (draft) =>
          saveCandidateDraft(draft, {
            trip,
            participants,
            currentUserId: currentUser?.id ?? null,
          }),
        (updated) => setDrafts(updated),
      )

      if (result.savedCount > 0) {
        await onSaved()
      }

      if (result.failedCount === 0 && result.savedCount > 0) {
        onClose()
      }
    } finally {
      setSavingAll(false)
    }
  }

  const canSubmitParse =
    !parsing &&
    !preparingImage &&
    !recording &&
    !transcribing &&
    (Boolean(attachedImage) || text.trim().length > 0)

  return (
    <BottomSheet open={open} onClose={onClose} title="AI 입력">
      {drafts === null ? (
        <form onSubmit={handleParse} onPaste={handlePaste} className="space-y-4">
          <p className="text-sm text-text-secondary">
            예약 문자나 메모를 붙여넣고, 캡처 이미지를 올리거나 마이크 버튼으로 말하면 AI가 일정·예약·지출로 정리해 드려요.
          </p>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-inline">
              <label
                htmlFor="ai-parse-textarea"
                className="text-sm font-bold text-text"
              >
                붙여넣기 · 말하기 · 캡처 입력
              </label>
              <span
                className={cn(
                  'text-xs font-semibold tabular-nums',
                  remainingChars < 200 ? 'text-warn' : 'text-muted',
                )}
              >
                {text.length.toLocaleString('ko-KR')} / {MAX_TEXT_LENGTH.toLocaleString('ko-KR')}자
              </span>
            </div>
            <Textarea
              ref={textareaRef}
              id="ai-parse-textarea"
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT_LENGTH))}
              maxLength={MAX_TEXT_LENGTH}
              rows={5}
              disabled={parsing}
              placeholder="예약 문자·메모 붙여넣기, 마이크 버튼으로 말하기, 또는 캡처 이미지 붙여넣기"
            />
            <p className="mt-1 text-xs text-text-secondary">
              음성 녹음은 최대 60초까지 지원되며, 변환된 글은 입력칸 뒤에 이어 붙어요.
            </p>
          </div>

          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
              aria-label="캡처 이미지 파일 선택"
            />
            <div className="flex flex-wrap items-center gap-inline">
              <Button
                type="button"
                variant={recording ? 'danger' : 'secondary'}
                onClick={handleToggleRecording}
                disabled={parsing || preparingImage || transcribing}
                aria-pressed={recording}
              >
                {recording ? (
                  <>
                    <Square className="h-4 w-4" aria-hidden="true" />
                    <span>녹음 종료</span>
                    <span className="tabular-nums text-xs opacity-90">
                      {formatRecordingDuration(recordingSeconds)} / 01:00
                    </span>
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    <span>{transcribing ? '변환 중...' : '음성 녹음'}</span>
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing || preparingImage || recording || transcribing}
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                {preparingImage ? '이미지 준비 중...' : '캡처 이미지 선택'}
              </Button>
              {attachedImage && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={clearAttachedImage}
                  disabled={parsing || recording || transcribing}
                  className="text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  이미지 제거
                </Button>
              )}
            </div>

            {recording && (
              <div
                role="status"
                aria-live="off"
                className="flex items-center justify-between gap-inline rounded-control border-stroke border-danger-border bg-danger-soft px-3 py-2 text-xs font-semibold text-danger"
              >
                <div className="flex min-w-0 items-center gap-inline">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full bg-danger animate-pulse"
                    aria-hidden="true"
                  />
                  <span className="truncate">녹음 중 · 다시 누르면 종료</span>
                </div>
                <span className="shrink-0 tabular-nums font-bold">
                  {formatRecordingDuration(recordingSeconds)} / 01:00
                </span>
              </div>
            )}

            {transcribing && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-inline rounded-container border-stroke border-accent-border bg-accent-soft p-3"
              >
                <div className="flex items-center gap-inline text-sm font-bold text-accent">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>음성을 글로 옮기고 있어요...</span>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={handleCancelTranscribe}>
                  취소
                </Button>
              </div>
            )}

            {voiceError && (
              <div
                role="alert"
                className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{voiceError}</span>
              </div>
            )}

            {attachedImage && (
              <div className="flex items-center gap-stack rounded-container border-stroke border-line bg-surface-subtle p-2.5">
                <img
                  src={attachedImage.previewUrl}
                  alt="첨부한 캡처 이미지 미리보기"
                  className="h-14 w-14 shrink-0 rounded-control object-cover border-stroke border-line"
                />
                <div className="min-w-0 text-sm">
                  <p className="font-bold text-text">캡처 이미지가 첨부되었어요</p>
                  <p className="text-xs text-text-secondary">
                    이 이미지를 분석해 일정·예약·지출 후보를 정리해요.
                  </p>
                </div>
              </div>
            )}
          </div>

          {parsing && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2.5 rounded-container border-stroke border-accent-border bg-accent-soft p-3.5"
            >
              <div className="flex items-center justify-between gap-inline">
                <div className="flex items-center gap-inline text-sm font-bold text-accent">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>AI가 내용을 정리하고 있어요...</span>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={handleCancelParse}>
                  취소
                </Button>
              </div>
              <div className="space-y-1.5" aria-hidden="true">
                <div className="h-3 w-3/4 animate-pulse rounded-control bg-line-strong" />
                <div className="h-3 w-1/2 animate-pulse rounded-control bg-line-strong" />
              </div>
            </div>
          )}

          {parseError && (
            <div
              role="alert"
              className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{parseError}</span>
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-section-x border-t-stroke border-line bg-surface px-section-x pt-3 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
            <Button type="submit" size="lg" className="w-full" disabled={!canSubmitParse}>
              <Sparkles className="h-5 w-5" aria-hidden="true" />
              {parsing
                ? 'AI 정리 중...'
                : attachedImage
                  ? '캡처로 AI 입력'
                  : 'AI로 정리하기'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-inline">
            <div className="flex items-center gap-inline">
              <h3 className="text-base font-extrabold text-text">이렇게 정리했어요</h3>
              <Badge variant="accent">{drafts.length}건</Badge>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingAll}
              onClick={() => {
                setDrafts(null)
                setManuallyExpandedId(null)
                setVoiceError(null)
              }}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              다시 입력
            </Button>
          </div>

          {drafts.length === 0 ? (
            <div className="rounded-container border-stroke border-line bg-surface-subtle p-4 text-sm text-text-secondary">
              추출된 일정·예약·지출 항목이 없어요. 내용을 조금 더 구체적으로 적거나 직접 입력을 이용해 주세요.
            </div>
          ) : (
            <>
              <p className="text-xs text-text-secondary">
                항목을 누르면 수정할 수 있어요. 확인이 필요한 항목은 자동으로 펼쳐집니다.
              </p>
              <ul className="divide-stroke overflow-hidden rounded-container border-stroke border-line bg-surface">
                {drafts.map((draft) => {
                  const meta = KIND_META[draft.kind]
                  const validationError = draft.selected ? validateCandidateDraft(draft) : null
                  const hasIssue = hasDraftIssue(draft)
                  const expanded = isDraftExpanded(draft, manuallyExpandedId)
                  const isLocked = draft.saveStatus === 'saved' || savingAll
                  const summaryMeta = formatCandidateSummaryMeta(draft, timeFormat)

                  return (
                    <li
                      key={draft.id}
                      className={cn(
                        'transition-colors',
                        draft.saveStatus === 'saved'
                          ? 'bg-success-soft/50'
                          : hasIssue
                            ? 'bg-danger-soft/40'
                            : draft.selected
                              ? 'bg-surface'
                              : 'bg-surface-subtle opacity-75',
                      )}
                    >
                      <div className="flex items-start gap-1.5 p-3">
                        <label className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            disabled={isLocked}
                            onChange={(e) =>
                              updateDraft(draft.id, { selected: e.target.checked })
                            }
                            className="h-5 w-5 rounded-control accent-accent-solid"
                            aria-label={`${draft.title || '항목'} 포함 선택`}
                          />
                        </label>

                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => handleToggleExpand(draft.id)}
                          aria-expanded={expanded}
                          aria-label={`${draft.title || '항목'} 상세 ${expanded ? '접기' : '편집 펼치기'}`}
                          className="flex min-h-[44px] min-w-0 flex-1 items-start justify-between gap-inline py-1 text-left cursor-pointer disabled:cursor-default"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              {draft.saveStatus === 'saved' && (
                                <Badge variant="success">
                                  <Check className="mr-1 h-3 w-3" aria-hidden="true" />
                                  저장됨
                                </Badge>
                              )}
                              {draft.saveStatus === 'saving' && (
                                <Badge variant="accent">
                                  <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />
                                  저장 중
                                </Badge>
                              )}
                              {hasIssue && draft.saveStatus !== 'saving' && (
                                <span className="inline-flex items-center gap-1 text-xs font-bold text-danger">
                                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  {draft.saveStatus === 'failed' ? '저장 실패' : '확인 필요'}
                                </span>
                              )}
                            </div>

                            <p className="truncate text-base font-extrabold text-text">
                              {draft.title.trim() || '제목 입력 필요'}
                            </p>

                            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-text-secondary tabular-nums">
                              {summaryMeta.map((item, idx) => {
                                const dateText = draft.date.trim()
                                const weekday = idx === 0 ? getWeekdayLabel(dateText) : null
                                const display =
                                  weekday && dateText && item.startsWith(dateText)
                                    ? `${dateText}(${weekday})${item.slice(dateText.length)}`
                                    : item
                                return <span key={idx}>{display}</span>
                              })}
                            </p>
                          </div>

                          {!isLocked && (
                            <span className="mt-1 inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-accent">
                              {expanded ? (
                                <>
                                  접기
                                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                                </>
                              ) : (
                                <>
                                  편집
                                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                </>
                              )}
                            </span>
                          )}
                        </button>
                      </div>

                      {expanded && (
                        <div className="space-y-2.5 border-t-stroke border-line px-3.5 pt-3 pb-3.5">
                          <div>
                            <label className="mb-1 block text-xs font-bold text-text-secondary">
                              제목 *
                            </label>
                            <Input
                              value={draft.title}
                              disabled={isLocked}
                              onChange={(e) => updateDraft(draft.id, { title: e.target.value })}
                              placeholder="제목을 입력해 주세요"
                              aria-label="항목 제목"
                            />
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-xs font-bold text-text-secondary">
                                날짜
                              </label>
                              <Input
                                type="date"
                                value={draft.date}
                                disabled={isLocked}
                                onChange={(e) => updateDraft(draft.id, { date: e.target.value })}
                                aria-label="날짜"
                              />
                              {draft.date && getWeekdayLabel(draft.date) && (
                                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                                  {formatLongDateWithWeekday(draft.date)}
                                </p>
                              )}
                            </div>

                            {(draft.kind === 'itinerary' || draft.kind === 'booking') && (
                              <div>
                                <label className="mb-1 block text-xs font-bold text-text-secondary">
                                  시간
                                </label>
                                <TimeField
                                  value={draft.startTime}
                                  disabled={isLocked}
                                  onChange={(startTime) => updateDraft(draft.id, { startTime })}
                                  ariaLabel="시간"
                                />
                              </div>
                            )}
                          </div>

                          {(draft.kind === 'booking' || draft.kind === 'expense') && (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-xs font-bold text-text-secondary">
                                  금액{draft.kind === 'expense' ? ' *' : ''}
                                </label>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={draft.amount}
                                  disabled={isLocked}
                                  onChange={(e) =>
                                    updateDraft(draft.id, { amount: e.target.value })
                                  }
                                  placeholder="비어 있음"
                                  aria-label="금액"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-bold text-text-secondary">
                                  통화{draft.kind === 'expense' ? ' *' : ''}
                                </label>
                                <Input
                                  value={draft.currency}
                                  maxLength={3}
                                  disabled={isLocked}
                                  onChange={(e) =>
                                    updateDraft(draft.id, {
                                      currency: e.target.value.toUpperCase(),
                                    })
                                  }
                                  placeholder="KRW"
                                  aria-label="통화"
                                />
                              </div>
                            </div>
                          )}

                          {draft.kind === 'itinerary' && (
                            <div>
                              <label className="mb-1 block text-xs font-bold text-text-secondary">
                                장소
                              </label>
                              <Input
                                value={draft.placeName}
                                disabled={isLocked}
                                onChange={(e) =>
                                  updateDraft(draft.id, { placeName: e.target.value })
                                }
                                placeholder="비어 있음"
                                aria-label="장소"
                              />
                            </div>
                          )}

                          {draft.kind === 'booking' && (
                            <div>
                              <label className="mb-1 block text-xs font-bold text-text-secondary">
                                예약번호
                              </label>
                              <Input
                                value={draft.confirmationNo}
                                disabled={isLocked}
                                onChange={(e) =>
                                  updateDraft(draft.id, { confirmationNo: e.target.value })
                                }
                                placeholder="비어 있음"
                                aria-label="예약번호"
                              />
                            </div>
                          )}

                          {(draft.kind === 'itinerary' || draft.kind === 'booking') && (
                            <div>
                              <label className="mb-1 block text-xs font-bold text-text-secondary">
                                메모
                              </label>
                              <Input
                                value={draft.memo}
                                disabled={isLocked}
                                onChange={(e) => updateDraft(draft.id, { memo: e.target.value })}
                                placeholder="비어 있음"
                                aria-label="메모"
                              />
                            </div>
                          )}

                          {validationError && (
                            <p className="text-xs font-semibold text-danger">
                              {validationError}
                            </p>
                          )}

                          {draft.saveStatus === 'failed' && draft.saveError && (
                            <p className="text-xs font-semibold text-danger">
                              저장 오류: {draft.saveError}
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          )}

          {failedCount > 0 && (
            <div
              role="alert"
              className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              {savedCount}개 저장 완료 · {failedCount}개 저장에 실패했습니다. 실패한 항목을 확인한 뒤 다시 저장해 주세요.
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-section-x border-t-stroke border-line bg-surface px-section-x pt-3 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
            <Button
              type="button"
              size="lg"
              className="w-full"
              disabled={!saveEnabled}
              onClick={handleSaveSelected}
            >
              {savingAll
                ? '저장 중...'
                : failedCount > 0
                  ? `실패한 ${pendingDrafts.length}개 다시 저장`
                  : `${pendingDrafts.length}개 한 번에 저장`}
            </Button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
