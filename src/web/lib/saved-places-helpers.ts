import type { CreateSavedPlaceInput, SavedPlaceIcon, SavedPlaceItem, UpdateSavedPlaceInput } from './api-client'

export const SAVED_PLACE_ICON_LABELS: Record<SavedPlaceIcon, string> = {
  home: '집',
  parents: '부모님댁',
  pin: '핀',
  star: '즐겨찾기',
}

export const SAVED_PLACE_ICON_OPTIONS: SavedPlaceIcon[] = ['home', 'parents', 'pin', 'star']

export const SAVED_PLACE_VERSION_CONFLICT_MESSAGE =
  '다른 곳에서 먼저 변경된 장소예요. 목록을 새로고침했으니 확인 후 다시 시도해 주세요.'

export const SAVED_PLACE_ALIAS_CONFLICT_MESSAGE =
  '이미 사용 중인 별칭이에요. 다른 별칭을 입력해 주세요.'

export interface SavedPlacePartition {
  /** Places (mine or others') shared to this family. */
  sharedToFamily: SavedPlaceItem[]
  /** All of my places, private or shared to any family. */
  myPlaces: SavedPlaceItem[]
}

export function partitionSavedPlaces(
  places: SavedPlaceItem[],
  familyId: string,
): SavedPlacePartition {
  return {
    sharedToFamily: places.filter((p) => p.familyId === familyId),
    myPlaces: places.filter((p) => p.ownerIsMe),
  }
}

export function getSavedPlaceOwnerLabel(
  place: Pick<SavedPlaceItem, 'ownerIsMe' | 'ownerUserId'>,
  namesById: Readonly<Record<string, string>>,
): string {
  if (place.ownerIsMe) return '나'
  return namesById[place.ownerUserId] ?? '가족 구성원'
}

export interface SavedPlaceShareAction {
  /** familyId to PATCH to: this family to share, null to unshare. */
  nextFamilyId: string | null
  label: string
  isSharedWithFamily: boolean
  isSharedWithOtherFamily: boolean
}

export function getSavedPlaceShareAction(
  place: Pick<SavedPlaceItem, 'familyId'>,
  familyId: string,
): SavedPlaceShareAction {
  if (place.familyId === familyId) {
    return {
      nextFamilyId: null,
      label: '공유 해제',
      isSharedWithFamily: true,
      isSharedWithOtherFamily: false,
    }
  }
  return {
    nextFamilyId: familyId,
    // A place can be shared to only one family, so sharing from another
    // family moves the share rather than adding a second one.
    label: place.familyId !== null ? '이 가족으로 공유 이동' : '이 가족에 공유',
    isSharedWithFamily: false,
    isSharedWithOtherFamily: place.familyId !== null,
  }
}

export function getSavedPlaceShareStatusLabel(
  place: Pick<SavedPlaceItem, 'familyId'>,
  familyId: string,
): string {
  if (place.familyId === familyId) return '이 가족 공유 중'
  if (place.familyId !== null) return '다른 가족 공유 중'
  return '개인 장소'
}

export interface SavedPlaceFormDraft {
  alias: string
  name: string
  address: string
  icon: SavedPlaceIcon
  googleMapUrl: string
  naverMapUrl: string
  note: string
}

export type SavedPlaceValidationResult =
  | { ok: true }
  | { ok: false; errors: Record<string, string> }

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function validateSavedPlaceForm(draft: SavedPlaceFormDraft): SavedPlaceValidationResult {
  const errors: Record<string, string> = {}
  const alias = draft.alias.trim()
  if (!alias) errors.alias = '별칭을 입력해 주세요.'
  else if (alias.length > 30) errors.alias = '별칭은 30자 이내로 입력해 주세요.'

  const name = draft.name.trim()
  if (!name) errors.name = '장소명을 입력해 주세요.'
  else if (name.length > 100) errors.name = '장소명은 100자 이내로 입력해 주세요.'

  if (draft.address.trim().length > 500) errors.address = '주소는 500자 이내로 입력해 주세요.'
  if (draft.note.trim().length > 1000) errors.note = '메모는 1000자 이내로 입력해 주세요.'

  const googleMapUrl = draft.googleMapUrl.trim()
  if (googleMapUrl && !isHttpUrl(googleMapUrl)) {
    errors.googleMapUrl = '올바른 http/https URL을 입력해 주세요.'
  }
  const naverMapUrl = draft.naverMapUrl.trim()
  if (naverMapUrl && !isHttpUrl(naverMapUrl)) {
    errors.naverMapUrl = '올바른 http/https URL을 입력해 주세요.'
  }

  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors }
}

