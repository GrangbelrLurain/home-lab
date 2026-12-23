import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  constructor(private readonly raw: SqlDatabase) {}
  exec(sql: string) { this.raw.exec(sql) }
  prepare(query: string) {
    let params: unknown[] = []
    const bind = (...values: unknown[]) => { params = values; return statement() }
    const statement = () => {
      const execute = <T>(fn: (statement: Statement) => T) => { const stmt = this.raw.prepare(query); try { stmt.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(stmt) } finally { stmt.free() } }
      const rows = () => execute((stmt) => { const result: Record<string, unknown>[] = []; while (stmt.step()) result.push(stmt.getAsObject()); return result })
      return { bind, all: async () => ({ results: rows() }), first: async (key?: string) => { const row = rows()[0]; return key ? row?.[key] ?? null : row ?? null }, raw: async () => execute((stmt) => { const result: unknown[][] = []; while (stmt.step()) result.push(stmt.get()); return result }), run: async () => { execute((stmt) => { while (stmt.step()) {} }); return { success: true, meta: { changes: this.raw.getRowsModified() } } } }
    }
    return statement()
  }
}

let env: Env
const stamp = '2026-12-18T00:00:00.000Z'
async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
function request(path: string, options: RequestInit = {}, sid = 'sid-owner') {
  const headers = new Headers(options.headers); headers.set('Cookie', `session=${sid}`)
  return app.request(`http://localhost/api/v1${path}`, { ...options, headers }, env)
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  const raw: SqlDatabase = new SQL.Database(); raw.exec('PRAGMA foreign_keys=ON')
  const d1 = new LocalD1(raw)
  for (const migration of ['0001_share_docs.sql', '0002_family_app.sql', '0003_owner_drive.sql', '0004_trips.sql', '0012_trip_kind_tools.sql']) {
    d1.exec(readFileSync(resolve(process.cwd(), 'migrations', migration), 'utf8'))
  }
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret', SESSION_SECRET: 'test-secret', AUTH_MODE: 'mock', DRIVE_MODE: 'mock', TOKEN_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))) }
  await query("INSERT INTO families (id,name,type,enabled_features,created_at) VALUES ('fam','Family','GROUP','[]',?)", stamp)
  await query("INSERT INTO users (id,google_sub,email,name,created_at) VALUES ('owner','google-owner','owner@example.com','Owner',?)", stamp)
  await query("INSERT INTO family_members (id,family_id,user_id,role,joined_at) VALUES ('member','fam','owner','OWNER',?)", stamp)
  await query("INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES ('sid-owner','owner','2099-01-01T00:00:00.000Z',?)", stamp)
  await query("INSERT INTO trips (id,host_family_id,title,start_date,end_date,created_by,created_at,updated_at) VALUES ('trip','fam','Trip','2027-01-01','2027-01-02','owner',?,?)", stamp, stamp)
  await query("INSERT INTO trip_participants (id,trip_id,user_id,role,joined_at) VALUES ('participant','trip','owner','ORGANIZER',?)", stamp)
})

describe('booking file integration', () => {
  it('returns uploaded voucher files from the booking GET route', async () => {
    const connect = await request('/families/fam/storage/connect', { method: 'POST' })
    const { authorizationUrl } = await connect.json() as { authorizationUrl: string }
    const state = new URL(authorizationUrl).searchParams.get('state')!
    expect((await request(`/storage/google/callback?state=${state}&code=mock-code`)).status).toBe(200)

    const bookingResponse = await request('/trips/trip/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: 'FLIGHT', title: 'Flight' }) })
    const { booking } = await bookingResponse.json() as { booking: { id: string } }
    const form = new FormData()
    form.set('familyId', 'fam'); form.set('tripId', 'trip'); form.set('bookingId', booking.id); form.set('kind', 'booking')
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'voucher.pdf', { type: 'application/pdf' }))
    expect((await request('/files/upload', { method: 'POST', body: form })).status).toBe(201)

    const response = await request('/trips/trip/bookings')
    expect(response.status).toBe(200)
    expect((await response.json() as { bookings: Array<{ id: string; files: Array<{ id: string }> }> }).bookings)
      .toEqual([expect.objectContaining({ id: booking.id, files: [expect.objectContaining({ status: 'ACTIVE' })] })])
  })

  it('M7: trip files are participant-only while family files keep family access', async () => {
    // A family member who is not a trip participant.
    await query("INSERT INTO users (id,google_sub,email,name,created_at) VALUES ('otherfam','google-other','other@example.com','Other',?)", stamp)
    await query("INSERT INTO family_members (id,family_id,user_id,role,joined_at) VALUES ('other-member','fam','otherfam','MEMBER',?)", stamp)
    await query("INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES ('sid-other','otherfam','2099-01-01T00:00:00.000Z',?)", stamp)
    await query("INSERT INTO storage_connections (id,family_id,owner_user_id,provider,encrypted_refresh_token,status) VALUES ('conn','fam','owner','GOOGLE_DRIVE','token','CONNECTED')")
    await query("UPDATE families SET active_storage_connection_id='conn' WHERE id='fam'")
    await query("INSERT INTO trip_bookings (id,trip_id,category,title,version) VALUES ('bk','trip','FLIGHT','Flight',1)")
    await query('INSERT INTO dev_drive_blobs (id,bytes,trashed) VALUES (?,?,0)', 'blob-trip', new Uint8Array([1, 2, 3]))
    await query('INSERT INTO dev_drive_blobs (id,bytes,trashed) VALUES (?,?,0)', 'blob-family', new Uint8Array([4, 5, 6]))
    await query("INSERT INTO files (id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES ('trip-file','conn','blob-trip','owner','trip:booking','trip','x.pdf','application/pdf',1,'ACTIVE',?)", stamp)
    await query("INSERT INTO files (id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES ('booking-file','conn','blob-trip','owner','booking','bk','x.pdf','application/pdf',1,'ACTIVE',?)", stamp)
    await query("INSERT INTO files (id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES ('family-file','conn','blob-family','owner','family:album','fam','x.pdf','application/pdf',1,'ACTIVE',?)", stamp)

    // Non-participant family member: trip files are hidden, family files still readable.
    expect((await request('/files/trip-file', {}, 'sid-other')).status).toBe(404)
    expect((await request('/files/booking-file', {}, 'sid-other')).status).toBe(404)
    expect((await request('/files/family-file', {}, 'sid-other')).status).toBe(200)
    // Participant (owner/ORGANIZER) can still read the trip file.
    expect((await request('/files/trip-file')).status).toBe(200)
    expect((await request('/files/booking-file')).status).toBe(200)
  })
})
