import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
export const userSchema = z.object({ id: idSchema, googleSub: z.string().min(1), email: z.string().email(), name: z.string(), avatarUrl: z.string().url().nullable(), fontScale: z.enum(['normal', 'large', 'xlarge']), createdAt: timestampSchema })
export const updateUserSchema = userSchema.pick({ name: true, fontScale: true }).partial()
export type User = z.infer<typeof userSchema>
