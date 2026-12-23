import { toJSONSchema, z } from 'zod/v4'
import { MapProvider } from '../../../core/constants/domain'
import {
  BOOKING_CATEGORIES,
  CHECKLIST_SCOPES,
  PLACE_STATUSES,
} from './guide'

export const SCHEMA_VERSION = 1 as const
export const MAX_IMPORT_ROWS = 500
export const MAX_IMPORT_BODY_BYTES = 1_048_576 // 1MB

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const ISO_DATETIME_RE =
  /^(\d{4}-\d{2}-\d{2})(?:T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function isValidDateOrDateTime(value: string): boolean {
  const match = ISO_DATETIME_RE.exec(value)
  if (!match) return false
  return isValidIsoDate(match[1]!)
}

export function compareDateOrDateTime(a: string, b: string): number {
  const normA = a.length === 10 ? `${a}T00:00:00Z` : a
  const normB = b.length === 10 ? `${b}T00:00:00Z` : b
  const msA = Date.parse(normA)
  const msB = Date.parse(normB)
  if (Number.isFinite(msA) && Number.isFinite(msB)) {
    return msA - msB
  }
  return a.localeCompare(b)
}

const isoDateSchema = z
  .string()
  .refine(isValidIsoDate, { message: '날짜는 유효한 YYYY-MM-DD 형식이어야 합니다.' })

const dateTimeSchema = z
  .string()
  .max(40)
  .refine(isValidDateOrDateTime, {
    message: '일시는 유효한 YYYY-MM-DD 또는 ISO 날짜/시간 형식이어야 합니다.',
  })

const timeHhMmSchema = z
  .string()
  .regex(TIME_HH_MM_RE, { message: '시간은 HH:mm (00:00~23:59) 형식이어야 합니다.' })

const httpUrlSchema = z
  .string()
  .max(1000)
  .url({ message: '올바른 URL 형식이어야 합니다.' })
  .refine((u) => /^https?:\/\//i.test(u), { message: 'http 또는 https URL만 허용됩니다.' })

const idValueSchema = z.string().min(1).max(128)
const versionValueSchema = z.number().int().positive()
const mapProviderSchema = z.enum(MapProvider)

export const tripExportMetaSchema = z
  .object({
    id: idValueSchema.describe('여행 ID (수정 금지)'),
    title: z.string().min(1).max(200).describe('여행 제목'),
    destination: z.string().max(200).nullable().describe('목적지'),
    startDate: isoDateSchema.describe('시작일 YYYY-MM-DD'),
    endDate: isoDateSchema.describe('종료일 YYYY-MM-DD'),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: '종료일은 시작일과 같거나 이후여야 합니다.',
      })
    }
  })

function enforceRowIdentityAndDelete(
  val: { id?: string; version?: number; _delete?: boolean },
  ctx: z.RefinementCtx,
) {
  if (val._delete === true) {
    if (!val.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['id'],
        message: '삭제(_delete: true)할 항목에는 id가 필요합니다.',
      })
    }
    if (val.version === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['version'],
        message: '삭제(_delete: true)할 항목에는 version이 필요합니다.',
      })
    }
    return
  }

  if (val.id !== undefined && val.version === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['version'],
      message: '기존 항목을 수정하려면 version이 필요합니다.',
    })
  }
}

export const SECTION_REQUIRED_ON_UPSERT = {
  itinerary: ['title'],
  bookings: ['category', 'title'],
  checklists: ['scope', 'title'],
  places: ['category', 'name'],
} as const

export const itineraryIoRowSchema = z
  .object({
    id: idValueSchema.optional().describe('기존 항목 ID (수정/삭제 시 유지, 새 행은 생략)'),
    version: versionValueSchema.optional().describe('낙관적 잠금 버전 (수정/삭제 시 유지, 새 행은 생략)'),
    _delete: z.boolean().optional().describe('true면 삭제 (id·version 필수)'),
    dayNumber: z.number().int().positive().nullable().optional().describe('1=여행 첫날, null=미배정 (기간 밖이면 미배정 처리)'),
    sortOrder: z.string().min(1).max(64).optional().describe('정렬 키 (보통 생략 가능)'),
    startTime: timeHhMmSchema.nullable().optional().describe('시작 시각 HH:mm 또는 null'),
    title: z.string().min(1).max(200).optional().describe('일정 제목 (추가/수정 필수)'),
    placeName: z.string().max(300).nullable().optional().describe('장소명'),
    address: z.string().max(300).nullable().optional().describe('주소'),
    lat: z.number().min(-90).max(90).nullable().optional().describe('위도 (-90~90)'),
    lng: z.number().min(-180).max(180).nullable().optional().describe('경도 (-180~180)'),
    mapProvider: mapProviderSchema.nullable().optional().describe('지도 제공자'),
    mapUrl: httpUrlSchema.nullable().optional().describe('지도 http/https URL'),
    memo: z.string().max(2000).nullable().optional().describe('메모'),
    placeId: idValueSchema.nullable().optional().describe('연결된 후보지 ID'),
    isArchived: z.boolean().optional().describe('보관 여부 (기본 false)'),
  })
  .strict()
  .superRefine((val, ctx) => {
    enforceRowIdentityAndDelete(val, ctx)
    if (val._delete !== true && (!val.title || !val.title.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['title'],
        message: '일정 제목(title)은 필수입니다.',
      })
    }
  })

