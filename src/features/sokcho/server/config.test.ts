import { describe, expect, it } from 'vitest'
import { displayName, parseDisplayNames } from './config'

describe('DISPLAY_NAMES', () => {
  it('uses a mapped display name when present', () => {
    const names = parseDisplayNames(JSON.stringify({ 'alice@example.com': 'Alice' }))
    expect(displayName('alice@example.com', names)).toBe('Alice')
    expect(displayName('alice@example.com', '{"alice@example.com":"Alice"}')).toBe('Alice')
  })

  it('falls back to the email local part, then 익명, without mapping', () => {
    expect(displayName('bob@example.com')).toBe('bob')
    expect(displayName('bob@example.com', parseDisplayNames(undefined))).toBe('bob')
    expect(displayName('@example.com')).toBe('익명')
    expect(displayName('')).toBe('익명')
  })

  it('ignores malformed JSON and non-object values without throwing', () => {
    expect(displayName('bob@example.com', parseDisplayNames('{not json'))).toBe('bob')
    expect(displayName('bob@example.com', parseDisplayNames('["bob@example.com"]'))).toBe('bob')
    expect(displayName('bob@example.com', parseDisplayNames('"bob@example.com"'))).toBe('bob')
    expect(displayName('bob@example.com', parseDisplayNames('{"bob@example.com":42}'))).toBe('bob')
    expect(displayName('__proto__@example.com', parseDisplayNames('{"__proto__":"polluted"}'))).toBe('__proto__')
  })

  it('compares emails case-insensitively', () => {
    const names = parseDisplayNames('{"Alice@Example.COM":"Alice"}')
    expect(displayName('alice@example.com', names)).toBe('Alice')
    expect(displayName('ALICE@EXAMPLE.COM', names)).toBe('Alice')
  })
})
