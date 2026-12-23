import { describe, expect, it } from 'vitest'
import {
  daysUntilDue,
  dueDateStatus,
  filterFamilyTasks,
  isFamilyTaskKind,
  isValidCalendarDate,
  partitionFamilyTasks,
  shouldReleaseTasksInitialLoading,
  sortFamilyTasks,
  tallyPollVotes,
  validatePollOptions,
  type TaskLike,
} from './tasks'

function task(partial: Partial<TaskLike> & { id: string }): TaskLike {
  return {
    kind: 'SHOPPING',
    sortOrder: 'Vzzzz',
    isDone: false,
    isPinned: false,
    dueDate: null,
    createdAt: '2026-12-18T00:00:00.000Z',
    ...partial,
  }
}

describe('sortFamilyTasks', () => {
  it('orders by fractional sortOrder and does not mutate the input', () => {
    const input = [task({ id: 'c', sortOrder: 'W' }), task({ id: 'a', sortOrder: 'U' }), task({ id: 'b', sortOrder: 'V' })]
    expect(sortFamilyTasks(input).map((t) => t.id)).toEqual(['a', 'b', 'c'])
    expect(input.map((t) => t.id)).toEqual(['c', 'a', 'b'])
  })

  it('puts pinned items first regardless of sortOrder', () => {
    const input = [
      task({ id: 'plain', sortOrder: 'U' }),
      task({ id: 'pinned', sortOrder: 'z', isPinned: true, kind: 'NOTICE' }),
    ]
    expect(sortFamilyTasks(input).map((t) => t.id)).toEqual(['pinned', 'plain'])
  })

  it('breaks sortOrder ties by createdAt then id', () => {
    const input = [
      task({ id: 'b', createdAt: '2026-12-19T00:00:00.000Z' }),
      task({ id: 'a', createdAt: '2026-12-19T00:00:00.000Z' }),
      task({ id: 'c', createdAt: '2026-12-18T00:00:00.000Z' }),
    ]
    expect(sortFamilyTasks(input).map((t) => t.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('filterFamilyTasks / partitionFamilyTasks', () => {
  const rows = [
    task({ id: '1', kind: 'SHOPPING', sortOrder: 'U' }),
    task({ id: '2', kind: 'SHOPPING', sortOrder: 'V', isDone: true }),
    task({ id: '3', kind: 'CHORE', sortOrder: 'U' }),
    task({ id: '4', kind: 'NOTICE', sortOrder: 'U', isPinned: true }),
  ]

  it('filters by kind and done flag', () => {
    expect(filterFamilyTasks(rows, { kind: 'SHOPPING' }).map((t) => t.id)).toEqual(['1', '2'])
    expect(filterFamilyTasks(rows, { done: true }).map((t) => t.id)).toEqual(['2'])
    expect(filterFamilyTasks(rows, { kind: 'SHOPPING', done: false }).map((t) => t.id)).toEqual(['1'])
    expect(filterFamilyTasks(rows).map((t) => t.id)).toEqual(['4', '1', '3', '2'])
  })

  it('partitions active and done keeping order', () => {
    const { active, done } = partitionFamilyTasks(rows)
    expect(active.map((t) => t.id)).toEqual(['4', '1', '3'])
    expect(done.map((t) => t.id)).toEqual(['2'])
  })

  it('recognizes only known kinds', () => {
    expect(isFamilyTaskKind('CHORE')).toBe(true)
    expect(isFamilyTaskKind('chore')).toBe(false)
    expect(isFamilyTaskKind(null)).toBe(false)
    expect(isFamilyTaskKind(undefined)).toBe(false)
  })
})

describe('due date helpers', () => {
  const today = '2026-12-20'

  it('validates real calendar dates only', () => {
    expect(isValidCalendarDate('2026-12-20')).toBe(true)
    expect(isValidCalendarDate('2024-02-29')).toBe(true)
    expect(isValidCalendarDate('2026-02-29')).toBe(false)
    expect(isValidCalendarDate('2026-13-01')).toBe(false)
    expect(isValidCalendarDate('2026-12-40')).toBe(false)
    expect(isValidCalendarDate('20/12/2026')).toBe(false)
    expect(isValidCalendarDate(null)).toBe(false)
  })

  it('computes day differences across month boundaries', () => {
    expect(daysUntilDue('2026-12-20', today)).toBe(0)
    expect(daysUntilDue('2026-12-31', today)).toBe(11)
    expect(daysUntilDue('2027-01-01', '2026-12-31')).toBe(1)
    expect(daysUntilDue('2026-12-19', today)).toBe(-1)
    expect(daysUntilDue(null, today)).toBeNull()
    expect(daysUntilDue('2026-02-30', today)).toBeNull()
  })

  it('classifies urgency relative to today', () => {
    expect(dueDateStatus('2026-12-19', today)).toBe('overdue')
    expect(dueDateStatus('2026-12-20', today)).toBe('today')
    expect(dueDateStatus('2026-12-21', today)).toBe('tomorrow')
    expect(dueDateStatus('2026-12-25', today)).toBe('upcoming')
    expect(dueDateStatus(null, today)).toBe('none')
  })
})

describe('tallyPollVotes', () => {
  const options = [
    { id: 'o1', label: 'A', sortOrder: 'V' },
    { id: 'o2', label: 'B', sortOrder: 'W' },
    { id: 'o3', label: 'C', sortOrder: 'X' },
  ]

  it('counts votes per option with rounded percents', () => {
    const tally = tallyPollVotes(options, [
      { optionId: 'o1', userId: 'u1' },
      { optionId: 'o1', userId: 'u2' },
      { optionId: 'o2', userId: 'u3' },
    ])
    expect(tally.options.map((o) => o.votes)).toEqual([2, 1, 0])
    expect(tally.options.map((o) => o.percent)).toEqual([67, 33, 0])
    expect(tally.totalVotes).toBe(3)
    expect(tally.myOptionId).toBeNull()
  })

  it('reports the current user pick and ignores votes for unknown options', () => {
    const tally = tallyPollVotes(options, [
      { optionId: 'o2', userId: 'me' },
      { optionId: 'missing', userId: 'me' },
    ], 'me')
    expect(tally.myOptionId).toBe('o2')
    expect(tally.totalVotes).toBe(1)
  })

  it('returns zero percents when nobody voted', () => {
    const tally = tallyPollVotes(options, [])
    expect(tally.options.every((o) => o.percent === 0)).toBe(true)
    expect(tally.totalVotes).toBe(0)
  })
})

describe('shouldReleaseTasksInitialLoading', () => {
  it('keeps loading until the family list attempt finishes', () => {
    expect(shouldReleaseTasksInitialLoading({ initialized: false, hasSelectedFamily: false, failed: false })).toBe(false)
    expect(shouldReleaseTasksInitialLoading({ initialized: false, hasSelectedFamily: true, failed: true })).toBe(false)
  })

  it('releases loading after a failed family load so the error state is reachable', () => {
    expect(shouldReleaseTasksInitialLoading({ initialized: true, hasSelectedFamily: false, failed: true })).toBe(true)
  })

  it('releases loading when the user has no family so the empty state is reachable', () => {
    expect(shouldReleaseTasksInitialLoading({ initialized: true, hasSelectedFamily: false, failed: false })).toBe(true)
  })

  it('keeps loading while a selected family fetch is pending', () => {
    expect(shouldReleaseTasksInitialLoading({ initialized: true, hasSelectedFamily: true, failed: false })).toBe(false)
  })
})

describe('validatePollOptions', () => {
  it('accepts 2..6 distinct non-empty labels and trims them', () => {
    expect(validatePollOptions([' yes ', 'no'])).toEqual({ ok: true, options: ['yes', 'no'] })
    expect(validatePollOptions(['1', '2', '3', '4', '5', '6']).ok).toBe(true)
  })

  it('rejects too few, too many, blank, and duplicate labels', () => {
    expect(validatePollOptions(['only'])).toEqual({ ok: false, reason: 'too_few' })
    expect(validatePollOptions([])).toEqual({ ok: false, reason: 'too_few' })
    expect(validatePollOptions(['1', '2', '3', '4', '5', '6', '7'])).toEqual({ ok: false, reason: 'too_many' })
    expect(validatePollOptions(['a', '  '])).toEqual({ ok: false, reason: 'empty' })
    expect(validatePollOptions(['A', 'a'])).toEqual({ ok: false, reason: 'duplicate' })
  })
})
