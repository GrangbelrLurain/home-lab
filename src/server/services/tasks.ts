import { and, asc, desc, eq } from 'drizzle-orm'
import { Module } from '../../core/constants/domain'
import { generateKeyBetween, generateNKeysBetween } from '../../core/lib/fractional-index'
import { canFamily, type FamilyAction, type FamilyRole } from '../../core/lib/policy'
import {
  filterFamilyTasks,
  isValidCalendarDate,
  tallyPollVotes,
  validatePollOptions,
  type FamilyTaskKind,
} from '../../core/lib/tasks'
import { db, type Env } from '../db/client'
import {
  families,
  familyMembers,
  familyPollOptions,
  familyPolls,
  familyPollVotes,
  familyTasks,
} from '../db/schema'
import { recordInApp } from './push'

export interface FamilyTaskActor {
  familyId: string
  actorUserId: string
  actorRole: FamilyRole
}

export type FamilyTaskServiceErrorCode = 'NOT_FOUND' | 'VERSION_CONFLICT' | 'VALIDATION' | 'FORBIDDEN'
export type FamilyTaskHttpStatus = 400 | 403 | 404 | 409

const DEFAULT_ERROR_STATUS: Record<FamilyTaskServiceErrorCode, FamilyTaskHttpStatus> = {
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  VALIDATION: 400,
  FORBIDDEN: 403,
}

export class FamilyTaskServiceError extends Error {
  readonly code: FamilyTaskServiceErrorCode
  readonly status: FamilyTaskHttpStatus
  readonly responseCode: string

  constructor(code: FamilyTaskServiceErrorCode, message: string, options?: { responseCode?: string; status?: FamilyTaskHttpStatus }) {
    super(message)
    this.name = 'FamilyTaskServiceError'
    this.code = code
    this.status = options?.status ?? DEFAULT_ERROR_STATUS[code]
    this.responseCode = options?.responseCode ?? (code === 'VALIDATION' ? 'VALIDATION_ERROR' : code)
  }
}

const uuid = () => crypto.randomUUID()
const now = () => new Date().toISOString()

export function assertPositiveVersion(version: number, label = 'version'): void {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new FamilyTaskServiceError('VALIDATION', `Invalid ${label}`)
  }
}

/**
 * Revalidates membership, the tasks module flag, and the role permission for
 * every operation. Routes already run familyAccess, but services stay safe
 * when called directly: non-members are indistinguishable from missing
 * families (404), under-privileged members get 403.
 */
async function requireFamilyContext(env: Env, actor: FamilyTaskActor, action: FamilyAction) {
  const database = db(env)
  const [membership] = await database
    .select({ role: familyMembers.role })
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, actor.familyId), eq(familyMembers.userId, actor.actorUserId)))
    .limit(1)
  if (!membership) throw new FamilyTaskServiceError('NOT_FOUND', 'Family not found')
  const role = membership.role as NonNullable<FamilyRole>
  if (!canFamily(role, action)) {
    throw new FamilyTaskServiceError('FORBIDDEN', 'Insufficient family permissions')
  }
  const [family] = await database
    .select({ enabledFeatures: families.enabledFeatures })
    .from(families)
    .where(eq(families.id, actor.familyId))
    .limit(1)
  if (!family) throw new FamilyTaskServiceError('NOT_FOUND', 'Family not found')
  if (!family.enabledFeatures.includes(Module.TASKS)) {
    throw new FamilyTaskServiceError('FORBIDDEN', 'Tasks are not enabled for this family', {
      responseCode: 'FEATURE_DISABLED',
    })
  }
  return { database, role }
}

function requireEditRole(actor: FamilyTaskActor): void {
  if (!canFamily(actor.actorRole, 'edit')) {
    throw new FamilyTaskServiceError('FORBIDDEN', 'Insufficient family permissions')
  }
}

