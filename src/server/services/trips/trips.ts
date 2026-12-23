import { and, eq, inArray } from 'drizzle-orm'
import { TRIP_TOOL_KEYS, type TripKind, type TripToolKey } from '../../../core/constants/domain'
import { generateKeyBetween } from '../../../core/lib/fractional-index'
import { addDaysToDate, daysBetween, planDateShift } from '../../../core/lib/map-link'
import { db, type Database, type Env } from '../../db/client'
import {
  families,
  familyMembers,
  tripBookings,
  tripChecklistItems,
  tripExpenses,
  tripItineraryItems,
  tripParticipants,
  tripPlaces,
  tripPoolContributions,
  trips,
  users,
} from '../../db/schema'
import { notifyUsers } from '../push'
import {
  assertPositiveVersion,
  now,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
  type TripUserActor,
} from './shared'

export type TripStatus = 'PLANNING' | 'UPCOMING' | 'ONGOING' | 'COMPLETED' | 'CANCELLED'
export type TripParticipantRole = 'ORGANIZER' | 'MEMBER' | 'GUEST'
export const MAX_TRIP_PARTICIPANTS = 50
const IN_CHUNK_SIZE = 90

function chunkValues<T>(values: readonly T[], size: number = IN_CHUNK_SIZE): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < values.length; i += size) chunks.push([...values.slice(i, i + size)])
  return chunks
}

/** Family memberships for the given users, chunked so no query exceeds the D1 binding limit. */
async function fetchFamilyMemberships(database: Database, familyId: string, userIds: readonly string[]) {
  const rows: Array<{ userId: string; role: string }> = []
  for (const chunk of chunkValues(userIds)) {
    rows.push(
      ...(await database
        .select({ userId: familyMembers.userId, role: familyMembers.role })
        .from(familyMembers)
        .where(and(eq(familyMembers.familyId, familyId), inArray(familyMembers.userId, chunk)))),
    )
  }
  return rows
}
export type { TripKind, TripToolKey }

export function normalizeTripKind(value: unknown): TripKind {
  return value === 'GATHERING' ? 'GATHERING' : 'TRIP'
}

function assertTripKind(value: unknown): TripKind {
  if (value === 'TRIP' || value === 'GATHERING') return value
  throw new TripServiceError('VALIDATION', `Unknown trip kind: ${String(value)}`, {
    responseCode: 'INVALID_KIND',
    status: 400,
  })
}

/** Validates a caller-supplied tool list; unknown tools are a 400. Returns canonical order without duplicates. */
export function normalizeEnabledTools(value: unknown): TripToolKey[] {
  if (!Array.isArray(value)) {
    throw new TripServiceError('VALIDATION', 'enabledTools must be an array', {
      responseCode: 'INVALID_TOOL',
      status: 400,
    })
  }
  for (const tool of value) {
    if (!(TRIP_TOOL_KEYS as readonly string[]).includes(String(tool))) {
      throw new TripServiceError('VALIDATION', `Unknown trip tool: ${String(tool)}`, {
        responseCode: 'INVALID_TOOL',
        status: 400,
      })
    }
  }
  return TRIP_TOOL_KEYS.filter((tool) => value.includes(tool))
}

/** Stored values degrade to "all tools" when missing/corrupt (pre-migration rows, old caches). */
export function parseStoredEnabledTools(value: unknown): TripToolKey[] {
  if (!Array.isArray(value)) return [...TRIP_TOOL_KEYS]
  return TRIP_TOOL_KEYS.filter((tool) => value.includes(tool))
}

export function computeVisibleTools(
  enabledTools: readonly TripToolKey[],
  hasData: Partial<Record<TripToolKey, boolean>>,
): TripToolKey[] {
  return TRIP_TOOL_KEYS.filter((tool) => enabledTools.includes(tool) || hasData[tool] === true)
}

type TripRow = typeof trips.$inferSelect

