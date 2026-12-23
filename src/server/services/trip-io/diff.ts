import type { z } from 'zod/v4'
import { TRIP_IO_GUIDE, type TripIoGuide } from './guide'
import {
  MAX_IMPORT_ROWS,
  SCHEMA_VERSION,
  TRIP_IO_JSON_SCHEMA,
  compareDateOrDateTime,
  stripRootGuideKeys,
  tripIoApplyPayloadSchema,
  tripIoPayloadSchema,
  type BookingIoRow,
  type ChecklistIoRow,
  type ItineraryIoRow,
  type PlaceIoRow,
  type TripIoApplyPayload,
  type TripIoJsonSchema,
  type TripIoPayload,
} from './schema'

export type TripIoEntity = 'trip' | 'itinerary' | 'bookings' | 'checklists' | 'places'
export type TripDiffEntity = 'itinerary' | 'bookings' | 'checklists' | 'places'
export type TripDiffStatus = 'add' | 'update' | 'delete' | 'unchanged' | 'conflict'

export interface DbTripMetaRow {
  id: string
  title: string
  destination: string | null
  startDate: string
  endDate: string
}

export interface DbItineraryRow {
  id: string
  tripId: string
  dayNumber: number | null
  archiveDayNumber?: number | null
  sortOrder: string
  startTime: string | null
  title: string
  placeName: string | null
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  mapUrl: string | null
  memo: string | null
  placeId: string | null
  isArchived: boolean
  version: number
}

export interface DbBookingRow {
  id: string
  tripId: string
  category: string
  title: string
  confirmationCode: string | null
  startAt: string | null
  endAt: string | null
  address: string | null
  memo: string | null
  version: number
}

export interface DbChecklistRow {
  id: string
  tripId: string
  scope: string
  title: string
  assigneeUserId: string | null
  isChecked: boolean
  sortOrder: string
  version: number
}

export interface DbPlaceRow {
  id: string
  tripId: string
  category: string
  name: string
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  linkUrl: string | null
  memo: string | null
  status: string
  version: number
}

export interface TripIoDbState {
  itinerary: DbItineraryRow[]
  bookings: DbBookingRow[]
  checklists: DbChecklistRow[]
  places: DbPlaceRow[]
}

export interface TripIoIssue {
  entity: TripIoEntity
  index: number | null
  id?: string | null
  field: string | null
  code: string
  message: string
}

export interface NormalizedItineraryData {
  dayNumber: number | null
  sortOrder: string | null
  startTime: string | null
  title: string
  placeName: string | null
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  mapUrl: string | null
  memo: string | null
  placeId: string | null
  isArchived: boolean
}

export interface NormalizedBookingData {
  category: 'FLIGHT' | 'STAY' | 'RENTAL' | 'TICKET' | 'ETC'
  title: string
  confirmationCode: string | null
  startAt: string | null
  endAt: string | null
  address: string | null
  memo: string | null
}

export interface NormalizedChecklistData {
  scope: 'SHARED' | 'PERSONAL'
  title: string
  isChecked: boolean
  sortOrder: string | null
}

export interface NormalizedPlaceData {
  category: string
  name: string
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  linkUrl: string | null
  memo: string | null
  status: 'CANDIDATE' | 'SELECTED' | 'REJECTED'
}

export type NormalizedRowData =
  | NormalizedItineraryData
  | NormalizedBookingData
  | NormalizedChecklistData
  | NormalizedPlaceData

export interface TripDiffItem {
  key: string
  entity: TripDiffEntity
  index: number
  id: string | null
  status: TripDiffStatus
  title: string
  changedFields: string[]
  currentVersion: number | null
  incomingVersion: number | null
  normalized: NormalizedRowData | null
}

export interface TripDiffSummary {
  add: number
  update: number
  delete: number
  unchanged: number
  conflict: number
}

export type TripDiffResult =
  | {
      ok: false
      code: 'VALIDATION_ERROR' | 'TOO_MANY_ROWS' | 'TRIP_ID_MISMATCH'
      message: string
      issues: TripIoIssue[]
    }
  | {
      ok: true
      data: TripIoPayload
      items: TripDiffItem[]
      summary: TripDiffSummary
      errors: TripIoIssue[]
      warnings: TripIoIssue[]
    }

