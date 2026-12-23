import { describe, expect, it } from 'vitest'
import type { SavedPlaceItem } from './api-client'
import {
  buildCreateSavedPlacePayload,
  buildUpdateSavedPlacePayload,
  getSavedPlaceErrorKind,
  getSavedPlaceOwnerLabel,
  getSavedPlaceShareAction,
  getSavedPlaceShareStatusLabel,
  partitionSavedPlaces,
  savedPlaceToFormDraft,
  savedPlaceToItineraryDraft,
  savedPlaceToPlaceFormDraft,
  selectableSavedPlacesForTrip,
  validateSavedPlaceForm,
  type SavedPlaceFormDraft,
} from './saved-places-helpers'

function place(overrides: Partial<SavedPlaceItem> = {}): SavedPlaceItem {
  return {
    id: 'p1',
    ownerUserId: 'u-me',
    familyId: null,
    alias: '아버님댁',
    name: '아버님댁',
    address: '서울시 마포구 1',
    lat: 37.5,
    lng: 126.9,
    googleMapUrl: 'https://www.google.com/maps/example',
    naverMapUrl: null,
    icon: 'parents',
    note: '메모',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    ownerIsMe: true,
    ...overrides,
  }
}

const draft: SavedPlaceFormDraft = {
  alias: '  아버님댁 ',
  name: ' 아버님댁 ',
  address: '  ',
  icon: 'parents',
  googleMapUrl: '',
  naverMapUrl: ' https://map.naver.com/example ',
  note: ' 현관 비밀번호는 관리자에게 확인 ',
}

describe('partitionSavedPlaces', () => {
  const minePrivate = place({ id: 'mine-private' })
  const mineShared = place({ id: 'mine-shared', familyId: 'f1' })
  const mineOther = place({ id: 'mine-other', familyId: 'f2' })
  const theirsShared = place({ id: 'theirs', familyId: 'f1', ownerUserId: 'u2', ownerIsMe: false })
  const theirsOther = place({ id: 'theirs-other', familyId: 'f2', ownerUserId: 'u2', ownerIsMe: false })
  const all = [minePrivate, mineShared, mineOther, theirsShared, theirsOther]

  it('splits shared-to-family (incl. others) from my places', () => {
    const res = partitionSavedPlaces(all, 'f1')
    expect(res.sharedToFamily.map((p) => p.id)).toEqual(['mine-shared', 'theirs'])
    expect(res.myPlaces.map((p) => p.id)).toEqual(['mine-private', 'mine-shared', 'mine-other'])
  })

  it('handles an empty list', () => {
    expect(partitionSavedPlaces([], 'f1')).toEqual({ sharedToFamily: [], myPlaces: [] })
  })
})

describe('owner label and share toggle', () => {
  it('labels my places as 나 and resolves other owners by member name', () => {
    expect(getSavedPlaceOwnerLabel(place(), {})).toBe('나')
    expect(
      getSavedPlaceOwnerLabel(place({ ownerIsMe: false, ownerUserId: 'u2' }), { u2: '동생' }),
    ).toBe('동생')
    expect(
      getSavedPlaceOwnerLabel(place({ ownerIsMe: false, ownerUserId: 'u9' }), {}),
    ).toBe('가족 구성원')
  })

  it('computes share / unshare targets', () => {
    expect(getSavedPlaceShareAction(place({ familyId: null }), 'f1')).toEqual({
      nextFamilyId: 'f1',
      label: '이 가족에 공유',
      isSharedWithFamily: false,
      isSharedWithOtherFamily: false,
    })
    expect(getSavedPlaceShareAction(place({ familyId: 'f1' }), 'f1')).toEqual({
      nextFamilyId: null,
      label: '공유 해제',
      isSharedWithFamily: true,
      isSharedWithOtherFamily: false,
    })
    expect(getSavedPlaceShareAction(place({ familyId: 'f2' }), 'f1').isSharedWithOtherFamily).toBe(true)
    expect(getSavedPlaceShareStatusLabel(place({ familyId: 'f2' }), 'f1')).toBe('다른 가족 공유 중')
    expect(getSavedPlaceShareStatusLabel(place({ familyId: null }), 'f1')).toBe('개인 장소')
  })
})