function optionalText(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export function buildCreateSavedPlacePayload(draft: SavedPlaceFormDraft): CreateSavedPlaceInput {
  return {
    familyId: null,
    alias: draft.alias.trim(),
    name: draft.name.trim(),
    address: optionalText(draft.address),
    googleMapUrl: optionalText(draft.googleMapUrl),
    naverMapUrl: optionalText(draft.naverMapUrl),
    icon: draft.icon,
    note: optionalText(draft.note),
  }
}

export function buildUpdateSavedPlacePayload(
  place: Pick<SavedPlaceItem, 'version'>,
  draft: SavedPlaceFormDraft,
): UpdateSavedPlaceInput {
  // Coordinates and sharing are left out of edits: PATCH keeps them unchanged.
  return {
    version: place.version,
    alias: draft.alias.trim(),
    name: draft.name.trim(),
    address: optionalText(draft.address),
    googleMapUrl: optionalText(draft.googleMapUrl),
    naverMapUrl: optionalText(draft.naverMapUrl),
    icon: draft.icon,
    note: optionalText(draft.note),
  }
}

export function savedPlaceToFormDraft(place: SavedPlaceItem): SavedPlaceFormDraft {
  return {
    alias: place.alias,
    name: place.name,
    address: place.address ?? '',
    icon: place.icon,
    googleMapUrl: place.googleMapUrl ?? '',
    naverMapUrl: place.naverMapUrl ?? '',
    note: place.note ?? '',
  }
}

export type SavedPlaceMapProvider = 'GOOGLE' | 'NAVER' | 'MANUAL'

function preferredMapUrl(place: SavedPlaceItem): { url: string | null; provider: SavedPlaceMapProvider } {
  if (place.googleMapUrl) return { url: place.googleMapUrl, provider: 'GOOGLE' }
  if (place.naverMapUrl) return { url: place.naverMapUrl, provider: 'NAVER' }
  return { url: null, provider: 'MANUAL' }
}

export interface SavedPlaceToPlaceFormDraft {
  name: string
  address: string
  linkUrl: string
  mapProvider: SavedPlaceMapProvider
  lat: number | null
  lng: number | null
}

/** Copies a saved place into the trip candidate-place form state. */
export function savedPlaceToPlaceFormDraft(place: SavedPlaceItem): SavedPlaceToPlaceFormDraft {
  const { url, provider } = preferredMapUrl(place)
  return {
    name: place.name,
    address: place.address ?? '',
    linkUrl: url ?? '',
    mapProvider: provider,
    lat: place.lat,
    lng: place.lng,
  }
}

export interface SavedPlaceToItineraryDraft {
  title: string
  placeName: string
  address: string
  lat: number | null
  lng: number | null
  mapUrl: string | null
  mapProvider: SavedPlaceMapProvider
}

/** Copies a saved place into the itinerary-item form state. */
export function savedPlaceToItineraryDraft(place: SavedPlaceItem): SavedPlaceToItineraryDraft {
  const { url, provider } = preferredMapUrl(place)
  return {
    title: place.name,
    placeName: place.name,
    address: place.address ?? '',
    lat: place.lat,
    lng: place.lng,
    mapUrl: url,
    mapProvider: provider,
  }
}

/**
 * Places selectable while planning a trip: all of mine (private or shared
 * anywhere) plus other members' places shared to the trip's host family.
 */
export function selectableSavedPlacesForTrip(
  places: SavedPlaceItem[],
  hostFamilyId?: string | null,
): SavedPlaceItem[] {
  const host = hostFamilyId?.trim() ? hostFamilyId.trim() : null
  return places.filter((p) => p.ownerIsMe || (host !== null && p.familyId === host))
}

export type SavedPlaceErrorKind = 'alias-conflict' | 'version-conflict' | 'other'

function getErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined
}

/**
 * Distinguishes the two 409s by the server error code: ALIAS_CONFLICT is a
 * field error on the alias, VERSION_CONFLICT means someone changed the place.
 */
export function getSavedPlaceErrorKind(err: unknown): SavedPlaceErrorKind {
  const code = getErrorCode(err)
  if (code === 'ALIAS_CONFLICT') return 'alias-conflict'
  if (code === 'VERSION_CONFLICT') return 'version-conflict'
  return 'other'
}
