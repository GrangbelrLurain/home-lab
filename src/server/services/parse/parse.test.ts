import { describe, it, expect, vi } from 'vitest'
import { parseInputWith } from './parse'
import type { ParseGuard, ParseProvider, ParseInput, Candidate } from './types'
import { MAX_TEXT_LENGTH } from './types'

const text = (t: string): ParseInput => ({ type: 'text', text: t, today: '2026-12-19', timezone: 'Asia/Seoul' })
const image = (): ParseInput => ({ type: 'image', mimeType: 'image/jpeg', base64: 'AAAA', today: '2026-12-19', timezone: 'Asia/Seoul' })
const good = { candidates: [{ kind: 'itinerary', title: '속초 중앙시장', date: '2026-12-24', startTime: '10:00', placeName: null, memo: null }] }

function provider(name: string, run: ParseProvider['run'], supports = { text: true, image: true }): ParseProvider {
  return { name, supports, run: vi.fn(run) }
}
function memGuard(limit = 100): ParseGuard & { cache: Map<string, Candidate[]>; used: number } {
  const g = { cache: new Map<string, Candidate[]>(), used: 0,
    async checkAndConsume() { if (g.used >= limit) return false; g.used++; return true },
    async getCache(h: string) { return g.cache.get(h) ?? null },
    async setCache(h: string, c: Candidate[]) { g.cache.set(h, c) } }
  return g
}

