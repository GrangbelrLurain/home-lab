import { Hono, type Context } from 'hono'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { checkInvite } from '../../core/lib/policy'
import { db, type AppEnv, type GoogleOAuthClient } from '../db/client'
import { invites, sessions, users } from '../db/schema'
import { auth, hasValidSession, safeDecodeCookie, sessionCookie, sessionCookieName } from '../middleware/auth'
import { googleOAuthClient } from '../services/google-oauth'
import { bad, now, uuid } from './common'

const isGoogleAuthConfigured = (env: AppEnv['Bindings']) =>
  env.AUTH_MODE !== 'mock' && Boolean(env.GOOGLE_CLIENT_ID?.trim()) && Boolean(env.GOOGLE_CLIENT_SECRET?.trim())

// Codes the callback may hand to /login?error=. Fixed allow-list: the redirect target is never built from request input.
type CallbackFailureCode = 'OAUTH_STATE' | 'OAUTH_EXCHANGE' | 'INVITE_REQUIRED' | 'INVITE_EXHAUSTED' | 'EMAIL_CONFLICT'
const OAUTH_COOKIE_NAMES = ['oauth_state', 'oauth_verifier', 'oauth_invite'] as const
const clearedCookie = (name: (typeof OAUTH_COOKIE_NAMES)[number]) =>
  `${name}=; Path=/api/v1/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0`

// Browser navigations (address bar / Google redirect) send Accept: text/html; fetch/curl/API clients do not.
const isBrowserNavigation = (c: Context) => (c.req.header('Accept') || '').toLowerCase().includes('text/html')

