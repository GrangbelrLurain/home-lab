import type { Context } from 'hono'
import type { AppEnv } from '../../db/client'
import { TripServiceError, type TripActor } from '../../services/trips'
import { bad } from '../common'

export function tripActor(c: Context<AppEnv>): TripActor {
  return {
    tripId: c.req.param('tripId')!,
    actorUserId: c.get('user').id,
    actorRole: c.get('tripRole')!,
  }
}

export function mapTripError(c: Context<AppEnv>, error: unknown) {
  if (error instanceof TripServiceError) {
    return bad(c, error.responseCode, error.message, error.status)
  }
  throw error
}

export async function parseDeleteVersion(
  c: Context<AppEnv>,
  required: boolean,
): Promise<{ ok: true; version: number | undefined } | { ok: false; response: Response }> {
  const rawQuery = c.req.query('version')
  if (rawQuery !== undefined) {
    if (!/^[1-9]\d*$/.test(rawQuery)) {
      return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'Invalid version query parameter') }
    }
    const parsed = Number(rawQuery)
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'Invalid version query parameter') }
    }
    return { ok: true, version: parsed }
  }

  const contentType = c.req.header('content-type') || ''
  if (contentType.toLowerCase().includes('application/json')) {
    const rawText = await c.req.text()
    if (rawText.trim()) {
      let body: unknown
      try {
        body = JSON.parse(rawText)
      } catch {
        return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'Invalid JSON body') }
      }
      if (typeof body !== 'object' || body === null) {
        return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'Invalid request body') }
      }
      const version = (body as { version?: unknown }).version
      if (version !== undefined) {
        if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
          return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'Invalid version') }
        }
        return { ok: true, version }
      }
    }
  }

  if (required) {
    return { ok: false, response: bad(c, 'VALIDATION_ERROR', 'version is required') }
  }
  return { ok: true, version: undefined }
}
