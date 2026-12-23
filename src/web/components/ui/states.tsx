import * as React from 'react'
import { AlertCircle, Inbox } from 'lucide-react'
import { Button } from './button'
import { Section } from './section'

export function LoadingState({ message = '불러오는 중입니다...' }: { message?: string }) {
  return (
    <div className="space-y-stack" role="status" aria-live="polite">
      <Section className="p-section-x space-y-stack animate-pulse">
        <div className="h-5 w-2/5 rounded-control bg-surface-subtle" />
        <div className="h-4 w-4/5 rounded-control bg-surface-subtle" />
        <div className="h-10 w-full rounded-control bg-surface-subtle" />
      </Section>
      <Section className="p-section-x space-y-2.5 animate-pulse">
        <div className="h-5 w-1/2 rounded-control bg-surface-subtle" />
        <div className="h-4 w-3/4 rounded-control bg-surface-subtle" />
      </Section>
      <p className="text-center text-sm font-medium text-text-secondary">{message}</p>
    </div>
  )
}

export function ErrorState({
  title = '문제가 발생했습니다',
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry?: () => void
}) {
  return (
    <Section bordered className="border-danger-border bg-danger-soft p-section-x">
      <div className="flex items-start gap-stack">
        <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-danger" aria-hidden="true" />
        <div className="flex-1 space-y-2">
          <h3 className="text-base font-bold text-danger">{title}</h3>
          <p className="text-sm text-text">{message}</p>
          <p className="text-sm text-text-secondary">
            네트워크 연결을 확인한 뒤 다시 시도해 주세요.
          </p>
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry} className="mt-2">
              다시 시도
            </Button>
          )}
        </div>
      </div>
    </Section>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-inline rounded-container py-10 px-section-x text-center">
      <Inbox className="h-9 w-9 text-muted" aria-hidden="true" />
      <h3 className="text-base font-bold text-text">{title}</h3>
      {description && <p className="max-w-sm text-sm text-text-secondary">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
