import type { MiddlewareHandler } from 'hono'
import { db, type Env } from '../db/client'
import { extractBearer } from '../services/trip-api-keys/crypto'
import {
  authenticateApiKey,
  checkRateLimit,
  type ApiKeyContext,
} from '../services/trip-api-keys/service'

export type McpBindings = {
  Bindings: Env
  Variables: { apiKeyContext: ApiKeyContext }
}

export interface McpRateLimitOptions {
  perMinute?: number
  perDay?: number
}

function unauthorized(c: Parameters<MiddlewareHandler<McpBindings>>[0]) {
  return c.json(
    { error: { code: 'UNAUTHORIZED', message: 'Missing or invalid API key' } },
    401,
    { 'WWW-Authenticate': 'Bearer' },
  )
}

/**
 * Bearer API-key authentication for /mcp. Reads only the Authorization header
 * (never the request body) so the MCP transport can still consume it.
 * No Origin validation: this endpoint does not use cookies.
 */
export function mcpAuth(rateLimit: McpRateLimitOptions = {}): MiddlewareHandler<McpBindings> {
  return async (c, next) => {
    const rawKey = extractBearer(c.req.header('Authorization'))
    if (!rawKey) return unauthorized(c)
    const database = db(c.env)
    const apiKeyContext = await authenticateApiKey(database, rawKey)
    if (!apiKeyContext) return unauthorized(c)
    const rate = await checkRateLimit(database, apiKeyContext.keyId, new Date(), rateLimit)
    if (!rate.ok) {
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } },
        429,
        { 'Retry-After': String(rate.retryAfterSec ?? 60) },
      )
    }
    c.set('apiKeyContext', apiKeyContext)
    await next()
  }
}
