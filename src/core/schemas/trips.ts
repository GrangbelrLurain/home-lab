import { z } from 'zod'
import { dateSchema, idSchema, moneySchema, timestampSchema } from './common'
import { TRIP_KINDS, TRIP_TOOL_KEYS } from '../constants/domain'
const tripDates = <T extends z.ZodTypeAny>(schema: T) => schema.superRefine((value: Record<string, unknown>, ctx) => {
  if (typeof value.startDate === 'string' && typeof value.endDate === 'string' && value.startDate > value.endDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'endDate must be on or after startDate' })
  }
})
const tripFields = z.object({
  hostFamilyId: idSchema,
  title: z.string().min(1),
  destination: z.string().nullable().optional(),
  startDate: dateSchema,
  endDate: dateSchema,
  budgetAmount: moneySchema.nullable().optional(),
  baseCurrency: z.string().length(3).default('KRW'),
  defaultExchangeRates: z.record(z.number().positive()).default({}),
  kind: z.enum(TRIP_KINDS).optional(),
  enabledTools: z.array(z.enum(TRIP_TOOL_KEYS)).optional(),
  firstPlaceName: z.string().min(1).optional(),
  participantUserIds: z.array(idSchema).max(50).optional(),
})
export const tripSchema = z.object({
  id: idSchema,
  hostFamilyId: idSchema,
  title: z.string().min(1),
  destination: z.string().nullable(),
  startDate: dateSchema,
  endDate: dateSchema,
  budgetAmount: moneySchema.nullable(),
  baseCurrency: z.string().length(3),
  defaultExchangeRates: z.record(z.number().positive()),
  status: z.enum(['PLANNING', 'UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED']),
  kind: z.enum(TRIP_KINDS),
  enabledTools: z.array(z.enum(TRIP_TOOL_KEYS)),
  visibleTools: z.array(z.enum(TRIP_TOOL_KEYS)).optional(),
  createdBy: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  version: z.number().int().positive(),
}).refine((trip) => trip.startDate <= trip.endDate, { path: ['endDate'], message: 'endDate must be on or after startDate' })
export const createTripSchema = tripDates(tripFields)
export const updateTripSchema = tripDates(tripFields.partial().extend({ version: z.number().int().positive() }))
export const tripDateChangePreviewSchema = tripDates(z.object({ startDate: dateSchema, endDate: dateSchema }))