export interface TripExportResponse {
  schemaVersion: typeof SCHEMA_VERSION
  _guide: TripIoGuide
  _schema: TripIoJsonSchema
  trip: {
    id: string
    title: string
    destination: string | null
    startDate: string
    endDate: string
  }
  itinerary: Array<{
    id: string
    version: number
    dayNumber: number | null
    sortOrder: string
    startTime: string | null
    title: string
    placeName: string | null
    address: string | null
    lat: number | null
    lng: number | null
    mapProvider: string | null
    mapUrl: string | null
    memo: string | null
    placeId: string | null
    isArchived: boolean
  }>
  bookings: Array<{
    id: string
    version: number
    category: string
    title: string
    confirmationCode: string | null
    startAt: string | null
    endAt: string | null
    address: string | null
    memo: string | null
  }>
  checklists: Array<{
    id: string
    version: number
    scope: string
    title: string
    isChecked: boolean
    sortOrder: string
  }>
  places: Array<{
    id: string
    version: number
    category: string
    name: string
    address: string | null
    lat: number | null
    lng: number | null
    mapProvider: string | null
    linkUrl: string | null
    memo: string | null
    status: string
  }>
}

export function computeTripDurationDays(startDate: string, endDate: string): number {
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0
  return Math.floor((endMs - startMs) / 86_400_000) + 1
}

export function normalizeItineraryDayNumber(
  dayNumber: number | null | undefined,
  tripDurationDays: number,
): number | null {
  if (dayNumber == null) return null
  if (tripDurationDays <= 0 || dayNumber > tripDurationDays) return null
  return dayNumber
}

export interface TripExportSchemaResponse {
  schemaVersion: typeof SCHEMA_VERSION
  _guide: TripIoGuide
  _schema: TripIoJsonSchema
}

export function serializeTripExportSchema(): TripExportSchemaResponse {
  return {
    schemaVersion: SCHEMA_VERSION,
    _guide: TRIP_IO_GUIDE,
    _schema: TRIP_IO_JSON_SCHEMA,
  }
}

export function serializeTripExport(input: {
  trip: DbTripMetaRow
  itinerary: DbItineraryRow[]
  bookings: DbBookingRow[]
  checklists: DbChecklistRow[]
  places: DbPlaceRow[]
  currentUserId: string
}): TripExportResponse {
  return {
    schemaVersion: SCHEMA_VERSION,
    _guide: TRIP_IO_GUIDE,
    _schema: TRIP_IO_JSON_SCHEMA,
    trip: {
      id: input.trip.id,
      title: input.trip.title,
      destination: input.trip.destination ?? null,
      startDate: input.trip.startDate,
      endDate: input.trip.endDate,
    },
    itinerary: input.itinerary.map((row) => ({
      id: row.id,
      version: row.version,
      dayNumber: row.dayNumber ?? null,
      sortOrder: row.sortOrder,
      startTime: row.startTime ?? null,
      title: row.title,
      placeName: row.placeName ?? null,
      address: row.address ?? null,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
      mapProvider: row.mapProvider ?? null,
      mapUrl: row.mapUrl ?? null,
      memo: row.memo ?? null,
      placeId: row.placeId ?? null,
      isArchived: Boolean(row.isArchived),
    })),
    bookings: input.bookings.map((row) => ({
      id: row.id,
      version: row.version,
      category: row.category,
      title: row.title,
      confirmationCode: row.confirmationCode ?? null,
      startAt: row.startAt ?? null,
      endAt: row.endAt ?? null,
      address: row.address ?? null,
      memo: row.memo ?? null,
    })),
    checklists: input.checklists
      .filter((row) => row.scope === 'SHARED' || row.assigneeUserId === input.currentUserId)
      .map((row) => ({
        id: row.id,
        version: row.version,
        scope: row.scope,
        title: row.title,
        isChecked: Boolean(row.isChecked),
        sortOrder: row.sortOrder,
      })),
    places: input.places.map((row) => ({
      id: row.id,
      version: row.version,
      category: row.category,
      name: row.name,
      address: row.address ?? null,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
      mapProvider: row.mapProvider ?? null,
      linkUrl: row.linkUrl ?? null,
      memo: row.memo ?? null,
      status: row.status,
    })),
  }
}

