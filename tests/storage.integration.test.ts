import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  constructor(private readonly raw: SqlDatabase) {}
  prepare(query: string) {
    let params: unknown[] = []
    const execute = <T>(fn: (statement: Statement) => T) => { const stmt = this.raw.prepare(query); try { stmt.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(stmt) } finally { stmt.free() } }
    const rows = () => execute((stmt) => { const result: Record<string, unknown>[] = []; while (stmt.step()) result.push(stmt.getAsObject()); return result })
    return { bind: (...values: unknown[]) => { params = values; return this.prepareBound(query, values) }, all: async () => ({ results: rows(), success: true, meta: { changes: 0 } }), first: async (key?: string) => { const row = rows()[0]; return key ? row?.[key] : row ?? null }, raw: async () => execute((stmt) => { const result: unknown[][] = []; while (stmt.step()) result.push(stmt.get()); return result }), run: async () => { execute((stmt) => { while (stmt.step()) { /* consume */ } }); return { success: true, meta: { changes: this.raw.getRowsModified() } } } }
  }
  private prepareBound(query: string, values: unknown[]) {
    const execute = <T>(fn: (statement: Statement) => T) => { const stmt = this.raw.prepare(query); try { stmt.bind(values as (string | number | null | Uint8Array | boolean)[]); return fn(stmt) } finally { stmt.free() } }
    const rows = () => execute((stmt) => { const result: Record<string, unknown>[] = []; while (stmt.step()) result.push(stmt.getAsObject()); return result })
    return { all: async () => ({ results: rows(), success: true, meta: { changes: 0 } }), first: async (key?: string) => { const row = rows()[0]; return key ? row?.[key] : row ?? null }, raw: async () => execute((stmt) => { const result: unknown[][] = []; while (stmt.step()) result.push(stmt.get()); return result }), run: async () => { execute((stmt) => { while (stmt.step()) { /* consume */ } }); return { success: true, meta: { changes: this.raw.getRowsModified() } } } }
  }
  exec(sql: string) { this.raw.exec(sql) }
}

let env: Env
let raw: SqlDatabase
let fetchSpy: ReturnType<typeof vi.spyOn> | undefined
const timestamp = '2026-12-18T00:00:00.000Z'
const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))
async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function user(id: string, role: string) {
  await query('INSERT INTO users (id,google_sub,email,name,created_at) VALUES (?,?,?,?,?)', id, `g-${id}`, `${id}@example.com`, id, timestamp)
  if (role) await query('INSERT INTO family_members (id,family_id,user_id,role,joined_at) VALUES (?,?,?,?,?)', `m-${id}`, 'fam', id, role, timestamp)
  const sid = `sid-${id}`
  await query('INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES (?,?,?,?)', sid, id, '2099-01-01T00:00:00.000Z', timestamp)
  return sid
}
function request(path: string, options: RequestInit = {}, sid?: string) {
  const headers = new Headers(options.headers); if (sid) headers.set('Cookie', `session=${sid}`)
  return app.request(`http://localhost/api/v1${path}`, { ...options, headers }, env)
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  raw = new SQL.Database(); raw.exec('PRAGMA foreign_keys=ON')
  const d1 = new LocalD1(raw)
  for (const migration of ['0001_share_docs.sql', '0002_family_app.sql', '0003_owner_drive.sql', '0012_trip_kind_tools.sql']) d1.exec(readFileSync(resolve(process.cwd(), 'migrations', migration), 'utf8'))
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret', SESSION_SECRET: 'test-secret', AUTH_MODE: 'mock', DRIVE_MODE: 'mock', TOKEN_ENCRYPTION_KEY: key }
  await query('INSERT INTO families (id,name,type,enabled_features,created_at) VALUES (?,?,?,?,?)', 'fam', 'Test Family', 'GROUP', '[]', timestamp)
})
afterEach(() => { fetchSpy?.mockRestore(); fetchSpy = undefined })