async function assertAssigneeIsMember(
  database: ReturnType<typeof db>,
  familyId: string,
  assigneeUserId: string | null | undefined,
): Promise<void> {
  if (!assigneeUserId) return
  const [member] = await database
    .select({ id: familyMembers.id, role: familyMembers.role })
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, assigneeUserId)))
    .limit(1)
  // A VIEWER can never complete a chore, so they cannot be assigned one
  // either (calendar `person` stays role-agnostic: it is a subject, not a worker).
  if (!member || member.role === 'VIEWER') {
    throw new FamilyTaskServiceError('VALIDATION', 'Assignee must be an owner or member of this family', {
      responseCode: 'INVALID_ASSIGNEE',
    })
  }
}

function assertDueDate(dueDate: string | null | undefined): void {
  if (dueDate !== undefined && dueDate !== null && !isValidCalendarDate(dueDate)) {
    throw new FamilyTaskServiceError('VALIDATION', 'dueDate must be a YYYY-MM-DD date')
  }
}

interface KindRow {
  id: string
  key: string
  version: number
  createdAt: string
}

async function loadKindRows(
  database: ReturnType<typeof db>,
  familyId: string,
  kind: FamilyTaskKind,
): Promise<KindRow[]> {
  return database
    .select({
      id: familyTasks.id,
      key: familyTasks.sortOrder,
      version: familyTasks.version,
      createdAt: familyTasks.createdAt,
    })
    .from(familyTasks)
    .where(and(eq(familyTasks.familyId, familyId), eq(familyTasks.kind, kind)))
    .orderBy(asc(familyTasks.sortOrder), asc(familyTasks.createdAt), asc(familyTasks.id))
}

function isValidFractionalKey(key: string): boolean {
  return /^[0-9A-Za-z]+$/.test(key) && !key.endsWith('0')
}

/**
 * Renumbers one kind's rows (excluding `excludeId`) to fresh, strictly
 * increasing keys in their current display order. One constant-binding
 * json_each batch, guarded by a snapshot anchor on the family row exactly
 * like the itinerary time-sort: if any row changed since the snapshot, the
 * anchor matches nothing and the apply statement is skipped (changes()=1
 * chain), so callers can simply reload and retry. Renumbered rows get
 * version+1 so stale clients conflict instead of silently winning.
 */
async function renumberKindRows(
  env: Env,
  familyId: string,
  kind: FamilyTaskKind,
  excludeId: string,
  snapshotRows: readonly KindRow[],
): Promise<boolean> {
  const rows = snapshotRows.filter((row) => row.id !== excludeId)
  if (!rows.length) return false
  const keys = generateNKeysBetween(null, null, rows.length)
  const payloadJson = JSON.stringify(rows.map((row, index) => ({ id: row.id, k: keys[index] })))
  const snapshotJson = JSON.stringify(rows.map((row) => ({ id: row.id, v: row.version, s: row.key })))
  const anchor = env.DB.prepare(
    `UPDATE families SET version=version WHERE id=? AND NOT EXISTS (SELECT 1 FROM family_tasks t WHERE t.family_id=? AND t.kind=? AND t.id<>? AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=t.id AND json_extract(j.value,'$.v')=t.version AND json_extract(j.value,'$.s')=t.sort_order)) AND (SELECT COUNT(*) FROM family_tasks WHERE family_id=? AND kind=? AND id<>?)=?`,
  ).bind(familyId, familyId, kind, excludeId, snapshotJson, familyId, kind, excludeId, rows.length)
  const apply = env.DB.prepare(
    `UPDATE family_tasks SET sort_order=json_extract(j.value,'$.k'), version=version+1 FROM json_each(?) j WHERE family_tasks.family_id=? AND family_tasks.kind=? AND family_tasks.id<>? AND changes()=1 AND json_extract(j.value,'$.id')=family_tasks.id`,
  ).bind(payloadJson, familyId, kind, excludeId)
  const results = await env.DB.batch([anchor, apply] as D1PreparedStatement[])
  return Number((results[1] as D1Result).meta?.changes ?? 0) === rows.length
}

