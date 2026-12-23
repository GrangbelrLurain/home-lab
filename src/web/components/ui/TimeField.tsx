import * as React from 'react'
import { Clock } from 'lucide-react'
import {
  formatTime,
  fromHour12,
  parseTimeInput,
  parseTimeParts,
  periodForHour,
  toHour12,
  toHHmm,
  type TimePeriod,
} from '../../../core/lib/time-format'
import { cn } from '../../lib/utils'
import { BottomSheet } from './BottomSheet'
import { Button } from './button'
import { Input } from './input'
import { SegmentedControl } from './section'
import { useTimeFormat } from '../layout/TimeFormatProvider'

export interface TimeFieldProps {
  /** Canonical 'HH:mm' (24-hour) value, or '' when unset. */
  value: string
  /** Called with a canonical 'HH:mm' value, or '' when cleared. */
  onChange: (value: string) => void
  /** Accessible name for the trigger button; also the sheet title by default. */
  ariaLabel?: string
  /** Sheet title. Defaults to ariaLabel, then '시간 선택'. */
  title?: string
  id?: string
  disabled?: boolean
  placeholder?: string
}

const MINUTE_OPTIONS = Array.from({ length: 12 }, (_, i) => i * 5)

const QUICK_PICKS: Array<{ label: string; hour: number }> = [
  { label: '오전 9시', hour: 9 },
  { label: '정오 12시', hour: 12 },
  { label: '오후 6시', hour: 18 },
]

const gridButtonClass =
  'inline-flex min-h-[48px] items-center justify-center rounded-control border-stroke px-2 text-base tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function gridButtonStateClass(selected: boolean): string {
  return selected
    ? 'border-accent-solid bg-accent-solid font-bold text-on-accent'
    : 'border-line bg-surface-subtle font-semibold text-text-secondary hover:text-text'
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Touch-friendly time picker replacing the native time input element.
 * Tapping the trigger opens a BottomSheet with hour/minute grids plus a
 * numeric direct-entry field. The emitted value is always canonical
 * 'HH:mm' regardless of the 12h/24h display preference.
 */
