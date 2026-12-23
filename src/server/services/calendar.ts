import { and, eq, gte, lte, or } from 'drizzle-orm'
import { Module } from '../../core/constants/domain'
import {
  addDays,
  defaultRepeatForKind,
  diffDays,
  expandEvents,
  isValidCalendarDate,
  isValidTimeHHmm,
  listUpcoming,
  MAX_EVENT_SPAN_DAYS,
  todayInKst,
  type FamilyEventKind,
  type FamilyEventRepeat,
} from '../../core/lib/calendar'
import { canFamily, type FamilyAction, type FamilyRole } from '../../core/lib/policy'
import { db, type Env } from '../db/client'
import { families, familyEvents, familyMembers } from '../db/schema'

export interface FamilyCalendarActor {
  familyId: string
  actorUserId: string
  actorRole: FamilyRole
}

export type FamilyCalendarServiceErrorCode = 'NOT_FOUND' | 'VERSION_CONFLICT' | 'VALIDATION' | 'FORBIDDEN'
export type FamilyCalendarHttpStatus = 400 | 403 | 404 | 409

const DEFAULT_ERROR_STATUS: Record<FamilyCalendarServiceErrorCode, FamilyCalendarHttpStatus> = {
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  VALIDATION: 400,
  FORBIDDEN: 403,
}

export class FamilyCalendarServiceError extends Error {
  readonly code: FamilyCalendarServiceErrorCode
  readonly status: FamilyCalendarHttpStatus
  readonly responseCode: string

  constructor(code: FamilyCalendarServiceErrorCode, message: string, options?: { responseCode?: string; status?: FamilyCalendarHttpStatus }) {
    super(message)
    this.name = 'FamilyCalendarServiceError'
    this.code = code
    this.status = options?.status ?? DEFAULT_ERROR_STATUS[code]
    this.responseCode = options?.responseCode ?? (code === 'VALIDATION' ? 'VALIDATION_ERROR' : code)
  }
}

const uuid = () => crypto.randomUUID()
const now = () => new Date().toISOString()

/** Inclusive day span allowed for a range query (one month grid plus slack). */
export const MAX_RANGE_DAYS = 62

function assertPositiveVersion(version: number): void {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new FamilyCalendarServiceError('VALIDATION', 'Invalid version')
  }
}

/**
 * Revalidates membership, the calendar module flag, and the role permission for
 * every operation (same contract as the tasks service): non-members are
 * indistinguishable from missing families (404), under-privileged members 403.
 */
async function requireFamilyContext(env: Env, actor: FamilyCalendarActor, action: FamilyAction) {
  const database = db(env)
  const [membership] = await database
    .select({ role: familyMembers.role })
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, actor.familyId), eq(familyMembers.userId, actor.actorUserId)))
    .limit(1)
  if (!membership) throw new FamilyCalendarServiceError('NOT_FOUND', 'Family not found')
  const role = membership.role as NonNullable<FamilyRole>
  if (!canFamily(role, action)) {
    throw new FamilyCalendarServiceError('FORBIDDEN', 'Insufficient family permissions')
  }
  const [family] = await database
    .select({ enabledFeatures: families.enabledFeatures })
    .from(families)
    .where(eq(families.id, actor.familyId))
    .limit(1)
  if (!family) throw new FamilyCalendarServiceError('NOT_FOUND', 'Family not found')
  if (!family.enabledFeatures.includes(Module.CALENDAR)) {
    throw new FamilyCalendarServiceError('FORBIDDEN', 'Calendar is not enabled for this family', {
      responseCode: 'FEATURE_DISABLED',
    })
  }
  return { database, role }
}

function requireEditRole(actor: FamilyCalendarActor): void {
  if (!canFamily(actor.actorRole, 'edit')) {
    throw new FamilyCalendarServiceError('FORBIDDEN', 'Insufficient family permissions')
  }
}

async function assertPersonIsMember(
  database: ReturnType<typeof db>,
  familyId: string,
  personUserId: string | null | undefined,
): Promise<void> {
  if (!personUserId) return
  const [member] = await database
    .select({ id: familyMembers.id })
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, personUserId)))
    .limit(1)
  if (!member) {
    throw new FamilyCalendarServiceError('VALIDATION', 'Person must belong to this family', {
      responseCode: 'INVALID_PERSON',
    })
  }
}

