import { pathnames } from '../constants/pathnames'
import { addDays, isValidCalendarDate } from './calendar'

/** Default duration (minutes) for a timed itinerary item; the model has no end time. */
export const DEFAULT_EVENT_MINUTES = 60

export interface IcsTripContext {
  id: string
  title: string
  /** YYYY-MM-DD */
  startDate: string
  version: number
}

export interface IcsFeedItem {
  id: string
  tripId: string
  dayNumber: number
  /** HH:mm, or null for an all-day item */
  startTime: string | null
  title: string
  placeName: string | null
  address: string | null
  version: number
}

export interface BuildCalendarFeedInput {
  tripsById: ReadonlyMap<string, IcsTripContext>
  items: readonly IcsFeedItem[]
  /** Public origin of the app, without a trailing slash. */
  baseUrl: string
  now: Date
}

const CRLF = '\r\n'
const MAX_OCTETS = 75
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const encoder = new TextEncoder()

/**
 * Escapes a TEXT value (RFC 5545 §3.3.11): backslash, semicolon and comma are
 * backslash-escaped, every newline flavour becomes `\n`, and other control
 * characters are stripped so user text can never inject a property line.
 */
export function escapeIcsText(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code === 13) {
      out += '\\n'
      if (value.charCodeAt(i + 1) === 10) i++
      continue
    }
    if (code === 10) {
      out += '\\n'
      continue
    }
    if (code < 0x20 || code === 0x7f) continue
    const ch = value[i]
    if (ch === '\\' || ch === ';' || ch === ',') out += `\\${ch}`
    else out += ch
  }
  return out
}

/**
 * Folds one logical content line at 75 octets (RFC 5545 §3.1): continuation
 * lines start with a single space (counted in the limit) and a multi-byte
 * code point is never split across a fold.
 */
export function foldIcsLine(line: string): string {
  const chunks: string[] = []
  let cur = ''
  let curOctets = 0
  let limit = MAX_OCTETS
  for (const ch of line) {
    const len = encoder.encode(ch).length
    if (curOctets + len > limit) {
      chunks.push(cur)
      cur = ''
      curOctets = 0
      limit = MAX_OCTETS - 1
    }
    cur += ch
    curOctets += len
  }
  chunks.push(cur)
  return chunks.map((chunk, idx) => (idx === 0 ? chunk : ` ${chunk}`)).join(CRLF)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** YYYY-MM-DD -> YYYYMMDD */
function compactDate(dateStr: string): string {
  return dateStr.replace(/-/g, '')
}

/** UTC stamp for DTSTAMP: YYYYMMDDTHHMMSSZ */
function formatUtcStamp(d: Date): string {
  return (
    `${String(d.getUTCFullYear()).padStart(4, '0')}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  )
}

/** Strips characters that could break out of a URI property value. */
function sanitizeUri(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) continue
    out += value[i]
  }
  return out
}

function buildLocation(item: IcsFeedItem): string | null {
  const parts = [item.placeName, item.address]
    .map((p) => (p ?? '').trim())
    .filter((p) => p.length > 0)
  const unique = [...new Set(parts)]
  if (unique.length === 0) return null
  return escapeIcsText(unique.join(', '))
}

function buildEventLines(item: IcsFeedItem, trip: IcsTripContext, baseUrl: string, dtstamp: string): string[] | null {
  if (!Number.isSafeInteger(item.dayNumber) || item.dayNumber < 1) return null
  if (!isValidCalendarDate(trip.startDate)) return null
  const dateStr = addDays(trip.startDate, item.dayNumber - 1)
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null

  const link = sanitizeUri(`${baseUrl}${pathnames.tripItinerary(trip.id)}`)
  const lines: string[] = [
    'BEGIN:VEVENT',
    // Constant suffix: never derived from host, title, date or token.
    `UID:itinerary-${item.id}@home-lab`,
    `DTSTAMP:${dtstamp}`,
    `SEQUENCE:${Math.max(0, item.version + trip.version - 2)}`,
  ]

  const timeMatch = item.startTime ? TIME_RE.exec(item.startTime) : null
  if (timeMatch) {
    const startMinutes = Number(timeMatch[1]) * 60 + Number(timeMatch[2])
    const endTotal = startMinutes + DEFAULT_EVENT_MINUTES
    const endDateStr = addDays(dateStr, Math.floor(endTotal / 1440)) ?? dateStr
    const endMinutes = endTotal % 1440
    const startHHMM = `${pad2(Number(timeMatch[1]))}${pad2(Number(timeMatch[2]))}00`
    const endHHMM = `${pad2(Math.floor(endMinutes / 60))}${pad2(endMinutes % 60)}00`
    lines.push(`DTSTART;TZID=Asia/Seoul:${compactDate(dateStr)}T${startHHMM}`)
    lines.push(`DTEND;TZID=Asia/Seoul:${compactDate(endDateStr)}T${endHHMM}`)
  } else {
    const endDateStr = addDays(dateStr, 1) ?? dateStr
    lines.push(`DTSTART;VALUE=DATE:${compactDate(dateStr)}`)
    lines.push(`DTEND;VALUE=DATE:${compactDate(endDateStr)}`)
  }

  lines.push(`SUMMARY:${escapeIcsText(item.title)}`)
  const location = buildLocation(item)
  if (location !== null) lines.push(`LOCATION:${location}`)
  // Deliberately no memo, booking codes, participants or expenses: a leaked
  // URL must expose as little as possible.
  lines.push(`DESCRIPTION:${escapeIcsText(`${trip.title}\n${link}`)}`)
  lines.push(`URL:${link}`)
  if (!timeMatch) lines.push('TRANSP:TRANSPARENT')
  lines.push('END:VEVENT')
  return lines
}

/**
 * Builds the subscription feed: one VCALENDAR with an Asia/Seoul VTIMEZONE
 * (fixed UTC+9, no DST) and one VEVENT per itinerary item. Lines are folded
 * at 75 octets and terminated with CRLF, including the final line.
 */
export function buildCalendarFeed(input: BuildCalendarFeedInput): string {
  const baseUrl = input.baseUrl.replace(/\/+$/, '')
  const dtstamp = formatUtcStamp(input.now)
  const logicalLines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//home-lab//trip-calendar-feed//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:여행 일정',
    'X-WR-TIMEZONE:Asia/Seoul',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:KST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ]
  for (const item of input.items) {
    const trip = input.tripsById.get(item.tripId)
    if (!trip) continue
    const eventLines = buildEventLines(item, trip, baseUrl, dtstamp)
    if (eventLines) logicalLines.push(...eventLines)
  }
  logicalLines.push('END:VCALENDAR')
  return `${logicalLines.map(foldIcsLine).join(CRLF)}${CRLF}`
}
