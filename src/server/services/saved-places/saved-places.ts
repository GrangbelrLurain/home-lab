import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { db, type Env } from '../../db/client'
import { familyMembers, savedPlaces } from '../../db/schema'
import {
  assertPositiveVersion,
  now,
  SavedPlaceServiceError,
  uuid,
  type SavedPlaceActor,
} from './shared'

export type SavedPlaceIcon = 'home' | 'parents' | 'pin' | 'star'

const ICONS: ReadonlySet<string> = new Set(['home', 'parents', 'pin', 'star'])

type SavedPlaceRow = typeof savedPlaces.$inferSelect

export type SavedPlaceWithVisibility = SavedPlaceRow & { ownerIsMe: boolean }

export interface CreateSavedPlaceInput {
  familyId?: string | null
  alias: string
  name: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  googleMapUrl?: string | null
  naverMapUrl?: string | null
  icon?: SavedPlaceIcon | null
  note?: string | null
}

export interface UpdateSavedPlaceInput {
  version: number
  familyId?: string | null
  alias?: string
  name?: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  googleMapUrl?: string | null
  naverMapUrl?: string | null
  icon?: SavedPlaceIcon | null
  note?: string | null
}

function withVisibility(row: SavedPlaceRow, actorUserId: string): SavedPlaceWithVisibility {
  return { ...row, ownerIsMe: row.ownerUserId === actorUserId }
}

function validation(message: string): SavedPlaceServiceError {
  return new SavedPlaceServiceError('VALIDATION', message)
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/

function assertNoControlChars(value: string, label: string): void {
  if (CONTROL_CHARS.test(value)) {
    throw validation(`${label} must not contain control characters`)
  }
}

function normalizeAlias(alias: string): string {
  const trimmed = typeof alias === 'string' ? alias.trim() : ''
  assertNoControlChars(trimmed, 'alias')
  if (trimmed.length < 1 || trimmed.length > 30) {
    throw validation('alias must be 1-30 characters')
  }
  return trimmed
}

function normalizeName(name: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  assertNoControlChars(trimmed, 'name')
  if (trimmed.length < 1 || trimmed.length > 100) {
    throw validation('name must be 1-100 characters')
  }
  return trimmed
}

function normalizeOptionalText(
  value: string | null | undefined,
  label: string,
  max: number,
): string | null {
  if (value == null) return null
  if (typeof value !== 'string') {
    throw validation(`${label} must be a string`)
  }
  const trimmed = value.trim()
  assertNoControlChars(trimmed, label)
  if (trimmed.length > max) {
    throw validation(`${label} must be at most ${max} characters`)
  }
  return trimmed === '' ? null : trimmed
}

function assertLatLngPair(lat: number | null, lng: number | null): void {
  if ((lat == null) !== (lng == null)) {
    throw validation('lat and lng must be provided together')
  }
  if (lat != null && lng != null) {
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw validation('lat must be between -90 and 90')
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw validation('lng must be between -180 and 180')
    }
  }
}

function normalizeHttpMapUrl(value: string | null | undefined, label: string): string | null {
  if (value == null) return null
  if (typeof value !== 'string') {
    throw validation(`${label} must be a string`)
  }
  const trimmed = value.trim()
  if (trimmed.length > 2048) {
    throw validation(`${label} must be at most 2048 characters`)
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw validation(`${label} must be a valid http or https URL`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw validation(`${label} must use http or https`)
  }
  return trimmed
}

function normalizeIcon(icon: SavedPlaceIcon | null | undefined, fallback: SavedPlaceIcon): SavedPlaceIcon {
  if (icon == null) return fallback
  if (!ICONS.has(icon)) {
    throw validation('icon is invalid')
  }
  return icon
}

async function myFamilyIds(env: Env, actorUserId: string): Promise<string[]> {
  const rows = await db(env)
    .select({ familyId: familyMembers.familyId })
    .from(familyMembers)
    .where(eq(familyMembers.userId, actorUserId))
  return rows.map((x) => x.familyId)
}

async function isFamilyMember(env: Env, familyId: string, actorUserId: string): Promise<boolean> {
  const [row] = await db(env)
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, actorUserId)))
    .limit(1)
  return Boolean(row)
}

async function assertCanShareToFamily(env: Env, familyId: string | null, actorUserId: string): Promise<void> {
  if (familyId == null) return
  if (!(await isFamilyMember(env, familyId, actorUserId))) {
    throw new SavedPlaceServiceError('FORBIDDEN', 'Only a family member can share a saved place to that family')
  }
}

async function assertAliasAvailable(
  env: Env,
  ownerUserId: string,
  alias: string,
  excludeId?: string,
): Promise<void> {
  // Alias uniqueness is case-insensitive (COLLATE NOCASE unique index).
  const conditions = [
    eq(savedPlaces.ownerUserId, ownerUserId),
    sql`lower(${savedPlaces.alias}) = lower(${alias})`,
  ]
  if (excludeId) conditions.push(ne(savedPlaces.id, excludeId))
  const [existing] = await db(env)
    .select({ id: savedPlaces.id })
    .from(savedPlaces)
    .where(and(...conditions))
    .limit(1)
  if (existing) {
    throw new SavedPlaceServiceError('ALIAS_CONFLICT', 'Alias already exists for this owner')
  }
}

