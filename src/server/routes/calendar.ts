import { Hono } from 'hono'
import type { Context } from 'hono'
import { createFamilyEventSchema, updateFamilyEventSchema } from '../../core/schemas/calendar'
import {
  isFamilyEventKind,
  type FamilyEventKind,
} from '../../core/lib/calendar'
import type { AppEnv } from '../db/client'
import { familyAccess } from '../middleware/family-access'
import {
  createFamilyEvent,
  deleteFamilyEvent,
  getFamilyEvent,
  FamilyCalendarServiceError,
  listFamilyEventOccurrences,
  listUpcomingFamilyEvents,
  updateFamilyEvent,
  type FamilyCalendarActor,
} from '../services/calendar'
import { bad, validateJson } from './common'
import { parseDeleteVersion } from './trips/helpers'

function calendarActor(c: Context<AppEnv>): FamilyCalendarActor {
  return {
    familyId: c.req.param('familyId')!,
    actorUserId: c.get('user').id,
    actorRole: c.get('familyRole') ?? null,
  }
}

function mapCalendarError(c: Context<AppEnv>, error: unknown) {
  if (error instanceof FamilyCalendarServiceError) {
    return bad(c, error.responseCode, error.message, error.status)
  }
  throw error
}

function parseLimit(c: Context<AppEnv>): number | { error: Response } {
  const raw = c.req.query('limit')
  if (raw === undefined) return 5
  if (!/^\d+$/.test(raw)) return { error: bad(c, 'VALIDATION_ERROR', 'limit must be a positive integer') }
  const limit = Number(raw)
  if (limit < 1 || limit > 20) return { error: bad(c, 'VALIDATION_ERROR', 'limit must be between 1 and 20') }
  return limit
}

function parseKinds(c: Context<AppEnv>): FamilyEventKind[] | { error: Response } {
  const raw = c.req.query('kinds')
  if (raw === undefined || raw.trim() === '') return ['BIRTHDAY', 'ANNIVERSARY']
  const kinds = raw.split(',').map((k) => k.trim()).filter(Boolean)
  if (!kinds.length || kinds.some((k) => !isFamilyEventKind(k))) {
    return { error: bad(c, 'VALIDATION_ERROR', 'kinds must be EVENT, BIRTHDAY, or ANNIVERSARY') }
  }
  return [...new Set(kinds)] as FamilyEventKind[]
}

const events = new Hono<AppEnv>()
  .get('/', familyAccess('view'), async (c) => {
    try {
      const from = c.req.query('from') ?? ''
      const to = c.req.query('to') ?? ''
      const items = await listFamilyEventOccurrences(c.env, calendarActor(c), { from, to })
      return c.json({ items })
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })
  .post('/', familyAccess('edit'), validateJson(createFamilyEventSchema), async (c) => {
    try {
      const input = c.req.valid('json')
      const event = await createFamilyEvent(c.env, calendarActor(c), {
        kind: input.kind ?? 'EVENT',
        title: input.title,
        note: input.note ?? null,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
        startTime: input.startTime ?? null,
        endTime: input.endTime ?? null,
        isAllDay: input.isAllDay,
        repeat: input.repeat,
        personUserId: input.personUserId ?? null,
      })
      return c.json({ event }, 201)
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })
  .get('/upcoming', familyAccess('view'), async (c) => {
    try {
      const limit = parseLimit(c)
      if (typeof limit === 'object') return limit.error
      const kinds = parseKinds(c)
      if (!Array.isArray(kinds)) return kinds.error
      const items = await listUpcomingFamilyEvents(c.env, calendarActor(c), { limit, kinds })
      return c.json({ items })
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })
  .get('/:eventId', familyAccess('view'), async (c) => {
    try {
      const event = await getFamilyEvent(c.env, calendarActor(c), c.req.param('eventId')!)
      return c.json({ event })
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })
  .patch('/:eventId', familyAccess('edit'), validateJson(updateFamilyEventSchema), async (c) => {
    try {
      const event = await updateFamilyEvent(c.env, calendarActor(c), c.req.param('eventId')!, c.req.valid('json'))
      return c.json({ event })
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })
  .delete('/:eventId', familyAccess('edit'), async (c) => {
    const parsed = await parseDeleteVersion(c, true)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(await deleteFamilyEvent(c.env, calendarActor(c), c.req.param('eventId')!, { version: parsed.version! }))
    } catch (error) {
      return mapCalendarError(c, error)
    }
  })

export const familyCalendarRoutes = new Hono<AppEnv>()
  .route('/families/:familyId/events', events)
