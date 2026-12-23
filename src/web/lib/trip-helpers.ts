import { TRIP_TOOL_KEYS, type TripKind, type TripToolKey } from '../../core/constants/domain'
import { canTrip, type TripRole } from '../../core/lib/policy'

export type { TripKind, TripToolKey }
export const ALL_TRIP_TOOL_KEYS: TripToolKey[] = [...TRIP_TOOL_KEYS]

/** 이름표 자동 결정: 하루면 모임(GATHERING), 여러 날이면 여행(TRIP). */
export function resolveCreateTripKind(startDate: string, endDate: string): TripKind {
  return startDate && endDate && startDate < endDate ? 'TRIP' : 'GATHERING'
}

export function enabledToolsForKind(kind: TripKind): TripToolKey[] {
  return kind === 'TRIP' ? [...ALL_TRIP_TOOL_KEYS] : []
}

export function normalizeTripKind(value: unknown): TripKind {
  return value === 'GATHERING' ? 'GATHERING' : 'TRIP'
}

function filterToolKeys(value: unknown): TripToolKey[] {
  if (!Array.isArray(value)) return []
  return ALL_TRIP_TOOL_KEYS.filter((tool) => value.includes(tool))
}

/** Old caches/responses without enabledTools are treated as all tools on. */
export function normalizeEnabledTools(value: unknown): TripToolKey[] {
  return Array.isArray(value) ? filterToolKeys(value) : [...ALL_TRIP_TOOL_KEYS]
}

export interface TripDisplayInfo {
  kind: TripKind
  enabledTools: TripToolKey[]
  visibleTools: TripToolKey[]
}

/** Resolves kind/tools for display, tolerating old offline caches that lack the fields. */
export function resolveTripDisplayInfo(trip: {
  kind?: unknown
  enabledTools?: unknown
  visibleTools?: unknown
}): TripDisplayInfo {
  const enabledTools = normalizeEnabledTools(trip.enabledTools)
  const visibleTools = Array.isArray(trip.visibleTools)
    ? ALL_TRIP_TOOL_KEYS.filter((tool) => enabledTools.includes(tool) || filterToolKeys(trip.visibleTools).includes(tool))
    : enabledTools
  return { kind: normalizeTripKind(trip.kind), enabledTools, visibleTools }
}

export type TripTabKey = 'itinerary' | TripToolKey

/** Tabs actually shown: itinerary always, plus each visible tool in canonical order. */
export function resolveVisibleTripTabKeys(trip: {
  kind?: unknown
  enabledTools?: unknown
  visibleTools?: unknown
}): TripTabKey[] {
  const { visibleTools } = resolveTripDisplayInfo(trip)
  return ['itinerary', ...ALL_TRIP_TOOL_KEYS.filter((tool) => visibleTools.includes(tool))]
}

export function shouldShowTripTabBar(trip: {
  kind?: unknown
  enabledTools?: unknown
  visibleTools?: unknown
}): boolean {
  return resolveVisibleTripTabKeys(trip).length > 1
}

export function isTripToolVisible(
  tool: TripToolKey,
  trip: { kind?: unknown; enabledTools?: unknown; visibleTools?: unknown },
): boolean {
  return resolveTripDisplayInfo(trip).visibleTools.includes(tool)
}

export const TRIP_TOOL_LABELS: Record<TripToolKey, string> = {
  places: '장소 후보',
  bookings: '예약',
  checklists: '준비물',
  expenses: '정산',
}

/** "일정·예약·정산"처럼 실제로 보이는 기능만 나열한다. */
export function formatVisibleFeatureList(trip: {
  kind?: unknown
  enabledTools?: unknown
  visibleTools?: unknown
}): string {
  const { visibleTools } = resolveTripDisplayInfo(trip)
  return ['일정', ...ALL_TRIP_TOOL_KEYS.filter((tool) => visibleTools.includes(tool)).map((tool) => TRIP_TOOL_LABELS[tool])].join(
    '·',
  )
}

export function isViewOnlyFamilyRole(role: string | null | undefined): boolean {
  return role === 'VIEWER'
}

