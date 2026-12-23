const encoder = new TextEncoder()
const decoder = new TextDecoder()

function decodeBase64(value: string): Uint8Array {
  try {
    const binary = atob(value)
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch { throw new Error('TOKEN_ENCRYPTION_KEY must be base64-encoded 32-byte key') }
}

async function getKey(value: string): Promise<CryptoKey> {
  const bytes = decodeBase64(value)
  if (bytes.byteLength !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be base64-encoded 32-byte key')
  return crypto.subtle.importKey('raw', Uint8Array.from(bytes).buffer, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

function toBase64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)) }

export async function encryptToken(plaintext: string, key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(key), encoder.encode(plaintext))
  return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(encrypted))}`
}

export async function decryptToken(value: string, key: string): Promise<string> {
  const parts = value.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('Unsupported encrypted token format')
  try {
    const iv = decodeBase64(parts[1])
    const ciphertext = decodeBase64(parts[2])
    if (iv.byteLength !== 12) throw new Error('Invalid IV')
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Uint8Array.from(iv).buffer }, await getKey(key), Uint8Array.from(ciphertext).buffer)
    return decoder.decode(clear)
  } catch { throw new Error('Unable to decrypt storage token: invalid key or corrupted ciphertext') }
}
