import { and, asc, desc, eq } from 'drizzle-orm'
import { generateKeyBetween, generateNKeysBetween } from '../../../core/lib/fractional-index'
import { planItineraryTimeSort } from '../../../core/lib/itinerary-time-sort'
import { daysBetween } from '../../../core/lib/map-link'
import { db, type Env } from '../../db/client'
import { tripItineraryItems, trips } from '../../db/schema'
import {
  assertPositiveVersion,
  quietTripUpdate,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
} from './shared'

export interface CreateItineraryItemInput {
  dayNumber?: number | null
  startTime?: string | null
  title: string
  placeName?: string | null
  address?: string | null
  lat?: number | null
  lng?: number | null
  mapProvider?: string | null
  mapUrl?: string | null
  memo?: string | null
  placeId?: string | null
}

export interface UpdateItineraryItemInput {
  version: number
  beforeId?: string
  afterId?: string
  title?: string
  dayNumber?: number | null
  startTime?: string | null
  placeName?: string | null
  address?: string | null
  lat?: number | null
  lng?: number | null
  mapProvider?: string | null
  mapUrl?: string | null
  memo?: string | null
  placeId?: string | null
}

export async function listItinerary(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  return db(env)
    .select()
    .from(tripItineraryItems)
    .where(eq(tripItineraryItems.tripId, actor.tripId))
    .orderBy(asc(tripItineraryItems.dayNumber), asc(tripItineraryItems.sortOrder))
}

export async function createItineraryItem(
  env: Env,
  actor: TripActor,
  input: CreateItineraryItemInput,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const database = db(env)
  const [last] = await database
    .select({ key: tripItineraryItems.sortOrder })
    .from(tripItineraryItems)
    .where(eq(tripItineraryItems.tripId, actor.tripId))
    .orderBy(desc(tripItineraryItems.sortOrder))
    .limit(1)

  const item = {
    id: uuid(),
    tripId: actor.tripId,
    dayNumber: input.dayNumber ?? null,
    sortOrder: generateKeyBetween(last?.key ?? null, null),
    startTime: input.startTime ?? null,
    title: input.title,
    placeName: input.placeName ?? null,
    address: input.address ?? null,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    mapProvider: input.mapProvider ?? null,
    mapUrl: input.mapUrl ?? null,
    memo: input.memo ?? null,
    placeId: input.placeId ?? null,
    isArchived: false,
    version: 1,
  }
  await database.insert(tripItineraryItems).values(item)
  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'ITINERARY_UPDATED', item.title)
  return item
}

export async function updateItineraryItem(
  env: Env,
  actor: TripActor,
  itemId: string,
  input: UpdateItineraryItemInput,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  assertPositiveVersion(input.version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripItineraryItems)
    .where(and(eq(tripItineraryItems.id, itemId), eq(tripItineraryItems.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Item not found')
  }
  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Item changed')
  }

  let sortOrder = row.sortOrder
  if (input.beforeId || input.afterId) {
    const rows = await database
      .select({ id: tripItineraryItems.id, key: tripItineraryItems.sortOrder })
      .from(tripItineraryItems)
      .where(eq(tripItineraryItems.tripId, actor.tripId))
      .orderBy(asc(tripItineraryItems.sortOrder))
    const remaining = rows.filter((x) => x.id !== itemId)
    const bi = remaining.findIndex((x) => x.id === input.beforeId)
    const ai = remaining.findIndex((x) => x.id === input.afterId)
    const left = input.afterId ? remaining[ai]?.key ?? null : bi > 0 ? remaining[bi - 1]!.key : null
    const right = input.beforeId ? remaining[bi]?.key ?? null : ai >= 0 ? remaining[ai + 1]?.key ?? null : null
    sortOrder = generateKeyBetween(left, right)
  }

  const [updated] = await database
    .update(tripItineraryItems)
    .set({
      title: input.title ?? row.title,
      dayNumber: input.dayNumber === undefined ? row.dayNumber : input.dayNumber,
      startTime: input.startTime === undefined ? row.startTime : input.startTime,
      placeName: input.placeName === undefined ? row.placeName : input.placeName,
      address: input.address === undefined ? row.address : input.address,
      lat: input.lat === undefined ? row.lat : input.lat,
      lng: input.lng === undefined ? row.lng : input.lng,
      mapProvider: input.mapProvider === undefined ? row.mapProvider : input.mapProvider,
      mapUrl: input.mapUrl === undefined ? row.mapUrl : input.mapUrl,
      memo: input.memo === undefined ? row.memo : input.memo,
      placeId: input.placeId === undefined ? row.placeId : input.placeId,
      archiveDayNumber:
        input.dayNumber !== undefined && input.dayNumber !== null ? null : row.archiveDayNumber,
      isArchived:
        input.dayNumber !== undefined && input.dayNumber !== null ? false : row.isArchived,
      sortOrder,
      version: row.version + 1,
    })
    .where(and(eq(tripItineraryItems.id, itemId), eq(tripItineraryItems.version, input.version)))
    .returning()

  if (!updated) {
    throw new TripServiceError('VERSION_CONFLICT', 'Item changed')
  }
  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'ITINERARY_UPDATED', updated.title)
  return updated
}

