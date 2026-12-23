import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../db/client'
import { createParseDeps } from './factory'
import { parseInputWith } from './parse'
import { MockParseProvider } from './providers/mock'
import { OpenRouterParseProvider } from './providers/openrouter'
import { WorkersAiParseProvider } from './providers/workers-ai'
import type { Candidate, ParseGuard } from './types'

const baseEnv = (): Env => ({
  DB: {} as D1Database,
  GOOGLE_CLIENT_ID: 'test',
  GOOGLE_CLIENT_SECRET: 'test',
  SESSION_SECRET: 'test',
})

function memGuard(): ParseGuard {
  const cache = new Map<string, Candidate[]>()
  return {
    async checkAndConsume() {
      return true
    },
    async getCache(h: string) {
      return cache.get(h) ?? null
    },
    async setCache(h: string, c: Candidate[]) {
      cache.set(h, c)
    },
  }
}

describe('OpenRouter ZDR option and Workers AI 403/429 error classification', () => {
  it('includes provider: { zdr: true, require_parameters: true } by default', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body.provider).toEqual({ zdr: true, require_parameters: true })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ candidates: [] }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const provider = new OpenRouterParseProvider({
      apiKey: 'sk-test',
      textModel: 'test/model',
      fetch: fetchMock as unknown as typeof fetch,
    })
    const res = await parseInputWith({ providers: [provider], guard: memGuard() }, 'f1', {
      type: 'text',
      text: '테스트',
      today: '2026-12-19',
      timezone: 'Asia/Seoul',
    })
    expect(res).toMatchObject({ ok: true, provider: 'openrouter' })
  })

  it('omits provider ZDR only when PARSE_OPENROUTER_ZDR=false', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body.provider).toBeUndefined()
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ candidates: [] }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const deps = createParseDeps(
      {
        ...baseEnv(),
        PARSE_CHAIN: 'openrouter',
        OPENROUTER_API_KEY: 'sk-test',
        PARSE_OPENROUTER_MODEL: 'test/model',
        PARSE_OPENROUTER_ZDR: 'false',
      },
      'text',
      fetchMock as unknown as typeof fetch,
    )
    const res = await parseInputWith({ providers: deps.providers, guard: memGuard() }, 'f1', {
      type: 'text',
      text: '테스트',
      today: '2026-12-19',
      timezone: 'Asia/Seoul',
    })
    expect(res).toMatchObject({ ok: true, provider: 'openrouter' })
  })

  it('classifies Workers AI 429 and 403 as ERROR and falls back to next provider', async () => {
    for (const status of [429, 403] as const) {
      const run = vi.fn(async () => {
        throw Object.assign(new Error(`HTTP ${status}`), { status })
      })
      const workers = new WorkersAiParseProvider({ ai: { run } as unknown as Ai, model: '@cf/test/model' })

      const withFallback = await parseInputWith(
        { providers: [workers, new MockParseProvider()], guard: memGuard() },
        'f1',
        { type: 'text', text: `일정 ${status}`, today: '2026-12-19', timezone: 'Asia/Seoul' },
      )
      expect(run).toHaveBeenCalledTimes(1)
      expect(withFallback).toMatchObject({ ok: true, provider: 'mock' })

      const withoutFallback = await parseInputWith({ providers: [workers], guard: memGuard() }, 'f1', {
        type: 'text',
        text: `단독 ${status}`,
        today: '2026-12-19',
        timezone: 'Asia/Seoul',
      })
      expect(withoutFallback).toEqual({
        ok: false,
        error: 'ALL_PROVIDERS_FAILED',
        attempts: [{ provider: 'workers-ai', reason: 'ERROR' }],
      })
    }
  })
})
