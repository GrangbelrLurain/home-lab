import { describe, expect, it, vi } from 'vitest'
import initSqlJs from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Env } from '../../db/client'
import { createParseDeps } from './factory'
import { D1ParseGuard } from './guard'
import { WorkersAiParseProvider } from './providers/workers-ai'
import { parseOutput } from './types'

const baseEnv = (): Env => ({
  DB: {} as D1Database,
  GOOGLE_CLIENT_ID: 'test',
  GOOGLE_CLIENT_SECRET: 'test',
  SESSION_SECRET: 'test',
})

describe('cross-review regression unit tests', () => {
  it('(2) fails closed when PARSE_CHAIN is unset or empty and PARSE_MODE is not mock', () => {
    expect(() => createParseDeps({ ...baseEnv() })).toThrow()
    expect(() => createParseDeps({ ...baseEnv(), PARSE_CHAIN: '' })).toThrow()
    expect(() => createParseDeps({ ...baseEnv(), PARSE_CHAIN: '   ' })).toThrow()
  })

  it('(5) throws config error when PARSE_ALLOW_EXTERNAL=false leaves no providers', () => {
    expect(() =>
      createParseDeps({
        ...baseEnv(),
        PARSE_CHAIN: 'openrouter',
        PARSE_ALLOW_EXTERNAL: 'false',
      }),
    ).toThrow()
  })

  it('(7) rejects PARSE_TIMEOUT_MS=0 or negative values', () => {
    expect(() =>
      createParseDeps({
        ...baseEnv(),
        PARSE_MODE: 'mock',
        PARSE_TIMEOUT_MS: '0',
      }),
    ).toThrow()
    expect(() =>
      createParseDeps({
        ...baseEnv(),
        PARSE_MODE: 'mock',
        PARSE_TIMEOUT_MS: '-100',
      }),
    ).toThrow()
  })

  it('(7) WorkersAiParseProvider handles timeout without unhandled rejection and falls back when json_schema is unsupported', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)

    try {
      const slowAi = {
        run: vi.fn(
          () =>
            new Promise((_resolve, reject) => {
              setTimeout(() => reject(new Error('late failure after abort')), 30)
            }),
        ),
      } as unknown as Ai

      const p = new WorkersAiParseProvider({ ai: slowAi, model: '@cf/test/model', timeoutMs: 5 })
      await expect(
        p.run({ type: 'text', text: '테스트', today: '2026-12-19', timezone: 'Asia/Seoul' }),
      ).rejects.toThrow(/aborted/i)

      await new Promise((r) => setTimeout(r, 50))
      expect(unhandled).toHaveLength(0)
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }

    const fallbackAi = {
      run: vi
        .fn()
        .mockRejectedValueOnce(new Error('response_format unsupported'))
        .mockResolvedValueOnce({
          response: JSON.stringify({
            candidates: [{ kind: 'itinerary', title: '속초 해변', date: '2026-12-20', startTime: null, placeName: null, memo: null }],
          }),
        }),
    } as unknown as Ai

    const fallbackProvider = new WorkersAiParseProvider({ ai: fallbackAi, model: '@cf/test/model' })
    const res = await fallbackProvider.run({
      type: 'text',
      text: '내일 속초 해변',
      today: '2026-12-19',
      timezone: 'Asia/Seoul',
    })
    expect(parseOutput.safeParse(res.raw).success).toBe(true)
  })

  it('(9) D1ParseGuard.getCache respects 24h TTL expiry boundary', async () => {
    const SQL = await initSqlJs()
    const raw = new SQL.Database()
    raw.exec(readFileSync(resolve(process.cwd(), 'migrations', '0005_parse.sql'), 'utf8'))

    const fakeD1 = {
      prepare(query: string) {
        const bind = (params: unknown[]) => ({
          bind: (...p: unknown[]) => bind(p),
          first: async (col?: string) => {
            const st = raw.prepare(query)
            try {
              st.bind(params as any)
              if (!st.step()) return null
              const row = st.getAsObject()
              return col ? row[col] ?? null : row
            } finally {
              st.free()
            }
          },
          run: async () => {
            const st = raw.prepare(query)
            try {
              st.bind(params as any)
              while (st.step()) {}
              return { success: true, meta: { changes: raw.getRowsModified() } }
            } finally {
              st.free()
            }
          },
        })
        return bind([])
      },
    } as unknown as D1Database

    let current = new Date('2026-12-19T00:00:00.000Z')
    const guard = new D1ParseGuard(fakeD1, 30, () => current)
    await guard.setCache('h1', [
      { kind: 'itinerary', title: '카페', date: '2026-12-19', startTime: null, placeName: null, memo: null },
    ])

    current = new Date('2026-12-19T23:59:59.999Z')
    expect(await guard.getCache('h1')).toHaveLength(1)

    current = new Date('2026-12-20T00:00:00.000Z')
    expect(await guard.getCache('h1')).toBeNull()
  })
})
