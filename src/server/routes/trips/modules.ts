import { Hono } from 'hono'
import { z } from 'zod'
import { updateTripPlaceSchema } from '../../../core/schemas/trip_places'
import type { AppEnv } from '../../db/client'
import { tripAccess, tripMemberWrite } from '../../middleware/trip-access'
import {
  createBooking,
  createChecklistItem,
  createItineraryItem,
  createPlace,
  deleteBooking,
  deleteChecklistItem,
  deleteItineraryItem,
  deletePlace,
  listBookings,
  listChecklists,
  listItinerary,
  listPlaces,
  promotePlace,
  resolvePlaceUrl,
  searchPlaces,
  sortItineraryByTime,
  updateBooking,
  updateChecklistItem,
  updateItineraryItem,
  updatePlace,
  votePlace,
} from '../../services/trips'
import { validateJson } from '../common'
import { mapTripError, parseDeleteVersion, tripActor } from './helpers'

const createItineraryBody = z.object({
  dayNumber: z.number().int().positive().nullable().optional(),
  startTime: z.string().nullable().optional(),
  title: z.string().min(1),
  placeName: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  mapProvider: z.string().nullable().optional(),
  mapUrl: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  placeId: z.string().nullable().optional(),
})

const updateItineraryBody = z.object({
  version: z.number().int().positive(),
  beforeId: z.string().optional(),
  afterId: z.string().optional(),
  title: z.string().min(1).optional(),
  dayNumber: z.number().int().positive().nullable().optional(),
  startTime: z.string().nullable().optional(),
  placeName: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  mapProvider: z.string().nullable().optional(),
  mapUrl: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  placeId: z.string().nullable().optional(),
})

const sortItineraryByTimeBody = z.object({
  dayNumber: z.number().int().positive(),
})

