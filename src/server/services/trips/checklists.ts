import { and, asc, desc, eq } from 'drizzle-orm'
import { generateKeyBetween } from '../../../core/lib/fractional-index'
import { db, type Env } from '../../db/client'
import { tripChecklistItems } from '../../db/schema'
import { notifyUsers } from '../push'
import {
  assertPositiveVersion,
  quietTripUpdate,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
} from './shared'

export type ChecklistScope = 'SHARED' | 'PERSONAL'

export interface CreateChecklistItemInput {
  scope: ChecklistScope
  title: string
  assigneeUserId?: string | null
  isChecked?: boolean
}

export interface UpdateChecklistItemInput {
  version: number
  title?: string
  isChecked?: boolean
  assigneeUserId?: string | null
  beforeId?: string
  afterId?: string
}

export async function listChecklists(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  const rows = await db(env)
    .select()
    .from(tripChecklistItems)
    .where(eq(tripChecklistItems.tripId, actor.tripId))
  return rows.filter((r) => r.scope === 'SHARED' || r.assigneeUserId === actor.actorUserId)
}

export async function createChecklistItem(
  env: Env,
  actor: TripActor,
  input: CreateChecklistItemInput,
) {
  requireTripPermission(actor, 'edit')
  if (actor.actorRole === 'GUEST' && input.scope !== 'PERSONAL') {
    throw new TripServiceError('FORBIDDEN', 'Guests can only add personal checklist items')
  }

  const database = db(env)
  const [last] = await database
    .select({ key: tripChecklistItems.sortOrder })
    .from(tripChecklistItems)
    .where(eq(tripChecklistItems.tripId, actor.tripId))
    .orderBy(desc(tripChecklistItems.sortOrder))
    .limit(1)

  const item = {
    id: uuid(),
    tripId: actor.tripId,
    scope: input.scope,
    title: input.title,
    assigneeUserId: input.scope === 'PERSONAL' ? actor.actorUserId : input.assigneeUserId ?? null,
    isChecked: input.isChecked ?? false,
    sortOrder: generateKeyBetween(last?.key ?? null, null),
    version: 1,
  }
  await database.insert(tripChecklistItems).values(item)
  return item
}

export async function updateChecklistItem(
  env: Env,
  actor: TripActor,
  itemId: string,
  input: UpdateChecklistItemInput,
) {
  requireTripPermission(actor, 'edit')
  const database = db(env)
  const [row] = await database
    .select()
    .from(tripChecklistItems)
    .where(and(eq(tripChecklistItems.id, itemId), eq(tripChecklistItems.tripId, actor.tripId)))
    .limit(1)

  if (!row || (row.scope === 'PERSONAL' && row.assigneeUserId !== actor.actorUserId)) {
    throw new TripServiceError('NOT_FOUND', 'Checklist item not found')
  }
  if (
    row.scope === 'PERSONAL' &&
    input.assigneeUserId !== undefined &&
    input.assigneeUserId !== row.assigneeUserId
  ) {
    throw new TripServiceError('FORBIDDEN', 'Personal checklist items cannot be reassigned')
  }
  if (actor.actorRole === 'GUEST') {
    if (row.scope === 'SHARED') {
      throw new TripServiceError('FORBIDDEN', 'Guests cannot edit shared checklist items')
    }
    if (input.assigneeUserId !== undefined) {
      throw new TripServiceError('FORBIDDEN', 'Guests cannot reassign checklist items')
    }
  }

  assertPositiveVersion(input.version)
  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Checklist changed')
  }

  let sortOrder = row.sortOrder
  if (input.beforeId || input.afterId) {
    const rows = await database
      .select({ id: tripChecklistItems.id, key: tripChecklistItems.sortOrder })
      .from(tripChecklistItems)
      .where(eq(tripChecklistItems.tripId, row.tripId))
      .orderBy(asc(tripChecklistItems.sortOrder))
    const remaining = rows.filter((x) => x.id !== row.id)
    const bi = remaining.findIndex((x) => x.id === input.beforeId)
    const ai = remaining.findIndex((x) => x.id === input.afterId)
    const left = input.afterId ? remaining[ai]?.key ?? null : bi > 0 ? remaining[bi - 1]!.key : null
    const right = input.beforeId
      ? remaining[bi]?.key ?? null
      : ai >= 0
        ? remaining[ai + 1]?.key ?? null
        : null
    sortOrder = generateKeyBetween(left, right)
  }

  const [updated] = await database
    .update(tripChecklistItems)
    .set({
      title: input.title ?? row.title,
      isChecked: input.isChecked ?? row.isChecked,
      assigneeUserId:
        input.assigneeUserId === undefined ? row.assigneeUserId : input.assigneeUserId,
      sortOrder,
      version: row.version + 1,
    })
    .where(and(eq(tripChecklistItems.id, row.id), eq(tripChecklistItems.version, input.version)))
    .returning()

  if (!updated) {
    throw new TripServiceError('VERSION_CONFLICT', 'Checklist changed')
  }

  if (updated.scope === 'SHARED' && updated.isChecked !== row.isChecked) {
    await quietTripUpdate(
      env,
      updated.tripId,
      actor.actorUserId,
      'CHECKLIST_CHANGED',
      updated.title,
    )
  }
  if (
    updated.scope === 'SHARED' &&
    updated.assigneeUserId &&
    updated.assigneeUserId !== row.assigneeUserId
  ) {
    await notifyUsers(env, [updated.assigneeUserId], {
      type: 'CHECKLIST_ASSIGNEE',
      title: '준비물 담당으로 지정되었습니다',
      body: updated.title,
      linkUrl: `/trips/${encodeURIComponent(updated.tripId)}/checklists`,
    }).catch((error) => console.error('Checklist notification failed', error))
  }

  return updated
}

export async function deleteChecklistItem(
  env: Env,
  actor: TripActor,
  itemId: string,
  options?: { version?: number },
) {
  requireTripPermission(actor, 'edit')
  const database = db(env)
  const [row] = await database
    .select()
    .from(tripChecklistItems)
    .where(and(eq(tripChecklistItems.id, itemId), eq(tripChecklistItems.tripId, actor.tripId)))
    .limit(1)

  if (!row || (row.scope === 'PERSONAL' && row.assigneeUserId !== actor.actorUserId)) {
    throw new TripServiceError('NOT_FOUND', 'Checklist item not found')
  }
  if (actor.actorRole === 'GUEST' && row.scope === 'SHARED') {
    throw new TripServiceError('FORBIDDEN', 'Guests cannot edit shared checklist items')
  }

  if (options?.version !== undefined) {
    assertPositiveVersion(options.version)
    if (row.version !== options.version) {
      throw new TripServiceError('VERSION_CONFLICT', 'Checklist changed')
    }
    const deleted = await database
      .delete(tripChecklistItems)
      .where(
        and(
          eq(tripChecklistItems.id, itemId),
          eq(tripChecklistItems.tripId, actor.tripId),
          eq(tripChecklistItems.version, options.version),
        ),
      )
      .returning()
    if (!deleted.length) {
      throw new TripServiceError('VERSION_CONFLICT', 'Checklist changed')
    }
  } else {
    await database.delete(tripChecklistItems).where(eq(tripChecklistItems.id, itemId))
  }

  return { ok: true as const }
}