async function withVisibleTools<T extends TripRow>(env: Env, rows: T[]) {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const database = db(env)
  // Chunked DISTINCT trip_id lookups: keeps every query under the D1 binding
  // limit regardless of how many trips the actor participates in.
  const collectTripIds = async (
    query: (chunk: string[]) => Promise<Array<{ tripId: string }>>,
  ): Promise<Set<string>> => {
    const found = new Set<string>()
    for (const chunk of chunkValues(ids)) {
      for (const row of await query(chunk)) found.add(row.tripId)
    }
    return found
  }
  const [places, bookings, checklists, expenseRows, poolRows] = await Promise.all([
    collectTripIds((chunk) =>
      database.selectDistinct({ tripId: tripPlaces.tripId }).from(tripPlaces).where(inArray(tripPlaces.tripId, chunk)),
    ),
    collectTripIds((chunk) =>
      database
        .selectDistinct({ tripId: tripBookings.tripId })
        .from(tripBookings)
        .where(inArray(tripBookings.tripId, chunk)),
    ),
    collectTripIds((chunk) =>
      database
        .selectDistinct({ tripId: tripChecklistItems.tripId })
        .from(tripChecklistItems)
        .where(inArray(tripChecklistItems.tripId, chunk)),
    ),
    collectTripIds((chunk) =>
      database
        .selectDistinct({ tripId: tripExpenses.tripId })
        .from(tripExpenses)
        .where(inArray(tripExpenses.tripId, chunk)),
    ),
    collectTripIds((chunk) =>
      database
        .selectDistinct({ tripId: tripPoolContributions.tripId })
        .from(tripPoolContributions)
        .where(inArray(tripPoolContributions.tripId, chunk)),
    ),
  ])
  const expenses = new Set([...expenseRows, ...poolRows])
  return rows.map((row) => {
    const enabledTools = parseStoredEnabledTools(row.enabledTools)
    return {
      ...row,
      kind: normalizeTripKind(row.kind),
      enabledTools,
      visibleTools: computeVisibleTools(enabledTools, {
        places: places.has(row.id),
        bookings: bookings.has(row.id),
        checklists: checklists.has(row.id),
        expenses: expenses.has(row.id),
      }),
    }
  })
}

export interface CreateTripInput {
  hostFamilyId: string
  title: string
  destination?: string | null
  startDate: string
  endDate: string
  budgetAmount?: number | null
  baseCurrency?: string
  defaultExchangeRates?: Record<string, number>
  kind?: TripKind
  enabledTools?: TripToolKey[]
  firstPlaceName?: string | null
  participantUserIds?: string[]
}

export interface UpdateTripInput {
  version: number
  title?: string
  destination?: string | null
  startDate?: string
  endDate?: string
  budgetAmount?: number | null
  status?: TripStatus
  kind?: TripKind
  enabledTools?: TripToolKey[]
  /** Fingerprint from date-change-preview: ids the caller confirmed will be archived. */
  expectedUnassignedItemIds?: string[]
}

export interface UpdateTripOptions {
  /** Test seam invoked after the itinerary snapshot is taken and planned, right before the batch runs. */
  beforeBatch?: () => void | Promise<void>
}

export interface AddTripParticipantInput {
  userId: string
  sourceFamilyId?: string | null
  role: TripParticipantRole
}

export interface UpdateTripParticipantRoleInput {
  role: TripParticipantRole
  version: number
}

export async function listTrips(env: Env, actor: TripUserActor) {
  const rows = await db(env)
    .select({ trip: trips })
    .from(trips)
    .innerJoin(tripParticipants, eq(trips.id, tripParticipants.tripId))
    .where(eq(tripParticipants.userId, actor.actorUserId))
  return withVisibleTools(env, rows.map((x) => x.trip))
}

