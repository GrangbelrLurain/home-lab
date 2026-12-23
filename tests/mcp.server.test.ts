import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import worker from '../src/worker'
import { db, type Env } from '../src/server/db/client'
import { generateApiKey } from '../src/server/services/trip-api-keys/crypto'
import {
  checkRateLimit,
  issueApiKey,
  revokeApiKey,
  type IssuedApiKey,
} from '../src/server/services/trip-api-keys/service'
import mcpApp, { createMcpApp } from '../src/server/mcp/app'

class LocalD1 {
  private batchQueue: Promise<void> = Promise.resolve()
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
  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    const previous = this.batchQueue
    let release!: () => void
    this.batchQueue = new Promise<void>((resolveBatch) => {
      release = resolveBatch
    })
    await previous
    this.raw.exec('BEGIN')
    try {
      const result = []
      for (const st of statements) result.push(await st.run())
      this.raw.exec('COMMIT')
      return result
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    } finally {
      release()
    }
  }
  exec(sql: string) {
    this.raw.exec(sql)
    return { count: 0, duration: 0 }
  }
}

let env: Env
let raw: SqlDatabase
let readKey: IssuedApiKey
let writeKey: IssuedApiKey
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const database = () => db(env)

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function seedUser(uid: string, name: string) {
  await query(
    'INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)',
    uid,
    `google-${uid}`,
    `${uid}@example.com`,
    name,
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

async function seedTrip(tripId: string, title: string, rates: string) {
  await query(
    "INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES(?,'f',?,'2026-12-19','2026-12-23','KRW',?,'PLANNING','org',?,?,1)",
    tripId,
    title,
    rates,
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)",
    `p-org-${tripId}`,
    tripId,
    'org',
    'f',
    'ORGANIZER',
    stamp,
  )
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  const local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0012_trip_kind_tools.sql', '0006_trip_api_keys.sql']) {
    local.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = {
    DB: local as unknown as D1Database,
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test',
    SESSION_SECRET: 'test',
    PUSH_MODE: 'mock',
  }
  await query(
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)",
    stamp,
  )
  await seedUser('org', 'Org Name')
  await seedUser('member', 'Member Name')
  await seedUser('other', 'Other Name')
  await seedTrip('trip', 'Main Trip', '{"USD":1300}')
  await seedTrip('trip2', 'Second Trip', '{}')
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-member','trip','member','f','MEMBER',?,1)",
    stamp,
  )
  readKey = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'read', scope: 'READ' })
  writeKey = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'write', scope: 'WRITE' })
})

interface RpcOpts {
  authHeader?: string | null
  app?: ReturnType<typeof createMcpApp>
}

let seq = 0
async function rpc(body: unknown, opts: RpcOpts = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  const authHeader = opts.authHeader === undefined ? `Bearer ${writeKey.rawKey}` : opts.authHeader
  if (authHeader !== null) headers.Authorization = authHeader
  const targetApp = opts.app ?? mcpApp
  return targetApp.request(
    'http://localhost/mcp',
    { method: 'POST', headers, body: JSON.stringify(body) },
    env,
  )
}

async function callTool(name: string, args: Record<string, unknown> = {}, opts: RpcOpts = {}) {
  const res = await rpc(
    { jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name, arguments: args } },
    opts,
  )
  const body = (await res.json()) as any
  return {
    res,
    body,
    result: body.result,
    structured: body.result?.structuredContent,
    text: body.result?.content?.[0]?.text as string | undefined,
    isError: body.result?.isError === true,
    error: body.error,
  }
}

async function mustStructured(name: string, args: Record<string, unknown> = {}, opts: RpcOpts = {}) {
  const r = await callTool(name, args, opts)
  expect(r.error, `${name} rpc error: ${JSON.stringify(r.error)}`).toBeUndefined()
  expect(r.isError, `${name} tool error: ${r.text}`).toBe(false)
  return r.structured as any
}

