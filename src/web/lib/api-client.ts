import { hc } from 'hono/client'
import type { Module } from '../../core/constants/domain'
import type { AppType } from '../../server/index'
import type { Candidate } from '../../server/services/parse/types'
import type {
  TripDiffItem,
  TripDiffSummary,
  TripExportResponse,
  TripIoIssue,
} from '../../server/services/trip-io'
import { clearPendingInvite, shouldClearPendingInviteAfterResponse } from './pending-invite'
import { resolveTripDisplayInfo, type TripKind, type TripToolKey } from './trip-helpers'

export type { TripKind, TripToolKey }

import type { SavedPlaceIcon } from '../../core/schemas/saved_places'

export type { SavedPlaceIcon }

export interface ApiErrorPayload {
  error: {
    code: string
    message: string
    issues?: TripIoIssue[]
  }
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly issues?: TripIoIssue[]

  constructor(code: string, message: string, status: number, issues?: TripIoIssue[]) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.issues = issues
  }
}

export type FontScale = 'normal' | 'large' | 'xlarge'

export interface UserProfile {
  id: string
  email: string
  name: string
  avatarUrl: string | null
  fontScale: FontScale
  createdAt: string
}

export interface FamilySummary {
  id: string
  name: string
  type: 'EXTENDED' | 'HOUSEHOLD' | 'GROUP'
  enabledFeatures: string[]
  activeStorageConnectionId: string | null
  createdAt: string
  version: number
}

export interface FamilyMemberItem {
  id: string
  name: string
  email: string
  role: 'OWNER' | 'MEMBER' | 'VIEWER'
  joinedAt: string
}

export interface IssuedInvite {
  id: string
  token: string
  targetType: 'FAMILY' | 'TRIP'
  targetId: string
  assignedRole: 'OWNER' | 'MEMBER' | 'VIEWER' | 'GUEST'
  expiresAt: string | null
  maxUses: number | null
  usedCount: number
  revokedAt: string | null
}

export interface CommentItem {
  id: string
  entityType: string
  entityId: string
  authorUserId: string
  authorName?: string
  body: string
  createdAt: string
  updatedAt: string
}

function redirectToLoginOn401() {
  if (typeof window === 'undefined') return
  const path = window.location.pathname
  if (path === '/login' || path.startsWith('/invite/')) return
  const next = encodeURIComponent(window.location.pathname + window.location.search)
  window.location.assign(`/login?redirect=${next}`)
}

const apiFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, {
    ...init,
    credentials: 'include',
  })
  if (response.status === 401) {
    redirectToLoginOn401()
  }
  forgetPendingInviteAfterLogin(input, init, response)
  return response
}

// The invite remembered for a retry after a failed Google login is dead weight once any session API call succeeds.
function forgetPendingInviteAfterLogin(input: RequestInfo | URL, init: RequestInit | undefined, response: Response) {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
    const { pathname } = new URL(raw, window.location.origin)
    if (shouldClearPendingInviteAfterResponse(pathname, method, response.ok)) clearPendingInvite()
  } catch {
    // never let bookkeeping break an API call
  }
}

// Hono RPC client typed against AppType (basePath '/api/v1' is included in AppType)
export const rpc = hc<AppType>('/', { fetch: apiFetch })

export interface MinimalResponse {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}

export async function parseApiResponse<T>(res: MinimalResponse): Promise<T> {
  const contentType = res.headers.get('content-type') || ''
  const isJson = contentType.includes('application/json')
  const payload = isJson ? await res.json() : null

  if (!res.ok) {
    if (res.status === 401) {
      redirectToLoginOn401()
    }
    const errBody = payload as Partial<ApiErrorPayload> | null
    const code = errBody?.error?.code || `HTTP_${res.status}`
    const message = errBody?.error?.message || '요청을 처리하지 못했습니다.'
    const issues = Array.isArray(errBody?.error?.issues) ? errBody.error.issues : undefined
    throw new ApiError(code, message, res.status, issues)
  }

  return payload as T
}

export async function getCurrentUser(): Promise<UserProfile> {
  const res = await rpc.api.v1.auth.me.$get()
  const data = await parseApiResponse<{ user: UserProfile }>(res)
  return data.user
}

