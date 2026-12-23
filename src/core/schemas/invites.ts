import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
const inviteFields = z.object({
  targetType: z.enum(['FAMILY', 'TRIP']),
  targetId: idSchema,
  assignedRole: z.enum(['OWNER', 'MEMBER', 'VIEWER', 'GUEST']),
  expiresAt: timestampSchema.nullable(),
  maxUses: z.number().int().positive().safe().nullable(),
})
const targetRole = <T extends z.ZodTypeAny>(schema: T) => schema.superRefine((invite: { targetType: 'FAMILY' | 'TRIP'; assignedRole: 'OWNER' | 'MEMBER' | 'VIEWER' | 'GUEST' }, ctx) => {
  const valid = invite.targetType === 'FAMILY'
    ? invite.assignedRole === 'MEMBER' || invite.assignedRole === 'VIEWER'
    : invite.assignedRole === 'GUEST'
  if (!valid) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assignedRole'], message: 'Role is not valid for invite target type' })
})
export const inviteSchema = targetRole(inviteFields.extend({
  id: idSchema,
  token: z.string().min(1),
  createdBy: idSchema,
  usedCount: z.number().int().nonnegative().safe(),
  revokedAt: timestampSchema.nullable(),
}))
export const createInviteSchema = targetRole(inviteFields)
