import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { asc, eq } from 'drizzle-orm'
import { generateKeyBetween } from '../../../core/lib/fractional-index'
import { db, type AppEnv } from '../../db/client'
import {
  tripBookings,
  tripChecklistItems,
  tripItineraryItems,
  tripPlaces,
  trips,
} from '../../db/schema'
import { tripAccess, tripMemberWrite } from '../../middleware/trip-access'
import {
  MAX_IMPORT_BODY_BYTES,
  parseAndDiffTripApply,
  serializeTripExport,
  serializeTripExportSchema,
  validateAndDiffTripImport,
  type NormalizedBookingData,
  type NormalizedChecklistData,
  type NormalizedItineraryData,
  type NormalizedPlaceData,
  type TripDiffItem,
  type TripIoDbState,
} from '../../services/trip-io'
import { bad, now, uuid } from '../common'

async function loadTripAndState(env: AppEnv['Bindings'], tripId: string) {
  const database = db(env)
  const [trip] = await database
    .select({
      id: trips.id,
      title: trips.title,
      destination: trips.destination,
      startDate: trips.startDate,
      endDate: trips.endDate,
    })
    .from(trips)
    .where(eq(trips.id, tripId))
    .limit(1)

  if (!trip) return null

  const [itinerary, bookings, checklists, places] = await Promise.all([
    database
      .select()
      .from(tripItineraryItems)
      .where(eq(tripItineraryItems.tripId, tripId))
      .orderBy(asc(tripItineraryItems.dayNumber), asc(tripItineraryItems.sortOrder), asc(tripItineraryItems.id)),
    database
      .select()
      .from(tripBookings)
      .where(eq(tripBookings.tripId, tripId))
      .orderBy(asc(tripBookings.startAt), asc(tripBookings.id)),
    database
      .select()
      .from(tripChecklistItems)
      .where(eq(tripChecklistItems.tripId, tripId))
      .orderBy(asc(tripChecklistItems.sortOrder), asc(tripChecklistItems.id)),
    database
      .select()
      .from(tripPlaces)
      .where(eq(tripPlaces.tripId, tripId))
      .orderBy(asc(tripPlaces.id)),
  ])

  const state: TripIoDbState = { itinerary, bookings, checklists, places }
  return { trip, state }
}

function sortOrderTail(rows: Array<{ sortOrder: string }>): string | null {
  if (rows.length === 0) return null
  let max = rows[0]!.sortOrder
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.sortOrder > max) max = rows[i]!.sortOrder
  }
  return max
}

function isDeleteItem(item: TripDiffItem): boolean {
  if (item.status === 'delete') return true
  return item.status === 'conflict' && item.normalized === null
}

