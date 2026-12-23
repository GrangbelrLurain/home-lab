import { zValidator } from '@hono/zod-validator'
import type { Context } from 'hono'
import type { ZodTypeAny } from 'zod'

export const uuid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()

export const bad = (
  c: Context,
  code: string,
  message: string,
  status: 400 | 403 | 404 | 409 | 413 | 415 | 429 | 502 | 503 = 400,
) => c.json({ error: { code, message } }, status)

export const validateJson = <T extends ZodTypeAny>(schema: T) =>
  zValidator('json', schema, (result, c) => {
    if (!result.success) {
      return c.json({
        error: {
          code: 'VALIDATION_ERROR',
          message: result.error.issues[0]?.message || 'Invalid request body',
        },
      }, 400)
    }
  })
