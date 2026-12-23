import { z } from 'zod'
import { idSchema } from './common'
export const tripChecklistItemSchema = z.object({ id: idSchema, tripId: idSchema, scope: z.enum(['SHARED', 'PERSONAL']), title: z.string().min(1), assigneeUserId: idSchema.nullable(), isChecked: z.boolean(), sortOrder: z.string().min(1), version: z.number().int().positive() })
export const createTripChecklistItemSchema = tripChecklistItemSchema.omit({ id: true, tripId: true, version: true })
export const updateTripChecklistItemSchema = createTripChecklistItemSchema.partial().extend({ version: z.number().int().positive() })
