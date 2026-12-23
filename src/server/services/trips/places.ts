import { and, eq } from 'drizzle-orm'
import { parseGoogleMapsCoordinates } from '../../../core/lib/map-link'
import { db, type Env } from '../../db/client'
import { tripPlaces, tripPlaceVotes } from '../../db/schema'
import { createPlaceSearch } from '../place-search'
import {
  assertPositiveVersion,
  itineraryInsertionKey,
  quietTripUpdate,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
} from './shared'

export type PlaceStatus = 'CANDIDATE' | 'SELECTED' | 'REJECTED'

export interface CreatePlaceInput {
  category: string
  name: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  mapProvider?: string | null
  linkUrl?: string | null
  memo?: string | null
}

export interface UpdatePlaceInput {
  version: number
  category?: string
  name?: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  mapProvider?: string | null
  linkUrl?: string | null
  memo?: string | null
  status?: PlaceStatus
}

export interface PromotePlaceInput {
  dayNumber?: number | null
  beforeId?: string
  afterId?: string
}

export async function searchPlaces(env: Env, actor: TripActor, query: string) {
  requireTripPermission(actor, 'view')
  const trimmed = query.trim()
  if (!trimmed) {
    throw new TripServiceError('VALIDATION', 'Search query is required', {
      responseCode: 'QUERY_REQUIRED',
      status: 400,
    })
  }
  try {
    return await createPlaceSearch(env).search(trimmed)
  } catch {
    throw new TripServiceError('VALIDATION', 'Place search is unavailable', {
      responseCode: 'PLACE_SEARCH_FAILED',
      status: 409,
    })
  }
}

export async function listPlaces(env: Env, actor: TripActor, category?: string) {
  requireTripPermission(actor, 'view')
  const rows = await db(env)
    .select()
    .from(tripPlaces)
    .where(eq(tripPlaces.tripId, actor.tripId))
  const tally = await env.DB.prepare(
    'SELECT place_id, SUM(vote) AS score FROM trip_place_votes WHERE trip_id = ? GROUP BY place_id',
  )
    .bind(actor.tripId)
    .all<{ place_id: string; score: number }>()
  const scores = new Map(tally.results.map((x) => [x.place_id, x.score]))
  return rows
    .filter((x) => !category || x.category === category)
    .sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))
    .map((x) => ({ ...x, score: scores.get(x.id) ?? 0 }))
}

export async function createPlace(env: Env, actor: TripActor, input: CreatePlaceInput) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const place = {
    id: uuid(),
    tripId: actor.tripId,
    category: input.category,
    name: input.name,
    address: input.address ?? null,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    mapProvider: input.mapProvider ?? null,
    linkUrl: input.linkUrl ?? null,
    memo: input.memo ?? null,
    status: 'CANDIDATE',
    version: 1,
  }
  await db(env).insert(tripPlaces).values(place)
  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'PLACE_ADDED', place.name)
  return place
}

export async function updatePlace(
  env: Env,
  actor: TripActor,
  placeId: string,
  input: UpdatePlaceInput,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  assertPositiveVersion(input.version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripPlaces)
    .where(and(eq(tripPlaces.id, placeId), eq(tripPlaces.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Place not found')
  }
  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Place changed')
  }

  const [updated] = await database
    .update(tripPlaces)
    .set({
      category: input.category ?? row.category,
      name: input.name ?? row.name,
      address: input.address === undefined ? row.address : input.address,
      lat: input.lat === undefined ? row.lat : input.lat,
      lng: input.lng === undefined ? row.lng : input.lng,
      mapProvider: input.mapProvider === undefined ? row.mapProvider : input.mapProvider,
      linkUrl: input.linkUrl === undefined ? row.linkUrl : input.linkUrl,
      memo: input.memo === undefined ? row.memo : input.memo,
      status: input.status ?? row.status,
      version: row.version + 1,
    })
    .where(
      and(
        eq(tripPlaces.id, placeId),
        eq(tripPlaces.tripId, actor.tripId),
        eq(tripPlaces.version, input.version),
      ),
    )
    .returning()

  if (!updated) {
    throw new TripServiceError('VERSION_CONFLICT', 'Place changed')
  }

  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'PLACE_UPDATED', updated.name)
  return updated
}

