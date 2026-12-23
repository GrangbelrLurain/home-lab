import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client'
import { widgetTokens } from '../db/schema'
import {
  generateWidgetToken,
  hashApiKey,
  looksLikeWidgetToken,
  timingSafeEqualHex,
  widgetTokenScope,
  type WidgetTokenScope,
} from './trip-api-keys/crypto'

export type { WidgetTokenScope }

const LAST_USED_THROTTLE_MS = 5 * 60 * 1000

export interface WidgetTokenStatus {
  active: boolean
  createdAt: string | null
  lastUsedAt: string | null
}

export type WidgetTokenStatuses = Record<WidgetTokenScope, WidgetTokenStatus>

/**
 * Management status for the owner's UI: one entry per scope. Never exposes
 * the token or its hash.
 */
export async function getWidgetTokenStatuses(
  database: Database,
  userId: string,
): Promise<WidgetTokenStatuses> {
  const rows = await database
    .select({
      scope: widgetTokens.scope,
      createdAt: widgetTokens.createdAt,
      lastUsedAt: widgetTokens.lastUsedAt,
    })
    .from(widgetTokens)
    .where(eq(widgetTokens.userId, userId))
  const statuses: WidgetTokenStatuses = {
    READ: { active: false, createdAt: null, lastUsedAt: null },
    PUSH: { active: false, createdAt: null, lastUsedAt: null },
  }
  for (const row of rows) {
    statuses[row.scope] = { active: true, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt }
  }
  return statuses
}

/**
 * Issues (or rotates) the token for one scope with a single atomic upsert on
 * (user_id, scope): token_hash and created_at are replaced and last_used_at
 * cleared, so the previous token dies immediately. Only the SHA-256 hash is
 * stored; the raw token is returned once.
 */
export async function issueWidgetToken(
  database: Database,
  userId: string,
  scope: WidgetTokenScope,
  now: Date = new Date(),
): Promise<{ token: string; createdAt: string }> {
  const token = generateWidgetToken(scope)
  const tokenHash = await hashApiKey(token)
  const createdAt = now.toISOString()
  await database
    .insert(widgetTokens)
    .values({ userId, scope, tokenHash, createdAt, lastUsedAt: null })
    .onConflictDoUpdate({
      target: [widgetTokens.userId, widgetTokens.scope],
      set: { tokenHash, createdAt, lastUsedAt: null },
    })
  return { token, createdAt }
}

/** Deletes one scope's token. Idempotent: revoking twice is not an error. */
export async function revokeWidgetToken(
  database: Database,
  userId: string,
  scope: WidgetTokenScope,
): Promise<void> {
  await database
    .delete(widgetTokens)
    .where(and(eq(widgetTokens.userId, userId), eq(widgetTokens.scope, scope)))
}

/**
 * Authenticates a raw widget token for exactly one scope, or null when the
 * token is malformed, of the wrong scope, unknown, rotated or revoked (the
 * caller maps every case to the same 401). Touches last_used_at at most once
 * per 5 minutes; a failed touch never fails authentication. The token must
 * arrive in the Authorization header only — callers pass the already
 * extracted bearer value here and never log it.
 */
export async function authenticateWidgetToken(
  database: Database,
  rawToken: string | null | undefined,
  expectedScope: WidgetTokenScope,
  now: Date = new Date(),
): Promise<{ userId: string; scope: WidgetTokenScope } | null> {
  if (!rawToken || !looksLikeWidgetToken(rawToken) || widgetTokenScope(rawToken) !== expectedScope) {
    return null
  }
  const tokenHash = await hashApiKey(rawToken)
  const [row] = await database
    .select({
      userId: widgetTokens.userId,
      scope: widgetTokens.scope,
      tokenHash: widgetTokens.tokenHash,
      lastUsedAt: widgetTokens.lastUsedAt,
    })
    .from(widgetTokens)
    .where(eq(widgetTokens.tokenHash, tokenHash))
    .limit(1)
  if (!row || row.scope !== expectedScope || !timingSafeEqualHex(tokenHash, row.tokenHash)) return null

  const lastUsedMs = row.lastUsedAt ? Date.parse(row.lastUsedAt) : Number.NaN
  if (!row.lastUsedAt || !Number.isFinite(lastUsedMs) || lastUsedMs <= now.getTime() - LAST_USED_THROTTLE_MS) {
    try {
      await database
        .update(widgetTokens)
        .set({ lastUsedAt: now.toISOString() })
        .where(and(eq(widgetTokens.userId, row.userId), eq(widgetTokens.scope, row.scope)))
    } catch {
      // intentionally ignored: serving the request comes first
    }
  }
  return { userId: row.userId, scope: row.scope }
}