async function listTools(opts: RpcOpts = {}) {
  const res = await rpc({ jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} }, opts)
  expect(res.status).toBe(200)
  const body = (await res.json()) as any
  return body.result.tools as any[]
}

function auditRows(): unknown[][] {
  return raw.exec('SELECT tool_name, action, entity_type, entity_id, status, summary FROM trip_api_audit_logs ORDER BY rowid')[0]
    ?.values ?? []
}

describe('MCP initialize and authentication', () => {
  it('answers initialize and tools/list over JSON-RPC', async () => {
    const res = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '0.1.0' },
      },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const body = (await res.json()) as any
    expect(body.result.protocolVersion).toBeTruthy()
    expect(body.result.serverInfo.name).toBe('home-lab-trips')
    expect(body.result.sessionId).toBeUndefined()
  })

  it('returns 401 with WWW-Authenticate for missing, malformed, and unknown keys', async () => {
    const unknown = generateApiKey().rawKey
    for (const authHeader of [null, 'Bearer', 'Basic abc123', `Bearer ${unknown}`, 'not-a-key']) {
      const res = await rpc(
        { jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} },
        { authHeader },
      )
      expect(res.status, `header: ${authHeader}`).toBe(401)
      expect(res.headers.get('www-authenticate')).toContain('Bearer')
    }
  })

  it('returns 401 for revoked and expired keys', async () => {
    const revoked = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'revoked',
      scope: 'READ',
    })
    await revokeApiKey(database(), { tripId: 'trip', actorUserId: 'org', keyId: revoked.id })
    expect((await rpc(
      { jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} },
      { authHeader: `Bearer ${revoked.rawKey}` },
    )).status).toBe(401)

    const expired = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'expired',
      scope: 'READ',
      expiresAt: new Date('2026-01-01T01:00:00.000Z'),
      now: new Date('2026-01-01T00:00:00.000Z'),
    })
    expect((await rpc(
      { jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} },
      { authHeader: `Bearer ${expired.rawKey}` },
    )).status).toBe(401)
  })

  it('returns 401 after the key issuer is removed from the trip', async () => {
    const orphan = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'orphan',
      scope: 'READ',
    })
    await query("DELETE FROM trip_participants WHERE trip_id='trip' AND user_id='org'")
    expect((await rpc(
      { jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} },
      { authHeader: `Bearer ${orphan.rawKey}` },
    )).status).toBe(401)
  })

  it('returns 429 with Retry-After once the per-minute limit is exceeded', async () => {
    const limited = createMcpApp({ rateLimit: { perMinute: 2 } })
    const key = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'limited',
      scope: 'READ',
    })
    const opts: RpcOpts = { authHeader: `Bearer ${key.rawKey}`, app: limited }
    const body = { jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} }
    expect((await rpc(body, opts)).status).toBe(200)
    expect((await rpc(body, opts)).status).toBe(200)
    const blocked = await rpc(body, opts)
    expect(blocked.status).toBe(429)
    const retryAfter = Number(blocked.headers.get('retry-after'))
    expect(Number.isFinite(retryAfter)).toBe(true)
    expect(retryAfter).toBeGreaterThan(0)
    expect(retryAfter).toBeLessThanOrEqual(60)
  })

  it('scopes each key to its own trip only', async () => {
    const otherTrip = await issueApiKey(database(), {
      tripId: 'trip2',
      actorUserId: 'org',
      name: 'trip2-key',
      scope: 'READ',
    })
    const mine = await mustStructured('get_trip')
    expect(mine.trip.id).toBe('trip')
    const theirs = await mustStructured(
      'get_trip',
      {},
      { authHeader: `Bearer ${otherTrip.rawKey}` },
    )
    expect(theirs.trip.id).toBe('trip2')
    expect(theirs.trip.title).toBe('Second Trip')
  })
})