export async function logout(): Promise<void> {
  clearPendingInvite()
  const res = await rpc.api.v1.auth.logout.$post()
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function listFamilies(): Promise<FamilySummary[]> {
  const res = await rpc.api.v1.families.$get()
  const data = await parseApiResponse<{ families: FamilySummary[] }>(res)
  return data.families
}

export async function createOnboardingFamily(input: {
  name: string
  type: 'EXTENDED' | 'HOUSEHOLD' | 'GROUP'
}): Promise<FamilySummary> {
  const res = await rpc.api.v1.onboarding.$post({ json: input })
  const data = await parseApiResponse<{ family: FamilySummary }>(res)
  return data.family
}

export async function createFamily(input: {
  name: string
  type: 'EXTENDED' | 'HOUSEHOLD' | 'GROUP'
}): Promise<FamilySummary> {
  const res = await rpc.api.v1.families.$post({ json: input })
  const data = await parseApiResponse<{ family: FamilySummary }>(res)
  return data.family
}

export async function getFamily(familyId: string): Promise<FamilySummary> {
  const res = await rpc.api.v1.families[':familyId'].$get({ param: { familyId } })
  const data = await parseApiResponse<{ family: FamilySummary }>(res)
  return data.family
}

export async function updateFamily(
  familyId: string,
  input: {
    name?: string
    type?: 'EXTENDED' | 'HOUSEHOLD' | 'GROUP'
    enabledFeatures?: string[]
    version: number
  },
): Promise<FamilySummary> {
  const res = await rpc.api.v1.families[':familyId'].$patch({
    param: { familyId },
    json: {
      ...input,
      enabledFeatures: input.enabledFeatures as Module[] | undefined,
    },
  })
  const data = await parseApiResponse<{ family: FamilySummary }>(res)
  return data.family
}

export async function listFamilyMembers(familyId: string): Promise<FamilyMemberItem[]> {
  const res = await rpc.api.v1.families[':familyId'].members.$get({ param: { familyId } })
  const data = await parseApiResponse<{ members: FamilyMemberItem[] }>(res)
  return data.members
}

export async function updateFamilyMemberRole(
  familyId: string,
  userId: string,
  role: 'OWNER' | 'MEMBER' | 'VIEWER',
): Promise<void> {
  const res = await rpc.api.v1.families[':familyId'].members[':userId'].$patch({
    param: { familyId, userId },
    json: { role },
  })
  await parseApiResponse(res)
}

export async function removeFamilyMember(familyId: string, userId: string): Promise<void> {
  const res = await rpc.api.v1.families[':familyId'].members[':userId'].$delete({
    param: { familyId, userId },
  })
  await parseApiResponse(res)
}

export async function createFamilyInvite(
  familyId: string,
  input: {
    assignedRole: 'MEMBER' | 'VIEWER'
    maxUses: number | null
    expiresAt: string | null
  },
): Promise<IssuedInvite> {
  const res = await rpc.api.v1.families[':familyId'].invites.$post({
    param: { familyId },
    json: {
      targetType: 'FAMILY',
      targetId: familyId,
      assignedRole: input.assignedRole,
      maxUses: input.maxUses,
      expiresAt: input.expiresAt,
    },
  })
  const data = await parseApiResponse<{ invite: IssuedInvite }>(res)
  return data.invite
}

export async function revokeFamilyInvite(familyId: string, inviteId: string): Promise<void> {
  const res = await rpc.api.v1.families[':familyId'].invites[':inviteId'].$delete({
    param: { familyId, inviteId },
  })
  await parseApiResponse(res)
}

export type InvitePreview =
  | { targetType?: 'FAMILY'; familyName: string; role: string }
  | { targetType: 'TRIP'; tripTitle: string; role: string; visibleTools?: TripToolKey[] }

export async function getInvitePreview(token: string): Promise<InvitePreview> {
  const res = await rpc.api.v1.invites[':token'].$get({ param: { token } })
  return parseApiResponse<InvitePreview>(res)
}

export async function acceptInvite(token: string): Promise<void> {
  const res = await rpc.api.v1.invites[':token'].accept.$post({ param: { token } })
  await parseApiResponse<{ ok: boolean }>(res)
}

// ---------------------------------------------------------------------------
// Thin adapters for Phase 2 / Phase 3-A routes not yet in AppType
// ---------------------------------------------------------------------------

export async function listComments(entityType: string, entityId: string): Promise<CommentItem[]> {
  const query = new URLSearchParams({ entityType, entityId }).toString()
  const res = await apiFetch(`/api/v1/comments?${query}`)
  if (res.status === 404) return []
  const data = await parseApiResponse<{ comments: CommentItem[] }>(res)
  return data.comments
}

export async function createComment(input: {
  entityType: string
  entityId: string
  body: string
}): Promise<CommentItem> {
  const res = await apiFetch('/api/v1/comments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const data = await parseApiResponse<{ comment: CommentItem }>(res)
  return data.comment
}

export async function updateFontScalePreference(fontScale: FontScale): Promise<void> {
  const res = await apiFetch('/api/v1/users/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fontScale }),
  })
  if (res.status === 404) return
  await parseApiResponse(res)
}

export async function registerPushSubscription(subscription: PushSubscriptionJSON): Promise<void> {
  const res = await apiFetch('/api/v1/notifications/push-subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      p256dh: subscription.keys?.p256dh || '',
      auth: subscription.keys?.auth || '',
      userAgent: navigator.userAgent,
    }),
  })
  if (res.status === 404) return
  await parseApiResponse(res)
}

export async function devMockLogin(): Promise<boolean> {
  const res = await apiFetch('/api/v1/auth/mock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (res.status === 404) {
    throw new ApiError('MOCK_ROUTE_NOT_READY', '서버 개발용 로그인 라우트가 아직 연결되지 않았습니다.', 404)
  }
  await parseApiResponse(res)
  return true
}

export async function unregisterPushSubscription(endpoint: string): Promise<void> {
  const res = await apiFetch('/api/v1/notifications/push-subscriptions', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  })
  if (res.status === 404) return
  await parseApiResponse(res)
}

// ---------------------------------------------------------------------------
// Phase 2: Owner Google Drive Storage & Files
// ---------------------------------------------------------------------------

export interface FamilyStorageStatus {
  status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR'
  rootFolderName: string | null
}

export async function getFamilyStorage(familyId: string): Promise<FamilyStorageStatus> {
  const res = await rpc.api.v1.families[':familyId'].storage.$get({ param: { familyId } })
  return parseApiResponse<FamilyStorageStatus>(res)
}

export async function connectFamilyStorage(familyId: string): Promise<{ authorizationUrl: string }> {
  const res = await rpc.api.v1.families[':familyId'].storage.connect.$post({ param: { familyId } })
  return parseApiResponse<{ authorizationUrl: string }>(res)
}

export async function ensureFamilyStorageRootFolder(
  familyId: string,
): Promise<{ rootFolderName: string }> {
  const res = await rpc.api.v1.families[':familyId'].storage['root-folder'].$post({
    param: { familyId },
  })
  return parseApiResponse<{ rootFolderName: string }>(res)
}

export async function disconnectFamilyStorage(familyId: string): Promise<void> {
  const res = await rpc.api.v1.families[':familyId'].storage.$delete({ param: { familyId } })
  await parseApiResponse<{ ok: boolean }>(res)
}

