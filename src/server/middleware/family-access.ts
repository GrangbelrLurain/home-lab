import type { MiddlewareHandler } from 'hono'
import { and, eq } from 'drizzle-orm'
import { familyMembers } from '../db/schema'
import { db, type AppEnv } from '../db/client'
import { canFamily, type FamilyAction } from '../../core/lib/policy'

export const familyAccess = (action: FamilyAction): MiddlewareHandler<AppEnv> => async (c, next) => {
  const familyId = c.req.param('familyId') || ''
  const [member] = await db(c.env).select({ role: familyMembers.role }).from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, c.get('user').id))).limit(1)
  if (!member) return c.json({ error: { code: 'NOT_FOUND', message: 'Family not found' } }, 404)
  if (!canFamily(member.role as 'OWNER' | 'MEMBER' | 'VIEWER', action)) return c.json({ error: { code: 'FORBIDDEN', message: 'Insufficient family permissions' } }, 403)
  c.set('familyRole', member.role as 'OWNER' | 'MEMBER' | 'VIEWER')
  await next()
}