describe('checkRateLimit daily-limit Retry-After (SF-1)', () => {
  function usageCount(keyId: string, bucket: string): number {
    const rows = raw.exec(
      `SELECT count FROM api_key_usage WHERE api_key_id='${keyId}' AND bucket='${bucket}'`,
    )[0]?.values
    return rows?.length ? Number(rows[0][0]) : 0
  }

  it('always reports secondsUntilNextDay once the daily quota is exhausted', async () => {
    const key = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'sf1',
      scope: 'READ',
    })
    const opts = { perMinute: 2, perDay: 2 }
    const t0 = new Date('2026-12-20T00:00:30.000Z')
    expect(await checkRateLimit(database(), key.id, t0, opts)).toEqual({ ok: true })
    expect(await checkRateLimit(database(), key.id, t0, opts)).toEqual({ ok: true })
    // Next minute: the daily quota (2) is exhausted. Every retry in this
    // minute must report the next-day reset, never the minute reset.
    const t1 = new Date('2026-12-20T00:01:00.000Z')
    for (let i = 0; i < 3; i++) {
      const blocked = await checkRateLimit(database(), key.id, t1, opts)
      expect(blocked.ok).toBe(false)
      expect(blocked.retryAfterSec).toBe(86340)
    }
  })

  it('does not consume daily quota when the minute limit rejects a burst', async () => {
    const key = await issueApiKey(database(), {
      tripId: 'trip',
      actorUserId: 'org',
      name: 'sf1-burst',
      scope: 'READ',
    })
    const opts = { perMinute: 2, perDay: 3 }
    const t0 = new Date('2026-12-20T00:00:30.000Z')
    expect(await checkRateLimit(database(), key.id, t0, opts)).toEqual({ ok: true })
    expect(await checkRateLimit(database(), key.id, t0, opts)).toEqual({ ok: true })
    const burst = await checkRateLimit(database(), key.id, t0, opts)
    expect(burst).toEqual({ ok: false, retryAfterSec: 30 })
    expect(usageCount(key.id, '2026-12-20')).toBe(2)
    // The burst did not eat the last daily slot: next minute still succeeds.
    expect(
      await checkRateLimit(database(), key.id, new Date('2026-12-20T00:01:00.000Z'), opts),
    ).toEqual({ ok: true })
    expect(usageCount(key.id, '2026-12-20')).toBe(3)
  })
})

describe('MCP READ scope', () => {
  const readToolNames = [
    'get_trip',
    'list_itinerary',
    'list_places',
    'list_bookings',
    'list_checklists',
    'list_expenses',
    'list_pool_contributions',
    'get_settlement',
  ]

  it('registers only read tools for READ keys', async () => {
    const tools = await listTools({ authHeader: `Bearer ${readKey.rawKey}` })
    expect(tools.map((t) => t.name).sort()).toEqual([...readToolNames].sort())
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      })
    }
  })

  it('rejects direct write tool calls with a READ key', async () => {
    const r = await callTool(
      'create_itinerary_item',
      { title: 'should not be created' },
      { authHeader: `Bearer ${readKey.rawKey}` },
    )
    expect(r.error ?? r.isError).toBeTruthy()
    expect(r.structured).toBeUndefined()
    const listed = await mustStructured('list_itinerary', {}, { authHeader: `Bearer ${readKey.rawKey}` })
    expect(listed.items).toHaveLength(0)
  })

  it('exposes no tripId input on any tool and keeps field descriptions', async () => {
    const tools = await listTools()
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema?.properties ?? {}), tool.name).not.toContain('tripId')
    }
    const createItinerary = tools.find((t) => t.name === 'create_itinerary_item')
    expect(createItinerary.inputSchema.properties.title.description).toBeTruthy()
    expect(createItinerary.inputSchema.properties.startTime.description).toContain('HH:mm')
    const del = tools.find((t) => t.name === 'delete_itinerary_item')
    expect(del.inputSchema.properties.version.description).toContain('version')
    expect(del.inputSchema.properties.confirmDelete.description).toBeTruthy()
    expect(del.inputSchema.required).toContain('confirmDelete')
    expect(del.annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false })
  })

  it('does not list excluded tools and rejects update_trip CANCELLED', async () => {
    const names = (await listTools()).map((t) => t.name)
    for (const excluded of [
      'delete_pool_contribution',
      'update_pool_contribution',
      'delete_trip',
      'create_trip',
      'add_trip_participant',
      'remove_trip_participant',
      'update_trip_participant_role',
      'issue_api_key',
      'list_api_keys',
      'revoke_api_key',
      'upload_file',
    ]) {
      expect(names, excluded).not.toContain(excluded)
    }
    const trip = (await mustStructured('get_trip')).trip
    const r = await callTool('update_trip', { version: trip.version, status: 'CANCELLED' })
    expect(r.isError).toBe(true)
    const after = await mustStructured('get_trip')
    expect(after.trip.status).toBe('PLANNING')
  })
})

