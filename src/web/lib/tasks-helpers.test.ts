import { describe, expect, it } from 'vitest'
import type { FamilyMemberItem, FamilyTaskItem } from './api-client'
import {
  assigneeDisplayLabel,
  assignableMembers,
  taskEditFormFromTask,
  taskEditFormIsPristine,
  taskSegmentFromParam,
} from './tasks-helpers'

function member(partial: Partial<FamilyMemberItem> & { id: string }): FamilyMemberItem {
  return {
    name: partial.id,
    email: `${partial.id}@example.com`,
    role: 'MEMBER',
    joinedAt: '2026-12-18T00:00:00.000Z',
    ...partial,
  }
}

function task(partial: Partial<FamilyTaskItem>): FamilyTaskItem {
  return {
    id: 't1',
    familyId: 'f1',
    kind: 'CHORE',
    title: '청소',
    note: null,
    assigneeUserId: 'bob',
    isDone: false,
    doneBy: null,
    doneAt: null,
    dueDate: '2026-12-25',
    sortOrder: 'Vzzzz',
    isPinned: false,
    createdBy: 'alice',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    version: 1,
    ...partial,
  }
}

describe('taskSegmentFromParam', () => {
  it('opens the notice tab for notification links', () => {
    expect(taskSegmentFromParam('notice')).toBe('NOTICE')
    expect(taskSegmentFromParam('chore')).toBe('CHORE')
    expect(taskSegmentFromParam(null)).toBe('SHOPPING')
    expect(taskSegmentFromParam(undefined)).toBe('SHOPPING')
    expect(taskSegmentFromParam('bogus')).toBe('SHOPPING')
  })
})

describe('assignableMembers / assigneeDisplayLabel', () => {
  const members = [
    member({ id: 'alice', name: '앨리스', role: 'OWNER' }),
    member({ id: 'bob', name: '밥' }),
    member({ id: 'carol', name: '캐럴', role: 'VIEWER' }),
  ]

  it('excludes VIEWERs from chore assignees', () => {
    expect(assignableMembers(members).map((m) => m.id)).toEqual(['alice', 'bob'])
  })

  it('labels departed assignees explicitly', () => {
    expect(assigneeDisplayLabel('bob', members)).toBe('밥')
    expect(assigneeDisplayLabel('ghost', members)).toBe('(탈퇴한 구성원)')
    expect(assigneeDisplayLabel(null, members)).toBeNull()
  })
})

describe('409 form sync guard', () => {
  it('is pristine right after opening, dirty after an edit', () => {
    const snapshot = task({})
    const form = taskEditFormFromTask(snapshot)
    expect(taskEditFormIsPristine(snapshot, form)).toBe(true)
    expect(taskEditFormIsPristine(snapshot, { ...form, title: '다른 제목' })).toBe(false)
    expect(taskEditFormIsPristine(snapshot, { ...form, assigneeUserId: '' })).toBe(false)
    expect(taskEditFormIsPristine(snapshot, { ...form, isPinned: true })).toBe(false)
  })
})
