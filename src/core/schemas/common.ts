import { z } from 'zod'
export const idSchema = z.string().min(1)
export const timestampSchema = z.string().datetime()
export const dateSchema = z.string().date()
export const moneySchema = z.number().int().nonnegative().safe()
export const paginationSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: idSchema.optional() })
