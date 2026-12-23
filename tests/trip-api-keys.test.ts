import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import { db, type Env } from '../src/server/db/client'
import { generateApiKey, hashApiKey, looksLikeApiKey } from '../src/server/services/trip-api-keys/crypto'
import {
  ApiKeyError,
  authenticateApiKey,
  checkRateLimit,
  issueApiKey,
  listApiKeys,
  recordAudit,
  revokeApiKey,
} from '../src/server/services/trip-api-keys/service'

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
const isError = (code: string, status: number) => (e: unknown) => e instanceof ApiKeyError && e.code === code && e.status === status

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
  await query("INSERT INTO trip_participants(id,trip_id,user_id,role,joined_at,version) VALUES('p-member','trip','member','MEMBER',?,1),('p-guest','trip','guest','GUEST',?,1)", stamp, stamp)
})

describe('trip api key service: issue/list/revoke', () => {
  it('ORGANIZER issues a key; only the hash is stored', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: '  CI key  ', scope: 'WRITE', now: t0 })
    expect(issued.name).toBe('CI key')
    expect(looksLikeApiKey(issued.rawKey)).toBe(true)
    expect(issued.keyPrefix).toBe(issued.rawKey.slice(0, 11))
    expect(issued.expiresAt).toBeNull()
    const rows = raw.exec('SELECT id, trip_id, name, key_prefix, key_hash, scope, created_by, expires_at, revoked_at, last_used_at, created_at FROM trip_api_keys')[0].values
    expect(rows).toHaveLength(1)
    const flat = rows.flat()
    expect(flat).not.toContain(issued.rawKey)
    expect(rows[0][4]).toBe(await hashApiKey(issued.rawKey))
    expect(rows[0][4]).not.toBe(issued.rawKey)
    expect(rows[0][3]).toBe(issued.keyPrefix)
  })

  it('rejects MEMBER, GUEST and non-participants; validates name length', async () => {
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'member', name: 'x', scope: 'READ' })).rejects.toSatisfy(isError('FORBIDDEN', 403))
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'guest', name: 'x', scope: 'READ' })).rejects.toSatisfy(isError('FORBIDDEN', 403))
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'other', name: 'x', scope: 'READ' })).rejects.toSatisfy(isError('NOT_FOUND', 404))
    await expect(issueApiKey(database(), { tripId: 'missing', actorUserId: 'org', name: 'x', scope: 'READ' })).rejects.toSatisfy(isError('NOT_FOUND', 404))
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: '   ', scope: 'READ' })).rejects.toSatisfy(isError('VALIDATION_ERROR', 400))
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'a'.repeat(61), scope: 'READ' })).rejects.toSatisfy(isError('VALIDATION_ERROR', 400))
  })

  it('enforces the 10 active-key limit per trip; revoked and expired keys free a slot', async () => {
    for (let i = 0; i < 10; i++) {
      await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: `k${i}`, scope: 'READ', now: t0 })
    }
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'k10', scope: 'READ', now: t0 })).rejects.toSatisfy(isError('KEY_LIMIT_EXCEEDED', 409))
    const keys = await listApiKeys(database(), { tripId: 'trip', actorUserId: 'org' })
    await revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: keys[0].id, now: t0 })
    await expect(issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'k10', scope: 'READ', now: t0 })).resolves.toBeTruthy()

    for (let i = 0; i < 10; i++) {
      await issueApiKey(database(), { tripId: 'trip2', actorUserId: 'org', name: `e${i}`, scope: 'READ', expiresAt: new Date(t0.getTime() + 60000), now: t0 })
    }
    await expect(issueApiKey(database(), { tripId: 'trip2', actorUserId: 'org', name: 'e10', scope: 'READ', now: new Date(t0.getTime() + 120000) })).resolves.toBeTruthy()
  })

  it('list never exposes keyHash and shows revokedAt; revoke is idempotent and organizer-only', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'listed', scope: 'READ', now: t0 })
    const keys = await listApiKeys(database(), { tripId: 'trip', actorUserId: 'org' })
    expect(keys).toHaveLength(1)
    expect(keys[0]).not.toHaveProperty('keyHash')
    expect(JSON.stringify(keys)).not.toContain(await hashApiKey(issued.rawKey))
    expect(keys[0].revokedAt).toBeNull()
    await expect(listApiKeys(database(), { tripId: 'trip', actorUserId: 'member' })).rejects.toSatisfy(isError('FORBIDDEN', 403))

    await revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: issued.id, now: new Date(t0.getTime() + 1000) })
    const firstRevokedAt = raw.exec('SELECT revoked_at FROM trip_api_keys')[0].values[0][0]
    expect(firstRevokedAt).toBe(new Date(t0.getTime() + 1000).toISOString())
    await revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: issued.id, now: new Date(t0.getTime() + 2000) })
    expect(raw.exec('SELECT revoked_at FROM trip_api_keys')[0].values[0][0]).toBe(firstRevokedAt)
    const after = await listApiKeys(database(), { tripId: 'trip', actorUserId: 'org' })
    expect(after[0].revokedAt).toBe(firstRevokedAt)

    await expect(revokeApiKey(database(), { tripId: 'trip', actorUserId: 'member', keyId: issued.id })).rejects.toSatisfy(isError('FORBIDDEN', 403))
    await expect(revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: 'missing' })).rejects.toSatisfy(isError('NOT_FOUND', 404))
    await expect(revokeApiKey(database(), { tripId: 'trip2', actorUserId: 'org', keyId: issued.id })).rejects.toSatisfy(isError('NOT_FOUND', 404))
  })
})

