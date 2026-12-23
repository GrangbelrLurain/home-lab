import * as React from 'react'
import { cn } from '../../lib/utils'

const fieldBaseClass =
  'w-full rounded-control border-stroke border-line-strong bg-surface text-base text-text placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:bg-surface-subtle'

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn('min-h-[44px] px-3.5 py-2', fieldBaseClass, className)}
      {...props}
    />
  ),
)
Input.displayName = 'Input'

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn('min-h-[44px] px-3 py-2', fieldBaseClass, className)}
      {...props}
    />
  ),
)
Select.displayName = 'Select'

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn('px-3.5 py-2.5', fieldBaseClass, className)}
      {...props}
    />
  ),
)
Textarea.displayName = 'Textarea'
