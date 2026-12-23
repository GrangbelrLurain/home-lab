import { Hono } from 'hono'
import { and, eq, sql } from 'drizzle-orm'
import { createInviteSchema } from '../../core/schemas'
import { checkInvite } from '../../core/lib/policy'
import { db, type AppEnv } from '../db/client'
import {
  families,
  familyMembers,
  invites,
  tripBookings,
  tripChecklistItems,
  tripExpenses,
  tripParticipants,
  tripPlaces,
  tripPoolContributions,
  trips,
} from '../db/schema'
import { TRIP_TOOL_KEYS } from '../../core/constants/domain'
import { familyAccess } from '../middleware/family-access'
import { tripAccess } from '../middleware/trip-access'
import { sendPushToUsers } from '../services/push'
import { bad, now, uuid, validateJson } from './common'

export const publicInviteRoutes = new Hono<AppEnv>()
  .get('/invites/:token', async (c) => {
    const [invite] = await db(c.env).select().from(invites)
      .where(eq(invites.token, c.req.param('token')))
      .limit(1)
    if (!invite || !checkInvite(invite).ok) {
      return bad(c, 'INVITE_INVALID', 'Invitation is invalid or expired', 404)
    }
    if (invite.targetType === 'FAMILY') {
      const [family] = await db(c.env).select({ name: families.name }).from(families)
        .where(eq(families.id, invite.targetId))
        .limit(1)
      return family
        ? c.json({ familyName: family.name, role: invite.assignedRole })
        : bad(c, 'INVITE_INVALID', 'Invitation is invalid or expired', 404)
    }
    const [trip] = await db(c.env).select({ title: trips.title, enabledTools: trips.enabledTools }).from(trips)
      .where(eq(trips.id, invite.targetId))
      .limit(1)
    if (!trip) return bad(c, 'INVITE_INVALID', 'Invitation is invalid or expired', 404)
    const database = db(c.env)
    const enabled = TRIP_TOOL_KEYS.filter((tool) =>
      Array.isArray(trip.enabledTools) ? trip.enabledTools.includes(tool) : true,
    )
    const hasRow = async (table: typeof tripPlaces | typeof tripBookings | typeof tripChecklistItems | typeof tripExpenses | typeof tripPoolContributions) => {
      const [row] = await database.select({ id: table.id }).from(table).where(eq(table.tripId, invite.targetId)).limit(1)
      return !!row
    }
    const [hasPlaces, hasBookings, hasChecklists, hasExpenses, hasPool] = await Promise.all([
      hasRow(tripPlaces),
      hasRow(tripBookings),
      hasRow(tripChecklistItems),
      hasRow(tripExpenses),
      hasRow(tripPoolContributions),
    ])
    const hasData = {
      places: hasPlaces,
      bookings: hasBookings,
      checklists: hasChecklists,
      expenses: hasExpenses || hasPool,
    }
    const visibleTools = TRIP_TOOL_KEYS.filter((tool) => enabled.includes(tool) || hasData[tool])
    return c.json({ targetType: 'TRIP' as const, tripTitle: trip.title, role: invite.assignedRole, visibleTools })
  })

