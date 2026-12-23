import { Hono, type Context } from 'hono'
import { and, eq } from 'drizzle-orm'
import { pathnames } from '../../core/constants/pathnames'
import { db, type AppEnv } from '../db/client'
import { families, familyMembers, storageConnections } from '../db/schema'
import { encryptToken } from '../services/crypto'
import { getDriveClient } from '../services/drive'
import { googleDriveOAuthClient, mockGoogleDriveOAuthClient } from '../services/google-oauth'
import { bad, now, uuid } from './common'

const storageOAuth = (env: AppEnv['Bindings']) => env.AUTH_MODE === 'mock' ? mockGoogleDriveOAuthClient : googleDriveOAuthClient
// One fixed callback for every family (Google forbids wildcard redirect URIs). GOOGLE_REDIRECT_URI (a legacy,
// possibly per-family or login-shaped value) is deliberately never read here; the login callback does not use it
// either. The family is recovered from the one-time state row instead.
const DRIVE_CALLBACK_PATH = '/api/v1/storage/google/callback'
const redirectUri = (requestUrl: string) => `${new URL(requestUrl).origin}${DRIVE_CALLBACK_PATH}`

// Codes the callback may hand to /families/:id/settings/storage?error= (or /?error=). Fixed allow-list: the redirect
// target is never built from request input.
type CallbackFailureCode = 'OAUTH_STATE_INVALID' | 'ACCESS_DENIED' | 'OAUTH_CODE_MISSING' | 'FORBIDDEN' | 'STORAGE_CONNECT_FAILED'
const isBrowserNavigation = (c: Context) => (c.req.header('Accept') || '').toLowerCase().includes('text/html')
const storagePage = (familyId: string) => pathnames.familyStorage(familyId)

