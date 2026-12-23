// 소유자 작성 — 수정 금지. 위치: src/core/lib/settlement.extra.test.ts
import { describe, it, expect } from 'vitest'
import { computeSettlement } from './settlement'

const P = [{ userId: 'u1', familyId: null }, { userId: 'u2', familyId: null }]
const run = (e: object[], c: object[] = []) => () => computeSettlement({ participants: P, contributions: c as never, expenses: e as never })

describe('settlement 입력 방어 (리뷰 #4)', () => {
  it('프로토타입 키 userId 거부', () => {
    expect(run([{ id: 'e', paidByUserId: 'toString', baseAmount: 10, poolCoveredAmount: 0, splits: [{ userId: 'u1', shareAmount: 10 }] }])).toThrow()
    expect(run([{ id: 'e', paidByUserId: 'u1', baseAmount: 10, poolCoveredAmount: 0, splits: [{ userId: 'constructor', shareAmount: 10 }] }])).toThrow()
  })
  it('누적 합이 안전 정수를 넘으면 throw', () => {
    const big = Number.MAX_SAFE_INTEGER - 1
    expect(run([
      { id: 'a', paidByUserId: 'u1', baseAmount: big, poolCoveredAmount: 0, splits: [{ userId: 'u2', shareAmount: big }] },
      { id: 'b', paidByUserId: 'u1', baseAmount: big, poolCoveredAmount: 0, splits: [{ userId: 'u2', shareAmount: big }] },
    ])).toThrow()
  })
  it('음수 금액·음수 분담 throw', () => {
    expect(run([{ id: 'e', paidByUserId: 'u1', baseAmount: -5, poolCoveredAmount: 0, splits: [] }])).toThrow()
    expect(run([], [{ userId: 'u1', baseAmount: -1 }])).toThrow()
  })
  it('공금 납입이 참가자 아닌 userId 면 throw', () => {
    expect(run([], [{ userId: 'zz', baseAmount: 5 }])).toThrow()
  })
  it('poolBalance 가 음수(공금보다 많이 차감)가 되면 throw', () => {
    expect(run([{ id: 'e', paidByUserId: 'u1', baseAmount: 100, poolCoveredAmount: 100, splits: [] }], [{ userId: 'u2', baseAmount: 50 }])).toThrow()
  })
})