describe('form validation and payloads', () => {
  it('requires alias and name', () => {
    const res = validateSavedPlaceForm({ ...draft, alias: ' ', name: '' })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.errors.alias).toBeDefined()
      expect(res.errors.name).toBeDefined()
    }
    expect(validateSavedPlaceForm(draft)).toEqual({ ok: true })
  })

  it('rejects non-http map urls', () => {
    const res = validateSavedPlaceForm({ ...draft, googleMapUrl: 'javascript:alert(1)' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.errors.googleMapUrl).toBeDefined()
  })

  it('trims fields and nulls empty optionals on create (personal by default)', () => {
    expect(buildCreateSavedPlacePayload(draft)).toEqual({
      familyId: null,
      alias: '아버님댁',
      name: '아버님댁',
      address: null,
      googleMapUrl: null,
      naverMapUrl: 'https://map.naver.com/example',
      icon: 'parents',
      note: '현관 비밀번호는 관리자에게 확인',
    })
  })

  it('includes version and omits coordinates/sharing on update', () => {
    const payload = buildUpdateSavedPlacePayload(place({ version: 3 }), draft)
    expect(payload.version).toBe(3)
    expect(payload).not.toHaveProperty('familyId')
    expect(payload).not.toHaveProperty('lat')
    expect(payload).not.toHaveProperty('lng')
  })

  it('prefills the edit draft from a place', () => {
    expect(savedPlaceToFormDraft(place({ address: null, googleMapUrl: null, note: null }))).toEqual({
      alias: '아버님댁',
      name: '아버님댁',
      address: '',
      icon: 'parents',
      googleMapUrl: '',
      naverMapUrl: '',
      note: '',
    })
  })
})

describe('trip form mapping', () => {
  it('prefers the google url and copies name/address/coordinates', () => {
    expect(savedPlaceToPlaceFormDraft(place())).toEqual({
      name: '아버님댁',
      address: '서울시 마포구 1',
      linkUrl: 'https://www.google.com/maps/example',
      mapProvider: 'GOOGLE',
      lat: 37.5,
      lng: 126.9,
    })
    expect(savedPlaceToItineraryDraft(place())).toEqual({
      title: '아버님댁',
      placeName: '아버님댁',
      address: '서울시 마포구 1',
      lat: 37.5,
      lng: 126.9,
      mapUrl: 'https://www.google.com/maps/example',
      mapProvider: 'GOOGLE',
    })
  })

  it('falls back to the naver url, then to manual with an empty link', () => {
    const naverOnly = place({ googleMapUrl: null, naverMapUrl: 'https://naver.me/x' })
    expect(savedPlaceToPlaceFormDraft(naverOnly)).toMatchObject({
      linkUrl: 'https://naver.me/x',
      mapProvider: 'NAVER',
    })
    const bare = place({ googleMapUrl: null, naverMapUrl: null, address: null, lat: null, lng: null })
    expect(savedPlaceToPlaceFormDraft(bare)).toEqual({
      name: '아버님댁',
      address: '',
      linkUrl: '',
      mapProvider: 'MANUAL',
      lat: null,
      lng: null,
    })
    expect(savedPlaceToItineraryDraft(bare).mapUrl).toBeNull()
  })

  it('selects my places plus others shared to the trip host family', () => {
    const all = [
      place({ id: 'mine-private' }),
      place({ id: 'mine-other', familyId: 'f2' }),
      place({ id: 'theirs-host', familyId: 'f1', ownerUserId: 'u2', ownerIsMe: false }),
      place({ id: 'theirs-other', familyId: 'f2', ownerUserId: 'u2', ownerIsMe: false }),
    ]
    expect(selectableSavedPlacesForTrip(all, 'f1').map((p) => p.id)).toEqual([
      'mine-private',
      'mine-other',
      'theirs-host',
    ])
    expect(selectableSavedPlacesForTrip(all, null).map((p) => p.id)).toEqual([
      'mine-private',
      'mine-other',
    ])
  })
})

describe('getSavedPlaceErrorKind', () => {
  it('distinguishes alias and version 409 conflicts by server code', () => {
    expect(getSavedPlaceErrorKind({ code: 'ALIAS_CONFLICT', status: 409 })).toBe('alias-conflict')
    expect(getSavedPlaceErrorKind({ code: 'VERSION_CONFLICT', status: 409 })).toBe('version-conflict')
    expect(getSavedPlaceErrorKind({ code: 'HTTP_409', status: 409 })).toBe('other')
    expect(getSavedPlaceErrorKind(new Error('boom'))).toBe('other')
    expect(getSavedPlaceErrorKind(null)).toBe('other')
  })
})
