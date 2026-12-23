import { z } from 'zod'
import { idSchema, timestampSchema } from './common'

export const savedPlaceIconSchema = z.enum(['home', 'parents', 'pin', 'star'])
export type SavedPlaceIcon = z.infer<typeof savedPlaceIconSchema>

const httpMapUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine(
    (value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
      } catch {
        return false
      }
    },
    { message: 'URL must use http or https' },
  )

const noControlChars = (value: string) => !/[\u0000-\u001F\u007F]/.test(value)
const noControlCharsMessage = 'must not contain control characters'

const aliasSchema = z.string().trim().min(1).max(30).refine(noControlChars, { message: noControlCharsMessage })
const nameSchema = z.string().trim().min(1).max(100).refine(noControlChars, { message: noControlCharsMessage })
const addressSchema = z.string().trim().max(500).refine(noControlChars, { message: noControlCharsMessage })
const noteSchema = z.string().trim().max(1000).refine(noControlChars, { message: noControlCharsMessage })
const latSchema = z.number().min(-90).max(90)
const lngSchema = z.number().min(-180).max(180)

const withLatLngPair = <T extends z.ZodTypeAny>(schema: T) =>
  schema.superRefine((value: Record<string, unknown>, ctx) => {
    if ((value.lat == null) !== (value.lng == null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lat'],
        message: 'lat and lng must be provided together',
      })
    }
  })

const savedPlaceInputFields = z.object({
  familyId: idSchema.nullable().optional(),
  alias: aliasSchema,
  name: nameSchema,
  address: addressSchema.nullable().optional(),
  lat: latSchema.nullable().optional(),
  lng: lngSchema.nullable().optional(),
  googleMapUrl: httpMapUrlSchema.nullable().optional(),
  naverMapUrl: httpMapUrlSchema.nullable().optional(),
  icon: savedPlaceIconSchema.optional(),
  note: noteSchema.nullable().optional(),
})

export const savedPlaceSchema = withLatLngPair(z.object({
  id: idSchema,
  ownerUserId: idSchema,
  familyId: idSchema.nullable(),
  alias: aliasSchema,
  name: nameSchema,
  address: addressSchema.nullable(),
  lat: latSchema.nullable(),
  lng: lngSchema.nullable(),
  googleMapUrl: httpMapUrlSchema.nullable(),
  naverMapUrl: httpMapUrlSchema.nullable(),
  icon: savedPlaceIconSchema,
  note: noteSchema.nullable(),
  ownerIsMe: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  version: z.number().int().positive(),
}))

export const createSavedPlaceSchema = withLatLngPair(savedPlaceInputFields)

// Partial updates validate the lat/lng pair against the merged row in the service.
export const updateSavedPlaceSchema = savedPlaceInputFields
  .partial()
  .extend({ version: z.number().int().positive() })