function zodIssuesToTripIoIssues(error: z.ZodError): TripIoIssue[] {
  return error.issues.map((issue) => {
    const [head, second, ...rest] = issue.path
    const entity: TripIoEntity =
      head === 'trip' ||
      head === 'itinerary' ||
      head === 'bookings' ||
      head === 'checklists' ||
      head === 'places'
        ? head
        : 'trip'
    const index = typeof second === 'number' ? second : null
    const fieldParts =
      index !== null
        ? rest.map(String)
        : second !== undefined
          ? [String(second), ...rest.map(String)]
          : head !== undefined && entity === 'trip' && head !== 'trip'
            ? [String(head)]
            : []
    if (issue.code === 'unrecognized_keys' && 'keys' in issue && Array.isArray(issue.keys)) {
      fieldParts.push(...issue.keys.map(String))
    }
    return {
      entity,
      index,
      field: fieldParts.length > 0 ? fieldParts.join('.') : null,
      code: 'VALIDATION_ERROR',
      message: issue.message,
    }
  })
}

function countTotalRows(data: TripIoPayload): number {
  return (
    data.itinerary.length +
    data.bookings.length +
    data.checklists.length +
    data.places.length
  )
}

function valuesEqual(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null)
}

function diffFields(
  fields: readonly string[],
  nextObj: Record<string, unknown>,
  dbObj: Record<string, unknown>,
): string[] {
  const changed: string[] = []
  for (const field of fields) {
    if (!valuesEqual(nextObj[field], dbObj[field])) {
      changed.push(field)
    }
  }
  return changed
}

const ITINERARY_COMPARE_FIELDS = [
  'dayNumber',
  'sortOrder',
  'startTime',
  'title',
  'placeName',
  'address',
  'lat',
  'lng',
  'mapProvider',
  'mapUrl',
  'memo',
  'placeId',
  'isArchived',
] as const

const BOOKING_COMPARE_FIELDS = [
  'category',
  'title',
  'confirmationCode',
  'startAt',
  'endAt',
  'address',
  'memo',
] as const

const CHECKLIST_COMPARE_FIELDS = ['scope', 'title', 'isChecked', 'sortOrder'] as const

const PLACE_COMPARE_FIELDS = [
  'category',
  'name',
  'address',
  'lat',
  'lng',
  'mapProvider',
  'linkUrl',
  'memo',
  'status',
] as const

export interface TripImportContext {
  tripId: string
  tripStartDate: string
  tripEndDate: string
  currentUserId: string
  existing: TripIoDbState
}

export function validateAndDiffTripImport(
  rawBody: unknown,
  context: TripImportContext,
): TripDiffResult {
  const parsed = tripIoPayloadSchema.safeParse(stripRootGuideKeys(rawBody))
  if (!parsed.success) {
    const issues = zodIssuesToTripIoIssues(parsed.error)
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: issues[0]?.message || '유효하지 않은 JSON 형식입니다.',
      issues,
    }
  }

  return diffValidatedPayload(parsed.data, context)
}

export function parseAndDiffTripApply(
  rawBody: unknown,
  context: TripImportContext,
):
  | {
      ok: false
      code: 'VALIDATION_ERROR' | 'TOO_MANY_ROWS' | 'TRIP_ID_MISMATCH'
      message: string
      issues: TripIoIssue[]
    }
  | {
      ok: true
      payload: TripIoApplyPayload
      diff: Extract<TripDiffResult, { ok: true }>
    } {
  const parsed = tripIoApplyPayloadSchema.safeParse(stripRootGuideKeys(rawBody))
  if (!parsed.success) {
    const issues = zodIssuesToTripIoIssues(parsed.error)
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: issues[0]?.message || '유효하지 않은 JSON 형식입니다.',
      issues,
    }
  }

  const { approvedKeys: _a, overwriteConflictKeys: _o, ...basePayload } = parsed.data
  const diff = diffValidatedPayload(basePayload, context)
  if (!diff.ok) return diff

  return {
    ok: true,
    payload: parsed.data,
    diff,
  }
}

