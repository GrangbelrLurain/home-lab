import { describe, expect, it } from 'vitest'
import {
  API_KEY_PREFIX,
  extractBearer,
  generateApiKey,
  hashApiKey,
  looksLikeApiKey,
  timingSafeEqualHex,
} from '../src/server/services/trip-api-keys/crypto'

describe('trip api key crypto', () => {
  describe('generateApiKey', () => {
    it('generates a 46-char hl_ base64url key with matching 11-char prefix', () => {
      const { rawKey, keyPrefix } = generateApiKey()
      expect(API_KEY_PREFIX).toBe('hl_')
      expect(rawKey.startsWith(API_KEY_PREFIX)).toBe(true)
      expect(rawKey).toHaveLength(46)
      expect(keyPrefix).toHaveLength(11)
      expect(keyPrefix).toBe(rawKey.slice(0, 11))
      expect(looksLikeApiKey(rawKey)).toBe(true)
    })

    it('generates distinct keys on consecutive calls', () => {
      const first = generateApiKey()
      const second = generateApiKey()
      expect(first.rawKey).not.toBe(second.rawKey)
    })
  })

  describe('looksLikeApiKey', () => {
    it('rejects short values, missing prefix, invalid characters, and extra length', () => {
      const validBody = 'a'.repeat(43)
      expect(looksLikeApiKey(`hl_${validBody}`)).toBe(true)
      expect(looksLikeApiKey(`hl_${'A'.repeat(42)}`)).toBe(false)
      expect(looksLikeApiKey(`xx_${validBody}`)).toBe(false)
      expect(looksLikeApiKey(validBody)).toBe(false)
      expect(looksLikeApiKey(`hl_${'a'.repeat(42)}+`)).toBe(false)
      expect(looksLikeApiKey(`hl_${'a'.repeat(42)}/`)).toBe(false)
      expect(looksLikeApiKey(`hl_${'a'.repeat(42)}=`)).toBe(false)
      expect(looksLikeApiKey(`hl_${'a'.repeat(42)} `)).toBe(false)
      expect(looksLikeApiKey(`hl_${'a'.repeat(44)}`)).toBe(false)
    })
  })

  describe('hashApiKey', () => {
    it('matches the known SHA-256 vector for abc', async () => {
      const hash = await hashApiKey('abc')
      expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
      expect(hash).toMatch(/^[0-9a-f]{64}$/)
    })

    it('is deterministic and outputs 64-char lowercase hex', async () => {
      const { rawKey } = generateApiKey()
      const first = await hashApiKey(rawKey)
      const second = await hashApiKey(rawKey)
      expect(first).toBe(second)
      expect(first).toHaveLength(64)
      expect(first).toMatch(/^[0-9a-f]{64}$/)
    })
  })

  describe('timingSafeEqualHex', () => {
    it('returns true only when strings have identical length and content', () => {
      const a = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
      const b = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ae'
      expect(timingSafeEqualHex(a, a)).toBe(true)
      expect(timingSafeEqualHex(a, b)).toBe(false)
      expect(timingSafeEqualHex(a, a.slice(0, -1))).toBe(false)
      expect(timingSafeEqualHex(a, `${a}0`)).toBe(false)
    })
  })

  describe('extractBearer', () => {
    it('extracts tokens case-insensitively with one or more spaces', () => {
      expect(extractBearer('Bearer token123')).toBe('token123')
      expect(extractBearer('bearer x')).toBe('x')
      expect(extractBearer('Bearer   x')).toBe('x')
    })

    it('returns null for missing, empty, wrong-scheme, or malformed headers', () => {
      expect(extractBearer(null)).toBeNull()
      expect(extractBearer(undefined)).toBeNull()
      expect(extractBearer('')).toBeNull()
      expect(extractBearer('Basic x')).toBeNull()
      expect(extractBearer('Bearer')).toBeNull()
      expect(extractBearer('Bearer ')).toBeNull()
      expect(extractBearer('Bearer   ')).toBeNull()
      expect(extractBearer('Bearer x y')).toBeNull()
    })
  })
})