/** Adds days to a YYYY-MM-DD string (UTC date math); invalid input is returned unchanged. */
export function addDaysToDateString(dateStr: string, days: number): string {
  const trimmed = String(dateStr ?? '').trim()
  const ms = Date.parse(`${trimmed}T00:00:00Z`)
  if (!Number.isFinite(ms)) return trimmed
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * After an AI save, reload the trip first (so tabs/TODAY pick up tools that
 * gained data) and only then bump the data revision. A reload failure still
 * bumps the revision so the pages refetch with the trip they already have.
 */
export async function refreshTripContext(
  reloadTrip: () => Promise<unknown>,
  bumpRevision: () => void,
): Promise<void> {
  await Promise.resolve()
    .then(() => reloadTrip())
    .catch(() => {})
  bumpRevision()
}

/** The freshly reloaded trip wins over the pre-operation snapshot; fall back when reload failed. */
export function pickFreshTrip<T>(fresh: T | undefined | null, fallback: T): T {
  return fresh ?? fallback
}

/** With "여러 날" on, the end date must be after the start date. */
export function getMultiDayError(startDate: string, endDate: string, multiDay: boolean): string | null {
  if (!multiDay) return null
  if (!startDate || !endDate) return null
  return endDate <= startDate ? '종료일은 시작일보다 늦어야 합니다.' : null
}

export interface ReorderResult<T> {
  reordered: T[]
  movedItem: T
  beforeId?: string
  afterId?: string
}

/**
 * Computes the reordered list and the beforeId/afterId anchor for the server's
 * fractional-indexing PATCH endpoint.
 *
 * Server semantics (src/server/routes/trips/modules.ts):
 * - afterId: place moved item immediately AFTER `afterId`
 * - beforeId: place moved item immediately BEFORE `beforeId`
 */
export function computeReorderTarget<T extends { id: string }>(
  items: T[],
  fromIndex: number,
  toIndex: number,
): ReorderResult<T> | null {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return null
  }

  const movedItem = items[fromIndex]!
  const remaining = items.filter((_, idx) => idx !== fromIndex)
  const reordered = [...remaining]
  reordered.splice(toIndex, 0, movedItem)

  if (toIndex === 0) {
    return {
      reordered,
      movedItem,
      beforeId: remaining[0]?.id,
    }
  }

  return {
    reordered,
    movedItem,
    afterId: remaining[toIndex - 1]?.id,
    beforeId: remaining[toIndex]?.id,
  }
}

export interface TripDayInfo {
  dayNumber: number
  dateStr: string
  label: string
}

export function computeTripDays(startDate: string, endDate: string): TripDayInfo[] {
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return []
  }
  const count = Math.min(60, Math.floor((endMs - startMs) / 86_400_000) + 1)
  const days: TripDayInfo[] = []
  for (let i = 0; i < count; i++) {
    const d = new Date(startMs + i * 86_400_000)
    const dateStr = d.toISOString().slice(0, 10)
    const month = d.getUTCMonth() + 1
    const day = d.getUTCDate()
    days.push({
      dayNumber: i + 1,
      dateStr,
      label: `Day ${i + 1} (${month}/${day})`,
    })
  }
  return days
}

/**
 * A selectable position in the itinerary day sequence. Kept for backward
 * compatibility with older links/callers: new code resolves the active day
 * to a plain trip day number via {@link resolveActiveItineraryDay}, and the
 * unassigned archive is a section below the day list rather than a selectable
 * stop in the day sequence.
 */
export type ItineraryDaySelection = number | 'unassigned'

/**
 * Resolves the `?day=` URL parameter to the active trip day number.
 * A finite numeric value is preserved as-is; the legacy `?day=unassigned`
 * links (from when the archive was its own tab) fall back to the last trip
 * day, or Day 1 when the trip has no days. Missing or invalid values fall
 * back to the first trip day, or Day 1 when there are none.
 */
export function resolveActiveItineraryDay(
  dayParam: string | null | undefined,
  dayNumbers: ReadonlyArray<number>,
): number {
  if (dayParam === 'unassigned') {
    return dayNumbers[dayNumbers.length - 1] ?? 1
  }
  if (dayParam) {
    const numeric = Number(dayParam)
    if (Number.isFinite(numeric)) return numeric
  }
  return dayNumbers[0] ?? 1
}

/** The minimal itinerary fields that decide day-list vs unassigned-section membership. */
export interface ItinerarySectionItem {
  dayNumber: number | null
  isArchived?: boolean
  sortOrder: string
}

