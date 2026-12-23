import { describe, expect, it } from 'vitest'
import { resolveWebRouteTitle } from './route-title'

describe('resolveWebRouteTitle', () => {
  it('returns route-specific titles for family app routes', () => {
    expect(resolveWebRouteTitle('/login')).toBe('로그인 · 가족 앱')
    expect(resolveWebRouteTitle('/onboarding')).toBe('가족 시작하기 · 가족 앱')
    expect(resolveWebRouteTitle('/invite/family/abc')).toBe('초대장 · 가족 앱')
    expect(resolveWebRouteTitle('/families')).toBe('내 가족 · 가족 앱')
    expect(resolveWebRouteTitle('/families/f1/settings/storage')).toBe('저장소 설정 · 가족 앱')
    expect(resolveWebRouteTitle('/families/f1')).toBe('가족 상세 · 가족 앱')
    expect(resolveWebRouteTitle('/trips')).toBe('같이 · 가족 앱')
    expect(resolveWebRouteTitle('/trips/t1/itinerary')).toBe('일정 · 가족 앱')
    expect(resolveWebRouteTitle('/trips/t1/expenses')).toBe('정산 · 가족 앱')
    expect(resolveWebRouteTitle('/trips/t1/places')).toBe('장소 후보 · 가족 앱')
    expect(resolveWebRouteTitle('/tasks')).toBe('할 일 · 가족 앱')
    expect(resolveWebRouteTitle('/calendar')).toBe('캘린더 · 가족 앱')
    expect(resolveWebRouteTitle('/settings')).toBe('설정 · 가족 앱')
  })
})