describe('Owner Drive mock integration', () => {
  it('allows only OWNER to start and disconnect storage', async () => {
    fetchSpy = vi.spyOn(globalThis, 'fetch')
    const owner = await user('owner', 'OWNER'), member = await user('member', 'MEMBER'), outsider = await user('outsider', '')
    expect((await request('/families/fam/storage/connect', { method: 'POST' }, member)).status).toBe(403)
    expect((await request('/families/fam/storage/connect', { method: 'POST' }, outsider)).status).toBe(404)
    const start = await request('/families/fam/storage/connect', { method: 'POST' }, owner)
    expect(start.status).toBe(200)
    const { authorizationUrl } = await start.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    const callback = await request(`/storage/google/callback?state=${state}&code=mock-code`, {}, owner)
    expect(callback.status).toBe(200)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect((await request('/families/fam/storage', {}, member)).status).toBe(200)
    expect(await (await request('/families/fam/storage', {}, member)).text()).not.toContain('mock-refresh')
    const encrypted = raw.exec('SELECT encrypted_refresh_token FROM storage_connections')[0].values[0][0] as string
    expect(encrypted.startsWith('v1.')).toBe(true)
    expect(encrypted).not.toContain('mock-refresh')
    expect((await request('/families/fam/storage', { method: 'DELETE' }, member)).status).toBe(403)
    expect((await request('/families/fam/storage', { method: 'DELETE' }, owner)).status).toBe(200)
  })

  it('round-trips member uploads and makes deleted files unavailable', async () => {
    const owner = await user('owner', 'OWNER'), member = await user('member', 'MEMBER')
    const start = await request('/families/fam/storage/connect', { method: 'POST' }, owner)
    const { authorizationUrl } = await start.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    await request(`/storage/google/callback?state=${state}&code=mock-code`, {}, owner)
    const form = new FormData()
    form.set('familyId', 'fam'); form.set('kind', 'booking'); form.set('file', new File([new Uint8Array([5, 6, 7])], 'ticket.pdf', { type: 'application/pdf' }))
    const upload = await request('/files/upload', { method: 'POST', body: form }, member)
    expect(upload.status).toBe(201)
    const { file } = await upload.json() as { file: { id: string } }
    const priorConnectionId = raw.exec('SELECT storage_connection_id FROM files')[0].values[0][0]
    await user('new-owner', 'OWNER')
    const secondStart = await request('/families/fam/storage/connect', { method: 'POST' }, 'sid-new-owner')
    const secondAuthorization = await secondStart.json() as { authorizationUrl: string }
    const secondState = new URL(secondAuthorization.authorizationUrl).searchParams.get('state')!
    await request(`/storage/google/callback?state=${secondState}&code=mock-code`, {}, 'sid-new-owner')
    expect(raw.exec('SELECT storage_connection_id FROM files')[0].values[0][0]).toBe(priorConnectionId)
    const download = await request(`/files/${file.id}`, {}, member)
    expect([...new Uint8Array(await download.arrayBuffer())]).toEqual([5, 6, 7])
    await query('INSERT INTO families (id,name,type,enabled_features,created_at) VALUES (?,?,?,?,?)', 'other-family', 'Other Family', 'GROUP', '[]', timestamp)
    const outsider = await user('outsider', '')
    await query('INSERT INTO family_members (id,family_id,user_id,role,joined_at) VALUES (?,?,?,?,?)', 'm-outsider', 'other-family', 'outsider', 'MEMBER', timestamp)
    expect((await request(`/files/${file.id}`, {}, outsider)).status).toBe(404)
    expect((await request(`/files/${file.id}`, { method: 'DELETE' }, member)).status).toBe(200)
    expect((await request(`/files/${file.id}`, {}, member)).status).toBe(404)
    expect((await request(`/files/${file.id}`, { method: 'DELETE' }, member)).status).toBe(200)
    expect(raw.exec("SELECT name FROM dev_drive_folders WHERE name='bookings'")[0]?.values[0]?.[0]).toBe('bookings')
  })

  it('returns storage errors to members and records owner notifications after disconnect', async () => {
    const owner = await user('owner', 'OWNER'), member = await user('member', 'MEMBER')
    const start = await request('/families/fam/storage/connect', { method: 'POST' }, owner)
    const { authorizationUrl } = await start.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    await request(`/storage/google/callback?state=${state}&code=mock-code`, {}, owner)
    const form = new FormData(); form.set('familyId', 'fam'); form.set('kind', 'expense')
    form.set('file', new File([new Uint8Array([1, 2])], 'receipt.png', { type: 'image/png' }))
    const uploaded = await request('/files/upload', { method: 'POST', body: form }, member)
    expect(uploaded.status).toBe(201)
    const { file } = await uploaded.json() as { file: { id: string } }
    expect((await request('/families/fam/storage', { method: 'DELETE' }, owner)).status).toBe(200)
    const failed = await request(`/files/${file.id}`, {}, member)
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ error: { code: 'STORAGE_UNAVAILABLE' } })
    expect(raw.exec("SELECT COUNT(*) FROM notifications WHERE user_id='owner' AND type='STORAGE_UNAVAILABLE'")[0].values[0][0]).toBe(1)
  })

  it('rejects files that exceed the size or MIME allowlist', async () => {
    const member = await user('member', 'MEMBER')
    const large = new FormData(); large.set('familyId', 'fam'); large.set('kind', 'booking')
    large.set('file', new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' }))
    expect((await request('/files/upload', { method: 'POST', body: large }, member)).status).toBe(413)
    const wrongType = new FormData(); wrongType.set('familyId', 'fam'); wrongType.set('kind', 'booking')
    wrongType.set('file', new File(['not a pdf'], 'script.txt', { type: 'text/plain' }))
    expect((await request('/files/upload', { method: 'POST', body: wrongType }, member)).status).toBe(415)
  })

  it('creates the trips/{tripId}/bookings folder path', async () => {
    const owner = await user('owner', 'OWNER'), member = await user('member', 'MEMBER')
    const start = await request('/families/fam/storage/connect', { method: 'POST' }, owner)
    const { authorizationUrl } = await start.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    await request(`/storage/google/callback?state=${state}&code=mock-code`, {}, owner)
    await query('INSERT INTO trips (id,host_family_id,title,start_date,end_date,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', 'trip-1', 'fam', 'Trip', '2027-01-01', '2027-01-02', 'owner', timestamp, timestamp)
    await query('INSERT INTO trip_participants (id,trip_id,user_id,role,joined_at) VALUES (?,?,?,?,?)', 'participant-1', 'trip-1', 'member', 'MEMBER', timestamp)
    const form = new FormData(); form.set('familyId', 'fam'); form.set('tripId', 'trip-1'); form.set('kind', 'booking')
    form.set('file', new File([new Uint8Array([8])], 'voucher.pdf', { type: 'application/pdf' }))
    expect((await request('/files/upload', { method: 'POST', body: form }, member)).status).toBe(201)
    const folders = raw.exec("SELECT id,parent_id,name FROM dev_drive_folders WHERE name IN ('trips','trip-1','bookings')")
    const byName = Object.fromEntries(folders[0].values.map((row) => [row[2], { id: row[0], parent: row[1] }]))
    expect(byName['trip-1'].parent).toBe(byName.trips.id)
    expect(byName.bookings.parent).toBe(byName['trip-1'].id)
  })
})
