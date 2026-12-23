import { describe, expect, it } from 'vitest'
import type { FamilyEventOccurrenceItem } from './api-client'
import {
  calendarEventFormFromEvent,
  calendarEventFormTimeError,
  calendarEventPayloadFromForm,
  defaultCalendarEventForm,
  familyEventKindLabel,
  groupOccurrencesByDate,
  monthTitleLabel,
  personDisplayLabel,
} from './calendar-helpers'

function occ(partial: Partial<FamilyEventOccurrenceItem> & { id: string }): FamilyEventOccurrenceItem {
  return {
    familyId: 'f1',
    kind: 'EVENT',
    title: partial.id,
    note: null,
    startDate: '2026-12-24',
    endDate: '2026-12-24',
    startTime: null,
    endTime: null,
    isAllDay: true,
    repeat: 'NONE',
    personUserId: null,
    createdBy: 'alice',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    version: 1,
    occurrenceStartDate: '2026-12-24',
    occurrenceEndDate: '2026-12-24',
    ...partial,
  }
}

describe('calendar form defaults and payloads', () => {
  it('seeds a blank all-day form on the tapped date', () => {
    expect(defaultCalendarEventForm('2026-12-25')).toMatchObject({
      kind: 'EVENT', startDate: '2026-12-25', endDate: '2026-12-25', isAllDay: true, repeat: 'NONE',
    })
  })

  it('keeps timed-event times but drops them for all-day events', () => {
    const base = { ...defaultCalendarEventForm('2026-12-25'), title: '점심', startTime: '12:00', endTime: '13:00' }
    expect(calendarEventPayloadFromForm({ ...base, isAllDay: false })).toMatchObject({
      startTime: '12:00', endTime: '13:00', isAllDay: false,
    })
    expect(calendarEventPayloadFromForm({ ...base, isAllDay: true })).toMatchObject({
      startTime: null, endTime: null, isAllDay: true,
    })
  })

  it('forces birthdays to a single all-day yearly event with the person kept', () => {
    const payload = calendarEventPayloadFromForm({
      ...defaultCalendarEventForm('1990-12-25'),
      kind: 'BIRTHDAY', title: '생일', repeat: 'YEARLY', personUserId: 'bob', endDate: '1990-12-27',
    })
    expect(payload).toMatchObject({
      kind: 'BIRTHDAY', endDate: '1990-12-25', isAllDay: true, startTime: null, personUserId: 'bob', repeat: 'YEARLY',
    })
  })

  it('drops the person field for non-birthday kinds', () => {
    const payload = calendarEventPayloadFromForm({
      ...defaultCalendarEventForm('2020-12-25'),
      kind: 'ANNIVERSARY', title: '기념일', personUserId: 'bob',
    })
    expect(payload.personUserId).toBeNull()
  })

  it('round-trips an existing event into form state', () => {
    const form = calendarEventFormFromEvent(occ({
      id: 'e1', kind: 'BIRTHDAY', title: '아빠 생신', startDate: '1960-05-05', endDate: '1960-05-05',
      repeat: 'YEARLY', personUserId: 'bob',
    }))
    expect(form).toMatchObject({ kind: 'BIRTHDAY', startDate: '1960-05-05', personUserId: 'bob', repeat: 'YEARLY' })
  })

  it('labels kinds in Korean', () => {
    expect(familyEventKindLabel('EVENT')).toBe('일정')
    expect(familyEventKindLabel('BIRTHDAY')).toBe('생일')
    expect(familyEventKindLabel('ANNIVERSARY')).toBe('기념일')
  })
})

describe('groupOccurrencesByDate', () => {
  it('spreads multi-day occurrences across every touched date', () => {
    const byDate = groupOccurrencesByDate([
      occ({ id: 'trip', occurrenceStartDate: '2026-12-24', occurrenceEndDate: '2026-12-26' }),
      occ({ id: 'party', occurrenceStartDate: '2026-12-25', occurrenceEndDate: '2026-12-25' }),
    ], '2026-12-01', '2026-12-31')
    expect(byDate.get('2026-12-24')?.map((o) => o.id)).toEqual(['trip'])
    expect(byDate.get('2026-12-25')?.map((o) => o.id)).toEqual(['trip', 'party'])
    expect(byDate.get('2026-12-26')?.map((o) => o.id)).toEqual(['trip'])
    expect(byDate.get('2026-12-27')).toBeUndefined()
  })

  it('clips occurrences to the visible window', () => {
    const byDate = groupOccurrencesByDate([
      occ({ id: 'long', occurrenceStartDate: '2026-11-20', occurrenceEndDate: '2027-02-10' }),
    ], '2026-12-24', '2026-12-26')
    expect([...byDate.keys()]).toEqual(['2026-12-24', '2026-12-25', '2026-12-26'])
    expect(byDate.get('2026-12-25')?.map((o) => o.id)).toEqual(['long'])
  })
})

describe('person and time helpers (review regression)', () => {
  const members = [
    { id: 'alice', name: '앨리스' },
    { id: 'bob', name: '밥' },
  ]

  it('labels a departed person explicitly instead of blank', () => {
    expect(personDisplayLabel('bob', members)).toBe('밥')
    expect(personDisplayLabel('ghost', members)).toBe('탈퇴한 구성원')
    expect(personDisplayLabel(null, members)).toBeNull()
    expect(personDisplayLabel('', members)).toBeNull()
  })

  it('rejects same-day endTime before startTime in the form', () => {
    const base = { ...defaultCalendarEventForm('2026-12-25'), title: '회의', isAllDay: false }
    expect(calendarEventFormTimeError({ ...base, startTime: '11:00', endTime: '10:00' })).toBeTruthy()
    expect(calendarEventFormTimeError({ ...base, startTime: '10:00', endTime: '11:00' })).toBeNull()
    expect(calendarEventFormTimeError({ ...base, isAllDay: true, startTime: '11:00', endTime: '10:00' })).toBeNull()
    expect(
      calendarEventFormTimeError({ ...base, endDate: '2026-12-26', startTime: '11:00', endTime: '10:00' }),
    ).toBeNull()
  })

  it('dedupes overlapping occurrences of the same event on one date', () => {
    const byDate = groupOccurrencesByDate([
      occ({ id: 'legacy', occurrenceStartDate: '2024-01-01', occurrenceEndDate: '2025-01-01' }),
      occ({ id: 'legacy', occurrenceStartDate: '2025-01-01', occurrenceEndDate: '2026-01-02' }),
    ], '2025-01-01', '2025-01-01')
    expect(byDate.get('2025-01-01')?.map((o) => o.id)).toEqual(['legacy'])
  })
})

describe('misc calendar helpers', () => {
  it('labels the month header', () => {
    expect(monthTitleLabel(2026, 12)).toBe('2026년 12월')
  })
})
