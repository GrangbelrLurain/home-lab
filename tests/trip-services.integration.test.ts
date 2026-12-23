import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { MapProvider } from '../src/core/constants/domain'
import { generateNKeysBetween } from '../src/core/lib/fractional-index'
import app from '../src/server'
import type { Env } from '../src/server/db/client'
import { mockPushDeliveries } from '../src/server/services/push'
import {
  createBooking,
  createChecklistItem,
  createExpense,
  createItineraryItem,
  createPlace,
  createPoolContribution,
  createTrip,
  deleteBooking,
  deleteChecklistItem,
  deleteItineraryItem,
  deletePlace,
  deletePoolContribution,
  getTrip,
  getTripSettlement,
  promotePlace,
  sortItineraryByTime,
  TripServiceError,
  updateBooking,
  updateChecklistItem,
  updateItineraryItem,
  updatePlace,
  updatePoolContribution,
  updateTrip,
  votePlace,
} from '../src/server/services/trips'

class LocalD1 {
  private batchQueue: Promise<void> = Promise.resolve()
  constructor(
    private readonly raw: SqlDatabase,
    private gate?: (query: string) => Promise<void>,
  ) {}
  setGate(gate?: (query: string) => Promise<void>) {
    this.gate = gate
  }
  prepare(query: string) {
    return this.bind(query, [])
  }
  private bind(query: string, params: unknown[]) {
    const raw = this.raw
    const exec = <T>(fn: (st: Statement) => T) => {
      const st = raw.prepare(query)
      try {
        st.bind(params as (string | number | null | Uint8Array | boolean)[])
        return fn(st)
      } finally {
        st.free()
      }
    }
    const collect = () =>
      exec((st) => {
        const out: Record<string, unknown>[] = []
        while (st.step()) out.push(st.getAsObject())
        return out
      })
    return {
      bind: (...p: unknown[]) => this.bind(query, p),
      all: async () => {
        const results = collect()
        await this.gate?.(query)
        return { results, success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }
      },
      first: async (col?: string) => {
        const row = collect()[0]
        await this.gate?.(query)
        return col ? (row?.[col] ?? null) : (row ?? null)
      },
      run: async () => {
        exec((st) => {
          while (st.step()) {}
        })
        return {
          success: true,
          meta: {
            changes: raw.getRowsModified(),
            last_row_id: raw.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0,
            duration: 0,
          },
        }
      },
      raw: async () => {
        const rows = exec((st) => {
          const out: unknown[][] = []
          while (st.step()) out.push(st.get())
          return out
        })
        await this.gate?.(query)
        return rows
      },
    }
  }
  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    const previous = this.batchQueue
    let release!: () => void
    this.batchQueue = new Promise<void>((resolveBatch) => {
      release = resolveBatch
    })
    await previous
    this.raw.exec('BEGIN')
    try {
      const result = []
      for (const st of statements) result.push(await st.run())
      this.raw.exec('COMMIT')
      return result
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    } finally {
      release()
    }
  }
  exec(sql: string) {
    this.raw.exec(sql)
    return { count: 0, duration: 0 }
  }
}

let env: Env
let raw: SqlDatabase
let local: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function seedUser(uid: string, familyRole?: string) {
  await query(
    'INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)',
    uid,
    `google-${uid}`,
    `${uid}@example.com`,
    uid,
    stamp,
  )
  await query(
    'INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)',
    `s-${uid}`,
    uid,
    expiry,
    stamp,
  )
  if (familyRole) {
    await query(
      'INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
      `fm-${uid}`,
      'f',
      uid,
      familyRole,
      stamp,
    )
  }
}

