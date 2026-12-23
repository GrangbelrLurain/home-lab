import { splitEvenly } from '../../core/lib/settlement'
import { formatTime, type TimeFormat } from '../../core/lib/time-format'
import {
  MAX_IMAGE_BYTES,
  MAX_TEXT_LENGTH,
  type Candidate,
} from '../../server/services/parse/types'
import {
  type AllowedAudioMimeType,
  MAX_AUDIO_BYTES,
  normalizeAudioMimeType,
} from '../../server/services/transcribe/types'
import {
  ApiError,
  type BookingItem,
  type TripParticipantItem,
  type TripSummary,
  createBooking,
  createExpense,
  createItineraryItem,
} from './api-client'
import { compressImage } from './image-compress'
import { computeTripDays, formatCurrency } from './trip-helpers'

export { MAX_AUDIO_BYTES, MAX_IMAGE_BYTES, MAX_TEXT_LENGTH }

export const MAX_RECORDING_SECONDS = 60

export const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/wav',
] as const

export const MAX_PARSE_BASE64_LENGTH = 2_200_000

export type CandidateSaveStatus = 'idle' | 'saving' | 'saved' | 'failed'

export interface CandidateDraft {
  id: string
  kind: Candidate['kind']
  selected: boolean
  title: string
  date: string
  startTime: string
  amount: string
  currency: string
  placeName: string
  confirmationNo: string
  memo: string
  saveStatus: CandidateSaveStatus
  saveError: string | null
}

export function createCandidateDrafts(candidates: Candidate[]): CandidateDraft[] {
  return candidates.map((c, idx) => {
    const id = `cand-${idx}-${Date.now()}`
    if (c.kind === 'itinerary') {
      return {
        id,
        kind: 'itinerary',
        selected: true,
        title: c.title,
        date: c.date ?? '',
        startTime: c.startTime ?? '',
        amount: '',
        currency: '',
        placeName: c.placeName ?? '',
        confirmationNo: '',
        memo: c.memo ?? '',
        saveStatus: 'idle',
        saveError: null,
      }
    }
    if (c.kind === 'booking') {
      return {
        id,
        kind: 'booking',
        selected: true,
        title: c.title,
        date: c.date ?? '',
        startTime: c.startTime ?? '',
        amount: c.amount != null ? String(c.amount) : '',
        currency: c.currency ?? '',
        placeName: '',
        confirmationNo: c.confirmationNo ?? '',
        memo: c.memo ?? '',
        saveStatus: 'idle',
        saveError: null,
      }
    }
    return {
      id,
      kind: 'expense',
      selected: true,
      title: c.title,
      date: c.date ?? '',
      startTime: '',
      amount: String(c.amount),
      currency: c.currency,
      placeName: '',
      confirmationNo: '',
      memo: '',
      saveStatus: 'idle',
      saveError: null,
    }
  })
}

export function validateCandidateDraft(draft: CandidateDraft): string | null {
  if (!draft.title.trim()) {
    return '제목을 입력해 주세요.'
  }
  if (draft.date && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
    return '날짜 형식이 올바르지 않습니다. (YYYY-MM-DD)'
  }
  if (
    (draft.kind === 'itinerary' || draft.kind === 'booking') &&
    draft.startTime &&
    !/^\d{2}:\d{2}$/.test(draft.startTime)
  ) {
    return '시간 형식이 올바르지 않습니다. (HH:MM)'
  }
  if (draft.kind === 'expense') {
    const raw = draft.amount.trim()
    const num = Number(raw)
    if (!raw || !Number.isFinite(num) || !Number.isInteger(num) || num <= 0) {
      return '금액은 1 이상의 정수로 입력해 주세요.'
    }
    if (draft.currency.trim().length !== 3) {
      return '통화 코드 3자리(예: KRW)를 입력해 주세요.'
    }
  }
  if (draft.kind === 'booking') {
    const rawAmount = draft.amount.trim()
    if (rawAmount) {
      const num = Number(rawAmount)
      if (!Number.isFinite(num) || num < 0) {
        return '금액은 0 이상의 숫자여야 합니다.'
      }
    }
    const rawCurrency = draft.currency.trim()
    if (rawCurrency && rawCurrency.length !== 3) {
      return '통화 코드는 3자리(예: KRW)여야 합니다.'
    }
  }
  return null
}

