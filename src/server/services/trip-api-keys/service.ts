import { and, asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { apiKeyUsage, tripApiAuditLogs, tripApiKeys, tripParticipants, trips } from '../../db/schema'
import { generateApiKey, hashApiKey, looksLikeApiKey, timingSafeEqualHex } from './crypto'

export type ApiKeyScope = 'READ' | 'WRITE'
export type ApiKeyAuditAction = 'READ' | 'WRITE' | 'DELETE'
export type ApiKeyAuditStatus = 'SUCCESS' | 'DENIED' | 'ERROR'

export class ApiKeyError extends Error {
  constructor(
    readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'KEY_LIMIT_EXCEEDED' | 'VALIDATION_ERROR',
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message)
    this.name = 'ApiKeyError'
  }
}

const MAX_ACTIVE_KEYS = 10
const MAX_NAME_LENGTH = 60
const SUMMARY_MAX_LENGTH = 200
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000

const forbidden = () => new ApiKeyError('FORBIDDEN', 'Only trip organizers can manage API keys', 403)
const tripNotFound = () => new ApiKeyError('NOT_FOUND', 'Trip not found', 404)
const keyNotFound = () => new ApiKeyError('NOT_FOUND', 'API key not found', 404)
const invalid = (message: string) => new ApiKeyError('VALIDATION_ERROR', message, 400)

async function requireOrganizer(database: Database, tripId: string, actorUserId: string): Promise<void> {
  const [trip] = await database.select({ id: trips.id }).from(trips).where(eq(trips.id, tripId)).limit(1)
  if (!trip) throw tripNotFound()
  const [participant] = await database
    .select({ role: tripParticipants.role })
    .from(tripParticipants)
    .where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, actorUserId)))
    .limit(1)
  if (!participant) throw tripNotFound()
  if (participant.role !== 'ORGANIZER') throw forbidden()
}

export interface IssueApiKeyInput {
  tripId: string
  actorUserId: string
  name: string
  scope: ApiKeyScope
  expiresAt?: string | Date | null
  now?: Date
}

export interface IssuedApiKey {
  id: string
  rawKey: string
  keyPrefix: string
  name: string
  scope: ApiKeyScope
  expiresAt: string | null
  createdAt: string
}

export async function issueApiKey(database: Database, input: IssueApiKeyInput): Promise<IssuedApiKey> {
  await requireOrganizer(database, input.tripId, input.actorUserId)
  const name = input.name.trim()
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) throw invalid('API key name must be 1-60 characters')
  if (input.scope !== 'READ' && input.scope !== 'WRITE') throw invalid('API key scope must be READ or WRITE')
  const now = input.now ?? new Date()
  const nowIso = now.toISOString()
  let expiresAt: string | null = null
  if (input.expiresAt !== undefined && input.expiresAt !== null) {
    const ms = input.expiresAt instanceof Date ? input.expiresAt.getTime() : Date.parse(input.expiresAt)
    if (!Number.isFinite(ms)) throw invalid('Invalid expiresAt')
    if (ms <= now.getTime()) throw invalid('expiresAt must be in the future')
    expiresAt = new Date(ms).toISOString()
  }
  const { rawKey, keyPrefix } = generateApiKey()
  const keyHash = await hashApiKey(rawKey)
  const id = crypto.randomUUID()
  // Atomic limit check: the COUNT subquery and the INSERT are a single
  // statement, so concurrent issuances cannot both observe "9 active" and
  // push the trip past MAX_ACTIVE_KEYS (no TOCTOU window).
  const inserted = await database
    .insert(tripApiKeys)
    .select(sql`
      SELECT ${id} AS id, ${input.tripId} AS trip_id, ${name} AS name,
        ${keyPrefix} AS key_prefix, ${keyHash} AS key_hash, ${input.scope} AS scope,
        ${input.actorUserId} AS created_by, ${expiresAt} AS expires_at,
        ${null} AS revoked_at, ${null} AS last_used_at, ${nowIso} AS created_at
      WHERE (
        SELECT COUNT(*) FROM trip_api_keys
        WHERE trip_id = ${input.tripId}
          AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > ${nowIso})
      ) < ${MAX_ACTIVE_KEYS}
    `)
    .returning({ id: tripApiKeys.id })
  if (inserted.length === 0 || inserted[0].id !== id) {
    throw new ApiKeyError('KEY_LIMIT_EXCEEDED', 'Active API key limit reached', 409)
  }
  return { id, rawKey, keyPrefix, name, scope: input.scope, expiresAt, createdAt: nowIso }
}

