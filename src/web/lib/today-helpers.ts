import type { BookingItem } from './api-client'
import { computeTripDays } from './trip-helpers'

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 일정 기간(startDate ~ endDate) 중 오늘 날짜에 해당하는 일차(1..N)를 반환한다.
 * 시작 전이면 1일차, 종료 후면 마지막 일차를 반환한다.
 */
export function resolveCurrentTripDay(
  startDate: string,
  endDate: string,
  now: Date = new Date(),
): number {
  const days = computeTripDays(startDate, endDate)
  if (days.length === 0) return 1
  const todayStr = toLocalDateStr(now)
  const exact = days.find((d) => d.dateStr === todayStr)
  if (exact) return exact.dayNumber
  if (todayStr < days[0]!.dateStr) return 1
  return days[days.length - 1]!.dayNumber
}

/**
 * 현재 시각 이후의 가장 가까운 예약을 고른다.
 * 미래 예약이 없으면 날짜가 있는 예약 중 가장 이른 항목을 반환한다.
 */
export function pickNextBooking(
  bookings: BookingItem[],
  now: Date = new Date(),
): BookingItem | null {
  if (bookings.length === 0) return null
  const nowMs = now.getTime()
  const withTime = bookings
    .map((b) => ({
      item: b,
      ms: b.startAt ? Date.parse(b.startAt) : Number.NaN,
    }))
    .filter((x) => Number.isFinite(x.ms))
    .sort((a, b) => a.ms - b.ms)

  const upcoming = withTime.find((x) => x.ms >= nowMs)
  if (upcoming) return upcoming.item
  if (withTime.length > 0) return withTime[0]!.item
  return bookings[0] ?? null
}

/**
 * 빠른 지출 입력에서 금액 프리셋(+1천, +5천, +1만, +5만)을 누적한다.
 */
export function applyAmountDelta(currentValue: string, delta: number): string {
  const current = Math.max(0, Math.round(Number(currentValue) || 0))
  const next = Math.max(0, current + delta)
  return next === 0 ? '' : String(next)
}
