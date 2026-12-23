import type { FamilyMemberItem, FamilyTaskItem, FamilyTaskKind } from './api-client'

export type TaskSegment = FamilyTaskKind

/** Initial TasksPage segment from the `tab` query param (notice notification links use tab=notice). */
export function taskSegmentFromParam(value: string | null | undefined): TaskSegment {
  return value === 'notice' ? 'NOTICE' : value === 'chore' ? 'CHORE' : 'SHOPPING'
}

/**
 * Members who may be assigned a chore. VIEWERs cannot complete chores, so
 * they are excluded (calendar person selection stays role-agnostic).
 */
export function assignableMembers(members: readonly FamilyMemberItem[]): FamilyMemberItem[] {
  return members.filter((m) => m.role !== 'VIEWER')
}

/**
 * Display label for a chore's assignee: the member's name, an explicit
 * departed-member label when the assignee has left the family, null when
 * nobody is assigned.
 */
export function assigneeDisplayLabel(
  assigneeUserId: string | null | undefined,
  members: readonly FamilyMemberItem[],
): string | null {
  if (!assigneeUserId) return null
  return members.find((m) => m.id === assigneeUserId)?.name ?? '(탈퇴한 구성원)'
}

export interface TaskEditFormValues {
  title: string
  note: string
  assigneeUserId: string
  dueDate: string
  isPinned: boolean
}

export function taskEditFormFromTask(task: FamilyTaskItem): TaskEditFormValues {
  return {
    title: task.title,
    note: task.note ?? '',
    assigneeUserId: task.assigneeUserId ?? '',
    dueDate: task.dueDate ?? '',
    isPinned: task.isPinned,
  }
}

/**
 * Whether the edit form still matches the snapshot it was opened from.
 * On a 409 the fresh server copy may be synced into the form only when the
 * user has no unsaved edits; otherwise their input is kept (with notice)
 * and only the version moves forward.
 */
export function taskEditFormIsPristine(
  snapshot: Pick<FamilyTaskItem, 'title' | 'note' | 'assigneeUserId' | 'dueDate' | 'isPinned'>,
  form: TaskEditFormValues,
): boolean {
  return (
    form.title === snapshot.title &&
    form.note === (snapshot.note ?? '') &&
    form.assigneeUserId === (snapshot.assigneeUserId ?? '') &&
    form.dueDate === (snapshot.dueDate ?? '') &&
    form.isPinned === snapshot.isPinned
  )
}