describe('trip api key service: authenticate', () => {
  it('returns context and throttles last_used_at to 5 minutes', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'auth', scope: 'WRITE', now: t0 })
    const ctx = await authenticateApiKey(database(), issued.rawKey, t0)
    expect(ctx).toEqual({ keyId: issued.id, tripId: 'trip', familyId: 'f', scope: 'WRITE', issuerUserId: 'org', issuerRole: 'ORGANIZER' })
    const lastUsed = () => raw.exec('SELECT last_used_at FROM trip_api_keys')[0].values[0][0]
    expect(lastUsed()).toBe(t0.toISOString())
    await authenticateApiKey(database(), issued.rawKey, new Date(t0.getTime() + 4 * 60000))
    expect(lastUsed()).toBe(t0.toISOString())
    await authenticateApiKey(database(), issued.rawKey, new Date(t0.getTime() + 6 * 60000))
    expect(lastUsed()).toBe(new Date(t0.getTime() + 6 * 60000).toISOString())
  })

  it('returns null for malformed keys without touching the DB', async () => {
    const before = d1.prepareCalls
    expect(await authenticateApiKey(database(), 'not-a-key', t0)).toBeNull()
    expect(await authenticateApiKey(database(), `hl_${'a'.repeat(42)}`, t0)).toBeNull()
    expect(d1.prepareCalls).toBe(before)
    const unknown = generateApiKey().rawKey
    expect(await authenticateApiKey(database(), unknown, t0)).toBeNull()
    expect(d1.prepareCalls).toBeGreaterThan(before)
  })

  it('returns null after revoke and after expiry', async () => {
    const revoked = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'r', scope: 'READ', now: t0 })
    expect(await authenticateApiKey(database(), revoked.rawKey, t0)).toBeTruthy()
    await revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: revoked.id, now: t0 })
    expect(await authenticateApiKey(database(), revoked.rawKey, t0)).toBeNull()

    const expiring = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'e', scope: 'READ', expiresAt: new Date(t0.getTime() + 3600000), now: t0 })
    expect(await authenticateApiKey(database(), expiring.rawKey, new Date(t0.getTime() + 3599000))).toBeTruthy()
    expect(await authenticateApiKey(database(), expiring.rawKey, new Date(t0.getTime() + 3600000))).toBeNull()
  })

  it('returns null when the issuer is removed or demoted to GUEST, but not when demoted to MEMBER', async () => {
    const a = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'a', scope: 'READ', now: t0 })
    await query("UPDATE trip_participants SET role='GUEST' WHERE trip_id='trip' AND user_id='org'")
    expect(await authenticateApiKey(database(), a.rawKey, t0)).toBeNull()
    await query("UPDATE trip_participants SET role='MEMBER' WHERE trip_id='trip' AND user_id='org'")
    expect((await authenticateApiKey(database(), a.rawKey, t0))?.issuerRole).toBe('MEMBER')
    await query("DELETE FROM trip_participants WHERE trip_id='trip' AND user_id='org'")
    expect(await authenticateApiKey(database(), a.rawKey, t0)).toBeNull()
  })

  it('isolates keys per trip', async () => {
    const inTrip = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'one', scope: 'READ', now: t0 })
    const inTrip2 = await issueApiKey(database(), { tripId: 'trip2', actorUserId: 'org', name: 'two', scope: 'WRITE', now: t0 })
    expect((await authenticateApiKey(database(), inTrip.rawKey, t0))?.tripId).toBe('trip')
    expect((await authenticateApiKey(database(), inTrip2.rawKey, t0))?.tripId).toBe('trip2')
    await query("DELETE FROM trip_participants WHERE trip_id='trip2' AND user_id='org'")
    expect(await authenticateApiKey(database(), inTrip2.rawKey, t0)).toBeNull()
    expect(await authenticateApiKey(database(), inTrip.rawKey, t0)).toBeTruthy()
    const tripKeys = await listApiKeys(database(), { tripId: 'trip', actorUserId: 'org' })
    expect(tripKeys.map(k => k.id)).toEqual([inTrip.id])
  })
})