function req(path: string, method = 'GET', body?: unknown, sid = 's-org') {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method,
      headers: {
        Cookie: `session=${sid}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  )
}

function makeBarrier(match: (q: string) => boolean) {
  let waiting = 0
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  return async (q: string) => {
    if (!match(q)) return
    waiting += 1
    if (waiting === 2) release()
    await gate
  }
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0012_trip_kind_tools.sql']) {
    local.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = {
    DB: local as unknown as D1Database,
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test',
    SESSION_SECRET: 'test',
    PUSH_MODE: 'mock',
  }
  mockPushDeliveries.length = 0

  await query(
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)",
    stamp,
  )
  await seedUser('org', 'OWNER')
  await seedUser('member', 'MEMBER')
  await seedUser('guest')
  await seedUser('viewer')
  await seedUser('other')

  await query(
    "INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip','f','Trip','2026-12-19','2026-12-23','KRW','{}','PLANNING','org',?,?,1)",
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-org','trip','org','f','ORGANIZER',?,1),('p-member','trip','member','f','MEMBER',?,1),('p-guest','trip','guest',NULL,'GUEST',?,1),('p-viewer','trip','viewer',NULL,'VIEWER',?,1)",
    stamp,
    stamp,
    stamp,
    stamp,
  )
})

describe('Places PATCH & DELETE', () => {
  it('updates place fields with optimistic version check and enforces permissions', async () => {
    const createdRes = await req('/trips/trip/places', 'POST', {
      category: 'FOOD',
      name: 'Old Cafe',
    })
    expect(createdRes.status).toBe(201)
    const place = ((await createdRes.json()) as any).place

    // GUEST -> 403, VIEWER -> 403, non-participant -> 404
    expect(
      (await req(`/trips/trip/places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-guest')).status,
    ).toBe(403)
    expect(
      (await req(`/trips/trip/places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-viewer')).status,
    ).toBe(403)
    expect(
      (await req(`/trips/trip/places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-other')).status,
    ).toBe(404)

    // Invalid coordinates -> 400
    expect(
      (await req(`/trips/trip/places/${place.id}`, 'PATCH', { version: 1, lat: 120 })).status,
    ).toBe(400)

    // Valid update as MEMBER
    const patchRes = await req(
      `/trips/trip/places/${place.id}`,
      'PATCH',
      {
        version: 1,
        category: 'CAFE',
        name: 'New Cafe',
        address: 'Seoul 123',
        lat: 37.56,
        lng: 126.97,
        mapProvider: MapProvider.GOOGLE,
        linkUrl: 'https://maps.google.com/?q=37.56,126.97',
        memo: 'Morning coffee',
        status: 'SELECTED',
      },
      's-member',
    )
    expect(patchRes.status).toBe(200)
    const updated = ((await patchRes.json()) as any).place
    expect(updated).toMatchObject({
      id: place.id,
      category: 'CAFE',
      name: 'New Cafe',
      address: 'Seoul 123',
      lat: 37.56,
      lng: 126.97,
      mapProvider: 'GOOGLE',
      linkUrl: 'https://maps.google.com/?q=37.56,126.97',
      memo: 'Morning coffee',
      status: 'SELECTED',
      version: 2,
    })

    // Stale version -> 409
    const staleRes = await req(`/trips/trip/places/${place.id}`, 'PATCH', {
      version: 1,
      name: 'Stale',
    })
    expect(staleRes.status).toBe(409)
    expect(((await staleRes.json()) as any).error.code).toBe('VERSION_CONFLICT')

    // Unknown place -> 404
    expect(
      (await req('/trips/trip/places/missing', 'PATCH', { version: 1, name: 'X' })).status,
    ).toBe(404)
  })

  it('deletes place with version check, cascades votes, and sets itinerary.place_id to NULL', async () => {
    const place = ((await (await req('/trips/trip/places', 'POST', { category: 'FOOD', name: 'Spot' })).json()) as any).place
    await req(`/trips/trip/places/${place.id}/vote`, 'PUT', { vote: 1 })
    const item = ((await (await req(`/trips/trip/places/${place.id}/promote`, 'POST', { dayNumber: 1 })).json()) as any).item
    expect(item.placeId).toBe(place.id)

    // Missing or invalid version -> 400
    expect((await req(`/trips/trip/places/${place.id}`, 'DELETE')).status).toBe(400)
    expect((await req(`/trips/trip/places/${place.id}?version=abc`, 'DELETE')).status).toBe(400)

    // GUEST -> 403
    expect(
      (await req(`/trips/trip/places/${place.id}?version=1`, 'DELETE', undefined, 's-guest')).status,
    ).toBe(403)

    // Version conflict -> 409 and preserves place, votes, and itinerary link
    expect((await req(`/trips/trip/places/${place.id}?version=99`, 'DELETE')).status).toBe(409)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_places WHERE id=?').bind(place.id).first('count(*)')).toBe(1)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_place_votes WHERE place_id=?').bind(place.id).first('count(*)')).toBe(1)

    // Matching version -> 200, votes cascaded, itinerary.place_id set to NULL
    const delRes = await req(`/trips/trip/places/${place.id}?version=1`, 'DELETE')
    expect(delRes.status).toBe(200)
    expect(await delRes.json()).toEqual({ ok: true })
    expect(await env.DB.prepare('SELECT count(*) FROM trip_places WHERE id=?').bind(place.id).first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_place_votes WHERE place_id=?').bind(place.id).first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT place_id FROM trip_itinerary_items WHERE id=?').bind(item.id).first('place_id')).toBeNull()
  })
})

