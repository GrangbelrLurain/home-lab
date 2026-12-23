import * as React from 'react'
import { cn } from '../../lib/utils'

/**
 * Option B flat inset surface section.
 * Uses surface background + container radius with no content shadow, relying on
 * spacing, typography, and hairline dividers (`divide-stroke`) for hierarchy.
 */
export function Section({
  className,
  divided = false,
  bordered = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  divided?: boolean
  bordered?: boolean
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-container bg-surface',
        bordered && 'border-stroke border-line',
        divided && 'divide-stroke',
        className,
      )}
      {...props}
    />
  )
}

export function SectionHeader({
  className,
  title,
  description,
  action,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> & {
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div
      className={cn('flex items-center justify-between gap-inline px-1', className)}
      {...props}
    >
      <div className="min-w-0">
        <h2 className="text-base font-extrabold tracking-tight text-text">{title}</h2>
        {description && <p className="text-sm text-text-secondary">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export function ListRow({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-row-x py-row-y', className)} {...props} />
}

export interface SegmentedOption<T extends string | number> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  ariaLabel?: string
}

export interface SegmentedControlProps<T extends string | number> {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel?: string
  fullWidth?: boolean
  className?: string
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidth = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'rounded-container bg-surface-subtle p-1',
        fullWidth
          ? 'grid gap-1'
          : 'inline-flex max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-control px-3 py-2 text-sm transition-colors cursor-pointer whitespace-nowrap',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              active
                ? 'bg-surface font-bold text-text shadow-float'
                : 'font-semibold text-text-secondary hover:text-text',
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}
