import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type Statement } from 'sql.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { deleteExpiredParseCache } from '../src/server/services/parse/cache-cleanup'

class LocalD1 {
  constructor(private readonly raw: SqlDatabase) {}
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
      all: async () => ({ results: collect(), success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }),
      first: async (col?: string) => {
        const row = collect()[0]
        return col ? (row?.[col] ?? null) : (row ?? null)
      },
      run: async () => {
        exec((st) => {
          while (st.step()) {}
        })
        return { success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }
      },
    }
  }
  exec(sql: string) {
    this.raw.exec(sql)
    return { count: 0, duration: 0 }
  }
}

let db: D1Database
const now = new Date('2026-12-21T00:00:00.000Z')
const createdAt = '2026-12-19T00:00:00.000Z'

async function seedCache(hash: string, expiresAt: string) {
  await db
    .prepare('INSERT INTO parse_cache(hash, candidates_json, expires_at, created_at) VALUES(?,?,?,?)')
    .bind(hash, '[]', expiresAt, createdAt)
    .run()
}

async function remainingHashes(): Promise<string[]> {
  const { results } = await db.prepare('SELECT hash FROM parse_cache ORDER BY hash ASC').all<{ hash: string }>()
  return results.map((row) => row.hash)
}

beforeEach(async () => {
  const SQL = await initSqlJs()
  const raw = new SQL.Database()
  const d1 = new LocalD1(raw)
  d1.exec(readFileSync(resolve(process.cwd(), 'migrations', '0005_parse.sql'), 'utf8'))
  db = d1 as unknown as D1Database
})

describe('deleteExpiredParseCache', () => {
  it('deletes only expired rows (including the expiry boundary) and keeps unexpired rows', async () => {
    await seedCache('expired-old', '2026-12-20T00:00:00.000Z')
    await seedCache('expired-at-now', now.toISOString())
    await seedCache('fresh', '2026-12-22T00:00:00.000Z')

    const deleted = await deleteExpiredParseCache(db, now)

    expect(deleted).toBe(2)
    expect(await remainingHashes()).toEqual(['fresh'])
  })

  it('deletes at most the given number of expired rows per run', async () => {
    await seedCache('expired-1', '2026-12-18T00:00:00.000Z')
    await seedCache('expired-2', '2026-12-19T00:00:00.000Z')
    await seedCache('expired-3', '2026-12-20T00:00:00.000Z')
    await seedCache('fresh', '2026-12-22T00:00:00.000Z')

    expect(await deleteExpiredParseCache(db, now, 2)).toBe(2)
    expect(await remainingHashes()).toEqual(['expired-3', 'fresh'])

    expect(await deleteExpiredParseCache(db, now, 2)).toBe(1)
    expect(await remainingHashes()).toEqual(['fresh'])
  })
})
