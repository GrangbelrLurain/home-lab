// 소유자 작성 — 수정 금지. 구현은 src/core/lib/settlement.ts
// 규칙: 금액은 모두 정수(최소 통화 단위). splits 합계 = baseAmount - poolCoveredAmount (공금 차감 후 개인 부담분).
// net[u] = (u가 실제로 낸 돈: 결제자만 baseAmount - poolCoveredAmount) - (u의 share 합). 양수=받을 돈, 음수=낼 돈.
import { describe, it, expect } from 'vitest'
import { splitEvenly, computeSettlement } from './settlement'

const P = [
  { userId: 'u1', familyId: 'fA' },
  { userId: 'u2', familyId: 'fA' },
  { userId: 'u3', familyId: 'fB' },
  { userId: 'u4', familyId: null },
]

describe('splitEvenly', () => {
  it('합계가 정확히 total, 차이는 최대 1원', () => {
    const r = splitEvenly(100, ['u1', 'u2', 'u3'])
    expect(r.reduce((s, x) => s + x.shareAmount, 0)).toBe(100)
    const v = r.map((x) => x.shareAmount); expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(1)
  })
  it('나머지는 userId 오름차순 앞쪽부터 +1 (결정적)', () => {
    expect(splitEvenly(10, ['u3', 'u1', 'u2'])).toEqual([
      { userId: 'u1', shareAmount: 4 }, { userId: 'u2', shareAmount: 3 }, { userId: 'u3', shareAmount: 3 },
    ])
  })
  it('빈 인원, 음수·비정수 금액은 throw', () => {
    expect(() => splitEvenly(100, [])).toThrow()
    expect(() => splitEvenly(-1, ['u1'])).toThrow()
    expect(() => splitEvenly(1.5, ['u1'])).toThrow()
  })
})

describe('computeSettlement', () => {
  it('단순 1/N: u1이 400 결제, 4명 균등 → u1 +300, 나머지 -100', () => {
    const r = computeSettlement({
      participants: P, contributions: [],
      expenses: [{ id: 'e1', paidByUserId: 'u1', baseAmount: 400, poolCoveredAmount: 0, splits: splitEvenly(400, ['u1', 'u2', 'u3', 'u4']) }],
    })
    expect(r.net).toEqual({ u1: 300, u2: -100, u3: -100, u4: -100 })
    expect(r.transfers.sort((a, b) => a.from.localeCompare(b.from))).toEqual([
      { from: 'u2', to: 'u1', amount: 100 }, { from: 'u3', to: 'u1', amount: 100 }, { from: 'u4', to: 'u1', amount: 100 },
    ])
  })
  it('가구별 합산: fA(u1,u2) 순합, fB, 가구 없음은 키 "none"', () => {
    const r = computeSettlement({
      participants: P, contributions: [],
      expenses: [{ id: 'e1', paidByUserId: 'u1', baseAmount: 400, poolCoveredAmount: 0, splits: splitEvenly(400, ['u1', 'u2', 'u3', 'u4']) }],
    })
    expect(r.householdNet).toEqual({ fA: 200, fB: -100, none: -100 })
  })
  it('공금 일부 사용: 300 결제 중 100은 공금 → 개인 부담 200만 정산', () => {
    const r = computeSettlement({
      participants: P, contributions: [{ userId: 'u2', baseAmount: 500 }],
      expenses: [{ id: 'e1', paidByUserId: 'u1', baseAmount: 300, poolCoveredAmount: 100, splits: splitEvenly(200, ['u1', 'u2']) }],
    })
    expect(r.net.u1).toBe(100) // 200 낸 돈 - 100 분담
    expect(r.net.u2).toBe(-100)
    expect(r.poolBalance).toBe(400) // 500 - 100
  })
  it('공금 전액: poolCovered = base → 개인 정산 0', () => {
    const r = computeSettlement({
      participants: P, contributions: [{ userId: 'u1', baseAmount: 1000 }],
      expenses: [{ id: 'e1', paidByUserId: 'u2', baseAmount: 300, poolCoveredAmount: 300, splits: [] }],
    })
    expect(Object.values(r.net).every((v) => v === 0)).toBe(true)
    expect(r.transfers).toEqual([]); expect(r.poolBalance).toBe(700)
  })
  it('불변식: net 합 0, transfers 적용 시 모두 0, 송금 수 ≤ 인원-1, 금액 양수 정수', () => {
    const ids = ['u1', 'u2', 'u3', 'u4']
    const expenses = [
      { id: 'a', paidByUserId: 'u1', baseAmount: 1001, poolCoveredAmount: 0, splits: splitEvenly(1001, ids) },
      { id: 'b', paidByUserId: 'u3', baseAmount: 777, poolCoveredAmount: 77, splits: splitEvenly(700, ['u1', 'u3', 'u4']) },
      { id: 'c', paidByUserId: 'u4', baseAmount: 5, poolCoveredAmount: 0, splits: splitEvenly(5, ids) },
    ]
    const r = computeSettlement({ participants: P, contributions: [{ userId: 'u2', baseAmount: 100 }], expenses })
    expect(Object.values(r.net).reduce((s, v) => s + v, 0)).toBe(0)
    const after = { ...r.net }
    for (const t of r.transfers) {
      expect(Number.isInteger(t.amount) && t.amount > 0).toBe(true)
      after[t.from] += t.amount; after[t.to] -= t.amount
    }
    expect(Object.values(after).every((v) => v === 0)).toBe(true)
    expect(r.transfers.length).toBeLessThanOrEqual(3)
  })
  it('splits 합계 ≠ base - poolCovered 이면 throw', () => {
    expect(() => computeSettlement({
      participants: P, contributions: [],
      expenses: [{ id: 'e', paidByUserId: 'u1', baseAmount: 100, poolCoveredAmount: 0, splits: [{ userId: 'u1', shareAmount: 99 }] }],
    })).toThrow()
  })
  it('poolCovered > base, 비정수, 참가자 아닌 userId 는 throw', () => {
    const bad = (e: object) => () => computeSettlement({ participants: P, contributions: [], expenses: [e as never] })
    expect(bad({ id: 'e', paidByUserId: 'u1', baseAmount: 100, poolCoveredAmount: 101, splits: [] })).toThrow()
    expect(bad({ id: 'e', paidByUserId: 'u1', baseAmount: 10.5, poolCoveredAmount: 0, splits: [] })).toThrow()
    expect(bad({ id: 'e', paidByUserId: 'x9', baseAmount: 100, poolCoveredAmount: 0, splits: splitEvenly(100, ['u1']) })).toThrow()
  })
  it('지출 없음 → net 모두 0, transfers 빈 배열', () => {
    const r = computeSettlement({ participants: P, contributions: [], expenses: [] })
    expect(r.transfers).toEqual([]); expect(r.net).toEqual({ u1: 0, u2: 0, u3: 0, u4: 0 })
  })
})