/**
 * An item belongs to the unassigned section when it has no day or it was
 * archived by a trip date change (archived items keep their original
 * dayNumber until they are moved back to a day).
 */
export function isUnassignedItineraryItem(item: ItinerarySectionItem): boolean {
  return item.dayNumber === null || item.isArchived === true
}

function bySortOrder<T extends ItinerarySectionItem>(a: T, b: T): number {
  return a.sortOrder.localeCompare(b.sortOrder)
}

/** The active day's visible items (archived ones excluded), in sort order. */
export function getDayItineraryItems<T extends ItinerarySectionItem>(
  items: ReadonlyArray<T>,
  activeDay: number,
): T[] {
  return items
    .filter((x) => x.dayNumber === activeDay && x.isArchived !== true)
    .sort(bySortOrder)
}

/**
 * The unassigned-section items in creation (sort-order) order. No time sort
 * or manual reorder is applied to this section.
 */
export function getUnassignedItineraryItems<T extends ItinerarySectionItem>(
  items: ReadonlyArray<T>,
): T[] {
  return items.filter(isUnassignedItineraryItem).sort(bySortOrder)
}

export type UnassignedSectionMode = 'collapsed' | 'expanded'

/**
 * Display rule for the unassigned section below the day list: with no items
 * it renders as a single collapsed add line; with one or more items it is
 * expanded and lists the cards.
 */
export function resolveUnassignedSectionMode(count: number): UnassignedSectionMode {
  return count > 0 ? 'expanded' : 'collapsed'
}

/**
 * One-tap move target for an itinerary row's action sheet: a day item moves
 * to the unassigned section (`null`), an unassigned item moves to the day
 * currently being viewed. Moving an archived item to a day also clears its
 * archived flag server-side.
 */
export function getItineraryQuickMoveTarget(
  item: ItinerarySectionItem,
  activeDay: number,
): number | null {
  return isUnassignedItineraryItem(item) ? activeDay : null
}

export type ItinerarySwipeDirection = 'next' | 'prev'

/** Minimum horizontal travel (px) before a touch sequence counts as a day swipe. */
export const ITINERARY_SWIPE_THRESHOLD_PX = 48

/**
 * Classifies a touch swipe from its total horizontal/vertical travel.
 * Returns 'next' for a leftward swipe (content follows the finger) and
 * 'prev' for a rightward one. A swipe only counts when the horizontal
 * travel reaches `thresholdPx` and strictly dominates the vertical
 * travel, so vertical list scrolling and horizontal chip scrolling with
 * mostly-vertical drift never change the day. Non-finite travel is ignored.
 */
export function resolveItinerarySwipeDirection(
  deltaX: number,
  deltaY: number,
  thresholdPx: number = ITINERARY_SWIPE_THRESHOLD_PX,
): ItinerarySwipeDirection | null {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY) || !Number.isFinite(thresholdPx)) {
    return null
  }
  const absX = Math.abs(deltaX)
  const absY = Math.abs(deltaY)
  if (absX < thresholdPx || absX <= absY) return null
  return deltaX < 0 ? 'next' : 'prev'
}

/**
 * Steps through the itinerary day sequence: trip days in order only. The
 * unassigned archive is no longer a stop in the sequence, so movement clamps
 * at both ends — Day 1 has no previous day and the last day has no next day
 * (a swipe there never lands on the archive). A `current` day that is not in
 * `dayNumbers` (e.g. a stale ?day= value) steps to the neighbouring stop
 * around its numeric position. For backward compatibility a legacy
 * `'unassigned'` current is treated as sitting just past the last day:
 * `prev` lands on the last day and `next` goes nowhere.
 */
export function getAdjacentItineraryDay(
  current: ItineraryDaySelection,
  dayNumbers: ReadonlyArray<number>,
  direction: ItinerarySwipeDirection,
): number | null {
  if (current === 'unassigned') {
    return direction === 'prev' ? (dayNumbers[dayNumbers.length - 1] ?? null) : null
  }
  const sequence: number[] = [...dayNumbers]
  const step = direction === 'next' ? 1 : -1
  const index = sequence.indexOf(current)
  let targetIndex: number
  if (index >= 0) {
    targetIndex = index + step
  } else if (typeof current === 'number' && Number.isFinite(current)) {
    const insertion = dayNumbers.filter((n) => n < current).length
    targetIndex = direction === 'next' ? insertion : insertion - 1
  } else {
    return null
  }
  return sequence[targetIndex] ?? null
}

