import { describe, expect, it } from 'vitest'
import {
  buildOverwriteConflictPayload,
  buildTripAiPrompt,
  countSelectedActions,
  createInitialSelectionState,
  formatIssueLocation,
  toggleItemSelection,
} from './trip-io-helpers'
import type { TripDiffItem } from '../../server/services/trip-io'

const sampleItems: TripDiffItem[] = [
  {
    key: 'itinerary:0',
    entity: 'itinerary',
    index: 0,
    id: null,
    status: 'add',
    title: '새 일정',
    changedFields: [],
    currentVersion: null,
    incomingVersion: null,
    normalized: null,
  },
  {
    key: 'bookings:0',
    entity: 'bookings',
    index: 0,
    id: 'bk-1',
    status: 'update',
    title: '호텔',
    changedFields: ['memo'],
    currentVersion: 1,
    incomingVersion: 1,
    normalized: null,
  },
  {
    key: 'checklists:0',
    entity: 'checklists',
    index: 0,
    id: 'ck-1',
    status: 'delete',
    title: '우산',
    changedFields: [],
    currentVersion: 1,
    incomingVersion: 1,
    normalized: null,
  },
  {
    key: 'places:0',
    entity: 'places',
    index: 0,
    id: 'pl-1',
    status: 'conflict',
    title: '카페',
    changedFields: ['memo'],
    currentVersion: 2,
    incomingVersion: 1,
    normalized: null,
  },
  {
    key: 'itinerary:1',
    entity: 'itinerary',
    index: 1,
    id: 'it-1',
    status: 'unchanged',
    title: '기존 일정',
    changedFields: [],
    currentVersion: 1,
    incomingVersion: 1,
    normalized: null,
  },
]

describe('trip-io-helpers', () => {
  it('createInitialSelectionState checks add/update by default and leaves delete/conflict unchecked', () => {
    const state = createInitialSelectionState(sampleItems)
    expect(Array.from(state.approvedKeys).sort()).toEqual(['bookings:0', 'itinerary:0'])
    expect(Array.from(state.overwriteConflictKeys)).toEqual([])
    expect(countSelectedActions(sampleItems, state)).toEqual({
      add: 1,
      update: 1,
      delete: 0,
      conflict: 0,
      total: 2,
    })

    // User checks delete item and conflict item
    const afterDelete = toggleItemSelection(state, sampleItems[2]!)
    const afterConflict = toggleItemSelection(afterDelete, sampleItems[3]!)
    expect(countSelectedActions(sampleItems, afterConflict)).toEqual({
      add: 1,
      update: 1,
      delete: 1,
      conflict: 1,
      total: 4,
    })
  })

  it('buildTripAiPrompt includes all required JSON editing rules and plain-JSON output instructions', () => {
    const prompt = buildTripAiPrompt({
      title: '강릉 여행',
      startDate: '2026-12-19',
      endDate: '2026-12-23',
    })
    expect(prompt).toContain('id')
    expect(prompt).toContain('version')
    expect(prompt).toContain('_delete')
    expect(prompt).toContain('HH:mm')
    expect(prompt).toContain('2026-12-19')
    expect(prompt).toContain('2026-12-23')
    expect(prompt).toContain('JSON 전체')
    expect(prompt).toContain('_guide')
    expect(prompt).toContain('_schema')
    expect(prompt).toContain('그대로 두거나 지워도')
    expect(prompt).toContain('코드블록 없이 순수 JSON')
  })

  it('formatIssueLocation formats entity, 1-based row number, and field name', () => {
    expect(
      formatIssueLocation({
        entity: 'itinerary',
        index: 1,
        field: 'startTime',
        code: 'VALIDATION_ERROR',
        message: 'Invalid time',
      }),
    ).toBe('일정 #2 · startTime')
    expect(
      formatIssueLocation({
        entity: 'trip',
        index: null,
        field: 'id',
        code: 'TRIP_ID_MISMATCH',
        message: 'Mismatch',
      }),
    ).toBe('기본 정보 · id')
  })

  it('buildOverwriteConflictPayload pins each selected conflict item to its preview currentVersion', () => {
    const state = toggleItemSelection(createInitialSelectionState(sampleItems), sampleItems[3]!)
    expect(buildOverwriteConflictPayload(sampleItems, state)).toEqual([
      { key: 'places:0', expectedVersion: 2 },
    ])
  })
})
