import { describe, expect, it } from 'vitest'
import type { BookingItem } from './api-client'
import { applyAmountDelta, pickNextBooking, resolveCurrentTripDay } from './today-helpers'

describe('resolveCurrentTripDay', () => {
  it('returns 1 when current date is before trip start', () => {
    expect(resolveCurrentTripDay('2026-12-20', '2026-12-22', new Date(2026, 11, 18))).toBe(1)
  })

  it('returns matching day number during trip', () => {
    expect(resolveCurrentTripDay('2026-12-20', '2026-12-22', new Date(2026, 11, 21))).toBe(2)
  })

  it('returns last day when current date is after trip end', () => {
    expect(resolveCurrentTripDay('2026-12-20', '2026-12-22', new Date(2026, 11, 25))).toBe(3)
  })
})

describe('pickNextBooking', () => {
  const base: Omit<BookingItem, 'id' | 'title' | 'startAt'> = {
    tripId: 't1',
    category: 'STAY',
    confirmationCode: 'ABC123',
    endAt: null,
    address: null,
    memo: null,
    version: 1,
  }

  it('returns null for empty list', () => {
    expect(pickNextBooking([], new Date('2026-12-20T10:00:00Z'))).toBeNull()
  })

  it('picks earliest upcoming booking after now', () => {
    const items: BookingItem[] = [
      { ...base, id: 'b1', title: '지난 예약', startAt: '2026-12-19T12:00:00Z' },
      { ...base, id: 'b2', title: '다다음 예약', startAt: '2026-12-21T15:00:00Z' },
      { ...base, id: 'b3', title: '다음 예약', startAt: '2026-12-20T14:00:00Z' },
    ]
    expect(pickNextBooking(items, new Date('2026-12-20T10:00:00Z'))?.id).toBe('b3')
  })

  it('falls back to earliest dated booking if all are in the past', () => {
    const items: BookingItem[] = [
      { ...base, id: 'b1', title: '둘째', startAt: '2026-12-19T12:00:00Z' },
      { ...base, id: 'b2', title: '첫째', startAt: '2026-12-18T12:00:00Z' },
    ]
    expect(pickNextBooking(items, new Date('2026-12-20T10:00:00Z'))?.id).toBe('b2')
  })
})

describe('applyAmountDelta', () => {
  it('accumulates preset amounts cleanly', () => {
    expect(applyAmountDelta('', 10000)).toBe('10000')
    expect(applyAmountDelta('10000', 5000)).toBe('15000')
    expect(applyAmountDelta('5000', -5000)).toBe('')
  })
})
