import { describe, expect, it } from 'vitest'
import {
  INVITE_KEPT_MESSAGE,
  LOGIN_ERROR_MESSAGES,
  canRetryWithPendingInvite,
  getLoginErrorMessage,
  shouldDropPendingInvite,
  shouldRevalidatePendingInvite,
} from './login-errors'

describe('login error messages', () => {
  it('returns a fixed Korean message for every known callback failure code', () => {
    for (const code of ['OAUTH_STATE', 'OAUTH_EXCHANGE', 'INVITE_REQUIRED', 'INVITE_EXHAUSTED', 'EMAIL_CONFLICT']) {
      const message = getLoginErrorMessage(code)
      expect(message).toBe(LOGIN_ERROR_MESSAGES[code as keyof typeof LOGIN_ERROR_MESSAGES])
      expect(message).toMatch(/[가-힣]/)
    }
  })

  it('shows nothing without an error code and a generic message for unknown codes, never echoing the query value', () => {
    expect(getLoginErrorMessage(null)).toBeNull()
    expect(getLoginErrorMessage('')).toBeNull()
    const unknown = getLoginErrorMessage('<script>alert(1)</script>')
    expect(unknown).toBeTruthy()
    expect(unknown).not.toContain('script')
    expect(getLoginErrorMessage('toString')).toBe(unknown)
    expect(getLoginErrorMessage('__proto__')).toBe(unknown)
    expect(getLoginErrorMessage('constructor')).toBe(unknown)
  })

  it('reuses a stored invite right away only when the attempt (not the invite) failed', () => {
    expect(canRetryWithPendingInvite('OAUTH_STATE')).toBe(true)
    expect(canRetryWithPendingInvite('OAUTH_EXCHANGE')).toBe(true)
    expect(canRetryWithPendingInvite('INVITE_REQUIRED')).toBe(false)
    expect(canRetryWithPendingInvite('INVITE_EXHAUSTED')).toBe(false)
    expect(canRetryWithPendingInvite('EMAIL_CONFLICT')).toBe(false)
    expect(canRetryWithPendingInvite(null)).toBe(false)
    expect(canRetryWithPendingInvite('whatever')).toBe(false)
  })

  it('drops the stored invite for terminal codes and re-checks it for INVITE_REQUIRED', () => {
    expect(shouldDropPendingInvite('INVITE_EXHAUSTED')).toBe(true)
    expect(shouldDropPendingInvite('EMAIL_CONFLICT')).toBe(true)
    expect(shouldDropPendingInvite('OAUTH_STATE')).toBe(false)
    expect(shouldDropPendingInvite('INVITE_REQUIRED')).toBe(false)
    expect(shouldRevalidatePendingInvite('INVITE_REQUIRED')).toBe(true)
    expect(shouldRevalidatePendingInvite('OAUTH_STATE')).toBe(false)
    expect(shouldRevalidatePendingInvite(null)).toBe(false)
  })

  it('tells users with a dead invite to ask for a new link and only promises to keep a verified invite', () => {
    for (const code of ['INVITE_REQUIRED', 'INVITE_EXHAUSTED'] as const) {
      expect(LOGIN_ERROR_MESSAGES[code]).toContain('새')
      expect(LOGIN_ERROR_MESSAGES[code]).toContain('초대')
      expect(LOGIN_ERROR_MESSAGES[code]).not.toContain('유지')
    }
    expect(getLoginErrorMessage('INVITE_REQUIRED')).toBe(LOGIN_ERROR_MESSAGES.INVITE_REQUIRED)
    expect(getLoginErrorMessage('INVITE_REQUIRED', { inviteKept: false })).toBe(LOGIN_ERROR_MESSAGES.INVITE_REQUIRED)
    expect(getLoginErrorMessage('INVITE_REQUIRED', { inviteKept: true })).toBe(INVITE_KEPT_MESSAGE)
    expect(INVITE_KEPT_MESSAGE).toContain('유지')
    // inviteKept never changes other codes
    expect(getLoginErrorMessage('OAUTH_STATE', { inviteKept: true })).toBe(LOGIN_ERROR_MESSAGES.OAUTH_STATE)
    expect(getLoginErrorMessage('EMAIL_CONFLICT', { inviteKept: true })).toBe(LOGIN_ERROR_MESSAGES.EMAIL_CONFLICT)
  })
})