export const storageRoutes = new Hono<AppEnv>()
  .get('/families/:familyId/storage', async (c) => {
    const familyId = c.req.param('familyId'), userId = c.get('user').id
    const [member] = await db(c.env).select({ role: familyMembers.role }).from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (!member) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    const [family] = await db(c.env).select({ name: families.name, connectionId: families.activeStorageConnectionId }).from(families).where(eq(families.id, familyId)).limit(1)
    if (!family) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    const [connection] = family.connectionId ? await db(c.env).select().from(storageConnections).where(eq(storageConnections.id, family.connectionId)).limit(1) : []
    const status = !connection ? 'DISCONNECTED' : connection.status === 'CONNECTED' ? 'CONNECTED' : connection.status === 'DISCONNECTED' ? 'DISCONNECTED' : 'ERROR'
    return c.json({ status, rootFolderName: connection?.rootFolderId ? `FamilyApp - ${family.name}` : null })
  })
  .post('/families/:familyId/storage/connect', async (c) => {
    const familyId = c.req.param('familyId'), userId = c.get('user').id
    const [member] = await db(c.env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (!member) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    if (member.role !== 'OWNER') return bad(c, 'FORBIDDEN', 'Only family owners can manage storage', 403)
    const state = uuid(), expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
    await c.env.DB.prepare('INSERT INTO storage_oauth_states (state,family_id,user_id,expires_at) VALUES (?,?,?,?)').bind(state, familyId, userId, expiresAt).run()
    const url = storageOAuth(c.env).authorizationUrl({ state, clientId: c.env.GOOGLE_CLIENT_ID, redirectUri: redirectUri(c.req.url) })
    return c.json({ authorizationUrl: url.toString() })
  })
  .get('/storage/google/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const userId = c.get('user').id, state = c.req.query('state') || '', code = c.req.query('code') || ''
    // Atomic single use: only the user the state was issued to can consume it, and only while unexpired.
    // A wrong user (or an unknown/expired/replayed state) leaves the row untouched and learns nothing about the family.
    const pending = state ? await c.env.DB.prepare('DELETE FROM storage_oauth_states WHERE state=? AND user_id=? AND expires_at>? RETURNING family_id').bind(state, userId, now()).first<{ family_id: string }>() : null
    const familyId = pending?.family_id
    const fail = (code: CallbackFailureCode, message: string, status: 400 | 403 | 404) =>
      isBrowserNavigation(c)
        ? c.redirect(`${familyId ? storagePage(familyId) : pathnames.home}?error=${code}`)
        : bad(c, code, message, status)
    if (!familyId) return fail('OAUTH_STATE_INVALID', 'OAuth state is invalid, expired, or already used', 400)
    // The user may have lost the OWNER role between starting and finishing the consent screen.
    const [member] = await db(c.env).select({ role: familyMembers.role }).from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (member?.role !== 'OWNER') return fail('FORBIDDEN', 'Only family owners can manage storage', 403)
    // Consent denied (or any provider-side error): Google sends ?error=... instead of a code. The value is never echoed.
    if (c.req.query('error')) return fail('ACCESS_DENIED', 'Google Drive access was not granted', 400)
    if (!code) return fail('OAUTH_CODE_MISSING', 'OAuth authorization code is missing', 400)
    try {
      const tokens = await storageOAuth(c.env).exchange({ code, clientId: c.env.GOOGLE_CLIENT_ID, clientSecret: c.env.GOOGLE_CLIENT_SECRET, redirectUri: redirectUri(c.req.url) })
      if (!c.env.TOKEN_ENCRYPTION_KEY) throw new Error('TOKEN_ENCRYPTION_KEY is required')
      const encryptedRefreshToken = await encryptToken(tokens.refreshToken, c.env.TOKEN_ENCRYPTION_KEY)
      const [family] = await db(c.env).select().from(families).where(eq(families.id, familyId)).limit(1)
      if (!family) return fail('OAUTH_STATE_INVALID', 'OAuth state is invalid, expired, or already used', 400)
      const connectionId = uuid()
      const client = getDriveClient(c.env, { refreshToken: tokens.refreshToken })
      const rootFolderId = await client.ensureRootFolder(family.name)
      await db(c.env).insert(storageConnections).values({ id: connectionId, familyId, ownerUserId: userId, provider: 'GOOGLE_DRIVE', rootFolderId, encryptedRefreshToken, status: 'CONNECTED', lastVerifiedAt: now() })
      await db(c.env).update(families).set({ activeStorageConnectionId: connectionId }).where(eq(families.id, familyId))
      return isBrowserNavigation(c) ? c.redirect(storagePage(familyId)) : c.json({ status: 'CONNECTED' })
    } catch (error) {
      console.error('Storage OAuth callback failed', error instanceof Error ? error.message : 'unknown')
      return fail('STORAGE_CONNECT_FAILED', 'Google Drive connection failed', 400)
    }
  })
  .post('/families/:familyId/storage/root-folder', async (c) => {
    const familyId = c.req.param('familyId'), userId = c.get('user').id
    const [member] = await db(c.env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (!member) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    if (member.role !== 'OWNER') return bad(c, 'FORBIDDEN', 'Only family owners can manage storage', 403)
    const [family] = await db(c.env).select().from(families).where(eq(families.id, familyId)).limit(1)
    const [connection] = family?.activeStorageConnectionId ? await db(c.env).select().from(storageConnections).where(eq(storageConnections.id, family.activeStorageConnectionId)).limit(1) : []
    if (!family || !connection) return bad(c, 'STORAGE_UNAVAILABLE', 'Connect Google Drive first', 503)
    try {
      const refreshToken = c.env.DRIVE_MODE === 'mock' ? undefined : await (async () => {
        if (!c.env.TOKEN_ENCRYPTION_KEY) throw new Error('TOKEN_ENCRYPTION_KEY is required')
        const { decryptToken } = await import('../services/crypto')
        return decryptToken(connection.encryptedRefreshToken, c.env.TOKEN_ENCRYPTION_KEY)
      })()
      const rootFolderId = await getDriveClient(c.env, { id: connection.id, refreshToken, encryptedRefreshToken: connection.encryptedRefreshToken }).ensureRootFolder(family.name)
      await db(c.env).update(storageConnections).set({ rootFolderId, status: 'CONNECTED', lastVerifiedAt: now() }).where(eq(storageConnections.id, connection.id))
      return c.json({ rootFolderName: `FamilyApp - ${family.name}` })
    } catch { return bad(c, 'STORAGE_UNAVAILABLE', 'Storage could not be reached', 503) }
  })
  .delete('/families/:familyId/storage', async (c) => {
    const familyId = c.req.param('familyId'), userId = c.get('user').id
    const [member] = await db(c.env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (!member) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    if (member.role !== 'OWNER') return bad(c, 'FORBIDDEN', 'Only family owners can manage storage', 403)
    const [family] = await db(c.env).select().from(families).where(eq(families.id, familyId)).limit(1)
    if (family?.activeStorageConnectionId) await db(c.env).update(storageConnections).set({ status: 'DISCONNECTED' }).where(eq(storageConnections.id, family.activeStorageConnectionId))
    await db(c.env).update(families).set({ activeStorageConnectionId: null }).where(eq(families.id, familyId))
    return c.json({ ok: true })
  })