/**
 * Sort key that places taskId immediately before beforeId / after afterId
 * within its kind. Duplicate/inverted anchor keys (left >= right) are
 * repaired by renumbering the kind list and retrying, so a move between two
 * tasks that share a sortOrder never surfaces the fractional-index Error as
 * a 500.
 */
async function insertionKey(
  env: Env,
  database: ReturnType<typeof db>,
  task: { id: string; familyId: string; kind: FamilyTaskKind },
  beforeId?: string,
  afterId?: string,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = await loadKindRows(database, task.familyId, task.kind)
    const remaining = rows.filter((x) => x.id !== task.id)
    const bi = beforeId ? remaining.findIndex((x) => x.id === beforeId) : -1
    const ai = afterId ? remaining.findIndex((x) => x.id === afterId) : -1
    if ((beforeId && bi < 0) || (afterId && ai < 0) || (beforeId && afterId && ai >= bi)) {
      throw new FamilyTaskServiceError('VALIDATION', 'Move anchors must belong to the same family and kind')
    }
    const left = afterId ? remaining[ai]!.key : bi > 0 ? remaining[bi - 1]!.key : null
    // With both anchors, place the task immediately after afterId: when the
    // anchors are not adjacent, generating between their far-apart keys can
    // land exactly on an intermediate task's key and create a new duplicate.
    const right = beforeId
      ? afterId && bi > ai + 1
        ? remaining[ai + 1]!.key
        : (remaining[bi]?.key ?? null)
      : ai >= 0
        ? (remaining[ai + 1]?.key ?? null)
        : null
    const needsRepair =
      (left !== null && right !== null && left >= right) ||
      (left !== null && !isValidFractionalKey(left)) ||
      (right !== null && !isValidFractionalKey(right))
    if (!needsRepair) {
      try {
        const candidate = generateKeyBetween(left, right)
        if (!remaining.some((x) => x.key === candidate)) return candidate
        // Candidate collides with an existing key: renumber and retry.
      } catch {
        // fall through to repair below
      }
    }
    await renumberKindRows(env, task.familyId, task.kind, task.id, remaining)
  }
  // Last resort (repeated concurrent churn): append after the current last
  // key instead of failing the move with a 500.
  const rows = await loadKindRows(database, task.familyId, task.kind)
  const remaining = rows.filter((x) => x.id !== task.id)
  const last = remaining[remaining.length - 1]?.key ?? null
  if (last === null) return generateKeyBetween(null, null)
  if (isValidFractionalKey(last)) {
    try {
      return generateKeyBetween(last, null)
    } catch {
      // fall through
    }
  }
  return `${last}V`
}

/** Sort key at the very end of a kind list (used when a task changes kind). */
async function endSortKey(
  env: Env,
  database: ReturnType<typeof db>,
  familyId: string,
  kind: FamilyTaskKind,
  excludeId: string,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = await loadKindRows(database, familyId, kind)
    const remaining = rows.filter((x) => x.id !== excludeId)
    const last = remaining[remaining.length - 1]?.key ?? null
    if (last === null) return generateKeyBetween(null, null)
    if (isValidFractionalKey(last)) {
      try {
        return generateKeyBetween(last, null)
      } catch {
        // fall through to repair
      }
    }
    await renumberKindRows(env, familyId, kind, excludeId, remaining)
  }
  const rows = await loadKindRows(database, familyId, kind)
  const remaining = rows.filter((x) => x.id !== excludeId)
  const last = remaining[remaining.length - 1]?.key ?? null
  return last === null ? generateKeyBetween(null, null) : `${last}V`
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export interface CreateFamilyTaskInput {
  kind: FamilyTaskKind
  title: string
  note?: string | null
  assigneeUserId?: string | null
  dueDate?: string | null
  isPinned?: boolean
}

export interface UpdateFamilyTaskInput {
  version: number
  kind?: FamilyTaskKind
  title?: string
  note?: string | null
  assigneeUserId?: string | null
  isDone?: boolean
  dueDate?: string | null
  isPinned?: boolean
  beforeId?: string
  afterId?: string
}