export function hasDraftIssue(draft: CandidateDraft): boolean {
  if (draft.saveStatus === 'failed') return true
  return draft.selected && validateCandidateDraft(draft) !== null
}

export function isDraftExpanded(
  draft: CandidateDraft,
  manuallyExpandedId: string | null,
): boolean {
  if (draft.saveStatus === 'saved') return false
  if (hasDraftIssue(draft)) return true
  return manuallyExpandedId === draft.id
}

export function formatCandidateSummaryMeta(
  draft: CandidateDraft,
  timeFormat: TimeFormat = '24h',
): string[] {
  const parts: string[] = []
  const dateText = draft.date.trim()
  const timeText = formatTime(draft.startTime.trim(), timeFormat)
  if (dateText && timeText) {
    parts.push(`${dateText} ${timeText}`)
  } else if (dateText) {
    parts.push(dateText)
  } else if (timeText) {
    parts.push(timeText)
  } else {
    parts.push('날짜 미정')
  }

  const rawAmount = draft.amount.trim()
  if (rawAmount) {
    const num = Number(rawAmount)
    const currency = draft.currency.trim().toUpperCase() || 'KRW'
    parts.push(
      Number.isFinite(num)
        ? formatCurrency(num, currency)
        : `${rawAmount} ${currency}`.trim(),
    )
  } else if (draft.kind === 'expense') {
    parts.push('금액 입력 필요')
  }

  if (draft.kind === 'itinerary' && draft.placeName.trim()) {
    parts.push(draft.placeName.trim())
  }
  if (draft.kind === 'booking' && draft.confirmationNo.trim()) {
    parts.push(`예약번호 ${draft.confirmationNo.trim()}`)
  }

  return parts
}

export function extractPastedImageFile(
  clipboardData: Pick<DataTransfer, 'items' | 'files'> | null | undefined,
): File | null {
  if (!clipboardData) return null
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) return file
      }
    }
  }
  if (clipboardData.files) {
    for (const file of Array.from(clipboardData.files)) {
      if (file.type.startsWith('image/')) return file
    }
  }
  return null
}

export function getPendingSaveDrafts(drafts: CandidateDraft[]): CandidateDraft[] {
  return drafts.filter((d) => d.selected && d.saveStatus !== 'saved')
}

export function canSaveDrafts(drafts: CandidateDraft[]): boolean {
  const pending = getPendingSaveDrafts(drafts)
  if (pending.length === 0) return false
  return pending.every((d) => validateCandidateDraft(d) === null)
}

export function formatParseErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return '오늘 AI 입력 사용 한도를 초과했어요. 직접 입력을 이용해 주세요.'
    }
    if (err.status === 503) {
      return 'AI 입력 기능이 현재 설정되지 않았거나 비활성화되어 있어요. 직접 입력을 이용해 주세요.'
    }
    if (err.status === 413) {
      return '입력 내용이나 사진 용량이 너무 커서 처리할 수 없어요. 크기를 줄이거나 직접 입력해 주세요.'
    }
    if (err.status === 409) {
      return '취소된 일정에는 AI 입력을 사용할 수 없어요. 직접 입력을 이용해 주세요.'
    }
    if (err.status === 400) {
      return '입력 형식을 확인해 주세요. 문제가 계속되면 직접 입력해 주세요.'
    }
    if (err.status >= 500) {
      return '일시적인 서버 오류가 발생했어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.'
    }
    return '분석 요청을 처리하지 못했어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.'
  }
  return '네트워크 연결을 확인한 뒤 다시 시도하거나 직접 입력해 주세요.'
}

