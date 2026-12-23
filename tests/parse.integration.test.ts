import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'
import { MAX_TEXT_LENGTH } from '../src/server/services/parse/types'

class LocalD1 {
  constructor(
    private SQL: SqlJsStatic,
    private raw: SqlDatabase,
  ) {}
  prepare(query: string) {
    return this.bind(query, [])
  }
  private bind(query: string, params: unknown[]) {
    const raw = this.raw
    const exec = <T>(fn: (st: Statement) => T) => {
      const st = raw.prepare(query)
      try {
        st.bind(params as (string | number | null | Uint8Array | boolean)[])
        return fn(st)
      } finally {
        st.free()
      }
    }
    const collect = () =>
      exec((st) => {
        const out: Record<string, unknown>[] = []
        while (st.step()) out.push(st.getAsObject())
        return out
      })
    return {
      bind: (...p: unknown[]) => this.bind(query, p),
      all: async () => ({
        results: collect(),
        success: true,
        meta: { changes: raw.getRowsModified(), duration: 0 },
      }),
      first: async (col?: string) => {
        const row = collect()[0]
        return col ? (row?.[col] ?? null) : (row ?? null)
      },
      run: async () => {
        exec((st) => {
          while (st.step()) {}
        })
        return {
          success: true,
          meta: {
            changes: raw.getRowsModified(),
            last_row_id: raw.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0,
            duration: 0,
          },
        }
      },
      raw: async () =>
        exec((st) => {
          const rows: unknown[][] = []
          while (st.step()) rows.push(st.get())
          return rows
        }),
    }
  }
  async batch(statements: any[]) {
    this.raw.exec('BEGIN')
    try {
      const result = []
      for (const st of statements) result.push(await st.run())
      this.raw.exec('COMMIT')
      return result
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    }
  }
  exec(sql: string) {
    this.raw.exec(sql)
    return { count: 0, duration: 0 }
  }
}

let env: Env
let raw: SqlDatabase
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function user(uid: string) {
  await query(
    'INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)',
    uid,
    `google-${uid}`,
    `${uid}@example.com`,
    uid,
    stamp,
  )
  await query(
    'INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)',
    `s-${uid}`,
    uid,
    expiry,
    stamp,
  )
}