export const inviteRoutes = new Hono<AppEnv>()
  .post('/families/:familyId/invites', familyAccess('manage_members'), validateJson(createInviteSchema), async (c) => {
    const input = c.req.valid('json')
    if (input.targetType !== 'FAMILY' || input.targetId !== c.req.param('familyId')) {
      return bad(c, 'INVALID_TARGET', 'Invite target must match family')
    }
    const invite = {
      id: uuid(),
      token: uuid().replaceAll('-', '') + uuid().replaceAll('-', ''),
      ...input,
      expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
      createdBy: c.get('user').id,
      usedCount: 0,
      revokedAt: null,
    }
    await db(c.env).insert(invites).values(invite)
    return c.json({ invite: { ...invite } }, 201)
  })
  .post('/trips/:tripId/invites', tripAccess('invite_guest'), validateJson(createInviteSchema), async (c) => {
    const input = c.req.valid('json')
    if (input.targetType !== 'TRIP' || input.targetId !== c.req.param('tripId') || input.assignedRole !== 'GUEST') {
      return bad(c, 'INVALID_TARGET', 'Invite must target this trip as GUEST')
    }
    const invite = {
      id: uuid(),
      token: uuid().replaceAll('-', '') + uuid().replaceAll('-', ''),
      ...input,
      expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
      createdBy: c.get('user').id,
      usedCount: 0,
      revokedAt: null,
    }
    await db(c.env).insert(invites).values(invite)
    return c.json({ invite }, 201)
  })
  .post('/invites/:token/accept', async (c) => {
    const token = c.req.param('token')
    const database = db(c.env)
    const [invite] = await database.select().from(invites).where(eq(invites.token, token)).limit(1)
    if (!invite) return bad(c, 'INVITE_INVALID', 'Invitation is invalid or expired', 404)
    if (!checkInvite(invite).ok) return bad(c, 'INVITE_INVALID', 'Invitation is invalid or expired', 409)

    if (invite.targetType === 'FAMILY') {
      const [existing] = await database.select().from(familyMembers)
        .where(and(eq(familyMembers.familyId, invite.targetId), eq(familyMembers.userId, c.get('user').id)))
        .limit(1)
      // Existing family roles are preserved; accepting an invite never changes membership authority.
      if (existing) return c.json({ ok: true })
    } else {
      const [existing] = await database.select().from(tripParticipants)
        .where(and(eq(tripParticipants.tripId, invite.targetId), eq(tripParticipants.userId, c.get('user').id)))
        .limit(1)
      if (existing) return c.json({ ok: true })
    }

    const statements = [c.env.DB.prepare(
      'UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND (max_uses IS NULL OR used_count < max_uses)',
    ).bind(invite.id, now())]
    let tripRecipients: string[] = []
    if (invite.targetType === 'FAMILY') {
      statements.push(c.env.DB.prepare(
        "INSERT INTO family_members (id, family_id, user_id, role, joined_at) VALUES (?, CASE WHEN changes() = 1 THEN ? ELSE 'invalid-batch-target' END, ?, ?, ?)",
      ).bind(uuid(), invite.targetId, c.get('user').id, invite.assignedRole, now()))
    } else {
      tripRecipients = (await database.select({ userId: tripParticipants.userId }).from(tripParticipants).where(eq(tripParticipants.tripId, invite.targetId))).map((p) => p.userId)
      statements.push(c.env.DB.prepare(
        "INSERT INTO trip_participants (id, trip_id, user_id, source_family_id, role, joined_at, version) VALUES (?, CASE WHEN changes() = 1 THEN ? ELSE 'invalid-batch-target' END, ?, NULL, ?, ?, 1)",
      ).bind(uuid(), invite.targetId, c.get('user').id, 'GUEST', now()))
      for (const recipient of tripRecipients) statements.push(c.env.DB.prepare(
        "INSERT INTO notifications (id,user_id,type,title,body,link_url,is_read,created_at) VALUES (?,CASE WHEN changes() = 1 THEN ? ELSE 'invalid-batch-target' END,'INVITE_JOIN','참가자가 합류했습니다','게스트가 합류했습니다',?,0,?)",
      ).bind(uuid(), recipient, `/trips/${encodeURIComponent(invite.targetId)}`, now()))
    }

    try {
      await c.env.DB.batch(statements as any[])
    } catch {
      return bad(c, 'INVITE_EXHAUSTED', 'Invitation could not be accepted', 409)
    }
    if (invite.targetType === 'TRIP') await sendPushToUsers(c.env, tripRecipients, { type: 'INVITE_JOIN', title: '참가자가 합류했습니다', body: '게스트가 합류했습니다', linkUrl: `/trips/${encodeURIComponent(invite.targetId)}` }).catch((error) => console.error('Push delivery failed', error))
    return c.json({ ok: true })
  })
  .delete('/families/:familyId/invites/:inviteId', familyAccess('manage_members'), async (c) => {
    const result = await db(c.env).update(invites).set({ revokedAt: now() }).where(and(
      eq(invites.id, c.req.param('inviteId')),
      eq(invites.targetId, c.req.param('familyId')),
      eq(invites.targetType, 'FAMILY'),
      sql`${invites.revokedAt} IS NULL`,
    )).returning()
    if (!result.length) return bad(c, 'NOT_FOUND', 'Invitation not found or already revoked', 409)
    return c.json({ ok: true })
  })