export function inferBookingCategory(title: string): BookingItem['category'] {
  if (/항공|비행|공항|탑승|flight/i.test(title)) return 'FLIGHT'
  if (/호텔|숙소|리조트|펜션|에어비앤비|체크인|stay|hotel/i.test(title)) return 'STAY'
  if (/렌터카|렌트|차량|rental/i.test(title)) return 'RENTAL'
  if (/티켓|입장권|패스|공연|기차|열차|ticket/i.test(title)) return 'TICKET'
  return 'ETC'
}

export function inferExpenseCategory(title: string): string {
  if (/식사|점심|저녁|아침|밥|카페|커피|식당|음식|물회|라멘|맥주/i.test(title)) return '식비'
  if (/택시|버스|지하철|기차|교통|주유|주차|통행료|항공/i.test(title)) return '교통'
  if (/호텔|숙소|리조트|펜션|숙박/i.test(title)) return '숙박'
  if (/입장|박물관|투어|전망대|관광|티켓/i.test(title)) return '관광'
  if (/쇼핑|기념품|마트|편의점/i.test(title)) return '쇼핑'
  return '기타'
}

export function resolveDayNumberForDate(
  startDate: string,
  endDate: string,
  date: string,
): number | null {
  if (!date) return null
  const days = computeTripDays(startDate, endDate)
  const matched = days.find((d) => d.dateStr === date)
  return matched ? matched.dayNumber : null
}

export function buildBookingStartAt(date: string, startTime: string): string | null {
  if (!date) return null
  if (startTime) return `${date}T${startTime}`
  return date
}

export function buildExpenseSpentAt(date: string): string {
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return `${date}T00:00:00.000Z`
  }
  return new Date().toISOString()
}

export async function saveCandidateDraft(
  draft: CandidateDraft,
  context: {
    trip: TripSummary
    participants: TripParticipantItem[]
    currentUserId: string | null
  },
): Promise<void> {
  const { trip, participants, currentUserId } = context
  const title = draft.title.trim()

  if (draft.kind === 'itinerary') {
    await createItineraryItem(trip.id, {
      title,
      dayNumber: resolveDayNumberForDate(trip.startDate, trip.endDate, draft.date),
      startTime: draft.startTime.trim() || null,
      placeName: draft.placeName.trim() || null,
      memo: draft.memo.trim() || null,
    })
    return
  }

  if (draft.kind === 'booking') {
    const amountStr = draft.amount.trim()
    const currencyStr = draft.currency.trim().toUpperCase()
    const memoParts: string[] = []
    if (draft.memo.trim()) memoParts.push(draft.memo.trim())
    if (amountStr) {
      const numeric = Number(amountStr)
      const formatted = Number.isFinite(numeric)
        ? `${numeric.toLocaleString('ko-KR')}${currencyStr ? ` ${currencyStr}` : ''}`
        : `${amountStr}${currencyStr ? ` ${currencyStr}` : ''}`
      if (!memoParts.some((p) => p.includes(amountStr))) {
        memoParts.push(`금액: ${formatted}`)
      }
    }

    await createBooking(trip.id, {
      category: inferBookingCategory(title),
      title,
      confirmationCode: draft.confirmationNo.trim() || null,
      startAt: buildBookingStartAt(draft.date, draft.startTime),
      memo: memoParts.length > 0 ? memoParts.join('\n') : null,
    })
    return
  }

  const paidByUserId = currentUserId || participants[0]?.userId || ''
  const originalAmount = Math.round(Number(draft.amount.trim()))
  const originalCurrency = draft.currency.trim().toUpperCase()
  const exchangeRate =
    originalCurrency === trip.baseCurrency
      ? 1
      : trip.defaultExchangeRates?.[originalCurrency] &&
          trip.defaultExchangeRates[originalCurrency] > 0
        ? trip.defaultExchangeRates[originalCurrency]
        : 1
  const baseAmount = Math.round(originalAmount * exchangeRate)
  const participantIds = participants.map((p) => p.userId)
  const splits =
    participantIds.length > 0 ? splitEvenly(baseAmount, participantIds) : []

  await createExpense(trip.id, {
    paidByUserId,
    category: inferExpenseCategory(title),
    title,
    originalAmount,
    originalCurrency,
    exchangeRate,
    baseAmount,
    poolCoveredAmount: 0,
    spentAt: buildExpenseSpentAt(draft.date),
    splits,
  })
}

