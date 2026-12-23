import { and, asc, eq, isNotNull, ne } from 'drizzle-orm'
import { buildCalendarFeed, type IcsFeedItem, type IcsTripContext } from '../../core/lib/ics'
import type { Database } from '../db/client'
import { calendarFeeds, tripItineraryItems, tripParticipants, trips } from '../db/schema'
import { generateFeedToken, hashApiKey, timingSafeEqualHex } from './trip-api-keys/crypto'

export { looksLikeFeedToken } from './trip-api-keys/crypto'

const LAST_FETCHED_THROTTLE_MS = 5 * 60 * 1000

export interface CalendarFeedStatus {
  active: boolean
  createdAt: string | null
  lastFetchedAt: string | null
}

/** Status for the owner's management UI. Never exposes the token or its hash. */
export async function getCalendarFeedStatus(database: Database, userId: string): Promise<CalendarFeedStatus> {
  const [row] = await database
    .select({ createdAt: calendarFeeds.createdAt, lastFetchedAt: calendarFeeds.lastFetchedAt })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, userId))
    .limit(1)
  if (!row) return { active: false, createdAt: null, lastFetchedAt: null }
  return { active: true, createdAt: row.createdAt, lastFetchedAt: row.lastFetchedAt }
}

/**
 * Issues (or rotates) the feed token with a single atomic upsert on user_id:
 * token_hash and created_at are replaced and last_fetched_at cleared, so the
 * previous URL dies immediately. Only the SHA-256 hash is stored; the raw
 * token is returned once.
 */
export async function issueCalendarFeed(
  database: Database,
  userId: string,
  now: Date = new Date(),
): Promise<{ token: string; createdAt: string }> {
  const token = generateFeedToken()
  const tokenHash = await hashApiKey(token)
  const createdAt = now.toISOString()
  await database
    .insert(calendarFeeds)
    .values({ userId, tokenHash, createdAt, lastFetchedAt: null })
    .onConflictDoUpdate({
      target: calendarFeeds.userId,
      set: { tokenHash, createdAt, lastFetchedAt: null },
    })
  return { token, createdAt }
}

/** Deletes the feed row. Idempotent: revoking twice is not an error. */
export async function revokeCalendarFeed(database: Database, userId: string): Promise<void> {
  await database.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId))
}

export interface VisibleItineraryRow {
  itemId: string
  tripId: string
  dayNumber: number | null
  startTime: string | null
  title: string
  placeName: string | null
  address: string | null
  sortOrder: string
  itemVersion: number
  tripTitle: string
  tripStartDate: string
  tripVersion: number
}

/**
 * Shared visibility query for the calendar feed and the widget dashboard:
 * the user's currently-participating trips (live trip_participants join, all
 * viewing roles including GUEST, both trip kinds), excluding CANCELLED trips,
 * archived items and unassigned (day_number NULL) items. Rows come back in
 * feed order (trip start, day number, start time, sortOrder, id); callers
 * that need another order re-sort the rows themselves.
 */
export async function listVisibleItineraryRows(
  database: Database,
  userId: string,
): Promise<VisibleItineraryRow[]> {
  return database
    .select({
      itemId: tripItineraryItems.id,
      tripId: trips.id,
      dayNumber: tripItineraryItems.dayNumber,
      startTime: tripItineraryItems.startTime,
      title: tripItineraryItems.title,
      placeName: tripItineraryItems.placeName,
      address: tripItineraryItems.address,
      sortOrder: tripItineraryItems.sortOrder,
      itemVersion: tripItineraryItems.version,
      tripTitle: trips.title,
      tripStartDate: trips.startDate,
      tripVersion: trips.version,
    })
    .from(tripItineraryItems)
    .innerJoin(trips, eq(tripItineraryItems.tripId, trips.id))
    .innerJoin(
      tripParticipants,
      and(eq(tripParticipants.tripId, trips.id), eq(tripParticipants.userId, userId)),
    )
    .where(
      and(
        eq(tripItineraryItems.isArchived, false),
        isNotNull(tripItineraryItems.dayNumber),
        ne(trips.status, 'CANCELLED'),
      ),
    )
    .orderBy(
      asc(trips.startDate),
      asc(tripItineraryItems.dayNumber),
      asc(tripItineraryItems.startTime),
      asc(tripItineraryItems.sortOrder),
      asc(tripItineraryItems.id),
    )
}

/**
 * Loads the feed for a raw token, or null when the token is malformed,
 * unknown, rotated or revoked (the caller maps every case to the same 404).
 * Authorization is evaluated live on every fetch: the join follows the
 * CURRENT trip_participants rows, so a removed participant loses that trip
 * at the next fetch. All viewing roles (including GUEST) and both trip kinds
 * are included; CANCELLED trips, archived items and unassigned
 * (day_number NULL) items are excluded.
 */
export async function loadCalendarFeed(
  database: Database,
  token: string,
  options: { baseUrl: string; now?: Date },
): Promise<string | null> {
  const now = options.now ?? new Date()
  const tokenHash = await hashApiKey(token)
  const [feed] = await database
    .select({
      userId: calendarFeeds.userId,
      tokenHash: calendarFeeds.tokenHash,
      lastFetchedAt: calendarFeeds.lastFetchedAt,
    })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.tokenHash, tokenHash))
    .limit(1)
  if (!feed || !timingSafeEqualHex(tokenHash, feed.tokenHash)) return null

  const rows = await listVisibleItineraryRows(database, feed.userId)

  const tripsById = new Map<string, IcsTripContext>()
  const items: IcsFeedItem[] = []
  for (const row of rows) {
    if (!tripsById.has(row.tripId)) {
      tripsById.set(row.tripId, {
        id: row.tripId,
        title: row.tripTitle,
        startDate: row.tripStartDate,
        version: row.tripVersion,
      })
    }
    if (row.dayNumber === null) continue
    items.push({
      id: row.itemId,
      tripId: row.tripId,
      dayNumber: row.dayNumber,
      startTime: row.startTime,
      title: row.title,
      placeName: row.placeName,
      address: row.address,
      version: row.itemVersion,
    })
  }

  const ics = buildCalendarFeed({ tripsById, items, baseUrl: options.baseUrl, now })

  // Touch last_fetched_at at most once per 5 minutes; a failed write must
  // never prevent the feed from being served.
  const lastFetchedMs = feed.lastFetchedAt ? Date.parse(feed.lastFetchedAt) : Number.NaN
  if (!feed.lastFetchedAt || !Number.isFinite(lastFetchedMs) || lastFetchedMs <= now.getTime() - LAST_FETCHED_THROTTLE_MS) {
    try {
      await database
        .update(calendarFeeds)
        .set({ lastFetchedAt: now.toISOString() })
        .where(eq(calendarFeeds.userId, feed.userId))
    } catch {
      // intentionally ignored: serving the feed comes first
    }
  }
  return ics
}
