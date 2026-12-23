import { describe, expect, it } from 'vitest'
import {
  buildItineraryEditPayload,
  buildItineraryStartTimePayload,
  buildItineraryPlaceReplacePayload,
  canDeleteTrip,
  canEditTripContent,
  computeDDayLabel,
  computeReorderTarget,
  computeTripDays,
  formatCurrency,
  getAdjacentItineraryDay,
  getDayItineraryItems,
  getItineraryQuickMoveTarget,
  getUnassignedItineraryItems,
  isUnassignedItineraryItem,
  resolveActiveItineraryDay,
  resolveItinerarySwipeDirection,
  resolveUnassignedSectionMode,
  formatSettlementSummary,
  getDeleteTripErrorMessage,
  getItineraryUpdateErrorMessage,
  buildTripSaveNotice,
  getTripUpdateErrorMessage,
  getVersionedUpdateErrorMessage,
  isItineraryChangedError,
  tripEditDatesChanged,
  toDateTimeLocalInput,
  validateBookingForm,
  validateExpenseForm,
  validatePlaceForm,
  validateTripEditForm,
  validateTripForm,
  enabledToolsForKind,
  formatVisibleFeatureList,
  getMultiDayError,
  addDaysToDateString,
  isTripToolVisible,
  isViewOnlyFamilyRole,
  normalizeEnabledTools,
  pickFreshTrip,
  refreshTripContext,
  resolveCreateTripKind,
  resolveTripDisplayInfo,
  resolveVisibleTripTabKeys,
  shouldShowTripTabBar,
  TRIP_TOOL_LABELS,
} from './trip-helpers'