function collectErrorMessages(error: unknown): string {
  const messages: string[] = []
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current != null && !seen.has(current)) {
    seen.add(current)
    if (current instanceof Error) {
      messages.push(current.message)
      current = (current as { cause?: unknown }).cause
    } else {
      messages.push(String(current))
      break
    }
  }
  return messages.join(' ')
}

function isSavedPlaceAliasUniqueViolation(error: unknown): boolean {
  const message = collectErrorMessages(error)
  return (
    /UNIQUE constraint failed/i.test(message) &&
    /(saved_places\.(owner_user_id|alias)|uq_saved_places_owner_alias)/i.test(message)
  )
}

function isForeignKeyViolation(error: unknown): boolean {
  return /FOREIGN KEY constraint failed/i.test(collectErrorMessages(error))
}

/**
 * Loads a place the actor may see. Own places always load (so an owner who left
 * a family can still unshare); family-shared places load for family members
 * only while the owner is still a current member of that family. For writes,
 * a visible non-owner gets FORBIDDEN, while an invisible place is reported as
 * NOT_FOUND (existence is hidden).
 */
async function loadPlace(
  env: Env,
  actor: SavedPlaceActor,
  placeId: string,
  options: { forWrite: boolean },
): Promise<SavedPlaceRow> {
  const [row] = await db(env)
    .select()
    .from(savedPlaces)
    .where(eq(savedPlaces.id, placeId))
    .limit(1)
  if (!row) {
    throw new SavedPlaceServiceError('NOT_FOUND', 'Saved place not found')
  }
  if (row.ownerUserId === actor.actorUserId) {
    return row
  }
  if (row.familyId) {
    const viewerIsMember = await isFamilyMember(env, row.familyId, actor.actorUserId)
    const ownerIsMember = viewerIsMember
      ? await isFamilyMember(env, row.familyId, row.ownerUserId)
      : false
    if (viewerIsMember && ownerIsMember) {
      if (!options.forWrite) return row
      throw new SavedPlaceServiceError('FORBIDDEN', 'Only the owner can modify a saved place')
    }
  }
  throw new SavedPlaceServiceError('NOT_FOUND', 'Saved place not found')
}

export async function listSavedPlaces(
  env: Env,
  actor: SavedPlaceActor,
  familyId?: string | null,
): Promise<SavedPlaceWithVisibility[]> {
  const filter = familyId?.trim() ? familyId.trim() : null
  const familyIds = await myFamilyIds(env, actor.actorUserId)
  // A family-shared place is visible to other members only while its owner is
  // still a current member of that family (EXISTS over family_members).
  const ownerIsFamilyMember = sql`EXISTS (SELECT 1 FROM family_members WHERE family_members.user_id = ${savedPlaces.ownerUserId} AND family_members.family_id = ${savedPlaces.familyId})`
  const visibleByFamily = familyIds.length
    ? or(
        eq(savedPlaces.ownerUserId, actor.actorUserId),
        and(inArray(savedPlaces.familyId, familyIds), ownerIsFamilyMember),
      )
    : eq(savedPlaces.ownerUserId, actor.actorUserId)
  const conditions = [visibleByFamily]
  if (filter) conditions.push(eq(savedPlaces.familyId, filter))

  const rows = await db(env)
    .select()
    .from(savedPlaces)
    .where(and(...conditions))
    .orderBy(asc(savedPlaces.createdAt), asc(savedPlaces.alias))
  return rows.map((row) => withVisibility(row, actor.actorUserId))
}

export async function getSavedPlace(
  env: Env,
  actor: SavedPlaceActor,
  placeId: string,
): Promise<SavedPlaceWithVisibility> {
  const row = await loadPlace(env, actor, placeId, { forWrite: false })
  return withVisibility(row, actor.actorUserId)
}

