import { describe, expect, it } from 'vitest'
import {
  formatDateWithWeekday,
  resolveItineraryItemDateStr,
  resolveTodayOverviewDay,
  toCalendarDateStr,
  type TripDayDateLike,
} from './format-date'

// 2026-12-26 is a Saturday (토); the trip runs 12/26-12/28.
const days: TripDayDateLike[] = [
  { dayNumber: 1, dateStr: '2026-12-26' },
  { dayNumber: 2, dateStr: '2026-12-27' },
  { dayNumber: 3, dateStr: '2026-12-28' },
]

describe('resolveTodayOverviewDay', () => {
  it('before the trip: labels Day 1 with its own date, not today', () => {
    const info = resolveTodayOverviewDay({ days, todayDateStr: '2026-12-21', dayNumber: 1 })
    expect(info.phase).toBe('before')
    expect(info.dateStr).toBe('2026-12-26')
    expect(info.title).toBe('시작 전 · 첫날 일정 (Day 1 · 12월 26일 (토))')
  })

  it('during the trip: keeps 오늘 일정 with today matching the day date', () => {
    const info = resolveTodayOverviewDay({ days, todayDateStr: '2026-12-27', dayNumber: 2 })
    expect(info.phase).toBe('during')
    expect(info.dateStr).toBe('2026-12-27')
    expect(info.title).toBe('오늘 일정 (Day 2 · 12월 27일 (일))')
  })

  it('during the trip on the first and last days counts as during', () => {
    expect(
      resolveTodayOverviewDay({ days, todayDateStr: '2026-12-26', dayNumber: 1 }).phase,
    ).toBe('during')
    expect(
      resolveTodayOverviewDay({ days, todayDateStr: '2026-12-28', dayNumber: 3 }).title,
    ).toBe('오늘 일정 (Day 3 · 12월 28일 (월))')
  })

  it('after the trip: labels the last day with its own date, not today', () => {
    const info = resolveTodayOverviewDay({ days, todayDateStr: '2026-12-30', dayNumber: 3 })
    expect(info.phase).toBe('after')
    expect(info.dateStr).toBe('2026-12-28')
    expect(info.title).toBe('마지막 날 일정 (Day 3 · 12월 28일 (월))')
  })

  it('falls back to a dateless heading when trip days are unknown', () => {
    const info = resolveTodayOverviewDay({ days: [], todayDateStr: '2026-12-21', dayNumber: 1 })
    expect(info.dateStr).toBe('')
    expect(info.title).toBe('오늘 일정 (Day 1)')
  })
})

describe('resolveItineraryItemDateStr', () => {
  it("uses the item's own dayNumber date regardless of today", () => {
    expect(resolveItineraryItemDateStr({ dayNumber: 1 }, days, '2026-12-21')).toBe('2026-12-26')
    expect(formatDateWithWeekday(resolveItineraryItemDateStr({ dayNumber: 1 }, days, '2026-12-21'))).toBe(
      '12/26(토)',
    )
    expect(resolveItineraryItemDateStr({ dayNumber: 3 }, days, '2026-12-21')).toBe('2026-12-28')
  })

  it("prioritizes the item's startAt calendar date when present", () => {
    expect(
      resolveItineraryItemDateStr({ dayNumber: 2, startAt: '2026-12-26T10:30' }, days, '2026-12-21'),
    ).toBe('2026-12-26')
    expect(
      resolveItineraryItemDateStr({ dayNumber: null, startAt: '2026-12-26T00:00:00.000Z' }, days, ''),
    ).toBe('2026-12-26')
  })

  it('falls back when neither startAt nor dayNumber resolve', () => {
    expect(resolveItineraryItemDateStr({ dayNumber: 99, startAt: null }, days, '2026-12-26')).toBe(
      '2026-12-26',
    )
  })
})

describe('toCalendarDateStr', () => {
  it('keeps literal calendar dates without timezone shift', () => {
    expect(toCalendarDateStr('2026-12-26')).toBe('2026-12-26')
    // Timezone-less datetime-local values (booking storage form) keep their date part in any timezone.
    expect(toCalendarDateStr('2026-12-26T10:30')).toBe('2026-12-26')
    expect(toCalendarDateStr('2026-12-26T00:30')).toBe('2026-12-26')
  })

  it('keeps UTC-midnight instants on their literal date', () => {
    expect(toCalendarDateStr('2026-12-26T00:00:00.000Z')).toBe('2026-12-26')
    expect(toCalendarDateStr('2026-12-26T00:00:00Z')).toBe('2026-12-26')
  })

  it('returns null for empty or impossible dates', () => {
    expect(toCalendarDateStr('')).toBeNull()
    expect(toCalendarDateStr(null)).toBeNull()
    expect(toCalendarDateStr(undefined)).toBeNull()
    expect(toCalendarDateStr('2026-02-30T10:00')).toBeNull()
    expect(toCalendarDateStr('not-a-date')).toBeNull()
  })
})
