export type FamilyTaskKind = 'SHOPPING' | 'CHORE' | 'NOTICE'
export type PollStatus = 'OPEN' | 'CLOSED'

/**
 * Whether the tasks page may stop showing its initial loading state before
 * any task/poll fetch runs: once the family list attempt has finished
 * (initialized), loading must end when that attempt failed (so the error
 * state is reachable) or when there is no selected family (empty state).
 * While a family is selected, the data fetch owns the loading flag.
 */
export function shouldReleaseTasksInitialLoading(input: {
  initialized: boolean
  hasSelectedFamily: boolean
  failed: boolean
}): boolean {
  return input.initialized && (input.failed || !input.hasSelectedFamily)
}

export const FAMILY_TASK_KINDS: readonly FamilyTaskKind[] = ['SHOPPING', 'CHORE', 'NOTICE']
export const POLL_OPTION_MIN = 2
export const POLL_OPTION_MAX = 6

export interface TaskLike {
  id: string
  kind: FamilyTaskKind
  sortOrder: string
  isDone: boolean
  isPinned: boolean
  dueDate: string | null
  createdAt: string
  assigneeUserId?: string | null
}

export function isFamilyTaskKind(value: string | null | undefined): value is FamilyTaskKind {
  return value === 'SHOPPING' || value === 'CHORE' || value === 'NOTICE'
}

/** Pinned first (notices), then fractional sortOrder, then creation order. */
export function sortFamilyTasks<T extends TaskLike>(tasks: readonly T[]): T[] {
  return [...tasks].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
    if (a.sortOrder !== b.sortOrder) return a.sortOrder < b.sortOrder ? -1 : 1
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export function filterFamilyTasks<T extends TaskLike>(
  tasks: readonly T[],
  options: { kind?: FamilyTaskKind | null; done?: boolean | null } = {},
): T[] {
  return sortFamilyTasks(tasks).filter((t) => {
    if (options.kind && t.kind !== options.kind) return false
    if (options.done !== null && options.done !== undefined && t.isDone !== options.done) return false
    return true
  })
}

/** Splits a list into active/done groups, each keeping display order. */
export function partitionFamilyTasks<T extends TaskLike>(tasks: readonly T[]): { active: T[]; done: T[] } {
  const sorted = sortFamilyTasks(tasks)
  return {
    active: sorted.filter((t) => !t.isDone),
    done: sorted.filter((t) => t.isDone),
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isValidCalendarDate(value: string | null | undefined): boolean {
  if (!value) return false
  const match = DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
}

/** Whole days from todayStr to dueDate (negative when overdue). Null when either date is invalid. */
export function daysUntilDue(dueDate: string | null, todayStr: string): number | null {
  if (!dueDate || !isValidCalendarDate(dueDate) || !isValidCalendarDate(todayStr)) return null
  const toDays = (s: string) => {
    const [y, m, d] = s.split('-').map(Number)
    return Math.floor(Date.UTC(y!, m! - 1, d!) / 86_400_000)
  }
  return toDays(dueDate) - toDays(todayStr)
}

export type DueStatus = 'none' | 'overdue' | 'today' | 'tomorrow' | 'upcoming'

export function dueDateStatus(dueDate: string | null, todayStr: string): DueStatus {
  const days = daysUntilDue(dueDate, todayStr)
  if (days === null) return 'none'
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return 'upcoming'
}

export interface PollOptionLike { id: string; label: string; sortOrder: string }
export interface PollVoteLike { optionId: string; userId: string }
export interface TalliedPollOption extends PollOptionLike { votes: number; percent: number }

export interface PollTally {
  options: TalliedPollOption[]
  totalVotes: number
  myOptionId: string | null
}

/** Counts votes per option (unknown option ids ignored) and finds the current user's pick. */
export function tallyPollVotes(
  options: readonly PollOptionLike[],
  votes: readonly PollVoteLike[],
  currentUserId?: string | null,
): PollTally {
  const counts = new Map<string, number>()
  let myOptionId: string | null = null
  const validOptionIds = new Set(options.map((o) => o.id))
  for (const vote of votes) {
    if (!validOptionIds.has(vote.optionId)) continue
    counts.set(vote.optionId, (counts.get(vote.optionId) ?? 0) + 1)
    if (currentUserId && vote.userId === currentUserId) myOptionId = vote.optionId
  }
  const totalVotes = [...counts.values()].reduce((sum, n) => sum + n, 0)
  const tallied = options.map((o) => {
    const count = counts.get(o.id) ?? 0
    return {
      ...o,
      votes: count,
      percent: totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0,
    }
  })
  return { options: tallied, totalVotes, myOptionId }
}

export type PollOptionsValidation =
  | { ok: true; options: string[] }
  | { ok: false; reason: 'too_few' | 'too_many' | 'empty' | 'duplicate' }

/** Trims labels and enforces the 2..6 option rule with no blanks or duplicates (case-insensitive). */
export function validatePollOptions(labels: readonly string[]): PollOptionsValidation {
  const trimmed = labels.map((label) => String(label ?? '').trim())
  if (trimmed.length < POLL_OPTION_MIN) return { ok: false, reason: 'too_few' }
  if (trimmed.length > POLL_OPTION_MAX) return { ok: false, reason: 'too_many' }
  if (trimmed.some((label) => !label)) return { ok: false, reason: 'empty' }
  const seen = new Set<string>()
  for (const label of trimmed) {
    const key = label.toLowerCase()
    if (seen.has(key)) return { ok: false, reason: 'duplicate' }
    seen.add(key)
  }
  return { ok: true, options: trimmed }
}