export interface ListFamilyTasksInput {
  kind?: FamilyTaskKind | null
  done?: boolean | null
}

export async function listFamilyTasks(env: Env, actor: FamilyTaskActor, input: ListFamilyTasksInput = {}) {
  await requireFamilyContext(env, actor, 'view')
  const rows = await db(env)
    .select()
    .from(familyTasks)
    .where(eq(familyTasks.familyId, actor.familyId))
  return filterFamilyTasks(rows, input)
}

export async function createFamilyTask(env: Env, actor: FamilyTaskActor, input: CreateFamilyTaskInput) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const title = input.title.trim()
  if (!title) throw new FamilyTaskServiceError('VALIDATION', 'title is required')
  assertDueDate(input.dueDate)
  await assertAssigneeIsMember(database, actor.familyId, input.assigneeUserId)

  const timestamp = now()
  const taskId = uuid()
  const note = input.note?.trim() ? input.note.trim() : null
  const assigneeUserId = input.assigneeUserId ?? null
  const dueDate = input.dueDate ?? null
  const isPinned = input.kind === 'NOTICE' ? Boolean(input.isPinned) : false

  // Atomic append: the candidate key is derived from the current last key
  // and inserted in a single INSERT ... SELECT ... WHERE NOT EXISTS
  // statement, so two concurrent creates that read the same last key cannot
  // both land on it — the loser sees the winner's row in its NOT EXISTS
  // check and retries against the new tail. After several collisions a
  // fully SQL-side max||'V' insert (still one statement) guarantees progress.
  const insertColumns =
    'INSERT INTO family_tasks(id,family_id,kind,title,note,assignee_user_id,is_done,done_by,done_at,due_date,sort_order,is_pinned,created_by,created_at,updated_at,version)'
  let sortOrder: string | null = null
  for (let attempt = 0; attempt < 5 && sortOrder === null; attempt++) {
    const [last] = await database
      .select({ key: familyTasks.sortOrder })
      .from(familyTasks)
      .where(and(eq(familyTasks.familyId, actor.familyId), eq(familyTasks.kind, input.kind)))
      .orderBy(desc(familyTasks.sortOrder))
      .limit(1)
    let candidate: string
    try {
      candidate = generateKeyBetween(last?.key ?? null, null)
    } catch {
      // The stored tail key is not a valid fractional key: renumber, retry.
      const rows = await loadKindRows(database, actor.familyId, input.kind)
      await renumberKindRows(env, actor.familyId, input.kind, taskId, rows)
      continue
    }
    const result = await env.DB.prepare(
      `${insertColumns} SELECT ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM family_tasks WHERE family_id=? AND kind=? AND sort_order=?)`,
    )
      .bind(
        taskId, actor.familyId, input.kind, title, note, assigneeUserId,
        dueDate, candidate, isPinned ? 1 : 0, actor.actorUserId, timestamp, timestamp,
        actor.familyId, input.kind, candidate,
      )
      .run()
    if (Number(result.meta?.changes ?? 0) === 1) sortOrder = candidate
  }
  if (sortOrder === null) {
    await env.DB.prepare(
      `${insertColumns} SELECT ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, CASE WHEN (SELECT MAX(sort_order) FROM family_tasks WHERE family_id=? AND kind=?) IS NULL THEN 'Vzzzz' ELSE (SELECT MAX(sort_order) FROM family_tasks WHERE family_id=? AND kind=?) || 'V' END, ?, ?, ?, ?, 1`,
    )
      .bind(
        taskId, actor.familyId, input.kind, title, note, assigneeUserId,
        dueDate, actor.familyId, input.kind, actor.familyId, input.kind,
        isPinned ? 1 : 0, actor.actorUserId, timestamp, timestamp,
      )
      .run()
    const [inserted] = await database
      .select({ key: familyTasks.sortOrder })
      .from(familyTasks)
      .where(eq(familyTasks.id, taskId))
      .limit(1)
    sortOrder = inserted?.key ?? generateKeyBetween(null, null)
  }

  const task = {
    id: taskId,
    familyId: actor.familyId,
    kind: input.kind,
    title,
    note,
    assigneeUserId,
    isDone: false,
    doneBy: null,
    doneAt: null,
    dueDate,
    sortOrder,
    isPinned,
    createdBy: actor.actorUserId,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
  }

  if (input.kind === 'NOTICE') {
    const members = await database
      .select({ userId: familyMembers.userId })
      .from(familyMembers)
      .where(eq(familyMembers.familyId, actor.familyId))
    await recordInApp(
      env,
      members.map((m) => m.userId).filter((id) => id !== actor.actorUserId),
      {
        type: 'TASK_NOTICE',
        title: '새 공지가 등록되었습니다',
        body: title,
        linkUrl: `/tasks?familyId=${encodeURIComponent(actor.familyId)}&tab=notice`,
      },
    ).catch((error) => console.error('Notice notification failed', error))
  }

  return task
}

