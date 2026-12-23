/**
 * Pure time-of-day helpers.
 *
 * Values are always stored/transferred as 'HH:mm' (24-hour) strings or '';
 * the 12h/24h preference only changes how they are displayed and picked.
 */

export type TimeFormat = '24h' | '12h'
export type TimePeriod = 'am' | 'pm'

export const DEFAULT_TIME_FORMAT: TimeFormat = '24h'
export const TIME_FORMAT_STORAGE_KEY = 'family_app_time_format'

export function isTimeFormat(value: unknown): value is TimeFormat {
  return value === '24h' || value === '12h'
}

/** Resolves a stored preference; anything unknown falls back to the 24h default. */
export function resolveTimeFormat(value: string | null | undefined): TimeFormat {
  return isTimeFormat(value) ? value : DEFAULT_TIME_FORMAT
}

export interface TimeParts {
  hour: number
  minute: number
}

const TIME_PARTS_RE = /^(\d{1,2}):(\d{1,2})$/

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Parses 'H:mm'/'HH:mm' into parts. Returns null for empty, malformed, or out-of-range input. */
export function parseTimeParts(value: string | null | undefined): TimeParts | null {
  if (!value) return null
  const match = TIME_PARTS_RE.exec(String(value).trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return { hour, minute }
}

/** Canonical 'HH:mm' storage form for valid parts. */
export function toHHmm(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`
}

export function periodForHour(hour: number): TimePeriod {
  return hour < 12 ? 'am' : 'pm'
}

/** 0 -> 12, 12 -> 12, 13 -> 1, 23 -> 11. */
export function toHour12(hour: number): number {
  const h = hour % 12
  return h === 0 ? 12 : h
}

/** 12 + am -> 0, 12 + pm -> 12, 1 + pm -> 13. */
export function fromHour12(hour12: number, period: TimePeriod): number {
  const base = hour12 % 12
  return period === 'pm' ? base + 12 : base
}

/**
 * Displays an 'HH:mm' value in the requested format:
 * 24h -> '14:30', 12h -> '오후 2:30'.
 * Empty input stays empty; unparsable input is returned unchanged.
 */
export function formatTime(
  value: string | null | undefined,
  format: TimeFormat = DEFAULT_TIME_FORMAT,
): string {
  if (!value) return ''
  const parts = parseTimeParts(value)
  if (!parts) return String(value)
  if (format === '12h') {
    const periodLabel = periodForHour(parts.hour) === 'am' ? '오전' : '오후'
    return `${periodLabel} ${toHour12(parts.hour)}:${pad2(parts.minute)}`
  }
  return toHHmm(parts.hour, parts.minute)
}

/**
 * Parses free-form typed input into canonical 'HH:mm', or null when invalid:
 * '1430' -> '14:30', '930' -> '09:30', '0:5' -> '00:05', '9' -> '09:00'.
 */
export function parseTimeInput(raw: string): string | null {
  const compact = String(raw ?? '').replace(/\s+/g, '')
  if (!compact) return null

  const colon = /^(\d{1,2}):(\d{1,2})$/.exec(compact)
  if (colon) {
    const hour = Number(colon[1])
    const minute = Number(colon[2])
    if (hour > 23 || minute > 59) return null
    return toHHmm(hour, minute)
  }

  if (!/^\d+$/.test(compact)) return null
  if (compact.length <= 2) {
    const hour = Number(compact)
    if (hour > 23) return null
    return toHHmm(hour, 0)
  }
  if (compact.length === 3) {
    const hour = Number(compact[0])
    const minute = Number(compact.slice(1))
    if (hour > 23 || minute > 59) return null
    return toHHmm(hour, minute)
  }
  if (compact.length === 4) {
    const hour = Number(compact.slice(0, 2))
    const minute = Number(compact.slice(2))
    if (hour > 23 || minute > 59) return null
    return toHHmm(hour, minute)
  }
  return null
}
