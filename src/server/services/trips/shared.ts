import { asc, eq } from 'drizzle-orm'
import { generateKeyBetween } from '../../../core/lib/fractional-index'
import { canTrip, type TripAction, type TripRole } from '../../../core/lib/policy'
import { db, type Database, type Env } from '../../db/client'
import { tripItineraryItems, tripParticipants } from '../../db/schema'
import { recordInApp } from '../push'

export type TripActorRole = 'ORGANIZER' | 'MEMBER' | 'GUEST' | 'VIEWER'

export interface TripActor {
  tripId: string
  actorUserId: string
  actorRole: TripActorRole
}

export interface TripUserActor {
  actorUserId: string
}

export type TripServiceErrorCode = 'NOT_FOUND' | 'VERSION_CONFLICT' | 'VALIDATION' | 'FORBIDDEN'

export type TripHttpStatus = 400 | 403 | 404 | 409

const DEFAULT_ERROR_STATUS: Record<TripServiceErrorCode, TripHttpStatus> = {
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  VALIDATION: 400,
  FORBIDDEN: 403,
}

/**
 * Domain error thrown by trip service functions so HTTP routes or MCP handlers
 * can map failures without coupling services to Hono types.
 */
export class TripServiceError extends Error {
  readonly code: TripServiceErrorCode
  readonly status: TripHttpStatus
  readonly responseCode: string

  constructor(
    code: TripServiceErrorCode,
    message: string,
    options?: { responseCode?: string; status?: TripHttpStatus },
  ) {
    super(message)
    this.name = 'TripServiceError'
    this.code = code
    this.status = options?.status ?? DEFAULT_ERROR_STATUS[code]
    this.responseCode = options?.responseCode ?? (code === 'VALIDATION' ? 'VALIDATION_ERROR' : code)
  }
}

export const uuid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()

export function requireTripPermission(
  actor: TripActor,
  action: TripAction,
  options?: { forbidGuest?: boolean; guestMessage?: string },
): void {
  if (!canTrip(actor.actorRole as TripRole, action)) {
    throw new TripServiceError('FORBIDDEN', 'Insufficient trip permissions')
  }
  if (options?.forbidGuest && actor.actorRole === 'GUEST') {
    throw new TripServiceError(
      'FORBIDDEN',
      options.guestMessage ?? 'Guests cannot edit this trip content',
    )
  }
}

export function assertPositiveVersion(version: number, label = 'version'): void {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new TripServiceError('VALIDATION', `Invalid ${label}`)
  }
}

export async function quietTripUpdate(
  env: Env,
  tripId: string,
  actorUserId: string,
  type: string,
  body: string,
): Promise<void> {
  const participants = await db(env)
    .select({ userId: tripParticipants.userId })
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, tripId))
  await recordInApp(
    env,
    participants.map((p) => p.userId).filter((id) => id !== actorUserId),
    {
      type,
      title: '정보가 변경되었습니다',
      body,
      linkUrl: `/trips/${encodeURIComponent(tripId)}`,
    },
  )
}

export async function quietExpenseUpdate(
  env: Env,
  tripId: string,
  actorUserId: string,
  body: string,
): Promise<void> {
  const people = await db(env)
    .select({ userId: tripParticipants.userId })
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, tripId))
  await recordInApp(
    env,
    people.map((p) => p.userId).filter((id) => id !== actorUserId),
    {
      type: 'EXPENSE_CHANGED',
      title: '지출 내역이 변경되었습니다',
      body,
      linkUrl: `/trips/${encodeURIComponent(tripId)}/expenses`,
    },
  )
}

export async function itineraryInsertionKey(
  database: Database,
  tripId: string,
  beforeId?: string,
  afterId?: string,
): Promise<string | null> {
  const rows = await database
    .select({ id: tripItineraryItems.id, key: tripItineraryItems.sortOrder })
    .from(tripItineraryItems)
    .where(eq(tripItineraryItems.tripId, tripId))
    .orderBy(asc(tripItineraryItems.sortOrder))
  const bi = beforeId ? rows.findIndex((x) => x.id === beforeId) : -1
  const ai = afterId ? rows.findIndex((x) => x.id === afterId) : -1
  if ((beforeId && bi < 0) || (afterId && ai < 0) || (beforeId && afterId && ai >= bi)) {
    return null
  }
  const left = afterId
    ? rows[ai]!.key
    : beforeId
      ? bi > 0
        ? rows[bi - 1]!.key
        : null
      : rows.at(-1)?.key ?? null
  const right = beforeId ? rows[bi]!.key : afterId ? rows[ai + 1]?.key ?? null : null
  return generateKeyBetween(left, right)
}
