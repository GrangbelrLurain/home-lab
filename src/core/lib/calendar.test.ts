import { describe, expect, it } from 'vitest'
import {
  addDays,
  anniversaryDateInYear,
  buildMonthGrid,
  datesBetween,
  diffDays,
  distributeOccurrences,
  eventDurationDays,
  expandEventOccurrences,
  expandEvents,
  formatDDayLabel,
  isValidTimeHHmm,
  listUpcoming,
  monthCursorOf,
  nextOccurrenceDate,
  shiftMonth,
  shouldReleaseCalendarInitialLoading,
  todayInKst,
  type CalendarEventLike,
} from './calendar'

function ev(partial: Partial<CalendarEventLike> & { id: string }): CalendarEventLike {
  return {
    kind: 'EVENT',
    title: partial.id,
    startDate: '2026-12-24',
    endDate: '2026-12-24',
    startTime: null,
    endTime: null,
    isAllDay: true,
    repeat: 'NONE',
    personUserId: null,
    ...partial,
  }
}

describe('date basics', () => {
  it('adds days across month/year boundaries without timezone shifts', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2026-02-30', 1)).toBeNull()
  })

  it('computes signed diffs', () => {
    expect(diffDays('2026-12-20', '2026-12-25')).toBe(5)
    expect(diffDays('2026-12-25', '2026-12-20')).toBe(-5)
    expect(diffDays('2026-12-20', '2026-12-20')).toBe(0)
    expect(diffDays('2026-13-01', '2026-12-20')).toBeNull()
  })

  it('lists inclusive date ranges', () => {
    expect(datesBetween('2026-12-30', '2027-01-01')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
    expect(datesBetween('2027-01-01', '2026-12-30')).toEqual([])
  })

  it('stops at 9999-12-31 instead of emitting a 5-digit year', () => {
    expect(datesBetween('9999-12-31', '9999-12-31')).toEqual(['9999-12-31'])
    expect(datesBetween('9999-12-30', '9999-12-31')).toEqual(['9999-12-30', '9999-12-31'])
  })

  it('validates HH:mm times', () => {
    expect(isValidTimeHHmm('09:30')).toBe(true)
    expect(isValidTimeHHmm('23:59')).toBe(true)
    expect(isValidTimeHHmm('24:00')).toBe(false)
    expect(isValidTimeHHmm('9:30')).toBe(false)
    expect(isValidTimeHHmm('')).toBe(false)
    expect(isValidTimeHHmm(null)).toBe(false)
  })

  it('clamps Feb 29 to Feb 28 in non-leap years', () => {
    expect(anniversaryDateInYear(2, 29, 2024)).toBe('2024-02-29')
    expect(anniversaryDateInYear(2, 29, 2025)).toBe('2025-02-28')
    expect(anniversaryDateInYear(2, 29, 2100)).toBe('2100-02-28')
  })

  it('computes KST today from an instant', () => {
    // 2026-12-22T15:30Z is already 2026-12-23 in KST.
    expect(todayInKst(new Date('2026-12-22T15:30:00Z'))).toBe('2026-12-23')
    expect(todayInKst(new Date('2026-12-22T14:59:00Z'))).toBe('2026-12-22')
  })

  it('shifts months across years', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 })
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 })
    expect(monthCursorOf('2026-12-25')).toEqual({ year: 2026, month: 12 })
  })
})

