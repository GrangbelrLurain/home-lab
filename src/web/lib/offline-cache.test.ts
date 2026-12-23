import { describe, expect, it } from 'vitest'
import {
  createCacheTripMessage,
  createDeleteTripCacheMessage,
  createListCachedTripsMessage,
  parseTripIdFromCacheName,
  tripCacheName,
} from './offline-cache'

describe('offline-cache protocol', () => {
  it('formats and parses trip-cache-{tripId} names', () => {
    const name = tripCacheName('trip-abc-123')
    expect(name).toBe('trip-cache-trip-abc-123')
    expect(parseTripIdFromCacheName(name)).toBe('trip-abc-123')
    expect(parseTripIdFromCacheName('family-app-shell-v1')).toBeNull()
    expect(parseTripIdFromCacheName('trip-cache-')).toBeNull()
  })

  it('builds deduplicated CACHE_TRIP message', () => {
    const msg = createCacheTripMessage('t1', [
      ' /api/v1/trips/t1/itinerary ',
      '/api/v1/trips/t1/bookings',
      '/api/v1/trips/t1/itinerary',
      '',
    ])
    expect(msg).toEqual({
      type: 'CACHE_TRIP',
      tripId: 't1',
      urls: ['/api/v1/trips/t1/itinerary', '/api/v1/trips/t1/bookings'],
    })
  })

  it('builds DELETE_TRIP_CACHE and GET_CACHED_TRIPS messages', () => {
    expect(createDeleteTripCacheMessage('t1')).toEqual({
      type: 'DELETE_TRIP_CACHE',
      tripId: 't1',
    })
    expect(createListCachedTripsMessage()).toEqual({
      type: 'GET_CACHED_TRIPS',
    })
  })
})