export interface FamilyEventFields {
  kind: FamilyEventKind
  title: string
  note?: string | null
  startDate: string
  endDate?: string | null
  startTime?: string | null
  endTime?: string | null
  isAllDay?: boolean
  repeat?: FamilyEventRepeat
  personUserId?: string | null
}

export interface NormalizedFamilyEventFields {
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
}

/**
 * Applies defaults and validation shared by create/update:
 * endDate defaults to startDate, all-day events store no times, timed events
 * require a start time (end time defaults to the start time), and
 * birthdays/anniversaries default to YEARLY repeat.
 */
export function normalizeEventFields(
  input: FamilyEventFields,
  options?: { skipSpanLimit?: boolean },
): NormalizedFamilyEventFields {
  const title = input.title.trim()
  if (!title) throw new FamilyCalendarServiceError('VALIDATION', 'title is required')
  if (!isValidCalendarDate(input.startDate)) {
    throw new FamilyCalendarServiceError('VALIDATION', 'startDate must be a YYYY-MM-DD date')
  }
  const endDate = input.endDate ?? input.startDate
  if (!isValidCalendarDate(endDate)) {
    throw new FamilyCalendarServiceError('VALIDATION', 'endDate must be a YYYY-MM-DD date')
  }
  if (endDate < input.startDate) {
    throw new FamilyCalendarServiceError('VALIDATION', 'endDate must be on or after startDate')
  }
  const span = diffDays(input.startDate, endDate)
  if (!options?.skipSpanLimit && span !== null && span > MAX_EVENT_SPAN_DAYS) {
    throw new FamilyCalendarServiceError('VALIDATION', `Event span must be at most ${MAX_EVENT_SPAN_DAYS} days`)
  }

  const isAllDay = input.isAllDay ?? !(input.startTime || input.endTime)
  let startTime: string | null = null
  let endTime: string | null = null
  if (!isAllDay) {
    if (!input.startTime) {
      throw new FamilyCalendarServiceError('VALIDATION', 'startTime is required for timed events')
    }
    if (!isValidTimeHHmm(input.startTime)) {
      throw new FamilyCalendarServiceError('VALIDATION', 'startTime must be HH:mm')
    }
    endTime = input.endTime ?? input.startTime
    if (!isValidTimeHHmm(endTime)) {
      throw new FamilyCalendarServiceError('VALIDATION', 'endTime must be HH:mm')
    }
    if (endDate === input.startDate && endTime < input.startTime) {
      throw new FamilyCalendarServiceError('VALIDATION', 'endTime must be on or after startTime')
    }
    startTime = input.startTime
  } else if (
    (input.startTime && !isValidTimeHHmm(input.startTime)) ||
    (input.endTime && !isValidTimeHHmm(input.endTime))
  ) {
    throw new FamilyCalendarServiceError('VALIDATION', 'time must be HH:mm')
  }

  return {
    kind: input.kind,
    title,
    note: input.note?.trim() ? input.note.trim() : null,
    startDate: input.startDate,
    endDate,
    startTime,
    endTime,
    isAllDay,
    repeat: input.repeat ?? defaultRepeatForKind(input.kind),
    personUserId: input.personUserId ?? null,
  }
}

export async function createFamilyEvent(env: Env, actor: FamilyCalendarActor, input: FamilyEventFields) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const fields = normalizeEventFields(input)
  await assertPersonIsMember(database, actor.familyId, fields.personUserId)

  const timestamp = now()
  const event = {
    id: uuid(),
    familyId: actor.familyId,
    ...fields,
    createdBy: actor.actorUserId,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
  }
  await database.insert(familyEvents).values(event)
  return event
}

async function loadEvent(database: ReturnType<typeof db>, actor: FamilyCalendarActor, eventId: string) {
  const [row] = await database
    .select()
    .from(familyEvents)
    .where(and(eq(familyEvents.id, eventId), eq(familyEvents.familyId, actor.familyId)))
    .limit(1)
  if (!row) throw new FamilyCalendarServiceError('NOT_FOUND', 'Event not found')
  return row
}