export async function createTrip(env: Env, actor: TripUserActor, input: CreateTripInput) {
  if (input.startDate > input.endDate) {
    throw new TripServiceError('VALIDATION', 'End date must be on or after start date', {
      responseCode: 'INVALID_DATES',
      status: 400,
    })
  }
  const database = db(env)
  const [membership] = await database
    .select()
    .from(familyMembers)
    .innerJoin(families, eq(familyMembers.familyId, families.id))
    .where(and(eq(familyMembers.familyId, input.hostFamilyId), eq(familyMembers.userId, actor.actorUserId)))
    .limit(1)
  if (!membership) {
    throw new TripServiceError('NOT_FOUND', 'Family not found')
  }
  if (!membership.families.enabledFeatures.includes('trips')) {
    throw new TripServiceError('FORBIDDEN', 'Trips are not enabled for this family', {
      responseCode: 'FEATURE_DISABLED',
      status: 403,
    })
  }

  const kind = input.kind === undefined ? 'TRIP' : assertTripKind(input.kind)
  const enabledTools =
    input.enabledTools === undefined ? [...TRIP_TOOL_KEYS] : normalizeEnabledTools(input.enabledTools)

  // Extra participants must all belong to the host family; validate before any
  // insert so a bad id creates nothing. Duplicates and the creator are ignored.
  const participantUserIds = [
    ...new Set((input.participantUserIds ?? []).map((userId) => userId.trim()).filter(Boolean)),
  ].filter((userId) => userId !== actor.actorUserId)
  if (participantUserIds.length > MAX_TRIP_PARTICIPANTS) {
    throw new TripServiceError('VALIDATION', `Too many participants (max ${MAX_TRIP_PARTICIPANTS})`, {
      responseCode: 'TOO_MANY_PARTICIPANTS',
      status: 400,
    })
  }
  const extraParticipantRoles: TripParticipantRole[] = []
  if (participantUserIds.length > 0) {
    const memberRows = await fetchFamilyMemberships(database, input.hostFamilyId, participantUserIds)
    const roleByUserId = new Map(memberRows.map((row) => [row.userId, row.role]))
    if (participantUserIds.some((userId) => !roleByUserId.has(userId))) {
      throw new TripServiceError('VALIDATION', 'Participant must belong to the host family', {
        responseCode: 'INVALID_PARTICIPANT',
        status: 400,
      })
    }
    // Family VIEWERs join read-only (GUEST); everyone else joins as MEMBER.
    for (const userId of participantUserIds) {
      extraParticipantRoles.push(roleByUserId.get(userId) === 'VIEWER' ? 'GUEST' : 'MEMBER')
    }
  }

  const firstPlaceName = input.firstPlaceName?.trim() ? input.firstPlaceName.trim() : null

  const timestamp = now()
  const id = uuid()
  const trip = {
    id,
    hostFamilyId: input.hostFamilyId,
    title: input.title,
    destination: input.destination ?? null,
    startDate: input.startDate,
    endDate: input.endDate,
    budgetAmount: input.budgetAmount ?? null,
    baseCurrency: input.baseCurrency ?? 'KRW',
    defaultExchangeRates: input.defaultExchangeRates ?? {},
    status: 'PLANNING' as const,
    kind,
    enabledTools,
    visibleTools: [...enabledTools],
    createdBy: actor.actorUserId,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      'INSERT INTO trips(id,host_family_id,title,destination,start_date,end_date,budget_amount,base_currency,default_exchange_rates,status,kind,enabled_tools,created_by,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)',
    ).bind(
      id,
      trip.hostFamilyId,
      trip.title,
      trip.destination,
      trip.startDate,
      trip.endDate,
      trip.budgetAmount,
      trip.baseCurrency,
      JSON.stringify(trip.defaultExchangeRates),
      trip.status,
      trip.kind,
      JSON.stringify(trip.enabledTools),
      actor.actorUserId,
      timestamp,
      timestamp,
    ),
    env.DB.prepare(
      'INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)',
    ).bind(uuid(), id, actor.actorUserId, input.hostFamilyId, 'ORGANIZER', timestamp),
  ]
  participantUserIds.forEach((userId, index) => {
    statements.push(
      env.DB.prepare(
        'INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)',
      ).bind(uuid(), id, userId, input.hostFamilyId, extraParticipantRoles[index]!, timestamp),
    )
  })
  if (firstPlaceName) {
    statements.push(
      env.DB.prepare(
        'INSERT INTO trip_itinerary_items(id,trip_id,day_number,archive_day_number,sort_order,start_time,title,place_name,address,lat,lng,map_provider,map_url,memo,place_id,is_archived,version) VALUES(?,?,1,NULL,?,NULL,?,?,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,1)',
      ).bind(uuid(), id, generateKeyBetween(null, null), firstPlaceName, firstPlaceName),
    )
  }

  await env.DB.batch(statements)

  if (participantUserIds.length > 0) {
    await notifyUsers(env, participantUserIds, {
      type: 'INVITE_JOIN',
      title: '일정에 초대되었습니다',
      body: `"${trip.title}" 일정에 초대되었습니다.`,
      linkUrl: `/trips/${encodeURIComponent(id)}`,
    }).catch((error) => console.error('Participant notification failed', error))
  }

  return trip
}

