import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  constructor(private readonly raw: SqlDatabase) {}
  exec(sql: string) { this.raw.exec(sql) }
  prepare(query: string) {
    const statement = (params: unknown[]) => {
      const execute = <T>(fn: (statement: Statement) => T) => { const stmt = this.raw.prepare(query); try { stmt.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(stmt) } finally { stmt.free() } }
      const rows = () => execute((stmt) => { const result: Record<string, unknown>[] = []; while (stmt.step()) result.push(stmt.getAsObject()); return result })
      return {
        bind: (...values: unknown[]) => statement(values),
        all: async () => ({ results: rows(), success: true, meta: { changes: 0 } }),
        first: async (key?: string) => { const row = rows()[0]; return key ? row?.[key] ?? null : row ?? null },
        raw: async () => execute((stmt) => { const result: unknown[][] = []; while (stmt.step()) result.push(stmt.get()); return result }),
        run: async () => { execute((stmt) => { while (stmt.step()) { /* consume */ } }); return { success: true, meta: { changes: this.raw.getRowsModified() } } },
      }
    }
    return statement([])
  }
}

const LOGIN_REDIRECT_URI = 'https://login.example/api/v1/auth/google/callback'
const CALLBACK = '/storage/google/callback'
const timestamp = '2026-12-18T00:00:00.000Z'
const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))
let env: Env
let raw: SqlDatabase
let fetchSpy: ReturnType<typeof vi.spyOn> | undefined

async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function user(id: string, role: string, familyId = 'fam') {
  await query('INSERT INTO users (id,google_sub,email,name,created_at) VALUES (?,?,?,?,?)', id, `g-${id}`, `${id}@example.com`, id, timestamp)
  if (role) await query('INSERT INTO family_members (id,family_id,user_id,role,joined_at) VALUES (?,?,?,?,?)', `m-${id}`, familyId, id, role, timestamp)
  await query('INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES (?,?,?,?)', `sid-${id}`, id, '2099-01-01T00:00:00.000Z', timestamp)
  return `sid-${id}`
}
function request(path: string, options: RequestInit = {}, sid?: string) {
  const headers = new Headers(options.headers); if (sid) headers.set('Cookie', `session=${sid}`)
  return app.request(`http://localhost/api/v1${path}`, { ...options, headers }, env)
}
const html = { headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'manual' as const }
async function startConnect(sid: string, familyId = 'fam') {
  const response = await request(`/families/${familyId}/storage/connect`, { method: 'POST' }, sid)
  expect(response.status).toBe(200)
  const { authorizationUrl } = await response.json() as { authorizationUrl: string }
  const url = new URL(authorizationUrl)
  return { url, state: url.searchParams.get('state')! }
}
const stateRows = () => raw.exec('SELECT COUNT(*) FROM storage_oauth_states')[0].values[0][0]
const connectionRows = () => raw.exec('SELECT COUNT(*) FROM storage_connections')[0].values[0][0]

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  raw = new SQL.Database(); raw.exec('PRAGMA foreign_keys=ON')
  const d1 = new LocalD1(raw)
  for (const migration of ['0001_share_docs.sql', '0002_family_app.sql', '0003_owner_drive.sql']) d1.exec(readFileSync(resolve(process.cwd(), 'migrations', migration), 'utf8'))
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret', SESSION_SECRET: 'test-secret', AUTH_MODE: 'mock', DRIVE_MODE: 'mock', TOKEN_ENCRYPTION_KEY: key }
  await query('INSERT INTO families (id,name,type,enabled_features,created_at) VALUES (?,?,?,?,?)', 'fam', 'Test Family', 'GROUP', '[]', timestamp)
})
afterEach(() => { fetchSpy?.mockRestore(); fetchSpy = undefined })