/** Single-event fetch (same family-scoped 404 as loadEvent) for 409 recovery in clients. */
export async function getFamilyEvent(env: Env, actor: FamilyCalendarActor, eventId: string) {
  const { database } = await requireFamilyContext(env, actor, 'view')
  return loadEvent(database, actor, eventId)
}

export interface UpdateFamilyEventInput {
  version: number
  kind?: FamilyEventKind
  title?: string
  note?: string | null
  startDate?: string
  endDate?: string | null
  startTime?: string | null
  endTime?: string | null
  isAllDay?: boolean
  repeat?: FamilyEventRepeat
  personUserId?: string | null
}

export async function updateFamilyEvent(
  env: Env,
  actor: FamilyCalendarActor,
  eventId: string,
  input: UpdateFamilyEventInput,
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadEvent(database, actor, eventId)

  assertPositiveVersion(input.version)
  if (row.version !== input.version) {
    throw new FamilyCalendarServiceError('VERSION_CONFLICT', 'Event changed')
  }

  // Sending times for an all-day event must not be silently discarded.
  const mergedIsAllDay = input.isAllDay ?? row.isAllDay
  const hasTimeInput =
    (input.startTime !== undefined && input.startTime !== null) ||
    (input.endTime !== undefined && input.endTime !== null)
  if (mergedIsAllDay && hasTimeInput) {
    throw new FamilyCalendarServiceError(
      'VALIDATION',
      'startTime and endTime require isAllDay=false',
    )
  }

  // Legacy rows stored before the 365-day cap (e.g. 366 days) keep their
  // span when an edit does not touch the dates, so unrelated changes such
  // as a title fix are not suddenly blocked. Any date change is capped.
  const mergedStartDate = input.startDate ?? row.startDate
  const mergedEndDate = (input.endDate === undefined ? row.endDate : input.endDate) ?? mergedStartDate
  const datesUnchanged = mergedStartDate === row.startDate && mergedEndDate === row.endDate

  const fields = normalizeEventFields(
    {
      kind: input.kind ?? row.kind,
      title: input.title ?? row.title,
      note: input.note === undefined ? row.note : input.note,
      startDate: mergedStartDate,
      endDate: input.endDate === undefined ? row.endDate : input.endDate,
      startTime: input.startTime === undefined ? row.startTime : input.startTime,
      endTime: input.endTime === undefined ? row.endTime : input.endTime,
      isAllDay: input.isAllDay ?? row.isAllDay,
      repeat: input.repeat ?? row.repeat,
      personUserId: input.personUserId === undefined ? row.personUserId : input.personUserId,
    },
    { skipSpanLimit: datesUnchanged },
  )
  // Only revalidate a person the caller actually (re)assigned. An untouched
  // person who has since left the family stays on the event (clients render
  // them as a departed member) instead of blocking unrelated edits.
  if (input.personUserId !== undefined) {
    await assertPersonIsMember(database, actor.familyId, fields.personUserId)
  }

  const [updated] = await database
    .update(familyEvents)
    .set({ ...fields, updatedAt: now(), version: row.version + 1 })
    .where(and(
      eq(familyEvents.id, row.id),
      eq(familyEvents.familyId, actor.familyId),
      eq(familyEvents.version, input.version),
    ))
    .returning()
  if (!updated) throw new FamilyCalendarServiceError('VERSION_CONFLICT', 'Event changed')
  return updated
}

export async function deleteFamilyEvent(
  env: Env,
  actor: FamilyCalendarActor,
  eventId: string,
  options: { version: number },
) {
  requireEditRole(actor)
  const { database } = await requireFamilyContext(env, actor, 'edit')
  const row = await loadEvent(database, actor, eventId)
  assertPositiveVersion(options.version)
  if (row.version !== options.version) {
    throw new FamilyCalendarServiceError('VERSION_CONFLICT', 'Event changed')
  }
  const deleted = await database
    .delete(familyEvents)
    .where(and(
      eq(familyEvents.id, row.id),
      eq(familyEvents.familyId, actor.familyId),
      eq(familyEvents.version, options.version),
    ))
    .returning()
  if (!deleted.length) throw new FamilyCalendarServiceError('VERSION_CONFLICT', 'Event changed')
  return { ok: true as const }
}

