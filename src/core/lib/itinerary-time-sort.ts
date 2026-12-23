import { parseTimeParts } from './time-format'

export interface TimeSortItem {
  id: string
  startTime: string | null
}

/**
 * Plans a stable time sort for one day's itinerary items (given in their
 * current order): items with a valid startTime are sorted ascending by
 * time (equal times keep their current relative order) and written back
 * into the slots previously occupied by timed items, while untimed items
 * keep their exact positions.
 */
export function planItineraryTimeSort<T extends TimeSortItem>(items: readonly T[]): T[] {
  const timed: Array<{ item: T; minutes: number; index: number }> = []
  items.forEach((item, index) => {
    const parts = item.startTime ? parseTimeParts(item.startTime) : null
    if (parts) {
      timed.push({ item, minutes: parts.hour * 60 + parts.minute, index })
    }
  })
  timed.sort((a, b) => a.minutes - b.minutes || a.index - b.index)

  const result = [...items]
  let cursor = 0
  items.forEach((item, index) => {
    if (item.startTime && parseTimeParts(item.startTime)) {
      result[index] = timed[cursor++]!.item
    }
  })
  return result
}