export async function saveSelectedDraftsSequentially(
  initialDrafts: CandidateDraft[],
  saveFn: (draft: CandidateDraft) => Promise<void>,
  onProgress?: (updatedDrafts: CandidateDraft[]) => void,
): Promise<{
  drafts: CandidateDraft[]
  savedCount: number
  failedCount: number
}> {
  let current = initialDrafts.map((d) => ({ ...d }))
  let savedCount = 0
  let failedCount = 0

  for (let i = 0; i < current.length; i++) {
    const item = current[i]!
    if (!item.selected || item.saveStatus === 'saved') continue

    current = current.map((d, idx) =>
      idx === i ? { ...d, saveStatus: 'saving', saveError: null } : d,
    )
    onProgress?.(current)

    try {
      await saveFn(item)
      savedCount += 1
      current = current.map((d, idx) =>
        idx === i ? { ...d, saveStatus: 'saved', saveError: null } : d,
      )
      onProgress?.(current)
    } catch (err) {
      failedCount += 1
      const msg = err instanceof ApiError ? err.message : '저장에 실패했습니다.'
      current = current.map((d, idx) =>
        idx === i ? { ...d, saveStatus: 'failed', saveError: msg } : d,
      )
      onProgress?.(current)
    }
  }

  return { drafts: current, savedCount, failedCount }
}

export type SupportedParseMimeType = 'image/jpeg' | 'image/png' | 'image/webp'

const SUPPORTED_MIME_TYPES = new Set<string>(['image/jpeg', 'image/png', 'image/webp'])

export function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const commaIdx = result.indexOf(',')
      if (commaIdx === -1) {
        reject(new Error('이미지 데이터를 변환하지 못했습니다.'))
        return
      }
      resolve(result.slice(commaIdx + 1))
    }
    reader.readAsDataURL(file)
  })
}

export async function prepareParseImage(file: File): Promise<{
  mimeType: SupportedParseMimeType
  base64: string
  previewUrl: string
}> {
  const compressed = await compressImage(file, {
    maxWidth: 1024,
    maxHeight: 1024,
    quality: 0.8,
    mimeType: 'image/jpeg',
  })

  if (!SUPPORTED_MIME_TYPES.has(compressed.type)) {
    throw new ApiError(
      'UNSUPPORTED_IMAGE',
      'JPG, PNG, WebP 형식의 이미지만 첨부할 수 있어요.',
      400,
    )
  }

  const base64 = await readFileAsBase64(compressed)
  if (base64.length > MAX_PARSE_BASE64_LENGTH) {
    throw new ApiError(
      'INPUT_TOO_LARGE',
      '이미지 용량이 너무 큽니다. 다른 사진을 선택하거나 직접 입력해 주세요.',
      413,
    )
  }

  const previewUrl = URL.createObjectURL(compressed)
  return {
    mimeType: compressed.type as SupportedParseMimeType,
    base64,
    previewUrl,
  }
}

export function pickSupportedRecordingMimeType(
  isTypeSupported?: (mime: string) => boolean,
): string | null {
  if (!isTypeSupported) return null
  for (const mime of PREFERRED_AUDIO_MIME_TYPES) {
    try {
      if (isTypeSupported(mime)) return mime
    } catch {
      // Ignore browser errors for unsupported codec query
    }
  }
  return null
}

