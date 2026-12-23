import { beforeEach, describe, expect, it, vi } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import type { Env } from '../src/server/db/client'
import { MAX_AUDIO_BYTES } from '../src/server/services/transcribe/types'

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

function makeAudioForm(bytes: Uint8Array, mimeType: string, fieldName = 'audio') {
  const form = new FormData()
  form.append(fieldName, new File([bytes], 'voice.webm', { type: mimeType }))
  return form
}

function reqTranscribe(path: string, body: FormData | string, sid?: string, extraHeaders?: Record<string, string>) {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method: 'POST',
      headers: {
        ...(sid ? { Cookie: `session=${sid}` } : {}),
        ...extraHeaders,
      },
      body,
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

describe('POST /api/v1/trips/:tripId/transcribe', () => {
  it('enforces authentication and trip edit permissions (401, 404, 403, 409)', async () => {
    const sample = new Uint8Array([1, 2, 3, 4])
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'))).status).toBe(401)
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-other')).status).toBe(404)
    expect((await reqTranscribe('/trips/missing/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')).status).toBe(404)
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-viewer')).status).toBe(403)
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-guest')).status).toBe(403)

    await query("UPDATE trips SET status='CANCELLED' WHERE id='trip'")
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')).status).toBe(409)
    expect(await env.DB.prepare('SELECT count(*) FROM parse_daily_usage').first('count(*)')).toBe(0)
  })

  it('rejects invalid formats, empty audio, multiple files, and >2MB payloads with 400/413 without consuming quota', async () => {
    const sample = new Uint8Array([1, 2, 3, 4])

    // Non-multipart JSON body -> 400
    expect(
      (await reqTranscribe('/trips/trip/transcribe', JSON.stringify({ audio: 'AAAA' }), 's-org', { 'Content-Type': 'application/json' })).status,
    ).toBe(400)

    // Unsupported MIME -> 400
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/mpeg'), 's-org')).status).toBe(400)
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'image/png'), 's-org')).status).toBe(400)

    // Wrong field name -> 400
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm', 'file'), 's-org')).status).toBe(400)

    // Multiple audio files -> 400
    const multiForm = new FormData()
    multiForm.append('audio', new File([sample], '1.webm', { type: 'audio/webm' }))
    multiForm.append('audio', new File([sample], '2.webm', { type: 'audio/webm' }))
    expect((await reqTranscribe('/trips/trip/transcribe', multiForm, 's-org')).status).toBe(400)

    // Empty 0-byte audio -> 400
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(new Uint8Array(0), 'audio/webm'), 's-org')).status).toBe(400)

    // Over 2MB -> 413
    const tooBig = new Uint8Array(MAX_AUDIO_BYTES + 1)
    expect((await reqTranscribe('/trips/trip/transcribe', makeAudioForm(tooBig, 'audio/webm'), 's-org')).status).toBe(413)

    expect(await env.DB.prepare('SELECT count(*) FROM parse_daily_usage').first('count(*)')).toBe(0)
  })

  it('works in mock mode for all 4 allowed audio MIME types and does not store audio or text in DB', async () => {
    const sample = new Uint8Array([10, 20, 30, 40])
    for (const mime of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg', 'audio/wav']) {
      const res = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, mime), 's-org')
      expect(res.status).toBe(200)
      const json = (await res.json()) as { text: string }
      expect(typeof json.text).toBe('string')
      expect(json.text.length).toBeGreaterThan(0)
    }

    expect(await env.DB.prepare('SELECT count(*) FROM parse_cache').first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT count FROM parse_daily_usage').first('count')).toBe(4)
  })

  it('shares the daily parse quota store (parse_daily_usage) and returns 429 when exceeded', async () => {
    env.PARSE_DAILY_LIMIT = '2'
    const sample = new Uint8Array([1, 2, 3, 4])

    // 1st call: transcribe -> succeeds (count = 1)
    const r1 = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')
    expect(r1.status).toBe(200)

    // 2nd call: parse -> succeeds (count = 2)
    const r2 = await app.request(
      'http://localhost/api/v1/trips/trip/parse',
      {
        method: 'POST',
        headers: { Cookie: 'session=s-org', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'text', text: '속초 중앙시장' }),
      },
      env,
    )
    expect(r2.status).toBe(200)

    // 3rd call: transcribe -> 429 QUOTA_EXCEEDED
    const r3 = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')
    expect(r3.status).toBe(429)
    expect((await r3.json()) as any).toMatchObject({ error: { code: 'QUOTA_EXCEEDED' } })
  })

  it('invokes Workers AI Whisper in live mode, supports model override, and returns 502 on AI failure without logging payload', async () => {
    env.PARSE_MODE = 'live'
    env.TRANSCRIBE_WORKERS_AI_MODEL = '@cf/openai/whisper-large-v3-turbo'

    const captured: Array<{ model: string; body: Record<string, unknown> }> = []
    env.AI = {
      run: async (model: string, body: Record<string, unknown>) => {
        captured.push({ model, body })
        return { text: '속초 바다뷰 펜션 체크인' }
      },
    } as unknown as Ai

    const sample = new Uint8Array([5, 6, 7, 8])
    const okRes = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toEqual({ text: '속초 바다뷰 펜션 체크인' })
    expect(captured).toHaveLength(1)
    expect(captured[0]!.model).toBe('@cf/openai/whisper-large-v3-turbo')
    expect(captured[0]!.body).toMatchObject({ language: 'ko', vad_filter: true })
    expect(typeof captured[0]!.body.audio).toBe('string')

    // Empty result returns empty string
    env.AI = {
      run: async () => ({ text: '' }),
    } as unknown as Ai
    const emptyRes = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')
    expect(emptyRes.status).toBe(200)
    expect(await emptyRes.json()).toEqual({ text: '' })

    // AI failure -> 502 without leaking sensitive audio/text
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      env.AI = {
        run: async () => {
          throw new Error('upstream workers ai error')
        },
      } as unknown as Ai
      const failRes = await reqTranscribe('/trips/trip/transcribe', makeAudioForm(sample, 'audio/webm'), 's-org')
      expect(failRes.status).toBe(502)
      expect((await failRes.json()) as any).toMatchObject({ error: { code: 'TRANSCRIBE_FAILED' } })
      expect(logSpy).not.toHaveBeenCalled()
      expect(errSpy).not.toHaveBeenCalled()
    } finally {
      logSpy.mockRestore()
      errSpy.mockRestore()
    }
  })

  it('privacy policy reflects live Cloudflare Workers AI parsing and non-stored Whisper transcription', () => {
    const html = readFileSync(resolve(process.cwd(), 'public', 'privacy.html'), 'utf8')
    expect(html).toContain('Cloudflare Workers AI')
    expect(html).not.toContain('AI 일정 파싱 (현재 mock 모드)')
    expect(html).toContain('음성은 받아쓰기를 위해 Cloudflare AI 로 처리하며 저장하지 않습니다.')
  })
})
