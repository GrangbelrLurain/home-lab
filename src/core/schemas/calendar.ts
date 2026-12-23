import { z } from 'zod'
import { idSchema, timestampSchema, dateSchema } from './common'
import { diffDays, MAX_EVENT_SPAN_DAYS } from '../lib/calendar'

export const familyEventKindSchema = z.enum(['EVENT', 'BIRTHDAY', 'ANNIVERSARY'])
export const familyEventRepeatSchema = z.enum(['NONE', 'YEARLY'])

export const timeHHmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:mm')

const eventFields = {
  kind: familyEventKindSchema.optional(),
  title: z.string().trim().min(1).max(500),
  note: z.string().max(2000).nullable().optional(),
  startDate: dateSchema,
  endDate: dateSchema.nullable().optional(),
  startTime: timeHHmmSchema.nullable().optional(),
  endTime: timeHHmmSchema.nullable().optional(),
  isAllDay: z.boolean().optional(),
  repeat: familyEventRepeatSchema.optional(),
  personUserId: idSchema.nullable().optional(),
}

function refineRange<T extends { startDate?: string; endDate?: string | null; startTime?: string | null; endTime?: string | null; isAllDay?: boolean }>(
  value: T,
  ctx: z.RefinementCtx,
  options: { requireStartTimeForTimed: boolean; checkSpan: boolean },
) {
  if (value.startDate && value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'endDate must be on or after startDate', path: ['endDate'] })
  }
  // Span is only checked here when both dates are part of this request
  // (create, or a schema-level pair). Updates validate the merged row in
  // the service, which also exempts legacy over-cap spans left unchanged.
  if (options.checkSpan && value.startDate && value.endDate) {
    const span = diffDays(value.startDate, value.endDate)
    if (span !== null && span > MAX_EVENT_SPAN_DAYS) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Event span must be at most ${MAX_EVENT_SPAN_DAYS} days`, path: ['endDate'] })
    }
  }
  if (options.requireStartTimeForTimed && value.isAllDay === false && !value.startTime) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'startTime is required for timed events', path: ['startTime'] })
  }
  // Same-day timed events: end time must not precede start time.
  const effectiveEnd = value.endDate ?? value.startDate
  if (
    value.isAllDay === false &&
    value.startTime && value.endTime &&
    value.startDate && effectiveEnd === value.startDate &&
    value.endTime < value.startTime
  ) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'endTime must be on or after startTime', path: ['endTime'] })
  }
}

export const familyEventSchema = z.object({
  id: idSchema,
  familyId: idSchema,
  kind: familyEventKindSchema,
  title: z.string().min(1).max(500),
  note: z.string().max(2000).nullable(),
  startDate: dateSchema,
  endDate: dateSchema,
  startTime: timeHHmmSchema.nullable(),
  endTime: timeHHmmSchema.nullable(),
  isAllDay: z.boolean(),
  repeat: familyEventRepeatSchema,
  personUserId: idSchema.nullable(),
  createdBy: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  version: z.number().int().positive(),
})

export const createFamilyEventSchema = z
  .object(eventFields)
  .superRefine((value, ctx) => refineRange(value, ctx, { requireStartTimeForTimed: true, checkSpan: true }))

export const updateFamilyEventSchema = z.object({
  version: z.number().int().positive(),
  kind: familyEventKindSchema.optional(),
  title: z.string().trim().min(1).max(500).optional(),
  note: z.string().max(2000).nullable().optional(),
  startDate: dateSchema.optional(),
  endDate: dateSchema.nullable().optional(),
  startTime: timeHHmmSchema.nullable().optional(),
  endTime: timeHHmmSchema.nullable().optional(),
  isAllDay: z.boolean().optional(),
  repeat: familyEventRepeatSchema.optional(),
  personUserId: idSchema.nullable().optional(),
}).superRefine((value, ctx) => refineRange(value, ctx, { requireStartTimeForTimed: false, checkSpan: false }))