const itinerary = new Hono<AppEnv>()
  .get('/', tripAccess('view'), async (c) => {
    try {
      return c.json({ items: await listItinerary(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/', tripAccess('edit'), tripMemberWrite, validateJson(createItineraryBody), async (c) => {
    try {
      const item = await createItineraryItem(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ item }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/sort-by-time', tripAccess('edit'), tripMemberWrite, validateJson(sortItineraryByTimeBody), async (c) => {
    try {
      return c.json(await sortItineraryByTime(c.env, tripActor(c), c.req.valid('json').dayNumber))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/:itemId', tripAccess('edit'), tripMemberWrite, validateJson(updateItineraryBody), async (c) => {
    try {
      const item = await updateItineraryItem(
        c.env,
        tripActor(c),
        c.req.param('itemId')!,
        c.req.valid('json'),
      )
      return c.json({ item })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/:itemId', tripAccess('edit'), tripMemberWrite, async (c) => {
    const parsed = await parseDeleteVersion(c, false)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(
        await deleteItineraryItem(c.env, tripActor(c), c.req.param('itemId')!, {
          version: parsed.version,
        }),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })

const createPlaceBody = z.object({
  category: z.string().min(1),
  name: z.string().min(1),
  address: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  mapProvider: z.string().nullable().optional(),
  linkUrl: z.string().url().nullable().optional(),
  memo: z.string().nullable().optional(),
})

const places = new Hono<AppEnv>()
  .get('/search', tripAccess('view'), async (c) => {
    try {
      return c.json({ results: await searchPlaces(c.env, tripActor(c), c.req.query('q') ?? '') })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .get('/', tripAccess('view'), async (c) => {
    try {
      return c.json({ places: await listPlaces(c.env, tripActor(c), c.req.query('category')) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/', tripAccess('edit'), tripMemberWrite, validateJson(createPlaceBody), async (c) => {
    try {
      const place = await createPlace(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ place }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/:placeId', tripAccess('edit'), tripMemberWrite, validateJson(updateTripPlaceSchema), async (c) => {
    try {
      const place = await updatePlace(
        c.env,
        tripActor(c),
        c.req.param('placeId')!,
        c.req.valid('json'),
      )
      return c.json({ place })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/:placeId', tripAccess('edit'), tripMemberWrite, async (c) => {
    const parsed = await parseDeleteVersion(c, true)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(await deletePlace(c.env, tripActor(c), c.req.param('placeId')!, parsed.version!))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/resolve', tripAccess('edit'), tripMemberWrite, validateJson(z.object({ url: z.string().url() })), async (c) => {
    try {
      return c.json(resolvePlaceUrl(c.env, tripActor(c), c.req.valid('json').url))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .put('/:placeId/vote', tripAccess('edit'), tripMemberWrite, validateJson(z.object({ vote: z.number().int().min(-1).max(1) })), async (c) => {
    try {
      return c.json(
        await votePlace(c.env, tripActor(c), c.req.param('placeId')!, c.req.valid('json').vote),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/:placeId/promote', tripAccess('edit'), tripMemberWrite, validateJson(z.object({ dayNumber: z.number().int().positive().nullable().optional(), beforeId: z.string().optional(), afterId: z.string().optional() })), async (c) => {
    try {
      const item = await promotePlace(
        c.env,
        tripActor(c),
        c.req.param('placeId')!,
        c.req.valid('json'),
      )
      return c.json({ item }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })

const createBookingBody = z.object({
  category: z.enum(['FLIGHT', 'STAY', 'RENTAL', 'TICKET', 'ETC']),
  title: z.string().min(1),
  confirmationCode: z.string().nullable().optional(),
  startAt: z.string().nullable().optional(),
  endAt: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
})

const updateBookingBody = z.object({
  version: z.number().int().positive(),
  category: z.enum(['FLIGHT', 'STAY', 'RENTAL', 'TICKET', 'ETC']).optional(),
  title: z.string().min(1).optional(),
  confirmationCode: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  startAt: z.string().nullable().optional(),
  endAt: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
})

const bookings = new Hono<AppEnv>()
  .get('/', tripAccess('view'), async (c) => {
    try {
      return c.json({ bookings: await listBookings(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/', tripAccess('edit'), tripMemberWrite, validateJson(createBookingBody), async (c) => {
    try {
      const booking = await createBooking(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ booking }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/:bookingId', tripAccess('edit'), tripMemberWrite, validateJson(updateBookingBody), async (c) => {
    try {
      const booking = await updateBooking(
        c.env,
        tripActor(c),
        c.req.param('bookingId')!,
        c.req.valid('json'),
      )
      return c.json({ booking })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/:bookingId', tripAccess('edit'), tripMemberWrite, async (c) => {
    const parsed = await parseDeleteVersion(c, false)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(
        await deleteBooking(c.env, tripActor(c), c.req.param('bookingId')!, {
          version: parsed.version,
        }),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })

const createChecklistBody = z.object({
  scope: z.enum(['SHARED', 'PERSONAL']),
  title: z.string().min(1),
  assigneeUserId: z.string().nullable().optional(),
  isChecked: z.boolean().optional(),
})

const updateChecklistBody = z.object({
  version: z.number().int().positive(),
  title: z.string().min(1).optional(),
  isChecked: z.boolean().optional(),
  assigneeUserId: z.string().nullable().optional(),
  beforeId: z.string().optional(),
  afterId: z.string().optional(),
})

const checklists = new Hono<AppEnv>()
  .get('/', tripAccess('view'), async (c) => {
    try {
      return c.json({ items: await listChecklists(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/', tripAccess('edit'), validateJson(createChecklistBody), async (c) => {
    try {
      const item = await createChecklistItem(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ item }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/:itemId', tripAccess('edit'), validateJson(updateChecklistBody), async (c) => {
    try {
      const item = await updateChecklistItem(
        c.env,
        tripActor(c),
        c.req.param('itemId')!,
        c.req.valid('json'),
      )
      return c.json({ item })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/:itemId', tripAccess('edit'), async (c) => {
    const parsed = await parseDeleteVersion(c, false)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(
        await deleteChecklistItem(c.env, tripActor(c), c.req.param('itemId')!, {
          version: parsed.version,
        }),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })

export const itineraryRoutes = new Hono<AppEnv>().route('/trips/:tripId/itinerary', itinerary)
export const placeRoutes = new Hono<AppEnv>().route('/trips/:tripId/places', places)
export const bookingRoutes = new Hono<AppEnv>().route('/trips/:tripId/bookings', bookings)
export const checklistRoutes = new Hono<AppEnv>().route('/trips/:tripId/checklists', checklists)