async function loadTask(database: ReturnType<typeof db>, actor: FamilyTaskActor, taskId: string) {
  const [row] = await database
    .select()
    .from(familyTasks)
    .where(and(eq(familyTasks.id, taskId), eq(familyTasks.familyId, actor.familyId)))
    .limit(1)
  if (!row) throw new FamilyTaskServiceError('NOT_FOUND', 'Task not found')
  return row
}

/** Single-task fetch (same family-scoped 404 as loadTask) for 409 recovery in clients. */
export async function getFamilyTask(env: Env, actor: FamilyTaskActor, taskId: string) {
  const { database } = await requireFamilyContext(env, actor, 'view')
  return loadTask(database, actor, taskId)
}

export async function updateFamilyTask(
  env: Env,
  actor: FamilyTaskActor,
  taskId: string,
  input: UpdateFamilyTaskInput,
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadTask(database, actor, taskId)

  assertPositiveVersion(input.version)
  if (row.version !== input.version) {
    throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  }
  if (input.title !== undefined && !input.title.trim()) {
    throw new FamilyTaskServiceError('VALIDATION', 'title is required')
  }
  assertDueDate(input.dueDate)
  // Only validate a newly assigned/changed assignee. Re-sending the stored
  // value (e.g. a legacy VIEWER assignee on a non-CHORE task, where the web
  // form has no assignee control) must not block unrelated edits.
  if (input.assigneeUserId !== undefined && input.assigneeUserId !== row.assigneeUserId) {
    await assertAssigneeIsMember(database, actor.familyId, input.assigneeUserId)
  }

  const nextKind = input.kind ?? row.kind
  let sortOrder = row.sortOrder
  if (input.beforeId || input.afterId) {
    sortOrder = await insertionKey(
      env,
      database,
      { id: row.id, familyId: row.familyId, kind: nextKind },
      input.beforeId,
      input.afterId,
    )
  } else if (nextKind !== row.kind) {
    // Kind change without anchors: never carry the old kind's key into the
    // new list (it can collide there). Assignee/dueDate are kept as-is.
    sortOrder = await endSortKey(env, database, row.familyId, nextKind, row.id)
  }

  const timestamp = now()
  const nextIsDone = input.isDone ?? row.isDone
  const [updated] = await database
    .update(familyTasks)
    .set({
      kind: nextKind,
      title: input.title !== undefined ? input.title.trim() : row.title,
      note: input.note === undefined ? row.note : input.note?.trim() ? input.note.trim() : null,
      assigneeUserId: input.assigneeUserId === undefined ? row.assigneeUserId : input.assigneeUserId,
      isDone: nextIsDone,
      doneBy: nextIsDone ? (row.isDone ? row.doneBy : actor.actorUserId) : null,
      doneAt: nextIsDone ? (row.isDone ? row.doneAt : timestamp) : null,
      dueDate: input.dueDate === undefined ? row.dueDate : input.dueDate,
      isPinned: nextKind === 'NOTICE' ? (input.isPinned ?? row.isPinned) : false,
      sortOrder,
      updatedAt: timestamp,
      version: row.version + 1,
    })
    .where(and(eq(familyTasks.id, row.id), eq(familyTasks.familyId, actor.familyId), eq(familyTasks.version, input.version)))
    .returning()
  if (!updated) throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  return updated
}

