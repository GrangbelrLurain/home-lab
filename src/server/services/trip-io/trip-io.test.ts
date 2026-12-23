import { describe, expect, it } from 'vitest'
import {
  MAX_IMPORT_BODY_BYTES,
  MAX_IMPORT_ROWS,
  SCHEMA_VERSION,
  bookingIoRowSchema,
  checklistIoRowSchema,
  itineraryIoRowSchema,
  placeIoRowSchema,
  serializeTripExport,
  serializeTripExportSchema,
  validateAndDiffTripImport,
  type TripIoDbState,
} from './index'

const baseTrip = {
  id: 'trip-1',
  hostFamilyId: 'fam-1',
  title: '제주 가족 여행',
  destination: '제주도',
  startDate: '2026-12-19',
  endDate: '2026-12-23',
  budgetAmount: 1000000,
  baseCurrency: 'KRW',
  defaultExchangeRates: {},
  status: 'PLANNING',
  createdBy: 'user-owner',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  version: 1,
}

function makeDbState(): TripIoDbState {
  return {
    itinerary: [
      {
        id: 'it-1',
        tripId: 'trip-1',
        dayNumber: 1,
        archiveDayNumber: null,
        sortOrder: 'Vzzzz',
        startTime: '10:00',
        title: '공항 도착',
        placeName: '제주국제공항',
        address: '제주시 공항로 2',
        lat: 33.5104,
        lng: 126.4914,
        mapProvider: 'GOOGLE',
        mapUrl: 'https://maps.google.com/?q=33.5104,126.4914',
        memo: '렌터카 픽업',
        placeId: 'pl-1',
        isArchived: false,
        version: 1,
      },
      {
        id: 'it-2',
        tripId: 'trip-1',
        dayNumber: 2,
        archiveDayNumber: null,
        sortOrder: 'W0001',
        startTime: '12:00',
        title: '점심 식사',
        placeName: null,
        address: null,
        lat: null,
        lng: null,
        mapProvider: null,
        mapUrl: null,
        memo: null,
        placeId: null,
        isArchived: false,
        version: 2,
      },
    ],
    bookings: [
      {
        id: 'bk-1',
        tripId: 'trip-1',
        category: 'STAY',
        title: '해변 리조트',
        confirmationCode: 'RES-123',
        startAt: '2026-12-19T15:00',
        endAt: '2026-12-23T11:00',
        address: '제주시 애월읍',
        memo: '오션뷰',
        version: 1,
      },
    ],
    checklists: [
      {
        id: 'ck-shared',
        tripId: 'trip-1',
        scope: 'SHARED',
        title: '상비약',
        assigneeUserId: 'user-owner',
        isChecked: false,
        sortOrder: 'Vzzzz',
        version: 1,
      },
      {
        id: 'ck-mine',
        tripId: 'trip-1',
        scope: 'PERSONAL',
        title: '내 여권',
        assigneeUserId: 'user-member',
        isChecked: true,
        sortOrder: 'W0001',
        version: 1,
      },
      {
        id: 'ck-other-personal',
        tripId: 'trip-1',
        scope: 'PERSONAL',
        title: '다른 사람 개인물품',
        assigneeUserId: 'user-owner',
        isChecked: false,
        sortOrder: 'W0002',
        version: 1,
      },
    ],
    places: [
      {
        id: 'pl-1',
        tripId: 'trip-1',
        category: 'SIGHTSEEING',
        name: '성산일출봉',
        address: '서귀포시 성산읍',
        lat: 33.4581,
        lng: 126.9425,
        mapProvider: 'GOOGLE',
        linkUrl: 'https://maps.google.com/?q=33.4581,126.9425',
        memo: '아침 일출',
        status: 'SELECTED',
        version: 1,
      },
    ],
  }
}