export function TimeField({
  value,
  onChange,
  ariaLabel,
  title,
  id,
  disabled = false,
  placeholder = '시간 선택',
}: TimeFieldProps) {
  const { timeFormat } = useTimeFormat()
  const directInputId = React.useId()
  const directHintId = `${directInputId}-hint`
  const [open, setOpen] = React.useState(false)
  const [draftHour, setDraftHour] = React.useState(9)
  const [draftMinute, setDraftMinute] = React.useState(0)
  const [directText, setDirectText] = React.useState('')
  const [directError, setDirectError] = React.useState<string | null>(null)

  const sheetTitle = title ?? ariaLabel ?? '시간 선택'
  const is12h = timeFormat === '12h'
  const draftValue = toHHmm(draftHour, draftMinute)
  const draftPeriod = periodForHour(draftHour)
  // An emptied direct-entry field means "not entered yet": confirming is
  // disabled until a value is typed or picked, and clearing uses the
  // explicit 시간 없음 button in the footer.
  const directEmpty = directText.trim() === ''

  function openSheet() {
    if (disabled) return
    const parts = parseTimeParts(value)
    const hour = parts?.hour ?? 9
    const minute = parts?.minute ?? 0
    setDraftHour(hour)
    setDraftMinute(minute)
    setDirectText(toHHmm(hour, minute))
    setDirectError(null)
    setOpen(true)
  }

  function syncDraft(hour: number, minute: number) {
    setDraftHour(hour)
    setDraftMinute(minute)
    setDirectText(toHHmm(hour, minute))
    setDirectError(null)
  }

  function handlePeriodChange(period: TimePeriod) {
    if (period === draftPeriod) return
    syncDraft(fromHour12(toHour12(draftHour), period), draftMinute)
  }

  function handleDirectChange(raw: string) {
    setDirectText(raw)
    if (raw.trim() === '') {
      setDirectError(null)
      return
    }
    const parsed = parseTimeInput(raw)
    if (parsed) {
      const parts = parseTimeParts(parsed)!
      setDraftHour(parts.hour)
      setDraftMinute(parts.minute)
      setDirectError(null)
    } else {
      setDirectError('올바른 시간이 아닙니다. 예: 1430, 930, 14:30')
    }
  }

  function handleConfirm() {
    if (directError || directEmpty) return
    onChange(draftValue)
    setOpen(false)
  }

  function handleClear() {
    onChange('')
    setOpen(false)
  }

  const hourOptions = is12h
    ? Array.from({ length: 12 }, (_, i) => i + 1)
    : Array.from({ length: 24 }, (_, i) => i)

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={openSheet}
        aria-label={ariaLabel ?? sheetTitle}
        aria-haspopup="dialog"
        className={cn(
          'inline-flex min-h-[44px] w-full items-center justify-between gap-inline rounded-control border-stroke border-line-strong bg-surface px-3.5 py-2 text-base transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          value ? 'font-semibold text-text tabular-nums' : 'text-muted',
        )}
      >
        <span className="min-w-0 truncate">{value ? formatTime(value, timeFormat) : placeholder}</span>
        <Clock className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
      </button>

      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle}
        footer={
          <div className="flex gap-inline">
            <Button
              type="button"
              variant="outline"
              className="flex-1 text-danger border-danger-border hover:bg-danger-soft"
              aria-label="시간 없음으로 지우기"
              onClick={handleClear}
            >
              시간 없음
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              취소
            </Button>
            <Button
              type="button"
              className="flex-1"
              disabled={directError !== null || directEmpty}
              aria-label="시간 확인"
              onClick={handleConfirm}
            >
              확인
            </Button>
          </div>
        }
      >
        <div className="space-y-stack">
          <p
            className="text-center text-2xl font-extrabold text-text tabular-nums"
            aria-live="polite"
            aria-label={`선택한 시간 ${formatTime(draftValue, timeFormat)}`}
          >
            {formatTime(draftValue, timeFormat)}
          </p>

          {is12h && (
            <SegmentedControl
              fullWidth
              ariaLabel="오전 오후 선택"
              value={draftPeriod}
              onChange={handlePeriodChange}
              options={[
                { value: 'am' as const, label: '오전', ariaLabel: '오전 선택' },
                { value: 'pm' as const, label: '오후', ariaLabel: '오후 선택' },
              ]}
            />
          )}

          <div className="flex gap-inline" role="group" aria-label="빠른 선택">
            {QUICK_PICKS.map((pick) => (
              <Button
                key={pick.label}
                type="button"
                variant="outline"
                size="sm"
                className="flex-1"
                aria-label={`${pick.label} 선택`}
                aria-pressed={draftHour === pick.hour && draftMinute === 0}
                onClick={() => syncDraft(pick.hour, 0)}
              >
                {pick.label}
              </Button>
            ))}
          </div>

          <div>
            <p className="mb-1.5 text-sm font-bold text-text">시</p>
            <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="시 선택">
              {hourOptions.map((option) => {
                const selected = is12h ? toHour12(draftHour) === option : draftHour === option
                const label = is12h ? String(option) : pad2(option)
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`시 ${label} 선택`}
                    onClick={() =>
                      syncDraft(is12h ? fromHour12(option, draftPeriod) : option, draftMinute)
                    }
                    className={cn(gridButtonClass, gridButtonStateClass(selected))}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-sm font-bold text-text">분</p>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="분 선택">
              {MINUTE_OPTIONS.map((minute) => {
                const selected = draftMinute === minute
                return (
                  <button
                    key={minute}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`분 ${minute} 선택`}
                    onClick={() => syncDraft(draftHour, minute)}
                    className={cn(gridButtonClass, gridButtonStateClass(selected))}
                  >
                    {pad2(minute)}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label htmlFor={directInputId} className="mb-1 block text-sm font-bold text-text">
              정확한 시간 직접 입력
            </label>
            <Input
              id={directInputId}
              value={directText}
              onChange={(e) => handleDirectChange(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              placeholder="예: 1430 또는 930"
              aria-label="정확한 시간 직접 입력"
              aria-invalid={directError !== null}
              aria-describedby={directHintId}
            />
            <p id={directHintId} className="mt-1 text-xs text-muted">
              {directEmpty
                ? '시간을 비우려면 아래 시간 없음 버튼을 눌러 주세요.'
                : '24시간 형식으로도 입력할 수 있습니다. 예: 1430, 930, 14:30'}
            </p>
            {directError && (
              <p role="alert" className="mt-1 text-sm font-medium text-danger">
                {directError}
              </p>
            )}
          </div>

        </div>
      </BottomSheet>
    </>
  )
}
