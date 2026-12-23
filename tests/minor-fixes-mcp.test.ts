import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type Env } from '../src/server/db/client'
import { issueApiKey, type IssuedApiKey } from '../src/server/services/trip-api-keys/service'
import { createBooking, createExpense, listBookings, listExpenses } from '../src/server/services/trips'
import mcpApp, { sanitizeAuditToolName } from '../src/server/mcp/app'
import { DELETE_ANNOTATIONS } from '../src/server/mcp/tools/shared'

// Harness patterned on tests/mcp.server.test.ts (kept self-contained so
// existing test files stay untouched).

class LocalD1 {
  prepareCalls = 0
  constructor(private readonly raw: SqlDatabase) {}
  prepare(query: string) {
    this.prepareCalls++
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
let local: LocalD1
let writeKey: IssuedApiKey
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const database = () => db(env)
const actor = { tripId: 'trip', actorUserId: 'org', actorRole: 'ORGANIZER' as const }

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function seedUser(uid: string) {
  await query('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', uid, `google-${uid}`, `${uid}@example.com`, uid, stamp)
  await query('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `s-${uid}`, uid, expiry, stamp)
}

beforeEach(async () => {
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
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
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)", stamp)
  await seedUser('org')
  await seedUser('member')
  await query(
    "INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip','f','Main Trip','2026-12-19','2026-12-23','KRW','{}','PLANNING','org',?,?,1)",
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-org','trip','org','f','ORGANIZER',?,1),('p-member','trip','member','f','MEMBER',?,1)",
    stamp,
    stamp,
  )
  writeKey = await issueApiKey(database(), { tripId: 'trip', actorUserId: 'org', name: 'write', scope: 'WRITE' })
})

let seq = 0
async function rpc(body: unknown) {
  return mcpApp.request(
    'http://localhost/mcp',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${writeKey.rawKey}`,
      },
      body: JSON.stringify(body),
    },
    env,
  )
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const res = await rpc({ jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name, arguments: args } })
  const body = (await res.json()) as any
  return {
    body,
    result: body.result,
    structured: body.result?.structuredContent,
    text: body.result?.content?.[0]?.text as string | undefined,
    isError: body.result?.isError === true,
    error: body.error,
  }
}

async function mustStructured(name: string, args: Record<string, unknown> = {}) {
  const r = await callTool(name, args)
  expect(r.error, `${name} rpc error: ${JSON.stringify(r.error)}`).toBeUndefined()
  expect(r.isError, `${name} tool error: ${r.text}`).toBe(false)
  return r.structured as any
}

async function listTools() {
  const res = await rpc({ jsonrpc: '2.0', id: ++seq, method: 'tools/list', params: {} })
  expect(res.status).toBe(200)
  const body = (await res.json()) as any
  return body.result.tools as any[]
}

function auditRows(): unknown[][] {
  return raw.exec('SELECT tool_name, action, entity_type, entity_id, status, summary FROM trip_api_audit_logs ORDER BY rowid')[0]?.values ?? []
}

async function createExpenseRow(title: string, amount = 3000) {
  return createExpense(env, actor, {
    paidByUserId: 'org',
    category: 'FOOD',
    title,
    originalAmount: amount,
    originalCurrency: 'KRW',
    exchangeRate: 1,
    baseAmount: amount,
    poolCoveredAmount: 0,
    spentAt: stamp,
  })
}

describe('M-7: delete tools are not advertised as idempotent', () => {
  it('DELETE_ANNOTATIONS reports idempotentHint false', () => {
    expect(DELETE_ANNOTATIONS).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    })
  })

  it('every registered delete_* tool carries idempotentHint false', async () => {
    const tools = await listTools()
    const deletes = tools.filter((t) => String(t.name).startsWith('delete_'))
    expect(deletes.length).toBeGreaterThan(0)
    for (const tool of deletes) {
      expect(tool.annotations, tool.name).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      })
    }
    // Read tools keep their idempotent advertisement.
    for (const tool of tools.filter((t) => t.annotations?.readOnlyHint === true)) {
      expect(tool.annotations.idempotentHint, tool.name).toBe(true)
    }
  })

  it('deleting twice with the same id/version fails the second time (NOT_FOUND)', async () => {
    const created = (await mustStructured('create_itinerary_item', { title: 'Doomed' })) as any
    const first = await mustStructured('delete_itinerary_item', {
      id: created.id,
      version: 1,
      confirmDelete: true,
    })
    expect(first).toMatchObject({ ok: true })
    const second = await callTool('delete_itinerary_item', {
      id: created.id,
      version: 1,
      confirmDelete: true,
    })
    expect(second.isError).toBe(true)
    expect(second.text).toContain('NOT_FOUND')
  })
})

describe('M-6: non-canonical tool names are audited in normalized form', () => {
  it('sanitizeAuditToolName normalizes and caps length', () => {
    expect(sanitizeAuditToolName('list_expenses')).toBe('list_expenses')
    expect(sanitizeAuditToolName('Delete_Expense!!')).toBe('delete_expense__')
    expect(sanitizeAuditToolName('  List Items\nWith\tTabs  ')).toBe('list_items_with_tabs')
    expect(sanitizeAuditToolName('a'.repeat(100))).toBe('a'.repeat(64))
    expect(sanitizeAuditToolName('')).toBe('unknown_tool')
    expect(sanitizeAuditToolName('!!! ???')).toBe('unknown_tool')
    expect(sanitizeAuditToolName(null)).toBe('unknown_tool')
    expect(sanitizeAuditToolName(42)).toBe('unknown_tool')
    expect(sanitizeAuditToolName({ name: 'x' })).toBe('unknown_tool')
    const cleaned = sanitizeAuditToolName('Bearer hl_secret\nINJECTED\r\nlop')
    expect(cleaned).toMatch(/^[a-z0-9_]{1,64}$/)
    expect(cleaned).not.toContain('\n')
  })

  it('audits an unknown tool call with a hostile name under a sanitized name', async () => {
    const hostile = `Evil Tool!\nINJECTED ${'x'.repeat(100)}`
    const r = await callTool(hostile, {})
    expect(r.error ?? r.isError).toBeTruthy()

    const rows = auditRows()
    const row = rows.find((x) => String(x[0]).startsWith('evil_tool'))
    expect(row).toBeTruthy()
    const logged = String(row![0])
    expect(logged.length).toBeLessThanOrEqual(64)
    expect(logged).toMatch(/^[a-z0-9_]+$/)
    expect(logged).not.toContain('\n')
    expect(row![4]).toBe('DENIED')
    expect(String(row![5])).toContain('TOOL_NOT_FOUND')
    // The raw hostile payload (with newline / original casing) is not stored.
    expect(JSON.stringify(rows)).not.toContain('INJECTED ')
    expect(JSON.stringify(rows)).not.toContain(hostile)
  })

  it('audits an unknown delete_* name with action DELETE', async () => {
    const r = await callTool('delete_everything!!', { id: 'some-id' })
    expect(r.error ?? r.isError).toBeTruthy()
    const row = auditRows().find((x) => x[0] === 'delete_everything__')
    expect(row).toBeTruthy()
    expect(row![1]).toBe('DELETE')
    expect(row![4]).toBe('DENIED')
    expect(String(row![3])).toBe('some-id')
  })
})

describe('M-5: listExpenses/listBookings batch their child lookups (no N+1)', () => {
  it('listExpenses groups splits per expense without per-expense queries', async () => {
    await createExpenseRow('Breakfast')
    await createExpenseRow('Lunch')
    await createExpenseRow('Dinner')

    const before = local.prepareCalls
    const first = await listExpenses(env, actor)
    const firstDelta = local.prepareCalls - before
    expect(first).toHaveLength(3)
    for (const expense of first) {
      expect(expense.splits).toHaveLength(2)
      expect(expense.splits.reduce((s: number, x: any) => s + x.shareAmount, 0)).toBe(expense.baseAmount)
    }

    await createExpenseRow('Snack A')
    await createExpenseRow('Snack B')
    const before2 = local.prepareCalls
    const second = await listExpenses(env, actor)
    const secondDelta = local.prepareCalls - before2
    expect(second).toHaveLength(5)
    // Adding expenses must not add queries: the splits lookup is batched.
    expect(secondDelta).toBeLessThanOrEqual(firstDelta + 1)
  })

  it('listBookings groups files per booking without per-booking queries', async () => {
    const b1 = await createBooking(env, actor, { category: 'STAY', title: 'Hotel' })
    const b2 = await createBooking(env, actor, { category: 'FLIGHT', title: 'KE123' })
    const b3 = await createBooking(env, actor, { category: 'ETC', title: 'Empty' })
    await query("INSERT INTO storage_connections(id,family_id,owner_user_id,provider,encrypted_refresh_token,status) VALUES('conn','f','org','GOOGLE','encrypted','CONNECTED')")
    await query(
      "INSERT INTO files(id,storage_connection_id,drive_file_id,uploaded_by,entity_type,entity_id,file_name,mime_type,size_bytes,status,created_at) VALUES('file-1','conn','d1','org','booking',?,'voucher.pdf','application/pdf',10,'ACTIVE',?),('file-2','conn','d2','org','booking',?,'receipt.pdf','application/pdf',5,'ACTIVE',?),('file-3','conn','d3','org','booking',?,'ticket.pdf','application/pdf',7,'ACTIVE',?)",
      b1.id, stamp, b1.id, stamp, b2.id, stamp,
    )

    const before = local.prepareCalls
    const first = await listBookings(env, actor)
    const firstDelta = local.prepareCalls - before
    expect(first).toHaveLength(3)
    const byId = new Map(first.map((x: any) => [x.id, x]))
    expect(byId.get(b1.id).files.map((f: any) => f.id).sort()).toEqual(['file-1', 'file-2'])
    // File objects keep the previous shape (no entity_id leak).
    expect(Object.keys(byId.get(b1.id).files[0]).sort()).toEqual(['file_name', 'id', 'mime_type', 'status'])
    expect(byId.get(b2.id).files).toHaveLength(1)
    expect(byId.get(b3.id).files).toEqual([])

    await createBooking(env, actor, { category: 'ETC', title: 'Extra' })
    const before2 = local.prepareCalls
    const second = await listBookings(env, actor)
    const secondDelta = local.prepareCalls - before2
    expect(second).toHaveLength(4)
    expect(secondDelta).toBeLessThanOrEqual(firstDelta + 1)
  })

  it('MCP list_expenses still paginates with grouped splits', async () => {
    await createExpenseRow('Breakfast')
    await createExpenseRow('Lunch')
    await createExpenseRow('Dinner')
    const page = await mustStructured('list_expenses', { limit: 2, offset: 2 })
    expect(page).toMatchObject({ total: 3, hasMore: false, nextOffset: null })
    expect(page.items).toHaveLength(1)
    expect(page.items[0].splits).toHaveLength(2)
  })
})
