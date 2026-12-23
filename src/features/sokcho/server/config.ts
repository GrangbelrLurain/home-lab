export const DOC_RE = /^[a-z0-9-]{1,64}$/;
export const ID_RE = /^[a-z0-9\-_:.]{1,64}$/;
export const MAX_COMMENT = 1000;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parses the optional DISPLAY_NAMES env var (JSON object: email -> display name).
 * Missing/invalid/non-object input yields an empty map instead of throwing.
 * Keys are lower-cased; non-string or blank values and unsafe keys are skipped.
 */
export function parseDisplayNames(raw?: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const [key, value] of Object.entries(parsed)) {
    const email = key.trim().toLowerCase();
    if (!email || UNSAFE_KEYS.has(email)) continue;
    if (typeof value !== 'string') continue;
    const name = value.trim();
    if (name) out.set(email, name);
  }
  return out;
}

export function displayName(
  email: unknown,
  names?: Map<string, string> | string | null,
): string {
  const map = typeof names === 'string' || names === undefined || names === null
    ? parseDisplayNames(names ?? undefined)
    : names;
  if (typeof email === 'string' && email) {
    const mapped = map.get(email.toLowerCase());
    if (mapped) return mapped;
    return email.split('@')[0] || '익명';
  }
  return '익명';
}
