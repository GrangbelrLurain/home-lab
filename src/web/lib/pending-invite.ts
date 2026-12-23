// Remembers the invite token of an in-flight Google sign-in in this tab's sessionStorage so that
// "try again" on /login keeps joining through the invite. Never put the token in a redirect URL.
const KEY = 'pending-invite'
const TTL_MS = 30 * 60_000

export interface PendingInviteStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): PendingInviteStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

export function savePendingInvite(
  token: string,
  storage: PendingInviteStorage | null = defaultStorage(),
  now = Date.now(),
): void {
  if (!token || !storage) return
  try {
    storage.setItem(KEY, JSON.stringify({ token, savedAt: now }))
  } catch {
    // storage blocked: the server-side oauth_invite cookie is still the fallback
  }
}

export function loadPendingInvite(
  storage: PendingInviteStorage | null = defaultStorage(),
  now = Date.now(),
): string | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { token?: unknown; savedAt?: unknown }
    if (typeof parsed.token !== 'string' || !parsed.token || typeof parsed.savedAt !== 'number') {
      storage.removeItem(KEY)
      return null
    }
    if (now - parsed.savedAt > TTL_MS) {
      storage.removeItem(KEY)
      return null
    }
    return parsed.token
  } catch {
    return null
  }
}

export function clearPendingInvite(storage: PendingInviteStorage | null = defaultStorage()): void {
  try {
    storage?.removeItem(KEY)
  } catch {
    // ignore
  }
}

// Used after INVITE_REQUIRED: keep the stored invite only if the server still accepts it.
// check resolves true (valid) / false (invalid); if it throws (offline, 5xx) the token is kept so a valid invite is never lost.
export async function revalidatePendingInvite(
  check: (token: string) => Promise<boolean>,
  storage: PendingInviteStorage | null = defaultStorage(),
  now = Date.now(),
): Promise<string | null> {
  const token = loadPendingInvite(storage, now)
  if (!token) return null
  try {
    if (await check(token)) return token
  } catch {
    return token
  }
  clearPendingInvite(storage)
  return null
}

// A successful call to a session-protected API means the login completed; the remembered invite is no longer needed.
export function shouldClearPendingInviteAfterResponse(pathname: string, method: string, ok: boolean): boolean {
  if (!ok || !pathname.startsWith('/api/v1/')) return false
  // public endpoints answer without a session, so they prove nothing about being logged in
  if (pathname === '/api/v1/health' || pathname.startsWith('/api/v1/auth/google')) return false
  if (method.toUpperCase() === 'GET' && /^\/api\/v1\/invites\/[^/]+$/.test(pathname)) return false
  return true
}