export async function getTrip(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  const [trip] = await db(env).select().from(trips).where(eq(trips.id, actor.tripId)).limit(1)
  if (!trip) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  const [withTools] = await withVisibleTools(env, [trip])
  return withTools!
}

export async function updateTrip(env: Env, actor: TripActor, input: UpdateTripInput, options?: UpdateTripOptions) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  assertPositiveVersion(input.version)

  const database = db(env)
  const [old] = await database.select().from(trips).where(eq(trips.id, actor.tripId)).limit(1)
  if (!old) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  const nextKind = input.kind === undefined ? normalizeTripKind(old.kind) : assertTripKind(input.kind)
  const nextEnabledTools =
    input.enabledTools === undefined
      ? parseStoredEnabledTools(old.enabledTools)
      : normalizeEnabledTools(input.enabledTools)
  if (old.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Trip changed')
  }

  const startDate = input.startDate ?? old.startDate
  const endDate = input.endDate ?? old.endDate
  if (startDate > endDate) {
    throw new TripServiceError('VALIDATION', 'End date must be on or after start date', {
      responseCode: 'INVALID_DATES',
      status: 400,
    })
  }

  // Itinerary items stay on their calendar date: when the start moves by
  // `shift` days every day number moves by -shift, items landing outside the
  // new range are archived, and archived items shift/restore the same way.
  const shift = daysBetween(old.startDate, startDate)
  if (!Number.isFinite(shift)) {
    throw new TripServiceError('VALIDATION', 'Invalid trip dates', {
      responseCode: 'INVALID_DATES',
      status: 400,
    })
  }
  const duration = daysBetween(startDate, endDate) + 1
  const items = await database
    .select({
      id: tripItineraryItems.id,
      dayNumber: tripItineraryItems.dayNumber,
      archiveDayNumber: tripItineraryItems.archiveDayNumber,
      version: tripItineraryItems.version,
    })
    .from(tripItineraryItems)
    .where(eq(tripItineraryItems.tripId, actor.tripId))

  const plan = planDateShift(items, shift, duration)
  const changed = plan

  // Preview fingerprint: when the caller confirms the set of items that will
  // be archived, refuse to save if the itinerary changed since the preview.
  const unassignedItemIds = changed.filter((x) => x.kind === 'archived').map((x) => x.id)
  if (input.expectedUnassignedItemIds !== undefined) {
    const expected = [...input.expectedUnassignedItemIds].sort()
    const actual = [...unassignedItemIds].sort()
    if (expected.length !== actual.length || expected.some((id, i) => id !== actual[i])) {
      throw new TripServiceError('VERSION_CONFLICT', '그 사이 일정이 변경되었어요. 다시 확인해 주세요', {
        responseCode: 'ITINERARY_CHANGED',
        status: 409,
      })
    }
  }

  // Constant-binding snapshot guard (D1 allows 100 bindings per query): the
  // whole itinerary snapshot travels as one JSON string, and the item count
  // must still match, so concurrent adds/deletes/modifications abort the
  // trips UPDATE and the chained item UPDATE below skips every row.
  const snapshotJson = JSON.stringify(items.map((item) => ({ id: item.id, v: item.version })))
  const guard =
    ` AND NOT EXISTS (SELECT 1 FROM trip_itinerary_items i WHERE i.trip_id=? AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=i.id AND json_extract(j.value,'$.v')=i.version))` +
    ` AND (SELECT COUNT(*) FROM trip_itinerary_items WHERE trip_id=?)=?`

  const timestamp = now()
  const nextDestination = input.destination === undefined ? old.destination : input.destination
  const nextBudgetAmount = input.budgetAmount === undefined ? old.budgetAmount : input.budgetAmount
  const nextTitle = input.title ?? old.title
  const nextStatus = input.status ?? old.status

  const updateTripStmt = env.DB.prepare(
    `UPDATE trips SET title=?,destination=?,start_date=?,end_date=?,budget_amount=?,status=?,kind=?,enabled_tools=?,updated_at=?,version=version+1 WHERE id=? AND version=?${guard}`,
  )
  const updateTripParams: unknown[] = [
    nextTitle,
    nextDestination,
    startDate,
    endDate,
    nextBudgetAmount,
    nextStatus,
    nextKind,
    JSON.stringify(nextEnabledTools),
    timestamp,
    actor.tripId,
    input.version,
  ]
  updateTripParams.push(actor.tripId, snapshotJson, actor.tripId, items.length)

  const statements = [updateTripStmt.bind(...updateTripParams)]
  if (changed.length) {
    // One statement for every changed item (constant bindings and statement
    // count regardless of itinerary size) driven by a json_each payload.
    const payloadJson = JSON.stringify(
      changed.map((item) => ({
        id: item.id,
        d: item.dayNumber,
        a: item.archiveDayNumber,
        arch: item.dayNumber !== null ? 0 : 1,
      })),
    )
    statements.push(
      env.DB.prepare(
        `UPDATE trip_itinerary_items SET
           day_number=json_extract(j.value,'$.d'),
           archive_day_number=json_extract(j.value,'$.a'),
           is_archived=json_extract(j.value,'$.arch'),
           version=version+1
         FROM json_each(?) j
         WHERE trip_itinerary_items.trip_id=? AND changes()=1
           AND EXISTS (SELECT 1 FROM trips WHERE id=? AND version=?)
           AND json_extract(j.value,'$.id')=trip_itinerary_items.id`,
      ).bind(payloadJson, actor.tripId, actor.tripId, input.version + 1),
    )
  }

  await options?.beforeBatch?.()
  const results = await env.DB.batch(statements as D1PreparedStatement[])
  if (!(results[0] as D1Result).meta?.changes) {
    throw new TripServiceError('VERSION_CONFLICT', 'Trip or itinerary changed')
  }
  if (changed.length && Number((results[1] as D1Result).meta?.changes ?? 0) !== changed.length) {
    throw new TripServiceError('VERSION_CONFLICT', 'Trip or itinerary changed')
  }

  const updatedTrip = {
    ...old,
    title: nextTitle,
    destination: nextDestination,
    startDate,
    endDate,
    budgetAmount: nextBudgetAmount,
    status: nextStatus,
    kind: nextKind,
    enabledTools: nextEnabledTools,
    updatedAt: timestamp,
    version: input.version + 1,
  }
  const [trip] = await withVisibleTools(env, [updatedTrip])

  return {
    trip: trip!,
    unassignedItemIds: changed.filter((x) => x.kind === 'archived').map((x) => x.id),
    restoredItemIds: changed.filter((x) => x.kind === 'restored').map((x) => x.id),
    shiftedCount: changed.filter((x) => x.kind === 'shifted').length,
  }
}