describe('computeReorderTarget', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

  it('computes beforeId when moving an item to the first position', () => {
    const res = computeReorderTarget(items, 2, 0)
    expect(res).not.toBeNull()
    expect(res!.reordered.map((x) => x.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(res!.beforeId).toBe('a')
    expect(res!.afterId).toBeUndefined()
  })

  it('computes afterId and beforeId when moving an item down', () => {
    const res = computeReorderTarget(items, 0, 2)
    expect(res).not.toBeNull()
    expect(res!.reordered.map((x) => x.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(res!.afterId).toBe('c')
    expect(res!.beforeId).toBe('d')
  })

  it('computes afterId without beforeId when moving an item to the end', () => {
    const res = computeReorderTarget(items, 1, 3)
    expect(res).not.toBeNull()
    expect(res!.reordered.map((x) => x.id)).toEqual(['a', 'c', 'd', 'b'])
    expect(res!.afterId).toBe('d')
    expect(res!.beforeId).toBeUndefined()
  })

  it('returns null for no-op or out-of-range indices', () => {
    expect(computeReorderTarget(items, 1, 1)).toBeNull()
    expect(computeReorderTarget(items, -1, 2)).toBeNull()
    expect(computeReorderTarget(items, 0, 4)).toBeNull()
  })
})

describe('trip date & D-day helpers', () => {
  it('computes inclusive trip days', () => {
    const days = computeTripDays('2026-05-01', '2026-05-03')
    expect(days).toHaveLength(3)
    expect(days[0]).toEqual({ dayNumber: 1, dateStr: '2026-05-01', label: 'Day 1 (5/1)' })
    expect(days[2]).toEqual({ dayNumber: 3, dateStr: '2026-05-03', label: 'Day 3 (5/3)' })
  })

  it('computes D-day labels accurately', () => {
    expect(computeDDayLabel('2026-05-10', '2026-05-12', '2026-05-07')).toBe('D-3')
    expect(computeDDayLabel('2026-05-10', '2026-05-12', '2026-05-10')).toBe('D-DAY')
    expect(computeDDayLabel('2026-05-10', '2026-05-12', '2026-05-11')).toBe('2일차')
    expect(computeDDayLabel('2026-05-10', '2026-05-12', '2026-05-15')).toBe('완료')
  })
})

describe('settlement formatting', () => {
  it('formats KRW and foreign currencies', () => {
    expect(formatCurrency(12500, 'KRW')).toBe('12,500원')
    expect(formatCurrency(3400, 'JPY')).toBe('3,400 JPY')
  })

  it('formats full settlement summary with user and family names', () => {
    const text = formatSettlementSummary({
      tripTitle: '제주 가족 여행',
      baseCurrency: 'KRW',
      net: { u1: 30000, u2: -30000 },
      householdNet: { f1: 30000, none: -30000 },
      transfers: [{ from: 'u2', to: 'u1', amount: 30000 }],
      poolBalance: 50000,
      userNames: { u1: '아버지', u2: '동생' },
      familyNames: { f1: '본가' },
    })
    expect(text).toContain('[제주 가족 여행] 정산 요약')
    expect(text).toContain('공금 잔액: 50,000원')
    expect(text).toContain('아버지: +30,000원')
    expect(text).toContain('동생: -30,000원')
    expect(text).toContain('본가: +30,000원')
    expect(text).toContain('개별 참가자: -30,000원')
    expect(text).toContain('동생 → 아버지: 30,000원')
  })
})

describe('form validations', () => {
  it('validates trip form dates and budget', () => {
    expect(
      validateTripForm({
        hostFamilyId: 'fam-1',
        title: '부산 여행',
        startDate: '2026-06-01',
        endDate: '2026-06-03',
        budgetAmount: 500000,
      }),
    ).toEqual({ ok: true })

    const invalid = validateTripForm({
      hostFamilyId: '',
      title: '   ',
      startDate: '2026-06-05',
      endDate: '2026-06-01',
      budgetAmount: -100,
    })
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) {
      expect(invalid.errors.hostFamilyId).toBeDefined()
      expect(invalid.errors.title).toBeDefined()
      expect(invalid.errors.endDate).toBeDefined()
      expect(invalid.errors.budgetAmount).toBeDefined()
    }
  })

  it('validates place and booking forms', () => {
    expect(
      validatePlaceForm({ category: 'FOOD', name: '맛집', linkUrl: 'https://maps.google.com/?q=1,2' }),
    ).toEqual({ ok: true })
    expect(validatePlaceForm({ category: 'FOOD', name: '맛집', linkUrl: 'not-a-url' }).ok).toBe(false)

    expect(
      validateBookingForm({
        category: 'STAY',
        title: '호텔',
        startAt: '2026-06-01T15:00',
        endAt: '2026-06-02T11:00',
      }),
    ).toEqual({ ok: true })
    expect(
      validateBookingForm({
        category: 'STAY',
        title: '호텔',
        startAt: '2026-06-03T15:00',
        endAt: '2026-06-02T11:00',
      }).ok,
    ).toBe(false)
  })

  it('validates expense form pool_covered and split totals', () => {
    expect(
      validateExpenseForm({
        title: '저녁 식사',
        paidByUserId: 'u1',
        baseAmount: 60000,
        poolCoveredAmount: 20000,
        splits: [
          { userId: 'u1', shareAmount: 20000 },
          { userId: 'u2', shareAmount: 20000 },
        ],
      }),
    ).toEqual({ ok: true })

    const mismatch = validateExpenseForm({
      title: '저녁 식사',
      paidByUserId: 'u1',
      baseAmount: 60000,
      poolCoveredAmount: 20000,
      splits: [
        { userId: 'u1', shareAmount: 10000 },
        { userId: 'u2', shareAmount: 10000 },
      ],
    })
    expect(mismatch.ok).toBe(false)
    if (!mismatch.ok) {
      expect(mismatch.errors.splits).toBeDefined()
    }

    const overPool = validateExpenseForm({
      title: '저녁 식사',
      paidByUserId: 'u1',
      baseAmount: 30000,
      poolCoveredAmount: 50000,
      splits: [{ userId: 'u1', shareAmount: 0 }],
    })
    expect(overPool.ok).toBe(false)
    if (!overPool.ok) {
      expect(overPool.errors.poolCoveredAmount).toBeDefined()
    }
  })
})

describe('trip delete & itinerary edit helpers', () => {
  it('matches server permission checks for delete and itinerary edit', () => {
    expect(canDeleteTrip('ORGANIZER')).toBe(true)
    expect(canDeleteTrip('MEMBER')).toBe(false)
    expect(canDeleteTrip('GUEST')).toBe(false)
    expect(canDeleteTrip(null)).toBe(false)

    expect(canEditTripContent('ORGANIZER')).toBe(true)
    expect(canEditTripContent('MEMBER')).toBe(true)
    expect(canEditTripContent('GUEST')).toBe(false)
    expect(canEditTripContent(null)).toBe(false)
  })

  it('builds itinerary PATCH payload with version and nullified empty optional fields', () => {
    expect(
      buildItineraryEditPayload(3, {
        title: '  중앙시장 점심  ',
        startTime: ' 12:30 ',
        placeName: '   ',
        memo: '',
      }),
    ).toEqual({
      version: 3,
      title: '중앙시장 점심',
      startTime: '12:30',
      placeName: null,
      memo: null,
    })
  })

  it('maps every candidate place field onto the itinerary replace payload', () => {
    expect(
      buildItineraryPlaceReplacePayload(3, {
        id: 'place-1',
        name: '새 후보지',
        address: '서울시 마포구 12',
        lat: 37.55,
        lng: 126.92,
        mapProvider: 'GOOGLE',
        linkUrl: 'https://maps.example/place-1',
      }),
    ).toEqual({
      version: 3,
      placeName: '새 후보지',
      address: '서울시 마포구 12',
      lat: 37.55,
      lng: 126.92,
      mapProvider: 'GOOGLE',
      mapUrl: 'https://maps.example/place-1',
      placeId: 'place-1',
    })
  })

  it('overwrites with nulls when the candidate has no address, coordinates or link', () => {
    const payload = buildItineraryPlaceReplacePayload(2, {
      id: 'place-2',
      name: '주소 없는 후보지',
      address: null,
      lat: null,
      lng: null,
      mapProvider: null,
      linkUrl: null,
    })
    expect(payload).toEqual({
      version: 2,
      placeName: '주소 없는 후보지',
      address: null,
      lat: null,
      lng: null,
      mapProvider: null,
      mapUrl: null,
      placeId: 'place-2',
    })
    // Title/time/memo are never part of a replace so they stay untouched.
    expect(payload).not.toHaveProperty('title')
    expect(payload).not.toHaveProperty('startTime')
    expect(payload).not.toHaveProperty('memo')
  })

  it('returns Korean error messages for delete failures', () => {
    expect(getDeleteTripErrorMessage({ status: 403 })).toContain('ORGANIZER')
    expect(getDeleteTripErrorMessage({ status: 404 })).toContain('찾을 수 없는')
    expect(getDeleteTripErrorMessage(new TypeError('Failed to fetch'))).toContain('네트워크')
    expect(getDeleteTripErrorMessage(new Error('boom'))).toContain('삭제하지 못했습니다')
  })

  it('detects 409 conflicts and returns Korean messages for itinerary updates', () => {
    expect(getItineraryUpdateErrorMessage({ status: 409 })).toEqual({
      message: '다른 곳에서 일정이 먼저 수정되어 최신 내용을 불러왔습니다. 확인 후 다시 저장해 주세요.',
      isConflict: true,
    })
    expect(getItineraryUpdateErrorMessage({ status: 403 }).isConflict).toBe(false)
    expect(getItineraryUpdateErrorMessage(new TypeError('Failed to fetch')).message).toContain('네트워크')
  })

  it('validates trip edit form including endDate < startDate and budget', () => {
    expect(
      validateTripEditForm({
        title: '제주 여행',
        startDate: '2026-05-01',
        endDate: '2026-05-03',
        budgetAmount: '1000000',
      }),
    ).toEqual({ ok: true })

    expect(
      validateTripEditForm({
        title: '제주 여행',
        startDate: '2026-05-01',
        endDate: '2026-05-01',
        budgetAmount: '',
      }),
    ).toEqual({ ok: true })

    const invalid = validateTripEditForm({
      title: '   ',
      startDate: '2026-05-05',
      endDate: '2026-05-03',
      budgetAmount: '-5',
    })
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) {
      expect(invalid.errors.title).toBeDefined()
      expect(invalid.errors.endDate).toBe('종료일은 시작일과 같거나 이후여야 합니다.')
      expect(invalid.errors.budgetAmount).toBeDefined()
    }
  })

  it('formats trip and versioned entity update error messages', () => {
    expect(getTripUpdateErrorMessage({ code: 'INVALID_DATES', status: 400 })).toEqual({
      message: '종료일은 시작일과 같거나 이후여야 합니다.',
      isConflict: false,
    })
    expect(getTripUpdateErrorMessage({ status: 409 }).isConflict).toBe(true)
    expect(getVersionedUpdateErrorMessage({ code: 'POOL_OVERSPENT', status: 400 }, '지출').message).toContain('공금 잔액')
    expect(getVersionedUpdateErrorMessage({ status: 409 }, '예약').isConflict).toBe(true)
  })

  it('normalizes booking datetime values for datetime-local inputs', () => {
    expect(toDateTimeLocalInput(null)).toBe('')
    expect(toDateTimeLocalInput('2026-05-01')).toBe('2026-05-01T00:00')
    expect(toDateTimeLocalInput('2026-05-01T15:30')).toBe('2026-05-01T15:30')
    expect(toDateTimeLocalInput('2026-05-01T15:30:00')).toBe('2026-05-01T15:30')
    expect(toDateTimeLocalInput('invalid')).toBe('')
  })
})

describe('resolveItinerarySwipeDirection', () => {
  it('maps a leftward swipe to the next day and a rightward swipe to the previous day', () => {
    expect(resolveItinerarySwipeDirection(-60, 4)).toBe('next')
    expect(resolveItinerarySwipeDirection(60, -4)).toBe('prev')
  })

  it('requires the default threshold travel, counting travel equal to it', () => {
    expect(resolveItinerarySwipeDirection(-47, 0)).toBeNull()
    expect(resolveItinerarySwipeDirection(-48, 0)).toBe('next')
    expect(resolveItinerarySwipeDirection(48, 0)).toBe('prev')
  })

  it('requires horizontal travel to strictly dominate vertical travel', () => {
    expect(resolveItinerarySwipeDirection(-60, 60)).toBeNull()
    expect(resolveItinerarySwipeDirection(-60, -80)).toBeNull()
    expect(resolveItinerarySwipeDirection(80, 79)).toBe('prev')
    // A mostly vertical list scroll never changes the day.
    expect(resolveItinerarySwipeDirection(-12, -240)).toBeNull()
  })

  it('honours a custom threshold and ignores non-finite travel', () => {
    expect(resolveItinerarySwipeDirection(-30, 0, 24)).toBe('next')
    expect(resolveItinerarySwipeDirection(-30, 0, 31)).toBeNull()
    expect(resolveItinerarySwipeDirection(Number.NaN, 0)).toBeNull()
    expect(resolveItinerarySwipeDirection(-60, Number.POSITIVE_INFINITY)).toBeNull()
  })
})

describe('getAdjacentItineraryDay', () => {
  const days = [1, 2, 3]

  it('steps between consecutive trip days', () => {
    expect(getAdjacentItineraryDay(1, days, 'next')).toBe(2)
    expect(getAdjacentItineraryDay(2, days, 'next')).toBe(3)
    expect(getAdjacentItineraryDay(2, days, 'prev')).toBe(1)
    expect(getAdjacentItineraryDay(3, days, 'prev')).toBe(2)
  })

  it('clamps at Day 1 instead of wrapping to the end', () => {
    expect(getAdjacentItineraryDay(1, days, 'prev')).toBeNull()
  })

  it('stops at the last day instead of stepping into the unassigned archive', () => {
    expect(getAdjacentItineraryDay(3, days, 'next')).toBeNull()
  })

  it('treats a legacy unassigned current as sitting past the last day', () => {
    expect(getAdjacentItineraryDay('unassigned', days, 'prev')).toBe(3)
    expect(getAdjacentItineraryDay('unassigned', days, 'next')).toBeNull()
  })

  it('has nowhere to step when there are no trip days', () => {
    expect(getAdjacentItineraryDay('unassigned', [], 'next')).toBeNull()
    expect(getAdjacentItineraryDay('unassigned', [], 'prev')).toBeNull()
  })

  it('steps around a stale day selection that is not in the trip', () => {
    expect(getAdjacentItineraryDay(999, days, 'next')).toBeNull()
    expect(getAdjacentItineraryDay(999, days, 'prev')).toBe(3)
    expect(getAdjacentItineraryDay(0, days, 'next')).toBe(1)
    expect(getAdjacentItineraryDay(0, days, 'prev')).toBeNull()
    expect(getAdjacentItineraryDay(Number.NaN, days, 'next')).toBeNull()
  })
})

describe('resolveActiveItineraryDay', () => {
  const days = [1, 2, 3]

  it('keeps a valid numeric day parameter', () => {
    expect(resolveActiveItineraryDay('1', days)).toBe(1)
    expect(resolveActiveItineraryDay('2', days)).toBe(2)
    expect(resolveActiveItineraryDay('3', days)).toBe(3)
  })

  it('falls back to the last day for legacy ?day=unassigned links', () => {
    expect(resolveActiveItineraryDay('unassigned', days)).toBe(3)
  })

  it('falls back to Day 1 for missing or invalid parameters', () => {
    expect(resolveActiveItineraryDay(null, days)).toBe(1)
    expect(resolveActiveItineraryDay(undefined, days)).toBe(1)
    expect(resolveActiveItineraryDay('', days)).toBe(1)
    expect(resolveActiveItineraryDay('abc', days)).toBe(1)
  })

  it('falls back to Day 1 when the trip has no days', () => {
    expect(resolveActiveItineraryDay('unassigned', [])).toBe(1)
    expect(resolveActiveItineraryDay(null, [])).toBe(1)
  })
})

describe('unassigned section membership and display mode', () => {
  const items = [
    { id: 'day2-a', dayNumber: 2, isArchived: false, sortOrder: 'b' },
    { id: 'day1', dayNumber: 1, isArchived: false, sortOrder: 'a' },
    { id: 'free-1', dayNumber: null, isArchived: false, sortOrder: 'c' },
    { id: 'archived-day2', dayNumber: 2, isArchived: true, sortOrder: 'd' },
    { id: 'day2-b', dayNumber: 2, isArchived: false, sortOrder: 'e' },
    { id: 'free-0', dayNumber: null, isArchived: false, sortOrder: '0' },
  ]

  it('classifies items with no day or the archived flag as unassigned', () => {
    expect(isUnassignedItineraryItem(items[2]!)).toBe(true)
    expect(isUnassignedItineraryItem(items[3]!)).toBe(true)
    expect(isUnassignedItineraryItem(items[0]!)).toBe(false)
    expect(isUnassignedItineraryItem({ dayNumber: null, sortOrder: 'x' })).toBe(true)
  })

  it("lists only the active day's non-archived items, in sort order", () => {
    expect(getDayItineraryItems(items, 2).map((x) => x.id)).toEqual(['day2-a', 'day2-b'])
    expect(getDayItineraryItems(items, 1).map((x) => x.id)).toEqual(['day1'])
    expect(getDayItineraryItems(items, 3)).toEqual([])
  })

  it('lists unassigned items (including archived) in creation order', () => {
    expect(getUnassignedItineraryItems(items).map((x) => x.id)).toEqual([
      'free-0',
      'free-1',
      'archived-day2',
    ])
  })

  it('collapses the section at zero items and expands it above zero', () => {
    expect(resolveUnassignedSectionMode(0)).toBe('collapsed')
    expect(resolveUnassignedSectionMode(-1)).toBe('collapsed')
    expect(resolveUnassignedSectionMode(1)).toBe('expanded')
    expect(resolveUnassignedSectionMode(5)).toBe('expanded')
  })
})

describe('getItineraryQuickMoveTarget', () => {
  it('sends a day item to the unassigned section', () => {
    expect(getItineraryQuickMoveTarget({ dayNumber: 2, isArchived: false, sortOrder: 'a' }, 2)).toBeNull()
  })

  it('sends an unassigned or archived item to the day being viewed', () => {
    expect(getItineraryQuickMoveTarget({ dayNumber: null, isArchived: false, sortOrder: 'a' }, 3)).toBe(3)
    expect(getItineraryQuickMoveTarget({ dayNumber: 1, isArchived: true, sortOrder: 'a' }, 2)).toBe(2)
  })
})

describe('trip edit save helpers', () => {
  it('detects whether the edited dates differ from the current trip dates', () => {
    const current = { startDate: '2026-12-19', endDate: '2026-12-23' }
    expect(tripEditDatesChanged(current, { startDate: '2026-12-19', endDate: '2026-12-23' })).toBe(false)
    expect(tripEditDatesChanged(current, { startDate: '2026-12-18', endDate: '2026-12-23' })).toBe(true)
    expect(tripEditDatesChanged(current, { startDate: '2026-12-19', endDate: '2026-12-24' })).toBe(true)
  })

  it('builds a save notice covering unassigned, restored, and shifted items', () => {
    expect(buildTripSaveNotice({ unassignedItemIds: [], restoredItemIds: [], shiftedCount: 0 })).toBeNull()
    expect(buildTripSaveNotice({ unassignedItemIds: ['a', 'b'], restoredItemIds: [], shiftedCount: 0 })).toBe(
      '2개 일정이 미배정 보관함으로 이동했습니다.',
    )
    expect(buildTripSaveNotice({ unassignedItemIds: [], restoredItemIds: ['a'], shiftedCount: 0 })).toBe(
      '1개 일정이 원래 날짜로 복원됐습니다.',
    )
    expect(buildTripSaveNotice({ unassignedItemIds: [], restoredItemIds: [], shiftedCount: 3 })).toBe(
      '3개 일정은 날짜를 유지한 채 일차 번호가 이동했습니다.',
    )
    const combined = buildTripSaveNotice({ unassignedItemIds: ['a'], restoredItemIds: ['b'], shiftedCount: 2 })!
    expect(combined).toContain('미배정 보관함으로 이동했습니다')
    expect(combined).toContain('원래 날짜로 복원됐습니다')
    expect(combined).toContain('일차 번호가 이동했습니다')
  })

  it('maps the ITINERARY_CHANGED fingerprint mismatch to its own message', () => {
    const err = Object.assign(new Error('conflict'), { code: 'ITINERARY_CHANGED', status: 409 })
    expect(isItineraryChangedError(err)).toBe(true)
    expect(isItineraryChangedError(new Error('other'))).toBe(false)
    expect(isItineraryChangedError(null)).toBe(false)
    const mapped = getTripUpdateErrorMessage(err)
    expect(mapped.message).toContain('그 사이 일정이 변경되었어요')
    expect(mapped.isConflict).toBe(false)
  })
})

describe('gathering kind and tool visibility', () => {
  it('auto-decides the badge from the create dates: one day gathering, many days trip', () => {
    expect(resolveCreateTripKind('2026-05-10', '2026-05-10')).toBe('GATHERING')
    expect(resolveCreateTripKind('2026-05-10', '2026-05-12')).toBe('TRIP')
    expect(resolveCreateTripKind('2026-05-10', '')).toBe('GATHERING')
    expect(enabledToolsForKind('GATHERING')).toEqual([])
    expect(enabledToolsForKind('TRIP')).toEqual(['places', 'bookings', 'checklists', 'expenses'])
  })

  it('decides tabs from visibleTools and hides the tab bar for itinerary-only', () => {
    expect(
      resolveVisibleTripTabKeys({ kind: 'GATHERING', enabledTools: [], visibleTools: [] }),
    ).toEqual(['itinerary'])
    expect(
      shouldShowTripTabBar({ kind: 'GATHERING', enabledTools: [], visibleTools: [] }),
    ).toBe(false)
    expect(
      resolveVisibleTripTabKeys({ kind: 'GATHERING', enabledTools: [], visibleTools: ['expenses', 'places'] }),
    ).toEqual(['itinerary', 'places', 'expenses'])
    expect(
      shouldShowTripTabBar({ kind: 'GATHERING', enabledTools: [], visibleTools: ['expenses'] }),
    ).toBe(true)
    expect(isTripToolVisible('bookings', { enabledTools: ['bookings'] })).toBe(true)
    expect(isTripToolVisible('bookings', { enabledTools: [] })).toBe(false)
  })

  it('treats old caches without kind/visibleTools as TRIP with all tools', () => {
    expect(resolveTripDisplayInfo({})).toEqual({
      kind: 'TRIP',
      enabledTools: ['places', 'bookings', 'checklists', 'expenses'],
      visibleTools: ['places', 'bookings', 'checklists', 'expenses'],
    })
    expect(resolveTripDisplayInfo({ kind: 'GATHERING', enabledTools: ['places'] })).toEqual({
      kind: 'GATHERING',
      enabledTools: ['places'],
      visibleTools: ['places'],
    })
    expect(normalizeEnabledTools(undefined)).toEqual(['places', 'bookings', 'checklists', 'expenses'])
    expect(normalizeEnabledTools(['expenses', 'bogus', 'places', 'places'])).toEqual([
      'places',
      'expenses',
    ])
    expect(resolveTripDisplayInfo({ kind: 'bogus' }).kind).toBe('TRIP')
  })

  it('labels D-day for a one-day gathering without trip wording', () => {
    expect(computeDDayLabel('2026-05-10', '2026-05-10', '2026-05-07')).toBe('D-3')
    expect(computeDDayLabel('2026-05-10', '2026-05-10', '2026-05-10')).toBe('D-DAY')
    expect(computeDDayLabel('2026-05-10', '2026-05-10', '2026-05-11')).toBe('완료')
  })

  it('S4: multi-day end defaults to start+1 and blocks end <= start', () => {
    expect(addDaysToDateString('2026-05-10', 1)).toBe('2026-05-11')
    expect(addDaysToDateString('2026-12-31', 1)).toBe('2027-01-01')
    expect(getMultiDayError('2026-05-10', '2026-05-10', true)).toContain('늦어야')
    expect(getMultiDayError('2026-05-10', '2026-05-09', true)).toContain('늦어야')
    expect(getMultiDayError('2026-05-10', '2026-05-11', true)).toBeNull()
    expect(getMultiDayError('2026-05-10', '2026-05-10', false)).toBeNull()
  })

  it('S1/M2/M4: view-only flag, unified place-candidate label, visible feature list', () => {
    expect(isViewOnlyFamilyRole('VIEWER')).toBe(true)
    expect(isViewOnlyFamilyRole('MEMBER')).toBe(false)
    expect(TRIP_TOOL_LABELS.places).toBe('장소 후보')
    expect(formatVisibleFeatureList({ enabledTools: [], visibleTools: [] })).toBe('일정')
    expect(formatVisibleFeatureList({ enabledTools: [], visibleTools: ['expenses'] })).toBe('일정·정산')
    expect(formatVisibleFeatureList({})).toBe('일정·장소 후보·예약·준비물·정산')
  })

  it('S3: refresh reloads the trip before bumping the revision, even when reload fails', async () => {
    const order: string[] = []
    await refreshTripContext(
      async () => {
        order.push('reload')
      },
      () => order.push('bump'),
    )
    expect(order).toEqual(['reload', 'bump'])

    const failedOrder: string[] = []
    await refreshTripContext(
      async () => {
        failedOrder.push('reload')
        throw new Error('offline')
      },
      () => failedOrder.push('bump'),
    )
    expect(failedOrder).toEqual(['reload', 'bump'])
  })

  it('M6: the freshly reloaded trip wins over the pre-import snapshot', () => {
    const stale = { id: 't', visibleTools: [] as string[] }
    const fresh = { id: 't', visibleTools: ['bookings'] }
    expect(pickFreshTrip(fresh, stale)).toBe(fresh)
    expect(pickFreshTrip(undefined, stale)).toBe(stale)
    expect(pickFreshTrip(null, stale)).toBe(stale)
  })
})

describe('buildItineraryStartTimePayload', () => {
  it('sends only the version and the trimmed start time', () => {
    expect(buildItineraryStartTimePayload(3, '09:30')).toEqual({ version: 3, startTime: '09:30' })
    expect(buildItineraryStartTimePayload(3, ' 14:00 ')).toEqual({ version: 3, startTime: '14:00' })
  })

  it('maps an empty value to null so the time can be cleared', () => {
    expect(buildItineraryStartTimePayload(1, '')).toEqual({ version: 1, startTime: null })
    expect(buildItineraryStartTimePayload(1, '   ')).toEqual({ version: 1, startTime: null })
  })
})
