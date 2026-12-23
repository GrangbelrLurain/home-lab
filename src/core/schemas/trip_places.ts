import { z } from 'zod'
import { MapProvider } from '../constants/domain'
import { idSchema } from './common'
export const tripPlaceSchema = z.object({
  id: idSchema, tripId: idSchema, category: z.string().min(1), name: z.string().min(1), address: z.string().nullable(),
  lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(),
  mapProvider: z.nativeEnum(MapProvider).nullable(), linkUrl: z.string().url().nullable(), memo: z.string().nullable(),
  status: z.enum(['CANDIDATE', 'SELECTED', 'REJECTED']), version: z.number().int().positive(),
})
export const createTripPlaceSchema = tripPlaceSchema.omit({ id: true, tripId: true, version: true, status: true })
export const updateTripPlaceSchema = createTripPlaceSchema.partial().extend({ status: tripPlaceSchema.shape.status.optional(), version: z.number().int().positive() })
export const tripPlaceVoteSchema = z.object({ placeId: idSchema, userId: idSchema, vote: z.number().int().min(-1).max(1) })
export const castTripPlaceVoteSchema = tripPlaceVoteSchema.pick({ vote: true })