export async function toggleFamilyTask(
  env: Env,
  actor: FamilyTaskActor,
  taskId: string,
  options: { version: number },
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadTask(database, actor, taskId)
  assertPositiveVersion(options.version)
  if (row.version !== options.version) {
    throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  }
  const timestamp = now()
  const nextIsDone = !row.isDone
  const where = and(
    eq(familyTasks.id, row.id),
    eq(familyTasks.familyId, actor.familyId),
    eq(familyTasks.version, options.version),
  )
  const [updated] = await database
    .update(familyTasks)
    .set({
      isDone: nextIsDone,
      doneBy: nextIsDone ? actor.actorUserId : null,
      doneAt: nextIsDone ? timestamp : null,
      updatedAt: timestamp,
      version: row.version + 1,
    })
    .where(where)
    .returning()
  if (!updated) throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  return updated
}

export async function reorderFamilyTask(
  env: Env,
  actor: FamilyTaskActor,
  input: { taskId: string; version: number; beforeId?: string; afterId?: string },
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadTask(database, actor, input.taskId)
  assertPositiveVersion(input.version)
  if (row.version !== input.version) {
    throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  }
  if (!input.beforeId && !input.afterId) {
    throw new FamilyTaskServiceError('VALIDATION', 'beforeId or afterId is required')
  }
  const sortOrder = await insertionKey(env, database, row, input.beforeId, input.afterId)
  const timestamp = now()
  const where = and(
    eq(familyTasks.id, row.id),
    eq(familyTasks.familyId, actor.familyId),
    eq(familyTasks.version, input.version),
  )
  const [updated] = await database
    .update(familyTasks)
    .set({ sortOrder, updatedAt: timestamp, version: row.version + 1 })
    .where(where)
    .returning()
  if (!updated) throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  return updated
}

export async function deleteFamilyTask(
  env: Env,
  actor: FamilyTaskActor,
  taskId: string,
  options: { version: number },
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadTask(database, actor, taskId)
  assertPositiveVersion(options.version)
  if (row.version !== options.version) {
    throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  }
  const deleted = await database
    .delete(familyTasks)
    .where(and(eq(familyTasks.id, row.id), eq(familyTasks.familyId, actor.familyId), eq(familyTasks.version, options.version)))
    .returning()
  if (!deleted.length) throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Task changed')
  return { ok: true as const }
}

export async function clearDoneFamilyTasks(env: Env, actor: FamilyTaskActor, kind: FamilyTaskKind) {
  requireEditRole(actor)
  await requireFamilyContext(env, actor, 'edit')
  // Constant bindings (family, kind, done): never enumerate ids, so the D1
  // 100-binding limit cannot be hit however many items are completed.
  const result = await env.DB.prepare(
    'DELETE FROM family_tasks WHERE family_id = ? AND kind = ? AND is_done = 1',
  ).bind(actor.familyId, kind).run()
  return { ok: true as const, deleted: Number(result.meta?.changes ?? 0) }
}

// ---------------------------------------------------------------------------
// Polls
// ---------------------------------------------------------------------------

export interface CreateFamilyPollInput {
  question: string
  options: string[]
}