export interface UploadedFileMeta {
  id: string
  name: string
  mimeType: string
  sizeBytes: number
}

export async function uploadTripFile(input: {
  file: File
  familyId: string
  tripId?: string
  bookingId?: string
  kind: 'booking' | 'expense' | 'album' | 'vault'
}): Promise<UploadedFileMeta> {
  const form = new FormData()
  form.append('file', input.file)
  form.append('familyId', input.familyId)
  if (input.tripId) form.append('tripId', input.tripId)
  if (input.bookingId) form.append('bookingId', input.bookingId)
  form.append('kind', input.kind)

  const res = await apiFetch('/api/v1/files/upload', {
    method: 'POST',
    body: form,
  })
  const data = await parseApiResponse<{ file: UploadedFileMeta }>(res)
  return data.file
}

export async function deleteTripFile(fileId: string): Promise<void> {
  const res = await apiFetch(`/api/v1/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export function getFileStreamUrl(fileId: string, thumbnail = false): string {
  return `/api/v1/files/${encodeURIComponent(fileId)}${thumbnail ? '/thumbnail' : ''}`
}

// ---------------------------------------------------------------------------
// Phase 3-A: Travel MVP (hc<AppType>)
// ---------------------------------------------------------------------------

export interface TripSummary {
  id: string
  hostFamilyId: string
  title: string
  destination: string | null
  startDate: string
  endDate: string
  budgetAmount: number | null
  baseCurrency: string
  defaultExchangeRates: Record<string, number>
  status: 'PLANNING' | 'UPCOMING' | 'ONGOING' | 'COMPLETED' | 'CANCELLED'
  kind: TripKind
  enabledTools: TripToolKey[]
  visibleTools: TripToolKey[]
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

/** Fills kind/enabledTools/visibleTools for old responses and offline caches that lack them. */
export function normalizeTripSummary(trip: TripSummary): TripSummary {
  return { ...trip, ...resolveTripDisplayInfo(trip) }
}

export interface TripParticipantItem {
  id: string
  tripId: string
  userId: string
  sourceFamilyId: string | null
  role: 'ORGANIZER' | 'MEMBER' | 'GUEST'
  joinedAt: string
  version: number
}

export interface ItineraryItem {
  id: string
  tripId: string
  dayNumber: number | null
  sortOrder: string
  startTime: string | null
  title: string
  placeName: string | null
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  mapUrl: string | null
  memo: string | null
  placeId: string | null
  isArchived: boolean
  version: number
}

export interface PlaceItem {
  id: string
  tripId: string
  category: string
  name: string
  address: string | null
  lat: number | null
  lng: number | null
  mapProvider: string | null
  linkUrl: string | null
  memo: string | null
  status: 'CANDIDATE' | 'SELECTED' | 'REJECTED'
  version: number
  score: number
}

export interface BookingFileItem {
  id: string
  file_name: string
  mime_type: string
  status: string
}

export interface BookingItem {
  id: string
  tripId: string
  category: 'FLIGHT' | 'STAY' | 'RENTAL' | 'TICKET' | 'ETC'
  title: string
  confirmationCode: string | null
  startAt: string | null
  endAt: string | null
  address: string | null
  memo: string | null
  version: number
  files?: BookingFileItem[]
}

export interface ChecklistItem {
  id: string
  tripId: string
  scope: 'SHARED' | 'PERSONAL'
  title: string
  assigneeUserId: string | null
  isChecked: boolean
  sortOrder: string
  version: number
}

export interface PoolContributionItem {
  id: string
  tripId: string
  userId: string
  sourceFamilyId: string | null
  originalAmount: number
  originalCurrency: string
  baseAmount: number
  version: number
}

export interface ExpenseSplitItem {
  id?: string
  expenseId?: string
  userId: string
  shareAmount: number
}

export interface ExpenseItem {
  id: string
  tripId: string
  paidByUserId: string
  category: string
  title: string
  originalAmount: number
  originalCurrency: string
  exchangeRate: number
  baseAmount: number
  poolCoveredAmount: number
  spentAt: string
  version: number
  splits: ExpenseSplitItem[]
}

export interface SettlementResponse {
  net: Record<string, number>
  transfers: Array<{ from: string; to: string; amount: number }>
  householdNet: Record<string, number>
  poolBalance: number
  summaryText: string
}

export async function listTrips(): Promise<TripSummary[]> {
  const res = await rpc.api.v1.trips.$get()
  const data = await parseApiResponse<{ trips: TripSummary[] }>(res)
  return data.trips.map(normalizeTripSummary)
}

export async function createTrip(input: {
  hostFamilyId: string
  title: string
  destination?: string | null
  startDate: string
  endDate: string
  budgetAmount?: number | null
  baseCurrency?: string
  kind?: TripKind
  enabledTools?: TripToolKey[]
  firstPlaceName?: string | null
  participantUserIds?: string[]
}): Promise<TripSummary> {
  const res = await rpc.api.v1.trips.$post({ json: input })
  const data = await parseApiResponse<{ trip: TripSummary }>(res)
  return normalizeTripSummary(data.trip)
}

export async function getTrip(tripId: string): Promise<TripSummary> {
  const res = await rpc.api.v1.trips[':tripId'].$get({ param: { tripId } })
  const data = await parseApiResponse<{ trip: TripSummary }>(res)
  return normalizeTripSummary(data.trip)
}

export async function updateTrip(
  tripId: string,
  input: {
    version: number
    title?: string
    destination?: string | null
    startDate?: string
    endDate?: string
    budgetAmount?: number | null
    status?: TripSummary['status']
    kind?: TripKind
    enabledTools?: TripToolKey[]
    expectedUnassignedItemIds?: string[]
  },
): Promise<{
  trip: TripSummary
  unassignedItemIds: string[]
  restoredItemIds: string[]
  shiftedCount: number
}> {
  const res = await rpc.api.v1.trips[':tripId'].$patch({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{
    trip: TripSummary
    unassignedItemIds: string[]
    restoredItemIds: string[]
    shiftedCount: number
  }>(res)
  return { ...data, trip: normalizeTripSummary(data.trip) }
}

export interface TripDateChangePreview {
  shiftedCount: number
  willUnassign: { id: string; title: string; date: string }[]
  willRestore: { id: string; title: string }[]
}

export async function previewTripDateChange(
  tripId: string,
  input: { startDate: string; endDate: string },
): Promise<TripDateChangePreview> {
  const res = await rpc.api.v1.trips[':tripId']['date-change-preview'].$post({
    param: { tripId },
    json: input,
  })
  return parseApiResponse<TripDateChangePreview>(res)
}

export async function deleteTrip(tripId: string): Promise<{ ok: boolean }> {
  const res = await rpc.api.v1.trips[':tripId'].$delete({
    param: { tripId },
  })
  return parseApiResponse<{ ok: boolean }>(res)
}

export async function listTripParticipants(tripId: string): Promise<TripParticipantItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].participants.$get({ param: { tripId } })
  const data = await parseApiResponse<{ participants: TripParticipantItem[] }>(res)
  return data.participants
}

export async function createTripGuestInvite(
  tripId: string,
  input: { maxUses: number | null; expiresAt: string | null },
): Promise<IssuedInvite> {
  const res = await rpc.api.v1.trips[':tripId'].invites.$post({
    param: { tripId },
    json: {
      targetType: 'TRIP',
      targetId: tripId,
      assignedRole: 'GUEST',
      maxUses: input.maxUses,
      expiresAt: input.expiresAt,
    },
  })
  const data = await parseApiResponse<{ invite: IssuedInvite }>(res)
  return data.invite
}

export async function listItinerary(tripId: string): Promise<ItineraryItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].itinerary.$get({ param: { tripId } })
  const data = await parseApiResponse<{ items: ItineraryItem[] }>(res)
  return data.items
}

export async function createItineraryItem(
  tripId: string,
  input: {
    dayNumber?: number | null
    startTime?: string | null
    title: string
    placeName?: string | null
    address?: string | null
    lat?: number | null
    lng?: number | null
    mapProvider?: string | null
    mapUrl?: string | null
    memo?: string | null
    placeId?: string | null
  },
): Promise<ItineraryItem> {
  const res = await rpc.api.v1.trips[':tripId'].itinerary.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ item: ItineraryItem }>(res)
  return data.item
}

export async function updateItineraryItem(
  tripId: string,
  itemId: string,
  input: {
    version: number
    beforeId?: string
    afterId?: string
    title?: string
    dayNumber?: number | null
    startTime?: string | null
    placeName?: string | null
    address?: string | null
    lat?: number | null
    lng?: number | null
    mapProvider?: string | null
    mapUrl?: string | null
    memo?: string | null
    placeId?: string | null
  },
): Promise<ItineraryItem> {
  const res = await rpc.api.v1.trips[':tripId'].itinerary[':itemId'].$patch({
    param: { tripId, itemId },
    json: input,
  })
  const data = await parseApiResponse<{ item: ItineraryItem }>(res)
  return data.item
}

export async function sortItineraryByTime(
  tripId: string,
  dayNumber: number,
): Promise<{ ok: boolean; dayNumber: number; count: number }> {
  const res = await rpc.api.v1.trips[':tripId'].itinerary['sort-by-time'].$post({
    param: { tripId },
    json: { dayNumber },
  })
  const data = await parseApiResponse<{ ok: boolean; dayNumber: number; count: number }>(res)
  return data
}

export async function deleteItineraryItem(tripId: string, itemId: string): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId'].itinerary[':itemId'].$delete({
    param: { tripId, itemId },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function listPlaces(tripId: string, category?: string): Promise<PlaceItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].places.$get({
    param: { tripId },
  })
  const data = await parseApiResponse<{ places: PlaceItem[] }>(res)
  return category ? data.places.filter((p) => p.category === category) : data.places
}

export async function createPlace(
  tripId: string,
  input: {
    category: string
    name: string
    address?: string | null
    lat?: number | null
    lng?: number | null
    mapProvider?: string | null
    linkUrl?: string | null
    memo?: string | null
  },
): Promise<PlaceItem> {
  const res = await rpc.api.v1.trips[':tripId'].places.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ place: PlaceItem }>(res)
  return { ...data.place, score: data.place.score ?? 0 }
}

export async function resolvePlaceUrl(
  tripId: string,
  url: string,
): Promise<{ lat: number; lng: number; mapProvider: string; linkUrl: string }> {
  const res = await rpc.api.v1.trips[':tripId'].places.resolve.$post({
    param: { tripId },
    json: { url },
  })
  return parseApiResponse<{ lat: number; lng: number; mapProvider: string; linkUrl: string }>(res)
}

export async function votePlace(tripId: string, placeId: string, vote: -1 | 0 | 1): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId'].places[':placeId'].vote.$put({
    param: { tripId, placeId },
    json: { vote },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function promotePlace(
  tripId: string,
  placeId: string,
  input: { dayNumber?: number | null; beforeId?: string; afterId?: string } = {},
): Promise<ItineraryItem> {
  const res = await rpc.api.v1.trips[':tripId'].places[':placeId'].promote.$post({
    param: { tripId, placeId },
    json: input,
  })
  const data = await parseApiResponse<{ item: ItineraryItem }>(res)
  return data.item
}

export async function listBookings(tripId: string): Promise<BookingItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].bookings.$get({ param: { tripId } })
  const data = await parseApiResponse<{ bookings: BookingItem[] }>(res)
  return data.bookings
}

export async function createBooking(
  tripId: string,
  input: {
    category: BookingItem['category']
    title: string
    confirmationCode?: string | null
    startAt?: string | null
    endAt?: string | null
    address?: string | null
    memo?: string | null
  },
): Promise<BookingItem> {
  const res = await rpc.api.v1.trips[':tripId'].bookings.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ booking: BookingItem }>(res)
  return data.booking
}

export async function updateBooking(
  tripId: string,
  bookingId: string,
  input: {
    version: number
    category?: BookingItem['category']
    title?: string
    confirmationCode?: string | null
    memo?: string | null
    startAt?: string | null
    endAt?: string | null
    address?: string | null
  },
): Promise<BookingItem> {
  const res = await rpc.api.v1.trips[':tripId'].bookings[':bookingId'].$patch({
    param: { tripId, bookingId },
    json: input,
  })
  const data = await parseApiResponse<{ booking: BookingItem }>(res)
  return data.booking
}

export async function deleteBooking(tripId: string, bookingId: string): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId'].bookings[':bookingId'].$delete({
    param: { tripId, bookingId },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function listChecklists(tripId: string): Promise<ChecklistItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].checklists.$get({ param: { tripId } })
  const data = await parseApiResponse<{ items: ChecklistItem[] }>(res)
  return data.items
}

export async function createChecklistItem(
  tripId: string,
  input: {
    scope: 'SHARED' | 'PERSONAL'
    title: string
    assigneeUserId?: string | null
    isChecked?: boolean
  },
): Promise<ChecklistItem> {
  const res = await rpc.api.v1.trips[':tripId'].checklists.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ item: ChecklistItem }>(res)
  return data.item
}

export async function updateChecklistItem(
  tripId: string,
  itemId: string,
  input: {
    version: number
    title?: string
    isChecked?: boolean
    assigneeUserId?: string | null
    beforeId?: string
    afterId?: string
  },
): Promise<ChecklistItem> {
  const { beforeId: _b, afterId: _a, ...serverPayload } = input
  const res = await rpc.api.v1.trips[':tripId'].checklists[':itemId'].$patch({
    param: { tripId, itemId },
    json: serverPayload,
  })
  const data = await parseApiResponse<{ item: ChecklistItem }>(res)
  return data.item
}

export async function deleteChecklistItem(tripId: string, itemId: string): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId'].checklists[':itemId'].$delete({
    param: { tripId, itemId },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function listPoolContributions(tripId: string): Promise<PoolContributionItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].pool.$get({ param: { tripId } })
  const data = await parseApiResponse<{ contributions: PoolContributionItem[] }>(res)
  return data.contributions
}

export async function createPoolContribution(
  tripId: string,
  input: {
    originalAmount: number
    originalCurrency: string
    baseAmount: number
    sourceFamilyId?: string | null
  },
): Promise<PoolContributionItem> {
  const res = await rpc.api.v1.trips[':tripId'].pool.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ contribution: PoolContributionItem }>(res)
  return data.contribution
}

export async function listExpenses(tripId: string): Promise<ExpenseItem[]> {
  const res = await rpc.api.v1.trips[':tripId'].expenses.$get({ param: { tripId } })
  const data = await parseApiResponse<{ expenses: ExpenseItem[] }>(res)
  return data.expenses
}

export async function createExpense(
  tripId: string,
  input: {
    paidByUserId: string
    category: string
    title: string
    originalAmount: number
    originalCurrency: string
    exchangeRate: number
    baseAmount: number
    poolCoveredAmount: number
    spentAt: string
    splits: Array<{ userId: string; shareAmount: number }>
  },
): Promise<ExpenseItem> {
  const res = await rpc.api.v1.trips[':tripId'].expenses.$post({
    param: { tripId },
    json: input,
  })
  const data = await parseApiResponse<{ expense: ExpenseItem }>(res)
  return data.expense
}

export async function updateExpense(
  tripId: string,
  expenseId: string,
  input: {
    version: number
    paidByUserId: string
    category: string
    title: string
    originalAmount: number
    originalCurrency: string
    exchangeRate: number
    baseAmount: number
    poolCoveredAmount: number
    spentAt: string
    splits: Array<{ userId: string; shareAmount: number }>
  },
): Promise<{ ok: boolean; version: number }> {
  const res = await rpc.api.v1.trips[':tripId'].expenses[':expenseId'].$patch({
    param: { tripId, expenseId },
    json: input,
  })
  return parseApiResponse<{ ok: boolean; version: number }>(res)
}

export async function deleteExpense(
  tripId: string,
  expenseId: string,
  version: number,
): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId'].expenses[':expenseId'].$delete({
    param: { tripId, expenseId },
    json: { version },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function getSettlement(tripId: string): Promise<SettlementResponse> {
  const res = await rpc.api.v1.trips[':tripId'].settlement.$get({ param: { tripId } })
  return parseApiResponse<SettlementResponse>(res)
}

export type ParseTripInputPayload =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }

export interface ParseTripResponse {
  candidates: Candidate[]
  provider: string
  cached: boolean
}

export async function parseTripInput(
  tripId: string,
  input: ParseTripInputPayload,
  signal?: AbortSignal,
): Promise<ParseTripResponse> {
  const res = await rpc.api.v1.trips[':tripId'].parse.$post(
    {
      param: { tripId },
      json: input,
    },
    signal ? { init: { signal } } : undefined,
  )
  return parseApiResponse<ParseTripResponse>(res)
}

export interface TranscribeTripResponse {
  text: string
}

export async function transcribeTripAudio(
  tripId: string,
  audio: Blob,
  mimeType: string,
  signal?: AbortSignal,
): Promise<TranscribeTripResponse> {
  const extMap: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
  }
  const baseMime = mimeType.split(';')[0]?.trim().toLowerCase() || 'audio/webm'
  const ext = extMap[baseMime] || 'webm'
  const file = new File([audio], `voice-input.${ext}`, { type: baseMime })
  const form = new FormData()
  form.append('audio', file)

  const res = await apiFetch(`/api/v1/trips/${encodeURIComponent(tripId)}/transcribe`, {
    method: 'POST',
    body: form,
    signal,
  })
  return parseApiResponse<TranscribeTripResponse>(res)
}

export interface TripImportPreviewResponse {
  summary: TripDiffSummary
  items: TripDiffItem[]
  errors: TripIoIssue[]
  warnings: TripIoIssue[]
}

export interface TripImportApplyResponse {
  ok: true
  applied: {
    added: number
    updated: number
    deleted: number
    skippedConflicts: number
  }
}

export async function exportTripJson(tripId: string): Promise<TripExportResponse> {
  const res = await rpc.api.v1.trips[':tripId'].export.$get({ param: { tripId } })
  return parseApiResponse<TripExportResponse>(res)
}

export async function previewTripImport(
  tripId: string,
  payload: unknown,
): Promise<TripImportPreviewResponse> {
  const res = await apiFetch(`/api/v1/trips/${encodeURIComponent(tripId)}/import/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseApiResponse<TripImportPreviewResponse>(res)
}

export async function applyTripImport(
  tripId: string,
  payload: Record<string, unknown>,
): Promise<TripImportApplyResponse> {
  const res = await apiFetch(`/api/v1/trips/${encodeURIComponent(tripId)}/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseApiResponse<TripImportApplyResponse>(res)
}

// ---------------------------------------------------------------------------
// Trip API Keys (Remote MCP access)
// ---------------------------------------------------------------------------

export type TripApiKeyScope = 'READ' | 'WRITE'

export interface TripApiKeyItem {
  id: string
  name: string
  keyPrefix: string
  scope: TripApiKeyScope
  createdBy: string
  expiresAt: string | null
  revokedAt: string | null
  lastUsedAt: string | null
  createdAt: string
}

export interface CreateTripApiKeyInput {
  name: string
  scope: TripApiKeyScope
  expiresInDays?: number
}

export interface IssueTripApiKeyResponse {
  key: TripApiKeyItem
  rawKey: string
}

export async function listTripApiKeys(tripId: string): Promise<TripApiKeyItem[]> {
  const res = await rpc.api.v1.trips[':tripId']['api-keys'].$get({ param: { tripId } })
  const data = await parseApiResponse<{ keys: TripApiKeyItem[] }>(res)
  return data.keys
}

export async function createTripApiKey(
  tripId: string,
  input: CreateTripApiKeyInput,
): Promise<IssueTripApiKeyResponse> {
  const res = await rpc.api.v1.trips[':tripId']['api-keys'].$post({
    param: { tripId },
    json: input,
  })
  return parseApiResponse<IssueTripApiKeyResponse>(res)
}

export async function revokeTripApiKey(tripId: string, keyId: string): Promise<void> {
  const res = await rpc.api.v1.trips[':tripId']['api-keys'][':keyId'].$delete({
    param: { tripId, keyId },
  })
  await parseApiResponse<null>(res)
}

// ---------------------------------------------------------------------------
// Saved Places (personal places, optionally shared to one family)
// ---------------------------------------------------------------------------

export interface SavedPlaceItem {
  id: string
  ownerUserId: string
  familyId: string | null
  alias: string
  name: string
  address: string | null
  lat: number | null
  lng: number | null
  googleMapUrl: string | null
  naverMapUrl: string | null
  icon: SavedPlaceIcon
  note: string | null
  createdAt: string
  updatedAt: string
  version: number
  ownerIsMe: boolean
}

export interface CreateSavedPlaceInput {
  familyId?: string | null
  alias: string
  name: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  googleMapUrl?: string | null
  naverMapUrl?: string | null
  icon?: SavedPlaceIcon
  note?: string | null
}

export interface UpdateSavedPlaceInput {
  version: number
  familyId?: string | null
  alias?: string
  name?: string
  address?: string | null
  lat?: number | null
  lng?: number | null
  googleMapUrl?: string | null
  naverMapUrl?: string | null
  icon?: SavedPlaceIcon
  note?: string | null
}

export async function listSavedPlaces(familyId?: string | null): Promise<SavedPlaceItem[]> {
  const filter = familyId?.trim() ? familyId.trim() : null
  const res = filter
    ? await rpc.api.v1['saved-places'].$get({ query: { familyId: filter } })
    : await rpc.api.v1['saved-places'].$get()
  const data = await parseApiResponse<{ places: SavedPlaceItem[] }>(res)
  return data.places
}

export async function getSavedPlace(placeId: string): Promise<SavedPlaceItem> {
  const res = await rpc.api.v1['saved-places'][':placeId'].$get({ param: { placeId } })
  const data = await parseApiResponse<{ place: SavedPlaceItem }>(res)
  return data.place
}

export async function createSavedPlace(input: CreateSavedPlaceInput): Promise<SavedPlaceItem> {
  const res = await rpc.api.v1['saved-places'].$post({ json: input })
  const data = await parseApiResponse<{ place: SavedPlaceItem }>(res)
  return data.place
}

export async function updateSavedPlace(
  placeId: string,
  input: UpdateSavedPlaceInput,
): Promise<SavedPlaceItem> {
  const res = await rpc.api.v1['saved-places'][':placeId'].$patch({
    param: { placeId },
    json: input,
  })
  const data = await parseApiResponse<{ place: SavedPlaceItem }>(res)
  return data.place
}

// ---------------------------------------------------------------------------
// Family tasks & polls (shopping / chores / notices)
// ---------------------------------------------------------------------------

export type FamilyTaskKind = 'SHOPPING' | 'CHORE' | 'NOTICE'

export interface FamilyTaskItem {
  id: string
  familyId: string
  kind: FamilyTaskKind
  title: string
  note: string | null
  assigneeUserId: string | null
  isDone: boolean
  doneBy: string | null
  doneAt: string | null
  dueDate: string | null
  sortOrder: string
  isPinned: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface FamilyPollOptionItem {
  id: string
  pollId: string
  label: string
  sortOrder: string
  votes: number
}

export interface FamilyPollItem {
  id: string
  familyId: string
  question: string
  status: 'OPEN' | 'CLOSED'
  createdBy: string
  createdAt: string
  closedAt: string | null
  options: FamilyPollOptionItem[]
  totalVotes: number
  myOptionId: string | null
}

export async function listFamilyTasks(familyId: string): Promise<FamilyTaskItem[]> {
  const res = await rpc.api.v1.families[':familyId'].tasks.$get({ param: { familyId } })
  const data = await parseApiResponse<{ items: FamilyTaskItem[] }>(res)
  return data.items
}

export async function createFamilyTask(
  familyId: string,
  input: {
    kind: FamilyTaskKind
    title: string
    note?: string | null
    assigneeUserId?: string | null
    dueDate?: string | null
    isPinned?: boolean
  },
): Promise<FamilyTaskItem> {
  const res = await rpc.api.v1.families[':familyId'].tasks.$post({ param: { familyId }, json: input })
  const data = await parseApiResponse<{ task: FamilyTaskItem }>(res)
  return data.task
}

export async function getFamilyTask(familyId: string, taskId: string): Promise<FamilyTaskItem> {
  const res = await rpc.api.v1.families[':familyId'].tasks[':taskId'].$get({ param: { familyId, taskId } })
  const data = await parseApiResponse<{ task: FamilyTaskItem }>(res)
  return data.task
}

export async function updateFamilyTask(
  familyId: string,
  taskId: string,
  input: {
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
  },
): Promise<FamilyTaskItem> {
  const res = await rpc.api.v1.families[':familyId'].tasks[':taskId'].$patch({
    param: { familyId, taskId },
    json: input,
  })
  const data = await parseApiResponse<{ task: FamilyTaskItem }>(res)
  return data.task
}

export async function toggleFamilyTask(familyId: string, taskId: string, version: number): Promise<FamilyTaskItem> {
  const res = await rpc.api.v1.families[':familyId'].tasks[':taskId'].toggle.$post({
    param: { familyId, taskId },
    json: { version },
  })
  const data = await parseApiResponse<{ task: FamilyTaskItem }>(res)
  return data.task
}

export async function reorderFamilyTask(
  familyId: string,
  input: { taskId: string; version: number; beforeId?: string; afterId?: string },
): Promise<FamilyTaskItem> {
  const res = await rpc.api.v1.families[':familyId'].tasks.reorder.$post({
    param: { familyId },
    json: input,
  })
  const data = await parseApiResponse<{ task: FamilyTaskItem }>(res)
  return data.task
}

export async function deleteFamilyTask(familyId: string, taskId: string, version: number): Promise<void> {
  const res = await apiFetch(
    `/api/v1/families/${encodeURIComponent(familyId)}/tasks/${encodeURIComponent(taskId)}?version=${encodeURIComponent(String(version))}`,
    { method: 'DELETE' },
  )
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function clearDoneFamilyTasks(familyId: string, kind: FamilyTaskKind): Promise<number> {
  const res = await rpc.api.v1.families[':familyId'].tasks['clear-done'].$post({
    param: { familyId },
    json: { kind },
  })
  const data = await parseApiResponse<{ ok: boolean; deleted: number }>(res)
  return data.deleted
}

export async function listFamilyPolls(familyId: string): Promise<FamilyPollItem[]> {
  const res = await rpc.api.v1.families[':familyId'].polls.$get({ param: { familyId } })
  const data = await parseApiResponse<{ polls: FamilyPollItem[] }>(res)
  return data.polls
}

export async function createFamilyPoll(
  familyId: string,
  input: { question: string; options: string[] },
): Promise<FamilyPollItem> {
  const res = await rpc.api.v1.families[':familyId'].polls.$post({ param: { familyId }, json: input })
  const data = await parseApiResponse<{ poll: FamilyPollItem }>(res)
  return data.poll
}

export async function voteFamilyPoll(
  familyId: string,
  pollId: string,
  optionId: string,
): Promise<FamilyPollItem | null> {
  const res = await rpc.api.v1.families[':familyId'].polls[':pollId'].vote.$put({
    param: { familyId, pollId },
    json: { optionId },
  })
  const data = await parseApiResponse<{ poll: FamilyPollItem | null }>(res)
  return data.poll
}

export async function closeFamilyPoll(familyId: string, pollId: string): Promise<FamilyPollItem | null> {
  const res = await rpc.api.v1.families[':familyId'].polls[':pollId'].close.$post({
    param: { familyId, pollId },
  })
  const data = await parseApiResponse<{ poll: FamilyPollItem | null }>(res)
  return data.poll
}

export async function deleteFamilyPoll(familyId: string, pollId: string): Promise<void> {
  const res = await rpc.api.v1.families[':familyId'].polls[':pollId'].$delete({
    param: { familyId, pollId },
  })
  await parseApiResponse<{ ok: boolean }>(res)
}

// ---------------------------------------------------------------------------
// Family calendar events (shared schedule + birthdays/anniversaries)
// ---------------------------------------------------------------------------

export type FamilyEventKind = 'EVENT' | 'BIRTHDAY' | 'ANNIVERSARY'
export type FamilyEventRepeat = 'NONE' | 'YEARLY'

export interface FamilyEventItem {
  id: string
  familyId: string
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
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

/** An event as returned by the range query: base fields plus the occurrence period inside the range. */
export interface FamilyEventOccurrenceItem extends FamilyEventItem {
  occurrenceStartDate: string
  occurrenceEndDate: string
}

export interface UpcomingFamilyEventItem extends FamilyEventItem {
  date: string
  daysUntil: number
  dDayLabel: string
}

export interface FamilyEventInput {
  kind?: FamilyEventKind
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

export async function listFamilyEvents(
  familyId: string,
  from: string,
  to: string,
): Promise<FamilyEventOccurrenceItem[]> {
  // The range GET has no query validator, so build the query string directly.
  const query = new URLSearchParams({ from, to }).toString()
  const res = await apiFetch(`/api/v1/families/${encodeURIComponent(familyId)}/events?${query}`)
  const data = await parseApiResponse<{ items: FamilyEventOccurrenceItem[] }>(res)
  return data.items
}

export async function getFamilyEvent(familyId: string, eventId: string): Promise<FamilyEventItem> {
  const res = await rpc.api.v1.families[':familyId'].events[':eventId'].$get({ param: { familyId, eventId } })
  const data = await parseApiResponse<{ event: FamilyEventItem }>(res)
  return data.event
}

export async function createFamilyEvent(familyId: string, input: FamilyEventInput): Promise<FamilyEventItem> {
  const res = await rpc.api.v1.families[':familyId'].events.$post({ param: { familyId }, json: input })
  const data = await parseApiResponse<{ event: FamilyEventItem }>(res)
  return data.event
}

export async function updateFamilyEvent(
  familyId: string,
  eventId: string,
  input: FamilyEventInput & { version: number },
): Promise<FamilyEventItem> {
  const res = await rpc.api.v1.families[':familyId'].events[':eventId'].$patch({ param: { familyId, eventId }, json: input })
  const data = await parseApiResponse<{ event: FamilyEventItem }>(res)
  return data.event
}

export async function deleteFamilyEvent(familyId: string, eventId: string, version: number): Promise<void> {
  const res = await apiFetch(
    `/api/v1/families/${encodeURIComponent(familyId)}/events/${encodeURIComponent(eventId)}?version=${encodeURIComponent(String(version))}`,
    { method: 'DELETE' },
  )
  await parseApiResponse<{ ok: boolean }>(res)
}

export async function listUpcomingFamilyEvents(familyId: string, limit = 5): Promise<UpcomingFamilyEventItem[]> {
  const res = await apiFetch(
    `/api/v1/families/${encodeURIComponent(familyId)}/events/upcoming?limit=${encodeURIComponent(String(limit))}`,
  )
  const data = await parseApiResponse<{ items: UpcomingFamilyEventItem[] }>(res)
  return data.items
}

// ---------------------------------------------------------------------------
// Calendar feed (Google Calendar subscription URL)
// ---------------------------------------------------------------------------

export interface CalendarFeedStatus {
  active: boolean
  createdAt: string | null
  lastFetchedAt: string | null
}

export interface IssueCalendarFeedResponse {
  url: string
  createdAt: string
}

export async function getCalendarFeedStatus(): Promise<CalendarFeedStatus> {
  const res = await rpc.api.v1.me['calendar-feed'].$get()
  return parseApiResponse<CalendarFeedStatus>(res)
}

export async function issueCalendarFeed(): Promise<IssueCalendarFeedResponse> {
  const res = await rpc.api.v1.me['calendar-feed'].$post()
  return parseApiResponse<IssueCalendarFeedResponse>(res)
}

export async function revokeCalendarFeed(): Promise<void> {
  const res = await rpc.api.v1.me['calendar-feed'].$delete()
  await parseApiResponse<null>(res)
}

// ---------------------------------------------------------------------------
// Widget tokens (Android home-screen widget READ / VM reporter PUSH)
// ---------------------------------------------------------------------------

export type WidgetTokenScope = 'READ' | 'PUSH'

export interface WidgetTokenStatus {
  active: boolean
  createdAt: string | null
  lastUsedAt: string | null
}

export type WidgetTokenStatuses = Record<WidgetTokenScope, WidgetTokenStatus>

export interface IssueWidgetTokenResponse {
  token: string
  createdAt: string
}

export async function getWidgetTokenStatuses(): Promise<WidgetTokenStatuses> {
  const res = await rpc.api.v1.me['widget-tokens'].$get()
  return parseApiResponse<WidgetTokenStatuses>(res)
}

export async function issueWidgetToken(scope: WidgetTokenScope): Promise<IssueWidgetTokenResponse> {
  const res = await apiFetch(`/api/v1/me/widget-tokens/${encodeURIComponent(scope)}`, { method: 'POST' })
  return parseApiResponse<IssueWidgetTokenResponse>(res)
}

export async function revokeWidgetToken(scope: WidgetTokenScope): Promise<void> {
  const res = await apiFetch(`/api/v1/me/widget-tokens/${encodeURIComponent(scope)}`, { method: 'DELETE' })
  await parseApiResponse<null>(res)
}

export async function deleteSavedPlace(placeId: string, version: number): Promise<void> {
  // The DELETE route has no typed validator for the version, so the RPC
  // client cannot pass it; the route accepts ?version= (see parseDeleteVersion).
  const res = await apiFetch(
    `/api/v1/saved-places/${encodeURIComponent(placeId)}?version=${encodeURIComponent(String(version))}`,
    { method: 'DELETE' },
  )
  await parseApiResponse<{ ok: boolean }>(res)
}