function diffValidatedPayload(
  data: TripIoPayload,
  context: TripImportContext,
): TripDiffResult {
  if (data.trip.id !== context.tripId) {
    return {
      ok: false,
      code: 'TRIP_ID_MISMATCH',
      message: 'JSON의 trip.id가 현재 여행과 일치하지 않습니다.',
      issues: [
        {
          entity: 'trip',
          index: null,
          id: data.trip.id,
          field: 'id',
          code: 'TRIP_ID_MISMATCH',
          message: 'JSON의 trip.id가 현재 여행과 일치하지 않습니다.',
        },
      ],
    }
  }

  if (countTotalRows(data) > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      code: 'TOO_MANY_ROWS',
      message: `전체 항목 수는 최대 ${MAX_IMPORT_ROWS}행까지 가져올 수 있습니다.`,
      issues: [
        {
          entity: 'trip',
          index: null,
          field: null,
          code: 'TOO_MANY_ROWS',
          message: `전체 항목 수는 최대 ${MAX_IMPORT_ROWS}행까지 가져올 수 있습니다.`,
        },
      ],
    }
  }

  const tripDurationDays = computeTripDurationDays(context.tripStartDate, context.tripEndDate)
  const itineraryItems: TripDiffItem[] = []
  const bookingItems: TripDiffItem[] = []
  const checklistItems: TripDiffItem[] = []
  const placeItems: TripDiffItem[] = []
  const itineraryErrors: TripIoIssue[] = []
  const bookingErrors: TripIoIssue[] = []
  const checklistErrors: TripIoIssue[] = []
  const placeErrors: TripIoIssue[] = []

  const itineraryWarnings: TripIoIssue[] = []
  const placeWarnings: TripIoIssue[] = []
  const deletingPlaceIds = new Set<string>()

  const itineraryMap = new Map(context.existing.itinerary.map((r) => [r.id, r]))
  const bookingMap = new Map(context.existing.bookings.map((r) => [r.id, r]))
  const checklistMap = new Map(
    context.existing.checklists
      .filter((r) => r.scope === 'SHARED' || r.assigneeUserId === context.currentUserId)
      .map((r) => [r.id, r]),
  )
  const placeMap = new Map(context.existing.places.map((r) => [r.id, r]))

  // 1. Places
  const seenPlaceIds = new Set<string>()
  data.places.forEach((row: PlaceIoRow, index: number) => {
    const key = `places:${index}`
    if (!row.id) {
      const normalized: NormalizedPlaceData = {
        category: row.category!,
        name: row.name!,
        address: row.address ?? null,
        lat: row.lat ?? null,
        lng: row.lng ?? null,
        mapProvider: row.mapProvider ?? null,
        linkUrl: row.linkUrl ?? null,
        memo: row.memo ?? null,
        status: row.status ?? 'CANDIDATE',
      }
      placeItems.push({
        key,
        entity: 'places',
        index,
        id: null,
        status: 'add',
        title: normalized.name,
        changedFields: [],
        currentVersion: null,
        incomingVersion: null,
        normalized,
      })
      return
    }

    if (seenPlaceIds.has(row.id)) {
      placeErrors.push({
        entity: 'places',
        index,
        id: row.id,
        field: 'id',
        code: 'DUPLICATE_ID',
        message: '중복된 후보지 id입니다.',
      })
      return
    }
    seenPlaceIds.add(row.id)

    const existing = placeMap.get(row.id)
    if (!existing) {
      placeErrors.push({
        entity: 'places',
        index,
        id: row.id,
        field: 'id',
        code: 'NOT_FOUND',
        message: '현재 여행에서 찾을 수 없는 후보지 id입니다.',
      })
      return
    }

    if (row._delete === true) {
      deletingPlaceIds.add(row.id)
      placeWarnings.push({
        entity: 'places',
        index,
        id: row.id,
        field: null,
        code: 'PLACE_DELETE_CASCADE',
        message:
          '후보지를 삭제하면 연결된 투표 기록(CASCADE)이 함께 삭제되고, 참조 중인 일정의 후보지 연결(placeId)이 해제(NULL)됩니다.',
      })
      placeItems.push({
        key,
        entity: 'places',
        index,
        id: row.id,
        status: row.version !== existing.version ? 'conflict' : 'delete',
        title: existing.name,
        changedFields: [],
        currentVersion: existing.version,
        incomingVersion: row.version ?? null,
        normalized: null,
      })
      return
    }

    const normalized: NormalizedPlaceData = {
      category: row.category!,
      name: row.name!,
      address: row.address === undefined ? existing.address : row.address,
      lat: row.lat === undefined ? existing.lat : row.lat,
      lng: row.lng === undefined ? existing.lng : row.lng,
      mapProvider: row.mapProvider === undefined ? existing.mapProvider : row.mapProvider,
      linkUrl: row.linkUrl === undefined ? existing.linkUrl : row.linkUrl,
      memo: row.memo === undefined ? existing.memo : row.memo,
      status: row.status === undefined ? (existing.status as NormalizedPlaceData['status']) : row.status,
    }
    const changedFields = diffFields(
      PLACE_COMPARE_FIELDS,
      normalized as unknown as Record<string, unknown>,
      existing as unknown as Record<string, unknown>,
    )
    const status: TripDiffStatus =
      row.version !== existing.version
        ? 'conflict'
        : changedFields.length === 0
          ? 'unchanged'
          : 'update'

    placeItems.push({
      key,
      entity: 'places',
      index,
      id: row.id,
      status,
      title: normalized.name,
      changedFields,
      currentVersion: existing.version,
      incomingVersion: row.version ?? null,
      normalized,
    })
  })

  // 2. Itinerary
  const seenItineraryIds = new Set<string>()
  data.itinerary.forEach((row: ItineraryIoRow, index: number) => {
    const key = `itinerary:${index}`
    if (!row.id) {
      const placeId = row.placeId ?? null
      if (placeId && !placeMap.has(placeId)) {
        itineraryErrors.push({
          entity: 'itinerary',
          index,
          id: null,
          field: 'placeId',
          code: 'PLACE_NOT_FOUND',
          message: '연결된 후보지(placeId)를 현재 여행에서 찾을 수 없습니다.',
        })
        return
      }
      if (placeId && deletingPlaceIds.has(placeId)) {
        itineraryWarnings.push({
          entity: 'itinerary',
          index,
          id: null,
          field: 'placeId',
          code: 'DELETED_PLACE_REFERENCE',
          message:
            '같은 가져오기에서 삭제 예정인 후보지(placeId)를 참조하고 있어, 적용 시 일정의 후보지 연결이 해제(NULL)되고 해당 후보지의 투표 기록도 함께 삭제됩니다.',
        })
      }
      const normalized: NormalizedItineraryData = {
        dayNumber: normalizeItineraryDayNumber(row.dayNumber, tripDurationDays),
        sortOrder: row.sortOrder ?? null,
        startTime: row.startTime ?? null,
        title: row.title!,
        placeName: row.placeName ?? null,
        address: row.address ?? null,
        lat: row.lat ?? null,
        lng: row.lng ?? null,
        mapProvider: row.mapProvider ?? null,
        mapUrl: row.mapUrl ?? null,
        memo: row.memo ?? null,
        placeId,
        isArchived: row.isArchived ?? false,
      }
      itineraryItems.push({
        key,
        entity: 'itinerary',
        index,
        id: null,
        status: 'add',
        title: normalized.title,
        changedFields: [],
        currentVersion: null,
        incomingVersion: null,
        normalized,
      })
      return
    }

    if (seenItineraryIds.has(row.id)) {
      itineraryErrors.push({
        entity: 'itinerary',
        index,
        id: row.id,
        field: 'id',
        code: 'DUPLICATE_ID',
        message: '중복된 일정 id입니다.',
      })
      return
    }
    seenItineraryIds.add(row.id)

    const existing = itineraryMap.get(row.id)
    if (!existing) {
      itineraryErrors.push({
        entity: 'itinerary',
        index,
        id: row.id,
        field: 'id',
        code: 'NOT_FOUND',
        message: '현재 여행에서 찾을 수 없는 일정 id입니다.',
      })
      return
    }

    if (row._delete === true) {
      itineraryItems.push({
        key,
        entity: 'itinerary',
        index,
        id: row.id,
        status: row.version !== existing.version ? 'conflict' : 'delete',
        title: existing.title,
        changedFields: [],
        currentVersion: existing.version,
        incomingVersion: row.version ?? null,
        normalized: null,
      })
      return
    }

    const placeId = row.placeId === undefined ? existing.placeId : row.placeId
    if (placeId && !placeMap.has(placeId)) {
      itineraryErrors.push({
        entity: 'itinerary',
        index,
        id: row.id,
        field: 'placeId',
        code: 'PLACE_NOT_FOUND',
        message: '연결된 후보지(placeId)를 현재 여행에서 찾을 수 없습니다.',
      })
      return
    }
    if (placeId && deletingPlaceIds.has(placeId)) {
      itineraryWarnings.push({
        entity: 'itinerary',
        index,
        id: row.id,
        field: 'placeId',
        code: 'DELETED_PLACE_REFERENCE',
        message:
          '같은 가져오기에서 삭제 예정인 후보지(placeId)를 참조하고 있어, 적용 시 일정의 후보지 연결이 해제(NULL)되고 해당 후보지의 투표 기록도 함께 삭제됩니다.',
      })
    }

    const nextDayNumber =
      row.dayNumber === undefined
        ? normalizeItineraryDayNumber(existing.dayNumber, tripDurationDays)
        : normalizeItineraryDayNumber(row.dayNumber, tripDurationDays)

    const nextIsArchived =
      row.isArchived !== undefined
        ? row.isArchived
        : nextDayNumber !== null
          ? false
          : Boolean(existing.isArchived)

    const normalized: NormalizedItineraryData = {
      dayNumber: nextDayNumber,
      sortOrder: row.sortOrder === undefined ? existing.sortOrder : row.sortOrder,
      startTime: row.startTime === undefined ? existing.startTime : row.startTime,
      title: row.title!,
      placeName: row.placeName === undefined ? existing.placeName : row.placeName,
      address: row.address === undefined ? existing.address : row.address,
      lat: row.lat === undefined ? existing.lat : row.lat,
      lng: row.lng === undefined ? existing.lng : row.lng,
      mapProvider: row.mapProvider === undefined ? existing.mapProvider : row.mapProvider,
      mapUrl: row.mapUrl === undefined ? existing.mapUrl : row.mapUrl,
      memo: row.memo === undefined ? existing.memo : row.memo,
      placeId,
      isArchived: nextIsArchived,
    }

    const changedFields = diffFields(
      ITINERARY_COMPARE_FIELDS,
      normalized as unknown as Record<string, unknown>,
      existing as unknown as Record<string, unknown>,
    )
    const status: TripDiffStatus =
      row.version !== existing.version
        ? 'conflict'
        : changedFields.length === 0
          ? 'unchanged'
          : 'update'

    itineraryItems.push({
      key,
      entity: 'itinerary',
      index,
      id: row.id,
      status,
      title: normalized.title,
      changedFields,
      currentVersion: existing.version,
      incomingVersion: row.version ?? null,
      normalized,
    })
  })

  // 3. Bookings
  const seenBookingIds = new Set<string>()
  data.bookings.forEach((row: BookingIoRow, index: number) => {
    const key = `bookings:${index}`
    if (!row.id) {
      const normalized: NormalizedBookingData = {
        category: row.category!,
        title: row.title!,
        confirmationCode: row.confirmationCode ?? null,
        startAt: row.startAt ?? null,
        endAt: row.endAt ?? null,
        address: row.address ?? null,
        memo: row.memo ?? null,
      }
      bookingItems.push({
        key,
        entity: 'bookings',
        index,
        id: null,
        status: 'add',
        title: normalized.title,
        changedFields: [],
        currentVersion: null,
        incomingVersion: null,
        normalized,
      })
      return
    }

    if (seenBookingIds.has(row.id)) {
      bookingErrors.push({
        entity: 'bookings',
        index,
        id: row.id,
        field: 'id',
        code: 'DUPLICATE_ID',
        message: '중복된 예약 id입니다.',
      })
      return
    }
    seenBookingIds.add(row.id)

    const existing = bookingMap.get(row.id)
    if (!existing) {
      bookingErrors.push({
        entity: 'bookings',
        index,
        id: row.id,
        field: 'id',
        code: 'NOT_FOUND',
        message: '현재 여행에서 찾을 수 없는 예약 id입니다.',
      })
      return
    }

    if (row._delete === true) {
      bookingItems.push({
        key,
        entity: 'bookings',
        index,
        id: row.id,
        status: row.version !== existing.version ? 'conflict' : 'delete',
        title: existing.title,
        changedFields: [],
        currentVersion: existing.version,
        incomingVersion: row.version ?? null,
        normalized: null,
      })
      return
    }

    const startAt = row.startAt === undefined ? existing.startAt : row.startAt
    const endAt = row.endAt === undefined ? existing.endAt : row.endAt
    if (startAt && endAt && compareDateOrDateTime(startAt, endAt) > 0) {
      bookingErrors.push({
        entity: 'bookings',
        index,
        id: row.id,
        field: 'endAt',
        code: 'VALIDATION_ERROR',
        message: '예약 종료 일시는 시작 일시 이후여야 합니다.',
      })
      return
    }

    const normalized: NormalizedBookingData = {
      category: row.category!,
      title: row.title!,
      confirmationCode:
        row.confirmationCode === undefined ? existing.confirmationCode : row.confirmationCode,
      startAt,
      endAt,
      address: row.address === undefined ? existing.address : row.address,
      memo: row.memo === undefined ? existing.memo : row.memo,
    }
    const changedFields = diffFields(
      BOOKING_COMPARE_FIELDS,
      normalized as unknown as Record<string, unknown>,
      existing as unknown as Record<string, unknown>,
    )
    const status: TripDiffStatus =
      row.version !== existing.version
        ? 'conflict'
        : changedFields.length === 0
          ? 'unchanged'
          : 'update'

    bookingItems.push({
      key,
      entity: 'bookings',
      index,
      id: row.id,
      status,
      title: normalized.title,
      changedFields,
      currentVersion: existing.version,
      incomingVersion: row.version ?? null,
      normalized,
    })
  })

  // 4. Checklists
  const seenChecklistIds = new Set<string>()
  data.checklists.forEach((row: ChecklistIoRow, index: number) => {
    const key = `checklists:${index}`
    if (!row.id) {
      const normalized: NormalizedChecklistData = {
        scope: row.scope!,
        title: row.title!,
        isChecked: row.isChecked ?? false,
        sortOrder: row.sortOrder ?? null,
      }
      checklistItems.push({
        key,
        entity: 'checklists',
        index,
        id: null,
        status: 'add',
        title: normalized.title,
        changedFields: [],
        currentVersion: null,
        incomingVersion: null,
        normalized,
      })
      return
    }

    if (seenChecklistIds.has(row.id)) {
      checklistErrors.push({
        entity: 'checklists',
        index,
        id: row.id,
        field: 'id',
        code: 'DUPLICATE_ID',
        message: '중복된 준비물 id입니다.',
      })
      return
    }
    seenChecklistIds.add(row.id)

    const existing = checklistMap.get(row.id)
    if (!existing) {
      checklistErrors.push({
        entity: 'checklists',
        index,
        id: row.id,
        field: 'id',
        code: 'NOT_FOUND',
        message: '현재 여행에서 찾을 수 없거나 접근할 수 없는 준비물 id입니다.',
      })
      return
    }

    if (row._delete === true) {
      checklistItems.push({
        key,
        entity: 'checklists',
        index,
        id: row.id,
        status: row.version !== existing.version ? 'conflict' : 'delete',
        title: existing.title,
        changedFields: [],
        currentVersion: existing.version,
        incomingVersion: row.version ?? null,
        normalized: null,
      })
      return
    }

    const normalized: NormalizedChecklistData = {
      scope: row.scope!,
      title: row.title!,
      isChecked: row.isChecked === undefined ? Boolean(existing.isChecked) : row.isChecked,
      sortOrder: row.sortOrder === undefined ? existing.sortOrder : row.sortOrder,
    }
    const changedFields = diffFields(
      CHECKLIST_COMPARE_FIELDS,
      normalized as unknown as Record<string, unknown>,
      existing as unknown as Record<string, unknown>,
    )
    const status: TripDiffStatus =
      row.version !== existing.version
        ? 'conflict'
        : changedFields.length === 0
          ? 'unchanged'
          : 'update'

    checklistItems.push({
      key,
      entity: 'checklists',
      index,
      id: row.id,
      status,
      title: normalized.title,
      changedFields,
      currentVersion: existing.version,
      incomingVersion: row.version ?? null,
      normalized,
    })
  })

  const items = [...itineraryItems, ...bookingItems, ...checklistItems, ...placeItems]
  const errors = [...itineraryErrors, ...bookingErrors, ...checklistErrors, ...placeErrors]
  const warnings = [...itineraryWarnings, ...placeWarnings]

  const summary: TripDiffSummary = {
    add: 0,
    update: 0,
    delete: 0,
    unchanged: 0,
    conflict: 0,
  }
  for (const item of items) {
    summary[item.status] += 1
  }

  return {
    ok: true,
    data,
    items,
    summary,
    errors,
    warnings,
  }
}