describe('Pool contributions PATCH & DELETE', () => {
  it('updates and deletes contributions with optimistic version and pool balance invariant', async () => {
    const c1 = ((await (await req('/trips/trip/pool', 'POST', {
      originalAmount: 1000,
      originalCurrency: 'KRW',
      baseAmount: 1000,
      sourceFamilyId: 'f',
    })).json()) as any).contribution
    const c2 = ((await (await req('/trips/trip/pool', 'POST', {
      originalAmount: 500,
      originalCurrency: 'KRW',
      baseAmount: 500,
    })).json()) as any).contribution

    // Spend 1200 from pool
    const expRes = await req('/trips/trip/expenses', 'POST', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'Group Meal',
      originalAmount: 1200,
      originalCurrency: 'KRW',
      exchangeRate: 1,
      baseAmount: 1200,
      poolCoveredAmount: 1200,
      spentAt: stamp,
      splits: [{ userId: 'org', shareAmount: 0 }],
    })
    expect(expRes.status).toBe(201)

    // GUEST -> 403
    expect(
      (await req(`/trips/trip/pool/${c1.id}`, 'PATCH', { version: 1, baseAmount: 1200 }, 's-guest')).status,
    ).toBe(403)
    expect(
      (await req(`/trips/trip/pool/${c1.id}?version=1`, 'DELETE', undefined, 's-guest')).status,
    ).toBe(403)

    // Lowering c1 from 1000 to 600 -> total pool = 1100 < 1200 spent -> 409
    const underfundedPatch = await req(`/trips/trip/pool/${c1.id}`, 'PATCH', {
      version: 1,
      originalAmount: 600,
      baseAmount: 600,
    })
    expect(underfundedPatch.status).toBe(409)
    expect(
      await env.DB.prepare('SELECT base_amount, version FROM trip_pool_contributions WHERE id=?').bind(c1.id).first(),
    ).toEqual({ base_amount: 1000, version: 1 })

    // Deleting c2 (500) -> remaining pool = 1000 < 1200 spent -> 409
    const underfundedDelete = await req(`/trips/trip/pool/${c2.id}?version=1`, 'DELETE')
    expect(underfundedDelete.status).toBe(409)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_pool_contributions WHERE id=?').bind(c2.id).first('count(*)')).toBe(1)

    // Increasing c1 to 1500 -> total pool = 2000 >= 1200 -> 200, version becomes 2
    const okPatch = await req(`/trips/trip/pool/${c1.id}`, 'PATCH', {
      version: 1,
      originalAmount: 1500,
      baseAmount: 1500,
    })
    expect(okPatch.status).toBe(200)
    expect(((await okPatch.json()) as any).contribution).toMatchObject({
      id: c1.id,
      baseAmount: 1500,
      version: 2,
    })

    // Stale version on PATCH -> 409
    expect(
      (await req(`/trips/trip/pool/${c1.id}`, 'PATCH', { version: 1, baseAmount: 1600 })).status,
    ).toBe(409)

    // Stale version on DELETE -> 409
    expect((await req(`/trips/trip/pool/${c2.id}?version=9`, 'DELETE')).status).toBe(409)

    // Now c1 alone is 1500 >= 1200, so deleting c2 succeeds via ?version=1
    const okDelete = await req(`/trips/trip/pool/${c2.id}?version=1`, 'DELETE')
    expect(okDelete.status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_pool_contributions WHERE id=?').bind(c2.id).first('count(*)')).toBe(0)

    // Missing version on DELETE -> 400
    expect((await req(`/trips/trip/pool/${c1.id}`, 'DELETE')).status).toBe(400)
  })

  it('guards concurrent pool PATCH and expense POST atomically so invariant is never broken', async () => {
    const c1 = ((await (await req('/trips/trip/pool', 'POST', {
      originalAmount: 1000,
      originalCurrency: 'KRW',
      baseAmount: 1000,
    })).json()) as any).contribution

    local.setGate(
      makeBarrier(
        (q) =>
          q.includes('from "trip_pool_contributions"') ||
          q.startsWith('SELECT COALESCE(SUM(base_amount),0) total FROM trip_pool_contributions'),
      ),
    )
    const [patchRes, expenseRes] = await Promise.all([
      req(`/trips/trip/pool/${c1.id}`, 'PATCH', { version: 1, originalAmount: 200, baseAmount: 200 }),
      req('/trips/trip/expenses', 'POST', {
        paidByUserId: 'org',
        category: 'FOOD',
        title: 'Big Spend',
        originalAmount: 900,
        originalCurrency: 'KRW',
        exchangeRate: 1,
        baseAmount: 900,
        poolCoveredAmount: 900,
        spentAt: stamp,
        splits: [{ userId: 'org', shareAmount: 0 }],
      }),
    ])
    local.setGate(undefined)

    const contributed = Number(
      await env.DB.prepare("SELECT COALESCE(SUM(base_amount),0) FROM trip_pool_contributions WHERE trip_id='trip'").first(
        'COALESCE(SUM(base_amount),0)',
      ),
    )
    const spent = Number(
      await env.DB.prepare("SELECT COALESCE(SUM(pool_covered_amount),0) FROM trip_expenses WHERE trip_id='trip'").first(
        'COALESCE(SUM(pool_covered_amount),0)',
      ),
    )
    expect(contributed).toBeGreaterThanOrEqual(spent)
    expect([patchRes.status, expenseRes.status]).not.toEqual([200, 201])
  })
})

