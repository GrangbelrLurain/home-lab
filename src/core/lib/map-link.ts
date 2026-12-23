export type Coordinates = { lat: number; lng: number }
export function parseGoogleMapsCoordinates(input: string): Coordinates | null {
  try {
    const url = new URL(input)
    if (!/(^|\.)google\.(?:com|[a-z]{2,3}|co\.[a-z]{2})$/i.test(url.hostname) && url.hostname !== 'maps.app.goo.gl') return null
    const source = decodeURIComponent(url.href)
    const match = source.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/)
      ?? source.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/)
      ?? source.match(/[?&](?:q|ll)=(-?\d+(?:\.\d+)?)(?:%2C|,|%20|\s)+(-?\d+(?:\.\d+)?)/i)
    if (!match) return null
    const lat = Number(match[1]), lng = Number(match[2])
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null
  } catch { return null }
}
export function externalMapUrl(provider: string | null, input: { name?: string; lat?: number | null; lng?: number | null; linkUrl?: string | null }): string | null {
  const query = input.lat != null && input.lng != null ? `${input.lat},${input.lng}` : input.name
  if (!query) return input.linkUrl ?? null
  const encoded = encodeURIComponent(query)
  if (provider === 'NAVER') return `https://map.naver.com/p/search/${encoded}`
  if (provider === 'GOOGLE') return `https://www.google.com/maps/search/?api=1&query=${encoded}`
  return input.linkUrl ?? null
}
/** Whole days from `fromDate` to `toDate` (positive when `toDate` is later). NaN for invalid dates. */
export function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return NaN
  return Math.round((to - from) / 86400000)
}

/** Adds whole days to a YYYY-MM-DD calendar date. */
export function addDaysToDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  parsed.setUTCDate(parsed.getUTCDate() + days)
  return parsed.toISOString().slice(0, 10)
}

export type DateShiftChangeKind = 'shifted' | 'archived' | 'archive-shifted' | 'restored'

export interface DateShiftChange {
  id: string
  kind: DateShiftChangeKind
  /** Target day_number (null when the item ends up archived). */
  dayNumber: number | null
  /** Target archive_day_number (null when the item ends up assigned). May be <= 0 for dates before the new start. */
  archiveDayNumber: number | null
}

/**
 * Plans a trip date change that keeps itinerary items on their calendar date.
 *
 * `shift` is (newStart - oldStart) in days, so every item's day number moves
 * by `-shift`: starting earlier (negative shift) pushes items to later day
 * numbers, starting later pulls them earlier. Assigned items landing outside
 * 1..duration are archived (`archived`); already-archived items are shifted
 * the same way (`archive-shifted`) and restored (`restored`) when their
 * calendar date is inside the new range again. Plain unassigned items
 * (day_number and archive_day_number both null) never change.
 */
export function planDateShift(
  items: { id: string; dayNumber: number | null; archiveDayNumber?: number | null }[],
  shift: number,
  duration: number,
): DateShiftChange[] {
  const changes: DateShiftChange[] = []
  for (const item of items) {
    if (item.dayNumber !== null) {
      const day = item.dayNumber - shift
      if (day >= 1 && day <= duration) {
        if (day !== item.dayNumber) {
          changes.push({ id: item.id, kind: 'shifted', dayNumber: day, archiveDayNumber: null })
        }
      } else {
        changes.push({ id: item.id, kind: 'archived', dayNumber: null, archiveDayNumber: day })
      }
    } else if (item.archiveDayNumber !== null && item.archiveDayNumber !== undefined) {
      const day = item.archiveDayNumber - shift
      if (day >= 1 && day <= duration) {
        changes.push({ id: item.id, kind: 'restored', dayNumber: day, archiveDayNumber: null })
      } else if (day !== item.archiveDayNumber) {
        changes.push({ id: item.id, kind: 'archive-shifted', dayNumber: null, archiveDayNumber: day })
      }
    }
  }
  return changes
}
