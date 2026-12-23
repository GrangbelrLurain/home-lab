import * as React from 'react'
import { Check, Copy, KeyRound, LayoutGrid, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { ListRow, Section, SectionHeader } from '../../components/ui/section'
import {
  getWidgetTokenStatuses,
  issueWidgetToken,
  revokeWidgetToken,
  type WidgetTokenScope,
  type WidgetTokenStatus,
  type WidgetTokenStatuses,
} from '../../lib/api-client'

function formatTokenDateTime(iso: string | null): string {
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

interface TokenCardProps {
  scope: WidgetTokenScope
  title: string
  description: string
  status: WidgetTokenStatus
  onStatusChange: (scope: WidgetTokenScope, status: WidgetTokenStatus) => void
}

/**
 * One widget-token card (READ or PUSH). The raw token lives in component
 * state only: shown once right after issuing/rotating, never persisted.
 */
function WidgetTokenCard({ scope, title, description, status, onStatusChange }: TokenCardProps) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [issuedToken, setIssuedToken] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)

  async function handleIssue() {
    if (status.active && !window.confirm('기존 토큰은 즉시 끊깁니다. 새 토큰으로 교체할까요?')) return
    setBusy(true)
    setCopied(false)
    try {
      const issued = await issueWidgetToken(scope)
      setIssuedToken(issued.token)
      onStatusChange(scope, { active: true, createdAt: issued.createdAt, lastUsedAt: null })
      setError(null)
    } catch {
      setError('토큰을 만들지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke() {
    if (!window.confirm('토큰을 삭제하면 기존 토큰은 즉시 끊깁니다. 계속할까요?')) return
    setBusy(true)
    try {
      await revokeWidgetToken(scope)
      setIssuedToken(null)
      setCopied(false)
      onStatusChange(scope, { active: false, createdAt: null, lastUsedAt: null })
      setError(null)
    } catch {
      setError('토큰을 삭제하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopy() {
    if (!issuedToken) return
    try {
      await navigator.clipboard.writeText(issuedToken)
      setCopied(true)
    } catch {
      setError('복사에 실패했습니다. 토큰을 직접 선택해 복사해 주세요.')
    }
  }

  return (
    <div className="space-y-stack">
      <div className="space-y-1">
        <p className="text-sm font-medium text-text">{title}</p>
        <p className="text-sm text-text-secondary">{description}</p>
      </div>
      {status.active ? (
        <dl className="space-y-1 text-sm text-text-secondary">
          <div className="flex gap-inline">
            <dt className="font-medium text-text">만든 날짜</dt>
            <dd>{formatTokenDateTime(status.createdAt)}</dd>
          </div>
          <div className="flex gap-inline">
            <dt className="font-medium text-text">마지막 사용</dt>
            <dd>
              {status.lastUsedAt
                ? formatTokenDateTime(status.lastUsedAt)
                : '아직 사용된 기록이 없습니다'}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-text-secondary">아직 발급된 토큰이 없습니다.</p>
      )}
      {issuedToken && (
        <div className="space-y-inline">
          <p className="text-sm font-medium text-text">
            토큰이 준비됐습니다. 지금 복사해 두세요. 이 토큰은 다시 표시되지 않습니다.
          </p>
          <div className="flex items-center gap-inline">
            <input
              readOnly
              value={issuedToken}
              aria-label={title}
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
            <Button variant="ghost" size="sm" onClick={() => setIssuedToken(null)} className="shrink-0">
              닫기
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-inline">
        {status.active ? (
          <>
            <Button variant="outline" size="sm" onClick={handleIssue} disabled={busy}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              토큰 재생성
            </Button>
            <Button variant="outline" size="sm" onClick={handleRevoke} disabled={busy}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              토큰 삭제
            </Button>
          </>
        ) : (
          <Button variant="primary" size="sm" onClick={handleIssue} disabled={busy}>
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            토큰 만들기
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * Android home-screen widget token settings. When the initial status load
 * fails, the status stays unknown: no controls are offered (issuing could
 * silently rotate a live token) — only the error and a retry.
 */
export function WidgetTokensSection() {
  const [statuses, setStatuses] = React.useState<WidgetTokenStatuses | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const loadStatuses = React.useCallback(async () => {
    setLoading(true)
    try {
      setStatuses(await getWidgetTokenStatuses())
      setError(null)
    } catch {
      setStatuses(null)
      setError('토큰 상태를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadStatuses()
  }, [loadStatuses])

  const handleStatusChange = React.useCallback(
    (scope: WidgetTokenScope, status: WidgetTokenStatus) => {
      setStatuses((current) => (current ? { ...current, [scope]: status } : current))
    },
    [],
  )

  return (
    <div className="space-y-2">
      <SectionHeader
        title={
          <span className="inline-flex items-center gap-inline">
            <LayoutGrid className="h-4 w-4 text-text-secondary" aria-hidden="true" />
            홈 화면 위젯
          </span>
        }
        description="안드로이드 홈 화면 위젯이 날씨·여행 일정·에이전트 상태를 한 번에 가져오는 데 쓰는 토큰입니다."
      />
      <Section divided>
        <ListRow className="space-y-stack">
          {loading ? (
            <p className="text-sm text-text-secondary">불러오는 중…</p>
          ) : statuses === null ? (
            <div className="space-y-inline">
              <p role="alert" className="text-sm text-danger">
                {error ?? '토큰 상태를 불러오지 못했습니다.'}
              </p>
              <Button variant="outline" size="sm" onClick={() => void loadStatuses()}>
                다시 시도
              </Button>
            </div>
          ) : (
            <>
              <WidgetTokenCard
                scope="READ"
                title="폰 위젯용 (읽기 토큰)"
                description="위젯이 대시보드를 조회할 때 사용합니다. 이 토큰으로는 상태 전송이 불가능합니다."
                status={statuses.READ}
                onStatusChange={handleStatusChange}
              />
              <WidgetTokenCard
                scope="PUSH"
                title="VM 상태 전송용 (쓰기 토큰)"
                description="VM의 에이전트 상태 전송 스크립트(home-lab-widget-agent)가 사용합니다. 위젯 조회에는 쓸 수 없습니다."
                status={statuses.PUSH}
                onStatusChange={handleStatusChange}
              />
            </>
          )}
        </ListRow>
        <ListRow className="space-y-1 text-sm text-text-secondary">
          <p>
            <strong className="text-text">주의:</strong> 토큰을 가진 사람은 그 범위의 데이터만 볼 수 있습니다(읽기:
            날씨·일정·에이전트 상태 요약, 쓰기: 상태 전송). 토큰을 공유하지 마세요. 재생성하면 기존 토큰은 즉시
            끊깁니다.
          </p>
        </ListRow>
      </Section>
    </div>
  )
}
