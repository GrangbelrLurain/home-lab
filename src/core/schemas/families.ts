import { z } from 'zod'
import { Module } from '../constants/domain'
import { idSchema, timestampSchema } from './common'
export const familySchema = z.object({ id: idSchema, name: z.string().min(1), type: z.enum(['EXTENDED', 'HOUSEHOLD', 'GROUP']), enabledFeatures: z.array(z.nativeEnum(Module)), activeStorageConnectionId: idSchema.nullable(), createdAt: timestampSchema, version: z.number().int().positive() })
export const createFamilySchema = familySchema.pick({ name: true, type: true })
export const updateFamilySchema = createFamilySchema.partial().extend({ enabledFeatures: z.array(z.nativeEnum(Module)).optional(), version: z.number().int().positive() })
