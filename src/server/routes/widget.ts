import { Hono } from 'hono'
import type { Context } from 'hono'
import { db, type AppEnv } from '../db/client'
import {
  agentStatusBodySchema,
  buildWidgetDashboard,
  putAgentStatus,
} from '../services/widget-dashboard'
import {
  authenticateWidgetToken,
  getWidgetTokenStatuses,
  issueWidgetToken,
  revokeWidgetToken,
  type WidgetTokenScope,
} from '../services/widget-tokens'
import { extractBearer } from '../services/trip-api-keys/crypto'

/**
 * One identical 401 body for every widget-token failure (missing, malformed,
 * wrong scope, unknown, rotated, revoked): callers must not be able to tell
 * the cases apart. Tokens are accepted only in Authorization: Bearer, never
 * logged, and never via the URL.
 */
const WIDGET_UNAUTHORIZED_BODY = {
  error: { code: 'UNAUTHORIZED', message: 'Invalid widget token' },
} as const

const MAX_AGENT_STATUS_BODY_BYTES = 16 * 1024

function baseUrl(c: Context<AppEnv>): string {
  const configured = c.env.APP_BASE_URL?.trim().replace(/\/+$/, '')
  if (configured) return configured
  const url = new URL(c.req.url)
  return `${url.protocol}//${url.host}`
}

function isWidgetScope(value: string | undefined): value is WidgetTokenScope {
  return value === 'READ' || value === 'PUSH'
}

function invalidScope(c: Context<AppEnv>) {
  return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid widget token scope' } }, 400)
}

/**
 * GET /widget/dashboard (READ token). Registered before the session auth
 * middleware: the bearer token is the only credential. lat/lon are optional
 * but must arrive together and in range.
 */
async function handleDashboard(c: Context<AppEnv>) {
  c.header('Cache-Control', 'private, no-store')
  if (c.req.method !== 'GET') return c.json(WIDGET_UNAUTHORIZED_BODY, 401)
  const auth = await authenticateWidgetToken(
    db(c.env),
    extractBearer(c.req.header('Authorization')),
    'READ',
  )
  if (!auth) return c.json(WIDGET_UNAUTHORIZED_BODY, 401)

  const latRaw = c.req.query('lat')
  const lonRaw = c.req.query('lon')
  let location: { lat: number; lon: number } | null = null
  if (latRaw !== undefined || lonRaw !== undefined) {
    const lat = latRaw !== undefined && latRaw.trim() !== '' ? Number(latRaw) : Number.NaN
    const lon = lonRaw !== undefined && lonRaw.trim() !== '' ? Number(lonRaw) : Number.NaN
    if (
      latRaw === undefined ||
      lonRaw === undefined ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid lat/lon' } }, 400)
    }
    location = { lat, lon }
  }

  const dashboard = await buildWidgetDashboard(db(c.env), auth.userId, {
    baseUrl: baseUrl(c),
    location,
  })
  return c.json(dashboard)
}

/**
 * PUT /widget/agent-status (PUSH token). Strict body, max 16 KB on the wire;
 * reported_at is set by the server. Unknown keys are rejected by the schema.
 */
async function handleAgentStatus(c: Context<AppEnv>) {
  c.header('Cache-Control', 'no-store')
  if (c.req.method !== 'PUT') return c.json(WIDGET_UNAUTHORIZED_BODY, 401)
  const auth = await authenticateWidgetToken(
    db(c.env),
    extractBearer(c.req.header('Authorization')),
    'PUSH',
  )
  if (!auth) return c.json(WIDGET_UNAUTHORIZED_BODY, 401)

  const text = await c.req.raw.text()
  if (new TextEncoder().encode(text).length > MAX_AGENT_STATUS_BODY_BYTES) {
    return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' } }, 413)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' } }, 400)
  }
  const validated = agentStatusBodySchema.safeParse(parsed)
  if (!validated.success) {
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: validated.error.issues[0]?.message || 'Invalid request body',
        },
      },
      400,
    )
  }
  await putAgentStatus(db(c.env), auth.userId, validated.data)
  return c.body(null, 204)
}

export const publicWidgetRoutes = new Hono<AppEnv>()
  .all('/widget/dashboard', handleDashboard)
  .all('/widget/agent-status', handleAgentStatus)

/** Session-authenticated token management for the current user (registered after the auth middleware). */
export const widgetTokenManagementRoutes = new Hono<AppEnv>()
  .get('/me/widget-tokens', async (c) => {
    const statuses = await getWidgetTokenStatuses(db(c.env), c.get('user').id)
    c.header('Cache-Control', 'no-store')
    return c.json(statuses)
  })
  .post('/me/widget-tokens/:scope', async (c) => {
    const scope = c.req.param('scope')
    if (!isWidgetScope(scope)) return invalidScope(c)
    const issued = await issueWidgetToken(db(c.env), c.get('user').id, scope)
    c.header('Cache-Control', 'no-store')
    return c.json({ token: issued.token, createdAt: issued.createdAt }, 201)
  })
  .delete('/me/widget-tokens/:scope', async (c) => {
    const scope = c.req.param('scope')
    if (!isWidgetScope(scope)) return invalidScope(c)
    await revokeWidgetToken(db(c.env), c.get('user').id, scope)
    c.header('Cache-Control', 'no-store')
    return c.body(null, 204)
  })
