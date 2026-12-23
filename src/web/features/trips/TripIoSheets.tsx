import * as React from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileJson,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Textarea } from '../../components/ui/input'
import {
  ApiError,
  type TripImportApplyResponse,
  type TripImportPreviewResponse,
  type TripSummary,
  applyTripImport,
  exportTripJson,
  previewTripImport,
} from '../../lib/api-client'
import { copyShareText } from '../../lib/kakao-share'
import {
  DIFF_ENTITY_LABELS,
  DIFF_STATUS_LABELS,
  type TripImportSelectionState,
  buildExportFilename,
  buildOverwriteConflictPayload,
  buildTripAiPrompt,
  countSelectedActions,
  createInitialSelectionState,
  formatIssueLocation,
  isItemSelected,
  toggleItemSelection,
} from '../../lib/trip-io-helpers'
import { cn } from '../../lib/utils'
import type { TripDiffItem, TripIoIssue } from '../../../server/services/trip-io'

export interface TripExportSheetProps {
  open: boolean
  onClose: () => void
  trip: TripSummary
}

export function TripExportSheet({ open, onClose, trip }: TripExportSheetProps) {
  const [busyAction, setBusyAction] = React.useState<'download' | 'copy' | null>(null)
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null)
  const [promptCopied, setPromptCopied] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) {
      setBusyAction(null)
      setStatusMessage(null)
      setPromptCopied(false)
      setError(null)
    }
  }, [open])

  async function handleDownloadJson() {
    setBusyAction('download')
    setError(null)
    setStatusMessage(null)
    try {
      const data = await exportTripJson(trip.id)
      const jsonText = JSON.stringify(data, null, 2)
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = buildExportFilename(trip)
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      setStatusMessage('JSON 파일을 다운로드했습니다.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'JSON 내보내기에 실패했습니다.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCopyJson() {
    setBusyAction('copy')
    setError(null)
    setStatusMessage(null)
    try {
      const data = await exportTripJson(trip.id)
      await copyShareText(JSON.stringify(data, null, 2))
      setStatusMessage('JSON을 클립보드에 복사했습니다.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'JSON 복사에 실패했습니다.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCopyPrompt() {
    setError(null)
    try {
      await copyShareText(buildTripAiPrompt(trip))
      setPromptCopied(true)
      window.setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      setError('외부 AI용 안내 문구를 복사하지 못했습니다.')
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="JSON 내보내기">
      <div className="space-y-4">
        <div className="rounded-container border-stroke border-warn-border bg-warn-soft p-3.5 text-sm text-text">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-bold text-warn">
                외부 AI 서비스에 붙여넣으면 내용이 그쪽으로 전달됩니다.
              </p>
              <p className="text-xs text-text-secondary">
                일정·예약·준비물·장소 후보만 포함되며, 이메일·이름·토큰·지출·투표·참가자 정보는 포함되지 않습니다.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <Button
            type="button"
            size="lg"
            className="w-full"
            disabled={busyAction !== null}
            onClick={() => void handleDownloadJson()}
          >
            {busyAction === 'download' ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-5 w-5" aria-hidden="true" />
            )}
            JSON 파일 다운로드
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full"
            disabled={busyAction !== null}
            onClick={() => void handleCopyJson()}
          >
            {busyAction === 'copy' ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Copy className="h-5 w-5" aria-hidden="true" />
            )}
            JSON 클립보드 복사
          </Button>

          <Button
            type="button"
            variant="outline"
            size="default"
            className="w-full"
            disabled={busyAction !== null}
            onClick={() => void handleCopyPrompt()}
          >
            {promptCopied ? (
              <>
                <Check className="h-4 w-4 text-success" aria-hidden="true" />
                외부 AI용 안내 복사됨
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                외부 AI용 안내 복사
              </>
            )}
          </Button>
        </div>

        {statusMessage && (
          <p
            role="status"
            className="rounded-control border-stroke border-success-border bg-success-soft px-3.5 py-2.5 text-sm font-semibold text-success"
          >
            {statusMessage}
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

export interface TripImportSheetProps {
  open: boolean
  onClose: () => void
  trip: TripSummary
  onApplied: (applied: TripImportApplyResponse['applied']) => Promise<void> | void
}

export function TripImportSheet({ open, onClose, trip, onApplied }: TripImportSheetProps) {
  const [rawText, setRawText] = React.useState('')
  const [parsedPayload, setParsedPayload] = React.useState<Record<string, unknown> | null>(null)
  const [preview, setPreview] = React.useState<TripImportPreviewResponse | null>(null)
  const [selection, setSelection] = React.useState<TripImportSelectionState>({
    approvedKeys: new Set(),
    overwriteConflictKeys: new Set(),
  })
  const [previewing, setPreviewing] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const [errorIssues, setErrorIssues] = React.useState<TripIoIssue[]>([])
  const [promptCopied, setPromptCopied] = React.useState(false)

  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (!open) {
      setRawText('')
      setParsedPayload(null)
      setPreview(null)
      setSelection({ approvedKeys: new Set(), overwriteConflictKeys: new Set() })
      setPreviewing(false)
      setApplying(false)
      setErrorMessage(null)
      setErrorIssues([])
      setPromptCopied(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }, [open])

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setErrorMessage(null)
    setErrorIssues([])
    try {
      const content = await file.text()
      setRawText(content)
    } catch {
      setErrorMessage('선택한 파일을 읽지 못했습니다.')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleCopyPrompt() {
    try {
      await copyShareText(buildTripAiPrompt(trip))
      setPromptCopied(true)
      window.setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      setErrorMessage('외부 AI용 안내 문구를 복사하지 못했습니다.')
    }
  }

  async function handlePreview(e: React.FormEvent) {
    e.preventDefault()
    if (!rawText.trim() || previewing) return
    setErrorMessage(null)
    setErrorIssues([])

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      setErrorMessage('JSON 문법이 올바르지 않습니다. 전체 중괄호({ ... }) 형식을 확인해 주세요.')
      return
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setErrorMessage('JSON 최상위는 객체({ ... })여야 합니다.')
      return
    }

    setPreviewing(true)
    try {
      const res = await previewTripImport(trip.id, parsed)
      setParsedPayload(parsed as Record<string, unknown>)
      setPreview(res)
      setSelection(createInitialSelectionState(res.items))
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message)
        setErrorIssues(err.issues ?? [])
      } else {
        setErrorMessage('미리보기를 불러오지 못했습니다.')
      }
    } finally {
      setPreviewing(false)
    }
  }

  async function handleRefreshPreview() {
    if (!parsedPayload || previewing || applying) return
    setPreviewing(true)
    setErrorMessage(null)
    setErrorIssues([])
    try {
      const res = await previewTripImport(trip.id, parsedPayload)
      setPreview(res)
      setSelection(createInitialSelectionState(res.items))
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message)
        setErrorIssues(err.issues ?? [])
      } else {
        setErrorMessage('최신 상태로 다시 미리보기를 불러오지 못했습니다.')
      }
    } finally {
      setPreviewing(false)
    }
  }

  async function handleApply() {
    if (!preview || !parsedPayload || applying) return
    if (preview.errors.length > 0) return

    const counts = countSelectedActions(preview.items, selection)
    if (counts.total === 0) return

    setApplying(true)
    setErrorMessage(null)
    setErrorIssues([])
    try {
      const res = await applyTripImport(trip.id, {
        ...parsedPayload,
        approvedKeys: Array.from(selection.approvedKeys),
        overwriteConflictKeys: buildOverwriteConflictPayload(preview.items, selection),
      })
      await onApplied(res.applied)
      onClose()
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message)
        setErrorIssues(err.issues ?? [])
      } else {
        setErrorMessage('변경사항을 적용하지 못했습니다.')
      }
    } finally {
      setApplying(false)
    }
  }

  const actionableItems = React.useMemo(
    () => (preview ? preview.items.filter((item) => item.status !== 'unchanged') : []),
    [preview],
  )
  const selectedCounts = React.useMemo(
    () =>
      preview
        ? countSelectedActions(preview.items, selection)
        : { add: 0, update: 0, delete: 0, conflict: 0, total: 0 },
    [preview, selection],
  )

  return (
    <BottomSheet
      open={open}
      onClose={() => {
        if (!applying && !previewing) onClose()
      }}
      title="JSON 가져오기"
    >
      {!preview ? (
        <form onSubmit={handlePreview} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-inline">
            <p className="text-sm text-text-secondary">
              외부에서 편집한 JSON을 붙여넣거나 파일로 불러와 변경 내역을 먼저 확인하세요.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyPrompt()}
            >
              {promptCopied ? (
                <>
                  <Check className="h-4 w-4 text-success" aria-hidden="true" />
                  안내 복사됨
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  외부 AI용 안내 복사
                </>
              )}
            </Button>
          </div>

          <div className="space-y-inline">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileSelect}
              className="sr-only"
              aria-label="JSON 파일 선택"
            />
            <Button
              type="button"
              variant="secondary"
              size="default"
              className="w-full"
              disabled={previewing}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileJson className="h-4 w-4" aria-hidden="true" />
              JSON 파일 선택
            </Button>

            <label htmlFor="trip-import-json-textarea" className="block pt-1 text-sm font-bold text-text">
              JSON 붙여넣기
            </label>
            <Textarea
              id="trip-import-json-textarea"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={8}
              disabled={previewing}
              placeholder='{"schemaVersion": 1, "trip": {...}, ...}'
              className="font-mono text-xs"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="space-y-2 rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm text-danger"
            >
              <div className="flex items-start gap-inline font-semibold">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              {errorIssues.length > 0 && (
                <ul className="space-y-1 pl-6 text-xs list-disc">
                  {errorIssues.slice(0, 10).map((issue, idx) => (
                    <li key={idx}>
                      <span className="font-bold">{formatIssueLocation(issue)}</span>: {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-section-x border-t-stroke border-line bg-surface px-section-x pt-3 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={!rawText.trim() || previewing}
            >
              {previewing ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  변경 내역 확인 중...
                </>
              ) : (
                <>
                  <Upload className="h-5 w-5" aria-hidden="true" />
                  미리보기
                </>
              )}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-inline">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="success">추가 {preview.summary.add}</Badge>
              <Badge variant="accent">수정 {preview.summary.update}</Badge>
              <Badge variant="danger">삭제 {preview.summary.delete}</Badge>
              <Badge variant="warn">충돌 {preview.summary.conflict}</Badge>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={applying}
              onClick={() => {
                setPreview(null)
                setErrorMessage(null)
                setErrorIssues([])
              }}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              다시 입력
            </Button>
          </div>

          <p className="text-xs text-text-secondary tabular-nums">
            변경 없음 {preview.summary.unchanged}건 · 삭제 항목은 기본 해제되어 있으며, 충돌 항목은 덮어쓰기를 선택한 경우에만 반영됩니다.
          </p>

          {preview.errors.length > 0 && (
            <div
              role="alert"
              className="space-y-2 rounded-container border-stroke border-danger-border bg-danger-soft p-3.5 text-sm text-danger"
            >
              <div className="flex items-center gap-inline font-bold">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>오류 {preview.errors.length}건이 있어 적용할 수 없습니다.</span>
              </div>
              <ul className="space-y-1 pl-5 text-xs list-disc">
                {preview.errors.map((err, idx) => (
                  <li key={idx}>
                    <span className="font-bold">{formatIssueLocation(err)}</span>: {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.warnings && preview.warnings.length > 0 && (
            <div
              role="status"
              className="space-y-2 rounded-container border-stroke border-warn-border bg-warn-soft p-3.5 text-sm text-text"
            >
              <div className="flex items-center gap-inline font-bold text-warn">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>주의사항 {preview.warnings.length}건</span>
              </div>
              <ul className="space-y-1 pl-5 text-xs text-text-secondary list-disc">
                {preview.warnings.map((warn, idx) => (
                  <li key={idx}>
                    <span className="font-bold text-text">{formatIssueLocation(warn)}</span>: {warn.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="space-y-2.5 rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm text-danger"
            >
              <div className="flex items-start gap-inline font-semibold">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              {errorIssues.length > 0 && (
                <ul className="space-y-1 pl-6 text-xs list-disc">
                  {errorIssues.slice(0, 10).map((issue, idx) => (
                    <li key={idx}>
                      <span className="font-bold">{formatIssueLocation(issue)}</span>: {issue.message}
                    </li>
                  ))}
                </ul>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={previewing || applying}
                onClick={() => void handleRefreshPreview()}
                className="bg-surface text-text"
              >
                {previewing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    다시 확인 중...
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    최신 상태로 다시 미리보기
                  </>
                )}
              </Button>
            </div>
          )}

          {actionableItems.length === 0 ? (
            <div className="rounded-container border-stroke border-line bg-surface-subtle p-4 text-sm text-text-secondary">
              적용할 변경사항이 없습니다. (모든 항목이 현재 데이터와 동일합니다.)
            </div>
          ) : (
            <ul className="divide-stroke overflow-hidden rounded-container border-stroke border-line bg-surface">
              {actionableItems.map((item: TripDiffItem) => {
                const checked = isItemSelected(selection, item)
                const isDelete = item.status === 'delete'
                const isConflict = item.status === 'conflict'
                const itemWarnings = (preview.warnings ?? []).filter(
                  (w) => w.entity === item.entity && w.index === item.index,
                )

                return (
                  <li key={item.key}>
                    <label
                      className={cn(
                        'flex min-h-[48px] cursor-pointer items-start gap-stack px-row-x py-row-y transition-colors',
                        isDelete
                          ? 'bg-danger-soft/60'
                          : isConflict
                            ? 'bg-warn-soft/60'
                            : 'bg-surface',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={applying || previewing || preview.errors.length > 0}
                        onChange={() => setSelection((prev) => toggleItemSelection(prev, item))}
                        className="mt-1 h-5 w-5 shrink-0 rounded-control accent-accent-solid"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              isDelete
                                ? 'danger'
                                : isConflict
                                  ? 'warn'
                                  : item.status === 'add'
                                    ? 'success'
                                    : 'accent'
                            }
                          >
                            {DIFF_STATUS_LABELS[item.status]}
                          </Badge>
                          <Badge variant="default">{DIFF_ENTITY_LABELS[item.entity]}</Badge>
                          {isConflict && (
                            <span className="text-xs font-semibold text-warn tabular-nums">
                              덮어쓰기 선택 (현재 v{item.currentVersion} / 입력 v{item.incomingVersion})
                            </span>
                          )}
                        </div>
                        <p
                          className={cn(
                            'text-sm font-bold break-words',
                            isDelete ? 'text-danger' : 'text-text',
                          )}
                        >
                          {item.title}
                        </p>
                        {item.changedFields.length > 0 && (
                          <p className="text-xs text-text-secondary">
                            변경 필드: {item.changedFields.join(', ')}
                          </p>
                        )}
                        {itemWarnings.map((w, idx) => (
                          <p key={idx} className="text-xs font-medium text-warn">
                            주의: {w.message}
                          </p>
                        ))}
                      </div>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="sticky bottom-0 z-10 -mx-section-x border-t-stroke border-line bg-surface px-section-x pt-3 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
            <Button
              type="button"
              size="lg"
              className="w-full"
              disabled={applying || preview.errors.length > 0 || selectedCounts.total === 0}
              onClick={() => void handleApply()}
            >
              {applying ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  적용 중...
                </>
              ) : (
                `선택한 ${selectedCounts.total}건 적용`
              )}
            </Button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