export interface ApiKeySummary {
  id: string
  name: string
  keyPrefix: string
  scope: ApiKeyScope
  createdBy: string
  expiresAt: string | null
  revokedAt: string | null
  lastUsedAt: string | null
  createdAt: string
}

export async function listApiKeys(
  database: Database,
  input: { tripId: string; actorUserId: string },
): Promise<ApiKeySummary[]> {
  await requireOrganizer(database, input.tripId, input.actorUserId)
  return database
    .select({
      id: tripApiKeys.id, name: tripApiKeys.name, keyPrefix: tripApiKeys.keyPrefix, scope: tripApiKeys.scope,
      createdBy: tripApiKeys.createdBy, expiresAt: tripApiKeys.expiresAt, revokedAt: tripApiKeys.revokedAt,
      lastUsedAt: tripApiKeys.lastUsedAt, createdAt: tripApiKeys.createdAt,
    })
    .from(tripApiKeys)
    .where(eq(tripApiKeys.tripId, input.tripId))
    .orderBy(asc(tripApiKeys.createdAt), asc(tripApiKeys.id))
}

export async function revokeApiKey(
  database: Database,
  input: { tripId: string; actorUserId: string; keyId: string; now?: Date },
): Promise<void> {
  await requireOrganizer(database, input.tripId, input.actorUserId)
  const [row] = await database
    .select({ id: tripApiKeys.id, revokedAt: tripApiKeys.revokedAt })
    .from(tripApiKeys)
    .where(and(eq(tripApiKeys.id, input.keyId), eq(tripApiKeys.tripId, input.tripId)))
    .limit(1)
  if (!row) throw keyNotFound()
  if (row.revokedAt) return
  await database
    .update(tripApiKeys)
    .set({ revokedAt: (input.now ?? new Date()).toISOString() })
    .where(eq(tripApiKeys.id, row.id))
}

export interface ApiKeyContext {
  keyId: string
  tripId: string
  familyId: string
  scope: ApiKeyScope
  issuerUserId: string
  issuerRole: 'ORGANIZER' | 'MEMBER'
}

export async function authenticateApiKey(
  database: Database,
  rawKey: string,
  now: Date = new Date(),
): Promise<ApiKeyContext | null> {
  if (!looksLikeApiKey(rawKey)) return null
  const hash = await hashApiKey(rawKey)
  const [row] = await database.select().from(tripApiKeys).where(eq(tripApiKeys.keyHash, hash)).limit(1)
  if (!row) return null
  if (!timingSafeEqualHex(hash, row.keyHash)) return null
  if (row.revokedAt) return null
  const nowMs = now.getTime()
  if (row.expiresAt && Date.parse(row.expiresAt) <= nowMs) return null
  const [trip] = await database
    .select({ hostFamilyId: trips.hostFamilyId })
    .from(trips)
    .where(eq(trips.id, row.tripId))
    .limit(1)
  if (!trip) return null
  const [issuer] = await database
    .select({ role: tripParticipants.role })
    .from(tripParticipants)
    .where(and(eq(tripParticipants.tripId, row.tripId), eq(tripParticipants.userId, row.createdBy)))
    .limit(1)
  if (!issuer) return null
  if (issuer.role !== 'ORGANIZER' && issuer.role !== 'MEMBER') return null
  if (!row.lastUsedAt || Date.parse(row.lastUsedAt) <= nowMs - LAST_USED_THROTTLE_MS) {
    await database.update(tripApiKeys).set({ lastUsedAt: now.toISOString() }).where(eq(tripApiKeys.id, row.id))
  }
  return {
    keyId: row.id, tripId: row.tripId, familyId: trip.hostFamilyId, scope: row.scope,
    issuerUserId: row.createdBy, issuerRole: issuer.role as 'ORGANIZER' | 'MEMBER',
  }
}

