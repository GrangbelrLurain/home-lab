import type { MiddlewareHandler } from 'hono'
import { and, eq } from 'drizzle-orm'
import { tripParticipants } from '../db/schema'
import { db, type AppEnv } from '../db/client'
import { canTrip, type TripAction } from '../../core/lib/policy'

function makeTripMemberWrite(guestMessage: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const tripId = c.req.param('tripId') || ''
    const [participant] = await db(c.env).select({ role: tripParticipants.role }).from(tripParticipants).where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, c.get('user').id))).limit(1)
    if (!participant) return c.json({ error: { code: 'NOT_FOUND', message: 'Trip not found' } }, 404)
    if (participant.role === 'GUEST') return c.json({ error: { code: 'FORBIDDEN', message: guestMessage } }, 403)
    c.set('tripRole', participant.role as AppEnv['Variables']['tripRole'])
    await next()
  }
}

export const tripMemberWrite = makeTripMemberWrite('Guests cannot edit this trip content')

// Restored pre-extraction wording for the expense/pool routes, which used a
// dedicated expenseWriter middleware before tripMemberWrite replaced it.
export const expenseWriter = makeTripMemberWrite('Guests cannot edit expenses')

export const tripAccess = (action: TripAction): MiddlewareHandler<AppEnv> => async (c, next) => {
  const tripId = c.req.param('tripId') || ''
  const [participant] = await db(c.env).select({ role: tripParticipants.role }).from(tripParticipants).where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, c.get('user').id))).limit(1)
  if (!participant) return c.json({ error: { code: 'NOT_FOUND', message: 'Trip not found' } }, 404)
  if (!canTrip(participant.role as 'ORGANIZER' | 'MEMBER' | 'GUEST', action)) return c.json({ error: { code: 'FORBIDDEN', message: 'Insufficient trip permissions' } }, 403)
  c.set('tripRole', participant.role as AppEnv['Variables']['tripRole'])
  await next()
}