describe('expandEventOccurrences', () => {
  it('returns a NONE event once when it overlaps the range (edges inclusive)', () => {
    const event = ev({ id: 'a', startDate: '2026-12-24', endDate: '2026-12-26' })
    expect(expandEventOccurrences(event, '2026-12-26', '2026-12-31')).toHaveLength(1)
    expect(expandEventOccurrences(event, '2026-12-01', '2026-12-24')).toHaveLength(1)
    expect(expandEventOccurrences(event, '2026-12-27', '2026-12-31')).toEqual([])
    expect(expandEventOccurrences(event, '2026-12-01', '2026-12-23')).toEqual([])
  })

  it('expands YEARLY birthdays, mapping Feb 29 to Feb 28 in non-leap years', () => {
    const leap = ev({ id: 'b', kind: 'BIRTHDAY', startDate: '2000-02-29', endDate: '2000-02-29', repeat: 'YEARLY' })
    expect(expandEventOccurrences(leap, '2025-02-01', '2025-02-28').map((o) => o.startDate)).toEqual(['2025-02-28'])
    expect(expandEventOccurrences(leap, '2028-02-01', '2028-02-29').map((o) => o.startDate)).toEqual(['2028-02-29'])
    expect(expandEventOccurrences(leap, '2025-03-01', '2025-03-31')).toEqual([])
  })

  it('does not produce yearly occurrences before the original start year', () => {
    const future = ev({ id: 'c', kind: 'ANNIVERSARY', startDate: '2027-06-15', endDate: '2027-06-15', repeat: 'YEARLY' })
    expect(expandEventOccurrences(future, '2026-06-01', '2026-06-30')).toEqual([])
    expect(expandEventOccurrences(future, '2027-06-01', '2027-06-30').map((o) => o.startDate)).toEqual(['2027-06-15'])
  })

  it('handles the year boundary for yearly events', () => {
    const newYear = ev({ id: 'd', kind: 'ANNIVERSARY', startDate: '2020-01-01', endDate: '2020-01-01', repeat: 'YEARLY' })
    expect(expandEventOccurrences(newYear, '2026-12-01', '2027-01-31').map((o) => o.startDate)).toEqual(['2027-01-01'])
    const yearEnd = ev({ id: 'e', kind: 'BIRTHDAY', startDate: '2020-12-31', endDate: '2020-12-31', repeat: 'YEARLY' })
    expect(expandEventOccurrences(yearEnd, '2026-12-01', '2027-01-31').map((o) => o.startDate)).toEqual(['2026-12-31'])
  })

  it('finds occurrences anchored more than a year before the window for long yearly events', () => {
    const longEvent = ev({ id: 'long', startDate: '2020-01-01', endDate: '2022-03-10', repeat: 'YEARLY' })
    const occ = expandEventOccurrences(longEvent, '2023-01-01', '2023-01-31')
    expect(occ.map((o) => o.startDate)).toEqual(['2021-01-01', '2022-01-01', '2023-01-01'])
    expect(occ[0]).toMatchObject({ endDate: '2023-03-11' })
  })

  it('keeps multi-day duration when shifting yearly occurrences across year-end', () => {
    const trip = ev({ id: 'f', startDate: '2020-12-30', endDate: '2021-01-02', repeat: 'YEARLY' })
    expect(eventDurationDays(trip)).toBe(3)
    const occ = expandEventOccurrences(trip, '2027-01-01', '2027-01-07')
    expect(occ).toHaveLength(1)
    expect(occ[0]).toMatchObject({ startDate: '2026-12-30', endDate: '2027-01-02' })
  })

  it('sorts expanded events by date then time', () => {
    const timed = ev({ id: 't', startDate: '2026-12-24', endDate: '2026-12-24', isAllDay: false, startTime: '09:00', endTime: '10:00' })
    const allDay = ev({ id: 'a', startDate: '2026-12-24', endDate: '2026-12-24' })
    const earlier = ev({ id: 'e', startDate: '2026-12-23', endDate: '2026-12-23' })
    expect(expandEvents([timed, allDay, earlier], '2026-12-01', '2026-12-31').map((o) => o.event.id)).toEqual(['e', 'a', 't'])
  })

  it('distributes multi-day occurrences onto each touched date', () => {
    const multi = ev({ id: 'm', startDate: '2026-12-24', endDate: '2026-12-26' })
    const dated = distributeOccurrences(expandEvents([multi], '2026-12-01', '2026-12-31'), '2026-12-01', '2026-12-31')
    expect(dated.map((d) => d.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26'])
    expect(dated.every((d) => d.occurrenceStartDate === '2026-12-24')).toBe(true)
    // Clipped to the queried window
    const clipped = distributeOccurrences(expandEvents([multi], '2026-12-25', '2026-12-25'), '2026-12-25', '2026-12-25')
    expect(clipped.map((d) => d.date)).toEqual(['2026-12-25'])
  })
})

describe('D-day and upcoming', () => {
  it('formats D-day labels', () => {
    expect(formatDDayLabel(0)).toBe('D-Day')
    expect(formatDDayLabel(3)).toBe('D-3')
    expect(formatDDayLabel(-2)).toBe('D+2')
  })

  it('finds the next yearly occurrence on/after today', () => {
    const birthday = ev({ id: 'b', kind: 'BIRTHDAY', startDate: '2010-06-15', endDate: '2010-06-15', repeat: 'YEARLY' })
    expect(nextOccurrenceDate(birthday, '2026-12-22')).toBe('2027-06-15')
    expect(nextOccurrenceDate(birthday, '2026-06-15')).toBe('2026-06-15')
    const leap = ev({ id: 'l', kind: 'BIRTHDAY', startDate: '2000-02-29', endDate: '2000-02-29', repeat: 'YEARLY' })
    expect(nextOccurrenceDate(leap, '2025-03-01')).toBe('2026-02-28')
    expect(nextOccurrenceDate(leap, '2027-03-01')).toBe('2028-02-29')
  })

  it('only returns future NONE occurrences, plus today while one is in progress', () => {
    const future = ev({ id: 'f', startDate: '2026-12-25', endDate: '2026-12-25' })
    const past = ev({ id: 'p', startDate: '2026-12-01', endDate: '2026-12-01' })
    expect(nextOccurrenceDate(future, '2026-12-22')).toBe('2026-12-25')
    expect(nextOccurrenceDate(past, '2026-12-22')).toBeNull()

    const ongoingNone = ev({ id: 'o', startDate: '2026-12-20', endDate: '2026-12-24' })
    expect(nextOccurrenceDate(ongoingNone, '2026-12-22')).toBe('2026-12-22')
    expect(nextOccurrenceDate(ongoingNone, '2026-12-25')).toBeNull()
  })

  it('treats an in-progress YEARLY occurrence as today instead of next year', () => {
    const trip = ev({ id: 'ny', kind: 'BIRTHDAY', startDate: '2020-12-30', endDate: '2021-01-02', repeat: 'YEARLY' })
    expect(nextOccurrenceDate(trip, '2027-01-01')).toBe('2027-01-01')
    expect(nextOccurrenceDate(trip, '2026-12-29')).toBe('2026-12-30')

    const upcoming = listUpcoming([trip], { today: '2027-01-01' })
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0]).toMatchObject({ date: '2027-01-01', daysUntil: 0, dDayLabel: 'D-Day' })
  })

  it('dedupes overlapping legacy 366-day yearly occurrences per date', () => {
    const legacy = ev({ id: 'legacy', kind: 'EVENT', startDate: '2024-01-01', endDate: '2025-01-01', repeat: 'YEARLY' })
    const occurrences = expandEventOccurrences(legacy, '2025-01-01', '2025-01-01')
    expect(occurrences.length).toBeGreaterThan(0)
    const dated = distributeOccurrences(occurrences, '2025-01-01', '2025-01-01')
    expect(dated).toHaveLength(1)
    expect(dated[0]).toMatchObject({ date: '2025-01-01' })
  })

  it('sorts upcoming anniversaries soonest-first and respects the limit', () => {
    const today = '2026-12-22'
    const events = [
      ev({ id: 'later', kind: 'BIRTHDAY', startDate: '2010-01-05', endDate: '2010-01-05', repeat: 'YEARLY' }),
      ev({ id: 'today', kind: 'ANNIVERSARY', startDate: '2020-12-22', endDate: '2020-12-22', repeat: 'YEARLY' }),
      ev({ id: 'soon', kind: 'BIRTHDAY', startDate: '2012-12-25', endDate: '2012-12-25', repeat: 'YEARLY' }),
      ev({ id: 'plain', kind: 'EVENT', startDate: '2026-12-23', endDate: '2026-12-23' }),
    ]
    const upcoming = listUpcoming(events, { today })
    expect(upcoming.map((u) => u.event.id)).toEqual(['today', 'soon', 'later'])
    expect(upcoming.map((u) => u.daysUntil)).toEqual([0, 3, 14])
    expect(upcoming.map((u) => u.dDayLabel)).toEqual(['D-Day', 'D-3', 'D-14'])
    expect(listUpcoming(events, { today, limit: 2 }).map((u) => u.event.id)).toEqual(['today', 'soon'])
    // Explicit kinds include plain future events too
    const all = listUpcoming(events, { today, kinds: ['EVENT', 'BIRTHDAY', 'ANNIVERSARY'] })
    expect(all.map((u) => u.event.id)).toEqual(['today', 'plain', 'soon', 'later'])
  })
})

