import { describe, expect, it } from 'vitest'
import { planItineraryTimeSort } from './itinerary-time-sort'

function ids(items: ReadonlyArray<{ id: string }>): string[] {
  return items.map((x) => x.id)
}

describe('planItineraryTimeSort', () => {
  it('sorts timed items into the slots timed items occupied, leaving untimed items in place', () => {
    const items = [
      { id: 'a', startTime: '14:00' },
      { id: 'b', startTime: null },
      { id: 'c', startTime: '09:00' },
      { id: 'd', startTime: null },
      { id: 'e', startTime: '11:30' },
    ]
    expect(ids(planItineraryTimeSort(items))).toEqual(['c', 'b', 'e', 'd', 'a'])
  })

  it('is stable for equal times', () => {
    const items = [
      { id: 'a', startTime: '10:00' },
      { id: 'b', startTime: '10:00' },
      { id: 'c', startTime: '09:00' },
      { id: 'd', startTime: '10:00' },
    ]
    expect(ids(planItineraryTimeSort(items))).toEqual(['c', 'a', 'b', 'd'])
  })

  it('keeps an already sorted day in the same order', () => {
    const items = [
      { id: 'a', startTime: '09:00' },
      { id: 'b', startTime: null },
      { id: 'c', startTime: '18:00' },
    ]
    expect(ids(planItineraryTimeSort(items))).toEqual(['a', 'b', 'c'])
  })

  it('leaves an all-untimed day unchanged', () => {
    const items = [
      { id: 'a', startTime: null },
      { id: 'b', startTime: null },
      { id: 'c', startTime: null },
    ]
    expect(ids(planItineraryTimeSort(items))).toEqual(['a', 'b', 'c'])
  })

  it('handles empty and single-item days', () => {
    expect(planItineraryTimeSort([])).toEqual([])
    expect(ids(planItineraryTimeSort([{ id: 'x', startTime: '12:00' }]))).toEqual(['x'])
    expect(ids(planItineraryTimeSort([{ id: 'x', startTime: null }]))).toEqual(['x'])
  })

  it('treats unparsable start times as untimed slots', () => {
    const items = [
      { id: 'a', startTime: '25:00' },
      { id: 'b', startTime: '09:00' },
      { id: 'c', startTime: '08:00' },
    ]
    expect(ids(planItineraryTimeSort(items))).toEqual(['a', 'c', 'b'])
  })

  it('does not mutate the input order', () => {
    const items = [
      { id: 'a', startTime: '14:00' },
      { id: 'b', startTime: '09:00' },
    ]
    planItineraryTimeSort(items)
    expect(ids(items)).toEqual(['a', 'b'])
  })
})
