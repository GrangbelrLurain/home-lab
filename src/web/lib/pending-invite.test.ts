import { describe, expect, it } from 'vitest'
import {
  clearPendingInvite,
  loadPendingInvite,
  revalidatePendingInvite,
  savePendingInvite,
  shouldClearPendingInviteAfterResponse,
  type PendingInviteStorage,
} from './pending-invite'

const memoryStorage = (): PendingInviteStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: (key) => { data.delete(key) },
  }
}

describe('pending invite (sessionStorage, never in a URL)', () => {
  it('round-trips a token until it expires', () => {
    const storage = memoryStorage()
    savePendingInvite('tok-1', storage, 1_000)
    expect(loadPendingInvite(storage, 1_000 + 29 * 60_000)).toBe('tok-1')
    expect(loadPendingInvite(storage, 1_000 + 31 * 60_000)).toBeNull()
    expect(storage.data.size).toBe(0)
  })

  it('clears the token and ignores empty or corrupt values', () => {
    const storage = memoryStorage()
    savePendingInvite('', storage)
    expect(storage.data.size).toBe(0)
    savePendingInvite('tok-2', storage)
    clearPendingInvite(storage)
    expect(loadPendingInvite(storage)).toBeNull()
    storage.setItem('pending-invite', '{not json')
    expect(loadPendingInvite(storage)).toBeNull()
    storage.setItem('pending-invite', JSON.stringify({ token: 42, savedAt: 'x' }))
    expect(loadPendingInvite(storage)).toBeNull()
  })

  it('never throws when storage is unavailable', () => {
    const broken: PendingInviteStorage = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
      removeItem: () => { throw new Error('denied') },
    }
    expect(() => savePendingInvite('t', broken)).not.toThrow()
    expect(loadPendingInvite(broken)).toBeNull()
    expect(() => clearPendingInvite(broken)).not.toThrow()
    expect(loadPendingInvite(null)).toBeNull()
  })
})

describe('revalidatePendingInvite', () => {
  it('keeps a token the server still accepts', async () => {
    const storage = memoryStorage()
    savePendingInvite('good', storage)
    expect(await revalidatePendingInvite(async (token) => token === 'good', storage)).toBe('good')
    expect(loadPendingInvite(storage)).toBe('good')
  })

  it('clears a token the server rejects so a dead invite is never offered again', async () => {
    const storage = memoryStorage()
    savePendingInvite('dead', storage)
    expect(await revalidatePendingInvite(async () => false, storage)).toBeNull()
    expect(loadPendingInvite(storage)).toBeNull()
  })

  it('keeps the token when the check itself fails (offline) so a valid invite is not lost', async () => {
    const storage = memoryStorage()
    savePendingInvite('maybe', storage)
    expect(await revalidatePendingInvite(async () => { throw new Error('offline') }, storage)).toBe('maybe')
    expect(loadPendingInvite(storage)).toBe('maybe')
  })

  it('does nothing without a stored token', async () => {
    let called = false
    expect(await revalidatePendingInvite(async () => { called = true; return true }, memoryStorage())).toBeNull()
    expect(called).toBe(false)
  })
})

describe('shouldClearPendingInviteAfterResponse', () => {
  it('clears after a successful authenticated API call (login succeeded)', () => {
    expect(shouldClearPendingInviteAfterResponse('/api/v1/families', 'GET', true)).toBe(true)
    expect(shouldClearPendingInviteAfterResponse('/api/v1/auth/me', 'GET', true)).toBe(true)
    expect(shouldClearPendingInviteAfterResponse('/api/v1/invites/tok/accept', 'POST', true)).toBe(true)
  })

  it('does not clear on failures or on public endpoints that do not prove a login', () => {
    expect(shouldClearPendingInviteAfterResponse('/api/v1/families', 'GET', false)).toBe(false)
    expect(shouldClearPendingInviteAfterResponse('/api/v1/invites/tok', 'GET', true)).toBe(false)
    expect(shouldClearPendingInviteAfterResponse('/api/v1/health', 'GET', true)).toBe(false)
    expect(shouldClearPendingInviteAfterResponse('/api/v1/auth/google/callback', 'GET', true)).toBe(false)
    expect(shouldClearPendingInviteAfterResponse('/assets/app.js', 'GET', true)).toBe(false)
  })
})