export function computeDDayLabel(
  startDate: string,
  endDate: string,
  todayStr: string = new Date().toISOString().slice(0, 10),
): string {
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(todayMs)) {
    return '일정 미정'
  }
  if (todayMs < startMs) {
    const diff = Math.ceil((startMs - todayMs) / 86_400_000)
    return `D-${diff}`
  }
  if (todayMs === startMs) {
    return 'D-DAY'
  }
  if (todayMs <= endMs) {
    const dayNum = Math.floor((todayMs - startMs) / 86_400_000) + 1
    return `${dayNum}일차`
  }
  return '완료'
}

export function formatCurrency(amount: number, currency = 'KRW'): string {
  const rounded = Math.round(amount)
  const formatted = rounded.toLocaleString('ko-KR')
  if (currency === 'KRW') return `${formatted}원`
  return `${formatted} ${currency}`
}

export interface SettlementFormatInput {
  tripTitle: string
  baseCurrency?: string
  net: Record<string, number>
  householdNet: Record<string, number>
  transfers: Array<{ from: string; to: string; amount: number }>
  poolBalance: number
  userNames?: Record<string, string>
  familyNames?: Record<string, string>
}

export function formatSettlementSummary(input: SettlementFormatInput): string {
  const currency = input.baseCurrency || 'KRW'
  const userName = (id: string) => input.userNames?.[id] || id
  const familyName = (id: string) =>
    id === 'none' ? '개별 참가자' : input.familyNames?.[id] || id

  const lines: string[] = [`[${input.tripTitle}] 정산 요약`, `공금 잔액: ${formatCurrency(input.poolBalance, currency)}`]

  const netEntries = Object.entries(input.net)
  if (netEntries.length > 0) {
    lines.push('', '개인별 정산:')
    for (const [uid, value] of netEntries) {
      const sign = value > 0 ? '+' : ''
      lines.push(`- ${userName(uid)}: ${sign}${formatCurrency(value, currency)}`)
    }
  }

  const houseEntries = Object.entries(input.householdNet)
  if (houseEntries.length > 0) {
    lines.push('', '가구별 정산:')
    for (const [fid, value] of houseEntries) {
      const sign = value > 0 ? '+' : ''
      lines.push(`- ${familyName(fid)}: ${sign}${formatCurrency(value, currency)}`)
    }
  }

  lines.push('', '송금 안내:')
  if (input.transfers.length === 0) {
    lines.push('- 추가 송금이 필요하지 않습니다.')
  } else {
    for (const t of input.transfers) {
      lines.push(`- ${userName(t.from)} → ${userName(t.to)}: ${formatCurrency(t.amount, currency)}`)
    }
  }

  return lines.join('\n')
}

export type ValidationResult = { ok: true } | { ok: false; errors: Record<string, string> }

export function validateTripEditForm(input: {
  title: string
  startDate: string
  endDate: string
  budgetAmount?: string | number | null
}): ValidationResult {
  const errors: Record<string, string> = {}
  if (!input.title.trim()) errors.title = '제목을 입력해 주세요.'
  if (!input.startDate) errors.startDate = '시작일을 선택해 주세요.'
  if (!input.endDate) errors.endDate = '종료일을 선택해 주세요.'
  if (input.startDate && input.endDate && input.startDate > input.endDate) {
    errors.endDate = '종료일은 시작일과 같거나 이후여야 합니다.'
  }
  if (input.budgetAmount !== undefined && input.budgetAmount !== null && input.budgetAmount !== '') {
    const raw = typeof input.budgetAmount === 'string' ? input.budgetAmount.trim() : input.budgetAmount
    if (raw !== '') {
      const num = Number(raw)
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
        errors.budgetAmount = '예산은 0 이상의 정수여야 합니다.'
      }
    }
  }
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

