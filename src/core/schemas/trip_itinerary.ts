import { z } from 'zod'
import { MapProvider } from '../constants/domain'
import { idSchema, timestampSchema } from './common'
export const tripItineraryItemSchema = z.object({
  id: idSchema, tripId: idSchema, dayNumber: z.number().int().positive().nullable(), sortOrder: z.string().min(1),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(), title: z.string().min(1), placeName: z.string().nullable(),
  address: z.string().nullable(), lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(),
  mapProvider: z.nativeEnum(MapProvider).nullable(), mapUrl: z.string().url().nullable(), memo: z.string().nullable(),
  placeId: idSchema.nullable(), isArchived: z.boolean(), updatedAt: timestampSchema.optional(), version: z.number().int().positive(),
})
export const createTripItineraryItemSchema = tripItineraryItemSchema.omit({ id: true, tripId: true, updatedAt: true, version: true })
export const updateTripItineraryItemSchema = createTripItineraryItemSchema.partial().extend({ version: z.number().int().positive() })
