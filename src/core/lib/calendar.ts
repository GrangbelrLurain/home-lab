import { daysUntilDue, isValidCalendarDate } from './tasks'

export { isValidCalendarDate }

export type FamilyEventKind = 'EVENT' | 'BIRTHDAY' | 'ANNIVERSARY'
export type FamilyEventRepeat = 'NONE' | 'YEARLY'

export const FAMILY_EVENT_KINDS: readonly FamilyEventKind[] = ['EVENT', 'BIRTHDAY', 'ANNIVERSARY']

/**
 * Longest allowed span (end - start, in days) for a single stored event.
 * Capped at 365 to keep spans within about a year; this does not fully
 * prevent overlap between consecutive YEARLY occurrences — a 365-day span
 * crossing into a leap year (e.g. 2023-01-01..2024-01-01) still shares its
 * final day with the next occurrence's start day, so date-level dedupe
 * (distributeOccurrences / server occurrence list) handles that boundary.
 */
export const MAX_EVENT_SPAN_DAYS = 365

export function isFamilyEventKind(value: string | null | undefined): value is FamilyEventKind {
  return value === 'EVENT' || value === 'BIRTHDAY' || value === 'ANNIVERSARY'
}

export function isFamilyEventRepeat(value: string | null | undefined): value is FamilyEventRepeat {
  return value === 'NONE' || value === 'YEARLY'
}

/** Default repeat for a kind: birthdays/anniversaries recur yearly, plain events do not. */
export function defaultRepeatForKind(kind: FamilyEventKind): FamilyEventRepeat {
  return kind === 'EVENT' ? 'NONE' : 'YEARLY'
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function isValidTimeHHmm(value: string | null | undefined): boolean {
  return typeof value === 'string' && TIME_RE.test(value)
}

interface DateParts { year: number; month: number; day: number }

function parseParts(value: string): DateParts | null {
  const match = DATE_RE.exec(value)
  if (!match) return null
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
  return isValidCalendarDate(value) ? parts : null
}

function pad2(n: number): string { return String(n).padStart(2, '0') }
function formatParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

export function daysInMonth(year: number, month: number): number {
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return lengths[month - 1] ?? 31
}

/** Adds whole days to a YYYY-MM-DD string (UTC math, no timezone shift). Null when invalid. */
export function addDays(dateStr: string, days: number): string | null {
  const parts = parseParts(dateStr)
  if (!parts || !Number.isSafeInteger(days)) return null
  const probe = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days))
  return formatParts(probe.getUTCFullYear(), probe.getUTCMonth() + 1, probe.getUTCDate())
}

/** Signed whole days from `from` to `to` (to - from). Null when either date is invalid. */
export function diffDays(from: string, to: string): number | null {
  return daysUntilDue(to, from)
}

/** Every date from start to end inclusive (empty when start > end or either is invalid). */
export function datesBetween(start: string, end: string): string[] {
  if (!isValidCalendarDate(start) || !isValidCalendarDate(end) || start > end) return []
  const out: string[] = []
  // addDays('9999-12-31', 1) yields a 5-digit year ('10000-01-01') whose string
  // form compares *before* '9999-12-31'; stop instead of emitting it.
  for (
    let d: string | null = start;
    d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= end;
    d = addDays(d, 1)
  ) {
    out.push(d)
  }
  return out
}

/** Anniversary date in `year` for month/day: Feb 29 becomes Feb 28 in non-leap years. */
export function anniversaryDateInYear(month: number, day: number, year: number): string {
  const clampedDay = Math.min(day, daysInMonth(year, month))
  return formatParts(year, month, clampedDay)
}

/** Weekday index (0 = Sunday) of a YYYY-MM-DD date. */
export function weekdayIndex(dateStr: string): number | null {
  const parts = parseParts(dateStr)
  if (!parts) return null
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
}

/**
 * KST calendar date (YYYY-MM-DD) for an instant. Callers pass a KST date string
 * into the pure helpers below; this only converts the current instant.
 */
