import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  constructor(private readonly sql: SqlJsStatic, private readonly raw: SqlDatabase) {}
  prepare(query: string) {
    let params: unknown[] = []
    const execute = (fn: (statement: Statement) => unknown) => {
      const statement = this.raw.prepare(query)
      try { statement.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(statement) } finally { statement.free() }
    }
    const result = () => execute((statement) => {
      const results: Record<string, unknown>[] = []
      while (statement.step()) results.push(statement.getAsObject())
      return results
    }) as Record<string, unknown>[]
    return {
      bind: (...values: unknown[]) => { params = values; return this.prepareBound(query, values) },
      all: async () => ({ results: result(), success: true, meta: { changes: this.raw.getRowsModified(), duration: 0 } }),
      first: async (column?: string) => { const row = result()[0]; return column ? row?.[column] : row ?? null },
      run: async () => { execute((statement) => { while (statement.step()) { /* consume RETURNING rows */ } }); return { success: true, meta: { changes: this.raw.getRowsModified(), last_row_id: this.raw.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0] ?? 0, duration: 0 } } },
      raw: async () => execute((statement) => { const rows: unknown[][] = []; while (statement.step()) rows.push(statement.get()); return rows }),
    }
  }
  private prepareBound(query: string, values: unknown[]) {
    const raw = this.raw
    const execute = <T>(fn: (statement: Statement) => T) => { const statement = raw.prepare(query); try { statement.bind(values as (string | number | null | Uint8Array | boolean)[]); return fn(statement) } finally { statement.free() } }
    const collect = () => execute((statement) => { const rows: Record<string, unknown>[] = []; while (statement.step()) rows.push(statement.getAsObject()); return rows })
    return {
      all: async () => ({ results: collect(), success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }),
      first: async (column?: string) => { const row = collect()[0]; return column ? row?.[column] : row ?? null },
      run: async () => { execute((statement) => { while (statement.step()) { /* consume RETURNING rows */ } }); return { success: true, meta: { changes: raw.getRowsModified(), last_row_id: raw.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0] ?? 0, duration: 0 } } },
      raw: async () => execute((statement) => { const rows: unknown[][] = []; while (statement.step()) rows.push(statement.get()); return rows }),
    }
  }
  async batch(statements: ReturnType<LocalD1['prepare']>[]) {
    this.raw.exec('BEGIN')
    try {
      const results = []
      for (const statement of statements) results.push(await statement.run())
      this.raw.exec('COMMIT')
      return results
    } catch (error) {
      this.raw.exec('ROLLBACK')
      throw error
    }
  }
  exec(sql: string) { this.raw.exec(sql); return { count: 0, duration: 0 } }
  async dump() { return this.raw.export() }
}

let env: Env
let raw: SqlDatabase
let id = 0
let oauthProfile = { sub: 'new-google-sub', email: 'new@example.com', name: 'New User' }
const uid = () => `id-${++id}`
const at = '2026-12-20T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
async function query(sql: string, ...values: unknown[]) { return env.DB.prepare(sql).bind(...values).run() }
async function seedUser(userId: string, email = `${userId}@example.com`) {
  await query('INSERT INTO users (id, google_sub, email, name, avatar_url, created_at) VALUES (?, ?, ?, ?, NULL, ?)', userId, `google-${userId}`, email, userId, at)
}
async function seedFamily(familyId: string, name = familyId) {
  await query('INSERT INTO families (id, name, type, enabled_features, created_at) VALUES (?, ?, ?, ?, ?)', familyId, name, 'GROUP', '[]', at)
}
async function member(familyId: string, userId: string, role: string) {
  await query('INSERT INTO family_members (id, family_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)', uid(), familyId, userId, role, at)
}
async function session(userId: string, expiresAt = expiry) {
  const sid = uid(); await query('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', sid, userId, expiresAt, at); return sid
}
function request(path: string, options: RequestInit = {}, sid?: string) {
  const headers = new Headers(options.headers)
  if (sid) headers.set('Cookie', `session=${sid}`)
  return app.request(`http://localhost/api/v1${path}`, { ...options, headers }, env)
}
async function invite(targetId: string, token: string, opts: { maxUses?: number | null; expiresAt?: string | null; revokedAt?: string | null; targetType?: string; role?: string } = {}) {
  await query("INSERT OR IGNORE INTO users (id, google_sub, email, name, avatar_url, created_at) VALUES ('owner', 'google-owner', 'owner@example.com', 'owner', NULL, ?)", at)
  await query('INSERT INTO invites (id, token, target_type, target_id, assigned_role, created_by, expires_at, max_uses, used_count, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)', uid(), token, opts.targetType ?? 'FAMILY', targetId, opts.role ?? 'MEMBER', 'owner', opts.expiresAt ?? null, opts.maxUses ?? null, opts.revokedAt ?? null)
}