async function assemblePolls(env: Env, actor: FamilyTaskActor) {
  const database = db(env)
  const pollRows = await database
    .select()
    .from(familyPolls)
    .where(eq(familyPolls.familyId, actor.familyId))
    .orderBy(desc(familyPolls.createdAt))
  if (!pollRows.length) return []
  // Constant-binding joins (no IN lists over poll ids).
  const optionRows = await database
    .select({
      id: familyPollOptions.id, pollId: familyPollOptions.pollId,
      label: familyPollOptions.label, sortOrder: familyPollOptions.sortOrder,
    })
    .from(familyPollOptions)
    .innerJoin(familyPolls, eq(familyPollOptions.pollId, familyPolls.id))
    .where(eq(familyPolls.familyId, actor.familyId))
    .orderBy(asc(familyPollOptions.sortOrder))
  const voteRows = await database
    .select({ pollId: familyPollVotes.pollId, optionId: familyPollVotes.optionId, userId: familyPollVotes.userId })
    .from(familyPollVotes)
    .innerJoin(familyPolls, eq(familyPollVotes.pollId, familyPolls.id))
    .where(eq(familyPolls.familyId, actor.familyId))

  const optionsByPoll = new Map<string, Array<{ id: string; label: string; sortOrder: string }>>()
  for (const option of optionRows) {
    const list = optionsByPoll.get(option.pollId) ?? []
    list.push(option)
    optionsByPoll.set(option.pollId, list)
  }
  const votesByPoll = new Map<string, Array<{ optionId: string; userId: string }>>()
  for (const vote of voteRows) {
    const list = votesByPoll.get(vote.pollId) ?? []
    list.push(vote)
    votesByPoll.set(vote.pollId, list)
  }
  return pollRows.map((poll) => {
    const tally = tallyPollVotes(optionsByPoll.get(poll.id) ?? [], votesByPoll.get(poll.id) ?? [], actor.actorUserId)
    return {
      id: poll.id,
      familyId: poll.familyId,
      question: poll.question,
      status: poll.status,
      createdBy: poll.createdBy,
      createdAt: poll.createdAt,
      closedAt: poll.closedAt,
      options: tally.options.map((o) => ({ id: o.id, pollId: poll.id, label: o.label, sortOrder: o.sortOrder, votes: o.votes })),
      totalVotes: tally.totalVotes,
      myOptionId: tally.myOptionId,
    }
  })
}

export async function listFamilyPolls(env: Env, actor: FamilyTaskActor) {
  await requireFamilyContext(env, actor, 'view')
  return assemblePolls(env, actor)
}

export async function createFamilyPoll(env: Env, actor: FamilyTaskActor, input: CreateFamilyPollInput) {
  requireEditRole(actor)
  await requireFamilyContext(env, actor, 'edit')
  const question = input.question.trim()
  if (!question) throw new FamilyTaskServiceError('VALIDATION', 'question is required')
  const validation = validatePollOptions(input.options ?? [])
  if (!validation.ok) {
    const messages = {
      too_few: 'Poll needs at least 2 options',
      too_many: 'Poll allows at most 6 options',
      empty: 'Poll options must not be blank',
      duplicate: 'Poll options must be unique',
    }
    throw new FamilyTaskServiceError('VALIDATION', messages[validation.reason])
  }

  const database = db(env)
  const pollId = uuid()
  const timestamp = now()
  const keys = generateNKeysBetween(null, null, validation.options.length)
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      'INSERT INTO family_polls(id,family_id,question,status,created_by,created_at,closed_at) VALUES(?,?,?,?,?,?,NULL)',
    ).bind(pollId, actor.familyId, question, 'OPEN', actor.actorUserId, timestamp),
  ]
  validation.options.forEach((label, index) => {
    statements.push(
      env.DB.prepare('INSERT INTO family_poll_options(id,poll_id,label,sort_order) VALUES(?,?,?,?)')
        .bind(uuid(), pollId, label, keys[index]),
    )
  })
  await env.DB.batch(statements)
  const polls = await assemblePolls(env, actor)
  const poll = polls.find((p) => p.id === pollId)
  if (!poll) throw new FamilyTaskServiceError('NOT_FOUND', 'Poll not found')
  return poll
}

async function loadPoll(database: ReturnType<typeof db>, actor: FamilyTaskActor, pollId: string) {
  const [row] = await database
    .select()
    .from(familyPolls)
    .where(and(eq(familyPolls.id, pollId), eq(familyPolls.familyId, actor.familyId)))
    .limit(1)
  if (!row) throw new FamilyTaskServiceError('NOT_FOUND', 'Poll not found')
  return row
}

