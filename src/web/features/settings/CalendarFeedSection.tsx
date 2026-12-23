import * as React from 'react'
import { CalendarPlus, Check, Copy, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { ListRow, Section, SectionHeader } from '../../components/ui/section'
import {
  getCalendarFeedStatus,
  issueCalendarFeed,
  revokeCalendarFeed,
  type CalendarFeedStatus,
} from '../../lib/api-client'

function formatFeedDateTime(iso: string | null): string {
  if (!iso) return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * Google Calendar subscription feed settings. The raw subscription URL lives
 * in component state only: it is shown once right after issuing/rotating and
 * is never persisted (no localStorage).
 */
export function CalendarFeedSection() {
  const [status, setStatus] = React.useState<CalendarFeedStatus | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [issuedUrl, setIssuedUrl] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)

  const loadStatus = React.useCallback(async () => {
    setLoading(true)
    try {
      setStatus(await getCalendarFeedStatus())
      setError(null)
    } catch {
      setError('구독 상태를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  async function handleIssue() {
    if (status?.active && !window.confirm('기존 주소는 즉시 끊깁니다. 새 구독 주소로 교체할까요?')) return
    setBusy(true)
    setCopied(false)
    try {
      const issued = await issueCalendarFeed()
      setIssuedUrl(issued.url)
      setStatus({ active: true, createdAt: issued.createdAt, lastFetchedAt: null })
      setError(null)
    } catch {
      setError('구독 주소를 만들지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke() {
    if (!window.confirm('구독 주소를 삭제하면 기존 주소는 즉시 끊깁니다. 계속할까요?')) return
    setBusy(true)
    try {
      await revokeCalendarFeed()
      setIssuedUrl(null)
      setCopied(false)
      setStatus({ active: false, createdAt: null, lastFetchedAt: null })
      setError(null)
    } catch {
      setError('구독 주소를 삭제하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopy() {
    if (!issuedUrl) return
    try {
      await navigator.clipboard.writeText(issuedUrl)
      setCopied(true)
    } catch {
      setError('복사에 실패했습니다. 주소를 직접 선택해 복사해 주세요.')
    }
  }

  const active = status?.active ?? false

  return (
    <div className="space-y-2">
      <SectionHeader
        title={
          <span className="inline-flex items-center gap-inline">
            <CalendarPlus className="h-4 w-4 text-text-secondary" aria-hidden="true" />
            Google Calendar 구독
          </span>
        }
        description="참여 중인 여행의 일정이 Google 캘린더에 자동으로 들어갑니다."
      />
      <Section divided>
        <ListRow className="space-y-stack">
          {loading ? (
            <p className="text-sm text-text-secondary">불러오는 중…</p>
          ) : status === null ? (
            // Status unknown (initial load failed): never claim there is no
            // feed or offer issue controls — that could silently rotate a
            // live subscription. Show the error and let the user retry.
            <div className="space-y-inline">
              <p role="alert" className="text-sm text-danger">
                {error ?? '구독 상태를 불러오지 못했습니다.'}
              </p>
              <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
                다시 시도
              </Button>
            </div>
          ) : (
            <>
              <p className="text-sm text-text-secondary">
                {active
                  ? '구독 주소가 준비되어 있습니다.'
                  : '아직 구독 주소가 없습니다. 주소를 만들면 참여 중인 모든 여행의 일정이 하나의 캘린더로 모입니다.'}
              </p>
              {active && (
                <dl className="space-y-1 text-sm text-text-secondary">
                  <div className="flex gap-inline">
                    <dt className="font-medium text-text">만든 날짜</dt>
                    <dd>{formatFeedDateTime(status?.createdAt ?? null)}</dd>
                  </div>
                  <div className="flex gap-inline">
                    <dt className="font-medium text-text">마지막으로 가져온 날짜</dt>
                    <dd>
                      {status?.lastFetchedAt
                        ? formatFeedDateTime(status.lastFetchedAt)
                        : '아직 가져온 기록이 없습니다'}
                    </dd>
                  </div>
                </dl>
              )}
              {issuedUrl && (
                <div className="space-y-inline">
                  <p className="text-sm font-medium text-text">
                    구독 주소가 준비됐습니다. 지금 복사해 두세요. 이 주소는 다시 표시되지 않습니다.
                  </p>
                  <div className="flex items-center gap-inline">
                    <input
                      readOnly
                      value={issuedUrl}
                      aria-label="구독 주소"
                      onFocus={(event) => event.currentTarget.select()}
                      className="min-w-0 flex-1 rounded-control border border-line bg-surface-subtle px-3 py-2 text-sm text-text"
                    />
                    <Button variant="outline" size="sm" onClick={handleCopy} className="shrink-0">
                      {copied ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copied ? '복사됨' : '복사'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setIssuedUrl(null)} className="shrink-0">
                      닫기
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-inline">
                {active ? (
                  <>
                    <Button variant="outline" size="sm" onClick={handleIssue} disabled={busy}>
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      새 주소로 재생성
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleRevoke} disabled={busy}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      구독 주소 삭제
                    </Button>
                  </>
                ) : (
                  <Button variant="primary" size="sm" onClick={handleIssue} disabled={busy}>
                    <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                    구독 주소 만들기
                  </Button>
                )}
              </div>
              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
            </>
          )}
        </ListRow>
        <ListRow className="space-y-1 text-sm text-text-secondary">
          <p>
            <strong className="text-text">추가 방법:</strong> Google 캘린더(PC 웹)에서 ‘다른 캘린더 +’ → ‘URL로
            추가’를 선택한 뒤 이 주소를 붙여넣으세요.
          </p>
          <p>Google은 구독한 캘린더를 자체 일정으로 새로고침하므로, 일정 변경이 반영되는 데 수 시간에서 최대 하루 정도 걸릴 수 있습니다.</p>
          <p>
            <strong className="text-text">주의:</strong> 이 주소를 가진 사람은 누구나 일정(제목·장소·시간)을 볼 수
            있습니다. 주소를 공유하지 마세요. 메모나 예약 코드는 포함되지 않습니다.
          </p>
        </ListRow>
      </Section>
    </div>
  )
}