describe('parseInputWith', () => {
  it('returns validated candidates from the first provider', async () => {
    const p = provider('a', async () => ({ raw: good }))
    const r = await parseInputWith({ providers: [p], guard: memGuard() }, 'f1', text('24일 10시 속초 중앙시장'))
    expect(r).toMatchObject({ ok: true, provider: 'a', cached: false })
    expect(r.ok && r.candidates).toHaveLength(1)
  })
  it('falls back when the first provider throws', async () => {
    const a = provider('a', async () => { throw new Error('boom') })
    const b = provider('b', async () => ({ raw: good }))
    const r = await parseInputWith({ providers: [a, b], guard: memGuard() }, 'f1', text('x'))
    expect(r).toMatchObject({ ok: true, provider: 'b' })
  })
  it('falls back when output fails schema validation', async () => {
    const a = provider('a', async () => ({ raw: { candidates: [{ kind: 'expense', title: 'x', amount: -5, currency: 'KRW', date: null }] } }))
    const b = provider('b', async () => ({ raw: good }))
    const r = await parseInputWith({ providers: [a, b], guard: memGuard() }, 'f1', text('x'))
    expect(r).toMatchObject({ ok: true, provider: 'b' })
  })
  it('normalizes non-strict model outputs before Zod validation so valid items do not fail', async () => {
    const a = provider('a', async () => ({
      raw: {
        candidates: [
          {
            kind: 'booking',
            title: '바다뷰펜션',
            date: '2026-12-27T15:00:00',
            startTime: '2026-12-27 15:00',
            confirmationNo: 'null',
            amount: 0,
            currency: 'null',
            memo: null,
          },
          {
            kind: 'expense',
            title: '무료',
            amount: 0,
            currency: 'KRW',
            date: '2026-12-27',
          },
        ],
      },
    }))
    const r = await parseInputWith({ providers: [a], guard: memGuard() }, 'f1', text('펜션 예약'))
    expect(r).toEqual({
      ok: true,
      provider: 'a',
      cached: false,
      candidates: [
        {
          kind: 'booking',
          title: '바다뷰펜션',
          date: '2026-12-27',
          startTime: '15:00',
          confirmationNo: null,
          amount: null,
          currency: null,
          memo: null,
        },
      ],
    })
  })
  it('skips providers that do not support the input type without calling them', async () => {
    const a = provider('a', async () => ({ raw: good }), { text: true, image: false })
    const b = provider('b', async () => ({ raw: good }))
    const r = await parseInputWith({ providers: [a, b], guard: memGuard() }, 'f1', image())
    expect(a.run).not.toHaveBeenCalled()
    expect(r).toMatchObject({ ok: true, provider: 'b' })
  })
  it('reports every attempt when all providers fail', async () => {
    const a = provider('a', async () => { throw new Error('x') })
    const b = provider('b', async () => ({ raw: { nope: 1 } }))
    const r = await parseInputWith({ providers: [a, b], guard: memGuard() }, 'f1', text('x'))
    expect(r).toEqual({ ok: false, error: 'ALL_PROVIDERS_FAILED', attempts: [
      { provider: 'a', reason: 'ERROR' }, { provider: 'b', reason: 'INVALID_OUTPUT' }] })
  })
  it('fails with UNSUPPORTED_INPUT when no provider supports the input', async () => {
    const a = provider('a', async () => ({ raw: good }), { text: true, image: false })
    const r = await parseInputWith({ providers: [a], guard: memGuard() }, 'f1', image())
    expect(r).toMatchObject({ ok: false, error: 'UNSUPPORTED_INPUT' })
  })
  it('rejects oversized text before calling any provider or consuming quota', async () => {
    const a = provider('a', async () => ({ raw: good }))
    const g = memGuard()
    const r = await parseInputWith({ providers: [a], guard: g }, 'f1', text('가'.repeat(MAX_TEXT_LENGTH + 1)))
    expect(r).toMatchObject({ ok: false, error: 'INPUT_TOO_LARGE' })
    expect(a.run).not.toHaveBeenCalled()
    expect(g.used).toBe(0)
  })
  it('enforces the daily quota', async () => {
    const a = provider('a', async () => ({ raw: good }))
    const g = memGuard(1)
    expect(await parseInputWith({ providers: [a], guard: g }, 'f1', text('one'))).toMatchObject({ ok: true })
    expect(await parseInputWith({ providers: [a], guard: g }, 'f1', text('two'))).toMatchObject({ ok: false, error: 'QUOTA_EXCEEDED' })
  })
  it('serves identical input from cache without a provider call or quota use', async () => {
    const a = provider('a', async () => ({ raw: good }))
    const g = memGuard()
    await parseInputWith({ providers: [a], guard: g }, 'f1', text('same'))
    const r = await parseInputWith({ providers: [a], guard: g }, 'f1', text('same'))
    expect(r).toMatchObject({ ok: true, cached: true })
    expect(a.run).toHaveBeenCalledTimes(1)
    expect(g.used).toBe(1)
  })
  it('does not cache failures', async () => {
    const a = provider('a', async () => { throw new Error('x') })
    const g = memGuard()
    await parseInputWith({ providers: [a], guard: g }, 'f1', text('x'))
    expect(g.cache.size).toBe(0)
  })
  it('does not share cache across families', async () => {
    const a = provider('a', async () => ({ raw: good }))
    const g = memGuard()
    await parseInputWith({ providers: [a], guard: g }, 'f1', text('same'))
    const r = await parseInputWith({ providers: [a], guard: g }, 'f2', text('same'))
    expect(r).toMatchObject({ ok: true, cached: false })
  })
  it('never leaks raw model output or input text in failure results', async () => {
    const a = provider('a', async () => ({ raw: { secret: 'RESERVATION-9999' } }))
    const r = await parseInputWith({ providers: [a], guard: memGuard() }, 'f1', text('홍길동 예약번호 RESERVATION-9999'))
    expect(JSON.stringify(r)).not.toContain('RESERVATION-9999')
  })

  it('includes trip period, destination, and title in cache key so edits or different trips do not reuse stale results', async () => {
    const a = provider('a', async () => ({ raw: good }))
    const g = memGuard()
    const baseTrip = { title: '2027 속초 여행', destination: '속초', startDate: '2026-12-26', endDate: '2026-12-30' }

    const r1 = await parseInputWith({ providers: [a], guard: g }, 'f1', {
      ...text('첫날 원주 이동'),
      trip: baseTrip,
    })
    expect(r1).toMatchObject({ ok: true, cached: false })

    // Same trip context -> cache hit
    const r2 = await parseInputWith({ providers: [a], guard: g }, 'f1', {
      ...text('첫날 원주 이동'),
      trip: { ...baseTrip },
    })
    expect(r2).toMatchObject({ ok: true, cached: true })

    // Changed startDate/endDate -> cache miss
    const r3 = await parseInputWith({ providers: [a], guard: g }, 'f1', {
      ...text('첫날 원주 이동'),
      trip: { ...baseTrip, startDate: '2026-12-27', endDate: '2026-12-31' },
    })
    expect(r3).toMatchObject({ ok: true, cached: false })

    // Changed destination (and null vs string) -> cache miss
    const r4 = await parseInputWith({ providers: [a], guard: g }, 'f1', {
      ...text('첫날 원주 이동'),
      trip: { ...baseTrip, destination: null },
    })
    expect(r4).toMatchObject({ ok: true, cached: false })

    // Changed title -> cache miss
    const r5 = await parseInputWith({ providers: [a], guard: g }, 'f1', {
      ...text('첫날 원주 이동'),
      trip: { ...baseTrip, title: '다른 여행' },
    })
    expect(r5).toMatchObject({ ok: true, cached: false })

    expect(a.run).toHaveBeenCalledTimes(4)
  })

  it('enforces a shared timeoutMs deadline across the entire provider chain', async () => {
    const slow = provider('slow', async (_input, signal) => {
      return await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted by shared deadline')), { once: true })
      })
    })
    const fallback = provider('fallback', async () => ({ raw: good }))

    const t0 = performance.now()
    const res = await parseInputWith(
      { providers: [slow, fallback], guard: memGuard(), timeoutMs: 25 },
      'f1',
      text('긴 일정'),
    )
    const elapsed = performance.now() - t0

    expect(res).toEqual({
      ok: false,
      error: 'ALL_PROVIDERS_FAILED',
      attempts: [
        { provider: 'slow', reason: 'ERROR' },
        { provider: 'fallback', reason: 'ERROR' },
      ],
    })
    expect(slow.run).toHaveBeenCalledTimes(1)
    expect(fallback.run).not.toHaveBeenCalled()
    expect(elapsed).toBeLessThan(200)

    const fastFail = provider('fast', async () => {
      throw new Error('fast 500')
    })
    const recovered = await parseInputWith(
      { providers: [fastFail, fallback], guard: memGuard(), timeoutMs: 200 },
      'f1',
      text('빠른 폴백'),
    )
    expect(recovered).toMatchObject({ ok: true, provider: 'fallback' })
    expect(fallback.run).toHaveBeenCalledTimes(1)
  })
})
