import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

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

function req(path: string, body: unknown, sid?: string) {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method: 'POST',
      headers: {
        ...(sid ? { Cookie: `session=${sid}` } : {}),
        'Content-Type': 'application/json',
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env,
  )
}

beforeEach(async () => {
  const SQL = await initSqlJs()
  const raw = new SQL.Database()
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

describe('POST /api/v1/trips/:tripId/parse cross-review regressions', () => {
  it('(1) checks permissions before bodyLimit/validateJson and rejects >2.2MB bodies with 413', async () => {
    const huge = JSON.stringify({ type: 'text', text: 'a'.repeat(2_400_000) })
    expect((await req('/trips/trip/parse', huge, 's-other')).status).toBe(404)
    expect((await req('/trips/trip/parse', huge, 's-guest')).status).toBe(403)
    expect((await req('/trips/trip/parse', huge, 's-viewer')).status).toBe(403)
    expect((await req('/trips/trip/parse', huge, 's-org')).status).toBe(413)
  })

  it('(2, 5) returns 503 CONFIG when PARSE_CHAIN is missing/empty or emptied by PARSE_ALLOW_EXTERNAL=false', async () => {
    env.PARSE_MODE = undefined
    env.PARSE_CHAIN = undefined
    const unsetRes = await req('/trips/trip/parse', { type: 'text', text: '일정' }, 's-org')
    expect(unsetRes.status).toBe(503)
    expect((await unsetRes.json()) as any).toMatchObject({ error: { code: 'CONFIG' } })

    env.PARSE_CHAIN = ''
    const emptyRes = await req('/trips/trip/parse', { type: 'text', text: '일정' }, 's-org')
    expect(emptyRes.status).toBe(503)

    env.PARSE_CHAIN = 'openrouter'
    env.PARSE_ALLOW_EXTERNAL = 'false'
    const disabledRes = await req('/trips/trip/parse', { type: 'text', text: '일정' }, 's-org')
    expect(disabledRes.status).toBe(503)
    expect((await disabledRes.json()) as any).toMatchObject({ error: { code: 'CONFIG' } })
  })

  it('(3) blocks CANCELLED trips with 409 without consuming quota', async () => {
    await query("UPDATE trips SET status='CANCELLED' WHERE id='trip'")
    const res = await req('/trips/trip/parse', { type: 'text', text: '속초 여행' }, 's-org')
    expect(res.status).toBe(409)
    expect(await env.DB.prepare('SELECT count(*) FROM parse_daily_usage').first('count(*)')).toBe(0)
  })

  it('(4) rejects invalid base64 and data: URLs with 400 without consuming quota', async () => {
    const dataPrefix = await req(
      '/trips/trip/parse',
      { type: 'image', mimeType: 'image/png', base64: 'data:image/png;base64,AAAA' },
      's-org',
    )
    expect(dataPrefix.status).toBe(400)

    const badChars = await req(
      '/trips/trip/parse',
      { type: 'image', mimeType: 'image/png', base64: 'not*valid*b64' },
      's-org',
    )
    expect(badChars.status).toBe(400)
    expect(await env.DB.prepare('SELECT count(*) FROM parse_daily_usage').first('count(*)')).toBe(0)
  })

  it('(9) covers 401 unauthenticated, 404 non-existent trip, and valid image parsing', async () => {
    expect((await req('/trips/trip/parse', { type: 'text', text: 'hi' })).status).toBe(401)
    expect((await req('/trips/missing-trip/parse', { type: 'text', text: 'hi' }, 's-org')).status).toBe(404)

    const imgRes = await req(
      '/trips/trip/parse',
      { type: 'image', mimeType: 'image/jpeg', base64: 'AAAA' },
      's-org',
    )
    expect(imgRes.status).toBe(200)
    const json = (await imgRes.json()) as any
    expect(json.provider).toBe('mock')
    expect(json.candidates[0].kind).toBe('booking')
  })
})
