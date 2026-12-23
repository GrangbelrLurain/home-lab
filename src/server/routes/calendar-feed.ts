import { Hono } from 'hono'
import type { Context } from 'hono'
import { db, type AppEnv } from '../db/client'
import {
  getCalendarFeedStatus,
  issueCalendarFeed,
  loadCalendarFeed,
  looksLikeFeedToken,
  revokeCalendarFeed,
} from '../services/calendar-feed'

const FEED_NOT_FOUND_BODY = { error: { code: 'NOT_FOUND', message: 'Calendar feed not found' } } as const
const FEED_FILE_PATTERN = /^([A-Za-z0-9_-]{43})\.ics$/

function feedBaseUrl(c: Context<AppEnv>): string {
  const configured = c.env.APP_BASE_URL?.trim().replace(/\/+$/, '')
  if (configured) return configured
  const url = new URL(c.req.url)
  return `${url.protocol}//${url.host}`
}

/**
 * Public subscription endpoint. Registered before the auth middleware, so it
 * must never fall through to a 401: every malformed, unknown, rotated or
 * revoked token gets the identical 404 JSON body with no-store. The token is
 * never logged.
 */
async function handlePublicFeed(c: Context<AppEnv>) {
  c.header('Cache-Control', 'private, no-store')
  // HEAD mirrors GET headers with an empty body (calendar clients may probe
  // with HEAD); every other method stays an identical 404.
  const method = c.req.method
  if (method !== 'GET' && method !== 'HEAD') return c.json(FEED_NOT_FOUND_BODY, 404)
  const match = FEED_FILE_PATTERN.exec(c.req.path.split('/').pop() ?? '')
  const token = match?.[1] ?? ''
  if (!match || !looksLikeFeedToken(token)) return c.json(FEED_NOT_FOUND_BODY, 404)
  const ics = await loadCalendarFeed(db(c.env), token, { baseUrl: feedBaseUrl(c) })
  if (!ics) return c.json(FEED_NOT_FOUND_BODY, 404)
  c.header('Content-Type', 'text/calendar; charset=utf-8')
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Content-Disposition', 'inline; filename="trips.ics"')
  if (method === 'HEAD') return c.body(null, 200)
  return c.body(ics, 200)
}

export const publicCalendarFeedRoutes = new Hono<AppEnv>()
  .all('/calendar-feed', handlePublicFeed)
  .all('/calendar-feed/*', handlePublicFeed)

export const calendarFeedRoutes = new Hono<AppEnv>()
  .get('/me/calendar-feed', async (c) => {
    const status = await getCalendarFeedStatus(db(c.env), c.get('user').id)
    return c.json(status)
  })
  .post('/me/calendar-feed', async (c) => {
    const issued = await issueCalendarFeed(db(c.env), c.get('user').id)
    c.header('Cache-Control', 'no-store')
    return c.json(
      { url: `${feedBaseUrl(c)}/api/v1/calendar-feed/${issued.token}.ics`, createdAt: issued.createdAt },
      201,
    )
  })
  .delete('/me/calendar-feed', async (c) => {
    await revokeCalendarFeed(db(c.env), c.get('user').id)
    return c.body(null, 204)
  })