describe('trip-io pure unit tests', () => {
  it('constants match 1단계 spec limits', () => {
    expect(SCHEMA_VERSION).toBe(1)
    expect(MAX_IMPORT_ROWS).toBe(500)
    expect(MAX_IMPORT_BODY_BYTES).toBe(1_048_576)
  })

  it('serializeTripExport omits PII, internal userIds, hostFamilyId, and other users personal checklists', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    expect(exported.schemaVersion).toBe(1)
    expect(exported.trip).toEqual({
      id: 'trip-1',
      title: '제주 가족 여행',
      destination: '제주도',
      startDate: '2026-12-19',
      endDate: '2026-12-23',
    })

    // Only shared + currentUserId's personal checklist items are included
    expect(exported.checklists.map((c) => c.id)).toEqual(['ck-shared', 'ck-mine'])

    const rawJson = JSON.stringify(exported)
    expect(rawJson).not.toContain('user-owner')
    expect(rawJson).not.toContain('user-member')
    expect(rawJson).not.toContain('fam-1')
    expect(rawJson).not.toContain('assigneeUserId')
    expect(rawJson).not.toContain('createdBy')
    expect(rawJson).not.toContain('hostFamilyId')
    expect(rawJson).not.toContain('archiveDayNumber')
    expect(rawJson).not.toContain('다른 사람 개인물품')
  })

  it('round-trip: export -> validateAndDiffTripImport marks every item as unchanged with zero errors', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const diff = validateAndDiffTripImport(exported, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.errors).toEqual([])
    expect(diff.summary).toEqual({
      add: 0,
      update: 0,
      delete: 0,
      unchanged: 6,
      conflict: 0,
    })
    expect(diff.items.every((item) => item.status === 'unchanged')).toBe(true)
  })

  it('classifies add, update, explicit _delete, unchanged, and version conflict accurately', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const edited = {
      ...exported,
      itinerary: [
        // unchanged
        exported.itinerary[0]!,
        // conflict (DB version is 2, incoming version is 1)
        { ...exported.itinerary[1]!, version: 1, title: '충돌 수정' },
        // add (no id)
        { dayNumber: 3, startTime: '14:30', title: '새 일정' },
      ],
      bookings: [
        // update
        { ...exported.bookings[0]!, memo: '수정된 메모' },
      ],
      checklists: [
        // explicit delete
        { id: 'ck-shared', version: 1, _delete: true },
        // ck-mine omitted -> MUST NOT be marked as delete!
      ],
      places: exported.places,
    }

    const diff = validateAndDiffTripImport(edited, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.errors).toEqual([])
    expect(diff.summary).toEqual({
      add: 1,
      update: 1,
      delete: 1,
      unchanged: 2,
      conflict: 1,
    })

    const byKey = new Map(diff.items.map((item) => [item.key, item]))
    expect(byKey.get('itinerary:0')?.status).toBe('unchanged')
    expect(byKey.get('itinerary:1')?.status).toBe('conflict')
    expect(byKey.get('itinerary:1')?.changedFields).toEqual(['title'])
    expect(byKey.get('itinerary:2')?.status).toBe('add')
    expect(byKey.get('bookings:0')?.status).toBe('update')
    expect(byKey.get('bookings:0')?.changedFields).toEqual(['memo'])
    expect(byKey.get('checklists:0')?.status).toBe('delete')
    expect(byKey.get('places:0')?.status).toBe('unchanged')
    // ck-mine was omitted from input, so it must NOT appear as delete
    expect(diff.items.some((i) => i.id === 'ck-mine')).toBe(false)
  })

  it('normalizes out-of-range itinerary dayNumber to null (unassigned)', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const edited = {
      ...exported,
      itinerary: [
        // 5-day trip (Dec 19..23); dayNumber 10 is out of range -> null
        { dayNumber: 10, startTime: '09:00', title: '범위 밖 일정' },
      ],
    }

    const diff = validateAndDiffTripImport(edited, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.items[0]?.status).toBe('add')
    expect(diff.items[0]?.normalized).toMatchObject({ dayNumber: null })
  })

  it('rejects unknown keys (Zod strict), invalid HH:mm, tripId mismatch, and >500 rows', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    // Unknown key on root
    const unknownRoot = validateAndDiffTripImport(
      { ...exported, extraField: 'nope' },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(unknownRoot.ok).toBe(false)

    // Unknown key on row
    const unknownRow = validateAndDiffTripImport(
      {
        ...exported,
        itinerary: [{ title: '일정', hackedField: true }],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(unknownRow.ok).toBe(false)

    // Invalid HH:mm time
    const badTime = validateAndDiffTripImport(
      {
        ...exported,
        itinerary: [{ title: '일정', startTime: '25:99' }],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(badTime.ok).toBe(false)

    // TripId mismatch
    const mismatch = validateAndDiffTripImport(
      {
        ...exported,
        trip: { ...exported.trip, id: 'trip-other' },
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(mismatch.ok).toBe(false)
    if (!mismatch.ok) {
      expect(mismatch.code).toBe('TRIP_ID_MISMATCH')
    }

    // > 500 total rows
    const tooMany = validateAndDiffTripImport(
      {
        ...exported,
        itinerary: Array.from({ length: 501 }, (_, i) => ({ title: `항목 ${i}` })),
        bookings: [],
        checklists: [],
        places: [],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(tooMany.ok).toBe(false)
    if (!tooMany.ok) {
      expect(tooMany.code).toBe('TOO_MANY_ROWS')
    }
  })

  it('reports row-level errors for unknown/foreign IDs, duplicate IDs, and other users personal checklist IDs', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const withErrors = {
      ...exported,
      itinerary: [
        { ...exported.itinerary[0]!, id: 'foreign-trip-item', version: 1 },
        exported.itinerary[0]!,
        exported.itinerary[0]!,
      ],
      checklists: [
        { id: 'ck-other-personal', version: 1, scope: 'PERSONAL' as const, title: '탈취', isChecked: true },
      ],
    }

    const diff = validateAndDiffTripImport(withErrors, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.errors.length).toBeGreaterThanOrEqual(3)
    expect(diff.errors.some((e) => e.entity === 'itinerary' && e.index === 0 && e.field === 'id')).toBe(true)
    expect(diff.errors.some((e) => e.entity === 'itinerary' && e.index === 2 && e.field === 'id')).toBe(true)
    expect(diff.errors.some((e) => e.entity === 'checklists' && e.index === 0 && e.field === 'id')).toBe(true)
  })

  it('emits warnings when itinerary references a placeId marked for deletion in the same batch', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const payload = {
      ...exported,
      itinerary: [
        exported.itinerary[0]!, // references pl-1
        { title: '새 일정', placeId: 'pl-1' }, // new itinerary referencing pl-1
      ],
      places: [{ id: 'pl-1', version: 1, _delete: true }],
    }

    const diff = validateAndDiffTripImport(payload, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.errors).toEqual([])
    expect(diff.warnings.some((w) => w.code === 'PLACE_DELETE_CASCADE' && w.entity === 'places' && w.index === 0)).toBe(true)
    expect(diff.warnings.some((w) => w.code === 'DELETED_PLACE_REFERENCE' && w.entity === 'itinerary' && w.index === 0 && w.field === 'placeId')).toBe(true)
    expect(diff.warnings.some((w) => w.code === 'DELETED_PLACE_REFERENCE' && w.entity === 'itinerary' && w.index === 1 && w.field === 'placeId')).toBe(true)
  })

  it('rejects __proto__/constructor/prototype keys, invalid calendar dates, and startAt > endAt', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    // __proto__ / constructor / prototype keys via JSON.parse
    const protoPayload = JSON.parse(
      JSON.stringify(exported).replace(
        '"schemaVersion":1',
        '"schemaVersion":1,"__proto__":{"polluted":true}',
      ),
    )
    expect(
      validateAndDiffTripImport(protoPayload, {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      }).ok,
    ).toBe(false)

    const constructorPayload = {
      ...exported,
      itinerary: [JSON.parse('{"title":"일정","constructor":{"x":1}}')],
    }
    expect(
      validateAndDiffTripImport(constructorPayload, {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      }).ok,
    ).toBe(false)

    // Invalid calendar date (Feb 30)
    expect(
      validateAndDiffTripImport(
        {
          ...exported,
          trip: { ...exported.trip, startDate: '2026-02-30' },
        },
        {
          tripId: 'trip-1',
          tripStartDate: baseTrip.startDate,
          tripEndDate: baseTrip.endDate,
          currentUserId: 'user-member',
          existing: dbState,
        },
      ).ok,
    ).toBe(false)

    // Booking startAt > endAt (both on add and partial update)
    expect(
      validateAndDiffTripImport(
        {
          ...exported,
          bookings: [
            {
              category: 'STAY',
              title: '역전 예약',
              startAt: '2026-12-23T12:00',
              endAt: '2026-12-20T12:00',
            },
          ],
        },
        {
          tripId: 'trip-1',
          tripStartDate: baseTrip.startDate,
          tripEndDate: baseTrip.endDate,
          currentUserId: 'user-member',
          existing: dbState,
        },
      ).ok,
    ).toBe(false)

    const partialBooking = validateAndDiffTripImport(
      {
        ...exported,
        bookings: [
          {
            id: 'bk-1',
            version: 1,
            category: 'STAY',
            title: '해변 리조트',
            startAt: '2026-12-24T12:00', // endAt omitted -> DB 2026-12-23T11:00 -> startAt > endAt
          },
        ],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(partialBooking.ok).toBe(true)
    if (partialBooking.ok) {
      expect(partialBooking.errors.some((e) => e.entity === 'bookings' && e.field === 'endAt')).toBe(true)
    }
  })

  it('always includes _guide and _schema (even on empty trip) without PII', () => {
    const emptyState: TripIoDbState = {
      itinerary: [],
      bookings: [],
      checklists: [],
      places: [],
    }
    const exported = serializeTripExport({
      trip: baseTrip,
      ...emptyState,
      currentUserId: 'user-member',
    })

    expect(exported._guide).toBeDefined()
    expect(exported._guide.rules.length).toBeGreaterThanOrEqual(8)
    const rulesText = exported._guide.rules.join('\n')
    expect(rulesText).toContain('id')
    expect(rulesText).toContain('_delete')
    expect(rulesText).toContain('version')
    expect(rulesText).toContain('HH:mm')
    expect(rulesText).toContain('dayNumber')

    expect(exported._schema).toBeDefined()
    expect(exported._schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    const rawJson = JSON.stringify(exported)
    expect(rawJson).not.toContain('user-member')
    expect(rawJson).not.toContain('fam-1')
    expect(rawJson).not.toContain('createdBy')
  })

  it('_schema section field sets match Zod row schema keys (no schema drift)', () => {
    const schemaOnly = serializeTripExportSchema()
    expect(schemaOnly.schemaVersion).toBe(SCHEMA_VERSION)
    expect(schemaOnly._schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    const zodSectionSchemas = {
      itinerary: itineraryIoRowSchema,
      bookings: bookingIoRowSchema,
      checklists: checklistIoRowSchema,
      places: placeIoRowSchema,
    } as const

    for (const [section, zodSchema] of Object.entries(zodSectionSchemas)) {
      const jsonSection = schemaOnly._schema.properties?.[section] as
        | { type?: string; items?: { properties?: Record<string, unknown> } }
        | undefined
      expect(jsonSection?.type).toBe('array')
      const schemaFieldKeys = Object.keys(jsonSection?.items?.properties ?? {}).sort()
      const zodFieldKeys = Object.keys(zodSchema.shape).sort()
      expect(schemaFieldKeys).toEqual(zodFieldKeys)
    }

    // Enum values are preserved in generated JSON schema
    const bookingProps = (
      schemaOnly._schema.properties?.bookings as { items: { properties: Record<string, { enum?: string[] }> } }
    ).items.properties
    expect(bookingProps.category?.enum).toEqual(['FLIGHT', 'STAY', 'RENTAL', 'TICKET', 'ETC'])

    const checklistProps = (
      schemaOnly._schema.properties?.checklists as { items: { properties: Record<string, { enum?: string[] }> } }
    ).items.properties
    expect(checklistProps.scope?.enum).toEqual(['SHARED', 'PERSONAL'])

    const placeProps = (
      schemaOnly._schema.properties?.places as { items: { properties: Record<string, { enum?: string[] }> } }
    ).items.properties
    expect(placeProps.status?.enum).toEqual(['CANDIDATE', 'SELECTED', 'REJECTED'])
  })

  it('every section example in _guide.examples omits id and passes import preview as add', () => {
    const emptyState: TripIoDbState = {
      itinerary: [],
      bookings: [],
      checklists: [],
      places: [],
    }
    const exported = serializeTripExport({
      trip: baseTrip,
      ...emptyState,
      currentUserId: 'user-member',
    })

    for (const section of ['itinerary', 'bookings', 'checklists', 'places'] as const) {
      const example = exported._guide.examples[section] as Record<string, unknown>
      expect(example).toBeDefined()
      expect(example.id).toBeUndefined()
      expect(example.version).toBeUndefined()
      expect(example._delete).toBeUndefined()
    }

    const diff = validateAndDiffTripImport(
      {
        schemaVersion: SCHEMA_VERSION,
        trip: exported.trip,
        itinerary: [exported._guide.examples.itinerary],
        bookings: [exported._guide.examples.bookings],
        checklists: [exported._guide.examples.checklists],
        places: [exported._guide.examples.places],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: emptyState,
      },
    )

    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.errors).toEqual([])
    expect(diff.summary).toEqual({
      add: 4,
      update: 0,
      delete: 0,
      unchanged: 0,
      conflict: 0,
    })
  })

  it('import ignores top-level _guide, _schema, and other _-prefixed keys regardless of edits, while still rejecting unknown keys', () => {
    const dbState = makeDbState()
    const exported = serializeTripExport({
      trip: baseTrip,
      ...dbState,
      currentUserId: 'user-member',
    })

    const baseline = validateAndDiffTripImport(exported, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })
    expect(baseline.ok).toBe(true)
    if (!baseline.ok) return
    expect(baseline.items.every((i) => i.status === 'unchanged')).toBe(true)

    const { _guide: _g, _schema: _s, ...withoutGuide } = exported
    const withoutGuideDiff = validateAndDiffTripImport(withoutGuide, {
      tripId: 'trip-1',
      tripStartDate: baseTrip.startDate,
      tripEndDate: baseTrip.endDate,
      currentUserId: 'user-member',
      existing: dbState,
    })
    expect(withoutGuideDiff).toEqual(baseline)

    const tamperedGuideDiff = validateAndDiffTripImport(
      {
        ...withoutGuide,
        _guide: 'tampered',
        _schema: { arbitrary: true },
        _note: 'custom note',
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(tamperedGuideDiff).toEqual(baseline)

    // Row-level _-prefixed unknown key is still rejected
    const rowUnknownUnderscore = validateAndDiffTripImport(
      {
        ...withoutGuide,
        itinerary: [{ title: '새 일정', _unknownRowProp: true }],
      },
      {
        tripId: 'trip-1',
        tripStartDate: baseTrip.startDate,
        tripEndDate: baseTrip.endDate,
        currentUserId: 'user-member',
        existing: dbState,
      },
    )
    expect(rowUnknownUnderscore.ok).toBe(false)
  })
})
