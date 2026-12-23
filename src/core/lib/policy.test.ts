// 소유자 작성 — 수정 금지. 위치: src/core/lib/policy.test.ts, 구현: src/core/lib/policy.ts
import { describe, it, expect } from 'vitest'
import { canFamily, canTrip, checkInvite, isInAppBrowser, isSessionValid } from './policy'

describe('canFamily', () => {
  it('역할 없음(null)은 모두 거부 — 권한 상속 없음', () => {
    for (const a of ['view', 'edit', 'manage_members', 'manage_settings', 'manage_storage', 'transfer_owner'] as const)
      expect(canFamily(null, a)).toBe(false)
  })
  it('VIEWER 는 view 만', () => {
    expect(canFamily('VIEWER', 'view')).toBe(true)
    expect(canFamily('VIEWER', 'edit')).toBe(false)
    expect(canFamily('VIEWER', 'manage_members')).toBe(false)
  })
  it('MEMBER 는 view/edit 만', () => {
    expect(canFamily('MEMBER', 'view')).toBe(true)
    expect(canFamily('MEMBER', 'edit')).toBe(true)
    for (const a of ['manage_members', 'manage_settings', 'manage_storage', 'transfer_owner'] as const)
      expect(canFamily('MEMBER', a)).toBe(false)
  })
  it('OWNER 는 전부', () => {
    for (const a of ['view', 'edit', 'manage_members', 'manage_settings', 'manage_storage', 'transfer_owner'] as const)
      expect(canFamily('OWNER', a)).toBe(true)
  })
})

describe('canTrip', () => {
  it('참가자 아님(null) 거부', () => {
    for (const a of ['view', 'edit', 'manage_participants', 'invite_guest'] as const) expect(canTrip(null, a)).toBe(false)
  })
  it('GUEST 는 view/edit 만 (참가자·초대 관리 불가)', () => {
    expect(canTrip('GUEST', 'view')).toBe(true)
    expect(canTrip('GUEST', 'edit')).toBe(true)
    expect(canTrip('GUEST', 'manage_participants')).toBe(false)
    expect(canTrip('GUEST', 'invite_guest')).toBe(false)
  })
  it('MEMBER 는 view/edit/invite_guest, 참가자 관리 불가', () => {
    expect(canTrip('MEMBER', 'invite_guest')).toBe(true)
    expect(canTrip('MEMBER', 'manage_participants')).toBe(false)
  })
  it('ORGANIZER 는 전부', () => {
    for (const a of ['view', 'edit', 'manage_participants', 'invite_guest'] as const) expect(canTrip('ORGANIZER', a)).toBe(true)
  })
})

describe('checkInvite', () => {
  const now = new Date('2026-12-20T00:00:00.000Z')
  const base = { expiresAt: null, maxUses: null, usedCount: 0, revokedAt: null }
  it('정상', () => expect(checkInvite(base, now)).toEqual({ ok: true }))
  it('회수됨이 최우선', () => {
    expect(checkInvite({ ...base, revokedAt: '2026-12-19T00:00:00.000Z', expiresAt: '2026-01-01T00:00:00.000Z' }, now)).toEqual({ ok: false, reason: 'revoked' })
  })
  it('만료(expiresAt <= now)', () => {
    expect(checkInvite({ ...base, expiresAt: '2026-12-20T00:00:00.000Z' }, now)).toEqual({ ok: false, reason: 'expired' })
    expect(checkInvite({ ...base, expiresAt: '2026-12-20T00:00:00.001Z' }, now)).toEqual({ ok: true })
  })
  it('사용 횟수 소진(used >= max), max null 은 무제한', () => {
    expect(checkInvite({ ...base, maxUses: 3, usedCount: 3 }, now)).toEqual({ ok: false, reason: 'exhausted' })
    expect(checkInvite({ ...base, maxUses: 3, usedCount: 2 }, now)).toEqual({ ok: true })
    expect(checkInvite({ ...base, maxUses: null, usedCount: 9999 }, now)).toEqual({ ok: true })
  })
})

describe('isInAppBrowser', () => {
  it('카카오톡 인앱', () => {
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 KAKAOTALK 10.4.5')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Mobile/15E148 KAKAOTALK 10.4.5')).toBe(true)
  })
  it('기타 인앱(Instagram, 페이스북, 라인, 네이버앱)', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android) Mobile [FBAN/FB4A;FBAV/400]')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android) Mobile Line/13.0.0')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android) Mobile NAVER(inapp; search; 1000; 12.0)')).toBe(true)
  })
  it('일반 브라우저/빈 UA 는 false', () => {
    expect(isInAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36')).toBe(false)
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile/15E148 Safari/604.1')).toBe(false)
    expect(isInAppBrowser('')).toBe(false)
    expect(isInAppBrowser(null)).toBe(false)
  })
})

describe('isSessionValid', () => {
  const now = new Date('2026-12-20T00:00:00.000Z')
  it('만료 전만 유효(만료 시각 정각은 무효)', () => {
    expect(isSessionValid('2026-12-20T00:00:01.000Z', now)).toBe(true)
    expect(isSessionValid('2026-12-20T00:00:00.000Z', now)).toBe(false)
    expect(isSessionValid('not-a-date', now)).toBe(false)
  })
})