export interface TripDateChangePreviewInput {
  startDate: string
  endDate: string
}

/**
 * Read-only preview of a date change: which assigned items would be archived
 * (with the calendar date they keep in the archive), which archived items
 * would be restored, and how many assigned items would move to another day
 * number. Mirrors the planning half of updateTrip; writes nothing.
 */
export async function previewTripDateChange(env: Env, actor: TripActor, input: TripDateChangePreviewInput) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })

  const database = db(env)
  const [old] = await database.select().from(trips).where(eq(trips.id, actor.tripId)).limit(1)
  if (!old) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  if (input.startDate > input.endDate) {
    throw new TripServiceError('VALIDATION', 'End date must be on or after start date', {
      responseCode: 'INVALID_DATES',
      status: 400,
    })
  }
  const shift = daysBetween(old.startDate, input.startDate)
  if (!Number.isFinite(shift) || !Number.isFinite(daysBetween(input.startDate, input.endDate))) {
    throw new TripServiceError('VALIDATION', 'Invalid trip dates', {
      responseCode: 'INVALID_DATES',
      status: 400,
    })
  }
  const duration = daysBetween(input.startDate, input.endDate) + 1
  const items = await database
    .select({
      id: tripItineraryItems.id,
      title: tripItineraryItems.title,
      dayNumber: tripItineraryItems.dayNumber,
      archiveDayNumber: tripItineraryItems.archiveDayNumber,
    })
    .from(tripItineraryItems)
    .where(eq(tripItineraryItems.tripId, actor.tripId))

  const byId = new Map(items.map((item) => [item.id, item]))
  const plan = planDateShift(items, shift, duration)
  return {
    shiftedCount: plan.filter((x) => x.kind === 'shifted').length,
    willUnassign: plan
      .filter((x) => x.kind === 'archived')
      .map((x) => {
        const source = byId.get(x.id)!
        return {
          id: x.id,
          title: source.title,
          date: addDaysToDate(old.startDate, source.dayNumber! - 1),
        }
      }),
    willRestore: plan
      .filter((x) => x.kind === 'restored')
      .map((x) => ({ id: x.id, title: byId.get(x.id)!.title })),
  }
}

