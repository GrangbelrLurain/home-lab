import { and, eq } from 'drizzle-orm'
import { db, type Env } from '../../db/client'
import { tripBookings } from '../../db/schema'
import {
  assertPositiveVersion,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
} from './shared'

export type BookingCategory = 'FLIGHT' | 'STAY' | 'RENTAL' | 'TICKET' | 'ETC'

export interface CreateBookingInput {
  category: BookingCategory
  title: string
  confirmationCode?: string | null
  startAt?: string | null
  endAt?: string | null
  address?: string | null
  memo?: string | null
}

export interface UpdateBookingInput {
  version: number
  category?: BookingCategory
  title?: string
  confirmationCode?: string | null
  memo?: string | null
  startAt?: string | null
  endAt?: string | null
  address?: string | null
}

const FILE_LOOKUP_CHUNK = 500

export async function listBookings(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  const rows = await db(env)
    .select()
    .from(tripBookings)
    .where(eq(tripBookings.tripId, actor.tripId))
  // Batch the per-booking file lookups (one query per chunk instead of one
  // per booking). Files are grouped by entity_id; the exposed file objects
  // keep the previous shape (id/file_name/mime_type/status only).
  const filesByBooking = new Map<string, Array<Record<string, unknown>>>()
  for (let i = 0; i < rows.length; i += FILE_LOOKUP_CHUNK) {
    const chunk = rows.slice(i, i + FILE_LOOKUP_CHUNK)
    const placeholders = chunk.map(() => '?').join(',')
    const fs = await env.DB.prepare(
      `SELECT id,file_name,mime_type,status,entity_id FROM files WHERE entity_type='booking' AND entity_id IN (${placeholders})`,
    )
      .bind(...chunk.map((row) => row.id))
      .all<{ id: string; file_name: string; mime_type: string; status: string; entity_id: string }>()
    for (const file of fs.results) {
      const { entity_id: entityId, ...meta } = file
      const group = filesByBooking.get(entityId) ?? []
      group.push(meta)
      filesByBooking.set(entityId, group)
    }
  }
  return rows.map((row) => ({ ...row, files: filesByBooking.get(row.id) ?? [] }))
}

export async function createBooking(env: Env, actor: TripActor, input: CreateBookingInput) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const booking = {
    id: uuid(),
    tripId: actor.tripId,
    category: input.category,
    title: input.title,
    confirmationCode: input.confirmationCode ?? null,
    startAt: input.startAt ?? null,
    endAt: input.endAt ?? null,
    address: input.address ?? null,
    memo: input.memo ?? null,
    version: 1,
  }
  await db(env).insert(tripBookings).values(booking)
  return booking
}

export async function updateBooking(
  env: Env,
  actor: TripActor,
  bookingId: string,
  input: UpdateBookingInput,
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  assertPositiveVersion(input.version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripBookings)
    .where(and(eq(tripBookings.id, bookingId), eq(tripBookings.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Booking not found')
  }
  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Booking changed')
  }

  const [updated] = await database
    .update(tripBookings)
    .set({
      category: input.category ?? row.category,
      title: input.title ?? row.title,
      confirmationCode:
        input.confirmationCode === undefined ? row.confirmationCode : input.confirmationCode,
      memo: input.memo === undefined ? row.memo : input.memo,
      startAt: input.startAt === undefined ? row.startAt : input.startAt,
      endAt: input.endAt === undefined ? row.endAt : input.endAt,
      address: input.address === undefined ? row.address : input.address,
      version: row.version + 1,
    })
    .where(and(eq(tripBookings.id, row.id), eq(tripBookings.version, input.version)))
    .returning()

  if (!updated) {
    throw new TripServiceError('VERSION_CONFLICT', 'Booking changed')
  }
  return updated
}

export async function deleteBooking(
  env: Env,
  actor: TripActor,
  bookingId: string,
  options?: { version?: number },
) {
  requireTripPermission(actor, 'edit', { forbidGuest: true })
  const database = db(env)

  if (options?.version !== undefined) {
    assertPositiveVersion(options.version)
    const [row] = await database
      .select({ id: tripBookings.id, version: tripBookings.version })
      .from(tripBookings)
      .where(and(eq(tripBookings.id, bookingId), eq(tripBookings.tripId, actor.tripId)))
      .limit(1)
    if (!row) {
      throw new TripServiceError('NOT_FOUND', 'Booking not found')
    }
    if (row.version !== options.version) {
      throw new TripServiceError('VERSION_CONFLICT', 'Booking changed')
    }
    const deleted = await database
      .delete(tripBookings)
      .where(
        and(
          eq(tripBookings.id, bookingId),
          eq(tripBookings.tripId, actor.tripId),
          eq(tripBookings.version, options.version),
        ),
      )
      .returning()
    if (!deleted.length) {
      throw new TripServiceError('VERSION_CONFLICT', 'Booking changed')
    }
  } else {
    await database
      .delete(tripBookings)
      .where(and(eq(tripBookings.id, bookingId), eq(tripBookings.tripId, actor.tripId)))
  }

  return { ok: true as const }
}