export async function createSavedPlace(
  env: Env,
  actor: SavedPlaceActor,
  input: CreateSavedPlaceInput,
): Promise<SavedPlaceWithVisibility> {
  const alias = normalizeAlias(input.alias)
  const name = normalizeName(input.name)
  const lat = input.lat ?? null
  const lng = input.lng ?? null
  assertLatLngPair(lat, lng)
  const googleMapUrl = normalizeHttpMapUrl(input.googleMapUrl, 'googleMapUrl')
  const naverMapUrl = normalizeHttpMapUrl(input.naverMapUrl, 'naverMapUrl')
  const address = normalizeOptionalText(input.address, 'address', 500)
  const note = normalizeOptionalText(input.note, 'note', 1000)
  const familyId = input.familyId ?? null
  await assertCanShareToFamily(env, familyId, actor.actorUserId)
  await assertAliasAvailable(env, actor.actorUserId, alias)

  const timestamp = now()
  const place = {
    id: uuid(),
    ownerUserId: actor.actorUserId,
    familyId,
    alias,
    name,
    address,
    lat,
    lng,
    googleMapUrl,
    naverMapUrl,
    icon: normalizeIcon(input.icon, 'pin'),
    note,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
  }

  try {
    await db(env).insert(savedPlaces).values(place)
  } catch (error) {
    if (isSavedPlaceAliasUniqueViolation(error)) {
      throw new SavedPlaceServiceError('ALIAS_CONFLICT', 'Alias already exists for this owner')
    }
    if (familyId != null && isForeignKeyViolation(error)) {
      throw new SavedPlaceServiceError(
        'FORBIDDEN',
        'Only a family member can share a saved place to that family',
      )
    }
    throw error
  }
  return withVisibility(place, actor.actorUserId)
}

export async function updateSavedPlace(
  env: Env,
  actor: SavedPlaceActor,
  placeId: string,
  input: UpdateSavedPlaceInput,
): Promise<SavedPlaceWithVisibility> {
  assertPositiveVersion(input.version)
  const row = await loadPlace(env, actor, placeId, { forWrite: true })
  if (row.version !== input.version) {
    throw new SavedPlaceServiceError('VERSION_CONFLICT', 'Saved place changed')
  }

  const alias = input.alias === undefined ? row.alias : normalizeAlias(input.alias)
  const name = input.name === undefined ? row.name : normalizeName(input.name)
  const lat = input.lat === undefined ? row.lat : input.lat
  const lng = input.lng === undefined ? row.lng : input.lng
  assertLatLngPair(lat, lng)
  const googleMapUrl =
    input.googleMapUrl === undefined ? row.googleMapUrl : normalizeHttpMapUrl(input.googleMapUrl, 'googleMapUrl')
  const naverMapUrl =
    input.naverMapUrl === undefined ? row.naverMapUrl : normalizeHttpMapUrl(input.naverMapUrl, 'naverMapUrl')
  const address =
    input.address === undefined ? row.address : normalizeOptionalText(input.address, 'address', 500)
  const note = input.note === undefined ? row.note : normalizeOptionalText(input.note, 'note', 1000)

  const familyId = input.familyId === undefined ? row.familyId : input.familyId
  // Any non-null family_id is re-validated against current membership, even
  // when unchanged; only unsharing (familyId: null) skips the check, so an
  // owner who left a family can still unshare but cannot keep editing a
  // place while it remains shared to that family.
  if (familyId != null) {
    await assertCanShareToFamily(env, familyId, actor.actorUserId)
  }
  if (alias !== row.alias) {
    await assertAliasAvailable(env, actor.actorUserId, alias, placeId)
  }

  const database = db(env)
  let updated: SavedPlaceRow | undefined
  try {
    ;[updated] = await database
      .update(savedPlaces)
      .set({
        familyId,
        alias,
        name,
        address,
        lat,
        lng,
        googleMapUrl,
        naverMapUrl,
        icon: normalizeIcon(input.icon, row.icon as SavedPlaceIcon),
        note,
        updatedAt: now(),
        version: row.version + 1,
      })
      .where(
        and(
          eq(savedPlaces.id, placeId),
          eq(savedPlaces.ownerUserId, actor.actorUserId),
          eq(savedPlaces.version, input.version),
        ),
      )
      .returning()
  } catch (error) {
    if (isSavedPlaceAliasUniqueViolation(error)) {
      throw new SavedPlaceServiceError('ALIAS_CONFLICT', 'Alias already exists for this owner')
    }
    if (familyId != null && isForeignKeyViolation(error)) {
      throw new SavedPlaceServiceError(
        'FORBIDDEN',
        'Only a family member can share a saved place to that family',
      )
    }
    throw error
  }

  if (!updated) {
    throw new SavedPlaceServiceError('VERSION_CONFLICT', 'Saved place changed')
  }
  return withVisibility(updated, actor.actorUserId)
}

export async function deleteSavedPlace(
  env: Env,
  actor: SavedPlaceActor,
  placeId: string,
  version: number,
): Promise<{ ok: true }> {
  assertPositiveVersion(version)
  const row = await loadPlace(env, actor, placeId, { forWrite: true })
  if (row.version !== version) {
    throw new SavedPlaceServiceError('VERSION_CONFLICT', 'Saved place changed')
  }

  const deleted = await db(env)
    .delete(savedPlaces)
    .where(
      and(
        eq(savedPlaces.id, placeId),
        eq(savedPlaces.ownerUserId, actor.actorUserId),
        eq(savedPlaces.version, version),
      ),
    )
    .returning()

  if (!deleted.length) {
    throw new SavedPlaceServiceError('VERSION_CONFLICT', 'Saved place changed')
  }
  return { ok: true as const }
}