describe('MCP WRITE round-trips', () => {
  it('get_trip returns metadata and participant names/roles; update_trip honors version', async () => {
    const got = await mustStructured('get_trip')
    expect(got.trip).toMatchObject({ id: 'trip', title: 'Main Trip', baseCurrency: 'KRW', version: 1 })
    expect(got.participants).toEqual(
      expect.arrayContaining([
        { userId: 'org', name: 'Org Name', role: 'ORGANIZER' },
        { userId: 'member', name: 'Member Name', role: 'MEMBER' },
      ]),
    )
    const updated = await mustStructured('update_trip', { version: 1, title: 'Renamed Trip' })
    expect(updated.trip.title).toBe('Renamed Trip')
    expect(updated.trip.version).toBe(2)
    const stale = await callTool('update_trip', { version: 1, title: 'Stale' })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('VERSION_CONFLICT')
    expect(stale.text).toContain('다시 조회')
  })

  it('itinerary create → list (paginated) → update → stale/update/delete with confirmDelete', async () => {
    const created = (await mustStructured('create_itinerary_item', {
      title: 'Museum',
      dayNumber: 1,
      startTime: '09:30',
    })) as any
    expect(created).toMatchObject({ title: 'Museum', dayNumber: 1, startTime: '09:30', version: 1 })
    await mustStructured('create_itinerary_item', { title: 'Lunch', dayNumber: 1 })
    await mustStructured('create_itinerary_item', { title: 'Walk', dayNumber: 2 })

    const page1 = await mustStructured('list_itinerary', { limit: 2, offset: 0 })
    expect(page1.items).toHaveLength(2)
    expect(page1).toMatchObject({ total: 3, hasMore: true, nextOffset: 2 })
    const page2 = await mustStructured('list_itinerary', { limit: 2, offset: 2 })
    expect(page2.items).toHaveLength(1)
    expect(page2).toMatchObject({ total: 3, hasMore: false, nextOffset: null })

    const updated = await mustStructured('update_itinerary_item', {
      id: created.id,
      version: 1,
      title: 'Museum Updated',
    })
    expect(updated).toMatchObject({ title: 'Museum Updated', version: 2 })

    const stale = await callTool('update_itinerary_item', {
      id: created.id,
      version: 1,
      title: 'Stale',
    })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('VERSION_CONFLICT')

    const noConfirm = await callTool('delete_itinerary_item', { id: created.id, version: 2 })
    expect(noConfirm.isError).toBe(true)
    expect((await mustStructured('list_itinerary')).total).toBe(3)

    const wrongVersion = await callTool('delete_itinerary_item', {
      id: created.id,
      version: 99,
      confirmDelete: true,
    })
    expect(wrongVersion.isError).toBe(true)
    expect(wrongVersion.text).toContain('VERSION_CONFLICT')

    const deleted = await mustStructured('delete_itinerary_item', {
      id: created.id,
      version: 2,
      confirmDelete: true,
    })
    expect(deleted).toMatchObject({ ok: true })
    expect((await mustStructured('list_itinerary')).total).toBe(2)
  })

  it('places create → list → update → promote → delete', async () => {
    const place = (await mustStructured('create_place', {
      category: 'FOOD',
      name: 'Noodle House',
      address: '1 Main St',
    })) as any
    expect(place).toMatchObject({ name: 'Noodle House', status: 'CANDIDATE', version: 1 })
    expect((await mustStructured('list_places')).items).toHaveLength(1)

    const updated = await mustStructured('update_place', {
      id: place.id,
      version: 1,
      name: 'Noodle House 2',
      status: 'SELECTED',
    })
    expect(updated).toMatchObject({ name: 'Noodle House 2', version: 2 })

    const promoted = await mustStructured('promote_place', { placeId: place.id, dayNumber: 1 })
    expect(promoted.placeId).toBe(place.id)
    expect(promoted.title).toContain('Noodle House')

    const stale = await callTool('update_place', { id: place.id, version: 1, name: 'Stale' })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('VERSION_CONFLICT')

    await mustStructured('delete_place', { id: place.id, version: 2, confirmDelete: true })
    expect((await mustStructured('list_places')).items).toHaveLength(0)
  })

  it('bookings create → list → update → delete', async () => {
    const booking = (await mustStructured('create_booking', {
      category: 'STAY',
      title: 'Hotel',
      confirmationCode: 'CONF-1',
      startAt: '2026-12-19T15:00:00.000Z',
    })) as any
    expect(booking).toMatchObject({ title: 'Hotel', confirmationCode: 'CONF-1', version: 1 })
    expect((await mustStructured('list_bookings')).items).toHaveLength(1)

    const updated = await mustStructured('update_booking', {
      id: booking.id,
      version: 1,
      memo: 'late check-in',
    })
    expect(updated).toMatchObject({ memo: 'late check-in', version: 2 })

    const noConfirm = await callTool('delete_booking', { id: booking.id, version: 2 })
    expect(noConfirm.isError).toBe(true)

    await mustStructured('delete_booking', { id: booking.id, version: 2, confirmDelete: true })
    expect((await mustStructured('list_bookings')).items).toHaveLength(0)
  })

  it('checklists create → list → update → delete', async () => {
    const item = (await mustStructured('create_checklist_item', {
      scope: 'SHARED',
      title: 'Passports',
    })) as any
    expect(item).toMatchObject({ title: 'Passports', scope: 'SHARED', version: 1 })
    expect((await mustStructured('list_checklists')).items).toHaveLength(1)

    const updated = await mustStructured('update_checklist_item', {
      id: item.id,
      version: 1,
      isChecked: true,
    })
    expect(updated).toMatchObject({ isChecked: true, version: 2 })

    await mustStructured('delete_checklist_item', {
      id: item.id,
      version: 2,
      confirmDelete: true,
    })
    expect((await mustStructured('list_checklists')).items).toHaveLength(0)
  })

  it('pool contribution create → list, and expense create → list → update → delete', async () => {
    const contribution = (await mustStructured('create_pool_contribution', {
      originalAmount: 10000,
      originalCurrency: 'KRW',
      baseAmount: 10000,
    })) as any
    expect(contribution).toMatchObject({ userId: 'org', baseAmount: 10000, version: 1 })
    expect((await mustStructured('list_pool_contributions')).items).toHaveLength(1)

    const expense = (await mustStructured('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'Lunch',
      originalAmount: 4000,
      originalCurrency: 'KRW',
      spentAt: stamp,
    })) as any
    expect(expense).toMatchObject({ baseAmount: 4000, exchangeRate: 1, version: 1 })
    expect(expense.splits).toHaveLength(2)
    expect(expense.splits.reduce((s: number, x: any) => s + x.shareAmount, 0)).toBe(4000)
    expect((await mustStructured('list_expenses')).items).toHaveLength(1)

    const updated = await mustStructured('update_expense', {
      id: expense.id,
      version: 1,
      paidByUserId: 'member',
      category: 'FOOD',
      title: 'Lunch 2',
      originalAmount: 5000,
      originalCurrency: 'KRW',
      spentAt: stamp,
    })
    expect(updated).toMatchObject({ ok: true, version: 2 })

    const after = (await mustStructured('list_expenses')).items[0]
    expect(after).toMatchObject({ title: 'Lunch 2', paidByUserId: 'member', baseAmount: 5000 })

    await mustStructured('delete_expense', { id: expense.id, version: 2, confirmDelete: true })
    expect((await mustStructured('list_expenses')).items).toHaveLength(0)
  })
})