function req(path: string, body: unknown, sid = 's-org') {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method: 'POST',
      headers: {
        Cookie: `session=${sid}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    env,
  )
}

beforeEach(async () => {
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  const d1 = new LocalD1(SQL, raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0012_trip_kind_tools.sql', '0005_parse.sql']) {
    d1.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = {
    DB: d1 as unknown as D1Database,
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test',
    SESSION_SECRET: 'test',
    PARSE_MODE: 'mock',
  }
  await user('org')
  await user('viewer')
  await user('guest')
  await user('other')
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)", stamp)
  await query(
    "INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip','f','Trip','2026-12-19','2026-12-23','KRW','{}','PLANNING','org',?,?,1)",
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-org','trip','org','f','ORGANIZER',?,1),('p-v','trip','viewer',NULL,'VIEWER',?,1),('p-g','trip','guest',NULL,'GUEST',?,1)",
    stamp,
    stamp,
    stamp,
  )
})

describe('POST /api/v1/trips/:tripId/parse', () => {
  it('returns 403 for non-members, VIEWER, and GUEST', async () => {
    const body = { type: 'text', text: '내일 오후 3시 속초 중앙시장' }
    expect((await req('/trips/trip/parse', body, 's-other')).status).toBe(404)
    expect((await req('/trips/trip/parse', body, 's-viewer')).status).toBe(403)
    expect((await req('/trips/trip/parse', body, 's-guest')).status).toBe(403)
  })

  it('works in mock mode, caches results, and does not persist candidates or raw input to DB', async () => {
    const secretText = '민감한 예약 메모 12345원'
    const first = await req('/trips/trip/parse', { type: 'text', text: secretText })
    expect(first.status).toBe(200)
    const firstJson = (await first.json()) as any
    expect(firstJson.provider).toBe('mock')
    expect(firstJson.cached).toBe(false)
    expect(firstJson.candidates).toHaveLength(1)

    const second = await req('/trips/trip/parse', { type: 'text', text: secretText })
    expect(second.status).toBe(200)
    const secondJson = (await second.json()) as any
    expect(secondJson.cached).toBe(true)
    expect(secondJson.candidates).toEqual(firstJson.candidates)

    expect(await env.DB.prepare('SELECT count(*) FROM trip_itinerary_items').first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_bookings').first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT count(*) FROM trip_expenses').first('count(*)')).toBe(0)

    const cacheRow = await env.DB.prepare('SELECT candidates_json FROM parse_cache LIMIT 1').first<{ candidates_json: string }>()
    expect(cacheRow?.candidates_json).toBeTruthy()
    const usageCount = await env.DB.prepare('SELECT count FROM parse_daily_usage').first('count')
    expect(usageCount).toBe(1)
  })

  it('returns 429 when daily quota is exceeded', async () => {
    env.PARSE_DAILY_LIMIT = '1'
    const r1 = await req('/trips/trip/parse', { type: 'text', text: '첫번째 일정' })
    expect(r1.status).toBe(200)

    const r2 = await req('/trips/trip/parse', { type: 'text', text: '두번째 일정' })
    expect(r2.status).toBe(429)
    expect((await r2.json()) as any).toMatchObject({ error: { code: 'QUOTA_EXCEEDED' } })
  })

  it('returns 4xx (413) when input exceeds max size', async () => {
    const r = await req('/trips/trip/parse', { type: 'text', text: '가'.repeat(MAX_TEXT_LENGTH + 1) })
    expect(r.status).toBe(413)
    expect((await r.json()) as any).toMatchObject({ error: { code: 'INPUT_TOO_LARGE' } })
  })

  it('populates trip context only from DB, omits participant PII, ignores client trip overrides, and invalidates cache on trip edit', async () => {
    await query(
      "UPDATE trips SET title='2027 속초 여행', destination='속초', start_date='2026-12-26', end_date='2026-12-30' WHERE id='trip'",
    )
    await query("UPDATE users SET name='홍길동비밀이름' WHERE id='org'")

    const capturedSystemPrompts: string[] = []
    const capturedUserContents: unknown[] = []
    env.PARSE_MODE = 'live'
    env.PARSE_CHAIN = 'workers-ai'
    env.PARSE_WORKERS_AI_MODEL = '@cf/test/model'
    env.AI = {
      run: async (_model: string, body: { messages: { role: string; content: unknown }[] }) => {
        capturedSystemPrompts.push(String(body.messages[0]!.content))
        capturedUserContents.push(body.messages[1]!.content)
        return {
          response: JSON.stringify({
            candidates: [{ kind: 'itinerary', title: '원주 이동', date: '2026-12-26', startTime: null, placeName: '원주', memo: null }],
          }),
        }
      },
    } as unknown as Ai

    const first = await req('/trips/trip/parse', {
      type: 'text',
      text: '첫날 원주 이동',
      today: '2099-01-01',
      trip: { title: '클라이언트위조', destination: '부산', startDate: '2099-01-01', endDate: '2099-01-05' },
    })
    expect(first.status).toBe(200)
    expect((await first.json()) as any).toMatchObject({ cached: false })
    expect(capturedSystemPrompts).toHaveLength(1)
    expect(capturedSystemPrompts[0]).toContain('1일차(첫날): 2026-12-26(토)')
    expect(capturedSystemPrompts[0]).toContain('5일차(마지막 날): 2026-12-30(수)')
    expect(capturedSystemPrompts[0]).not.toContain('2027 속초 여행')
    expect(capturedSystemPrompts[0]).not.toContain('속초')
    expect(capturedSystemPrompts[0]).not.toContain('클라이언트위조')
    expect(capturedSystemPrompts[0]).not.toContain('2099-01-01')
    expect(capturedSystemPrompts[0]).not.toContain('홍길동비밀이름')

    expect(String(capturedUserContents[0])).toContain('2027 속초 여행')
    expect(String(capturedUserContents[0])).toContain('속초')
    expect(String(capturedUserContents[0])).not.toContain('클라이언트위조')
    expect(String(capturedUserContents[0])).not.toContain('홍길동비밀이름')

    // Patch trip dates via API -> same input text must miss cache and receive updated schedule
    const patchRes = await app.request(
      'http://localhost/api/v1/trips/trip',
      {
        method: 'PATCH',
        headers: { Cookie: 'session=s-org', 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 1, startDate: '2026-12-27', endDate: '2026-12-31' }),
      },
      env,
    )
    expect(patchRes.status).toBe(200)

    const afterPatch = await req('/trips/trip/parse', { type: 'text', text: '첫날 원주 이동' })
    expect(afterPatch.status).toBe(200)
    expect((await afterPatch.json()) as any).toMatchObject({ cached: false })
    expect(capturedSystemPrompts).toHaveLength(2)
    expect(capturedSystemPrompts[1]).toContain('1일차(첫날): 2026-12-27(일)')
  })
})
