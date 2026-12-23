/**
 * Calendar-date display helpers.
 *
 * Pure YYYY-MM-DD strings are calendar dates: their weekday is computed from
 * the literal Y/M/D parts via UTC, so the result never shifts with the
 * viewer's timezone or the trip destination timezone.
 * Instant values (ISO datetimes) are formatted in the viewer's local timezone,
 * matching the previous toLocaleString('ko-KR') behaviour plus a weekday.
 */

import { formatTime as formatTimeOfDay, type TimeFormat } from '../../core/lib/time-format'

export const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const

export interface CalendarDateParts {
  year: number
  month: number
  day: number
}

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_LOCAL_RE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/

/** Parses a strict YYYY-MM-DD calendar date. Returns null for invalid or impossible dates. */
export function parseCalendarDate(value: string): CalendarDateParts | null {
  const match = CALENDAR_DATE_RE.exec(String(value ?? '').trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

/** Weekday index (0 = Sunday) of a YYYY-MM-DD calendar date, timezone-independent. */
export function getWeekdayIndex(value: string): number | null {
  const parts = parseCalendarDate(value)
  if (!parts) return null
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
}

/** Single Korean weekday label ('일'..'토') of a YYYY-MM-DD calendar date, or null when invalid. */
export function getWeekdayLabel(value: string): string | null {
  const index = getWeekdayIndex(value)
  return index === null ? null : WEEKDAY_LABELS[index]!
}

/** '12/25(목)' — invalid input is returned unchanged. */
export function formatDateWithWeekday(value: string): string {
  const parts = parseCalendarDate(value)
  const label = getWeekdayLabel(value)
  if (!parts || !label) return value
  return `${parts.month}/${parts.day}(${label})`
}

/** '12월 25일 (목)' — invalid input is returned unchanged. */
export function formatLongDateWithWeekday(value: string): string {
  const parts = parseCalendarDate(value)
  const label = getWeekdayLabel(value)
  if (!parts || !label) return value
  return `${parts.month}월 ${parts.day}일 (${label})`
}

/** '2026년 12월 25일 (목)' — invalid input is returned unchanged. */
export function formatFullDateWithWeekday(value: string): string {
  const parts = parseCalendarDate(value)
  const label = getWeekdayLabel(value)
  if (!parts || !label) return value
  return `${parts.year}년 ${parts.month}월 ${parts.day}일 (${label})`
}

/** '12/25(목) ~ 12/27(토)' for trip periods. */
export function formatDateRangeWithWeekday(startDate: string, endDate: string): string {
  return `${formatDateWithWeekday(startDate)} ~ ${formatDateWithWeekday(endDate)}`
}

/** 'Day 1 · 12/25(목)' for selects, notices, and map badges. Falls back to 'Day 1' when the date is invalid. */
export function formatDayLabel(dayNumber: number, dateStr: string): string {
  const parts = parseCalendarDate(dateStr)
  if (!parts) return `Day ${dayNumber}`
  return `Day ${dayNumber} · ${formatDateWithWeekday(dateStr)}`
}

/**
 * Formats an instant (ISO datetime) in local time with weekday,
 * e.g. '12/25 (목) 오후 2:00'. Returns null for empty input and the raw
 * value when it cannot be parsed.
 */
export function formatDateTimeWithWeekday(value: string | null | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return value
  return new Intl.DateTimeFormat('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms))
}

/**
 * Formats a datetime-local input value ('YYYY-MM-DDTHH:mm' or 'YYYY-MM-DD')
 * as '12월 25일 (목) 14:00'. The weekday comes from the literal calendar
 * date, so it matches what the user picked regardless of timezone.
 * Returns null for empty or invalid values.
 */
export function formatDateTimeLocalWithWeekday(
  value: string,
  format: TimeFormat = '24h',
): string | null {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return null
  const match = DATE_TIME_LOCAL_RE.exec(trimmed)
  if (!match) return null
  const long = formatLongDateWithWeekday(match[1]!)
  if (long === match[1]) return null
  return match[2] ? `${long} ${formatTimeOfDay(`${match[2]}:${match[3]}`, format)}` : long
}

/**
 * Calendar date (YYYY-MM-DD) of a date/datetime value, without a one-day
 * shift from timezone conversion.
 *
 * - Pure calendar dates and timezone-less datetime-local values
 *   ('2026-12-26T10:30', the form bookings are stored in) keep their literal
 *   date part.
 * - UTC-midnight instants ('...T00:00:00.000Z') also keep their literal date,
 *   matching formatSpentDateWithWeekday.
 * - Other timezone-bearing instants use the viewer's local calendar date.
 * Returns null for empty or invalid values.
 */
export function toCalendarDateStr(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = String(value).trim()
  if (!trimmed) return null
  if (parseCalendarDate(trimmed)) return trimmed
  const match = /^(\d{4}-\d{2}-\d{2})(?:T[\s\S]*)?$/.exec(trimmed)
  if (!match || !parseCalendarDate(match[1]!)) return null
  const datePart = match[1]!
  const rest = trimmed.slice(10)
  if (!rest) return datePart
  const hasTimezone = /Z$/i.test(trimmed) || /[+-]\d{2}:?\d{2}$/.test(trimmed)
  if (!hasTimezone) return datePart
  if (/^T00:00(?::00(?:\.0+)?)?Z$/i.test(rest)) return datePart
  const ms = Date.parse(trimmed)
  if (!Number.isFinite(ms)) return null
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export interface TripDayDateLike {
  dayNumber: number
  dateStr: string
}

export type TripTodayPhase = 'before' | 'during' | 'after'

export interface TodayOverviewInfo {
  phase: TripTodayPhase
  dayNumber: number
  /** Calendar date (YYYY-MM-DD) of the resolved day; '' when unknown. Never the raw today unless the trip is in progress. */
  dateStr: string
  title: string
}

/**
 * Resolves the "오늘 일정" section heading for TripTodayOverview.
 *
 * `dayNumber` comes from resolveCurrentTripDay (before trip -> 1, after trip
 * -> last day), but the displayed date is that day's own calendar date from
 * `days`, not today's date. Before the trip the heading therefore reads
 * '시작 전 · 첫날 일정 (Day 1 · 12월 26일 (토))' instead of pairing Day 1
 * with today's date.
 */
export function resolveTodayOverviewDay(input: {
  days: ReadonlyArray<TripDayDateLike>
  todayDateStr: string
  dayNumber: number
}): TodayOverviewInfo {
  const { days, todayDateStr, dayNumber } = input
  const first = days[0]
  const last = days[days.length - 1]
  const resolvedDay =
    days.find((d) => d.dayNumber === dayNumber) ??
    (dayNumber <= (first?.dayNumber ?? dayNumber) ? first : last)
  const dateStr = resolvedDay?.dateStr ?? ''
  if (
    !first ||
    !last ||
    !parseCalendarDate(dateStr) ||
    !parseCalendarDate(todayDateStr)
  ) {
    return { phase: 'during', dayNumber, dateStr, title: `오늘 일정 (Day ${dayNumber})` }
  }
  if (todayDateStr < first.dateStr) {
    return {
      phase: 'before',
      dayNumber,
      dateStr,
      title: `시작 전 · 첫날 일정 (Day ${dayNumber} · ${formatLongDateWithWeekday(dateStr)})`,
    }
  }
  if (todayDateStr > last.dateStr) {
    return {
      phase: 'after',
      dayNumber,
      dateStr,
      title: `마지막 날 일정 (Day ${dayNumber} · ${formatLongDateWithWeekday(dateStr)})`,
    }
  }
  return {
    phase: 'during',
    dayNumber,
    dateStr,
    title: `오늘 일정 (Day ${dayNumber} · ${formatLongDateWithWeekday(dateStr)})`,
  }
}

/**
 * Calendar date (YYYY-MM-DD) an itinerary item belongs to: its own startAt
 * calendar date when present, otherwise the trip date of its dayNumber,
 * otherwise `fallbackDateStr`.
 */
export function resolveItineraryItemDateStr(
  item: { dayNumber?: number | null; startAt?: string | null },
  days: ReadonlyArray<TripDayDateLike>,
  fallbackDateStr: string,
): string {
  const fromStartAt = item.startAt ? toCalendarDateStr(item.startAt) : null
  if (fromStartAt) return fromStartAt
  const byDay =
    item.dayNumber != null ? days.find((d) => d.dayNumber === item.dayNumber) : undefined
  return byDay?.dateStr ?? fallbackDateStr
}

/**
 * Formats an expense spentAt instant as a short date '12/25(목)'.
 * Voice-input expenses are stored as UTC-midnight of the intended calendar
 * date ('YYYY-MM-DDT00:00:00.000Z'), so that form keeps its literal date;
 * other instants use the viewer's local calendar date.
 */
export function formatSpentDateWithWeekday(value: string): string {
  const trimmed = String(value ?? '').trim()
  const utcMidnight = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?Z$/.exec(trimmed)
  if (utcMidnight) return formatDateWithWeekday(utcMidnight[1]!)
  const ms = Date.parse(trimmed)
  if (!Number.isFinite(ms)) return value
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  const localDateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return formatDateWithWeekday(localDateStr)
}