describe('MCP checklist PERSONAL visibility', () => {
  it('shows SHARED and the issuer personal items only, hiding other members personal items', async () => {
    await query(
      "INSERT INTO trip_checklist_items(id,trip_id,scope,title,assignee_user_id,is_checked,sort_order,version) VALUES('ck-member','trip','PERSONAL','MemberSecret','member',0,'a',1)",
    )
    await mustStructured('create_checklist_item', { scope: 'SHARED', title: 'Shared Tent' })
    const mine = await mustStructured('create_checklist_item', {
      scope: 'PERSONAL',
      title: 'OrgOnlyItem',
    })
    expect(mine.assigneeUserId).toBe('org')

    const listed = await mustStructured('list_checklists')
    const titles = listed.items.map((x: any) => x.title)
    expect(titles).toContain('Shared Tent')
    expect(titles).toContain('OrgOnlyItem')
    expect(titles).not.toContain('MemberSecret')

    const sneaky = await callTool('update_checklist_item', {
      id: 'ck-member',
      version: 1,
      isChecked: true,
    })
    expect(sneaky.isError).toBe(true)
    expect(sneaky.text).toContain('NOT_FOUND')
  })

  it('rejects PERSONAL assignee changes for organizers but still allows SHARED reassignment', async () => {
    const personal = await mustStructured('create_checklist_item', {
      scope: 'PERSONAL',
      title: 'Mine',
    })
    for (const assigneeUserId of ['member', null]) {
      const r = await callTool('update_checklist_item', {
        id: personal.id,
        version: 1,
        assigneeUserId,
      })
      expect(r.isError).toBe(true)
      expect(r.text).toContain('FORBIDDEN')
    }
    const listed = (await mustStructured('list_checklists')).items
    const mine = listed.find((x: any) => x.id === personal.id)
    expect(mine).toMatchObject({ assigneeUserId: 'org', version: 1 })

    const shared = await mustStructured('create_checklist_item', {
      scope: 'SHARED',
      title: 'SharedThing',
    })
    const reassigned = await mustStructured('update_checklist_item', {
      id: shared.id,
      version: 1,
      assigneeUserId: 'member',
    })
    expect(reassigned.assigneeUserId).toBe('member')
  })

  it('does not notify participants about PERSONAL check changes, but does for SHARED', async () => {
    const countChanged = () =>
      Number(
        raw.exec("SELECT COUNT(*) FROM notifications WHERE type='CHECKLIST_CHANGED'")[0].values[0][0],
      )
    const personal = await mustStructured('create_checklist_item', {
      scope: 'PERSONAL',
      title: 'PersonalSecretThing',
    })
    await mustStructured('update_checklist_item', {
      id: personal.id,
      version: 1,
      isChecked: true,
    })
    expect(countChanged()).toBe(0)
    expect(
      Number(
        raw.exec("SELECT COUNT(*) FROM notifications WHERE body='PersonalSecretThing'")[0].values[0][0],
      ),
    ).toBe(0)

    const shared = await mustStructured('create_checklist_item', {
      scope: 'SHARED',
      title: 'SharedThing',
    })
    await mustStructured('update_checklist_item', {
      id: shared.id,
      version: 1,
      isChecked: true,
    })
    expect(countChanged()).toBe(1)
    expect(
      Number(
        raw.exec(
          "SELECT COUNT(*) FROM notifications WHERE type='CHECKLIST_CHANGED' AND user_id='member' AND body='SharedThing'",
        )[0].values[0][0],
      ),
    ).toBe(1)
  })
})

