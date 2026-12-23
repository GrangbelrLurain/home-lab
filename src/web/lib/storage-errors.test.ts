import { describe, expect, it } from 'vitest'
import {
  GENERIC_STORAGE_ERROR_MESSAGE,
  STORAGE_ERROR_MESSAGES,
  getStorageErrorMessage,
  readHomeErrorNotice,
  resolveHomeRedirect,
} from './storage-errors'

describe('home error redirect (/?error=CODE)', () => {
  it('always lands on /families and carries only a fixed message, dropping the query', () => {
    const redirect = resolveHomeRedirect('?error=OAUTH_STATE_INVALID')
    expect(redirect.to).toBe('/families')
    expect(redirect.state).toEqual({ homeErrorMessage: STORAGE_ERROR_MESSAGES.OAUTH_STATE_INVALID })
  })

  it('has no notice without an error and never echoes unknown input', () => {
    expect(resolveHomeRedirect('')).toEqual({ to: '/families', state: undefined })
    expect(resolveHomeRedirect('?error=')).toEqual({ to: '/families', state: undefined })
    const hostile = resolveHomeRedirect('?error=%3Cscript%3Ealert(1)%3C/script%3E')
    expect(hostile.state).toEqual({ homeErrorMessage: GENERIC_STORAGE_ERROR_MESSAGE })
    expect(JSON.stringify(hostile)).not.toContain('script')
  })

  it('only trusts a navigation state that holds one of the fixed messages', () => {
    expect(readHomeErrorNotice({ homeErrorMessage: STORAGE_ERROR_MESSAGES.FORBIDDEN })).toBe(STORAGE_ERROR_MESSAGES.FORBIDDEN)
    expect(readHomeErrorNotice({ homeErrorMessage: GENERIC_STORAGE_ERROR_MESSAGE })).toBe(GENERIC_STORAGE_ERROR_MESSAGE)
    expect(readHomeErrorNotice({ homeErrorMessage: '<b>hi</b>' })).toBeNull()
    expect(readHomeErrorNotice(null)).toBeNull()
    expect(readHomeErrorNotice('x')).toBeNull()
    expect(readHomeErrorNotice({})).toBeNull()
  })
})

describe('storage connect error messages', () => {
  it('returns a fixed Korean message for every callback failure code', () => {
    for (const code of ['OAUTH_STATE_INVALID', 'ACCESS_DENIED', 'OAUTH_CODE_MISSING', 'FORBIDDEN', 'STORAGE_CONNECT_FAILED']) {
      const message = getStorageErrorMessage(code)
      expect(message).toBe(STORAGE_ERROR_MESSAGES[code as keyof typeof STORAGE_ERROR_MESSAGES])
      expect(message).toMatch(/[가-힣]/)
    }
  })

  it('shows nothing without a code and a generic message for unknown codes, never echoing the query value', () => {
    expect(getStorageErrorMessage(null)).toBeNull()
    expect(getStorageErrorMessage('')).toBeNull()
    const unknown = getStorageErrorMessage('<script>alert(1)</script>')
    expect(unknown).toBe(GENERIC_STORAGE_ERROR_MESSAGE)
    expect(unknown).not.toContain('script')
    expect(getStorageErrorMessage('toString')).toBe(GENERIC_STORAGE_ERROR_MESSAGE)
    expect(getStorageErrorMessage('__proto__')).toBe(GENERIC_STORAGE_ERROR_MESSAGE)
  })
})
