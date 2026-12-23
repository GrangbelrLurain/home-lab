// 소유자 작성 — 수정 금지. 위치: src/core/lib/fractional-index.extra.test.ts
import { describe, it, expect } from 'vitest'
import { generateKeyBetween } from './fractional-index'

describe('접두사-인접 키 (리뷰 회귀)', () => {
  const pairs: [string, string][] = [['V', 'V1'], ['V', 'V2'], ['1', '12'], ['a', 'a1'], ['a', 'a2'], ['Zz', 'Zz1'], ['a', 'a01']]
  for (const [a, b] of pairs) {
    it(`between(${a}, ${b})`, () => {
      const m = generateKeyBetween(a, b)
      expect(m > a && m < b).toBe(true)
      expect(m.endsWith('0')).toBe(false)
    })
  }
  it('임의 키 쌍 2000개 무작위 사이값 속성 테스트', () => {
    const AL = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    let seed = 12345
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    const rk = () => { let s = ''; const n = 1 + rnd(4); for (let i = 0; i < n; i++) s += AL[rnd(62)]; return s.endsWith('0') ? s + '1' : s }
    for (let i = 0; i < 2000; i++) {
      let a = rk(), b = rk()
      if (a === b) continue
      if (a > b) [a, b] = [b, a]
      const m = generateKeyBetween(a, b)
      expect(m > a && m < b && !m.endsWith('0')).toBe(true)
    }
  })
})

describe('키 길이 증가 억제 (리뷰 #5)', () => {
  it('끝에 1000회 추가해도 키 길이 ≤ 8', () => {
    let k: string | null = null
    for (let i = 0; i < 1000; i++) k = generateKeyBetween(k, null)
    expect(k!.length).toBeLessThanOrEqual(8)
  })
  it('앞에 1000회 추가해도 키 길이 ≤ 8', () => {
    let k: string | null = null
    for (let i = 0; i < 1000; i++) k = generateKeyBetween(null, k)
    expect(k!.length).toBeLessThanOrEqual(8)
  })
})
