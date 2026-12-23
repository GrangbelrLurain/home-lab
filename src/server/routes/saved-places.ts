import { Hono } from 'hono'
import { createSavedPlaceSchema, updateSavedPlaceSchema } from '../../core/schemas/saved_places'
import type { AppEnv } from '../db/client'
import {
  createSavedPlace,
  deleteSavedPlace,
  getSavedPlace,
  listSavedPlaces,
  SavedPlaceServiceError,
  updateSavedPlace,
  type SavedPlaceActor,
} from '../services/saved-places'
import { bad, validateJson } from './common'
import { parseDeleteVersion } from './trips/helpers'

function actor(c: { get(key: 'user'): { id: string } }): SavedPlaceActor {
  return { actorUserId: c.get('user').id }
}

function mapSavedPlaceError(c: Parameters<typeof bad>[0], error: unknown) {
  if (error instanceof SavedPlaceServiceError) {
    return bad(c, error.responseCode, error.message, error.status)
  }
  throw error
}

export const savedPlaceRoutes = new Hono<AppEnv>()
  .get('/saved-places', async (c) => {
    try {
      const places = await listSavedPlaces(c.env, actor(c), c.req.query('familyId'))
      return c.json({ places })
    } catch (error) {
      return mapSavedPlaceError(c, error)
    }
  })
  .get('/saved-places/:placeId', async (c) => {
    try {
      const place = await getSavedPlace(c.env, actor(c), c.req.param('placeId')!)
      return c.json({ place })
    } catch (error) {
      return mapSavedPlaceError(c, error)
    }
  })
  .post('/saved-places', validateJson(createSavedPlaceSchema), async (c) => {
    try {
      const place = await createSavedPlace(c.env, actor(c), c.req.valid('json'))
      return c.json({ place }, 201)
    } catch (error) {
      return mapSavedPlaceError(c, error)
    }
  })
  .patch('/saved-places/:placeId', validateJson(updateSavedPlaceSchema), async (c) => {
    try {
      const place = await updateSavedPlace(
        c.env,
        actor(c),
        c.req.param('placeId')!,
        c.req.valid('json'),
      )
      return c.json({ place })
    } catch (error) {
      return mapSavedPlaceError(c, error)
    }
  })
  .delete('/saved-places/:placeId', async (c) => {
    const parsed = await parseDeleteVersion(c, true)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(await deleteSavedPlace(c.env, actor(c), c.req.param('placeId')!, parsed.version!))
    } catch (error) {
      return mapSavedPlaceError(c, error)
    }
  })
