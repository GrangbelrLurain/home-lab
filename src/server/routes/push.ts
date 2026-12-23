import { Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, type AppEnv } from '../db/client'
import { pushSubscriptions } from '../db/schema'
import { bad, now, uuid, validateJson } from './common'

const subscriptionRoutes = new Hono<AppEnv>()
  .post('/', validateJson(z.object({ endpoint: z.string().url().refine((value) => new URL(value).protocol === 'https:', { message: 'Push endpoints must use HTTPS' }), keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }).optional(), p256dh: z.string().min(1).optional(), auth: z.string().min(1).optional(), userAgent: z.string().optional() }).refine((input) => Boolean((input.keys?.p256dh || input.p256dh) && (input.keys?.auth || input.auth)), { message: 'Push keys are required' })), async (c) => {
    const input = c.req.valid('json'), database = db(c.env), userId = c.get('user').id
    const [existing] = await database.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, input.endpoint)).limit(1)
    if (existing && existing.userId !== userId) return bad(c, 'PUSH_ENDPOINT_OWNED', 'Push endpoint belongs to another account', 409)
    const row = { id: existing?.id ?? uuid(), userId, endpoint: input.endpoint, p256dh: input.keys?.p256dh ?? input.p256dh!, auth: input.keys?.auth ?? input.auth!, userAgent: input.userAgent ?? null, createdAt: now() }
    if (existing) await database.update(pushSubscriptions).set({ userId, p256dh: row.p256dh, auth: row.auth, userAgent: row.userAgent }).where(eq(pushSubscriptions.id, existing.id))
    else await database.insert(pushSubscriptions).values(row)
    return c.json({ subscriptionId: row.id }, existing ? 200 : 201)
  })
  .delete('/', validateJson(z.object({ endpoint: z.string().url() })), async (c) => {
    await db(c.env).delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, c.req.valid('json').endpoint), eq(pushSubscriptions.userId, c.get('user').id)))
    return c.json({ ok: true })
  })

export const pushRoutes = new Hono<AppEnv>()
  .get('/push/public-key', async (c) => {
    if (c.env.PUSH_MODE === 'mock') return c.json({ publicKey: 'BElxmockPushPublicKeyForUnitTests000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000' })
    if (!c.env.VAPID_PUBLIC_KEY) return bad(c, 'PUSH_UNAVAILABLE', 'Push is not configured', 409)
    return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY })
  })
  .route('/push/subscriptions', subscriptionRoutes)
  // Keep the UI worker's pre-release pathname working while it adopts the canonical API path.
  .route('/notifications/push-subscriptions', subscriptionRoutes)
