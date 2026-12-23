import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, type AppEnv } from '../../db/client'
import { trips } from '../../db/schema'
import { tripAccess, tripMemberWrite } from '../../middleware/trip-access'
import { createParseDeps, ParseConfigError } from '../../services/parse/factory'
import { kstToday } from '../../services/parse/guard'
import { parseInputWith } from '../../services/parse/parse'
import type { ParseFailure, ParseInput, ParseTripContext } from '../../services/parse/types'
import { bad, validateJson } from '../common'

const MAX_REQUEST_BODY_BYTES = 2_300_000

const isStrictBase64 = (value: string): boolean =>
  !/^data:/i.test(value) &&
  value.length > 0 &&
  value.length % 4 === 0 &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(value)

const parseBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal('image'),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    base64: z.string().min(1).refine(isStrictBase64, 'Invalid base64 image payload'),
  }),
])

const FAILURE_STATUS: Record<ParseFailure, 400 | 413 | 429 | 502> = {
  INPUT_TOO_LARGE: 413,
  UNSUPPORTED_INPUT: 400,
  QUOTA_EXCEEDED: 429,
  ALL_PROVIDERS_FAILED: 502,
}

const FAILURE_MESSAGE: Record<ParseFailure, string> = {
  INPUT_TOO_LARGE: 'Input exceeds maximum allowed size',
  UNSUPPORTED_INPUT: 'Input type is not supported by configured providers',
  QUOTA_EXCEEDED: 'Daily parse limit exceeded',
  ALL_PROVIDERS_FAILED: 'All parse providers failed',
}

export const tripParseRoutes = new Hono<AppEnv>().post(
  '/trips/:tripId/parse',
  tripAccess('edit'),
  tripMemberWrite,
  bodyLimit({
    maxSize: MAX_REQUEST_BODY_BYTES,
    onError: (c) => bad(c, 'INPUT_TOO_LARGE', 'Request body exceeds maximum allowed size', 413),
  }),
  validateJson(parseBodySchema),
  async (c) => {
    const tripId = c.req.param('tripId')!
    const [trip] = await db(c.env)
      .select({
        id: trips.id,
        hostFamilyId: trips.hostFamilyId,
        status: trips.status,
        title: trips.title,
        destination: trips.destination,
        startDate: trips.startDate,
        endDate: trips.endDate,
      })
      .from(trips)
      .where(eq(trips.id, tripId))
      .limit(1)
    if (!trip) return bad(c, 'NOT_FOUND', 'Trip not found', 404)
    if (trip.status === 'CANCELLED') {
      return bad(c, 'TRIP_CANCELLED', 'Cancelled trips cannot be parsed', 409)
    }

    const body = c.req.valid('json')
    const today = kstToday()
    const timezone = 'Asia/Seoul'
    const tripContext: ParseTripContext = {
      title: trip.title,
      destination: trip.destination ?? null,
      startDate: trip.startDate,
      endDate: trip.endDate,
    }
    const input: ParseInput =
      body.type === 'text'
        ? { type: 'text', text: body.text, today, timezone, trip: tripContext }
        : { type: 'image', mimeType: body.mimeType, base64: body.base64, today, timezone, trip: tripContext }

    let deps
    try {
      deps = createParseDeps(c.env, input.type)
    } catch (error) {
      if (error instanceof ParseConfigError) {
        return bad(c, 'CONFIG', error.message, 503)
      }
      throw error
    }

    const result = await parseInputWith(deps, trip.hostFamilyId, input)
    if (!result.ok) {
      return bad(c, result.error, FAILURE_MESSAGE[result.error], FAILURE_STATUS[result.error])
    }

    return c.json({
      candidates: result.candidates,
      provider: result.provider,
      cached: result.cached,
    })
  },
)