export async function checkRateLimit(
  database: Database,
  keyId: string,
  now: Date,
  options: { perMinute?: number; perDay?: number } = {},
): Promise<{ ok: boolean; retryAfterSec?: number }> {
  const perMinute = options.perMinute ?? 60
  const perDay = options.perDay ?? 2000
  const iso = now.toISOString()
  const minuteBucket = iso.slice(0, 16)
  const dayBucket = iso.slice(0, 10)
  const secondsUntilNextMinute = Math.max(1, Math.ceil((60000 - (now.getUTCSeconds() * 1000 + now.getUTCMilliseconds())) / 1000))
  const secondsUntilNextDay = Math.max(1, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000))
  if (perMinute <= 0) return { ok: false, retryAfterSec: secondsUntilNextMinute }
  if (perDay <= 0) return { ok: false, retryAfterSec: secondsUntilNextDay }

  // Atomic upsert (same pattern as parse/guard.ts): the row is only
  // incremented while its count is still below the limit.
  const tryConsume = async (bucket: string, limit: number): Promise<boolean> => {
    const rows = await database
      .insert(apiKeyUsage)
      .values({ apiKeyId: keyId, bucket, count: 1 })
      .onConflictDoUpdate({
        target: [apiKeyUsage.apiKeyId, apiKeyUsage.bucket],
        set: { count: sql`${apiKeyUsage.count} + 1` },
        setWhere: sql`${apiKeyUsage.count} < ${limit}`,
      })
      .returning({ count: apiKeyUsage.count })
    return rows.length > 0
  }

  // Read-only pre-check: when the daily quota is already exhausted, always
  // report the next-day reset. Without this, repeated retries inside one
  // minute would eventually exhaust the minute bucket first and the caller
  // would see a short Retry-After (secondsUntilNextMinute) instead. This
  // consumes nothing; the atomic upserts below stay authoritative, and a
  // minute-limit rejection still leaves the daily bucket untouched.
  const [dayRow] = await database
    .select({ count: apiKeyUsage.count })
    .from(apiKeyUsage)
    .where(and(eq(apiKeyUsage.apiKeyId, keyId), eq(apiKeyUsage.bucket, dayBucket)))
    .limit(1)
  if ((dayRow?.count ?? 0) >= perDay) return { ok: false, retryAfterSec: secondsUntilNextDay }

  if (!(await tryConsume(minuteBucket, perMinute))) return { ok: false, retryAfterSec: secondsUntilNextMinute }
  if (!(await tryConsume(dayBucket, perDay))) return { ok: false, retryAfterSec: secondsUntilNextDay }
  return { ok: true }
}

export interface AuditEntryInput {
  tripId: string
  apiKeyId?: string | null
  actorUserId?: string | null
  toolName: string
  action: ApiKeyAuditAction
  entityType?: string | null
  entityId?: string | null
  status: ApiKeyAuditStatus
  summary?: string | null
  createdAt?: string | Date
}

export async function recordAudit(database: Database, entry: AuditEntryInput): Promise<void> {
  await database.insert(tripApiAuditLogs).values({
    id: crypto.randomUUID(),
    tripId: entry.tripId,
    apiKeyId: entry.apiKeyId ?? null,
    actorUserId: entry.actorUserId ?? null,
    // Defense in depth: never store an unbounded tool name in the audit log.
    toolName: entry.toolName.slice(0, 64),
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    status: entry.status,
    summary: entry.summary ? entry.summary.slice(0, SUMMARY_MAX_LENGTH) : null,
    createdAt: entry.createdAt instanceof Date ? entry.createdAt.toISOString() : entry.createdAt ?? new Date().toISOString(),
  })
}
