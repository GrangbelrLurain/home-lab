import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../../db/client'
import { tripAccess, tripMemberWrite } from '../../middleware/trip-access'
import { tripDateChangePreviewSchema } from '../../../core/schemas/trips'
import {
  addTripParticipant,
  createTrip,
  deleteTrip,
  getTrip,
  listTripParticipants,
  listTrips,
  previewTripDateChange,
  removeTripParticipant,
  updateTrip,
  updateTripParticipantRole,
} from '../../services/trips'
import { validateJson } from '../common'
import { mapTripError, tripActor } from './helpers'

const createTripBody = z.object({
  hostFamilyId: z.string().min(1),
  title: z.string().min(1),
  destination: z.string().nullable().optional(),
  startDate: z.string().date(),
  endDate: z.string().date(),
  budgetAmount: z.number().int().nonnegative().safe().nullable().optional(),
  baseCurrency: z.string().length(3).default('KRW'),
  defaultExchangeRates: z.record(z.number().positive()).default({}),
  kind: z.enum(['TRIP', 'GATHERING']).optional(),
  enabledTools: z.array(z.enum(['places', 'bookings', 'checklists', 'expenses'])).optional(),
  firstPlaceName: z.string().min(1).nullable().optional(),
  participantUserIds: z.array(z.string().min(1)).max(50).optional(),
})

const updateTripBody = z.object({
  version: z.number().int().positive(),
  title: z.string().min(1).optional(),
  destination: z.string().nullable().optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  budgetAmount: z.number().int().nonnegative().safe().nullable().optional(),
  status: z.enum(['PLANNING', 'UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED']).optional(),
  kind: z.enum(['TRIP', 'GATHERING']).optional(),
  enabledTools: z.array(z.enum(['places', 'bookings', 'checklists', 'expenses'])).optional(),
  expectedUnassignedItemIds: z.array(z.string().min(1)).optional(),
})

const addParticipantBody = z.object({
  userId: z.string().min(1),
  sourceFamilyId: z.string().nullable().optional(),
  role: z.enum(['ORGANIZER', 'MEMBER', 'GUEST']),
})

const updateParticipantBody = z.object({
  role: z.enum(['ORGANIZER', 'MEMBER', 'GUEST']),
  version: z.number().int().positive(),
})

const router = new Hono<AppEnv>()
  .get('/trips', async (c) => {
    try {
      return c.json({ trips: await listTrips(c.env, { actorUserId: c.get('user').id }) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/trips', validateJson(createTripBody), async (c) => {
    try {
      const trip = await createTrip(c.env, { actorUserId: c.get('user').id }, c.req.valid('json'))
      return c.json({ trip }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .get('/trips/:tripId', tripAccess('view'), async (c) => {
    try {
      return c.json({ trip: await getTrip(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/trips/:tripId', tripAccess('edit'), tripMemberWrite, validateJson(updateTripBody), async (c) => {
    try {
      return c.json(await updateTrip(c.env, tripActor(c), c.req.valid('json')))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/trips/:tripId/date-change-preview', tripAccess('edit'), tripMemberWrite, validateJson(tripDateChangePreviewSchema), async (c) => {
    try {
      return c.json(await previewTripDateChange(c.env, tripActor(c), c.req.valid('json')))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/trips/:tripId', tripAccess('manage_participants'), async (c) => {
    try {
      return c.json(await deleteTrip(c.env, tripActor(c)))
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .get('/trips/:tripId/participants', tripAccess('view'), async (c) => {
    try {
      return c.json({ participants: await listTripParticipants(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/trips/:tripId/participants', tripAccess('manage_participants'), validateJson(addParticipantBody), async (c) => {
    try {
      const participant = await addTripParticipant(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ participant }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/trips/:tripId/participants/:userId', tripAccess('manage_participants'), validateJson(updateParticipantBody), async (c) => {
    try {
      const participant = await updateTripParticipantRole(
        c.env,
        tripActor(c),
        c.req.param('userId')!,
        c.req.valid('json'),
      )
      return c.json({ participant })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/trips/:tripId/participants/:userId', tripAccess('manage_participants'), async (c) => {
    try {
      return c.json(await removeTripParticipant(c.env, tripActor(c), c.req.param('userId')!))
    } catch (error) {
      return mapTripError(c, error)
    }
  })

export const tripRoutes = router
