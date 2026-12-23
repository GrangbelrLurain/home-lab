import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
export const familyMemberSchema = z.object({ id: idSchema, familyId: idSchema, userId: idSchema, role: z.enum(['OWNER', 'MEMBER', 'VIEWER']), joinedAt: timestampSchema })
export const addFamilyMemberSchema = familyMemberSchema.pick({ familyId: true, userId: true, role: true })
export const updateFamilyMemberSchema = z.object({ role: z.enum(['OWNER', 'MEMBER', 'VIEWER']) })