export async function deleteTrip(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'manage_participants')
  await db(env).delete(trips).where(eq(trips.id, actor.tripId))
  return { ok: true as const }
}

export async function listTripParticipants(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  return db(env)
    .select({
      id: tripParticipants.id,
      tripId: tripParticipants.tripId,
      userId: tripParticipants.userId,
      sourceFamilyId: tripParticipants.sourceFamilyId,
      role: tripParticipants.role,
      joinedAt: tripParticipants.joinedAt,
      version: tripParticipants.version,
      name: users.name,
    })
    .from(tripParticipants)
    .leftJoin(users, eq(users.id, tripParticipants.userId))
    .where(eq(tripParticipants.tripId, actor.tripId))
}

export async function addTripParticipant(env: Env, actor: TripActor, input: AddTripParticipantInput) {
  requireTripPermission(actor, 'manage_participants')
  const database = db(env)
  const [trip] = await database.select().from(trips).where(eq(trips.id, actor.tripId)).limit(1)
  if (!trip) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }

  // Same policy as creation: the source family defaults to the host family and
  // membership is always required. Outsiders can only join via an invite link.
  const sourceFamilyId = input.sourceFamilyId ?? trip.hostFamilyId
  if (sourceFamilyId !== trip.hostFamilyId) {
    throw new TripServiceError('VALIDATION', 'Participant source family must match the trip family', {
      responseCode: 'INVALID_SOURCE_FAMILY',
      status: 400,
    })
  }
  const [membership] = await database
    .select()
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, sourceFamilyId), eq(familyMembers.userId, input.userId)))
    .limit(1)
  if (!membership) {
    throw new TripServiceError('VALIDATION', 'Participant must belong to the host family', {
      responseCode: 'INVALID_PARTICIPANT',
      status: 400,
    })
  }
  const existingParticipants = await database
    .select({ id: tripParticipants.id })
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, actor.tripId))
  if (existingParticipants.length >= MAX_TRIP_PARTICIPANTS) {
    throw new TripServiceError('VALIDATION', `Too many participants (max ${MAX_TRIP_PARTICIPANTS})`, {
      responseCode: 'TOO_MANY_PARTICIPANTS',
      status: 400,
    })
  }

  const row = {
    id: uuid(),
    tripId: actor.tripId,
    userId: input.userId,
    sourceFamilyId,
    // Family VIEWERs join read-only (GUEST) regardless of the requested role.
    role: membership.role === 'VIEWER' ? ('GUEST' as const) : input.role,
    joinedAt: now(),
    version: 1,
  }
  try {
    await database.insert(tripParticipants).values(row)
  } catch {
    throw new TripServiceError('VALIDATION', 'Participant already exists', {
      responseCode: 'CONFLICT',
      status: 409,
    })
  }

  const recipients = (
    await database
      .select({ userId: tripParticipants.userId })
      .from(tripParticipants)
      .where(eq(tripParticipants.tripId, actor.tripId))
  )
    .map((p) => p.userId)
    .filter((id) => id !== input.userId)

  await notifyUsers(env, recipients, {
    type: 'INVITE_JOIN',
    title: '참가자가 합류했습니다',
    body: '새 참가자가 합류했습니다',
    linkUrl: `/trips/${encodeURIComponent(actor.tripId)}`,
  }).catch((error) => console.error('Participant notification failed', error))

  return row
}

