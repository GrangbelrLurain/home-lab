import * as React from 'react'
import { cn } from '../../lib/utils'

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'accent' | 'warn' | 'success' | 'danger'
}

const badgeClasses: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-surface-subtle text-text-secondary border-stroke border-line',
  accent: 'bg-accent-soft text-accent border-stroke border-accent-border',
  warn: 'bg-warn-soft text-warn border-stroke border-warn-border',
  success: 'bg-success-soft text-success border-stroke border-success-border',
  danger: 'bg-danger-soft text-danger border-stroke border-danger-border',
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold',
        badgeClasses[variant],
        className,
      )}
      {...props}
    />
  )
}