describe('MCP expenses: currency conversion and settlement', () => {
  it('auto-converts foreign-currency expenses with the trip default rate', async () => {
    const expense = (await mustStructured('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'USD Burger',
      originalAmount: 10,
      originalCurrency: 'USD',
      spentAt: stamp,
    })) as any
    expect(expense).toMatchObject({ exchangeRate: 1300, baseAmount: 13000 })
    expect(expense.splits.reduce((s: number, x: any) => s + x.shareAmount, 0)).toBe(13000)
  })

  it('errors clearly when no rate exists and no exchangeRate is supplied', async () => {
    const r = await callTool('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'EUR Pasta',
      originalAmount: 10,
      originalCurrency: 'EUR',
      spentAt: stamp,
    })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('exchangeRate')
    expect((await mustStructured('list_expenses')).items).toHaveLength(0)

    const withRate = await mustStructured('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'EUR Pasta',
      originalAmount: 10,
      originalCurrency: 'EUR',
      exchangeRate: 1400,
      spentAt: stamp,
    })
    expect(withRate).toMatchObject({ exchangeRate: 1400, baseAmount: 14000 })
  })

  it('uses an explicitly supplied exchangeRate over the trip default rate', async () => {
    const expense = (await mustStructured('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'USD Explicit Rate',
      originalAmount: 10,
      originalCurrency: 'USD',
      exchangeRate: 1350,
      spentAt: stamp,
    })) as any
    expect(expense).toMatchObject({ exchangeRate: 1350, baseAmount: 13500 })
  })

  it('get_settlement reflects pool contributions and expenses', async () => {
    await mustStructured('create_pool_contribution', {
      originalAmount: 10000,
      originalCurrency: 'KRW',
      baseAmount: 10000,
    })
    await mustStructured('create_expense', {
      paidByUserId: 'org',
      category: 'FOOD',
      title: 'Group Meal',
      originalAmount: 4000,
      originalCurrency: 'KRW',
      poolCoveredAmount: 4000,
      spentAt: stamp,
      splits: [{ userId: 'org', shareAmount: 0 }],
    })
    await mustStructured('create_expense', {
      paidByUserId: 'member',
      category: 'TRANSPORT',
      title: 'Taxi',
      originalAmount: 3000,
      originalCurrency: 'KRW',
      spentAt: stamp,
    })
    const settlement = await mustStructured('get_settlement')
    expect(settlement.poolBalance).toBe(6000)
    expect(settlement.net).toMatchObject({ org: -1500, member: 1500 })
    expect(settlement.transfers).toEqual([{ from: 'org', to: 'member', amount: 1500 }])
  })
})

