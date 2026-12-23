import * as React from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Trash2,
} from 'lucide-react'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { ListRow, Section, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState } from '../../components/ui/states'
import {
  type TripApiKeyItem,
  type TripApiKeyScope,
  createTripApiKey,
  listTripApiKeys,
  revokeTripApiKey,
} from '../../lib/api-client'
import { copyShareText } from '../../lib/kakao-share'
import {
  API_KEY_EXPIRY_OPTIONS,
  API_KEY_SCOPE_OPTIONS,
  type ApiKeyExpiryOption,
  MAX_ACTIVE_TRIP_API_KEYS,
  buildMcpEndpoint,
  countActiveApiKeys,
  formatApiKeyDate,
  formatApiKeyLastUsed,
  getApiKeyErrorMessage,
  getApiKeyStatus,
  getExpiryDays,
  getMcpConnectionExamples,
  type McpConnectionExample,
} from '../../lib/trip-api-key-helpers'

export interface TripApiKeysSheetProps {
  open: boolean
  onClose: () => void
  tripId: string
}

const STATUS_BADGE = {
  active: { label: '활성', variant: 'success' as const },
  expired: { label: '만료됨', variant: 'warn' as const },
  revoked: { label: '폐기됨', variant: 'danger' as const },
}

export function TripApiKeysSheet({ open, onClose, tripId }: TripApiKeysSheetProps) {
  const [keys, setKeys] = React.useState<TripApiKeyItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const [name, setName] = React.useState('')
  const [scope, setScope] = React.useState<TripApiKeyScope>('READ')
  const [expiry, setExpiry] = React.useState<ApiKeyExpiryOption>('90')
  const [issuing, setIssuing] = React.useState(false)
  const [issueError, setIssueError] = React.useState<string | null>(null)

  // Shown once right after issuance; cleared immediately on close or dismissal.
  const [issuedRawKey, setIssuedRawKey] = React.useState<string | null>(null)
  const [issuedKeyName, setIssuedKeyName] = React.useState<string | null>(null)
  const [keyCopied, setKeyCopied] = React.useState(false)

  const [endpointCopied, setEndpointCopied] = React.useState(false)
  const [connectionGuideOpen, setConnectionGuideOpen] = React.useState(false)
  const [copiedExampleId, setCopiedExampleId] = React.useState<string | null>(null)
  const [exampleCopyError, setExampleCopyError] = React.useState<string | null>(null)
  const [confirmRevokeId, setConfirmRevokeId] = React.useState<string | null>(null)
  const [revokingId, setRevokingId] = React.useState<string | null>(null)
  const [revokeError, setRevokeError] = React.useState<string | null>(null)

  const mcpEndpoint = React.useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    return buildMcpEndpoint(origin)
  }, [])

  // Examples always use the same endpoint shown above and the `<키>`
  // placeholder from the helpers — never a just-issued raw key.
  const connectionExamples = React.useMemo(
    () => getMcpConnectionExamples(mcpEndpoint),
    [mcpEndpoint],
  )

  const loadKeys = React.useCallback(async () => {
    if (!tripId) return
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await listTripApiKeys(tripId)
      setKeys(rows)
    } catch (err) {
      setLoadError(getApiKeyErrorMessage(err, 'API 키 목록을 불러오지 못했습니다.'))
    } finally {
      setLoading(false)
    }
  }, [tripId])

  const resetSensitiveState = React.useCallback(() => {
    setIssuedRawKey(null)
    setIssuedKeyName(null)
    setKeyCopied(false)
  }, [])

  React.useEffect(() => {
    if (open) {
      void loadKeys()
      return
    }
    resetSensitiveState()
    setName('')
    setScope('READ')
    setExpiry('90')
    setIssuing(false)
    setIssueError(null)
    setEndpointCopied(false)
    setConnectionGuideOpen(false)
    setCopiedExampleId(null)
    setExampleCopyError(null)
    setConfirmRevokeId(null)
    setRevokingId(null)
    setRevokeError(null)
    setLoadError(null)
  }, [open, loadKeys, resetSensitiveState])

  const handleClose = React.useCallback(() => {
    if (issuing || revokingId !== null) return
    resetSensitiveState()
    onClose()
  }, [issuing, revokingId, resetSensitiveState, onClose])

  async function handleCopyEndpoint() {
    try {
      await copyShareText(mcpEndpoint)
      setEndpointCopied(true)
      window.setTimeout(() => setEndpointCopied(false), 2000)
    } catch {
      setIssueError('MCP 주소를 클립보드에 복사하지 못했습니다.')
    }
  }

  async function handleCopyExample(example: McpConnectionExample) {
    try {
      await copyShareText(example.code)
      setExampleCopyError(null)
      setCopiedExampleId(example.id)
      window.setTimeout(
        () => setCopiedExampleId((prev) => (prev === example.id ? null : prev)),
        2000,
      )
    } catch {
      setExampleCopyError('연결 예시를 클립보드에 복사하지 못했습니다. 직접 선택해 복사해 주세요.')
    }
  }

  async function handleCopyIssuedKey() {
    if (!issuedRawKey) return
    try {
      await copyShareText(issuedRawKey)
      setKeyCopied(true)
      window.setTimeout(() => setKeyCopied(false), 2000)
    } catch {
      setIssueError('키를 클립보드에 복사하지 못했습니다. 직접 선택해 복사해 주세요.')
    }
  }

  async function handleIssueKey(e: React.FormEvent) {
    e.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setIssueError('키 이름을 입력해 주세요.')
      return
    }
    if (trimmedName.length > 60) {
      setIssueError('키 이름은 60자 이내로 입력해 주세요.')
      return
    }
    setIssuing(true)
    setIssueError(null)
    resetSensitiveState()
    try {
      const expiresInDays = getExpiryDays(expiry)
      const result = await createTripApiKey(tripId, {
        name: trimmedName,
        scope,
        ...(expiresInDays !== undefined ? { expiresInDays } : {}),
      })
      setKeys((prev) => [...prev, result.key])
      setIssuedRawKey(result.rawKey)
      setIssuedKeyName(result.key.name)
      setName('')
    } catch (err) {
      setIssueError(getApiKeyErrorMessage(err, 'API 키를 발급하지 못했습니다.'))
    } finally {
      setIssuing(false)
    }
  }

  async function handleRevokeKey(keyId: string) {
    setRevokingId(keyId)
    setRevokeError(null)
    try {
      await revokeTripApiKey(tripId, keyId)
      const revokedAt = new Date().toISOString()
      setKeys((prev) =>
        prev.map((item) => (item.id === keyId ? { ...item, revokedAt } : item)),
      )
      setConfirmRevokeId(null)
    } catch (err) {
      setRevokeError(getApiKeyErrorMessage(err, 'API 키를 폐기하지 못했습니다.'))
    } finally {
      setRevokingId(null)
    }
  }

  const activeCount = React.useMemo(() => countActiveApiKeys(keys), [keys])

  return (
    <BottomSheet open={open} onClose={handleClose} title="API 키 · AI 연동">
      <div className="space-y-4">
        <div className="rounded-container border-stroke border-warn-border bg-warn-soft p-3.5 text-sm text-text">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <p className="font-semibold leading-relaxed text-warn break-words">
              이 키를 가진 AI 도구는 일정·장소 후보·예약·준비물·지출을 읽고(읽기·쓰기 키는 수정·삭제도) 할 수 있습니다. 키는 발급 직후 한 번만 표시됩니다. 유출되면 바로 폐기하세요.
            </p>
          </div>
        </div>

        <Section bordered divided>
          <ListRow className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-inline">
              <h3 className="text-sm font-extrabold text-text">MCP 서버 주소</h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyEndpoint()}
                aria-label="MCP 주소 복사"
              >
                {endpointCopied ? (
                  <>
                    <Check className="h-4 w-4 text-success" aria-hidden="true" />
                    복사됨
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    주소 복사
                  </>
                )}
              </Button>
            </div>
            <p className="rounded-control border-stroke border-line bg-surface-subtle px-3 py-2 font-mono text-xs text-text break-all select-all">
              {mcpEndpoint}
            </p>
            <p className="text-xs text-text-secondary leading-relaxed break-words">
              접속 안내: AI 도구의 원격 MCP 설정에 위 주소를 입력하고, 요청 헤더에{' '}
              <span className="font-mono font-semibold text-text">Authorization: Bearer 키</span>
              {' '}형식으로 발급된 키를 추가하세요.
            </p>
          </ListRow>
        </Section>

        <Section bordered>
          <ListRow className="space-y-3">
            <button
              type="button"
              aria-expanded={connectionGuideOpen}
              aria-controls="trip-api-key-connection-guide"
              onClick={() => setConnectionGuideOpen((prev) => !prev)}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-inline text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-control"
            >
              <span className="text-sm font-extrabold text-text">연결 방법</span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-text-secondary transition-transform ${connectionGuideOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {connectionGuideOpen && (
              <div
                id="trip-api-key-connection-guide"
                className="min-w-0 space-y-4"
                aria-label="도구별 연결 방법"
              >
                <p className="text-xs text-text-secondary leading-relaxed break-words">
                  아래 예시의 <span className="font-mono font-semibold text-text">{'<키>'}</span> 자리에
                  발급받은 키를 넣어 사용하세요. 실제 키 원문은 예시에 자동으로 들어가지 않습니다.
                </p>

                {exampleCopyError && (
                  <div
                    role="alert"
                    className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="break-words">{exampleCopyError}</span>
                  </div>
                )}

                {connectionExamples.map((example) => {
                  const copied = copiedExampleId === example.id
                  return (
                    <div key={example.id} className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-inline">
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-text break-words">{example.title}</h4>
                          <p className="text-xs text-text-secondary leading-relaxed break-words">
                            {example.description}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="shrink-0"
                          onClick={() => void handleCopyExample(example)}
                          aria-label={`${example.title} 예시 복사`}
                        >
                          {copied ? (
                            <>
                              <Check className="h-4 w-4 text-success" aria-hidden="true" />
                              복사됨
                            </>
                          ) : (
                            <>
                              <Copy className="h-4 w-4" aria-hidden="true" />
                              복사
                            </>
                          )}
                        </Button>
                      </div>
                      <pre className="max-w-full overflow-x-auto rounded-control border-stroke border-line bg-surface-subtle px-3 py-2.5 font-mono text-xs leading-relaxed text-text">
                        <code className="whitespace-pre">{example.code}</code>
                      </pre>
                    </div>
                  )
                })}
              </div>
            )}
          </ListRow>
        </Section>

        {issuedRawKey && (
          <Section
            bordered
            className="border-success-border bg-success-soft"
            role="status"
            aria-live="polite"
          >
            <ListRow className="space-y-2.5">
              <div className="flex items-start justify-between gap-inline">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-extrabold text-success break-words">
                    새 API 키가 발급되었습니다{issuedKeyName ? ` (${issuedKeyName})` : ''}
                  </p>
                  <p className="text-xs font-medium text-text break-words">
                    이 창을 닫으면 키 원문을 다시 볼 수 없습니다. 지금 복사해 안전한 곳에 보관하세요.
                  </p>
                </div>
              </div>

              <div className="rounded-control border-stroke border-success-border bg-surface px-3 py-2.5 font-mono text-xs text-text break-all select-all">
                {issuedRawKey}
              </div>

              <div className="flex flex-wrap gap-inline">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1 min-w-[120px]"
                  onClick={() => void handleCopyIssuedKey()}
                >
                  {keyCopied ? (
                    <>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      복사됨
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      키 복사
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetSensitiveState}
                >
                  숨기기
                </Button>
              </div>
            </ListRow>
          </Section>
        )}

        <Section bordered>
          <ListRow>
            <form onSubmit={handleIssueKey} className="space-y-3" noValidate>
              <div className="flex flex-wrap items-center justify-between gap-inline">
                <h3 className="text-sm font-extrabold text-text">새 API 키 발급</h3>
                <span className="text-xs font-semibold text-text-secondary tabular-nums">
                  활성 {activeCount}/{MAX_ACTIVE_TRIP_API_KEYS}
                </span>
              </div>

              <div>
                <label htmlFor="trip-api-key-name" className="mb-1 block text-xs font-bold text-text">
                  키 이름
                </label>
                <Input
                  id="trip-api-key-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  disabled={issuing}
                  placeholder="예: Claude Desktop"
                  aria-label="API 키 이름"
                />
              </div>

              <div>
                <span className="mb-1 block text-xs font-bold text-text">권한</span>
                <SegmentedControl
                  ariaLabel="API 키 권한"
                  fullWidth
                  options={API_KEY_SCOPE_OPTIONS}
                  value={scope}
                  onChange={setScope}
                />
              </div>

              <div>
                <span className="mb-1 block text-xs font-bold text-text">만료 기간</span>
                <SegmentedControl
                  ariaLabel="API 키 만료 기간"
                  fullWidth
                  options={API_KEY_EXPIRY_OPTIONS}
                  value={expiry}
                  onChange={setExpiry}
                />
              </div>

              {issueError && (
                <div
                  role="alert"
                  className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="break-words">{issueError}</span>
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={issuing}>
                {issuing ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    발급 중...
                  </>
                ) : (
                  <>
                    <KeyRound className="h-5 w-5" aria-hidden="true" />
                    API 키 발급
                  </>
                )}
              </Button>
            </form>
          </ListRow>
        </Section>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-inline px-1">
            <h3 className="text-sm font-extrabold text-text">발급된 키</h3>
            <span className="text-xs font-semibold text-text-secondary tabular-nums">
              전체 {keys.length}개
            </span>
          </div>

          {revokeError && (
            <div
              role="alert"
              className="flex items-start gap-inline rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{revokeError}</span>
            </div>
          )}

          {loading ? (
            <Section bordered className="p-row-x space-y-2.5 animate-pulse" role="status" aria-live="polite">
              <div className="h-4 w-1/3 rounded-control bg-surface-subtle" />
              <div className="h-3 w-2/3 rounded-control bg-surface-subtle" />
              <p className="pt-1 text-xs font-medium text-text-secondary">키 목록을 불러오는 중입니다...</p>
            </Section>
          ) : loadError ? (
            <ErrorState message={loadError} onRetry={() => void loadKeys()} />
          ) : keys.length === 0 ? (
            <Section bordered>
              <EmptyState
                title="발급된 API 키가 없습니다"
                description="위 폼에서 새 키를 발급하면 외부 AI 도구를 연동할 수 있습니다."
              />
            </Section>
          ) : (
            <Section bordered divided>
              {keys.map((item) => {
                const status = getApiKeyStatus(item)
                const badge = STATUS_BADGE[status]
                const isConfirming = confirmRevokeId === item.id
                const isRevoking = revokingId === item.id

                return (
                  <ListRow key={item.id} className="space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-text break-words">
                            {item.name}
                          </span>
                          <Badge variant={item.scope === 'WRITE' ? 'accent' : 'default'}>
                            {item.scope === 'WRITE' ? '읽기·쓰기' : '읽기'}
                          </Badge>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </div>
                        <p className="font-mono text-xs text-text-secondary break-all">
                          {item.keyPrefix}…
                        </p>
                      </div>

                      {status === 'active' && !isConfirming && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={revokingId !== null}
                          onClick={() => {
                            setRevokeError(null)
                            setConfirmRevokeId(item.id)
                          }}
                          className="shrink-0 text-danger border-danger-border hover:bg-danger-soft"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          폐기
                        </Button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary tabular-nums">
                      <span>마지막 사용: {formatApiKeyLastUsed(item.lastUsedAt)}</span>
                      <span>
                        {status === 'revoked'
                          ? `폐기: ${formatApiKeyDate(item.revokedAt)}`
                          : `만료: ${formatApiKeyDate(item.expiresAt)}`}
                      </span>
                    </div>

                    {status === 'active' && isConfirming && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-stroke border-danger-border bg-danger-soft p-2.5">
                        <p className="text-xs font-semibold text-danger break-words">
                          이 키를 폐기하면 연결된 AI 도구의 접근이 즉시 차단됩니다.
                        </p>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isRevoking}
                            onClick={() => setConfirmRevokeId(null)}
                          >
                            취소
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={isRevoking}
                            onClick={() => void handleRevokeKey(item.id)}
                          >
                            {isRevoking ? '폐기 중...' : '폐기 확인'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </ListRow>
                )
              })}
            </Section>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
