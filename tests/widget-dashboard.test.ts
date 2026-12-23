import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import { db, type Env } from '../src/server/db/client'
import { addDays, todayInKst } from '../src/core/lib/calendar'
import { hashApiKey } from '../src/server/services/trip-api-keys/crypto'
import {
  gradePm10,
  gradePm25,
  loadWidgetItinerary,
  loadWidgetWeather,
  openMeteoTimeToUtcIso,
  roundTo1Decimal,
  type WidgetWeather,
} from '../src/server/services/widget-dashboard'

class LocalD1 {
  prepareCalls = 0
  constructor(private SQL: SqlJsStatic, private raw: SqlDatabase) {}
  prepare(query: string) { this.prepareCalls++; return this.bind(query, []) }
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

class FakeCache {
  store = new Map<string, { body: string; headers: Record<string, string> }>()
  putCalls = 0
  async match(key: string) {
    const hit = this.store.get(key)
    if (!hit) return undefined
    return new Response(hit.body, { headers: hit.headers })
  }
  async put(key: string, response: Response) {
    this.putCalls++
    this.store.set(key, { body: await response.text(), headers: Object.fromEntries(response.headers.entries()) })
  }
}

let env: Env
let raw: SqlDatabase
let d1: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const database = () => db(env)

async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function user(uid: string) {
  await query('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', uid, `google-${uid}`, `${uid}@example.com`, uid, stamp)
  await query('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `s-${uid}`, uid, expiry, stamp)
  return `s-${uid}`
}
async function seedTrip(tripId: string, opts: { title?: string; startDate?: string; endDate?: string; status?: string; participant?: string } = {}) {
  const participant = opts.participant ?? 'org'
  await query(
    `INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,kind,created_by,created_at,updated_at,version) VALUES(?,'f',?,?,?,?,'{}',?,?,'org',?,?,1)`,
    tripId, opts.title ?? 'Trip', opts.startDate ?? '2026-12-19', opts.endDate ?? '2026-12-23', 'KRW', opts.status ?? 'PLANNING', 'TRIP', stamp, stamp,
  )
  await query('INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)', `p-${participant}-${tripId}`, tripId, participant, 'f', participant === 'org' ? 'ORGANIZER' : 'MEMBER', stamp)
}
async function seedItem(itemId: string, tripId: string, opts: {
  dayNumber?: number | null; startTime?: string | null; title?: string; placeName?: string | null;
  isArchived?: number; sortOrder?: string; memo?: string | null
} = {}) {
  await query(
    'INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,start_time,title,place_name,memo,is_archived,version) VALUES(?,?,?,?,?,?,?,?,?,1)',
    itemId, tripId, opts.dayNumber === undefined ? 1 : opts.dayNumber, opts.sortOrder ?? 'a',
    opts.startTime === undefined ? null : opts.startTime, opts.title ?? itemId,
    opts.placeName === undefined ? null : opts.placeName, opts.memo ?? null, opts.isArchived ?? 0,
  )
}
function req(path: string, method = 'GET', body?: unknown, sid: string | undefined = 's-org', headers: Record<string, string> = {}) {
  const allHeaders: Record<string, string> = { ...headers }
  if (sid) allHeaders.Cookie = `session=${sid}`
  if (body !== undefined) allHeaders['Content-Type'] = 'application/json'
  return app.request(`http://localhost/api/v1${path}`, { method, headers: allHeaders, body: body !== undefined ? JSON.stringify(body) : undefined }, env)
}
async function issueToken(scope: 'READ' | 'PUSH', sid = 's-org'): Promise<string> {
  const res = await req(`/me/widget-tokens/${scope}`, 'POST', undefined, sid)
  expect(res.status).toBe(201)
  const body = (await res.json()) as { token: string; createdAt: string }
  expect(body.token).toMatch(scope === 'READ' ? /^hwr_[A-Za-z0-9_-]{43}$/ : /^hwp_[A-Za-z0-9_-]{43}$/)
  return body.token
}
function dashboardReq(token: string | null, queryString = '') {
  const headers: Record<string, string> = {}
  if (token !== null) headers.Authorization = `Bearer ${token}`
  return app.request(`http://localhost/api/v1/widget/dashboard${queryString}`, { method: 'GET', headers }, env)
}
const validAgentBody = {
  bots: [{ name: '집사', state: 'WORKING', activeWorkers: 1 }],
  usage: [{
    provider: 'claude', status: 'OK',
    windows: [
      { kind: 'SESSION', usedPercent: 7, resetsAt: '2027-01-01T12:00:00.000Z' },
      { kind: 'WEEKLY', usedPercent: 74, resetsAt: null },
    ],
  }],
}
function putAgentReq(token: string | null, body: unknown, rawBody?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token !== null) headers.Authorization = `Bearer ${token}`
  return app.request('http://localhost/api/v1/widget/agent-status', {
    method: 'PUT', headers, body: rawBody ?? JSON.stringify(body),
  }, env)
}
async function dashboardJson(token: string, queryString = '') {
  const res = await dashboardReq(token, queryString)
  expect(res.status).toBe(200)
  return res.json() as Promise<Record<string, any>>
}

function forecastBody() {
  return {
    utc_offset_seconds: 32400,
    current: { time: '2026-12-23T09:00', temperature_2m: 3.4, apparent_temperature: 0.1, weather_code: 2, is_day: 1 },
    daily: { time: [todayInKst(new Date())], temperature_2m_min: [-4], temperature_2m_max: [5] },
  }
}
function airBody() {
  return { current: { time: '2026-12-23T09:00', pm10: 41.4, pm2_5: 17.6 } }
}
function stubWeatherFetch(opts: { forecastStatus?: number; airStatus?: number; forecast?: unknown; air?: unknown } = {}) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = []
  const fetchFn = vi.fn(async (url: any, init: any) => {
    const href = String(url)
    calls.push({ url: href, headers: (init?.headers ?? {}) as Record<string, string> })
    const isAir = href.includes('air-quality')
    if (isAir) {
      const status = opts.airStatus ?? 200
      return new Response(JSON.stringify(opts.air ?? airBody()), { status, headers: { 'Content-Type': 'application/json' } })
    }
    const status = opts.forecastStatus ?? 200
    return new Response(JSON.stringify(opts.forecast ?? forecastBody()), { status, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchFn)
  return { calls, fetchFn }
}
function installFakeCache(cache: FakeCache) {
  ;(globalThis as any).caches = { default: cache }
}
function clearGlobalCache() {
  delete (globalThis as any).caches
}

beforeEach(async () => {
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  d1 = new LocalD1(SQL, raw)
  const migrationFiles = readdirSync(resolve(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const file of migrationFiles) {
    d1.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', SESSION_SECRET: 'test', PUSH_MODE: 'mock' }
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)", stamp)
  await user('org'); await user('member'); await user('other')
  clearGlobalCache()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network disabled in tests') }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearGlobalCache()
})

describe('widget token lifecycle and management', () => {
  it('issues scoped prefixed tokens, stores only hashes, one active token per scope', async () => {
    const read = await issueToken('READ')
    const push = await issueToken('PUSH')
    const read2 = await issueToken('READ')
    expect(read2).not.toBe(read)

    const rows = raw.exec('SELECT user_id, scope, token_hash, created_at, last_used_at FROM widget_tokens ORDER BY scope')[0].values
    expect(rows).toHaveLength(2)
    const flat = rows.flat().map(String)
    expect(flat).not.toContain(read)
    expect(flat).not.toContain(read2)
    expect(flat).not.toContain(push)
    expect(rows.map((r) => r[2])).toContain(await hashApiKey(read2))
    expect(rows.map((r) => r[2])).toContain(await hashApiKey(push))
  })

  it('status reports per-scope active/createdAt/lastUsedAt without secrets', async () => {
    const read = await issueToken('READ')
    await dashboardJson(read)
    const res = await req('/me/widget-tokens')
    expect(res.status).toBe(200)
    const text = await res.text()
    const status = JSON.parse(text)
    expect(Object.keys(status).sort()).toEqual(['PUSH', 'READ'])
    expect(status.READ.active).toBe(true)
    expect(status.READ.createdAt).toBeTruthy()
    expect(status.READ.lastUsedAt).toBeTruthy()
    expect(status.PUSH).toEqual({ active: false, createdAt: null, lastUsedAt: null })
    expect(text).not.toContain(read)
    expect(text).not.toContain(await hashApiKey(read))
  })

  it('management routes require a session; a bearer token alone is not enough', async () => {
    const read = await issueToken('READ')
    for (const [method, path] of [
      ['GET', '/me/widget-tokens'],
      ['POST', '/me/widget-tokens/READ'],
      ['DELETE', '/me/widget-tokens/READ'],
    ] as const) {
      expect((await req(path, method, undefined, '')).status).toBe(401)
      expect((await req(path, method, undefined, '', { Authorization: `Bearer ${read}` })).status).toBe(401)
    }
  })

  it('rejects unknown scopes with 400 and revokes idempotently with 204', async () => {
    expect((await req('/me/widget-tokens/BOGUS', 'POST')).status).toBe(400)
    expect((await req('/me/widget-tokens/read', 'POST')).status).toBe(400)
    expect((await req('/me/widget-tokens/BOGUS', 'DELETE')).status).toBe(400)

    const read = await issueToken('READ')
    expect((await req('/me/widget-tokens/READ', 'DELETE')).status).toBe(204)
    expect((await req('/me/widget-tokens/READ', 'DELETE')).status).toBe(204)
    expect((await dashboardReq(read)).status).toBe(401)
    const status = await (await req('/me/widget-tokens')).json() as any
    expect(status.READ).toEqual({ active: false, createdAt: null, lastUsedAt: null })
  })

  it('rotation kills the old READ token but leaves PUSH untouched', async () => {
    const read1 = await issueToken('READ')
    const push = await issueToken('PUSH')
    const read2 = await issueToken('READ')
    expect((await dashboardReq(read1)).status).toBe(401)
    expect((await dashboardReq(read2)).status).toBe(200)
    expect((await putAgentReq(push, validAgentBody)).status).toBe(204)
  })

  it('touches last_used_at once and throttles immediate reuse', async () => {
    const read = await issueToken('READ')
    await dashboardJson(read)
    const first = raw.exec("SELECT last_used_at FROM widget_tokens WHERE scope='READ'")[0].values[0][0]
    expect(first).toBeTruthy()
    await dashboardJson(read)
    expect(raw.exec("SELECT last_used_at FROM widget_tokens WHERE scope='READ'")[0].values[0][0]).toBe(first)
  })
})

describe('identical 401s and scope separation', () => {
  it('every auth failure returns the same 401 JSON', async () => {
    const read = await issueToken('READ')
    const push = await issueToken('PUSH')
    const rotatedRead = await issueToken('READ')
    const revokedPush = await issueToken('PUSH')
    await req('/me/widget-tokens/PUSH', 'DELETE')

    const bodies: string[] = []
    const collect = async (res: Response) => {
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toContain('no-store')
      bodies.push(await res.text())
    }
    await collect(await dashboardReq(null)) // no header
    await collect(await dashboardReq('junk')) // malformed
    await collect(await dashboardReq(`hwr_${'A'.repeat(43)}`)) // unknown
    await collect(await dashboardReq(push)) // wrong scope on dashboard
    await collect(await putAgentReq(read, validAgentBody)) // READ cannot write status
    await collect(await putAgentReq(null, validAgentBody))
    await collect(await putAgentReq(revokedPush, validAgentBody)) // revoked
    await collect(await dashboardReq(read)) // rotated away
    // token only in the URL query is never accepted
    await collect(await dashboardReq(null, `?token=${rotatedRead}`))
    expect(rotatedRead).toBeTruthy()

    for (const body of bodies) expect(body).toBe(bodies[0])
    const parsed = JSON.parse(bodies[0]!)
    expect(parsed.error.code).toBe('UNAUTHORIZED')
  })

  it('dashboard sets no-store and never falls through to session auth', async () => {
    const res = await dashboardReq(null)
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toContain('no-store')
  })
})

describe('dashboard itinerary window, visibility and ordering', () => {
  it('uses the KST date (15:30Z is already tomorrow), 7-day window and year rollover', async () => {
    // 2026-12-31T15:30Z == 2027-01-01 00:30 KST: today is 2027-01-01, window ends 2027-01-07.
    await seedTrip('t-dec31', { startDate: '2026-12-31', endDate: '2027-01-02' })
    await seedItem('before-window', 't-dec31', { dayNumber: 1, title: '전날' }) // 2026-12-31
    await seedItem('first-day', 't-dec31', { dayNumber: 2, title: '첫날' }) // 2027-01-01
    await seedTrip('t-jan07', { startDate: '2027-01-07', endDate: '2027-01-07' })
    await seedItem('last-day', 't-jan07', { dayNumber: 1, title: '마지막날' }) // 2027-01-07
    await seedTrip('t-jan08', { startDate: '2027-01-08', endDate: '2027-01-08' })
    await seedItem('after-window', 't-jan08', { dayNumber: 1, title: '범위밖' }) // 2027-01-08

    const items = await loadWidgetItinerary(database(), 'org', {
      now: new Date('2026-12-31T15:30:00.000Z'),
      baseUrl: 'https://example.com/',
    })
    expect(items.map((i) => i.id)).toEqual(['first-day', 'last-day'])
    expect(items[0]).toMatchObject({ date: '2027-01-01', tripId: 't-dec31', url: 'https://example.com/trips/t-dec31/itinerary' })
    expect(items[1].date).toBe('2027-01-07')
  })

  it('orders by date, all-day first, then time, then sortOrder across trips', async () => {
    const start = '2027-01-01'
    await seedTrip('ta', { startDate: start, endDate: start })
    await seedTrip('tb', { startDate: start, endDate: start })
    await seedItem('timed-late', 'ta', { startTime: '10:00', sortOrder: 'a' })
    await seedItem('allday-b', 'tb', { startTime: null, sortOrder: 'b' })
    await seedItem('timed-early-z', 'ta', { startTime: '09:00', sortOrder: 'z' })
    await seedItem('allday-a', 'tb', { startTime: null, sortOrder: 'a' })
    await seedItem('timed-early-a', 'tb', { startTime: '09:00', sortOrder: 'a' })

    const items = await loadWidgetItinerary(database(), 'org', {
      now: new Date('2026-12-31T15:30:00.000Z'),
      baseUrl: 'https://example.com',
    })
    expect(items.map((i) => i.id)).toEqual(['allday-a', 'allday-b', 'timed-early-a', 'timed-early-z', 'timed-late'])
    expect(items[0].startTime).toBeNull()
  })

  it('applies calendar-feed visibility and excludes the memo', async () => {
    await seedTrip('main', { startDate: '2027-01-01', endDate: '2027-01-02' })
    await seedItem('visible', 'main', { title: '공개일정', placeName: '역', memo: '비밀메모XYZ' })
    await seedTrip('cancelled', { startDate: '2027-01-01', endDate: '2027-01-01', status: 'CANCELLED' })
    await seedItem('cancelled-item', 'cancelled', { title: '취소일정' })
    await seedItem('archived-item', 'main', { title: '보관일정', isArchived: 1 })
    await seedItem('unassigned-item', 'main', { title: '미배정일정', dayNumber: null })
    await seedTrip('others', { startDate: '2027-01-01', endDate: '2027-01-01', participant: 'other' })
    await seedItem('other-item', 'others', { title: '남의일정' })

    const items = await loadWidgetItinerary(database(), 'org', {
      now: new Date('2026-12-31T15:30:00.000Z'),
      baseUrl: 'https://example.com',
    })
    expect(items.map((i) => i.title)).toEqual(['공개일정'])
    expect(JSON.stringify(items)).not.toContain('비밀메모XYZ')
    expect(items[0].placeName).toBe('역')

    // the other participant sees their own trip, not the org-only view and vice versa
    const otherItems = await loadWidgetItinerary(database(), 'other', {
      now: new Date('2026-12-31T15:30:00.000Z'),
      baseUrl: 'https://example.com',
    })
    expect(otherItems.map((i) => i.title)).toEqual(['남의일정'])
  })

  it('serves the window relative to the real today through the route', async () => {
    const today = todayInKst(new Date())
    await seedTrip('rt', { startDate: today, endDate: addDays(today, 1) ?? today })
    await seedItem('rt-item', 'rt', { dayNumber: 1, startTime: '23:30', memo: '메모숨김' })
    await seedItem('rt-old', 'rt', { dayNumber: 1, title: '어제일정' })
    await query("UPDATE trip_itinerary_items SET day_number=0 WHERE id='rt-old'")

    const read = await issueToken('READ')
    const body = await dashboardJson(read)
    expect(body.v).toBe(1)
    expect(body.timezone).toBe('Asia/Seoul')
    expect(body.generatedAt).toBeTruthy()
    expect(body.weather).toBeNull()
    expect(body.agents).toBeNull()
    expect(body.itinerary).toHaveLength(1)
    expect(body.itinerary[0]).toMatchObject({
      id: 'rt-item', tripId: 'rt', date: today, startTime: '23:30',
      url: `http://localhost/trips/rt/itinerary`,
    })
    expect(JSON.stringify(body)).not.toContain('메모숨김')
  })
})

describe('agent status PUT and dashboard agents section', () => {
  it('stores the payload with server reported_at and serves it back', async () => {
    const push = await issueToken('PUSH')
    const read = await issueToken('READ')
    const before = Date.now()
    expect((await putAgentReq(push, validAgentBody)).status).toBe(204)
    const body = await dashboardJson(read)
    expect(body.agents.bots).toEqual(validAgentBody.bots)
    expect(body.agents.usage).toEqual(validAgentBody.usage)
    const reported = Date.parse(body.agents.reportedAt)
    expect(reported).toBeGreaterThanOrEqual(before - 1000)
    expect(reported).toBeLessThanOrEqual(Date.now() + 1000)
  })

  it('rejects unknown keys at every level, bad values, and oversize bodies', async () => {
    const push = await issueToken('PUSH')
    const bad = async (body: unknown, rawBody?: string) => {
      expect((await putAgentReq(push, body, rawBody)).status).toBe(400)
    }
    await bad({ ...validAgentBody, extra: 1 })
    await bad({ bots: [{ ...validAgentBody.bots[0], title: 'sneaky' }], usage: [] })
    await bad({ bots: [], usage: [{ provider: 'claude', status: 'OK', windows: [{ kind: 'SESSION', usedPercent: 1, resetsAt: null, note: 'x' }] }] })
    await bad({ bots: [{ name: 'x', state: 'BUSY', activeWorkers: 0 }], usage: [] })
    await bad({ bots: [{ name: 'x'.repeat(41), state: 'IDLE', activeWorkers: 0 }], usage: [] })
    await bad({ bots: [{ name: 'x', state: 'IDLE', activeWorkers: 100 }], usage: [] })
    await bad({ bots: [{ name: 'x', state: 'IDLE', activeWorkers: 0 }], usage: [{ provider: 'openai', status: 'OK', windows: [] }] })
    await bad({ bots: [], usage: [{ provider: 'claude', status: 'OK', windows: [{ kind: 'SESSION', usedPercent: 101, resetsAt: null }] }] })
    await bad({ bots: [], usage: [{ provider: 'claude', status: 'OK', windows: [{ kind: 'SESSION', usedPercent: 1, resetsAt: 'not-a-date' }] }] })
    await bad({ bots: Array.from({ length: 11 }, (_, i) => ({ name: `b${i}`, state: 'IDLE', activeWorkers: 0 })), usage: [] })
    await bad({ bots: [] }) // usage is required
    await bad(null, '{not json')
    // >16 KB on the wire is 413 even when the JSON would also fail validation
    const big = JSON.stringify({ bots: [], usage: [], pad: 'x'.repeat(17000) })
    expect(new TextEncoder().encode(big).length).toBeGreaterThan(16 * 1024)
    expect((await putAgentReq(push, null, big)).status).toBe(413)
  })

  it("isolates agent status per user", async () => {
    const orgPush = await issueToken('PUSH', 's-org')
    const otherPush = await issueToken('PUSH', 's-other')
    const orgRead = await issueToken('READ', 's-org')
    const otherRead = await issueToken('READ', 's-other')
    expect((await putAgentReq(orgPush, validAgentBody)).status).toBe(204)
    expect((await dashboardJson(otherRead)).agents).toBeNull()
    expect((await dashboardJson(orgRead)).agents).not.toBeNull()

    const otherBody = { bots: [{ name: '사서', state: 'IDLE', activeWorkers: 0 }], usage: [] }
    expect((await putAgentReq(otherPush, otherBody)).status).toBe(204)
    expect((await dashboardJson(otherRead)).agents.bots).toEqual(otherBody.bots)
    expect((await dashboardJson(orgRead)).agents.bots).toEqual(validAgentBody.bots)
  })

  it('a corrupt stored payload degrades agents to null instead of failing', async () => {
    const read = await issueToken('READ')
    await query('INSERT INTO agent_status(user_id,payload,reported_at) VALUES(?,?,?)', 'org', '{broken', stamp)
    const res = await dashboardReq(read)
    expect(res.status).toBe(200)
    expect(((await res.json()) as any).agents).toBeNull()
  })

  it('an upsert replaces the previous payload and reported_at', async () => {
    const push = await issueToken('PUSH')
    const read = await issueToken('READ')
    expect((await putAgentReq(push, validAgentBody)).status).toBe(204)
    const second = { bots: [], usage: [{ provider: 'antigravity', status: 'UNAVAILABLE', windows: [] }] }
    expect((await putAgentReq(push, second)).status).toBe(204)
    const rows = raw.exec('SELECT COUNT(*) FROM agent_status')[0].values
    expect(rows[0][0]).toBe(1)
    expect((await dashboardJson(read)).agents.usage).toEqual(second.usage)
  })
})

describe('dashboard lat/lon validation', () => {
  it('requires both coordinates together, finite and in range', async () => {
    const read = await issueToken('READ')
    for (const qs of ['?lat=37.5', '?lon=127', '?lat=91&lon=127', '?lat=-91&lon=127', '?lat=37&lon=181', '?lat=37&lon=-181', '?lat=abc&lon=127', '?lat=&lon=127', '?lat=37&lon=NaN']) {
      const res = await dashboardReq(read, qs)
      expect(res.status, qs).toBe(400)
      expect(((await res.json()) as any).error.code).toBe('VALIDATION_ERROR')
    }
    stubWeatherFetch()
    const ok = await dashboardReq(read, '?lat=90&lon=180')
    expect(ok.status).toBe(200)
    await ok.json()
    expect((await dashboardReq(read, '?lat=-90&lon=-180')).status).toBe(200)
  })
})

describe('weather section', () => {
  it('returns forecast + PM grades, rounded coordinates and a generic user agent', async () => {
    const { calls } = stubWeatherFetch()
    const read = await issueToken('READ')
    const body = await dashboardJson(read, '?lat=37.57&lon=126.98')
    expect(body.weather).toEqual({
      temperatureC: 3.4,
      apparentC: 0.1,
      code: 2,
      isDay: true,
      todayMinC: -4,
      todayMaxC: 5,
      pm10: 41,
      pm25: 18,
      pm10Grade: 'MODERATE',
      pm25Grade: 'MODERATE',
      observedAt: '2026-12-23T00:00:00.000Z',
    })
    expect(calls).toHaveLength(2)
    const joined = calls.map((c) => c.url).join(' ')
    expect(joined).toContain('latitude=37.6')
    expect(joined).toContain('longitude=127.0')
    expect(joined).not.toContain('37.57')
    expect(joined).not.toContain('126.98')
    for (const call of calls) {
      expect(call.headers['User-Agent']).toBeTruthy()
      expect(call.headers['User-Agent']).not.toContain('37.57')
      expect(call.headers['User-Agent']).not.toContain(read)
      expect(JSON.stringify(call.headers)).not.toContain(read)
    }
  })

  it('still returns weather with null PM fields when only air quality fails', async () => {
    stubWeatherFetch({ airStatus: 500 })
    const read = await issueToken('READ')
    const body = await dashboardJson(read, '?lat=37.57&lon=126.98')
    expect(body.weather.temperatureC).toBe(3.4)
    expect(body.weather.pm10).toBeNull()
    expect(body.weather.pm25).toBeNull()
    expect(body.weather.pm10Grade).toBeNull()
    expect(body.weather.pm25Grade).toBeNull()
  })

  it('weather is null (but dashboard still 200) when the forecast fails or is malformed', async () => {
    const read = await issueToken('READ')
    stubWeatherFetch({ forecastStatus: 503 })
    let body = await dashboardJson(read, '?lat=37.57&lon=126.98')
    expect(body.weather).toBeNull()

    stubWeatherFetch({ forecast: { nope: true } })
    body = await dashboardJson(read, '?lat=37.57&lon=126.98')
    expect(body.weather).toBeNull()
  })

  it('a failing fetch degrades weather to null and never fails the dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('upstream down') }))
    const read = await issueToken('READ')
    const push = await issueToken('PUSH')
    expect((await putAgentReq(push, validAgentBody)).status).toBe(204)
    const res = await dashboardReq(read, '?lat=37.57&lon=126.98')
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body.weather).toBeNull()
    expect(body.itinerary).toEqual([])
    expect(body.agents.bots).toEqual(validAgentBody.bots)
  })

  it('caches the combined result per rounded location through the global caches', async () => {
    const fake = new FakeCache()
    installFakeCache(fake)
    const { fetchFn, calls } = stubWeatherFetch()
    const read = await issueToken('READ')
    const first = await dashboardJson(read, '?lat=37.57&lon=126.98')
    // a slightly different precise location rounds to the same cache key
    const second = await dashboardJson(read, '?lat=37.62&lon=127.04')
    expect(second.weather).toEqual(first.weather)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(calls).toHaveLength(2)
    const keys = [...fake.store.keys()]
    expect(keys).toHaveLength(1)
    expect(keys[0]).toContain('37.6/127.0')
    expect(keys[0]).not.toContain('37.57')
    expect(keys[0]).not.toContain(read)
  })

  it('times out a hanging upstream fetch (service level, short timeout)', async () => {
    const hanging = vi.fn(() => new Promise<Response>(() => {}))
    const weather = await loadWidgetWeather({
      lat: 37.57, lon: 126.98, fetchFn: hanging as any, cache: null, timeoutMs: 25,
    })
    expect(weather).toBeNull()
    expect(hanging).toHaveBeenCalledTimes(2)
  })

  it('serves a cached combined result without calling upstream again', async () => {
    const fake = new FakeCache()
    const fetchFn = vi.fn(async (url: any) => {
      const isAir = String(url).includes('air-quality')
      return new Response(JSON.stringify(isAir ? airBody() : forecastBody()), { status: 200 })
    })
    const opts = { lat: 37.57, lon: 126.98, fetchFn: fetchFn as any, cache: fake }
    const first = await loadWidgetWeather(opts)
    const second = await loadWidgetWeather(opts)
    expect(first).not.toBeNull()
    expect(second).toEqual(first)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('ignores cache write failures', async () => {
    const brokenCache = {
      match: async () => undefined,
      put: async () => { throw new Error('cache down') },
    }
    const weather = await loadWidgetWeather({
      lat: 37.57, lon: 126.98,
      fetchFn: (async (url: any) => new Response(
        JSON.stringify(String(url).includes('air-quality') ? airBody() : forecastBody()),
        { status: 200 },
      )) as any,
      cache: brokenCache as any,
    })
    expect(weather?.temperatureC).toBe(3.4)
  })

  it('grade boundaries follow the Korean standard', () => {
    expect(gradePm10(30)).toBe('GOOD')
    expect(gradePm10(31)).toBe('MODERATE')
    expect(gradePm10(80)).toBe('MODERATE')
    expect(gradePm10(81)).toBe('BAD')
    expect(gradePm10(150)).toBe('BAD')
    expect(gradePm10(151)).toBe('VERY_BAD')
    expect(gradePm25(15)).toBe('GOOD')
    expect(gradePm25(16)).toBe('MODERATE')
    expect(gradePm25(35)).toBe('MODERATE')
    expect(gradePm25(36)).toBe('BAD')
    expect(gradePm25(75)).toBe('BAD')
    expect(gradePm25(76)).toBe('VERY_BAD')
    expect(gradePm10(null)).toBeNull()
    expect(gradePm25(null)).toBeNull()
  })

  it('rounds coordinates to 1 decimal and converts Open-Meteo local times to UTC', () => {
    expect(roundTo1Decimal(37.57)).toBe(37.6)
    expect(roundTo1Decimal(126.98)).toBe(127)
    expect(roundTo1Decimal(-0.04)).toBe(0)
    expect(Object.is(roundTo1Decimal(-0.04), -0)).toBe(false)
    expect(openMeteoTimeToUtcIso('2026-12-23T09:00', 32400)).toBe('2026-12-23T00:00:00.000Z')
    expect(openMeteoTimeToUtcIso('2026-12-23T09:00:00+09:00', 32400)).toBe('2026-12-23T00:00:00.000Z')
    expect(openMeteoTimeToUtcIso('garbage', 32400)).toBeNull()
  })

  it('full success through the service returns the documented shape', async () => {
    const weather: WidgetWeather | null = await loadWidgetWeather({
      lat: 37.57, lon: 126.98, cache: null,
      fetchFn: (async (url: any) => new Response(
        JSON.stringify(String(url).includes('air-quality') ? airBody() : forecastBody()),
        { status: 200 },
      )) as any,
      now: new Date(),
    })
    expect(weather).toMatchObject({ temperatureC: 3.4, code: 2, isDay: true, pm10: 41, pm25: 18 })
  })
})