export async function updateTripParticipantRole(
  env: Env,
  actor: TripActor,
  targetUserId: string,
  input: UpdateTripParticipantRoleInput,
) {
  requireTripPermission(actor, 'manage_participants')
  assertPositiveVersion(input.version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripParticipants)
    .where(and(eq(tripParticipants.tripId, actor.tripId), eq(tripParticipants.userId, targetUserId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Participant not found')
  }

  // A family VIEWER stays read-only: never promote them to an editing role.
  if (input.role === 'MEMBER' || input.role === 'ORGANIZER') {
    const [trip] = await database.select({ hostFamilyId: trips.hostFamilyId }).from(trips).where(eq(trips.id, actor.tripId)).limit(1)
    if (trip) {
      const [membership] = await database
        .select({ role: familyMembers.role })
        .from(familyMembers)
        .where(and(eq(familyMembers.familyId, trip.hostFamilyId), eq(familyMembers.userId, targetUserId)))
        .limit(1)
      if (membership?.role === 'VIEWER') {
        throw new TripServiceError('VALIDATION', 'View-only family members cannot become editors', {
          responseCode: 'VIEWER_READ_ONLY',
          status: 400,
        })
      }
    }
  }

  if (row.role === 'ORGANIZER' && input.role !== 'ORGANIZER') {
    const others = await database
      .select()
      .from(tripParticipants)
      .where(and(eq(tripParticipants.tripId, actor.tripId), eq(tripParticipants.role, 'ORGANIZER')))
    if (others.length < 2) {
      throw new TripServiceError('VALIDATION', 'A trip must retain an organizer', {
        responseCode: 'LAST_ORGANIZER',
        status: 409,
      })
    }
  }

  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Participant changed')
  }

  const [updated] = await database
    .update(tripParticipants)
    .set({ role: input.role, version: input.version + 1 })
    .where(and(eq(tripParticipants.id, row.id), eq(tripParticipants.version, input.version)))
    .returning()

  if (!updated) {
    throw new TripServiceError('VERSION_CONFLICT', 'Participant changed')
  }
  return updated
}

export async function removeTripParticipant(env: Env, actor: TripActor, targetUserId: string) {
  requireTripPermission(actor, 'manage_participants')
  const database = db(env)
  const [person] = await database
    .select()
    .from(tripParticipants)
    .where(and(eq(tripParticipants.tripId, actor.tripId), eq(tripParticipants.userId, targetUserId)))
    .limit(1)
  if (!person) {
    throw new TripServiceError('NOT_FOUND', 'Participant not found')
  }

  if (person.role === 'ORGANIZER') {
    const organizers = await database
      .select()
      .from(tripParticipants)
      .where(and(eq(tripParticipants.tripId, actor.tripId), eq(tripParticipants.role, 'ORGANIZER')))
    if (organizers.length < 2) {
      throw new TripServiceError('VALIDATION', 'A trip must retain an organizer', {
        responseCode: 'LAST_ORGANIZER',
        status: 409,
      })
    }
  }

  await database.delete(tripParticipants).where(eq(tripParticipants.id, person.id))
  return { ok: true as const }
}