export const bookingCategorySchema = z.enum(BOOKING_CATEGORIES)

export const bookingIoRowSchema = z
  .object({
    id: idValueSchema.optional().describe('기존 항목 ID (수정/삭제 시 유지, 새 행은 생략)'),
    version: versionValueSchema.optional().describe('낙관적 잠금 버전 (수정/삭제 시 유지, 새 행은 생략)'),
    _delete: z.boolean().optional().describe('true면 삭제 (id·version 필수)'),
    category: bookingCategorySchema.optional().describe('예약 구분 (추가/수정 필수)'),
    title: z.string().min(1).max(200).optional().describe('예약 제목 (추가/수정 필수)'),
    confirmationCode: z.string().max(100).nullable().optional().describe('예약 번호'),
    startAt: dateTimeSchema.nullable().optional().describe('시작 일시 YYYY-MM-DD 또는 ISO 날짜/시간'),
    endAt: dateTimeSchema.nullable().optional().describe('종료 일시 YYYY-MM-DD 또는 ISO 날짜/시간'),
    address: z.string().max(300).nullable().optional().describe('주소'),
    memo: z.string().max(2000).nullable().optional().describe('메모'),
  })
  .strict()
  .superRefine((val, ctx) => {
    enforceRowIdentityAndDelete(val, ctx)
    if (val._delete !== true) {
      if (!val.category) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: '예약 카테고리(category)는 필수입니다.',
        })
      }
      if (!val.title || !val.title.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['title'],
          message: '예약 제목(title)은 필수입니다.',
        })
      }
      if (val.startAt && val.endAt && compareDateOrDateTime(val.startAt, val.endAt) > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endAt'],
          message: '예약 종료 일시는 시작 일시 이후여야 합니다.',
        })
      }
    }
  })

export const checklistScopeSchema = z.enum(CHECKLIST_SCOPES)

export const checklistIoRowSchema = z
  .object({
    id: idValueSchema.optional().describe('기존 항목 ID (수정/삭제 시 유지, 새 행은 생략)'),
    version: versionValueSchema.optional().describe('낙관적 잠금 버전 (수정/삭제 시 유지, 새 행은 생략)'),
    _delete: z.boolean().optional().describe('true면 삭제 (id·version 필수)'),
    scope: checklistScopeSchema.optional().describe('준비물 구분 (추가/수정 필수)'),
    title: z.string().min(1).max(200).optional().describe('준비물 이름 (추가/수정 필수)'),
    isChecked: z.boolean().optional().describe('체크 여부 (기본 false)'),
    sortOrder: z.string().min(1).max(64).optional().describe('정렬 키 (보통 생략 가능)'),
  })
  .strict()
  .superRefine((val, ctx) => {
    enforceRowIdentityAndDelete(val, ctx)
    if (val._delete !== true) {
      if (!val.scope) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['scope'],
          message: '준비물 구분(scope: SHARED | PERSONAL)은 필수입니다.',
        })
      }
      if (!val.title || !val.title.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['title'],
          message: '준비물 제목(title)은 필수입니다.',
        })
      }
    }
  })

export const placeStatusSchema = z.enum(PLACE_STATUSES)

