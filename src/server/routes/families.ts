import { Hono } from 'hono'
import { and, eq, sql } from 'drizzle-orm'
import { createFamilySchema, updateFamilySchema } from '../../core/schemas'
import { db, type AppEnv } from '../db/client'
import { families, familyMembers, users } from '../db/schema'
import { familyAccess } from '../middleware/family-access'
import { bad, uuid, now, validateJson } from './common'
import { updateFamilyMemberSchema } from '../../core/schemas/family_members'
import { Module } from '../../core/constants/domain'

export const familyRoutes = new Hono<AppEnv>()
  .post('/onboarding', validateJson(createFamilySchema), async (c) => {
    const input = c.req.valid('json')
    const id = uuid()
    const timestamp = now()
    const user = c.get('user')
    await db(c.env).insert(families).values({
      id,
      ...input,
      enabledFeatures: [Module.TASKS, Module.CALENDAR],
      activeStorageConnectionId: null,
      createdAt: timestamp,
      version: 1,
    })
    await db(c.env).insert(familyMembers).values({
      id: uuid(), familyId: id, userId: user.id, role: 'OWNER', joinedAt: timestamp,
    })
    return c.json({
      family: { id, ...input, enabledFeatures: [Module.TASKS, Module.CALENDAR], createdAt: timestamp, version: 1 },
      version: 1,
    }, 201)
  })
  .get('/families', async (c) => c.json({
    families: await db(c.env).select({
      id: families.id,
      name: families.name,
      type: families.type,
      enabledFeatures: families.enabledFeatures,
      activeStorageConnectionId: families.activeStorageConnectionId,
      createdAt: families.createdAt,
      version: families.version,
    }).from(families).innerJoin(familyMembers, and(
      eq(familyMembers.familyId, families.id),
      eq(familyMembers.userId, c.get('user').id),
    )),
  }))
  .post('/families', validateJson(createFamilySchema), async (c) => {
    const input = c.req.valid('json')
    const id = uuid()
    const timestamp = now()
    const user = c.get('user')
    await db(c.env).insert(families).values({
      id,
      ...input,
      enabledFeatures: [Module.TASKS, Module.CALENDAR],
      activeStorageConnectionId: null,
      createdAt: timestamp,
      version: 1,
    })
    await db(c.env).insert(familyMembers).values({
      id: uuid(), familyId: id, userId: user.id, role: 'OWNER', joinedAt: timestamp,
    })
    return c.json({
      family: { id, ...input, enabledFeatures: [Module.TASKS, Module.CALENDAR], createdAt: timestamp, version: 1 },
      version: 1,
    }, 201)
  })
  .get('/families/:familyId', familyAccess('view'), async (c) => {
    const [family] = await db(c.env).select().from(families)
      .where(eq(families.id, c.req.param('familyId')))
      .limit(1)
    return c.json({ family })
  })
  .patch('/families/:familyId', familyAccess('manage_settings'), validateJson(updateFamilySchema), async (c) => {
    const input = c.req.valid('json')
    const familyId = c.req.param('familyId')
    const changes: Record<string, unknown> = { version: sql`${families.version} + 1` }
    if (input.name) changes.name = input.name
    if (input.type) changes.type = input.type
    if (input.enabledFeatures) changes.enabledFeatures = input.enabledFeatures

    const result = await db(c.env).update(families).set(changes as any).where(and(
      eq(families.id, familyId),
      eq(families.version, input.version),
    )).returning()
    if (!result.length) return bad(c, 'VERSION_CONFLICT', 'Family version conflict', 409)
    return c.json({ family: result[0], version: result[0].version })
  })
  .get('/families/:familyId/members', familyAccess('view'), async (c) => c.json({
    members: await db(c.env).select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: familyMembers.role,
      joinedAt: familyMembers.joinedAt,
    }).from(familyMembers).innerJoin(users, eq(users.id, familyMembers.userId))
      .where(eq(familyMembers.familyId, c.req.param('familyId'))),
  }))
  .patch('/families/:familyId/members/:userId', familyAccess('manage_members'), validateJson(updateFamilyMemberSchema), async (c) => {
    const { role } = c.req.valid('json')
    const familyId = c.req.param('familyId')
    const userId = c.req.param('userId')
    const database = db(c.env)
    const [current] = await database.select().from(familyMembers).where(and(
      eq(familyMembers.familyId, familyId),
      eq(familyMembers.userId, userId),
    )).limit(1)
    if (!current) return bad(c, 'NOT_FOUND', 'Member not found', 404)

    const result = current.role === 'OWNER' && role !== 'OWNER'
      ? await c.env.DB.prepare(
        "UPDATE family_members SET role = ? WHERE id = ? AND (SELECT COUNT(*) FROM family_members WHERE family_id = ? AND role = 'OWNER') > 1",
      ).bind(role, current.id, familyId).run()
      : await c.env.DB.prepare('UPDATE family_members SET role = ? WHERE id = ?').bind(role, current.id).run()
    if (!result.meta.changes) return bad(c, 'LAST_OWNER', 'Cannot remove or demote the last owner', 409)
    return c.json({ member: { ...current, role } })
  })
  .delete('/families/:familyId/members/:userId', familyAccess('manage_members'), async (c) => {
    const familyId = c.req.param('familyId')
    const userId = c.req.param('userId')
    const database = db(c.env)
    const [current] = await database.select().from(familyMembers).where(and(
      eq(familyMembers.familyId, familyId),
      eq(familyMembers.userId, userId),
    )).limit(1)
    if (!current) return bad(c, 'NOT_FOUND', 'Member not found', 404)

    const result = current.role === 'OWNER'
      ? await c.env.DB.prepare(
        "DELETE FROM family_members WHERE id = ? AND (SELECT COUNT(*) FROM family_members WHERE family_id = ? AND role = 'OWNER') > 1",
      ).bind(current.id, familyId).run()
      : await database.delete(familyMembers).where(eq(familyMembers.id, current.id))
    if (!result.meta.changes) return bad(c, 'LAST_OWNER', 'Cannot remove the last owner', 409)
    return c.json({ ok: true })
  })
