import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  private batchQueue: Promise<void> = Promise.resolve()
  constructor(private readonly raw: SqlDatabase, private gate?: (query: string) => Promise<void>) {}
  exec(sql: string) { this.raw.exec(sql) }
  setGate(gate?: (query: string) => Promise<void>) { this.gate = gate }
  prepare(query: string) {
    let params: unknown[] = []
    const bind = (...values: unknown[]) => { params = values; return statement() }
    const statement = () => {
      const execute = <T>(fn: (st: Statement) => T) => { const st = this.raw.prepare(query); try { st.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(st) } finally { st.free() } }
      const rows = () => execute(st => { const out: Record<string, unknown>[] = []; while (st.step()) out.push(st.getAsObject()); return out })
      return {
        bind,
        all: async () => { const results = rows(); await this.gate?.(query); return { results, success: true, meta: { changes: 0 } } },
        first: async <T>(key?: string) => { const row = rows()[0]; await this.gate?.(query); return key ? (row?.[key] ?? null) as T : (row ?? null) as T },
        raw: async () => execute(st => { const out: unknown[][] = []; while (st.step()) out.push(st.get()); return out }),
        run: async () => { execute(st => { while (st.step()) {} }); return { success: true, meta: { changes: this.raw.getRowsModified() } } },
      }
    }
    return statement()
  }
  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    const previous = this.batchQueue
    let release!: () => void
    this.batchQueue = new Promise<void>(resolveBatch => { release = resolveBatch })
    await previous
    this.raw.exec('BEGIN')
    try { const out = []; for (const st of statements) out.push(await st.run()); this.raw.exec('COMMIT'); return out }
    catch (error) { this.raw.exec('ROLLBACK'); throw error }
    finally { release() }
  }
}

