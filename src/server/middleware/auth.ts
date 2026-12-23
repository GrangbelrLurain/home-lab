import type { MiddlewareHandler } from 'hono'
import { eq } from 'drizzle-orm'
import { sessions, users } from '../db/schema'
import type { AppEnv } from '../db/client'
import { db } from '../db/client'
import { isSessionValid } from '../../core/lib/policy'

export const sessionCookieName = (env: AppEnv['Bindings']) => env.SESSION_COOKIE_NAME || 'session'
export const safeDecodeCookie = (value: string): string | null => {
  try { return decodeURIComponent(value) } catch { return null }
}

/** True when the Cookie header carries a session that exists and has not expired. Never throws on malformed cookies. */
export const hasValidSession = async (env: AppEnv['Bindings'], cookieHeader: string | undefined): Promise<boolean> => {
  const cookieName = sessionCookieName(env)
  const raw = cookieHeader?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  const decoded = raw ? safeDecodeCookie(raw) : null
  if (!decoded) return false
  const [session] = await db(env).select().from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(eq(sessions.id, decoded)).limit(1)
  return Boolean(session && isSessionValid(session.sessions.expiresAt))
}

export const auth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const cookieName = sessionCookieName(c.env)
  const raw = c.req.header('Cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  if (!raw) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401)
  const decoded = safeDecodeCookie(raw)
  if (!decoded) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Session expired or invalid' } }, 401)
  const [session] = await db(c.env).select().from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(eq(sessions.id, decoded)).limit(1)
  if (!session || !isSessionValid(session.sessions.expiresAt)) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Session expired or invalid' } }, 401)
  c.set('user', { id: session.users.id, email: session.users.email, name: session.users.name })
  await next()
}

/**
 * For the Drive OAuth callback only: Google sends the user's browser here, so a logged-out/expired session must land on
 * /login (not raw JSON). Everything else (non-HTML clients, other routes) keeps the normal 401 from `auth`.
 */
export const redirectBrowserToLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header('Cache-Control', 'no-store')
  const wantsHtml = (c.req.header('Accept') || '').toLowerCase().includes('text/html')
  if (wantsHtml && !(await hasValidSession(c.env, c.req.header('Cookie')))) return c.redirect('/login')
  await next()
}

export const sessionCookie = (id: string, maxAge: number, name = 'session') => `${name}=${encodeURIComponent(id)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