beforeEach(async () => {
  id = 0
  oauthProfile = { sub: 'new-google-sub', email: 'new@example.com', name: 'New User' }
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys = ON')
  const d1 = new LocalD1(SQL, raw)
  for (const migration of ['0001_share_docs.sql', '0002_family_app.sql']) d1.exec(readFileSync(resolve(process.cwd(), 'migrations', migration), 'utf8'))
  env = {
    DB: d1 as unknown as D1Database,
    GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', SESSION_SECRET: 'test-session-secret',
    GOOGLE_OAUTH_CLIENT: {
      authorizationUrl: ({ state, verifier, redirectUri }) => new URL(`https://accounts.google.test/auth?state=${state}&challenge=${verifier}&redirect_uri=${encodeURIComponent(redirectUri)}`),
      exchange: async () => oauthProfile,
    },
  }
})

describe('Hono API + local D1 integration', () => {
  it('a1: rejects unauthenticated requests with 401', async () => {
    const response = await request('/families')
    expect(response.status).toBe(401)
  })
  it('a2: rejects expired sessions with 401', async () => {
    await seedUser('user'); const sid = await session('user', '2000-01-01T00:00:00.000Z')
    expect((await request('/families', {}, sid)).status).toBe(401)
  })
  it('b1: hides family existence from non-members with 404', async () => {
    await seedUser('outsider'); await seedFamily('private-family'); const sid = await session('outsider')
    expect((await request('/families/private-family', {}, sid)).status).toBe(404)
  })
  it('b2: blocks VIEWER writes with 403', async () => {
    await seedUser('viewer'); await seedFamily('family'); await member('family', 'viewer', 'VIEWER'); const sid = await session('viewer')
    const response = await request('/families/family', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Changed', version: 1 }) }, sid)
    expect(response.status).toBe(403)
  })
  it('c: family OWNER access does not inherit across related family scopes', async () => {
    await seedUser('parent-owner'); await seedUser('child-owner'); await seedUser('outsider')
    await seedFamily('parent'); await seedFamily('child'); await query('INSERT INTO family_relations (parent_family_id, child_family_id) VALUES (?, ?)', 'parent', 'child')
    await member('parent', 'parent-owner', 'OWNER'); await member('child', 'child-owner', 'OWNER')
    const parentSid = await session('parent-owner'), childSid = await session('child-owner'), outsiderSid = await session('outsider')
    expect((await request('/families/child', {}, parentSid)).status).toBe(404)
    expect((await request('/families/parent', {}, childSid)).status).toBe(404)
    expect((await request('/families/parent', {}, outsiderSid)).status).toBe(404)
  })
  it('d: concurrent max_uses=1 accept requests allow exactly one success', async () => {
    await seedUser('joiner'); await seedFamily('family'); const sid = await session('joiner'); await invite('family', 'single-use', { maxUses: 1 })
    const responses = await Promise.all([request('/invites/single-use/accept', { method: 'POST' }, sid), request('/invites/single-use/accept', { method: 'POST' }, sid)])
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
    const row = raw.exec("SELECT used_count FROM invites WHERE token='single-use'")[0].values[0][0]
    expect(row).toBe(1)
    expect(raw.exec("SELECT COUNT(*) FROM family_members WHERE family_id='family' AND user_id='joiner'")[0].values[0][0]).toBe(1)
  })
  it('e: rejects expired and revoked invitation tokens', async () => {
    await seedUser('joiner'); await seedFamily('family'); const sid = await session('joiner')
    await invite('family', 'expired', { expiresAt: '2000-01-01T00:00:00.000Z' }); await invite('family', 'revoked', { revokedAt: at })
    expect((await request('/invites/expired/accept', { method: 'POST' }, sid)).status).toBe(409)
    expect((await request('/invites/revoked/accept', { method: 'POST' }, sid)).status).toBe(409)
  })
  it('f: prevents demoting or removing the last OWNER', async () => {
    await seedUser('owner'); await seedFamily('family'); await member('family', 'owner', 'OWNER'); const sid = await session('owner')
    const demote = await request('/families/family/members/owner', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'MEMBER' }) }, sid)
    const remove = await request('/families/family/members/owner', { method: 'DELETE' }, sid)
    expect(demote.status).toBe(409); expect(remove.status).toBe(409)
  })
  it('g: returns 409 when family settings version is stale', async () => {
    await seedUser('owner'); await seedFamily('family'); await member('family', 'owner', 'OWNER'); const sid = await session('owner')
    const response = await request('/families/family', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Stale', version: 99 }) }, sid)
    expect(response.status).toBe(409)
  })
  it('h: rejects a new Google account login when no invitation token was provided', async () => {
    const state = 'oauth-state', verifier = 'pkce-verifier'
    const response = await request(`/auth/google/callback?state=${state}&code=google-code`, { headers: { Cookie: `oauth_state=${state}; oauth_verifier=${verifier}` } })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: 'INVITE_REQUIRED' } })
    expect(raw.exec("SELECT COUNT(*) FROM users WHERE google_sub='new-google-sub'")[0].values[0][0]).toBe(0)
  })
  it('i: invite preview exposes only family name and role', async () => {
    await seedUser('owner', 'private-owner@example.com'); await seedFamily('family', 'Private Family'); await member('family', 'owner', 'OWNER')
    await invite('family', 'preview-token'); const response = await request('/invites/preview-token')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ familyName: 'Private Family', role: 'MEMBER' })
  })
  it('j: a single-use OAuth invite creates exactly one user and membership', async () => {
    await seedUser('issuer'); await seedFamily('family'); await invite('family', 'oauth-single', { maxUses: 1 })
    const callback = (sub: string) => {
      oauthProfile = { sub, email: `${sub}@example.com`, name: sub }
      return request('/auth/google/callback?state=s&code=c', { headers: { Cookie: 'oauth_state=s; oauth_verifier=v; oauth_invite=oauth-single' } })
    }
    expect((await callback('oauth-a')).status).toBe(302)
    expect((await callback('oauth-b')).status).toBe(403)
    expect(raw.exec("SELECT used_count FROM invites WHERE token='oauth-single'")[0].values[0][0]).toBe(1)
    expect(raw.exec("SELECT COUNT(*) FROM family_members WHERE family_id='family'")[0].values[0][0]).toBe(1)
  })
  it('k: OAuth batch failure for a missing family rolls the invite use back', async () => {
    await seedUser('issuer'); await invite('missing-family', 'oauth-broken', { maxUses: 1 })
    const response = await request('/auth/google/callback?state=s&code=c', { headers: { Cookie: 'oauth_state=s; oauth_verifier=v; oauth_invite=oauth-broken' } })
    expect(response.status).toBe(409)
    expect(raw.exec("SELECT used_count FROM invites WHERE token='oauth-broken'")[0].values[0][0]).toBe(0)
  })
  it('l: an existing member accepting an invite does not consume a use', async () => {
    await seedUser('joiner'); await seedFamily('family'); await member('family', 'joiner', 'VIEWER'); await invite('family', 'already-member', { maxUses: 1 })
    const sid = await session('joiner')
    expect((await request('/invites/already-member/accept', { method: 'POST' }, sid)).status).toBe(200)
    expect(raw.exec("SELECT used_count FROM invites WHERE token='already-member'")[0].values[0][0]).toBe(0)
    expect(raw.exec("SELECT role FROM family_members WHERE family_id='family' AND user_id='joiner'")[0].values[0][0]).toBe('VIEWER')
  })
  it('m: invalid member role JSON returns the standard validation error', async () => {
    await seedUser('owner'); await seedFamily('family'); await member('family', 'owner', 'OWNER'); const sid = await session('owner')
    for (const body of ['', '{']) {
      const response = await request('/families/family/members/owner', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body }, sid)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } })
    }
  })
  it('n: malformed percent encoding in a session cookie returns 401', async () => {
    expect((await request('/families', { headers: { Cookie: 'session=%ZZ' } })).status).toBe(401)
  })
  it('o: login callback, auth me and logout create and delete the session', async () => {
    await seedUser('known', 'known@example.com')
    oauthProfile = { sub: 'google-known', email: 'known@example.com', name: 'Known' }
    const callback = await request('/auth/google/callback?state=s&code=c', { headers: { Cookie: 'oauth_state=s; oauth_verifier=v' } })
    expect(callback.status).toBe(302)
    const sid = (callback.headers.get('Set-Cookie') || '').match(/session=([^;]+)/)?.[1]
    expect(sid).toBeTruthy()
    expect((await request('/auth/me', {}, sid)).status).toBe(200)
    expect((await request('/auth/logout', { method: 'POST' }, sid)).status).toBe(200)
    expect((await request('/auth/me', {}, sid)).status).toBe(401)
  })
  it('p: simultaneous owner demotions leave at least one owner', async () => {
    await seedUser('owner-a'); await seedUser('owner-b'); await seedFamily('family')
    await member('family', 'owner-a', 'OWNER'); await member('family', 'owner-b', 'OWNER')
    const sidA = await session('owner-a'), sidB = await session('owner-b')
    await Promise.all([
      request('/families/family/members/owner-a', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'MEMBER' }) }, sidA),
      request('/families/family/members/owner-b', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'MEMBER' }) }, sidB),
    ])
    expect(raw.exec("SELECT COUNT(*) FROM family_members WHERE family_id='family' AND role='OWNER'")[0].values[0][0]).toBeGreaterThanOrEqual(1)
  })
  it('q: only owners can issue invites and a revoked invite cannot be revoked again', async () => {
    await seedUser('owner'); await seedUser('member'); await seedFamily('family')
    await member('family', 'owner', 'OWNER'); await member('family', 'member', 'MEMBER')
    const ownerSid = await session('owner'), memberSid = await session('member')
    const body = JSON.stringify({ targetType: 'FAMILY', targetId: 'family', assignedRole: 'MEMBER', expiresAt: null, maxUses: 1 })
    expect((await request('/families/family/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, memberSid)).status).toBe(403)
    const created = await request('/families/family/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, ownerSid)
    expect(created.status).toBe(201)
    const payload = await created.json() as { invite: { id: string } }
    expect((await request(`/families/family/invites/${payload.invite.id}`, { method: 'DELETE' }, ownerSid)).status).toBe(200)
    expect((await request(`/families/family/invites/${payload.invite.id}`, { method: 'DELETE' }, ownerSid)).status).toBe(409)
  })
  it('r: family members cannot change their own or another member role', async () => {
    await seedUser('member'); await seedUser('other'); await seedFamily('family')
    await member('family', 'member', 'MEMBER'); await member('family', 'other', 'VIEWER')
    const sid = await session('member')
    for (const target of ['member', 'other']) {
      const response = await request(`/families/family/members/${target}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'OWNER' }) }, sid)
      expect(response.status).toBe(403)
    }
  })
  it('s: /auth/google returns 503 JSON when Google OAuth is not configured or AUTH_MODE is mock', async () => {
    const ok = await request('/auth/google')
    expect(ok.status).toBe(302)

    const origId = env.GOOGLE_CLIENT_ID
    const origSecret = env.GOOGLE_CLIENT_SECRET
    const origAuthMode = env.AUTH_MODE

    env.GOOGLE_CLIENT_ID = ''
    const noId = await request('/auth/google')
    expect(noId.status).toBe(503)
    expect(await noId.json()).toMatchObject({ error: { code: 'GOOGLE_AUTH_NOT_CONFIGURED' } })

    env.GOOGLE_CLIENT_ID = origId
    env.GOOGLE_CLIENT_SECRET = ''
    const noSecret = await request('/auth/google')
    expect(noSecret.status).toBe(503)
    expect(await noSecret.json()).toMatchObject({ error: { code: 'GOOGLE_AUTH_NOT_CONFIGURED' } })

    env.GOOGLE_CLIENT_SECRET = origSecret
    env.AUTH_MODE = 'mock'
    const mockMode = await request('/auth/google')
    expect(mockMode.status).toBe(503)
    expect(await mockMode.json()).toMatchObject({ error: { code: 'GOOGLE_AUTH_NOT_CONFIGURED' } })

    env.AUTH_MODE = origAuthMode
  })
})

describe('OAuth callback failure handling', () => {
  const HTML = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8' }
  const callback = (query: string, cookie: string, headers: Record<string, string> = {}) =>
    request(`/auth/google/callback${query}`, { headers: { ...headers, Cookie: cookie } })
  const okCookie = 'oauth_state=s; oauth_verifier=v'
  const clears = (response: Response, name: string) =>
    response.headers.getSetCookie().some((cookie) => cookie.startsWith(`${name}=;`) && /Max-Age=0/i.test(cookie))
  const sessionCount = () => raw.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0]

  it('redirects browser navigations with a mismatched state to /login?error=OAUTH_STATE', async () => {
    const response = await callback('?state=wrong&code=c', okCookie, HTML)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/login?error=OAUTH_STATE')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(sessionCount()).toBe(0)
  })

  it('redirects browser navigations missing cookies, code or verifier to /login?error=OAUTH_STATE', async () => {
    for (const [query, cookie] of [
      ['?state=s&code=c', ''],
      ['?state=s&code=c', 'oauth_state=s'],
      ['?state=s', okCookie],
      ['?error=access_denied&state=s', okCookie],
      ['', okCookie],
    ]) {
      const response = await callback(query, cookie, HTML)
      expect(response.status, `${query} | ${cookie}`).toBe(302)
      expect(response.headers.get('Location')).toBe('/login?error=OAUTH_STATE')
    }
    expect(sessionCount()).toBe(0)
  })

  it('keeps returning JSON OAUTH_STATE 400 for non-browser requests', async () => {
    for (const headers of [{}, { Accept: 'application/json' }, { Accept: '*/*' }]) {
      const response = await callback('?state=wrong&code=c', okCookie, headers)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: { code: 'OAUTH_STATE' } })
      // Unconsumed attempt: no oauth cookie is touched for JSON clients either.
      for (const name of ['oauth_state', 'oauth_verifier', 'oauth_invite']) expect(clears(response, name)).toBe(false)
    }
  })

  it('does not loosen state/verifier validation and never reflects query values in the redirect', async () => {
    const evil = encodeURIComponent('//evil.example/phish')
    const response = await callback(`?state=${evil}&code=c&redirect=${evil}&error=%3Cscript%3E&next=https://evil.example`, `oauth_state=${evil}x; oauth_verifier=v`, HTML)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/login?error=OAUTH_STATE')
    expect(sessionCount()).toBe(0)
    expect(raw.exec('SELECT COUNT(*) FROM users')[0].values[0][0]).toBe(0)
  })

  it('redirects to / when the state is invalid but a valid session already exists (refresh / back button)', async () => {
    await seedUser('known')
    const sid = await session('known')
    for (const headers of [HTML, {}]) {
      const response = await callback('?state=wrong&code=c', `${okCookie}; session=${sid}`, headers)
      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe('/')
      expect(response.headers.get('Cache-Control')).toBe('no-store')
    }
    // the same callback replayed after the oauth cookies were cleared
    const replay = await callback('?state=s&code=c', `session=${sid}`, HTML)
    expect(replay.status).toBe(302)
    expect(replay.headers.get('Location')).toBe('/')
    expect(replay.headers.get('Cache-Control')).toBe('no-store')
    expect(sessionCount()).toBe(1)
    expect((await request('/auth/me', {}, sid)).status).toBe(200)
  })

  it('does not treat expired or unknown sessions as logged in', async () => {
    await seedUser('known')
    const expired = await session('known', '2000-01-01T00:00:00.000Z')
    for (const cookie of [`${okCookie}; session=${expired}`, `${okCookie}; session=does-not-exist`, `${okCookie}; session=%E0%A4%A`]) {
      const response = await callback('?state=wrong&code=c', cookie, HTML)
      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe('/login?error=OAUTH_STATE')
    }
  })

  it('redirects token exchange failures for browsers and keeps the existing 500 JSON otherwise', async () => {
    env.GOOGLE_OAUTH_CLIENT = { ...env.GOOGLE_OAUTH_CLIENT!, exchange: async () => { throw new Error('invalid_grant') } }
    const html = await callback('?state=s&code=c', okCookie, HTML)
    expect(html.status).toBe(302)
    expect(html.headers.get('Location')).toBe('/login?error=OAUTH_EXCHANGE')
    expect(html.headers.get('Cache-Control')).toBe('no-store')
    expect(clears(html, 'oauth_state')).toBe(true)
    expect(clears(html, 'oauth_verifier')).toBe(true)
    const json = await callback('?state=s&code=c', `${okCookie}; oauth_invite=keep-me`)
    expect(json.status).toBe(500)
    expect(await json.json()).toMatchObject({ error: { code: 'INTERNAL_SERVER_ERROR' } })
    // the one-time code is spent for JSON clients too: state/verifier go, the invite stays for a retry
    expect(clears(json, 'oauth_state')).toBe(true)
    expect(clears(json, 'oauth_verifier')).toBe(true)
    expect(clears(json, 'oauth_invite')).toBe(false)
    expect(sessionCount()).toBe(0)
  })

  it('redirects INVITE_REQUIRED, INVITE_EXHAUSTED and EMAIL_CONFLICT for browsers and keeps JSON otherwise', async () => {
    const expectBoth = async (cookie: string, status: number, code: string) => {
      const html = await callback('?state=s&code=c', cookie, HTML)
      expect(html.status).toBe(302)
      expect(html.headers.get('Location')).toBe(`/login?error=${code}`)
      expect(html.headers.get('Cache-Control')).toBe('no-store')
      const json = await callback('?state=s&code=c', cookie)
      expect(json.status).toBe(status)
      expect(await json.json()).toMatchObject({ error: { code } })
      // terminal failures clear every oauth cookie for browsers and JSON clients alike
      for (const response of [html, json]) {
        for (const name of ['oauth_state', 'oauth_verifier', 'oauth_invite']) expect(clears(response, name), `${code} ${name}`).toBe(true)
      }
    }
    await expectBoth(okCookie, 403, 'INVITE_REQUIRED')

    await seedUser('issuer')
    await invite('missing-family', 'oauth-broken', { maxUses: 1 })
    await expectBoth(`${okCookie}; oauth_invite=oauth-broken`, 409, 'INVITE_EXHAUSTED')

    await seedUser('taken', 'taken@example.com')
    oauthProfile = { sub: 'another-sub', email: 'taken@example.com', name: 'Someone' }
    await expectBoth(okCookie, 409, 'EMAIL_CONFLICT')
  })

  it('keeps the invite cookie on retryable failures and clears it on terminal ones', async () => {
    const withInvite = `${okCookie}; oauth_invite=keep-me`
    // Unconsumed attempt: nothing is cleared, so a stale tab cannot wipe a newer in-flight login either.
    const stateFailure = await callback('?state=wrong&code=c', withInvite, HTML)
    for (const name of ['oauth_state', 'oauth_verifier', 'oauth_invite']) expect(clears(stateFailure, name)).toBe(false)

    env.GOOGLE_OAUTH_CLIENT = { ...env.GOOGLE_OAUTH_CLIENT!, exchange: async () => { throw new Error('boom') } }
    const exchangeFailure = await callback('?state=s&code=c', withInvite, HTML)
    expect(clears(exchangeFailure, 'oauth_state')).toBe(true)
    expect(clears(exchangeFailure, 'oauth_verifier')).toBe(true)
    expect(clears(exchangeFailure, 'oauth_invite')).toBe(false)

    env.GOOGLE_OAUTH_CLIENT = { ...env.GOOGLE_OAUTH_CLIENT!, exchange: async () => oauthProfile }
    const terminal = await callback('?state=s&code=c', `${okCookie}; oauth_invite=not-a-real-invite`, HTML)
    expect(terminal.headers.get('Location')).toBe('/login?error=INVITE_REQUIRED')
    expect(clears(terminal, 'oauth_invite')).toBe(true)
  })

  it('clears a leftover invite cookie when /auth/google is started without an invite, and sets it when given', async () => {
    const plain = await request('/auth/google', { headers: { Cookie: 'oauth_invite=stale' } })
    expect(clears(plain, 'oauth_invite')).toBe(true)
    expect(plain.headers.getSetCookie().some((cookie) => cookie.startsWith('oauth_state=') && /Max-Age=600/.test(cookie))).toBe(true)
    const invited = await request('/auth/google?invite=abc', { headers: { Cookie: 'oauth_invite=stale' } })
    expect(invited.headers.getSetCookie().some((cookie) => cookie.startsWith('oauth_invite=abc;') && /Max-Age=600/.test(cookie))).toBe(true)
    expect(clears(invited, 'oauth_invite')).toBe(false)
  })

  it('logout also clears the oauth_invite cookie', async () => {
    await seedUser('known')
    const sid = await session('known')
    const response = await request('/auth/logout', { method: 'POST' }, sid)
    expect(response.status).toBe(200)
    expect(clears(response, 'oauth_invite')).toBe(true)
    expect(response.headers.getSetCookie().some((cookie) => cookie.startsWith('session=;') && /Max-Age=0/i.test(cookie))).toBe(true)
  })

  it('still completes a normal login and clears every oauth cookie', async () => {
    await seedUser('known', 'known@example.com')
    oauthProfile = { sub: 'google-known', email: 'known@example.com', name: 'Known' }
    const response = await callback('?state=s&code=c', `${okCookie}; oauth_invite=x`, HTML)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    for (const name of ['oauth_state', 'oauth_verifier', 'oauth_invite']) expect(clears(response, name)).toBe(true)
  })
})