let env: Env
let raw: SqlDatabase
let local: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expires = '2099-01-01T00:00:00.000Z'
async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function makeUser(id: string, role?: string) {
  await query('INSERT OR IGNORE INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', id, `g-${id}`, `${id}@example.test`, id, stamp)
  await query('INSERT OR IGNORE INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `sid-${id}`, id, expires, stamp)
  if (role) await query('INSERT OR IGNORE INTO family_members(id,family_id,user_id,role,joined_at) VALUES(?,?,?,?,?)', `fm-${id}`, 'fam', id, role, stamp)
  return `sid-${id}`
}
function request(path: string, options: RequestInit = {}, sid = 'sid-owner') {
  const headers = new Headers(options.headers); headers.set('Cookie', `session=${sid}`)
  return app.request(`http://localhost/api/v1${path}`, { ...options, headers }, env)
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
function makeBarrier(match: (query: string) => boolean) {
  let waiting = 0, release!: () => void
  const gate = new Promise<void>(resolveGate => { release = resolveGate })
  return async (query: string) => { if (!match(query)) return; waiting++; if (waiting === 2) release(); await gate }
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  raw = new SQL.Database(); raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0003_owner_drive.sql', '0004_trips.sql', '0012_trip_kind_tools.sql']) local.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  env = { DB: local as unknown as D1Database, GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', SESSION_SECRET: 'test', AUTH_MODE: 'mock', DRIVE_MODE: 'mock', PUSH_MODE: 'mock', TOKEN_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))) }
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('fam','Family','GROUP','[\"trips\"]',?)", stamp)
  for (const id of ['owner', 'member', 'viewer', 'guest', 'other', 'outsider']) await makeUser(id, id === 'owner' ? 'OWNER' : id === 'viewer' ? 'VIEWER' : id === 'member' ? 'MEMBER' : undefined)
  await query("INSERT INTO trips(id,host_family_id,title,start_date,end_date,created_by,created_at,updated_at,status,base_currency,default_exchange_rates,version) VALUES('trip','fam','Trip','2026-12-20','2026-12-23','owner',?,?,'PLANNING','KRW','{}',1)", stamp, stamp)
  await query("INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-owner','trip','owner','fam','ORGANIZER',?,1),('p-member','trip','member','fam','MEMBER',?,1),('p-viewer','trip','viewer','fam','VIEWER',?,1),('p-guest','trip','guest','fam','GUEST',?,1)", stamp, stamp, stamp, stamp)
})
afterEach(() => { local.setGate(undefined); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('cross-review regressions', () => {
  it('H-1: concurrent stale expense PATCH returns 409 and preserves the winning splits', async () => {
    await query("INSERT INTO trip_expenses(id,trip_id,paid_by_user_id,category,title,original_amount,original_currency,exchange_rate,base_amount,pool_covered_amount,spent_at,version) VALUES('expense','trip','owner','FOOD','Initial',100,'KRW',1,100,0,?,1)", stamp)
    await query("INSERT INTO trip_expense_splits(id,expense_id,user_id,share_amount,version) VALUES('split','expense','owner',100,1)")
    local.setGate(makeBarrier(q => q.includes('from \"trip_expenses\"') && q.includes('where \"trip_expenses\".\"id\"')))
    const patch = (title: string, userId: string) => request('/trips/trip/expenses/expense', { ...json({ paidByUserId: 'owner', category: 'FOOD', title, originalAmount: 100, originalCurrency: 'KRW', exchangeRate: 1, baseAmount: 100, poolCoveredAmount: 0, spentAt: stamp, version: 1, splits: [{ userId, shareAmount: 100 }] }), method: 'PATCH' })
    const responses = await Promise.all([patch('Winner', 'owner'), patch('Stale', 'member')])
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    expect(raw.exec("SELECT title FROM trip_expenses WHERE id='expense'")[0].values[0][0]).toBe('Winner')
    expect(raw.exec("SELECT user_id,share_amount FROM trip_expense_splits WHERE expense_id='expense'")[0].values).toEqual([['owner', 100]])
  })

  it('H-2: family VIEWER and trip GUEST cannot delete files', async () => {
    await query("INSERT INTO storage_connections(id,family_id,owner_user_id,provider,encrypted_refresh_token,status) VALUES('conn','fam','owner','GOOGLE_DRIVE','token','CONNECTED')")
    await query("UPDATE families SET active_storage_connection_id='conn' WHERE id='fam'")
    await query("INSERT INTO files(id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES('family-file','conn','d1','owner','family:vault','fam','x.pdf','application/pdf',1,'ACTIVE',?),('booking-file','conn','d2','owner','trip:booking','trip','x.pdf','application/pdf',1,'ACTIVE',?)", stamp, stamp)
    expect((await request('/files/family-file', { method: 'DELETE' }, 'sid-viewer')).status).toBe(403)
    expect((await request('/files/booking-file', { method: 'DELETE' }, 'sid-guest')).status).toBe(403)
    expect(raw.exec("SELECT status FROM files WHERE id IN ('family-file','booking-file') ORDER BY id")[0].values).toEqual([['ACTIVE'], ['ACTIVE']])
  })

  it('H-3: push endpoint ownership cannot be taken over and non-HTTPS URLs are rejected', async () => {
    await query("INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at) VALUES('sub','owner','https://push.example.test/a','p','a',?)", stamp)
    const takeOver = await request('/push/subscriptions', json({ endpoint: 'https://push.example.test/a', p256dh: 'new-p', auth: 'new-a' }), 'sid-member')
    const insecure = await request('/push/subscriptions', json({ endpoint: 'http://push.example.test/b', p256dh: 'p', auth: 'a' }))
    expect([403, 409]).toContain(takeOver.status)
    expect(insecure.status).toBe(400)
    expect(raw.exec("SELECT user_id,p256dh FROM push_subscriptions WHERE id='sub'")[0].values).toEqual([['owner', 'p']])
  })

  it('H-4: concurrent pool spending allows only one request to consume the balance', async () => {
    await query("INSERT INTO trip_pool_contributions(id,trip_id,user_id,source_family_id,original_amount,original_currency,base_amount,version) VALUES('pool','trip','owner','fam',1000,'KRW',1000,1)")
    local.setGate(makeBarrier(q => q.startsWith('SELECT COALESCE(SUM(base_amount),0) total FROM trip_pool_contributions')))
    const body = (title: string) => ({ paidByUserId: 'owner', category: 'FOOD', title, originalAmount: 1000, originalCurrency: 'KRW', exchangeRate: 1, baseAmount: 1000, poolCoveredAmount: 1000, spentAt: stamp, splits: [{ userId: 'owner', shareAmount: 0 }] })
    const results = await Promise.all([request('/trips/trip/expenses', json(body('A'))), request('/trips/trip/expenses', json(body('B')))])
    expect(results.map(r => r.status).sort()).toEqual([201, 400])
    expect(raw.exec("SELECT SUM(pool_covered_amount) FROM trip_expenses WHERE trip_id='trip'")[0].values[0][0]).toBe(1000)
  })

  it('M-1: participants and pool contributions reject a source family unrelated to the trip', async () => {
    await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('other-family','Other','GROUP','[]',?)", stamp)
    await makeUser('other-family-user', 'MEMBER')
    await query("INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES('other-membership','other-family','other-family-user','MEMBER',?)", stamp)
    const participant = await request('/trips/trip/participants', json({ userId: 'other-family-user', sourceFamilyId: 'other-family', role: 'MEMBER' }))
    const pool = await request('/trips/trip/pool', json({ originalAmount: 50, originalCurrency: 'KRW', baseAmount: 50, sourceFamilyId: 'other-family' }))
    expect([400, 403, 404]).toContain(participant.status)
    expect([400, 403, 404]).toContain(pool.status)
    expect(raw.exec("SELECT COUNT(*) FROM trip_participants WHERE user_id='other-family-user'")[0].values[0][0]).toBe(0)
    expect(raw.exec("SELECT COUNT(*) FROM trip_pool_contributions WHERE source_family_id='other-family'")[0].values[0][0]).toBe(0)
  })

  it('M-2: a failed itinerary archive rolls back the trip date update', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await query("INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,title,is_archived,version) VALUES('day4','trip',4,'a','Day four',0,1)")
    raw.exec("CREATE TRIGGER reject_archive BEFORE UPDATE ON trip_itinerary_items BEGIN SELECT RAISE(ABORT,'archive failed'); END")
    const response = await request('/trips/trip', { ...json({ version: 1, endDate: '2026-12-21' }), method: 'PATCH' })
    expect(response.status).toBe(500)
    expect(raw.exec("SELECT end_date,version FROM trips WHERE id='trip'")[0].values[0]).toEqual(['2026-12-23', 1])
  })

  it('M-3: missing Drive files and quota errors do not poison connection status', async () => {
    await query("INSERT INTO storage_connections(id,family_id,owner_user_id,provider,root_folder_id,encrypted_refresh_token,status) VALUES('conn','fam','owner','GOOGLE_DRIVE','root','mock-token','CONNECTED')")
    await query("UPDATE families SET active_storage_connection_id='conn' WHERE id='fam'")
    await query("INSERT INTO files(id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES('missing','conn','gone','owner','family:vault','fam','gone.pdf','application/pdf',1,'ACTIVE',?)", stamp)
    const missing = await request('/files/missing')
    expect(missing.status).toBe(503)
    expect(raw.exec("SELECT status FROM storage_connections WHERE id='conn'")[0].values[0][0]).toBe('CONNECTED')
    const { encryptToken } = await import('../src/server/services/crypto')
    await query('UPDATE storage_connections SET encrypted_refresh_token=? WHERE id=?', await encryptToken('refresh', env.TOKEN_ENCRYPTION_KEY!), 'conn')
    await query("INSERT INTO files(id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES('quota','conn','quota-drive-id','owner','family:vault','fam','quota.pdf','application/pdf',1,'ACTIVE',?)", stamp)
    env.DRIVE_MODE = 'google'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).includes('oauth2.googleapis.com')
      ? new Response(JSON.stringify({ access_token: 'local-test-token' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response('storageQuotaExceeded', { status: 403 })))
    expect((await request('/files/quota')).status).toBe(503)
    expect(raw.exec("SELECT status FROM storage_connections WHERE id='conn'")[0].values[0][0]).toBe('CONNECTED')
  })

  it('M-5: invalid booking times and cancelled trips do not stop other reminders', async () => {
    await query("UPDATE trips SET status='CANCELLED' WHERE id='trip'")
    await query("INSERT INTO trip_bookings(id,trip_id,category,title,start_at,version) VALUES('bad-time','trip','FLIGHT','Broken','not-a-date',1)")
    await query("INSERT INTO trips(id,host_family_id,title,start_date,end_date,created_by,created_at,updated_at,status,base_currency,default_exchange_rates,version) VALUES('valid-trip','fam','Valid','2026-12-20','2026-12-22','owner',?,?,'PLANNING','KRW','{}',1)", stamp, stamp)
    await query("INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('valid-participant','valid-trip','owner','fam','ORGANIZER',?,1)", stamp)
    const { runReminders } = await import('../src/server/services/reminders')
    const result = await runReminders(env, new Date('2026-12-18T23:00:00.000Z'))
    expect(result).toHaveLength(1)
    expect(result[0]).toContain('valid-trip')
  })

  it('L-1: each OAuth state callback is consumed once under concurrent callbacks', async () => {
    const started = await request('/families/fam/storage/connect', { method: 'POST' })
    const { authorizationUrl } = await started.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    local.setGate(makeBarrier(q => q.includes('FROM storage_oauth_states WHERE state=')))
    const callbacks = await Promise.all([request(`/storage/google/callback?state=${state}&code=ok`), request(`/storage/google/callback?state=${state}&code=ok`)])
    expect(callbacks.map(r => r.status).sort()).toEqual([200, 400])
    expect(raw.exec("SELECT COUNT(*) FROM storage_connections WHERE family_id='fam'")[0].values[0][0]).toBe(1)
  })

  it('L-2: file streaming sets nosniff and a safe attachment filename', async () => {
    await query("INSERT INTO storage_connections(id,family_id,owner_user_id,provider,root_folder_id,encrypted_refresh_token,status) VALUES('conn','fam','owner','GOOGLE_DRIVE','root','mock-token','CONNECTED')")
    await query("UPDATE families SET active_storage_connection_id='conn' WHERE id='fam'")
    await query("INSERT INTO dev_drive_blobs(id,bytes,trashed) VALUES('blob',x'0102',0)")
    await query("INSERT INTO files(id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES('file','conn','blob','owner','family:vault','fam','ticket\".pdf','application/pdf',2,'ACTIVE',?)", stamp)
    const response = await request('/files/file')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(response.headers.get('content-disposition')).toContain('filename="ticket_.pdf"')
    expect(response.status).toBe(200)
  })

  it('L-4: rejects infinite exchange rates and preserves the current guest split policy', async () => {
    const body = { paidByUserId: 'owner', category: 'FOOD', title: 'Meal', originalAmount: 100, originalCurrency: 'KRW', exchangeRate: Number.POSITIVE_INFINITY, baseAmount: 100, poolCoveredAmount: 0, spentAt: stamp }
    expect((await request('/trips/trip/expenses', json(body))).status).toBe(400)
    const allowed = await request('/trips/trip/expenses', json({ ...body, exchangeRate: 1 }))
    expect(allowed.status).toBe(201)
    const expense = (await allowed.json() as { expense: { splits: Array<{ userId: string }> } }).expense
    expect(expense.splits.map(s => s.userId)).toContain('guest')
  })
})