export function validateTripForm(input: {
  hostFamilyId: string
  title: string
  startDate: string
  endDate: string
  budgetAmount?: string | number | null
}): ValidationResult {
  const base = validateTripEditForm(input)
  const errors: Record<string, string> = base.ok ? {} : { ...base.errors }
  if (!input.hostFamilyId.trim()) errors.hostFamilyId = '기준 가족을 선택해 주세요.'
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

export function tripEditDatesChanged(
  current: { startDate: string; endDate: string },
  edited: { startDate: string; endDate: string },
): boolean {
  return current.startDate !== edited.startDate || current.endDate !== edited.endDate
}

export function buildTripSaveNotice(input: {
  unassignedItemIds: string[]
  restoredItemIds: string[]
  shiftedCount: number
}): string | null {
  const parts: string[] = []
  if (input.unassignedItemIds.length > 0) {
    parts.push(`${input.unassignedItemIds.length}개 일정이 미배정 보관함으로 이동했습니다.`)
  }
  if (input.restoredItemIds.length > 0) {
    parts.push(`${input.restoredItemIds.length}개 일정이 원래 날짜로 복원됐습니다.`)
  }
  if (input.shiftedCount > 0) {
    parts.push(`${input.shiftedCount}개 일정은 날짜를 유지한 채 일차 번호가 이동했습니다.`)
  }
  return parts.length > 0 ? parts.join(' ') : null
}

export function isItineraryChangedError(err: unknown): boolean {
  return getErrorCode(err) === 'ITINERARY_CHANGED'
}

export function validatePlaceForm(input: {
  category: string
  name: string
  linkUrl?: string
}): ValidationResult {
  const errors: Record<string, string> = {}
  if (!input.category.trim()) errors.category = '카테고리를 선택해 주세요.'
  if (!input.name.trim()) errors.name = '장소 이름을 입력해 주세요.'
  if (input.linkUrl && input.linkUrl.trim()) {
    try {
      new URL(input.linkUrl.trim())
    } catch {
      errors.linkUrl = '올바른 URL 형식을 입력해 주세요.'
    }
  }
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

export function validateBookingForm(input: {
  category: string
  title: string
  startAt?: string
  endAt?: string
}): ValidationResult {
  const errors: Record<string, string> = {}
  if (!input.category.trim()) errors.category = '예약 카테고리를 선택해 주세요.'
  if (!input.title.trim()) errors.title = '예약 제목을 입력해 주세요.'
  if (input.startAt && input.endAt && input.startAt > input.endAt) {
    errors.endAt = '종료 일시는 시작 일시 이후여야 합니다.'
  }
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

export function validateExpenseForm(input: {
  title: string
  paidByUserId: string
  baseAmount: number
  poolCoveredAmount: number
  splits: Array<{ userId: string; shareAmount: number }>
}): ValidationResult {
  const errors: Record<string, string> = {}
  if (!input.title.trim()) errors.title = '지출 내역을 입력해 주세요.'
  if (!input.paidByUserId) errors.paidByUserId = '결제자를 선택해 주세요.'
  if (!Number.isSafeInteger(input.baseAmount) || input.baseAmount <= 0) {
    errors.baseAmount = '지출 금액은 1 이상의 정수여야 합니다.'
  }
  if (!Number.isSafeInteger(input.poolCoveredAmount) || input.poolCoveredAmount < 0) {
    errors.poolCoveredAmount = '공금 사용액은 0 이상의 정수여야 합니다.'
  } else if (input.poolCoveredAmount > input.baseAmount) {
    errors.poolCoveredAmount = '공금 사용액은 총 지출 금액을 초과할 수 없습니다.'
  }
  const personalAmount = input.baseAmount - input.poolCoveredAmount
  const splitSum = input.splits.reduce((sum, s) => sum + s.shareAmount, 0)
  if (input.splits.length === 0) {
    errors.splits = '최소 1명의 분담 대상이 필요합니다.'
  } else if (input.splits.some((s) => !Number.isSafeInteger(s.shareAmount) || s.shareAmount < 0)) {
    errors.splits = '분담 금액은 0 이상의 정수여야 합니다.'
  } else if (splitSum !== personalAmount) {
    errors.splits = `분담 합계(${splitSum.toLocaleString('ko-KR')})가 개인 부담액(${personalAmount.toLocaleString('ko-KR')})과 일치해야 합니다.`
  }
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

export function canDeleteTrip(role: TripRole): boolean {
  return canTrip(role, 'manage_participants')
}

export function canEditTripContent(role: TripRole): boolean {
  return role !== 'GUEST' && canTrip(role, 'edit')
}

export function getDeleteTripErrorMessage(err: unknown): string {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined
  if (status === 403) return '삭제는 주최자(ORGANIZER)만 할 수 있습니다.'
  if (status === 404) return '이미 삭제되었거나 찾을 수 없는 일정입니다.'
  if (err instanceof TypeError) return '네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
  return '삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'
}

export interface ItineraryEditDraft {
  title: string
  startTime: string
  placeName: string
  memo: string
}

/** Start-time-only payload for the row action sheet's quick time edit. */
export function buildItineraryStartTimePayload(
  version: number,
  startTime: string,
): { version: number; startTime: string | null } {
  return {
    version,
    startTime: startTime.trim() || null,
  }
}

export function buildItineraryEditPayload(
  version: number,
  draft: ItineraryEditDraft,
): {
  version: number
  title: string
  startTime: string | null
  placeName: string | null
  memo: string | null
} {
  return {
    version,
    title: draft.title.trim(),
    startTime: draft.startTime.trim() || null,
    placeName: draft.placeName.trim() || null,
    memo: draft.memo.trim() || null,
  }
}

/** The candidate-place fields an itinerary item copies its place data from. */
export interface CandidatePlaceForItinerary {
  id: string
  name: string
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  linkUrl: string | null
}

export interface ItineraryPlaceReplacePayload {
  version: number
  placeName: string
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  mapUrl: string | null
  placeId: string
}

/**
 * Builds the PATCH payload that replaces an itinerary item's place fields
 * with a candidate place's. Title, start time and memo are left out so the
 * server keeps them; missing candidate fields overwrite with null so stale
 * place data from the previous place never survives the replacement.
 */
export function buildItineraryPlaceReplacePayload(
  version: number,
  place: CandidatePlaceForItinerary,
): ItineraryPlaceReplacePayload {
  return {
    version,
    placeName: place.name,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    mapProvider: place.mapProvider,
    mapUrl: place.linkUrl,
    placeId: place.id,
  }
}

function getErrorStatus(err: unknown): number | undefined {
  return typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
    ? err.status
    : undefined
}

function getErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined
}

export function getVersionedUpdateErrorMessage(
  err: unknown,
  entityLabel: string,
): {
  message: string
  isConflict: boolean
} {
  const status = getErrorStatus(err)
  const code = getErrorCode(err)
  if (status === 409) {
    return {
      message: `다른 곳에서 ${entityLabel}이 먼저 수정되어 최신 내용을 불러왔습니다. 확인 후 다시 저장해 주세요.`,
      isConflict: true,
    }
  }
  if (status === 403) {
    return { message: `${entityLabel}을 수정할 권한이 없습니다.`, isConflict: false }
  }
  if (status === 404) {
    return { message: `${entityLabel}을 찾을 수 없습니다.`, isConflict: false }
  }
  if (code === 'POOL_OVERSPENT') {
    return { message: '공금 잔액이 부족하여 저장할 수 없습니다.', isConflict: false }
  }
  if (err instanceof TypeError) {
    return { message: '네트워크 연결을 확인한 뒤 다시 시도해 주세요.', isConflict: false }
  }
  return {
    message: `${entityLabel}을 수정하지 못했습니다. 잠시 후 다시 시도해 주세요.`,
    isConflict: false,
  }
}

export function getItineraryUpdateErrorMessage(err: unknown): {
  message: string
  isConflict: boolean
} {
  return getVersionedUpdateErrorMessage(err, '일정')
}

export function getTripUpdateErrorMessage(err: unknown): {
  message: string
  isConflict: boolean
} {
  if (getErrorCode(err) === 'ITINERARY_CHANGED') {
    return { message: '그 사이 일정이 변경되었어요. 다시 확인해 주세요.', isConflict: false }
  }
  if (getErrorCode(err) === 'INVALID_DATES') {
    return { message: '종료일은 시작일과 같거나 이후여야 합니다.', isConflict: false }
  }
  return getVersionedUpdateErrorMessage(err, '정보')
}

export function toDateTimeLocalInput(value: string | null): string {
  if (!value) return ''
  const trimmed = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00`
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return trimmed.slice(0, 16)
  }
  const ms = Date.parse(trimmed)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
