import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
export const tripBookingSchema = z.object({ id: idSchema, tripId: idSchema, category: z.enum(['FLIGHT', 'STAY', 'RENTAL', 'TICKET', 'ETC']), title: z.string().min(1), confirmationCode: z.string().nullable(), startAt: timestampSchema.nullable(), endAt: timestampSchema.nullable(), address: z.string().nullable(), memo: z.string().nullable(), version: z.number().int().positive() })
export const createTripBookingSchema = tripBookingSchema.omit({ id: true, tripId: true, version: true })
export const updateTripBookingSchema = createTripBookingSchema.partial().extend({ version: z.number().int().positive() })