export async function voteFamilyPoll(env: Env, actor: FamilyTaskActor, pollId: string, optionId: string) {
  requireEditRole(actor)
  await requireFamilyContext(env, actor, 'edit')
  const database = db(env)
  const poll = await loadPoll(database, actor, pollId)

  // Single conditional upsert: the OPEN check, the option membership check,
  // and the vote write happen in one statement, so a poll closed concurrently
  // can never accept a late vote (no check-then-write window).
  const result = await env.DB.prepare(
    `INSERT INTO family_poll_votes(poll_id,option_id,user_id,created_at)
     SELECT ?,?,?,?
     FROM family_polls
     WHERE id=? AND family_id=? AND status='OPEN'
       AND EXISTS (SELECT 1 FROM family_poll_options WHERE id=? AND poll_id=?)
     ON CONFLICT(poll_id,user_id) DO UPDATE SET option_id=excluded.option_id, created_at=excluded.created_at`,
  ).bind(
    poll.id,
    optionId,
    actor.actorUserId,
    now(),
    poll.id,
    actor.familyId,
    optionId,
    poll.id,
  ).run()

  if (!Number(result.meta?.changes ?? 0)) {
    // Nothing was written: distinguish missing poll (404) from a closed poll
    // (409) from a foreign option (404).
    const [fresh] = await database
      .select({ status: familyPolls.status })
      .from(familyPolls)
      .where(and(eq(familyPolls.id, poll.id), eq(familyPolls.familyId, actor.familyId)))
      .limit(1)
    if (!fresh) {
      throw new FamilyTaskServiceError('NOT_FOUND', 'Poll not found')
    }
    if (fresh.status !== 'OPEN') {
      throw new FamilyTaskServiceError('VERSION_CONFLICT', 'Poll is closed', { responseCode: 'POLL_CLOSED' })
    }
    throw new FamilyTaskServiceError('NOT_FOUND', 'Poll option not found')
  }

  const polls = await assemblePolls(env, actor)
  const votedPoll = polls.find((p) => p.id === poll.id)
  if (!votedPoll) throw new FamilyTaskServiceError('NOT_FOUND', 'Poll not found')
  return votedPoll
}

function assertPollManager(actor: FamilyTaskActor, role: FamilyRole, poll: { createdBy: string }) {
  if (role !== 'OWNER' && poll.createdBy !== actor.actorUserId) {
    throw new FamilyTaskServiceError('FORBIDDEN', 'Only the poll creator or a family owner can do this')
  }
}

export async function closeFamilyPoll(env: Env, actor: FamilyTaskActor, pollId: string) {
  requireEditRole(actor)
  const { database, role } = await requireFamilyContext(env, actor, 'edit')
  const poll = await loadPoll(database, actor, pollId)
  assertPollManager(actor, role, poll)
  // Conditional close: only an OPEN poll transitions, so a concurrent close
  // can never overwrite the first closed_at.
  await database
    .update(familyPolls)
    .set({ status: 'CLOSED', closedAt: now() })
    .where(and(
      eq(familyPolls.id, poll.id),
      eq(familyPolls.familyId, actor.familyId),
      eq(familyPolls.status, 'OPEN'),
    ))
  const polls = await assemblePolls(env, actor)
  const closedPoll = polls.find((p) => p.id === poll.id)
  if (!closedPoll) throw new FamilyTaskServiceError('NOT_FOUND', 'Poll not found')
  return closedPoll
}

export async function deleteFamilyPoll(env: Env, actor: FamilyTaskActor, pollId: string) {
  requireEditRole(actor)
  const { database, role } = await requireFamilyContext(env, actor, 'edit')
  const poll = await loadPoll(database, actor, pollId)
  assertPollManager(actor, role, poll)
  await database
    .delete(familyPolls)
    .where(and(eq(familyPolls.id, poll.id), eq(familyPolls.familyId, actor.familyId)))
  return { ok: true as const }
}
