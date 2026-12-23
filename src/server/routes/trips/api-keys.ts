import { Hono } from 'hono'
import type { Context } from 'hono'
import { createApiKeySchema } from '../../../core/schemas/trip_api_keys'
import { db, type AppEnv } from '../../db/client'
import { ApiKeyError, issueApiKey, listApiKeys, revokeApiKey } from '../../services/trip-api-keys/service'
import { bad, validateJson } from '../common'

const handleError = (c: Context<AppEnv>, error: unknown) => {
  if (error instanceof ApiKeyError) return bad(c, error.code, error.message, error.status)
  throw error
}

const apiKeys = new Hono<AppEnv>()
  .get('/', async (c) => {
    try {
      const keys = await listApiKeys(db(c.env), { tripId: c.req.param('tripId')!, actorUserId: c.get('user').id })
      return c.json({ keys })
    } catch (error) {
      return handleError(c, error)
    }
  })
  .post('/', validateJson(createApiKeySchema), async (c) => {
    const v = c.req.valid('json')
    try {
      const expiresAt = v.expiresInDays ? new Date(Date.now() + v.expiresInDays * 86400000).toISOString() : null
      const issued = await issueApiKey(db(c.env), {
        tripId: c.req.param('tripId')!, actorUserId: c.get('user').id, name: v.name, scope: v.scope, expiresAt,
      })
      return c.json({
        key: {
          id: issued.id, name: issued.name, keyPrefix: issued.keyPrefix, scope: issued.scope,
          createdBy: c.get('user').id, expiresAt: issued.expiresAt, revokedAt: null, lastUsedAt: null, createdAt: issued.createdAt,
        },
        rawKey: issued.rawKey,
      }, 201)
    } catch (error) {
      return handleError(c, error)
    }
  })
  .delete('/:keyId', async (c) => {
    try {
      await revokeApiKey(db(c.env), { tripId: c.req.param('tripId')!, actorUserId: c.get('user').id, keyId: c.req.param('keyId')! })
      return c.body(null, 204)
    } catch (error) {
      return handleError(c, error)
    }
  })

export const apiKeyRoutes = new Hono<AppEnv>().route('/trips/:tripId/api-keys', apiKeys)