export function todayInKst(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export interface CalendarEventLike {
  id: string
  kind: FamilyEventKind
  title?: string
  startDate: string
  endDate: string
  startTime?: string | null
  endTime?: string | null
  isAllDay?: boolean
  repeat: FamilyEventRepeat
  personUserId?: string | null
  createdAt?: string
}

export interface EventOccurrence<T extends CalendarEventLike = CalendarEventLike> {
  event: T
  /** Occurrence start date (equals the event start for NONE, shifted for YEARLY). */
  startDate: string
  endDate: string
}

/** Length in whole days (end - start) of an event period. */
export function eventDurationDays(event: Pick<CalendarEventLike, 'startDate' | 'endDate'>): number {
  return diffDays(event.startDate, event.endDate) ?? 0
}

/**
 * Expands an event into occurrences overlapping [from, to].
 * YEARLY events are re-anchored each year (Feb 29 -> Feb 28 in non-leap years)
 * keeping their original duration; occurrences before the original start year
 * are never produced.
 */
export function expandEventOccurrences<T extends CalendarEventLike>(
  event: T,
  from: string,
  to: string,
): Array<EventOccurrence<T>> {
  const start = parseParts(event.startDate)
  if (!start || !isValidCalendarDate(from) || !isValidCalendarDate(to) || from > to) return []
  const duration = eventDurationDays(event)
  if (event.repeat !== 'YEARLY') {
    return event.startDate <= to && event.endDate >= from
      ? [{ event, startDate: event.startDate, endDate: event.endDate }]
      : []
  }
  const fromYear = Number(from.slice(0, 4))
  const toYear = Number(to.slice(0, 4))
  // An occurrence anchored years before `from` can still overlap the window
  // when the event itself spans more than a year, so search back far enough.
  const yearsBack = Math.max(1, Math.floor(duration / 365) + 1)
  const out: Array<EventOccurrence<T>> = []
  for (let year = Math.max(start.year, fromYear - yearsBack); year <= toYear; year++) {
    const occStart = anniversaryDateInYear(start.month, start.day, year)
    if (occStart < event.startDate) continue
    const occEnd = addDays(occStart, duration)
    if (!occEnd) continue
    if (occEnd >= from && occStart <= to) out.push({ event, startDate: occStart, endDate: occEnd })
  }
  return out
}

function occurrenceSort<T extends CalendarEventLike>(a: EventOccurrence<T>, b: EventOccurrence<T>): number {
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1
  const aTime = a.event.isAllDay === false ? (a.event.startTime ?? '') : ''
  const bTime = b.event.isAllDay === false ? (b.event.startTime ?? '') : ''
  if (aTime !== bTime) return aTime < bTime ? -1 : 1
  if (a.endDate !== b.endDate) return a.endDate < b.endDate ? -1 : 1
  const aId = a.event.id ?? ''
  const bId = b.event.id ?? ''
  return aId < bId ? -1 : aId > bId ? 1 : 0
}

/** Expands many events into occurrences overlapping [from, to], sorted by date/time. */
export function expandEvents<T extends CalendarEventLike>(
  events: readonly T[],
  from: string,
  to: string,
): Array<EventOccurrence<T>> {
  return events.flatMap((e) => expandEventOccurrences(e, from, to)).sort(occurrenceSort)
}

export interface DatedOccurrence<T extends CalendarEventLike = CalendarEventLike> {
  event: T
  date: string
  occurrenceStartDate: string
  occurrenceEndDate: string
}

/** Distributes occurrences onto every calendar date they touch within [from, to] (multi-day support). */
export function distributeOccurrences<T extends CalendarEventLike>(
  occurrences: ReadonlyArray<EventOccurrence<T>>,
  from: string,
  to: string,
): Array<DatedOccurrence<T>> {
  const out: Array<DatedOccurrence<T>> = []
  const seen = new Set<string>()
  for (const occ of occurrences) {
    const start = occ.startDate < from ? from : occ.startDate
    const end = occ.endDate > to ? to : occ.endDate
    for (const date of datesBetween(start, end)) {
      // Overlapping yearly occurrences (e.g. legacy 366-day spans) must not
      // place the same event twice on one date; keep the earliest occurrence.
      const seenKey = `${occ.event.id}\0${date}`
      if (seen.has(seenKey)) continue
      seen.add(seenKey)
      out.push({ event: occ.event, date, occurrenceStartDate: occ.startDate, occurrenceEndDate: occ.endDate })
    }
  }
  return out.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    if (a.occurrenceStartDate !== b.occurrenceStartDate) return a.occurrenceStartDate < b.occurrenceStartDate ? -1 : 1
    const aTime = a.event.isAllDay === false ? (a.event.startTime ?? '') : ''
    const bTime = b.event.isAllDay === false ? (b.event.startTime ?? '') : ''
    if (aTime !== bTime) return aTime < bTime ? -1 : 1
    return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0
  })
}

/**
 * Next occurrence on/after todayStr (Feb 29 -> Feb 28 in non-leap years).
 * An occurrence already in progress (start <= today <= end) counts as today,
 * so multi-day events report D-Day instead of jumping to the next year.
 * Null when none.
 */
