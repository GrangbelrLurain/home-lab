import { z } from 'zod'
import { idSchema, timestampSchema } from './common'
export const commentSchema = z.object({ id: idSchema, entityType: z.string().min(1), entityId: idSchema, authorUserId: idSchema, body: z.string().min(1), createdAt: timestampSchema, updatedAt: timestampSchema, version: z.number().int().positive() })
export const createCommentSchema = commentSchema.pick({ entityType: true, entityId: true, body: true })
export const notificationSchema = z.object({ id: idSchema, userId: idSchema, type: z.string().min(1), title: z.string(), body: z.string(), linkUrl: z.string().url().nullable(), isRead: z.boolean(), createdAt: timestampSchema })
export const pushSubscriptionSchema = z.object({ id: idSchema, userId: idSchema, endpoint: z.string().url(), p256dh: z.string().min(1), auth: z.string().min(1), userAgent: z.string().nullable(), createdAt: timestampSchema })
export const createPushSubscriptionSchema = pushSubscriptionSchema.omit({ id: true, userId: true, createdAt: true })
export const fileSchema = z.object({ id: idSchema, storageConnectionId: idSchema, driveFileId: z.string().min(1), uploadedBy: idSchema, entityType: z.string().min(1), entityId: idSchema, fileName: z.string().min(1), mimeType: z.string().min(1), sizeBytes: z.number().int().nonnegative().safe(), status: z.enum(['ACTIVE', 'TRASHED', 'MISSING']), createdAt: timestampSchema })
export const storageConnectionSchema = z.object({ id: idSchema, familyId: idSchema, ownerUserId: idSchema, provider: z.string().min(1), rootFolderId: z.string().nullable(), status: z.enum(['ACTIVE', 'EXPIRED', 'ERROR']), lastVerifiedAt: timestampSchema.nullable() })
export const sessionResponseSchema = z.object({ id: idSchema, userId: idSchema, expiresAt: timestampSchema, createdAt: timestampSchema })