export const tripIoRoutes = new Hono<AppEnv>()
  .get(
    '/trips/:tripId/export',
    tripAccess('edit'),
    tripMemberWrite,
    async (c) => {
      c.header('Cache-Control', 'no-store')
      const tripId = c.req.param('tripId')!
      const loaded = await loadTripAndState(c.env, tripId)
      if (!loaded) return bad(c, 'NOT_FOUND', 'Trip not found', 404)

      const payload = serializeTripExport({
        trip: loaded.trip,
        ...loaded.state,
        currentUserId: c.get('user').id,
      })
      return c.json(payload)
    },
  )
  .get(
    '/trips/:tripId/export/schema',
    tripAccess('edit'),
    tripMemberWrite,
    async (c) => {
      c.header('Cache-Control', 'no-store')
      const tripId = c.req.param('tripId')!
      const [trip] = await db(c.env)
        .select({ id: trips.id })
        .from(trips)
        .where(eq(trips.id, tripId))
        .limit(1)
      if (!trip) return bad(c, 'NOT_FOUND', 'Trip not found', 404)

      return c.json(serializeTripExportSchema())
    },
  )
  .post(
    '/trips/:tripId/import/preview',
    tripAccess('edit'),
    tripMemberWrite,
    bodyLimit({
      maxSize: MAX_IMPORT_BODY_BYTES,
      onError: (c) => bad(c, 'INPUT_TOO_LARGE', 'Request body exceeds 1MB limit', 413),
    }),
    async (c) => {
      c.header('Cache-Control', 'no-store')
      const tripId = c.req.param('tripId')!
      let rawBody: unknown
      try {
        rawBody = await c.req.json()
      } catch {
        return bad(c, 'VALIDATION_ERROR', 'Invalid JSON body', 400)
      }

      const loaded = await loadTripAndState(c.env, tripId)
      if (!loaded) return bad(c, 'NOT_FOUND', 'Trip not found', 404)

      const result = validateAndDiffTripImport(rawBody, {
        tripId,
        tripStartDate: loaded.trip.startDate,
        tripEndDate: loaded.trip.endDate,
        currentUserId: c.get('user').id,
        existing: loaded.state,
      })

      if (!result.ok) {
        return c.json(
          {
            error: {
              code: result.code,
              message: result.message,
              issues: result.issues,
            },
          },
          400,
        )
      }

      return c.json({
        summary: result.summary,
        items: result.items,
        errors: result.errors,
        warnings: result.warnings,
      })
    },
  )
  .post(
    '/trips/:tripId/import/apply',
    tripAccess('edit'),
    tripMemberWrite,
    bodyLimit({
      maxSize: MAX_IMPORT_BODY_BYTES,
      onError: (c) => bad(c, 'INPUT_TOO_LARGE', 'Request body exceeds 1MB limit', 413),
    }),
    async (c) => {
      c.header('Cache-Control', 'no-store')
      const tripId = c.req.param('tripId')!
      const userId = c.get('user').id
      let rawBody: unknown
      try {
        rawBody = await c.req.json()
      } catch {
        return bad(c, 'VALIDATION_ERROR', 'Invalid JSON body', 400)
      }

      const loaded = await loadTripAndState(c.env, tripId)
      if (!loaded) return bad(c, 'NOT_FOUND', 'Trip not found', 404)

      const parsed = parseAndDiffTripApply(rawBody, {
        tripId,
        tripStartDate: loaded.trip.startDate,
        tripEndDate: loaded.trip.endDate,
        currentUserId: userId,
        existing: loaded.state,
      })

      if (!parsed.ok) {
        return c.json(
          {
            error: {
              code: parsed.code,
              message: parsed.message,
              issues: parsed.issues,
            },
          },
          400,
        )
      }

      if (parsed.diff.errors.length > 0) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: parsed.diff.errors[0]!.message,
              issues: parsed.diff.errors,
            },
          },
          400,
        )
      }

      const approvedSet =
        parsed.payload.approvedKeys !== undefined
          ? new Set(parsed.payload.approvedKeys)
          : null

      const overwriteMap = new Map<string, number>()
      for (const entry of parsed.payload.overwriteConflictKeys ?? []) {
        if (overwriteMap.has(entry.key)) {
          return c.json(
            {
              error: {
                code: 'VALIDATION_ERROR',
                message: '중복된 충돌 덮어쓰기 키가 포함되어 있습니다.',
                issues: [
                  {
                    entity: 'trip' as const,
                    index: null,
                    field: 'overwriteConflictKeys',
                    code: 'DUPLICATE_KEY',
                    message: '중복된 충돌 덮어쓰기 키가 포함되어 있습니다.',
                  },
                ],
              },
            },
            400,
          )
        }
        overwriteMap.set(entry.key, entry.expectedVersion)
      }

      const itemsByKey = new Map(parsed.diff.items.map((item) => [item.key, item]))
      for (const [key, expectedVersion] of overwriteMap) {
        const target = itemsByKey.get(key)
        if (!target || target.status !== 'conflict' || target.currentVersion !== expectedVersion) {
          return c.json(
            {
              error: {
                code: 'VERSION_CONFLICT',
                message:
                  '충돌 항목이 미리보기 이후 다시 수정되어 덮어쓸 수 없습니다. 최신 상태로 다시 미리보기해 주세요.',
                issues: [
                  {
                    entity: target?.entity ?? ('trip' as const),
                    index: target?.index ?? null,
                    id: target?.id ?? null,
                    field: 'version',
                    code: 'VERSION_CONFLICT',
                    message:
                      '충돌 항목이 미리보기 이후 다시 수정되어 덮어쓸 수 없습니다. 최신 상태로 다시 미리보기해 주세요.',
                  },
                ],
              },
            },
            409,
          )
        }
      }

      const toApply: TripDiffItem[] = []
      let skippedConflicts = 0
      for (const item of parsed.diff.items) {
        if (item.status === 'unchanged') continue
        if (item.status === 'conflict') {
          if (overwriteMap.has(item.key)) {
            toApply.push(item)
          } else {
            skippedConflicts += 1
          }
          continue
        }
        if (item.status === 'delete') {
          if (approvedSet !== null && approvedSet.has(item.key)) {
            toApply.push(item)
          }
          continue
        }
        if (approvedSet === null || approvedSet.has(item.key)) {
          toApply.push(item)
        }
      }

      if (toApply.length === 0) {
        return c.json({
          ok: true as const,
          applied: { added: 0, updated: 0, deleted: 0, skippedConflicts },
        })
      }

      const timestamp = now()
      let lastItineraryKey = sortOrderTail(loaded.state.itinerary)
      let lastChecklistKey = sortOrderTail(loaded.state.checklists)

      const guardStmt = () =>
        c.env.DB.prepare(
          'UPDATE trips SET updated_at = CASE WHEN changes() = 1 THEN ? ELSE NULL END WHERE id = ?',
        ).bind(timestamp, tripId)

      const placeAddsAndUpdates: D1PreparedStatement[] = []
      const placeDeletes: D1PreparedStatement[] = []
      const otherStatements: D1PreparedStatement[] = []

      let added = 0
      let updated = 0
      let deleted = 0

      for (const item of toApply) {
        const deleting = isDeleteItem(item)

        if (item.entity === 'places') {
          if (deleting) {
            deleted += 1
            placeDeletes.push(
              c.env.DB.prepare(
                'DELETE FROM trip_places WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(item.id!, tripId, item.currentVersion!),
              guardStmt(),
            )
          } else if (item.status === 'add') {
            added += 1
            const data = item.normalized as NormalizedPlaceData
            placeAddsAndUpdates.push(
              c.env.DB.prepare(
                'INSERT INTO trip_places(id, trip_id, category, name, address, lat, lng, map_provider, link_url, memo, status, version) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
              ).bind(
                uuid(),
                tripId,
                data.category,
                data.name,
                data.address,
                data.lat,
                data.lng,
                data.mapProvider,
                data.linkUrl,
                data.memo,
                data.status,
              ),
            )
          } else {
            updated += 1
            const data = item.normalized as NormalizedPlaceData
            placeAddsAndUpdates.push(
              c.env.DB.prepare(
                'UPDATE trip_places SET category = ?, name = ?, address = ?, lat = ?, lng = ?, map_provider = ?, link_url = ?, memo = ?, status = ?, version = version + 1 WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(
                data.category,
                data.name,
                data.address,
                data.lat,
                data.lng,
                data.mapProvider,
                data.linkUrl,
                data.memo,
                data.status,
                item.id!,
                tripId,
                item.currentVersion!,
              ),
              guardStmt(),
            )
          }
          continue
        }

        if (item.entity === 'itinerary') {
          if (deleting) {
            deleted += 1
            otherStatements.push(
              c.env.DB.prepare(
                'DELETE FROM trip_itinerary_items WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(item.id!, tripId, item.currentVersion!),
              guardStmt(),
            )
          } else if (item.status === 'add') {
            added += 1
            const data = item.normalized as NormalizedItineraryData
            const sortOrder = data.sortOrder ?? generateKeyBetween(lastItineraryKey, null)
            lastItineraryKey = sortOrder
            otherStatements.push(
              c.env.DB.prepare(
                'INSERT INTO trip_itinerary_items(id, trip_id, day_number, archive_day_number, sort_order, start_time, title, place_name, address, lat, lng, map_provider, map_url, memo, place_id, is_archived, version) VALUES(?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
              ).bind(
                uuid(),
                tripId,
                data.dayNumber,
                sortOrder,
                data.startTime,
                data.title,
                data.placeName,
                data.address,
                data.lat,
                data.lng,
                data.mapProvider,
                data.mapUrl,
                data.memo,
                data.placeId,
                data.isArchived ? 1 : 0,
              ),
            )
          } else {
            updated += 1
            const data = item.normalized as NormalizedItineraryData
            otherStatements.push(
              c.env.DB.prepare(
                'UPDATE trip_itinerary_items SET day_number = ?, archive_day_number = CASE WHEN ? IS NOT NULL THEN NULL ELSE archive_day_number END, sort_order = ?, start_time = ?, title = ?, place_name = ?, address = ?, lat = ?, lng = ?, map_provider = ?, map_url = ?, memo = ?, place_id = ?, is_archived = ?, version = version + 1 WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(
                data.dayNumber,
                data.dayNumber,
                data.sortOrder!,
                data.startTime,
                data.title,
                data.placeName,
                data.address,
                data.lat,
                data.lng,
                data.mapProvider,
                data.mapUrl,
                data.memo,
                data.placeId,
                data.isArchived ? 1 : 0,
                item.id!,
                tripId,
                item.currentVersion!,
              ),
              guardStmt(),
            )
          }
          continue
        }

        if (item.entity === 'bookings') {
          if (deleting) {
            deleted += 1
            otherStatements.push(
              c.env.DB.prepare(
                'DELETE FROM trip_bookings WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(item.id!, tripId, item.currentVersion!),
              guardStmt(),
            )
          } else if (item.status === 'add') {
            added += 1
            const data = item.normalized as NormalizedBookingData
            otherStatements.push(
              c.env.DB.prepare(
                'INSERT INTO trip_bookings(id, trip_id, category, title, confirmation_code, start_at, end_at, address, memo, version) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
              ).bind(
                uuid(),
                tripId,
                data.category,
                data.title,
                data.confirmationCode,
                data.startAt,
                data.endAt,
                data.address,
                data.memo,
              ),
            )
          } else {
            updated += 1
            const data = item.normalized as NormalizedBookingData
            otherStatements.push(
              c.env.DB.prepare(
                'UPDATE trip_bookings SET category = ?, title = ?, confirmation_code = ?, start_at = ?, end_at = ?, address = ?, memo = ?, version = version + 1 WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(
                data.category,
                data.title,
                data.confirmationCode,
                data.startAt,
                data.endAt,
                data.address,
                data.memo,
                item.id!,
                tripId,
                item.currentVersion!,
              ),
              guardStmt(),
            )
          }
          continue
        }

        if (item.entity === 'checklists') {
          if (deleting) {
            deleted += 1
            otherStatements.push(
              c.env.DB.prepare(
                'DELETE FROM trip_checklist_items WHERE id = ? AND trip_id = ? AND version = ?',
              ).bind(item.id!, tripId, item.currentVersion!),
              guardStmt(),
            )
          } else if (item.status === 'add') {
            added += 1
            const data = item.normalized as NormalizedChecklistData
            const sortOrder = data.sortOrder ?? generateKeyBetween(lastChecklistKey, null)
            lastChecklistKey = sortOrder
            otherStatements.push(
              c.env.DB.prepare(
                'INSERT INTO trip_checklist_items(id, trip_id, scope, title, assignee_user_id, is_checked, sort_order, version) VALUES(?, ?, ?, ?, ?, ?, ?, 1)',
              ).bind(
                uuid(),
                tripId,
                data.scope,
                data.title,
                data.scope === 'PERSONAL' ? userId : null,
                data.isChecked ? 1 : 0,
                sortOrder,
              ),
            )
          } else {
            updated += 1
            const data = item.normalized as NormalizedChecklistData
            otherStatements.push(
              c.env.DB.prepare(
                "UPDATE trip_checklist_items SET scope = ?, title = ?, assignee_user_id = CASE WHEN ? = 'PERSONAL' THEN ? ELSE CASE WHEN scope = 'PERSONAL' THEN NULL ELSE assignee_user_id END END, is_checked = ?, sort_order = ?, version = version + 1 WHERE id = ? AND trip_id = ? AND version = ?",
              ).bind(
                data.scope,
                data.title,
                data.scope,
                userId,
                data.isChecked ? 1 : 0,
                data.sortOrder!,
                item.id!,
                tripId,
                item.currentVersion!,
              ),
              guardStmt(),
            )
          }
        }
      }

      const statements = [...placeAddsAndUpdates, ...otherStatements, ...placeDeletes]
      try {
        await c.env.DB.batch(statements)
      } catch {
        return bad(
          c,
          'APPLY_FAILED',
          '변경사항을 적용하지 못했습니다. 최신 데이터를 다시 확인한 후 시도해 주세요.',
          409,
        )
      }

      return c.json({
        ok: true as const,
        applied: { added, updated, deleted, skippedConflicts },
      })
    },
  )
