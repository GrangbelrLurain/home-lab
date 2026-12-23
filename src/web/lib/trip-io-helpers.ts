import type {
  OverwriteConflictKey,
  TripDiffEntity,
  TripDiffItem,
  TripDiffStatus,
  TripIoIssue,
} from '../../server/services/trip-io'
import {
  BOOKING_CATEGORIES,
  CHECKLIST_SCOPES,
  PLACE_STATUSES,
  TRIP_IO_GUIDE,
} from '../../server/services/trip-io/guide'
import { getWeekdayLabel } from './format-date'

export const ENTITY_LABELS: Record<TripIoIssue['entity'], string> = {
  trip: '기본 정보',
  itinerary: '일정',
  bookings: '예약',
  checklists: '준비물',
  places: '후보지',
}

export const DIFF_ENTITY_LABELS: Record<TripDiffEntity, string> = {
  itinerary: '일정',
  bookings: '예약',
  checklists: '준비물',
  places: '후보지',
}

export const DIFF_STATUS_LABELS: Record<TripDiffStatus, string> = {
  add: '추가',
  update: '수정',
  delete: '삭제',
  conflict: '충돌',
  unchanged: '변경 없음',
}

export interface TripImportSelectionState {
  approvedKeys: Set<string>
  overwriteConflictKeys: Set<string>
}

export function createInitialSelectionState(items: TripDiffItem[]): TripImportSelectionState {
  const approvedKeys = new Set<string>()
  const overwriteConflictKeys = new Set<string>()

  for (const item of items) {
    // 추가·수정은 기본 체크, 삭제·충돌은 기본 제외(체크 해제)
    if (item.status === 'add' || item.status === 'update') {
      approvedKeys.add(item.key)
    }
  }

  return { approvedKeys, overwriteConflictKeys }
}

export function isItemSelected(
  state: TripImportSelectionState,
  item: TripDiffItem,
): boolean {
  if (item.status === 'conflict') {
    return state.overwriteConflictKeys.has(item.key)
  }
  if (item.status === 'add' || item.status === 'update' || item.status === 'delete') {
    return state.approvedKeys.has(item.key)
  }
  return false
}

export function toggleItemSelection(
  state: TripImportSelectionState,
  item: TripDiffItem,
): TripImportSelectionState {
  if (item.status === 'unchanged') return state

  if (item.status === 'conflict') {
    const next = new Set(state.overwriteConflictKeys)
    if (next.has(item.key)) next.delete(item.key)
    else next.add(item.key)
    return { approvedKeys: state.approvedKeys, overwriteConflictKeys: next }
  }

  const next = new Set(state.approvedKeys)
  if (next.has(item.key)) next.delete(item.key)
  else next.add(item.key)
  return { approvedKeys: next, overwriteConflictKeys: state.overwriteConflictKeys }
}

export function countSelectedActions(
  items: TripDiffItem[],
  state: TripImportSelectionState,
): { add: number; update: number; delete: number; conflict: number; total: number } {
  const counts = { add: 0, update: 0, delete: 0, conflict: 0, total: 0 }
  for (const item of items) {
    if (!isItemSelected(state, item)) continue
    if (item.status === 'add') counts.add += 1
    else if (item.status === 'update') counts.update += 1
    else if (item.status === 'delete') counts.delete += 1
    else if (item.status === 'conflict') counts.conflict += 1
  }
  counts.total = counts.add + counts.update + counts.delete + counts.conflict
  return counts
}

export function buildOverwriteConflictPayload(
  items: TripDiffItem[],
  state: TripImportSelectionState,
): OverwriteConflictKey[] {
  const result: OverwriteConflictKey[] = []
  for (const item of items) {
    if (
      item.status === 'conflict' &&
      state.overwriteConflictKeys.has(item.key) &&
      item.currentVersion !== null
    ) {
      result.push({ key: item.key, expectedVersion: item.currentVersion })
    }
  }
  return result
}

export function formatIssueLocation(issue: TripIoIssue): string {
  const entityLabel = ENTITY_LABELS[issue.entity] ?? issue.entity
  const rowLabel = issue.index !== null ? `${entityLabel} #${issue.index + 1}` : entityLabel
  return issue.field ? `${rowLabel} · ${issue.field}` : rowLabel
}

export function buildExportFilename(trip: {
  id: string
  title: string
  startDate: string
}): string {
  const safeTitle = trip.title
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 40)
  const label = safeTitle || trip.id
  return `${label}-${trip.startDate}.json`
}

export function buildTripAiPrompt(trip: {
  title: string
  startDate: string
  endDate: string
}): string {
  const dateLabel = (dateStr: string) => {
    const weekday = getWeekdayLabel(dateStr)
    return weekday ? `${dateStr}(${weekday})` : dateStr
  }
  return [
    `다음은 "${trip.title}" (${dateLabel(trip.startDate)} ~ ${dateLabel(trip.endDate)}) 여행의 JSON 데이터입니다.`,
    TRIP_IO_GUIDE.outputFormat,
    '',
    '[필수 JSON 편집 규칙]',
    ...TRIP_IO_GUIDE.rules.map((rule, idx) => `${idx + 1}. ${rule}`),
    `${TRIP_IO_GUIDE.rules.length + 1}. 허용 enum — bookings.category: ${BOOKING_CATEGORIES.join(' | ')}, checklists.scope: ${CHECKLIST_SCOPES.join(' | ')}, places.status: ${PLACE_STATUSES.join(' | ')} (자세한 필드 정의는 _schema 참고).`,
  ].join('\n')
}