export async function deleteItineraryItem(
  env: Env,
  actor: TripActor,
  itemId: string,
  options?: { version?: number },
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const database = db(env)

  if (options?.version !== undefined) {
    assertPositiveVersion(options.version)
    const [row] = await database
      .select({ id: tripItineraryItems.id, version: tripItineraryItems.version })
      .from(tripItineraryItems)
      .where(and(eq(tripItineraryItems.id, itemId), eq(tripItineraryItems.tripId, actor.tripId)))
      .limit(1)
    if (!row) {
      throw new TripServiceError('NOT_FOUND', 'Item not found')
    }
    if (row.version !== options.version) {
      throw new TripServiceError('VERSION_CONFLICT', 'Item changed')
    }
    const deleted = await database
      .delete(tripItineraryItems)
      .where(
        and(
          eq(tripItineraryItems.id, itemId),
          eq(tripItineraryItems.tripId, actor.tripId),
          eq(tripItineraryItems.version, options.version),
        ),
      )
      .returning()
    if (!deleted.length) {
      throw new TripServiceError('VERSION_CONFLICT', 'Item changed')
    }
  } else {
    await database
      .delete(tripItineraryItems)
      .where(and(eq(tripItineraryItems.id, itemId), eq(tripItineraryItems.tripId, actor.tripId)))
  }

  await quietTripUpdate(
    env,
    actor.tripId,
    actor.actorUserId,
    'ITINERARY_UPDATED',
    '일정이 삭제되었습니다',
  )
  return { ok: true as const }
}

export interface SortItineraryByTimeOptions {
  /** Test seam invoked after the day snapshot is taken and planned, right before the batch runs. */
  beforeBatch?: () => void | Promise<void>
}

/**
 * Stable-sorts one day's timed itinerary items by startTime into the slots
 * timed items already occupy (untimed items keep their positions) and
 * reissues short fractional keys for the whole day.
 *
 * Constant-binding snapshot guard (same pattern as updateTrip, D1 allows
 * 100 bindings per query): the day snapshot travels as one JSON string and
 * the day item count must still match, so concurrent adds/deletes/
 * modifications fail the anchor trips UPDATE and the chained item UPDATE
 * (gated on changes()=1) skips every row — the batch then reports 0
 * changes and the caller gets a 409 with stored data untouched.
 */
export async function sortItineraryByTime(
  env: Env,
  actor: TripActor,
  dayNumber: number,
  options?: SortItineraryByTimeOptions,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })

  const database = db(env)
  const [trip] = await database
    .select({ startDate: trips.startDate, endDate: trips.endDate })
    .from(trips)
    .where(eq(trips.id, actor.tripId))
    .limit(1)
  if (!trip) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  const duration = daysBetween(trip.startDate, trip.endDate) + 1
  if (!Number.isInteger(dayNumber) || dayNumber < 1 || !Number.isFinite(duration) || dayNumber > duration) {
    throw new TripServiceError('VALIDATION', 'Invalid dayNumber', {
      responseCode: 'INVALID_DAY',
      status: 400,
    })
  }

  const rows = await database
    .select({
      id: tripItineraryItems.id,
      startTime: tripItineraryItems.startTime,
      sortOrder: tripItineraryItems.sortOrder,
      version: tripItineraryItems.version,
    })
    .from(tripItineraryItems)
    .where(
      and(
        eq(tripItineraryItems.tripId, actor.tripId),
        eq(tripItineraryItems.dayNumber, dayNumber),
        eq(tripItineraryItems.isArchived, false),
      ),
    )
    .orderBy(asc(tripItineraryItems.sortOrder))

  if (rows.length === 0) {
    return { ok: true as const, dayNumber, count: 0 }
  }

  const planned = planItineraryTimeSort(rows)
  const keys = generateNKeysBetween(null, null, planned.length)
  const payloadJson = JSON.stringify(planned.map((item, i) => ({ id: item.id, k: keys[i] })))
  const snapshotJson = JSON.stringify(
    rows.map((row) => ({ id: row.id, v: row.version, s: row.sortOrder, t: row.startTime })),
  )

  const anchor = env.DB.prepare(
    `UPDATE trips SET updated_at=updated_at WHERE id=? AND NOT EXISTS (SELECT 1 FROM trip_itinerary_items i WHERE i.trip_id=? AND i.day_number=? AND i.is_archived=0 AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=i.id AND json_extract(j.value,'$.v')=i.version AND json_extract(j.value,'$.s')=i.sort_order AND json_extract(j.value,'$.t') IS i.start_time)) AND (SELECT COUNT(*) FROM trip_itinerary_items WHERE trip_id=? AND day_number=? AND is_archived=0)=?`,
  ).bind(actor.tripId, actor.tripId, dayNumber, snapshotJson, actor.tripId, dayNumber, rows.length)

  // One statement for the whole day (constant bindings regardless of item
  // count) driven by a json_each payload; changes()=1 chains it to the
  // anchor so a failed snapshot guard skips every row.
  const apply = env.DB.prepare(
    `UPDATE trip_itinerary_items SET sort_order=json_extract(j.value,'$.k'), version=version+1 FROM json_each(?) j WHERE trip_itinerary_items.trip_id=? AND trip_itinerary_items.day_number=? AND trip_itinerary_items.is_archived=0 AND changes()=1 AND json_extract(j.value,'$.id')=trip_itinerary_items.id`,
  ).bind(payloadJson, actor.tripId, dayNumber)

  await options?.beforeBatch?.()
  const results = await env.DB.batch([anchor, apply] as D1PreparedStatement[])
  if (!Number((results[0] as D1Result).meta?.changes ?? 0)) {
    throw new TripServiceError('VERSION_CONFLICT', 'Itinerary changed')
  }
  if (Number((results[1] as D1Result).meta?.changes ?? 0) !== rows.length) {
    throw new TripServiceError('VERSION_CONFLICT', 'Itinerary changed')
  }

  await quietTripUpdate(
    env,
    actor.tripId,
    actor.actorUserId,
    'ITINERARY_UPDATED',
    '일정이 시간순으로 정렬되었습니다',
  )
  return { ok: true as const, dayNumber, count: rows.length }
}