describe('MCP audit logging', () => {
  it('records success and error audits with ids/counts only, never raw keys or values', async () => {
    await mustStructured('get_trip')
    const secretTitle = 'AUDIT_SECRET_TITLE_DO_NOT_LOG'
    const created = (await mustStructured('create_itinerary_item', { title: secretTitle })) as any
    await mustStructured('list_itinerary')
    const stale = await callTool('update_itinerary_item', {
      id: created.id,
      version: 99,
      title: secretTitle,
    })
    expect(stale.isError).toBe(true)
    await mustStructured('delete_itinerary_item', {
      id: created.id,
      version: 1,
      confirmDelete: true,
    })

    const rows = auditRows()
    expect(rows.length).toBeGreaterThanOrEqual(5)
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain(writeKey.rawKey)
    expect(serialized).not.toContain(readKey.rawKey)
    expect(serialized).not.toContain(secretTitle)
    const byTool = new Map(rows.map((r) => [String(r[0]), r]))
    expect(byTool.get('get_trip')?.[4]).toBe('SUCCESS')
    expect(byTool.get('create_itinerary_item')?.[4]).toBe('SUCCESS')
    expect(byTool.get('create_itinerary_item')?.[3]).toBe(created.id)
    expect(byTool.get('update_itinerary_item')?.[4]).toBe('ERROR')
    expect(byTool.get('update_itinerary_item')?.[5]).toContain('VERSION_CONFLICT')
    expect(byTool.get('delete_itinerary_item')?.[1]).toBe('DELETE')
    expect(byTool.get('list_itinerary')?.[5]).toContain('count=')
  })

  it('audits pre-handler rejections (schema errors and READ-scope write calls)', async () => {
    const created = (await mustStructured('create_itinerary_item', { title: 'ToDelete' })) as any
    const noConfirm = await callTool('delete_itinerary_item', { id: created.id, version: 1 })
    expect(noConfirm.isError).toBe(true)
    expect(noConfirm.text).toContain('Input validation error')

    const readWrite = await callTool(
      'create_booking',
      { category: 'STAY', title: 'Nope' },
      { authHeader: `Bearer ${readKey.rawKey}` },
    )
    expect(readWrite.error ?? readWrite.isError).toBeTruthy()

    const rows = auditRows()
    const delRow = rows.find((r) => r[0] === 'delete_itinerary_item')
    expect(delRow).toBeTruthy()
    expect(delRow?.[1]).toBe('DELETE')
    expect(delRow?.[4]).toBe('ERROR')
    expect(String(delRow?.[5])).toContain('VALIDATION')
    expect(String(delRow?.[3])).toBe(created.id)
    const bookingRow = rows.find((r) => r[0] === 'create_booking')
    expect(bookingRow).toBeTruthy()
    expect(bookingRow?.[4]).toBe('DENIED')
    expect(JSON.stringify(rows)).not.toContain(writeKey.rawKey)
    expect(JSON.stringify(rows)).not.toContain(readKey.rawKey)
  })
})

