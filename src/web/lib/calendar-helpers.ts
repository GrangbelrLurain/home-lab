import {
  datesBetween,
  type FamilyEventKind,
  type FamilyEventRepeat,
} from '../../core/lib/calendar'
import type { FamilyEventInput, FamilyEventOccurrenceItem } from './api-client'

export const FAMILY_EVENT_KIND_LABEL: Record<FamilyEventKind, string> = {
  EVENT: '일정',
  BIRTHDAY: '생일',
  ANNIVERSARY: '기념일',
}

export function familyEventKindLabel(kind: FamilyEventKind): string {
  return FAMILY_EVENT_KIND_LABEL[kind]
}

export interface EventFormState {
  kind: FamilyEventKind
  title: string
  note: string
  startDate: string
  endDate: string
  isAllDay: boolean
  startTime: string
  endTime: string
  repeat: FamilyEventRepeat
  personUserId: string
}

/** Blank form defaults for a new event anchored on `date`. */
export function defaultCalendarEventForm(date: string): EventFormState {
  return {
    kind: 'EVENT',
    title: '',
    note: '',
    startDate: date,
    endDate: date,
    isAllDay: true,
    startTime: '09:00',
    endTime: '10:00',
    repeat: 'NONE',
    personUserId: '',
  }
}

/** Form state seeded from an existing event (occurrence rows carry the base fields). */
export function calendarEventFormFromEvent(event: FamilyEventOccurrenceItem | {
  kind: FamilyEventKind
  title: string
  note: string | null
  startDate: string
  endDate: string
  startTime: string | null
  endTime: string | null
  isAllDay: boolean
  repeat: FamilyEventRepeat
  personUserId: string | null
}): EventFormState {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note ?? '',
    startDate: event.startDate,
    endDate: event.endDate,
    isAllDay: event.isAllDay,
    startTime: event.startTime ?? '09:00',
    endTime: event.endTime ?? '10:00',
    repeat: event.repeat,
    personUserId: event.personUserId ?? '',
  }
}

/**
 * Normalizes form state into the API payload: all-day events drop their times,
 * birthdays/anniversaries are single-day all-day events with the person field
 * kept only for birthdays, and repeat defaults follow the kind.
 */
export function calendarEventPayloadFromForm(form: EventFormState): FamilyEventInput {
  const isAnniversaryKind = form.kind !== 'EVENT'
  const startDate = form.startDate
  const endDate = isAnniversaryKind ? startDate : form.endDate || startDate
  const isAllDay = isAnniversaryKind ? true : form.isAllDay
  return {
    kind: form.kind,
    title: form.title.trim(),
    note: form.note.trim() || null,
    startDate,
    endDate,
    startTime: isAllDay ? null : form.startTime || null,
    endTime: isAllDay ? null : form.endTime || null,
    isAllDay,
    repeat: form.repeat,
    personUserId: form.kind === 'BIRTHDAY' ? form.personUserId || null : null,
  }
}

/**
 * Groups occurrence rows by calendar date: a multi-day occurrence appears on
 * every date it touches, clipped to the visible [from, to] window (same
 * clipping as the core distributeOccurrences) so a long occurrence can never
 * expand without bound in the browser.
 */
export function groupOccurrencesByDate(
  occurrences: readonly FamilyEventOccurrenceItem[],
  from: string,
  to: string,
): Map<string, FamilyEventOccurrenceItem[]> {
  const byDate = new Map<string, FamilyEventOccurrenceItem[]>()
  const seen = new Set<string>()
  for (const occ of occurrences) {
    const start = occ.occurrenceStartDate < from ? from : occ.occurrenceStartDate
    const end = occ.occurrenceEndDate > to ? to : occ.occurrenceEndDate
    for (const date of datesBetween(start, end)) {
      // Overlapping yearly occurrences must not show the same event twice
      // on one date (mirrors the core distributeOccurrences dedupe).
      const seenKey = `${occ.id}\0${date}`
      if (seen.has(seenKey)) continue
      seen.add(seenKey)
      const list = byDate.get(date) ?? []
      list.push(occ)
      byDate.set(date, list)
    }
  }
  return byDate
}

/**
 * Display label for an event's person: the member's name, or an explicit
 * departed-member label when the person is no longer in the family.
 */
export function personDisplayLabel(
  personUserId: string | null | undefined,
  members: readonly { id: string; name: string }[],
): string | null {
  if (!personUserId) return null
  return members.find((m) => m.id === personUserId)?.name ?? '탈퇴한 구성원'
}

/** Pre-submit form check the server also enforces after merging (same-day events). */
export function calendarEventFormTimeError(form: EventFormState): string | null {
  if (form.kind !== 'EVENT' || form.isAllDay) return null
  const endDate = form.endDate || form.startDate
  if (
    form.startDate &&
    endDate === form.startDate &&
    form.startTime &&
    form.endTime &&
    form.endTime < form.startTime
  ) {
    return '종료 시간은 시작 시간보다 빠를 수 없습니다.'
  }
  return null
}

/** '2026년 12월' month header label. */
export function monthTitleLabel(year: number, month: number): string {
  return `${year}년 ${month}월`
}
