import * as React from 'react'
import { cn } from '../../lib/utils'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost'
  size?: 'default' | 'lg' | 'sm'
}

const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-accent-solid text-on-accent hover:bg-accent-solid-hover active:opacity-90',
  secondary: 'bg-accent-soft text-accent border-stroke border-accent-border hover:opacity-90',
  outline: 'border-stroke border-line-strong bg-surface text-text hover:bg-surface-subtle',
  danger: 'bg-danger text-on-danger hover:bg-danger-hover active:opacity-90',
  ghost: 'bg-transparent text-text hover:bg-surface-subtle',
}

const sizeClasses: Record<NonNullable<ButtonProps['size']>, string> = {
  default: 'min-h-[44px] px-4 py-2.5 text-base',
  lg: 'min-h-[52px] px-5 py-3 text-lg',
  sm: 'min-h-[44px] min-w-[44px] px-3 py-2 text-sm',
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'default', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-inline rounded-control font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  ),
)
Button.displayName = 'Button'