describe('fixed Google Drive OAuth callback', () => {
  it('uses the fixed redirect_uri for authorization and code exchange even when GOOGLE_REDIRECT_URI is set', async () => {
    env.AUTH_MODE = 'google'; env.GOOGLE_REDIRECT_URI = LOGIN_REDIRECT_URI
    const owner = await user('owner', 'OWNER')
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ refresh_token: 'refresh', access_token: 'access' }))
    const { url, state } = await startConnect(owner)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost/api/v1/storage/google/callback')
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file')
    const response = await request(`${CALLBACK}?state=${state}&code=real-code`, {}, owner)
    expect(response.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [tokenUrl, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token')
    expect((init.body as URLSearchParams).get('redirect_uri')).toBe('http://localhost/api/v1/storage/google/callback')
    expect((init.body as URLSearchParams).get('code')).toBe('real-code')
  })

  it('connects Drive from the fixed callback without the family id in the URL (JSON)', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    const response = await request(`${CALLBACK}?state=${state}&code=mock-code`, {}, owner)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ status: 'CONNECTED' })
    expect(raw.exec("SELECT family_id,owner_user_id,status FROM storage_connections")[0].values).toEqual([['fam', 'owner', 'CONNECTED']])
    expect(raw.exec("SELECT active_storage_connection_id IS NOT NULL FROM families WHERE id='fam'")[0].values[0][0]).toBe(1)
    expect(stateRows()).toBe(0)
  })

  it('redirects a browser to the family storage page on success', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    const response = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, owner)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/families/fam/settings/storage')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(connectionRows()).toBe(1)
  })

  it('rejects an unknown state: JSON 400, browser redirect to / with a fixed code', async () => {
    const owner = await user('owner', 'OWNER')
    const json = await request(`${CALLBACK}?state=nope&code=mock-code`, {}, owner)
    expect(json.status).toBe(400)
    expect(json.headers.get('Cache-Control')).toBe('no-store')
    expect(await json.json()).toMatchObject({ error: { code: 'OAUTH_STATE_INVALID' } })
    const browser = await request(`${CALLBACK}?state=nope&code=mock-code`, html, owner)
    expect(browser.status).toBe(302)
    expect(browser.headers.get('Location')).toBe('/?error=OAUTH_STATE_INVALID')
    expect(browser.headers.get('Cache-Control')).toBe('no-store')
    const missing = await request(`${CALLBACK}?code=mock-code`, html, owner)
    expect(missing.headers.get('Location')).toBe('/?error=OAUTH_STATE_INVALID')
    expect(connectionRows()).toBe(0)
  })

  it('rejects an expired state and does not connect', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    await query('UPDATE storage_oauth_states SET expires_at=? WHERE state=?', '2000-01-01T00:00:00.000Z', state)
    const response = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, owner)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/?error=OAUTH_STATE_INVALID')
    expect(connectionRows()).toBe(0)
  })

  it('treats a state as single use', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    expect((await request(`${CALLBACK}?state=${state}&code=mock-code`, {}, owner)).status).toBe(200)
    const replay = await request(`${CALLBACK}?state=${state}&code=mock-code`, {}, owner)
    expect(replay.status).toBe(400)
    expect(await replay.json()).toMatchObject({ error: { code: 'OAUTH_STATE_INVALID' } })
    const replayBrowser = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, owner)
    expect(replayBrowser.headers.get('Location')).toBe('/?error=OAUTH_STATE_INVALID')
    expect(connectionRows()).toBe(1)
  })

  it('does not accept or consume a state that belongs to another user', async () => {
    const owner = await user('owner', 'OWNER')
    await query('INSERT INTO families (id,name,type,enabled_features,created_at) VALUES (?,?,?,?,?)', 'other', 'Other', 'GROUP', '[]', timestamp)
    const otherOwner = await user('other-owner', 'OWNER', 'other')
    const { state } = await startConnect(owner)
    const stolen = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, otherOwner)
    expect(stolen.status).toBe(302)
    // The family must not be revealed to a user who does not own the state.
    expect(stolen.headers.get('Location')).toBe('/?error=OAUTH_STATE_INVALID')
    expect(connectionRows()).toBe(0)
    expect(stateRows()).toBe(1)
    expect((await request(`${CALLBACK}?state=${state}&code=mock-code`, {}, owner)).status).toBe(200)
  })

  it('re-checks OWNER at callback time', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    await query("UPDATE family_members SET role='MEMBER' WHERE user_id='owner'")
    const browser = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, owner)
    expect(browser.status).toBe(302)
    expect(browser.headers.get('Location')).toBe('/families/fam/settings/storage?error=FORBIDDEN')
    expect(connectionRows()).toBe(0)
    expect(stateRows()).toBe(0)
    await query("UPDATE family_members SET role='OWNER' WHERE user_id='owner'")
    const second = await startConnect(owner)
    await query('DELETE FROM family_members WHERE user_id=?', 'owner')
    const json = await request(`${CALLBACK}?state=${second.state}&code=mock-code`, {}, owner)
    expect(json.status).toBe(403)
    expect(await json.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
    expect(connectionRows()).toBe(0)
  })

  it('handles consent denied without calling Google and never echoes query input', async () => {
    fetchSpy = vi.spyOn(globalThis, 'fetch')
    const owner = await user('owner', 'OWNER')
    const first = await startConnect(owner)
    const browser = await request(`${CALLBACK}?state=${first.state}&error=${encodeURIComponent('<script>alert(1)</script>')}`, html, owner)
    expect(browser.status).toBe(302)
    expect(browser.headers.get('Location')).toBe('/families/fam/settings/storage?error=ACCESS_DENIED')
    expect(browser.headers.get('Cache-Control')).toBe('no-store')
    expect(stateRows()).toBe(0)
    const second = await startConnect(owner)
    const json = await request(`${CALLBACK}?state=${second.state}&error=access_denied`, {}, owner)
    expect(json.status).toBe(400)
    expect(await json.json()).toMatchObject({ error: { code: 'ACCESS_DENIED' } })
    expect(connectionRows()).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('reports a missing authorization code', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    const response = await request(`${CALLBACK}?state=${state}`, html, owner)
    expect(response.headers.get('Location')).toBe('/families/fam/settings/storage?error=OAUTH_CODE_MISSING')
  })

  it('reports an exchange failure with a fixed code', async () => {
    env.AUTH_MODE = 'google'
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 400 }))
    const response = await request(`${CALLBACK}?state=${state}&code=bad`, html, owner)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/families/fam/settings/storage?error=STORAGE_CONNECT_FAILED')
    expect(connectionRows()).toBe(0)
  })

  it('serves JSON for non-HTML clients and redirects only for text/html', async () => {
    const owner = await user('owner', 'OWNER')
    const jsonStart = await startConnect(owner)
    const withJson = await request(`${CALLBACK}?state=${jsonStart.state}&code=mock-code`, { headers: { Accept: 'application/json' } }, owner)
    expect(withJson.status).toBe(200)
    expect(withJson.headers.get('Content-Type')).toContain('application/json')
    const htmlStart = await startConnect(owner)
    expect((await request(`${CALLBACK}?state=${htmlStart.state}&code=mock-code`, html, owner)).status).toBe(302)
  })

  it('requires a signed-in user', async () => {
    expect((await request(`${CALLBACK}?state=x&code=y`)).status).toBe(401)
  })

  it('sends a logged-out or expired-session browser to /login with no-store, and keeps JSON 401 for other clients', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    await query("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?", owner)
    await user('fresh', 'MEMBER')
    for (const sid of [undefined, owner, 'unknown-session']) {
      const browser = await request(`${CALLBACK}?state=${state}&code=mock-code`, html, sid)
      expect(browser.status).toBe(302)
      expect(browser.headers.get('Location')).toBe('/login')
      expect(browser.headers.get('Cache-Control')).toBe('no-store')
      const json = await request(`${CALLBACK}?state=${state}&code=mock-code`, {}, sid)
      expect(json.status).toBe(401)
      expect(json.headers.get('Cache-Control')).toBe('no-store')
      expect(await json.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
    }
    // The pending state is untouched, and no connection was made.
    expect(stateRows()).toBe(1)
    expect(connectionRows()).toBe(0)
  })

  it('does not turn 401 into a redirect on any other route', async () => {
    const response = await request('/families/fam/storage', html)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
    expect((await request('/storage/google/other', html)).status).toBe(401)
  })

  it('removes the old per-family callback route', async () => {
    const owner = await user('owner', 'OWNER')
    const { state } = await startConnect(owner)
    expect((await request(`/families/fam/storage/callback?state=${state}&code=mock-code`, {}, owner)).status).toBe(404)
    expect(connectionRows()).toBe(0)
  })
})