describe('Optional version check on itinerary, bookings, and checklists DELETE', () => {
  it('enforces version when provided and keeps legacy behavior when omitted', async () => {
    // Itinerary
    const it1 = ((await (await req('/trips/trip/itinerary', 'POST', { title: 'It1' })).json()) as any).item
    const it2 = ((await (await req('/trips/trip/itinerary', 'POST', { title: 'It2' })).json()) as any).item
    await req(`/trips/trip/itinerary/${it1.id}`, 'PATCH', { version: 1, title: 'It1 v2' })
    expect((await req(`/trips/trip/itinerary/${it1.id}?version=1`, 'DELETE')).status).toBe(409)
    expect((await req(`/trips/trip/itinerary/${it1.id}?version=2`, 'DELETE')).status).toBe(200)
    expect((await req(`/trips/trip/itinerary/${it2.id}`, 'DELETE')).status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_itinerary_items').first('count(*)')).toBe(0)

    // Bookings
    const bk1 = ((await (await req('/trips/trip/bookings', 'POST', { category: 'STAY', title: 'Bk1' })).json()) as any).booking
    const bk2 = ((await (await req('/trips/trip/bookings', 'POST', { category: 'ETC', title: 'Bk2' })).json()) as any).booking
    await req(`/trips/trip/bookings/${bk1.id}`, 'PATCH', { version: 1, title: 'Bk1 v2' })
    expect((await req(`/trips/trip/bookings/${bk1.id}?version=1`, 'DELETE')).status).toBe(409)
    expect((await req(`/trips/trip/bookings/${bk1.id}?version=2`, 'DELETE')).status).toBe(200)
    expect((await req(`/trips/trip/bookings/${bk2.id}`, 'DELETE')).status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_bookings').first('count(*)')).toBe(0)

    // Checklists
    const ck1 = ((await (await req('/trips/trip/checklists', 'POST', { scope: 'SHARED', title: 'Ck1' })).json()) as any).item
    const ck2 = ((await (await req('/trips/trip/checklists', 'POST', { scope: 'PERSONAL', title: 'Ck2' }, 's-guest')).json()) as any).item
    await req(`/trips/trip/checklists/${ck1.id}`, 'PATCH', { version: 1, isChecked: true })
    expect((await req(`/trips/trip/checklists/${ck1.id}?version=1`, 'DELETE')).status).toBe(409)
    expect((await req(`/trips/trip/checklists/${ck1.id}?version=1`, 'DELETE', undefined, 's-guest')).status).toBe(403)
    expect((await req(`/trips/trip/checklists/${ck1.id}?version=2`, 'DELETE')).status).toBe(200)
    // Member cannot delete guest's personal checklist item
    expect((await req(`/trips/trip/checklists/${ck2.id}`, 'DELETE', undefined, 's-member')).status).toBe(404)
    // Guest can delete own personal checklist item without version
    expect((await req(`/trips/trip/checklists/${ck2.id}`, 'DELETE', undefined, 's-guest')).status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_checklist_items').first('count(*)')).toBe(0)
  })
})

describe('Direct trip domain service unit tests (without Hono)', () => {
  const orgActor = { tripId: 'trip', actorUserId: 'org', actorRole: 'ORGANIZER' as const }
  const guestActor = { tripId: 'trip', actorUserId: 'guest', actorRole: 'GUEST' as const }

  it('executes trip, itinerary, places, bookings, checklists, pool, and settlement directly via services', async () => {
    const newTrip = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Direct Service Trip',
      startDate: '2026-12-10',
      endDate: '2026-12-12',
    })
    expect(newTrip.version).toBe(1)

    const fetched = await getTrip(env, {
      tripId: newTrip.id,
      actorUserId: 'org',
      actorRole: 'ORGANIZER',
    })
    expect(fetched.title).toBe('Direct Service Trip')

    const it = await createItineraryItem(env, orgActor, { dayNumber: 5, title: 'Day 5 Item' })
    const shortened = await updateTrip(env, orgActor, { version: 1, endDate: '2026-12-20' })
    expect(shortened.unassignedItemIds).toEqual([it.id])
    const restored = await updateTrip(env, orgActor, { version: 2, endDate: '2026-12-23' })
    expect(restored.restoredItemIds).toEqual([it.id])
    await updateItineraryItem(env, orgActor, it.id, { version: 3, memo: 'Updated directly' })
    await deleteItineraryItem(env, orgActor, it.id, { version: 4 })

    const place = await createPlace(env, orgActor, { category: 'FOOD', name: 'Service Bistro' })
    await votePlace(env, orgActor, place.id, 1)
    const updatedPlace = await updatePlace(env, orgActor, place.id, {
      version: 1,
      memo: 'Recommended',
    })
    expect(updatedPlace.version).toBe(2)
    const promoted = await promotePlace(env, orgActor, place.id, { dayNumber: 1 })
    expect(promoted.placeId).toBe(place.id)
    await deletePlace(env, orgActor, place.id, 2)

    const booking = await createBooking(env, orgActor, { category: 'FLIGHT', title: 'KE123' })
    await updateBooking(env, orgActor, booking.id, { version: 1, confirmationCode: 'ABC123' })
    await deleteBooking(env, orgActor, booking.id, { version: 2 })

    const personal = await createChecklistItem(env, guestActor, {
      scope: 'PERSONAL',
      title: 'Guest Item',
    })
    const updatedPersonal = await updateChecklistItem(env, guestActor, personal.id, {
      version: 1,
      isChecked: true,
    })
    expect(updatedPersonal.isChecked).toBe(true)
    await deleteChecklistItem(env, guestActor, personal.id, { version: 2 })

    const contrib = await createPoolContribution(env, orgActor, {
      originalAmount: 1000,
      originalCurrency: 'KRW',
      baseAmount: 1000,
    })
    await createExpense(env, orgActor, {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'Snack',
      originalAmount: 400,
      originalCurrency: 'KRW',
      exchangeRate: 1,
      baseAmount: 400,
      poolCoveredAmount: 400,
      spentAt: stamp,
      splits: [{ userId: 'org', shareAmount: 0 }],
    })
    const updatedContrib = await updatePoolContribution(env, orgActor, contrib.id, {
      version: 1,
      baseAmount: 600,
      originalAmount: 600,
    })
    expect(updatedContrib.version).toBe(2)

    const settlement = await getTripSettlement(env, orgActor)
    expect(settlement.poolBalance).toBe(200)
    await expect(deletePoolContribution(env, orgActor, contrib.id, 2)).rejects.toMatchObject({
      code: 'VALIDATION',
      status: 409,
    })
  })

  it('throws TripServiceError with domain codes for NOT_FOUND, VERSION_CONFLICT, FORBIDDEN, and VALIDATION', async () => {
    await expect(
      getTrip(env, { tripId: 'missing-trip', actorUserId: 'org', actorRole: 'ORGANIZER' }),
    ).rejects.toMatchObject({
      name: 'TripServiceError',
      code: 'NOT_FOUND',
    })

    await expect(
      createChecklistItem(env, guestActor, { scope: 'SHARED', title: 'Forbidden' }),
    ).rejects.toMatchObject({
      name: 'TripServiceError',
      code: 'FORBIDDEN',
    })

    await expect(
      updatePlace(env, guestActor, 'any', { version: 1, name: 'Nope' }),
    ).rejects.toBeInstanceOf(TripServiceError)

    const item = await createItineraryItem(env, orgActor, { title: 'Race' })
    await expect(
      updateItineraryItem(env, orgActor, item.id, { version: 99, title: 'Stale' }),
    ).rejects.toMatchObject({
      name: 'TripServiceError',
      code: 'VERSION_CONFLICT',
    })
  })
})

describe('Itinerary sort-by-time', () => {
  const org = { tripId: 'trip', actorUserId: 'org', actorRole: 'ORGANIZER' as const }
  // Deliberately very long keys, as produced by repeated drag reorders.
  const longKey = (i: number) => `V${'z'.repeat(50)}${String(i).padStart(3, '0')}`
  const hhmm = (mins: number) =>
    `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`

  async function insertRow(id: string, dayNumber: number, sortOrder: string, startTime: string | null) {
    await query(
      'INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,start_time,title,is_archived,version) VALUES(?,?,?,?,?,?,0,1)',
      id,
      'trip',
      dayNumber,
      sortOrder,
      startTime,
      id,
    )
  }

  async function dayRows(dayNumber: number) {
    const res = await env.DB.prepare(
      'SELECT id, sort_order, start_time, version FROM trip_itinerary_items WHERE trip_id=? AND day_number=? AND is_archived=0 ORDER BY sort_order',
    )
      .bind('trip', dayNumber)
      .all()
    return res.results as Array<{ id: string; sort_order: string; start_time: string | null; version: number }>
  }

  it('sorts timed items into timed slots, keeps untimed slots, and reissues short keys', async () => {
    await insertRow('a', 1, longKey(0), '14:00')
    await insertRow('b', 1, longKey(1), null)
    await insertRow('c', 1, longKey(2), '09:00')

    const res = await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 1 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, dayNumber: 1, count: 3 })

    const rows = await dayRows(1)
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(rows.map((r) => r.sort_order)).toEqual(generateNKeysBetween(null, null, 3))
    expect(rows.every((r) => r.version === 2)).toBe(true)
  })

  it('reissues keys even when the day is already in time order', async () => {
    await insertRow('x', 2, longKey(0), '09:00')
    await insertRow('y', 2, longKey(1), '10:00')

    const res = await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 2 })
    expect(res.status).toBe(200)

    const rows = await dayRows(2)
    expect(rows.map((r) => r.id)).toEqual(['x', 'y'])
    expect(rows.map((r) => r.sort_order)).toEqual(generateNKeysBetween(null, null, 2))
  })

  it('succeeds for an empty day and resets a single item to the canonical first key', async () => {
    const emptyRes = await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 5 })
    expect(emptyRes.status).toBe(200)
    expect(await emptyRes.json()).toMatchObject({ ok: true, count: 0 })

    await insertRow('only', 3, longKey(0), '12:00')
    const singleRes = await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 3 })
    expect(singleRes.status).toBe(200)
    expect((await dayRows(3)).map((r) => r.sort_order)).toEqual(generateNKeysBetween(null, null, 1))
  })

  it('sorts 65 items through the single payload statement', async () => {
    for (let i = 0; i < 65; i += 1) {
      await insertRow(`item-${i}`, 2, longKey(i), hhmm((64 - i) * 20))
    }

    const res = await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 2 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, count: 65 })

    const rows = await dayRows(2)
    expect(rows).toHaveLength(65)
    expect(rows[0]!.start_time).toBe('00:00')
    expect(rows[64]!.start_time).toBe('21:20')
    expect(rows.map((r) => r.sort_order)).toEqual(generateNKeysBetween(null, null, 65))
    expect(Math.max(...rows.map((r) => r.sort_order.length))).toBeLessThan(20)
  })

  it('enforces permissions and day validity over HTTP', async () => {
    await insertRow('a', 1, longKey(0), '09:00')

    expect(
      (await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 1 }, 's-guest')).status,
    ).toBe(403)
    expect(
      (await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 1 }, 's-viewer')).status,
    ).toBe(403)
    expect(
      (await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 1 }, 's-other')).status,
    ).toBe(404)

    expect((await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 0 })).status).toBe(400)
    expect((await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 6 })).status).toBe(400)
    expect((await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 99 })).status).toBe(400)
    expect((await req('/trips/trip/itinerary/sort-by-time', 'POST', { dayNumber: 1.5 })).status).toBe(400)
    expect((await req('/trips/trip/itinerary/sort-by-time', 'POST', {})).status).toBe(400)

    await expect(
      sortItineraryByTime(env, { tripId: 'trip', actorUserId: 'viewer', actorRole: 'VIEWER' }, 1),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    await expect(
      sortItineraryByTime(env, { tripId: 'trip', actorUserId: 'guest', actorRole: 'GUEST' }, 1),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
  })

  it('rejects with 409 and leaves data untouched when a row changes concurrently', async () => {
    await insertRow('a', 1, longKey(0), '14:00')
    await insertRow('b', 1, longKey(1), '09:00')
    const before = await dayRows(1)

    await expect(
      sortItineraryByTime(env, org, 1, {
        beforeBatch: async () => {
          await query('UPDATE trip_itinerary_items SET version=version+1 WHERE id=?', 'a')
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 })

    const after = await dayRows(1)
    expect(after.map((r) => [r.id, r.sort_order])).toEqual(before.map((r) => [r.id, r.sort_order]))
    expect(after.find((r) => r.id === 'a')!.version).toBe(2)
    expect(after.find((r) => r.id === 'b')!.version).toBe(1)
  })

  it('rejects with 409 and leaves data untouched when a row is deleted concurrently', async () => {
    await insertRow('a', 1, longKey(0), '14:00')
    await insertRow('b', 1, longKey(1), '09:00')
    const before = await dayRows(1)

    await expect(
      sortItineraryByTime(env, org, 1, {
        beforeBatch: async () => {
          await query('DELETE FROM trip_itinerary_items WHERE id=?', 'b')
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 })

    const after = await dayRows(1)
    expect(after.map((r) => r.id)).toEqual(['a'])
    expect(after[0]).toMatchObject({ sort_order: before[0]!.sort_order, version: 1 })
  })

  it('rejects with 409 and leaves data untouched when a row is added concurrently', async () => {
    await insertRow('a', 1, longKey(0), '14:00')
    await insertRow('b', 1, longKey(1), '09:00')
    const before = await dayRows(1)

    await expect(
      sortItineraryByTime(env, org, 1, {
        beforeBatch: async () => {
          await insertRow('c', 1, longKey(2), '08:00')
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 })

    const after = await dayRows(1).then((rows) => rows.filter((r) => r.id !== 'c'))
    expect(after.map((r) => [r.id, r.sort_order, r.version])).toEqual(
      before.map((r) => [r.id, r.sort_order, r.version]),
    )
  })
})

describe('Gathering kind, tools, and creation participants', () => {
  const allTools = ['places', 'bookings', 'checklists', 'expenses']

  it('migration gives pre-existing trips TRIP kind and all tools', async () => {
    const SQL: SqlJsStatic = await initSqlJs()
    const scratch = new SQL.Database()
    scratch.exec('PRAGMA foreign_keys=ON')
    const scratchD1 = new LocalD1(scratch)
    for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql']) {
      scratchD1.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
    }
    scratch.exec(
      `INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('sf','Scratch','HOUSEHOLD','["trips"]','${stamp}')`,
    )
    scratch.exec(
      `INSERT INTO users(id,google_sub,email,name,created_at) VALUES('sorg','g-sorg','sorg@example.com','sorg','${stamp}')`,
    )
    scratch.exec(
      `INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('old-trip','sf','Old','2026-01-01','2026-01-02','KRW','{}','PLANNING','sorg','${stamp}','${stamp}',1)`,
    )
    scratchD1.exec(readFileSync(resolve(process.cwd(), 'migrations', '0012_trip_kind_tools.sql'), 'utf8'))
    const row = (await scratchD1
      .prepare('SELECT kind, enabled_tools FROM trips WHERE id=?')
      .bind('old-trip')
      .first()) as { kind: string; enabled_tools: string }
    expect(row.kind).toBe('TRIP')
    expect(JSON.parse(row.enabled_tools)).toEqual(allTools)
  })

  it('keeps the old create request format working as TRIP with all tools', async () => {
    const res = await req('/trips', 'POST', {
      hostFamilyId: 'f',
      title: 'Old Format',
      startDate: '2026-12-24',
      endDate: '2026-12-26',
    })
    expect(res.status).toBe(201)
    const trip = ((await res.json()) as any).trip
    expect(trip).toMatchObject({ kind: 'TRIP', enabledTools: allTools, visibleTools: allTools })

    const direct = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Direct Old Format',
      startDate: '2026-12-24',
      endDate: '2026-12-24',
    })
    expect(direct).toMatchObject({ kind: 'TRIP', enabledTools: allTools, visibleTools: allTools })
  })

  it('creates a gathering with first place and participants atomically', async () => {
    const res = await req('/trips', 'POST', {
      hostFamilyId: 'f',
      title: '엄마 생신 식사',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      kind: 'GATHERING',
      enabledTools: [],
      firstPlaceName: '할머니댁 식당',
      participantUserIds: ['member', 'member', 'org'],
    })
    expect(res.status).toBe(201)
    const trip = ((await res.json()) as any).trip
    expect(trip).toMatchObject({ kind: 'GATHERING', enabledTools: [], visibleTools: [] })

    const items = (
      await env.DB.prepare(
        'SELECT day_number, title, place_name FROM trip_itinerary_items WHERE trip_id=? ORDER BY sort_order',
      )
        .bind(trip.id)
        .all<{ day_number: number; title: string; place_name: string }>()
    ).results
    expect(items).toEqual([{ day_number: 1, title: '할머니댁 식당', place_name: '할머니댁 식당' }])

    const participants = (
      await env.DB.prepare(
        'SELECT user_id, source_family_id, role FROM trip_participants WHERE trip_id=? ORDER BY role DESC, user_id',
      )
        .bind(trip.id)
        .all<{ user_id: string; source_family_id: string; role: string }>()
    ).results
    expect(participants).toEqual([
      { user_id: 'org', source_family_id: 'f', role: 'ORGANIZER' },
      { user_id: 'member', source_family_id: 'f', role: 'MEMBER' },
    ])
    expect(
      await env.DB.prepare('SELECT count(*) FROM notifications WHERE user_id=?').bind('member').first('count(*)'),
    ).toBe(1)
    expect(
      await env.DB.prepare('SELECT title, body FROM notifications WHERE user_id=?').bind('member').first(),
    ).toEqual({
      title: '일정에 초대되었습니다',
      body: '"엄마 생신 식사" 일정에 초대되었습니다.',
    })
    expect((await req(`/trips/${trip.id}`, 'GET', undefined, 's-member')).status).toBe(200)
  })

  it('rejects a participant from another family with 400 and creates nothing', async () => {
    await query(
      "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f2','Other','HOUSEHOLD','[\"trips\"]',?)",
      stamp,
    )
    await seedUser('outsider')
    await query(
      'INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
      'fm-outsider',
      'f2',
      'outsider',
      'MEMBER',
      stamp,
    )
    const before = Number(await env.DB.prepare('SELECT count(*) FROM trips').first('count(*)'))
    const res = await req('/trips', 'POST', {
      hostFamilyId: 'f',
      title: 'Bad Gathering',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      kind: 'GATHERING',
      enabledTools: [],
      firstPlaceName: '어딘가',
      participantUserIds: ['outsider'],
    })
    expect(res.status).toBe(400)
    expect(Number(await env.DB.prepare('SELECT count(*) FROM trips').first('count(*)'))).toBe(before)
    expect(
      await env.DB.prepare("SELECT count(*) FROM trips WHERE title='Bad Gathering'").first('count(*)'),
    ).toBe(0)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_itinerary_items').first('count(*)')).toBe(0)
  })

  it('hides a gathering from an unselected same-family member (list excludes, detail 404)', async () => {
    const created = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Org Only Gathering',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      kind: 'GATHERING',
      enabledTools: [],
    })
    const listRes = await req('/trips', 'GET', undefined, 's-member')
    expect(listRes.status).toBe(200)
    const ids = (((await listRes.json()) as any).trips as Array<{ id: string }>).map((t) => t.id)
    expect(ids).not.toContain(created.id)
    expect((await req(`/trips/${created.id}`, 'GET', undefined, 's-member')).status).toBe(404)
    expect((await req(`/trips/${created.id}`, 'GET', undefined, 's-org')).status).toBe(200)
  })

  it('keeps disabled tools visible when they have data, rejects unknown tools, and guards version', async () => {
    const created = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Tool Visibility',
      startDate: '2026-12-24',
      endDate: '2026-12-26',
    })
    const actor = { tripId: created.id, actorUserId: 'org', actorRole: 'ORGANIZER' as const }
    await createBooking(env, actor, { category: 'STAY', title: 'Hotel' })

    const patched = await req(`/trips/${created.id}`, 'PATCH', {
      version: 1,
      kind: 'GATHERING',
      enabledTools: [],
    })
    expect(patched.status).toBe(200)
    const patchedTrip = ((await patched.json()) as any).trip
    expect(patchedTrip).toMatchObject({ kind: 'GATHERING', enabledTools: [], visibleTools: ['bookings'] })

    const fetched = await getTrip(env, actor)
    expect(fetched.visibleTools).toEqual(['bookings'])

    expect(
      (await req(`/trips/${created.id}`, 'PATCH', { version: 2, enabledTools: ['bogus'] })).status,
    ).toBe(400)
    expect(
      (await req(`/trips/${created.id}`, 'PATCH', { version: 1, enabledTools: ['places'] })).status,
    ).toBe(409)
    expect(
      (
        await req('/trips', 'POST', {
          hostFamilyId: 'f',
          title: 'Bad Tool',
          startDate: '2026-12-24',
          endDate: '2026-12-24',
          enabledTools: ['bogus'],
        })
      ).status,
    ).toBe(400)
  })

  it('B1: participant add without sourceFamilyId still requires host-family membership', async () => {
    // 'other' exists as a platform user but is not in family f (seeded trip participants are org/member/guest/viewer).
    const omitted = await req('/trips/trip/participants', 'POST', { userId: 'other', role: 'MEMBER' })
    expect(omitted.status).toBe(400)
    const asOrganizer = await req('/trips/trip/participants', 'POST', { userId: 'other', role: 'ORGANIZER' })
    expect(asOrganizer.status).toBe(400)
    const explicitOther = await req('/trips/trip/participants', 'POST', {
      userId: 'other',
      sourceFamilyId: 'f',
      role: 'MEMBER',
    })
    expect(explicitOther.status).toBe(400)
    expect(
      await env.DB.prepare("SELECT count(*) FROM trip_participants WHERE user_id='other'").first('count(*)'),
    ).toBe(0)

    // Normal flow stays intact: a host-family member added without sourceFamilyId joins as MEMBER of family f.
    await seedUser('newbie', 'MEMBER')
    const added = await req('/trips/trip/participants', 'POST', { userId: 'newbie', role: 'MEMBER' })
    expect(added.status).toBe(201)
    expect(((await added.json()) as any).participant).toMatchObject({
      userId: 'newbie',
      sourceFamilyId: 'f',
      role: 'MEMBER',
    })
  })

  it('S1: family VIEWER joins as GUEST on create and add, and cannot be promoted', async () => {
    await seedUser('vw', 'VIEWER')
    const created = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Viewer Gathering',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      kind: 'GATHERING',
      enabledTools: [],
      participantUserIds: ['vw'],
    })
    expect(
      await env.DB.prepare('SELECT role FROM trip_participants WHERE trip_id=? AND user_id=?')
        .bind(created.id, 'vw')
        .first('role'),
    ).toBe('GUEST')
    // Read-only in practice: creating a booking as the viewer is forbidden.
    expect(
      (await req(`/trips/${created.id}/bookings`, 'POST', { category: 'STAY', title: 'Hotel' }, 's-vw')).status,
    ).toBe(403)

    await seedUser('vw2', 'VIEWER')
    const added = await req('/trips/trip/participants', 'POST', { userId: 'vw2', role: 'ORGANIZER' })
    expect(added.status).toBe(201)
    expect(((await added.json()) as any).participant.role).toBe('GUEST')

    const promote = await req('/trips/trip/participants/vw2', 'PATCH', { role: 'MEMBER', version: 1 })
    expect(promote.status).toBe(400)
    expect(((await promote.json()) as any).error.code).toBe('VIEWER_READ_ONLY')
    const promoteOrganizer = await req('/trips/trip/participants/vw2', 'PATCH', { role: 'ORGANIZER', version: 1 })
    expect(promoteOrganizer.status).toBe(400)
    expect(
      await env.DB.prepare("SELECT role FROM trip_participants WHERE trip_id='trip' AND user_id='vw2'").first('role'),
    ).toBe('GUEST')
  })

  it('S2: participant cap of 50 and listTrips over 100 trips', async () => {
    const manyIds = Array.from({ length: 51 }, (_, i) => `ghost-${i}`)
    await expect(
      createTrip(env, { actorUserId: 'org' }, {
        hostFamilyId: 'f',
        title: 'Too Many',
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        participantUserIds: manyIds,
      }),
    ).rejects.toMatchObject({ status: 400, responseCode: 'TOO_MANY_PARTICIPANTS' })
    expect(
      await env.DB.prepare("SELECT count(*) FROM trips WHERE title='Too Many'").first('count(*)'),
    ).toBe(0)

    for (let i = 0; i < 105; i += 1) {
      await createTrip(env, { actorUserId: 'org' }, {
        hostFamilyId: 'f',
        title: `Bulk ${i}`,
        startDate: '2026-12-24',
        endDate: '2026-12-24',
      })
    }
    const { listTrips } = await import('../src/server/services/trips/trips')
    const listed = await listTrips(env, { actorUserId: 'org' })
    expect(listed.length).toBeGreaterThanOrEqual(106)
    expect(listed.every((trip) => Array.isArray(trip.visibleTools))).toBe(true)
  })

  it('M1: gathering D-1 reminder does not say 출발', async () => {
    const gathering = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Reminder Gathering',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      kind: 'GATHERING',
      enabledTools: [],
    })
    const { runReminders } = await import('../src/server/services/reminders')
    await runReminders(env, new Date('2026-12-18T00:00:00.000Z'))
    const rows = (
      await env.DB.prepare('SELECT title, body FROM notifications WHERE link_url=? AND type=?')
        .bind(`/trips/${gathering.id}`, 'REMINDER')
        .all<{ title: string; body: string }>()
    ).results
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0]).toMatchObject({ title: '모임 하루 전입니다' })
    expect(rows[0]!.body).toContain('내일 모임이 있습니다')
    expect(rows[0]!.body).not.toContain('출발')
  })

  it('M4: invite preview reports visibleTools matching the gathering tools', async () => {
    const gathering = await createTrip(env, { actorUserId: 'org' }, {
      hostFamilyId: 'f',
      title: 'Preview Gathering',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      kind: 'GATHERING',
      enabledTools: [],
    })
    await query(
      "INSERT INTO invites(id,token,target_type,target_id,assigned_role,created_by,max_uses,used_count) VALUES('inv-g','tok-g','TRIP',?,'GUEST','org',10,0)",
      gathering.id,
    )
    await query(
      "INSERT INTO invites(id,token,target_type,target_id,assigned_role,created_by,max_uses,used_count) VALUES('inv-t','tok-t','TRIP','trip','GUEST','org',10,0)",
    )
    const gatheringPreview = await req('/invites/tok-g')
    expect(gatheringPreview.status).toBe(200)
    expect(((await gatheringPreview.json()) as any).visibleTools).toEqual([])

    const tripPreview = await req('/invites/tok-t')
    expect(tripPreview.status).toBe(200)
    expect(((await tripPreview.json()) as any).visibleTools).toEqual(allTools)
  })
})
