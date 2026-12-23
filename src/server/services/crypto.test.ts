import { describe, expect, it } from 'vitest'
import { decryptToken, encryptToken } from './crypto'

const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))

describe('storage token encryption', () => {
  it('encrypts and decrypts a token with the v1 format', async () => {
    const ciphertext = await encryptToken('refresh-secret', key)
    expect(ciphertext.startsWith('v1.')).toBe(true)
    expect(await decryptToken(ciphertext, key)).toBe('refresh-secret')
  })
  it('rejects altered ciphertext and invalid keys', async () => {
    const ciphertext = await encryptToken('refresh-secret', key)
    await expect(decryptToken(`${ciphertext.slice(0, -2)}AA`, key)).rejects.toThrow(/Unable to decrypt/)
    await expect(encryptToken('x', 'bad')).rejects.toThrow(/32-byte/)
  })
  it('uses a fresh IV for every encryption', async () => {
    const first = await encryptToken('same', key), second = await encryptToken('same', key)
    expect(first.split('.')[1]).not.toBe(second.split('.')[1])
  })
})
