const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const base = alphabet.length

function validate(key: string): void {
  if (!key || key.endsWith('0') || [...key].some((char) => !alphabet.includes(char))) {
    throw new Error(`Invalid fractional index key: ${key}`)
  }
}

function after(key: string): string {
  for (let i = key.length - 1; i >= 0; i--) {
    const digit = alphabet.indexOf(key[i]!)
    if (digit < base - 1) {
      const suffix = '0'.repeat(key.length - i - 1)
      return key.slice(0, i) + alphabet[digit + 1] + suffix.slice(0, -1) + (suffix ? '1' : '')
    }
  }
  return key + 'V'
}

function before(key: string): string {
  for (let i = key.length - 1; i >= 0; i--) {
    const digit = alphabet.indexOf(key[i]!)
    if (digit === 0) continue
    if (digit === 1 && i === key.length - 1) continue
    return key.slice(0, i) + alphabet[digit - 1] + 'z'.repeat(key.length - i - 1)
  }
  // When the key is a minimal prefix such as "1" or "001", extend below it.
  return key.slice(0, -1) + '0V'
}

function between(a: string, b: string): string {
  let prefix = ''
  let i = 0
  while (a[i] !== undefined && a[i] === b[i]) {
    prefix += a[i]
    i++
  }
  const lower = a[i] === undefined ? -1 : alphabet.indexOf(a[i]!)
  const upper = b[i] === undefined ? base : alphabet.indexOf(b[i]!)

  if (lower === -1) {
    if (upper === 0) return prefix + '0' + before(b.slice(i + 1))
    if (upper <= 2) return prefix + '0V'
    return prefix + alphabet[Math.floor((upper - 1) / 2)]
  }
  if (upper - lower > 1) return prefix + alphabet[Math.floor((lower + upper) / 2)]

  // The first differing digit is adjacent; extend the lower suffix in its range.
  return prefix + a[i]! + after(a.slice(i + 1))
}

export function generateKeyBetween(a: string | null, b: string | null): string {
  if (a !== null) validate(a)
  if (b !== null) validate(b)
  if (a !== null && b !== null && a >= b) throw new Error('The lower key must be less than the upper key')

  let result: string
  if (a === null && b === null) result = 'Vzzzz'
  else if (b === null) result = after(a!)
  else if (a === null) result = before(b)
  else result = between(a, b)

  if (!result || result.endsWith('0') || (a !== null && result <= a) || (b !== null && result >= b)) {
    throw new Error('No valid fractional key could be generated')
  }
  return result
}

export function generateNKeysBetween(a: string | null, b: string | null, n: number): string[] {
  if (!Number.isInteger(n) || n < 0) throw new Error('n must be a non-negative integer')
  if (n === 0) return []
  const keys = new Array<string>(n)
  function fill(left: string | null, right: string | null, start: number, count: number): void {
    if (!count) return
    const mid = Math.floor(count / 2)
    const key = generateKeyBetween(left, right)
    keys[start + mid] = key
    fill(left, key, start, mid)
    fill(key, right, start + mid + 1, count - mid - 1)
  }
  fill(a, b, 0, n)
  return keys
}
