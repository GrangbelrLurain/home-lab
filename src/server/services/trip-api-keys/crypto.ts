export const API_KEY_PREFIX = 'hl_'

const API_KEY_BYTES = 32
const KEY_DISPLAY_LENGTH = API_KEY_PREFIX.length + 8
const API_KEY_PATTERN = /^hl_[A-Za-z0-9_-]{43}$/
const BEARER_PATTERN = /^Bearer\s+(\S+)$/i

const encoder = new TextEncoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function generateApiKey(): { rawKey: string; keyPrefix: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(API_KEY_BYTES))
  const rawKey = `${API_KEY_PREFIX}${toBase64Url(bytes)}`
  return { rawKey, keyPrefix: rawKey.slice(0, KEY_DISPLAY_LENGTH) }
}

export function looksLikeApiKey(s: string): boolean {
  return API_KEY_PATTERN.test(s)
}

const FEED_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** 32 random bytes as base64url (43 chars) — the calendar feed secret. */
export function generateFeedToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(API_KEY_BYTES)))
}

export function looksLikeFeedToken(s: string): boolean {
  return FEED_TOKEN_PATTERN.test(s)
}

export type WidgetTokenScope = 'READ' | 'PUSH'

const WIDGET_TOKEN_PATTERNS: Record<WidgetTokenScope, RegExp> = {
  READ: /^hwr_[A-Za-z0-9_-]{43}$/,
  PUSH: /^hwp_[A-Za-z0-9_-]{43}$/,
}

/** 32 random bytes as base64url (43 chars) with a scope prefix: hwr_ (READ) or hwp_ (PUSH). */
export function generateWidgetToken(scope: WidgetTokenScope): string {
  const prefix = scope === 'READ' ? 'hwr_' : 'hwp_'
  return `${prefix}${toBase64Url(crypto.getRandomValues(new Uint8Array(API_KEY_BYTES)))}`
}

export function looksLikeWidgetToken(s: string, scope?: WidgetTokenScope): boolean {
  if (scope) return WIDGET_TOKEN_PATTERNS[scope].test(s)
  return WIDGET_TOKEN_PATTERNS.READ.test(s) || WIDGET_TOKEN_PATTERNS.PUSH.test(s)
}

export function widgetTokenScope(s: string): WidgetTokenScope | null {
  if (WIDGET_TOKEN_PATTERNS.READ.test(s)) return 'READ'
  if (WIDGET_TOKEN_PATTERNS.PUSH.test(s)) return 'PUSH'
  return null
}

export async function hashApiKey(rawKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(rawKey))
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  const ab = encoder.encode(a)
  const bb = encoder.encode(b)
  if (ab.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i]
  }
  return diff === 0
}

export function extractBearer(header: string | null | undefined): string | null {
  if (!header) return null
  const match = header.trim().match(BEARER_PATTERN)
  return match ? match[1] : null
}