describe('MCP method handling and worker routing', () => {
  it('answers 405 to GET /mcp with and without auth', async () => {
    const withAuth = await mcpApp.request(
      'http://localhost/mcp',
      { method: 'GET', headers: { Authorization: `Bearer ${writeKey.rawKey}` } },
      env,
    )
    expect(withAuth.status).toBe(405)
    const withoutAuth = await mcpApp.request('http://localhost/mcp', { method: 'GET' }, env)
    expect(withoutAuth.status).toBe(405)
  })

  it('routes POST /mcp/ (trailing slash) to the MCP app in the worker', async () => {
    const workerEnv = {
      ...env,
      ASSETS: { fetch: async () => new Response('ASSET') },
    }
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} }
    const fetchWorker = worker.fetch as unknown as (
      req: Request,
      e: unknown,
      c: unknown,
    ) => Promise<Response>

    const res = await fetchWorker(
      new Request('http://localhost/mcp/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${writeKey.rawKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
      workerEnv,
      ctx,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body.result.tools.map((t: any) => t.name)).toContain('get_trip')

    const getRes = await fetchWorker(new Request('http://localhost/mcp/'), workerEnv, ctx)
    expect(getRes.status).toBe(405)
  })

  it('routes /mcp in the worker while keeping /api/v1 and assets intact', async () => {
    const workerEnv = {
      ...env,
      ASSETS: { fetch: async () => new Response('ASSET') },
    }
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} }
    const fetchWorker = worker.fetch as unknown as (
      req: Request,
      e: unknown,
      c: unknown,
    ) => Promise<Response>

    const mcpRes = await fetchWorker(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${writeKey.rawKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
      workerEnv,
      ctx,
    )
    expect(mcpRes.status).toBe(200)
    const mcpBody = (await mcpRes.json()) as any
    expect(mcpBody.result.tools.map((t: any) => t.name)).toContain('get_trip')

    const health = await fetchWorker(new Request('http://localhost/api/v1/health'), workerEnv, ctx)
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ status: 'ok' })

    const asset = await fetchWorker(new Request('http://localhost/some-spa-page'), workerEnv, ctx)
    expect(asset.status).toBe(200)
    expect(await asset.text()).toBe('ASSET')
  })
})