export const placeIoRowSchema = z
  .object({
    id: idValueSchema.optional().describe('기존 항목 ID (수정/삭제 시 유지, 새 행은 생략)'),
    version: versionValueSchema.optional().describe('낙관적 잠금 버전 (수정/삭제 시 유지, 새 행은 생략)'),
    _delete: z.boolean().optional().describe('true면 삭제 (id·version 필수)'),
    category: z.string().min(1).max(50).optional().describe('장소 분류 (추가/수정 필수, 예: FOOD)'),
    name: z.string().min(1).max(200).optional().describe('장소 이름 (추가/수정 필수)'),
    address: z.string().max(300).nullable().optional().describe('주소'),
    lat: z.number().min(-90).max(90).nullable().optional().describe('위도 (-90~90)'),
    lng: z.number().min(-180).max(180).nullable().optional().describe('경도 (-180~180)'),
    mapProvider: mapProviderSchema.nullable().optional().describe('지도 제공자'),
    linkUrl: httpUrlSchema.nullable().optional().describe('참고 http/https URL'),
    memo: z.string().max(2000).nullable().optional().describe('메모'),
    status: placeStatusSchema.optional().describe('후보 상태 (기본 CANDIDATE)'),
  })
  .strict()
  .superRefine((val, ctx) => {
    enforceRowIdentityAndDelete(val, ctx)
    if (val._delete !== true) {
      if (!val.category || !val.category.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: '후보지 카테고리(category)는 필수입니다.',
        })
      }
      if (!val.name || !val.name.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['name'],
          message: '후보지 이름(name)은 필수입니다.',
        })
      }
    }
  })

export const tripIoPayloadSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION).describe('스키마 버전 (1 고정)'),
    trip: tripExportMetaSchema.describe('여행 기본 정보'),
    itinerary: z.array(itineraryIoRowSchema).describe('일정 목록'),
    bookings: z.array(bookingIoRowSchema).describe('예약 목록'),
    checklists: z.array(checklistIoRowSchema).describe('준비물 목록'),
    places: z.array(placeIoRowSchema).describe('후보지 목록'),
  })
  .strict()

export const overwriteConflictKeySchema = z
  .object({
    key: z.string().min(1).max(64),
    expectedVersion: versionValueSchema,
  })
  .strict()

export const tripIoApplyPayloadSchema = tripIoPayloadSchema
  .extend({
    approvedKeys: z.array(z.string().min(1)).max(MAX_IMPORT_ROWS).optional(),
    overwriteConflictKeys: z.array(overwriteConflictKeySchema).max(MAX_IMPORT_ROWS).optional(),
  })
  .strict()

/**
 * Top-level single-underscore keys (_guide, _schema, etc.) are metadata and
 * ignored on import. Double-underscore keys like __proto__ are preserved so
 * strict validation still rejects prototype-pollution attempts.
 */
function isRootGuideMetaKey(key: string): boolean {
  return key.startsWith('_') && !key.startsWith('__')
}

export function stripRootGuideKeys(rawBody: unknown): unknown {
  if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
    return rawBody
  }
  const keys = Object.keys(rawBody)
  if (!keys.some(isRootGuideMetaKey)) {
    return rawBody
  }
  const source = rawBody as Record<string, unknown>
  const cleaned: Record<string, unknown> = {}
  for (const key of keys) {
    if (isRootGuideMetaKey(key)) continue
    Object.defineProperty(cleaned, key, {
      value: source[key],
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return cleaned
}

export type TripIoJsonSchema = z.core.JSONSchema.BaseSchema

function buildTripIoJsonSchema(): TripIoJsonSchema {
  const schema = toJSONSchema(tripIoPayloadSchema, { unrepresentable: 'any' }) as Record<
    string,
    unknown
  >
  const props = schema.properties as Record<string, Record<string, unknown>> | undefined
  if (props) {
    for (const [section, requiredFields] of Object.entries(SECTION_REQUIRED_ON_UPSERT)) {
      const itemsSchema = props[section]?.items as Record<string, unknown> | undefined
      if (itemsSchema) {
        itemsSchema.if = {
          properties: { _delete: { const: true } },
          required: ['_delete'],
        }
        itemsSchema.then = { required: ['id', 'version'] }
        itemsSchema.else = { required: [...requiredFields] }
      }
    }
  }
  return schema as TripIoJsonSchema
}

export const TRIP_IO_JSON_SCHEMA: TripIoJsonSchema = buildTripIoJsonSchema()

export type OverwriteConflictKey = z.infer<typeof overwriteConflictKeySchema>
export type TripExportMeta = z.infer<typeof tripExportMetaSchema>
export type ItineraryIoRow = z.infer<typeof itineraryIoRowSchema>
export type BookingIoRow = z.infer<typeof bookingIoRowSchema>
export type ChecklistIoRow = z.infer<typeof checklistIoRowSchema>
export type PlaceIoRow = z.infer<typeof placeIoRowSchema>
export type TripIoPayload = z.infer<typeof tripIoPayloadSchema>
export type TripIoApplyPayload = z.infer<typeof tripIoApplyPayloadSchema>
