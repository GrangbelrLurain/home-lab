import { describe, expect, it } from 'vitest'
import {
  formatDateRangeWithWeekday,
  formatDateTimeLocalWithWeekday,
  formatDateTimeWithWeekday,
  formatDateWithWeekday,
  formatDayLabel,
  formatFullDateWithWeekday,
  formatLongDateWithWeekday,
  formatSpentDateWithWeekday,
  getWeekdayIndex,
  getWeekdayLabel,
  parseCalendarDate,
} from './format-date'

describe('calendar date parsing', () => {
  it('parses strict YYYY-MM-DD dates', () => {
    expect(parseCalendarDate('2026-12-25')).toEqual({ year: 2026, month: 12, day: 25 })
    expect(parseCalendarDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
  })

  it('rejects impossible or malformed dates', () => {
    expect(parseCalendarDate('2026-02-30')).toBeNull()
    expect(parseCalendarDate('2023-02-29')).toBeNull()
    expect(parseCalendarDate('2026-13-01')).toBeNull()
    expect(parseCalendarDate('2026-12-25T10:00')).toBeNull()
    expect(parseCalendarDate('12/25')).toBeNull()
    expect(parseCalendarDate('')).toBeNull()
  })
})

describe('weekday labels for calendar dates', () => {
  it('computes weekdays from the literal calendar date', () => {
    expect(getWeekdayLabel('2023-01-01')).toBe('일')
    expect(getWeekdayLabel('2024-01-01')).toBe('월')
    expect(getWeekdayLabel('2024-02-29')).toBe('목')
    expect(getWeekdayLabel('2000-01-01')).toBe('토')
    expect(getWeekdayIndex('2024-01-01')).toBe(1)
    expect(getWeekdayLabel('not-a-date')).toBeNull()
  })

  it('formats short, long, full, and range labels', () => {
    // 2026-12-25 is a Friday, 2026-12-27 is a Sunday.
    expect(formatDateWithWeekday('2026-12-25')).toBe('12/25(금)')
    expect(formatLongDateWithWeekday('2026-12-25')).toBe('12월 25일 (금)')
    expect(formatFullDateWithWeekday('2026-12-25')).toBe('2026년 12월 25일 (금)')
    expect(formatDateRangeWithWeekday('2026-12-25', '2026-12-27')).toBe('12/25(금) ~ 12/27(일)')
    expect(formatDayLabel(1, '2026-12-25')).toBe('Day 1 · 12/25(금)')
  })

  it('returns invalid input unchanged for display formats', () => {
    expect(formatDateWithWeekday('미정')).toBe('미정')
    expect(formatLongDateWithWeekday('')).toBe('')
    expect(formatDayLabel(2, '')).toBe('Day 2')
  })
})

describe('datetime-local and instant formatting', () => {
  it('formats datetime-local values with the picked calendar weekday', () => {
    expect(formatDateTimeLocalWithWeekday('2026-12-25T14:30')).toBe('12월 25일 (금) 14:30')
    expect(formatDateTimeLocalWithWeekday('2026-12-25')).toBe('12월 25일 (금)')
    expect(formatDateTimeLocalWithWeekday('')).toBeNull()
    expect(formatDateTimeLocalWithWeekday('2026-02-30T10:00')).toBeNull()
  })

  it('includes a weekday for instant datetimes and handles empty/invalid values', () => {
    const formatted = formatDateTimeWithWeekday('2026-12-25T05:00:00.000Z')
    expect(formatted).toContain('(금)')
    expect(formatDateTimeWithWeekday(null)).toBeNull()
    expect(formatDateTimeWithWeekday('')).toBeNull()
    expect(formatDateTimeWithWeekday('invalid')).toBe('invalid')
  })

  it('keeps UTC-midnight expense dates on their literal calendar date', () => {
    expect(formatSpentDateWithWeekday('2026-12-25T00:00:00.000Z')).toBe('12/25(금)')
    expect(formatSpentDateWithWeekday('invalid')).toBe('invalid')
  })
})
