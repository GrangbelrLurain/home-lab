import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import { db, type Env } from '../src/server/db/client'
import { ApiKeyError, issueApiKey } from '../src/server/services/trip-api-keys/service'

// Harness patterned on tests/trip-api-keys.test.ts (kept self-contained so
// existing test files stay untouched).

class LocalD1 {
  constructor(private SQL: SqlJsStatic, private raw: SqlDatabase) {}
  prepare(query: string) { return this.bind(query, []) }
  private bind(query: string, params: unknown[]) {
    const raw = this.raw
    const exec = <T>(fn: (st: Statement) => T) => { const st = raw.prepare(query); try { st.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(st) } finally { st.free() } }
    const collect = () => exec(st => { const out: Record<string, unknown>[] = []; while (st.step()) out.push(st.getAsObject()); return out })
    return {
      bind: (...p: unknown[]) => this.bind(query, p),
      all: async () => ({ results: collect(), success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }),
      first: async (col?: string) => { const row = collect()[0]; return col ? row?.[col] ?? null : row ?? null },
      run: async () => { exec(st => { while (st.step()) {} }); return { success: true, meta: { changes: raw.getRowsModified(), last_row_id: raw.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0, duration: 0 } } },
      raw: async () => exec(st => { const rows: unknown[][] = []; while (st.step()) rows.push(st.get()); return rows }),
    }
  }
  async batch(statements: any[]) {
    this.raw.exec('BEGIN')
    try {
      const result = []
      for (const st of statements) result.push(await st.run())
      this.raw.exec('COMMIT')
      return result
    } catch (e) { this.raw.exec('ROLLBACK'); throw e }
  }
  exec(sql: string) { this.raw.exec(sql); return { count: 0, duration: 0 } }
}

let env: Env
let raw: SqlDatabase
let d1: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const t0 = new Date('2026-12-20T00:00:00.000Z')
const database = () => db(env)

async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function user(uid: string) {
  await query('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', uid, `google-${uid}`, `${uid}@example.com`, uid, stamp)
  await query('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `s-${uid}`, uid, expiry, stamp)
  return `s-${uid}`
}
async function seedTrip(tripId: string) {
  await query("INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES(?,'f','Trip','2026-12-19','2026-12-23','KRW','{}','PLANNING','org',?,?,1)", tripId, stamp, stamp)
  await query('INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)', `p-org-${tripId}`, tripId, 'org', 'f', 'ORGANIZER', stamp)
}
function req(path: string, method = 'GET', body?: unknown, sid: string | undefined = 's-org') {
  const headers: Record<string, string> = {}
  if (sid) headers.Cookie = `session=${sid}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return app.request(`http://localhost/api/v1${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }, env)
}
function activeKeyCount(tripId: string): number {
  return Number(
    raw.exec(
      `SELECT COUNT(*) FROM trip_api_keys WHERE trip_id='${tripId}' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > '${t0.toISOString()}')`,
    )[0].values[0][0],
  )
}
const isLimitError = (e: unknown) =>
  e instanceof ApiKeyError && e.code === 'KEY_LIMIT_EXCEEDED' && e.status === 409

beforeEach(async () => {
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  d1 = new LocalD1(SQL, raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0012_trip_kind_tools.sql', '0006_trip_api_keys.sql']) {
    d1.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', SESSION_SECRET: 'test', PUSH_MODE: 'mock' }
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)", stamp)
  await user('org'); await user('member'); await user('guest'); await user('other')
  await seedTrip('trip')
  await seedTrip('trip2')
  await query("INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-member','trip','member','f','MEMBER',?,1),('p-guest','trip','guest','f','GUEST',?,1)", stamp, stamp)
})

describe('M-2: concurrent key issuance never exceeds 10 active keys', () => {
  it('allows exactly one of five concurrent issuances at 9 active keys', async () => {
    for (let i = 0; i < 9; i++) {
      await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: `k${i}`, scope: 'READ', now: t0 })
    }
    expect(activeKeyCount('trip')).toBe(9)

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: `race${i}`, scope: 'WRITE', now: t0 }),
      ),
    )
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(4)
    for (const r of rejected) expect((r as PromiseRejectedResult).reason).toSatisfy(isLimitError)
    expect(activeKeyCount('trip')).toBe(10)
  })

  it('allows exactly ten of fifteen concurrent issuances on an empty trip', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, (_, i) =>
        issueApiKey(database(), { tripId: 'trip2', actorUserId: 'org', name: `race${i}`, scope: 'READ', now: t0 }),
      ),
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10)
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(rejected).toHaveLength(5)
    for (const r of rejected) expect(r.reason).toSatisfy(isLimitError)
    expect(activeKeyCount('trip2')).toBe(10)
    // The other trip is unaffected.
    expect(activeKeyCount('trip')).toBe(0)
  })
})

describe('M-3: REST expense routes keep the original guest message', () => {
  const expenseBody = {
    paidByUserId: 'org',
    category: 'FOOD',
    title: 'Lunch',
    originalAmount: 1000,
    originalCurrency: 'KRW',
    exchangeRate: 1,
    baseAmount: 1000,
    poolCoveredAmount: 0,
    spentAt: '2026-12-19T12:00:00.000Z',
  }

  it('returns "Guests cannot edit expenses" for expense and pool writes', async () => {
    const post = await req('/trips/trip/expenses', 'POST', expenseBody, 's-guest')
    expect(post.status).toBe(403)
    expect(await post.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Guests cannot edit expenses' },
    })

    const pool = await req(
      '/trips/trip/pool',
      'POST',
      { originalAmount: 1000, originalCurrency: 'KRW', baseAmount: 1000 },
      's-guest',
    )
    expect(pool.status).toBe(403)
    expect(await pool.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Guests cannot edit expenses' },
    })

    const patch = await req('/trips/trip/expenses/some-id', 'PATCH', { ...expenseBody, version: 1 }, 's-guest')
    expect(patch.status).toBe(403)
    expect(await patch.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Guests cannot edit expenses' },
    })
  })

  it('keeps the generic guest message on non-expense routes', async () => {
    const itinerary = await req('/trips/trip/itinerary', 'POST', { title: 'Nope' }, 's-guest')
    expect(itinerary.status).toBe(403)
    expect(await itinerary.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Guests cannot edit this trip content' },
    })
  })

  it('does not block members with the guest message', async () => {
    // A member passes the writer middleware and fails later on validation
    // (empty body), proving the expense-specific message is guest-only.
    const res = await req('/trips/trip/expenses', 'POST', {}, 's-member')
    expect(res.status).toBe(400)
    expect(JSON.stringify(await res.json())).not.toContain('Guests cannot edit expenses')
  })
})