describe('trip api key service: rate limit and audit', () => {
  it('allows up to the per-minute limit, then resets next minute', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'rl', scope: 'READ', now: t0 })
    const at = new Date('2026-12-20T00:00:30.000Z')
    expect(await checkRateLimit(database(), issued.id, at, { perMinute: 2 })).toEqual({ ok: true })
    expect(await checkRateLimit(database(), issued.id, at, { perMinute: 2 })).toEqual({ ok: true })
    const blocked = await checkRateLimit(database(), issued.id, at, { perMinute: 2 })
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfterSec).toBe(30)
    expect(await checkRateLimit(database(), issued.id, new Date('2026-12-20T00:01:00.000Z'), { perMinute: 2 })).toEqual({ ok: true })
  })

  it('enforces the per-day limit across minutes', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'rl2', scope: 'READ', now: t0 })
    const opts = { perMinute: 60, perDay: 2 }
    expect((await checkRateLimit(database(), issued.id, new Date('2026-12-20T00:00:10.000Z'), opts)).ok).toBe(true)
    expect((await checkRateLimit(database(), issued.id, new Date('2026-12-20T00:01:10.000Z'), opts)).ok).toBe(true)
    const blocked = await checkRateLimit(database(), issued.id, new Date('2026-12-20T00:02:10.000Z'), opts)
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThan(80000)
  })

  it('records audit entries with the summary truncated to 200 chars', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'audit', scope: 'WRITE', now: t0 })
    await recordAudit(database(), {
      tripId: 'trip', apiKeyId: issued.id, actorUserId: 'org', toolName: 'create_itinerary_item',
      action: 'WRITE', entityType: 'itinerary_item', entityId: 'item-1', status: 'SUCCESS',
      summary: 'x'.repeat(250), createdAt: t0,
    })
    const rows = raw.exec('SELECT api_key_id, actor_user_id, tool_name, action, entity_type, entity_id, status, summary, created_at FROM trip_api_audit_logs')[0].values
    expect(rows).toHaveLength(1)
    expect(rows[0].slice(0, 7)).toEqual([issued.id, 'org', 'create_itinerary_item', 'WRITE', 'itinerary_item', 'item-1', 'SUCCESS'])
    expect(String(rows[0][7])).toHaveLength(200)
    expect(rows[0][8]).toBe(t0.toISOString())
  })
})