export interface ListFamilyEventsInput {
  from: string
  to: string
}

export function assertValidRange(from: string, to: string): void {
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) {
    throw new FamilyCalendarServiceError('VALIDATION', 'from and to must be YYYY-MM-DD dates')
  }
  if (from > to) {
    throw new FamilyCalendarServiceError('VALIDATION', 'from must be on or before to')
  }
  const span = diffDays(from, to) ?? 0
  if (span + 1 > MAX_RANGE_DAYS) {
    throw new FamilyCalendarServiceError('VALIDATION', `Range must be at most ${MAX_RANGE_DAYS} days`)
  }
}

/**
 * Occurrences overlapping [from, to]. The candidate query uses constant
 * bindings only (family, to, from, the YEARLY literal): a yearly event may
 * re-anchor into the window from any earlier year, so every yearly event
 * started on/before `to` is a candidate; NONE events must overlap directly.
 * Expansion happens in the pure core helper.
 */
export async function listFamilyEventOccurrences(env: Env, actor: FamilyCalendarActor, input: ListFamilyEventsInput) {
  const { database } = await requireFamilyContext(env, actor, 'view')
  assertValidRange(input.from, input.to)
  const rows = await database
    .select()
    .from(familyEvents)
    .where(and(
      eq(familyEvents.familyId, actor.familyId),
      lte(familyEvents.startDate, input.to),
      or(
        eq(familyEvents.repeat, 'YEARLY'),
        gte(familyEvents.endDate, input.from),
      ),
    ))
  const occurrences = expandEvents(rows, input.from, input.to).map((occ) => ({
    ...occ.event,
    occurrenceStartDate: occ.startDate,
    occurrenceEndDate: occ.endDate,
  }))
  // Overlapping YEARLY occurrences of the same event (legacy 366-day spans,
  // or a 365-day span crossing into a leap year) must not expose the shared
  // date twice: clip each occurrence to end the day before the next
  // occurrence of the same event starts, then drop any that no longer
  // overlap the queried window. Mirrors the date-level dedupe in the web
  // grouping and the core distributeOccurrences helper.
  const lastIndexByEvent = new Map<string, number>()
  for (let i = 0; i < occurrences.length; i++) {
    const occ = occurrences[i]!
    const prevIndex = lastIndexByEvent.get(occ.id)
    if (prevIndex !== undefined) {
      const prev = occurrences[prevIndex]!
      if (prev.occurrenceEndDate >= occ.occurrenceStartDate) {
        const clippedEnd = addDays(occ.occurrenceStartDate, -1)
        if (clippedEnd) prev.occurrenceEndDate = clippedEnd
      }
    }
    lastIndexByEvent.set(occ.id, i)
  }
  return occurrences.filter(
    (occ) => occ.occurrenceEndDate >= occ.occurrenceStartDate && occ.occurrenceEndDate >= input.from && occ.occurrenceStartDate <= input.to,
  )
}

export async function listUpcomingFamilyEvents(
  env: Env,
  actor: FamilyCalendarActor,
  input: { limit?: number; kinds?: readonly FamilyEventKind[]; today?: string },
) {
  const { database } = await requireFamilyContext(env, actor, 'view')
  const limit = input.limit ?? 5
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
    throw new FamilyCalendarServiceError('VALIDATION', 'limit must be between 1 and 20')
  }
  const today = input.today ?? todayInKst()
  if (!isValidCalendarDate(today)) {
    throw new FamilyCalendarServiceError('VALIDATION', 'today must be a YYYY-MM-DD date')
  }
  const rows = await database
    .select()
    .from(familyEvents)
    .where(eq(familyEvents.familyId, actor.familyId))
  return listUpcoming(rows, { today, limit, kinds: input.kinds }).map((item) => ({
    ...item.event,
    date: item.date,
    daysUntil: item.daysUntil,
    dDayLabel: item.dDayLabel,
  }))
}