export const authRoutes = new Hono<AppEnv>()
  .post('/auth/mock', async (c) => {
    if (c.env.AUTH_MODE !== 'mock') return bad(c, 'NOT_FOUND', 'API route not found', 404)
    const parsed = z.object({ email: z.string().email().max(254).default('developer@example.local'), name: z.string().trim().min(1).max(120).default('Local Developer') }).safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) return bad(c, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid request body')
    const { email, name } = parsed.data
    const timestamp = now()
    const user = await c.env.DB.prepare(
      'INSERT INTO users (id, google_sub, email, name, avatar_url, created_at) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name RETURNING id, email, name',
    ).bind(uuid(), `mock:${email}`, email, name, timestamp).first<{ id: string; email: string; name: string }>()
    if (!user) return bad(c, 'INTERNAL_SERVER_ERROR', 'Mock sign-in failed', 409)
    const sessionId = uuid()
    await db(c.env).insert(sessions).values({ id: sessionId, userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(), createdAt: timestamp })
    c.header('Set-Cookie', sessionCookie(sessionId, 2592000, sessionCookieName(c.env)))
    return c.json({ user })
  })
  .get('/auth/google', async (c) => {
    if (!isGoogleAuthConfigured(c.env)) {
      return bad(c, 'GOOGLE_AUTH_NOT_CONFIGURED', 'Google OAuth is not configured', 503)
    }
    const state = uuid()
    const verifier = [...crypto.getRandomValues(new Uint8Array(32))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    const redirectUri = new URL('/api/v1/auth/google/callback', c.req.url).toString()
    const oauth = c.env.GOOGLE_OAUTH_CLIENT || googleOAuthClient
    const url = oauth.authorizationUrl({
      state,
      verifier,
      redirectUri,
      clientId: c.env.GOOGLE_CLIENT_ID,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET,
    })

    c.header('Set-Cookie', `oauth_state=${state}; Path=/api/v1/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`)
    c.header('Set-Cookie', `oauth_verifier=${verifier}; Path=/api/v1/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`, { append: true })

    const inviteToken = c.req.query('invite')
    if (inviteToken) {
      c.header('Set-Cookie', `oauth_invite=${encodeURIComponent(inviteToken)}; Path=/api/v1/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`, { append: true })
    } else {
      // A login started without an invite must not inherit one left over from an earlier attempt.
      // The login page's retry path always passes ?invite= (remembered in sessionStorage), so it is unaffected.
      c.header('Set-Cookie', clearedCookie('oauth_invite'), { append: true })
    }
    return c.redirect(url.toString())
  })
  .get('/auth/google/callback', async (c) => {
    const started = performance.now()
    let failure: CallbackFailureCode | null = null
    // Cookie headers must be set BEFORE the response object is created (c.json / c.redirect copy the
    // prepared headers); setting them in `finally` after `return` is silently dropped by Hono.
    const clearOauthCookies = (options: { keepInvite?: boolean } = {}) => {
      for (const name of OAUTH_COOKIE_NAMES) {
        if (name === 'oauth_invite' && options.keepInvite) continue
        c.header('Set-Cookie', clearedCookie(name), { append: true })
      }
    }
    const fail = (code: CallbackFailureCode, message: string, status: 400 | 403 | 409) => {
      failure = code
      // OAUTH_STATE: the attempt was never consumed, so leave every oauth cookie alone. A stale tab must not
      // wipe the state/verifier of a newer in-flight login, and the invite must survive a retry.
      // Every other failure happens after the one-time code was used: clear the cookies (single use).
      if (code !== 'OAUTH_STATE') clearOauthCookies()
      if (!isBrowserNavigation(c)) return bad(c, code, message, status)
      c.header('Cache-Control', 'no-store')
      return c.redirect(`/login?error=${code}`)
    }
    try {
      const cookie = c.req.header('Cookie') || ''
      const cookieValue = (name: string) => cookie
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${name}=`))
        ?.slice(name.length + 1)
      const state = c.req.query('state')
      const verifier = cookieValue('oauth_verifier')
      const code = c.req.query('code')
      if (!state || state !== cookieValue('oauth_state') || !verifier || !code) {
        // Refresh / back button after a successful login: the oauth cookies were already consumed,
        // but the user is signed in, so send them home instead of showing an error.
        if (await hasValidSession(c.env, cookie)) {
          c.header('Cache-Control', 'no-store')
          return c.redirect('/')
        }
        return fail('OAUTH_STATE', 'Invalid OAuth state', 400)
      }

      let profile: Awaited<ReturnType<GoogleOAuthClient['exchange']>>
      try {
        profile = await (c.env.GOOGLE_OAUTH_CLIENT || googleOAuthClient).exchange({
          code,
          verifier,
          redirectUri: new URL('/api/v1/auth/google/callback', c.req.url).toString(),
          clientId: c.env.GOOGLE_CLIENT_ID,
          clientSecret: c.env.GOOGLE_CLIENT_SECRET,
        })
      } catch (error) {
        failure = 'OAUTH_EXCHANGE'
        // The code is spent: drop state/verifier, but keep the invite so a retry still joins through it.
        clearOauthCookies({ keepInvite: true })
        // Non-browser clients keep the existing behaviour (onError -> 500 JSON).
        if (!isBrowserNavigation(c)) throw error
        console.warn(JSON.stringify({ event: 'oauth_exchange_failed', errorName: error instanceof Error ? error.name : 'unknown' }))
        c.header('Cache-Control', 'no-store')
        return c.redirect('/login?error=OAUTH_EXCHANGE')
      }
      const database = db(c.env)
      let [user] = await database.select().from(users).where(eq(users.googleSub, profile.sub)).limit(1)

      if (!user) {
        const [emailOwner] = await database.select({ id: users.id }).from(users).where(eq(users.email, profile.email)).limit(1)
        if (emailOwner) return fail('EMAIL_CONFLICT', 'This email is already linked to another account', 409)

        const inviteCookie = cookieValue('oauth_invite')
        const inviteToken = inviteCookie ? safeDecodeCookie(inviteCookie) : null
        const [invite] = inviteToken
          ? await database.select().from(invites).where(eq(invites.token, inviteToken)).limit(1)
          : []
        if (!invite || !checkInvite(invite).ok) {
          return fail('INVITE_REQUIRED', 'A valid invitation is required', 403)
        }

        const userId = uuid()
        const membershipId = uuid()
        const timestamp = now()
        const expectedUses = invite.usedCount + 1
        const statements = [
          c.env.DB.prepare(
            'UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND (max_uses IS NULL OR used_count < max_uses)',
          ).bind(invite.id, timestamp),
          c.env.DB.prepare(
            'INSERT INTO users (id, google_sub, email, name, avatar_url, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1 AND (SELECT used_count FROM invites WHERE id = ?) = ?',
          ).bind(userId, profile.sub, profile.email, profile.name, profile.picture || null, timestamp, invite.id, expectedUses),
        ]

        if (invite.targetType === 'FAMILY') {
          statements.push(c.env.DB.prepare(
            'INSERT INTO family_members (id, family_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)',
          ).bind(membershipId, invite.targetId, userId, invite.assignedRole, timestamp))
        } else {
          statements.push(c.env.DB.prepare(
            'INSERT INTO trip_participants (id, trip_id, user_id, source_family_id, role, joined_at, version) VALUES (?, ?, ?, NULL, ?, ?, 1)',
          ).bind(membershipId, invite.targetId, userId, 'GUEST', timestamp))
        }

        let batch: any[]
        try {
          batch = await c.env.DB.batch(statements as any[])
        } catch {
          return fail('INVITE_EXHAUSTED', 'Invitation has already been used', 409)
        }
        if (!batch[0]?.meta?.changes || !batch[1]?.meta?.changes) {
          return fail('INVITE_EXHAUSTED', 'Invitation has already been used', 409)
        }
        ;[user] = await database.select().from(users).where(eq(users.id, userId)).limit(1)
      }

      const previousCookie = cookieValue(sessionCookieName(c.env))
      const previousSession = previousCookie ? safeDecodeCookie(previousCookie) : null
      if (previousSession) await database.delete(sessions).where(eq(sessions.id, previousSession))

      const sessionId = uuid()
      await database.insert(sessions).values({
        id: sessionId,
        userId: user.id,
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        createdAt: now(),
      })
      c.header('Set-Cookie', sessionCookie(sessionId, 2592000, sessionCookieName(c.env)))
      clearOauthCookies()
      c.header('Cache-Control', 'no-store')
      return c.redirect('/')
    } finally {
      console.log(JSON.stringify({ event: 'oauth_callback', durationMs: performance.now() - started, ...(failure ? { failure } : {}) }))
    }
  })
  .post('/auth/logout', auth, async (c) => {
    const name = sessionCookieName(c.env)
    const rawCookie = c.req.header('Cookie')
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`))
      ?.slice(name.length + 1)
    const sessionId = rawCookie ? safeDecodeCookie(rawCookie) : null
    if (sessionId) await db(c.env).delete(sessions).where(eq(sessions.id, sessionId))
    c.header('Set-Cookie', sessionCookie('', 0, name))
    // A leftover invite from an abandoned login must not outlive the session.
    c.header('Set-Cookie', clearedCookie('oauth_invite'), { append: true })
    return c.json({ ok: true })
  })
  .get('/auth/me', auth, (c) => c.json({ user: c.get('user') }))