export function nextOccurrenceDate(event: CalendarEventLike, todayStr: string): string | null {
  const start = parseParts(event.startDate)
  if (!start || !isValidCalendarDate(todayStr)) return null
  if (event.repeat !== 'YEARLY') {
    if (event.startDate <= todayStr && todayStr <= event.endDate) return todayStr
    return event.startDate >= todayStr ? event.startDate : null
  }
  const duration = eventDurationDays(event)
  const todayYear = Number(todayStr.slice(0, 4))
  const yearsBack = Math.max(1, Math.floor(duration / 365) + 1)
  for (let year = Math.max(start.year, todayYear - yearsBack); year <= Math.max(start.year, todayYear) + 1; year++) {
    const occStart = anniversaryDateInYear(start.month, start.day, year)
    if (occStart < event.startDate) continue
    const occEnd = addDays(occStart, duration)
    if (occEnd && occStart <= todayStr && todayStr <= occEnd) return todayStr
    if (occStart >= todayStr) return occStart
  }
  return null
}

export interface UpcomingOccurrence<T extends CalendarEventLike = CalendarEventLike> {
  event: T
  date: string
  daysUntil: number
  dDayLabel: string
}

/** 'D-Day' for 0, 'D-3' for upcoming, 'D+2' for past. */
export function formatDDayLabel(daysUntil: number): string {
  if (daysUntil === 0) return 'D-Day'
  return daysUntil > 0 ? `D-${daysUntil}` : `D+${-daysUntil}`
}

/**
 * Upcoming occurrences (on/after today) sorted soonest first.
 * `kinds` defaults to birthdays/anniversaries — the "다가오는 기념일" list.
 */
export function listUpcoming<T extends CalendarEventLike>(
  events: readonly T[],
  input: { today: string; limit?: number; kinds?: readonly FamilyEventKind[] },
): Array<UpcomingOccurrence<T>> {
  if (!isValidCalendarDate(input.today)) return []
  const kinds = input.kinds ?? ['BIRTHDAY', 'ANNIVERSARY']
  const limit = input.limit === undefined ? 5 : Math.max(0, Math.floor(input.limit))
  const rows: Array<UpcomingOccurrence<T>> = []
  for (const event of events) {
    if (!kinds.includes(event.kind)) continue
    const date = nextOccurrenceDate(event, input.today)
    if (!date) continue
    const daysUntil = daysUntilDue(date, input.today) ?? 0
    rows.push({ event, date, daysUntil, dDayLabel: formatDDayLabel(daysUntil) })
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    const aTime = a.event.isAllDay === false ? (a.event.startTime ?? '') : ''
    const bTime = b.event.isAllDay === false ? (b.event.startTime ?? '') : ''
    if (aTime !== bTime) return aTime < bTime ? -1 : 1
    const aTitle = a.event.title ?? ''
    const bTitle = b.event.title ?? ''
    if (aTitle !== bTitle) return aTitle < bTitle ? -1 : 1
    return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0
  })
  return rows.slice(0, limit)
}

export interface MonthGridCell {
  date: string
  day: number
  inMonth: boolean
}

/** Sunday-start week grid covering the month (whole weeks only, 4-6 rows). */
export function buildMonthGrid(year: number, month: number): MonthGridCell[][] {
  const first = formatParts(year, month, 1)
  const firstWeekday = weekdayIndex(first) ?? 0
  const start = addDays(first, -firstWeekday) ?? first
  const lastDay = daysInMonth(year, month)
  const last = formatParts(year, month, lastDay)
  const lastWeekday = weekdayIndex(last) ?? 6
  const end = addDays(last, 6 - lastWeekday) ?? last
  const weeks: MonthGridCell[][] = []
  let cursor: string | null = start
  while (cursor && cursor <= end) {
    const week: MonthGridCell[] = []
    for (let i = 0; i < 7 && cursor; i++) {
      const parts = parseParts(cursor)
      week.push({ date: cursor, day: parts?.day ?? 0, inMonth: parts?.year === year && parts?.month === month })
      cursor = addDays(cursor, 1)
    }
    weeks.push(week)
  }
  return weeks
}

export interface MonthCursor { year: number; month: number }

export function shiftMonth(cursor: MonthCursor, delta: number): MonthCursor {
  const total = cursor.year * 12 + (cursor.month - 1) + delta
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 + 1 }
}

export function monthCursorOf(dateStr: string): MonthCursor | null {
  const parts = parseParts(dateStr)
  return parts ? { year: parts.year, month: parts.month } : null
}

/**
 * Whether the calendar page may stop showing initial loading after the family
 * list attempt finished (same rule as the tasks page): release on failure or
 * when no family is selected so ErrorState/EmptyState can render.
 */
export function shouldReleaseCalendarInitialLoading(input: {
  initialized: boolean
  hasSelectedFamily: boolean
  failed: boolean
}): boolean {
  return input.initialized && (input.failed || !input.hasSelectedFamily)
}
