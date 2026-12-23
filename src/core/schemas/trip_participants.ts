import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
export const tripParticipantSchema = z.object({ id: idSchema, tripId: idSchema, userId: idSchema, sourceFamilyId: idSchema.nullable(), role: z.enum(['ORGANIZER', 'MEMBER', 'GUEST']), joinedAt: timestampSchema, version: z.number().int().positive() })
export const addTripParticipantSchema = tripParticipantSchema.pick({ tripId: true, userId: true, sourceFamilyId: true, role: true })
