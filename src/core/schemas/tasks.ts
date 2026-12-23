import { z } from 'zod'
import { idSchema, timestampSchema, dateSchema } from './common'

export const familyTaskKindSchema = z.enum(['SHOPPING', 'CHORE', 'NOTICE'])

export const familyTaskSchema = z.object({
  id: idSchema,
  familyId: idSchema,
  kind: familyTaskKindSchema,
  title: z.string().min(1).max(500),
  note: z.string().max(2000).nullable(),
  assigneeUserId: idSchema.nullable(),
  isDone: z.boolean(),
  doneBy: idSchema.nullable(),
  doneAt: timestampSchema.nullable(),
  dueDate: dateSchema.nullable(),
  sortOrder: z.string().min(1),
  isPinned: z.boolean(),
  createdBy: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  version: z.number().int().positive(),
})

export const createFamilyTaskSchema = z.object({
  kind: familyTaskKindSchema,
  title: z.string().trim().min(1).max(500),
  note: z.string().max(2000).nullable().optional(),
  assigneeUserId: idSchema.nullable().optional(),
  dueDate: dateSchema.nullable().optional(),
  isPinned: z.boolean().optional(),
})

export const updateFamilyTaskSchema = z.object({
  version: z.number().int().positive(),
  kind: familyTaskKindSchema.optional(),
  title: z.string().trim().min(1).max(500).optional(),
  note: z.string().max(2000).nullable().optional(),
  assigneeUserId: idSchema.nullable().optional(),
  isDone: z.boolean().optional(),
  dueDate: dateSchema.nullable().optional(),
  isPinned: z.boolean().optional(),
  beforeId: idSchema.optional(),
  afterId: idSchema.optional(),
})

export const reorderFamilyTaskSchema = z.object({
  taskId: idSchema,
  version: z.number().int().positive(),
  beforeId: idSchema.optional(),
  afterId: idSchema.optional(),
}).refine((value) => value.beforeId !== undefined || value.afterId !== undefined, {
  message: 'beforeId or afterId is required',
})

export const clearDoneFamilyTasksSchema = z.object({
  kind: familyTaskKindSchema,
})

export const toggleFamilyTaskSchema = z.object({
  version: z.number().int().positive(),
})

export const familyPollOptionSchema = z.object({
  id: idSchema,
  pollId: idSchema,
  label: z.string().min(1),
  sortOrder: z.string().min(1),
  votes: z.number().int().nonnegative(),
})

export const familyPollSchema = z.object({
  id: idSchema,
  familyId: idSchema,
  question: z.string().min(1).max(500),
  status: z.enum(['OPEN', 'CLOSED']),
  createdBy: idSchema,
  createdAt: timestampSchema,
  closedAt: timestampSchema.nullable(),
  options: z.array(familyPollOptionSchema),
  totalVotes: z.number().int().nonnegative(),
  myOptionId: idSchema.nullable(),
})

export const createFamilyPollSchema = z.object({
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(6),
})

export const voteFamilyPollSchema = z.object({
  optionId: idSchema,
})