describe('trip api key management REST', () => {
  it('requires session auth (401) for all endpoints', async () => {
    expect((await req('/trips/trip/api-keys', 'GET', undefined, '')).status).toBe(401)
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'x', scope: 'READ' }, '')).status).toBe(401)
    expect((await req('/trips/trip/api-keys/some-key', 'DELETE', undefined, '')).status).toBe(401)
  })

  it('GET lists keys for organizers only and never exposes the hash', async () => {
    const issued = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'rest-list', scope: 'READ', now: t0 })
    const ok = await req('/trips/trip/api-keys')
    expect(ok.status).toBe(200)
    const text = await ok.text()
    expect(text).not.toContain('keyHash')
    expect(text).not.toContain(await hashApiKey(issued.rawKey))
    const body = JSON.parse(text) as { keys: { id: string; revokedAt: string | null }[] }
    expect(body.keys.map(k => k.id)).toEqual([issued.id])
    expect((await req('/trips/trip/api-keys', 'GET', undefined, 's-member')).status).toBe(403)
    expect((await req('/trips/trip/api-keys', 'GET', undefined, 's-guest')).status).toBe(403)
    expect((await req('/trips/trip/api-keys', 'GET', undefined, 's-other')).status).toBe(404)
    expect((await req('/trips/missing/api-keys')).status).toBe(404)
  })

  it('POST issues a key (201 with rawKey once), validates input, and enforces roles', async () => {
    const created = await req('/trips/trip/api-keys', 'POST', { name: 'CI', scope: 'WRITE', expiresInDays: 30 })
    expect(created.status).toBe(201)
    const body = await created.json() as { key: { id: string; name: string; scope: string; expiresAt: string | null; revokedAt: string | null }; rawKey: string }
    expect(looksLikeApiKey(body.rawKey)).toBe(true)
    expect(body.key).toMatchObject({ name: 'CI', scope: 'WRITE', revokedAt: null })
    expect(body.key).not.toHaveProperty('keyHash')
    const expiresMs = Date.parse(body.key.expiresAt!)
    expect(expiresMs).toBeGreaterThan(Date.now() + 29 * 86400000)
    expect(expiresMs).toBeLessThan(Date.now() + 31 * 86400000)
    expect((await authenticateApiKey(database(), body.rawKey))?.scope).toBe('WRITE')

    expect((await req('/trips/trip/api-keys', 'POST', { name: '', scope: 'READ' })).status).toBe(400)
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'x', scope: 'ADMIN' })).status).toBe(400)
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'x', scope: 'READ', expiresInDays: 366 })).status).toBe(400)
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'x', scope: 'READ' }, 's-member')).status).toBe(403)
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'x', scope: 'READ' }, 's-other')).status).toBe(404)
  })

  it('POST returns 409 once the trip already has 10 active keys', async () => {
    for (let i = 0; i < 10; i++) {
      await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: `k${i}`, scope: 'READ' })
    }
    expect((await req('/trips/trip/api-keys', 'POST', { name: 'overflow', scope: 'READ' })).status).toBe(409)
  })

  it('DELETE revokes with 204, is idempotent, and requires organizer', async () => {
    const created = await req('/trips/trip/api-keys', 'POST', { name: 'to-revoke', scope: 'READ' })
    const { key, rawKey } = await created.json() as { key: { id: string }; rawKey: string }
    expect((await req(`/trips/trip/api-keys/${key.id}`, 'DELETE', undefined, 's-member')).status).toBe(403)
    expect((await req(`/trips/trip/api-keys/${key.id}`, 'DELETE')).status).toBe(204)
    expect(await authenticateApiKey(database(), rawKey)).toBeNull()
    expect((await req(`/trips/trip/api-keys/${key.id}`, 'DELETE')).status).toBe(204)
    expect((await req('/trips/trip/api-keys/missing', 'DELETE')).status).toBe(404)
    const list = await (await req('/trips/trip/api-keys')).json() as { keys: { id: string; revokedAt: string | null }[] }
    expect(list.keys.find(k => k.id === key.id)?.revokedAt).not.toBeNull()
  })
})