describe('buildMonthGrid', () => {
  it('builds a Sunday-start grid with whole weeks only', () => {
    // Feb 2026 starts on a Sunday and has 28 days: exactly 4 weeks.
    const feb = buildMonthGrid(2026, 2)
    expect(feb).toHaveLength(4)
    expect(feb[0]![0]).toEqual({ date: '2026-02-01', day: 1, inMonth: true })
    expect(feb[3]![6]).toEqual({ date: '2026-02-28', day: 28, inMonth: true })
    for (const week of feb) expect(week).toHaveLength(7)
  })

  it('pads the first/last weeks with adjacent-month days', () => {
    // Dec 1, 2026 is a Tuesday, so the grid starts Sun Nov 29 and has 5 weeks.
    const dec = buildMonthGrid(2026, 12)
    expect(dec).toHaveLength(5)
    expect(dec[0]![0]).toEqual({ date: '2026-11-29', day: 29, inMonth: false })
    expect(dec[0]![2]).toEqual({ date: '2026-12-01', day: 1, inMonth: true })
    expect(dec[4]![6]!.date).toBe('2027-01-02')
  })
})

describe('shouldReleaseCalendarInitialLoading', () => {
  it('keeps loading until the family list attempt finishes', () => {
    expect(shouldReleaseCalendarInitialLoading({ initialized: false, hasSelectedFamily: false, failed: false })).toBe(false)
    expect(shouldReleaseCalendarInitialLoading({ initialized: false, hasSelectedFamily: true, failed: true })).toBe(false)
  })

  it('releases after a failed family load or when there is no family', () => {
    expect(shouldReleaseCalendarInitialLoading({ initialized: true, hasSelectedFamily: false, failed: true })).toBe(true)
    expect(shouldReleaseCalendarInitialLoading({ initialized: true, hasSelectedFamily: false, failed: false })).toBe(true)
  })

  it('keeps loading while a selected family fetch is pending', () => {
    expect(shouldReleaseCalendarInitialLoading({ initialized: true, hasSelectedFamily: true, failed: false })).toBe(false)
  })
})
