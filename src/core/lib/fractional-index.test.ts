// 소유자 작성 — 수정 금지. 구현은 src/core/lib/fractional-index.ts
import { describe, it, expect } from 'vitest'
import { generateKeyBetween, generateNKeysBetween } from './fractional-index'

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const valid = (k: string) => k.length > 0 && [...k].every((c) => ALPHABET.includes(c)) && !k.endsWith('0')
const sorted = (ks: string[]) => ks.every((k, i) => i === 0 || ks[i - 1] < k)

describe('generateKeyBetween', () => {
  it('null,null → 유효한 키', () => expect(valid(generateKeyBetween(null, null))).toBe(true))
  it('끝에 계속 추가해도 오름차순 (1000회)', () => {
    const ks: string[] = []
    let prev: string | null = null
    for (let i = 0; i < 1000; i++) { prev = generateKeyBetween(prev, null); ks.push(prev) }
    expect(sorted(ks)).toBe(true); expect(ks.every(valid)).toBe(true)
  })
  it('맨 앞에 계속 추가해도 내림차순 생성 → 뒤집으면 오름차순 (1000회)', () => {
    const ks: string[] = []
    let next: string | null = null
    for (let i = 0; i < 1000; i++) { next = generateKeyBetween(null, next); ks.push(next) }
    expect(sorted(ks.reverse())).toBe(true); expect(ks.every(valid)).toBe(true)
  })
  it('같은 두 키 사이에 반복 삽입(200회) 해도 항상 사이값', () => {
    let a = generateKeyBetween(null, null)
    const b = generateKeyBetween(a, null)
    for (let i = 0; i < 200; i++) {
      const m = generateKeyBetween(a, b)
      expect(m > a && m < b).toBe(true); expect(valid(m)).toBe(true)
      a = m
    }
  })
  it('a >= b 이면 throw', () => {
    expect(() => generateKeyBetween('b', 'a')).toThrow()
    expect(() => generateKeyBetween('a', 'a')).toThrow()
  })
  it('유효하지 않은 키(빈 문자열·끝이 0·알파벳 외 문자)는 throw', () => {
    expect(() => generateKeyBetween('', null)).toThrow()
    expect(() => generateKeyBetween('a0', null)).toThrow()
    expect(() => generateKeyBetween('a-', null)).toThrow()
  })
  it('결정적이다(같은 입력 → 같은 출력)', () => {
    expect(generateKeyBetween('a', 'c')).toBe(generateKeyBetween('a', 'c'))
  })
})

describe('generateNKeysBetween', () => {
  it('n개 모두 a<k1<…<kn<b, 유효', () => {
    const ks = generateNKeysBetween('a', 'z', 50)
    expect(ks).toHaveLength(50)
    expect(sorted(['a', ...ks, 'z'])).toBe(true); expect(ks.every(valid)).toBe(true)
  })
  it('n=0 → 빈 배열', () => expect(generateNKeysBetween(null, null, 0)).toEqual([]))
  it('경계 null 지원', () => {
    expect(sorted(generateNKeysBetween(null, null, 20))).toBe(true)
    const ks = generateNKeysBetween('m', null, 20); expect(sorted(['m', ...ks])).toBe(true)
    const ks2 = generateNKeysBetween(null, 'm', 20); expect(sorted([...ks2, 'm'])).toBe(true)
  })
})