export function resolveRecordingMimeType(
  recorderMimeType: string | undefined | null,
  fallbackMimeType: string | null,
  firstChunkMimeType?: string | null,
): AllowedAudioMimeType | null {
  const hasExplicitRecorder = Boolean(recorderMimeType?.trim())
  const hasExplicitFallback = Boolean(fallbackMimeType?.trim())
  const hasExplicitChunk = Boolean(firstChunkMimeType?.trim())

  if (hasExplicitRecorder) {
    const normalized = normalizeAudioMimeType(recorderMimeType)
    if (normalized) return normalized
  }
  if (hasExplicitFallback) {
    const normalized = normalizeAudioMimeType(fallbackMimeType)
    if (normalized) return normalized
  }
  if (hasExplicitChunk) {
    const normalized = normalizeAudioMimeType(firstChunkMimeType)
    if (normalized) return normalized
  }
  if (!hasExplicitRecorder && !hasExplicitFallback && !hasExplicitChunk) {
    return 'audio/mp4'
  }
  return null
}

export interface MicSessionTracker {
  isOpen: boolean
  sessionId: number
}

export async function requestMicrophoneStreamWithGuard(
  getUserMedia: () => Promise<MediaStream>,
  tracker: MicSessionTracker,
  requestSessionId: number,
): Promise<MediaStream | null> {
  const stream = await getUserMedia()
  if (!tracker.isOpen || tracker.sessionId !== requestSessionId) {
    for (const track of stream.getTracks()) {
      track.stop()
    }
    return null
  }
  return stream
}

export function appendTranscribedText(
  existing: string,
  transcribed: string,
  maxLength = MAX_TEXT_LENGTH,
): string {
  const addition = transcribed.trim()
  if (!addition) return existing
  if (!existing) return addition.slice(0, maxLength)
  const separator = /\s$/.test(existing) ? '' : ' '
  return `${existing}${separator}${addition}`.slice(0, maxLength)
}

export function formatRecordingDuration(seconds: number): string {
  const clamped = Math.max(0, Math.min(MAX_RECORDING_SECONDS, Math.floor(seconds)))
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function formatMicrophoneErrorMessage(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return '마이크 권한이 거부되었어요. 브라우저 설정에서 마이크 권한을 허용하거나 키보드로 입력해 주세요.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '사용 가능한 마이크를 찾을 수 없어요. 키보드로 입력해 주세요.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return '마이크를 사용할 수 없어요. 다른 앱에서 사용 중인지 확인하거나 키보드로 입력해 주세요.'
  }
  return '음성 녹음을 시작하지 못했어요. 키보드로 입력해 주세요.'
}

export function formatTranscribeErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return '오늘 AI 입력 사용 한도를 초과했어요. 키보드로 입력해 주세요.'
    }
    if (err.status === 503) {
      return '음성 받아쓰기 기능이 현재 설정되지 않았거나 비활성화되어 있어요. 키보드로 입력해 주세요.'
    }
    if (err.status === 413) {
      return '녹음 파일이 2MB를 넘어 처리할 수 없어요. 짧게 녹음하거나 키보드로 입력해 주세요.'
    }
    if (err.status === 409) {
      return '취소된 일정에는 음성 입력을 사용할 수 없어요. 직접 입력을 이용해 주세요.'
    }
    if (err.status === 400) {
      return '지원하지 않는 오디오 형식이에요. 다시 녹음하거나 키보드로 입력해 주세요.'
    }
    if (err.status >= 500) {
      return '일시적인 서버 오류로 음성을 글로 옮기지 못했어요. 잠시 후 다시 시도하거나 키보드로 입력해 주세요.'
    }
    return '음성을 글로 옮기지 못했어요. 잠시 후 다시 시도하거나 키보드로 입력해 주세요.'
  }
  return '네트워크 연결을 확인한 뒤 다시 시도하거나 키보드로 입력해 주세요.'
}