export async function deletePlace(
  env: Env,
  actor: TripActor,
  placeId: string,
  version: number,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  assertPositiveVersion(version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripPlaces)
    .where(and(eq(tripPlaces.id, placeId), eq(tripPlaces.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Place not found')
  }
  if (row.version !== version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Place changed')
  }

  const deleted = await database
    .delete(tripPlaces)
    .where(
      and(
        eq(tripPlaces.id, placeId),
        eq(tripPlaces.tripId, actor.tripId),
        eq(tripPlaces.version, version),
      ),
    )
    .returning()

  if (!deleted.length) {
    throw new TripServiceError('VERSION_CONFLICT', 'Place changed')
  }

  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'PLACE_UPDATED', row.name)
  return { ok: true as const }
}

export function resolvePlaceUrl(_env: Env, actor: TripActor, url: string) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const coords = parseGoogleMapsCoordinates(url)
  if (!coords) {
    throw new TripServiceError('VALIDATION', 'Google Maps URL has no valid coordinates', {
      responseCode: 'MAP_URL_INVALID',
      status: 400,
    })
  }
  return { ...coords, mapProvider: 'GOOGLE' as const, linkUrl: url }
}

export async function votePlace(env: Env, actor: TripActor, placeId: string, vote: number) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  if (!Number.isSafeInteger(vote) || vote < -1 || vote > 1) {
    throw new TripServiceError('VALIDATION', 'Vote must be -1, 0, or 1')
  }

  const database = db(env)
  const [place] = await database
    .select()
    .from(tripPlaces)
    .where(and(eq(tripPlaces.id, placeId), eq(tripPlaces.tripId, actor.tripId)))
    .limit(1)
  if (!place) {
    throw new TripServiceError('NOT_FOUND', 'Place not found')
  }

  if (vote === 0) {
    await database
      .delete(tripPlaceVotes)
      .where(and(eq(tripPlaceVotes.placeId, placeId), eq(tripPlaceVotes.userId, actor.actorUserId)))
  } else {
    const [existing] = await database
      .select()
      .from(tripPlaceVotes)
      .where(and(eq(tripPlaceVotes.placeId, placeId), eq(tripPlaceVotes.userId, actor.actorUserId)))
      .limit(1)
    if (existing) {
      await database
        .update(tripPlaceVotes)
        .set({ vote, version: existing.version + 1 })
        .where(eq(tripPlaceVotes.id, existing.id))
    } else {
      await database.insert(tripPlaceVotes).values({
        id: uuid(),
        tripId: actor.tripId,
        placeId,
        userId: actor.actorUserId,
        vote,
        version: 1,
      })
    }
  }

  await quietTripUpdate(
    env,
    actor.tripId,
    actor.actorUserId,
    'PLACE_VOTED',
    '후보지 투표가 변경되었습니다',
  )
  return { ok: true as const }
}

export async function promotePlace(
  env: Env,
  actor: TripActor,
  placeId: string,
  input: PromotePlaceInput,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const database = db(env)
  const [place] = await database
    .select()
    .from(tripPlaces)
    .where(and(eq(tripPlaces.id, placeId), eq(tripPlaces.tripId, actor.tripId)))
    .limit(1)
  if (!place) {
    throw new TripServiceError('NOT_FOUND', 'Place not found')
  }

  const sortOrder = await itineraryInsertionKey(database, actor.tripId, input.beforeId, input.afterId)
  if (!sortOrder) {
    throw new TripServiceError('NOT_FOUND', 'Insertion point not found', {
      responseCode: 'INVALID_POSITION',
      status: 404,
    })
  }

  const item = {
    id: uuid(),
    tripId: actor.tripId,
    dayNumber: input.dayNumber ?? null,
    sortOrder,
    startTime: null,
    title: place.name,
    placeName: place.name,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    mapProvider: place.mapProvider,
    mapUrl: place.linkUrl,
    memo: place.memo,
    placeId: place.id,
    isArchived: false,
    version: 1,
  }

  try {
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,start_time,title,place_name,address,lat,lng,map_provider,map_url,memo,place_id,is_archived,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1)',
      ).bind(
        item.id,
        item.tripId,
        item.dayNumber,
        item.sortOrder,
        item.startTime,
        item.title,
        item.placeName,
        item.address,
        item.lat,
        item.lng,
        item.mapProvider,
        item.mapUrl,
        item.memo,
        item.placeId,
      ),
      env.DB.prepare("UPDATE trip_places SET status='SELECTED' WHERE id=? AND trip_id=?").bind(
        placeId,
        actor.tripId,
      ),
    ])
  } catch {
    throw new TripServiceError('VALIDATION', 'Could not promote place', {
      responseCode: 'PROMOTE_FAILED',
      status: 409,
    })
  }

  await quietTripUpdate(env, actor.tripId, actor.actorUserId, 'ITINERARY_UPDATED', item.title)
  return item
}
