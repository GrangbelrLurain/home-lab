import { z } from 'zod'
import { idSchema, timestampSchema } from './common'

export const apiKeyScopeSchema = z.enum(['READ', 'WRITE'])
export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(60),
  scope: apiKeyScopeSchema,
  expiresInDays: z.number().int().min(1).max(365).optional(),
})
export const apiKeySchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(60),
  keyPrefix: z.string().min(1),
  scope: apiKeyScopeSchema,
  createdBy: idSchema,
  expiresAt: timestampSchema.nullable(),
  revokedAt: timestampSchema.nullable(),
  lastUsedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
})
export const listApiKeysResponseSchema = z.object({ keys: z.array(apiKeySchema) })
export const issueApiKeyResponseSchema = z.object({ key: apiKeySchema, rawKey: z.string().min(1) })
