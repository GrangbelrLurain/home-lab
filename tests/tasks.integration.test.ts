import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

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
    const collect = () => {
      const out: Record<string, unknown>[] = []
      exec((st) => {
        while (st.step()) out.push(st.getAsObject())
      })
      return out
    }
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
          const out: unknown[][] = []
          while (st.step()) out.push(st.get())
          return out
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
let local: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const migration = (file: string) => readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8')

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function count(sql: string, ...values: unknown[]) {
  return Number(await env.DB.prepare(sql).bind(...values).first('count(*)'))
}

async function seedUser(uid: string, familyId?: string, role?: string) {
  await query('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', uid, `google-${uid}`, `${uid}@example.com`, uid, stamp)
  await query('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `s-${uid}`, uid, expiry, stamp)
  if (familyId && role) {
    await query('INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES(?,?,?,?,?)', `fm-${uid}-${familyId}`, familyId, uid, role, stamp)
  }
}

function req(path: string, method = 'GET', body?: unknown, sid = 's-alice') {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method,
      headers: {
        Cookie: sid ? `session=${sid}` : '',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  )
}

const tasksUrl = (familyId: string) => `/families/${familyId}/tasks`
const pollsUrl = (familyId: string) => `/families/${familyId}/polls`

async function createTask(body: Record<string, unknown>, sid = 's-alice', familyId = 'f1') {
  return req(tasksUrl(familyId), 'POST', body, sid)
}

async function listTasks(sid = 's-alice', familyId = 'f1', queryString = '') {
  const res = await req(`${tasksUrl(familyId)}${queryString}`, 'GET', undefined, sid)
  expect(res.status).toBe(200)
  return ((await res.json()) as any).items as any[]
}

async function createPoll(body: Record<string, unknown>, sid = 's-alice', familyId = 'f1') {
  return req(pollsUrl(familyId), 'POST', body, sid)
}

async function listPolls(sid = 's-alice', familyId = 'f1') {
  const res = await req(pollsUrl(familyId), 'GET', undefined, sid)
  expect(res.status).toBe(200)
  return ((await res.json()) as any).polls as any[]
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  const raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0008_tasks.sql']) {
    local.exec(migration(file))
  }
  env = {
    DB: local as unknown as D1Database,
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test',
    SESSION_SECRET: 'test',
    PUSH_MODE: 'mock',
  }

  await query(
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f1','Family One','HOUSEHOLD','[\"tasks\"]',?),('f2','Family Two','HOUSEHOLD','[\"tasks\"]',?),('f3','Old Family','HOUSEHOLD','[\"trips\"]',?)",
    stamp,
    stamp,
    stamp,
  )
  await seedUser('alice', 'f1', 'OWNER')
  await seedUser('bob', 'f1', 'MEMBER')
  await seedUser('carol', 'f1', 'VIEWER')
  await seedUser('dave', 'f2', 'OWNER')
  await seedUser('erin', 'f3', 'OWNER')
  await seedUser('frank')
  await seedUser('gina')
  // gina is only a GUEST participant of a trip hosted by f1, not a family member
  await query(
    "INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip1','f1','Trip','2026-12-19','2026-12-23','KRW','{}','PLANNING','alice',?,?,1)",
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-gina','trip1','gina',NULL,'GUEST',?,1)",
    stamp,
  )
})

describe('Tasks permission matrix', () => {
  it('lets OWNER and MEMBER write, VIEWER read-only (403 on writes)', async () => {
    const byOwner = await createTask({ kind: 'SHOPPING', title: '우유' })
    expect(byOwner.status).toBe(201)
    const task = ((await byOwner.json()) as any).task
    expect(task).toMatchObject({ kind: 'SHOPPING', title: '우유', isDone: false, isPinned: false, version: 1, familyId: 'f1' })

    expect((await createTask({ kind: 'SHOPPING', title: '계란' }, 's-bob')).status).toBe(201)

    // VIEWER can read
    expect((await req(tasksUrl('f1'), 'GET', undefined, 's-carol')).status).toBe(200)
    expect((await listTasks('s-carol')).map((t) => t.title)).toEqual(['우유', '계란'])

    // VIEWER cannot write anywhere
    expect((await createTask({ kind: 'CHORE', title: '청소' }, 's-carol')).status).toBe(403)
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 1, title: 'No' }, 's-carol')).status).toBe(403)
    expect((await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', {}, 's-carol')).status).toBe(403)
    expect((await req(`${tasksUrl('f1')}/${task.id}?version=1`, 'DELETE', undefined, 's-carol')).status).toBe(403)
    expect((await req(`${tasksUrl('f1')}/clear-done`, 'POST', { kind: 'SHOPPING' }, 's-carol')).status).toBe(403)
    expect((await createPoll({ question: 'Q?', options: ['A', 'B'] }, 's-carol')).status).toBe(403)
  })

  it('hides everything from non-members and trip guests with 404', async () => {
    const created = ((await (await createTask({ kind: 'SHOPPING', title: '우유' })).json()) as any).task

    for (const sid of ['s-dave', 's-frank', 's-gina']) {
      expect((await req(tasksUrl('f1'), 'GET', undefined, sid)).status).toBe(404)
      expect((await req(tasksUrl('f1'), 'POST', { kind: 'CHORE', title: 'X' }, sid)).status).toBe(404)
      expect((await req(`${tasksUrl('f1')}/${created.id}`, 'PATCH', { version: 1, title: 'No' }, sid)).status).toBe(404)
      expect((await req(pollsUrl('f1'), 'GET', undefined, sid)).status).toBe(404)
    }
    // Unauthenticated
    expect((await req(tasksUrl('f1'), 'GET', undefined, '')).status).toBe(401)
  })

  it('isolates families from each other', async () => {
    const mine = ((await (await createTask({ kind: 'SHOPPING', title: 'f1 물건' })).json()) as any).task
    const theirs = ((await (await createTask({ kind: 'SHOPPING', title: 'f2 물건' }, 's-dave', 'f2')).json()) as any).task

    expect((await listTasks('s-alice', 'f1')).map((t) => t.id)).toEqual([mine.id])
    expect((await listTasks('s-dave', 'f2')).map((t) => t.id)).toEqual([theirs.id])

    // Dave cannot reach Alice's task through his own family path either
    expect((await req(`${tasksUrl('f2')}/${mine.id}`, 'PATCH', { version: 1, title: 'No' }, 's-dave')).status).toBe(404)
    expect((await req(`${tasksUrl('f2')}/${mine.id}/toggle`, 'POST', { version: mine.version }, 's-dave')).status).toBe(404)
    expect((await req(`${tasksUrl('f2')}/${mine.id}?version=1`, 'DELETE', undefined, 's-dave')).status).toBe(404)
  })

  it('returns 403 FEATURE_DISABLED when the tasks module is off for the family', async () => {
    const get = await req(tasksUrl('f3'), 'GET', undefined, 's-erin')
    expect(get.status).toBe(403)
    expect(((await get.json()) as any).error.code).toBe('FEATURE_DISABLED')
    expect((await createTask({ kind: 'SHOPPING', title: 'X' }, 's-erin', 'f3')).status).toBe(403)
    expect((await req(pollsUrl('f3'), 'GET', undefined, 's-erin')).status).toBe(403)
    // Non-member of f3 still sees 404, not the feature state
    expect((await req(tasksUrl('f3'), 'GET', undefined, 's-alice')).status).toBe(404)
  })

  it('enables tasks by default for newly created families (existing families untouched)', async () => {
    const res = await req('/families', 'POST', { name: 'New Family', type: 'HOUSEHOLD' }, 's-frank')
    expect(res.status).toBe(201)
    const body = (await res.json()) as any
    expect(body.family.enabledFeatures).toContain('tasks')

    const list = await req(tasksUrl(body.family.id), 'GET', undefined, 's-frank')
    expect(list.status).toBe(200)
    expect(((await list.json()) as any).items).toEqual([])

    // The pre-existing f3 family kept its stored features (no migration rewrite)
    const stored = await env.DB.prepare("SELECT enabled_features FROM families WHERE id='f3'").first('enabled_features')
    expect(JSON.parse(stored as string)).toEqual(['trips'])
  })
})

describe('Tasks CRUD, optimistic locking, toggle and reorder', () => {
  it('validates title, assignee membership, and due date', async () => {
    expect((await createTask({ kind: 'SHOPPING', title: '   ' })).status).toBe(400)
    expect((await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'dave' })).status).toBe(400)
    expect((await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'ghost' })).status).toBe(400)
    expect((await createTask({ kind: 'CHORE', title: '청소', dueDate: '2026-02-30' })).status).toBe(400)
    expect((await createTask({ kind: 'CHORE', title: '청소', dueDate: '20-12-2026' })).status).toBe(400)
    expect((await createTask({ kind: 'BOGUS', title: 'X' })).status).toBe(400)

    const ok = await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'bob', dueDate: '2026-12-25', note: '욕실' })
    expect(ok.status).toBe(201)
    expect(((await ok.json()) as any).task).toMatchObject({ assigneeUserId: 'bob', dueDate: '2026-12-25', note: '욕실' })
  })

  it('filters by kind and done query params', async () => {
    await createTask({ kind: 'SHOPPING', title: 'S1' })
    const s2 = ((await (await createTask({ kind: 'SHOPPING', title: 'S2' })).json()) as any).task
    await createTask({ kind: 'CHORE', title: 'C1' })
    await req(`${tasksUrl('f1')}/${s2.id}/toggle`, 'POST', { version: s2.version })

    expect((await listTasks('s-alice', 'f1', '?kind=SHOPPING')).map((t) => t.title)).toEqual(['S1', 'S2'])
    expect((await listTasks('s-alice', 'f1', '?kind=CHORE')).map((t) => t.title)).toEqual(['C1'])
    expect((await listTasks('s-alice', 'f1', '?done=true')).map((t) => t.title)).toEqual(['S2'])
    expect((await listTasks('s-alice', 'f1', '?done=false&kind=SHOPPING')).map((t) => t.title)).toEqual(['S1'])
    expect((await req(`${tasksUrl('f1')}?kind=BOGUS`, 'GET')).status).toBe(400)
    expect((await req(`${tasksUrl('f1')}?done=maybe`, 'GET')).status).toBe(400)
  })

  it('enforces optimistic locking on PATCH and DELETE (409 on stale version)', async () => {
    const task = ((await (await createTask({ kind: 'CHORE', title: '청소' })).json()) as any).task

    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { title: 'No' })).status).toBe(400)

    const stale = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 99, title: 'Stale' })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as any).error.code).toBe('VERSION_CONFLICT')

    const ok = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 1, title: '주방 청소' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as any).task).toMatchObject({ title: '주방 청소', version: 2 })

    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 1, title: 'Again' })).status).toBe(409)

    // DELETE requires a matching version (query or body)
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'DELETE')).status).toBe(400)
    expect((await req(`${tasksUrl('f1')}/${task.id}?version=1`, 'DELETE')).status).toBe(409)
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'DELETE', { version: 2 })).status).toBe(200)
    expect(await count('SELECT count(*) FROM family_tasks WHERE id=?', task.id)).toBe(0)
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 3, title: 'X' })).status).toBe(404)
  })

  it('toggles done state with doneBy/doneAt bookkeeping', async () => {
    const task = ((await (await createTask({ kind: 'SHOPPING', title: '우유' })).json()) as any).task

    // Version is required: missing (empty body or no body) and invalid versions are 400
    expect((await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', {}, 's-bob')).status).toBe(400)
    expect((await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', undefined, 's-bob')).status).toBe(400)
    expect((await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', { version: 0 }, 's-bob')).status).toBe(400)
    expect((await listTasks())[0]).toMatchObject({ isDone: false, version: 1 })

    const toggled = await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', { version: task.version }, 's-bob')
    expect(toggled.status).toBe(200)
    const done = ((await toggled.json()) as any).task
    expect(done.isDone).toBe(true)
    expect(done.doneBy).toBe('bob')
    expect(typeof done.doneAt).toBe('string')
    expect(done.version).toBe(2)

    // A second toggle carrying the stale pre-toggle version conflicts (no lost
    // update): it must not flip the item back or bump the version.
    const staleToggle = await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', { version: 1 })
    expect(staleToggle.status).toBe(409)
    expect(((await staleToggle.json()) as any).error.code).toBe('VERSION_CONFLICT')
    expect((await listTasks())[0]).toMatchObject({ isDone: true, version: 2, doneBy: 'bob' })
    const back = await req(`${tasksUrl('f1')}/${task.id}/toggle`, 'POST', { version: 2 })
    expect(back.status).toBe(200)
    expect(((await back.json()) as any).task).toMatchObject({ isDone: false, doneBy: null, doneAt: null })

    // PATCH isDone keeps the same bookkeeping
    const patched = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 3, isDone: true })
    expect(((await patched.json()) as any).task).toMatchObject({ isDone: true, doneBy: 'alice' })
  })

  it('reorders within kind via fractional anchors and rejects cross-kind anchors', async () => {
    const a = ((await (await createTask({ kind: 'SHOPPING', title: 'A' })).json()) as any).task
    const b = ((await (await createTask({ kind: 'SHOPPING', title: 'B' })).json()) as any).task
    const c = ((await (await createTask({ kind: 'SHOPPING', title: 'C' })).json()) as any).task
    const chore = ((await (await createTask({ kind: 'CHORE', title: '청소' })).json()) as any).task

    expect((await listTasks('s-alice', 'f1', '?kind=SHOPPING')).map((t) => t.title)).toEqual(['A', 'B', 'C'])

    // version is required for reorder (optimistic locking); missing → 400
    expect((await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: c.id, beforeId: a.id })).status).toBe(400)

    const moved = await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: c.id, version: c.version, beforeId: a.id })
    expect(moved.status).toBe(200)
    expect((await listTasks('s-alice', 'f1', '?kind=SHOPPING')).map((t) => t.title)).toEqual(['C', 'A', 'B'])

    // Move uses the latest version; stale version conflicts
    const freshC = (await listTasks('s-alice', 'f1', '?kind=SHOPPING'))[0]
    expect((await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: c.id, version: 1, afterId: b.id })).status).toBe(409)
    expect((await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: freshC.id, version: freshC.version, afterId: b.id })).status).toBe(200)
    expect((await listTasks('s-alice', 'f1', '?kind=SHOPPING')).map((t) => t.title)).toEqual(['A', 'B', 'C'])

    // Cross-kind anchor and anchorless moves are validation errors
    const freshB = (await listTasks('s-alice', 'f1', '?kind=SHOPPING')).find((t) => t.id === b.id)!
    expect((await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: b.id, version: freshB.version, afterId: chore.id })).status).toBe(400)
    expect((await req(`${tasksUrl('f1')}/reorder`, 'POST', { taskId: b.id, version: freshB.version })).status).toBe(400)

    // PATCH with anchors moves too (checklist-style)
    const freshA = (await listTasks('s-alice', 'f1', '?kind=SHOPPING')).find((t) => t.id === a.id)!
    const patched = await req(`${tasksUrl('f1')}/${a.id}`, 'PATCH', { version: freshA.version, afterId: chore.id })
    expect(patched.status).toBe(400) // cross-kind anchor via PATCH as well
  })

  it('clears done items per kind with constant bindings (more than 100 rows)', async () => {
    for (let i = 0; i < 150; i++) {
      await query(
        'INSERT INTO family_tasks(id,family_id,kind,title,note,assignee_user_id,is_done,done_by,done_at,due_date,sort_order,is_pinned,created_by,created_at,updated_at,version) VALUES(?,?,?,?,NULL,NULL,1,?,?,NULL,?,0,?,?,?,1)',
        `bulk-${i}`,
        'f1',
        'SHOPPING',
        `item-${i}`,
        'alice',
        stamp,
        `s${String(i).padStart(4, '0')}`,
        'alice',
        stamp,
        stamp,
      )
    }
    await query(
      "INSERT INTO family_tasks(id,family_id,kind,title,is_done,sort_order,is_pinned,created_by,created_at,updated_at,version) VALUES('chore-done','f1','CHORE','done chore',1,'a',0,'alice',?,?,1)",
      stamp,
      stamp,
    )
    const active = ((await (await createTask({ kind: 'SHOPPING', title: 'active' })).json()) as any).task

    expect((await req(`${tasksUrl('f1')}/clear-done`, 'POST', {})).status).toBe(400)

    const cleared = await req(`${tasksUrl('f1')}/clear-done`, 'POST', { kind: 'SHOPPING' })
    expect(cleared.status).toBe(200)
    expect(((await cleared.json()) as any).deleted).toBe(150)

    expect(await count("SELECT count(*) FROM family_tasks WHERE family_id='f1' AND kind='SHOPPING' AND is_done=1")).toBe(0)
    expect(await count("SELECT count(*) FROM family_tasks WHERE family_id='f1' AND kind='CHORE' AND is_done=1")).toBe(1)
    expect((await listTasks('s-alice', 'f1', '?kind=SHOPPING')).map((t) => t.id)).toEqual([active.id])
  })
})

describe('Notices', () => {
  it('pins notices first and records in-app notifications only on creation', async () => {
    const first = ((await (await createTask({ kind: 'NOTICE', title: '첫 공지' })).json()) as any).task
    const second = ((await (await createTask({ kind: 'NOTICE', title: '둘째 공지', note: '내용' })).json()) as any).task
    expect((await listTasks('s-alice', 'f1', '?kind=NOTICE')).map((t) => t.title)).toEqual(['첫 공지', '둘째 공지'])

    // Others got an in-app notification per notice; the author did not
    const rows = (await env.DB.prepare("SELECT user_id,type,title FROM notifications WHERE type='TASK_NOTICE'").all() as any).results
    expect(rows.map((r: any) => r.user_id).sort()).toEqual(['bob', 'bob', 'carol', 'carol'])
    expect(rows.every((r: any) => r.title.includes('공지'))).toBe(true)

    // Pinning the second notice floats it above the first
    const pinned = await req(`${tasksUrl('f1')}/${second.id}`, 'PATCH', { version: second.version, isPinned: true })
    expect(pinned.status).toBe(200)
    expect(((await pinned.json()) as any).task.isPinned).toBe(true)
    expect((await listTasks('s-alice', 'f1', '?kind=NOTICE')).map((t) => t.title)).toEqual(['둘째 공지', '첫 공지'])
    expect(first.id).toBeTruthy()

    // Shopping/chore creation sends no notice notification
    await createTask({ kind: 'SHOPPING', title: '우유' })
    expect(await count("SELECT count(*) FROM notifications WHERE type='TASK_NOTICE'")).toBe(4)
  })

  it('ignores isPinned for non-notice kinds', async () => {
    const res = await createTask({ kind: 'CHORE', title: '청소', isPinned: true })
    expect(res.status).toBe(201)
    expect(((await res.json()) as any).task.isPinned).toBe(false)
  })
})

describe('Polls', () => {
  it('creates polls with 2..6 unique options and lists tallies', async () => {
    expect((await createPoll({ question: 'Q?', options: ['A'] })).status).toBe(400)
    expect((await createPoll({ question: 'Q?', options: ['1', '2', '3', '4', '5', '6', '7'] })).status).toBe(400)
    expect((await createPoll({ question: 'Q?', options: ['A', 'a'] })).status).toBe(400)
    expect((await createPoll({ question: 'Q?', options: ['A', '  '] })).status).toBe(400)
    expect((await createPoll({ question: '  ', options: ['A', 'B'] })).status).toBe(400)

    const created = await createPoll({ question: '오늘 저녁은?', options: ['치킨', '피자', '초밥'] })
    expect(created.status).toBe(201)
    const poll = ((await created.json()) as any).poll
    expect(poll).toMatchObject({ question: '오늘 저녁은?', status: 'OPEN', totalVotes: 0, myOptionId: null })
    expect(poll.options.map((o: any) => o.label)).toEqual(['치킨', '피자', '초밥'])
    expect(poll.options.every((o: any) => o.votes === 0)).toBe(true)

    const listed = await listPolls('s-bob')
    expect(listed).toHaveLength(1)
    expect(listed[0].id).toBe(poll.id)
  })

  it('keeps one vote per user and allows changing it, showing my pick', async () => {
    const poll = ((await (await createPoll({ question: '메뉴?', options: ['A', 'B'] })).json()) as any).poll
    const [optA, optB] = poll.options

    const v1 = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optA.id }, 's-bob')
    expect(v1.status).toBe(200)
    expect(((await v1.json()) as any).poll).toMatchObject({ totalVotes: 1, myOptionId: optA.id })

    await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optA.id }, 's-alice')

    // Bob changes his vote A -> B: tally moves, still one vote row per user
    const v2 = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optB.id }, 's-bob')
    expect(v2.status).toBe(200)
    const after = ((await v2.json()) as any).poll
    expect(after.totalVotes).toBe(2)
    expect(after.myOptionId).toBe(optB.id)
    expect(after.options.map((o: any) => o.votes)).toEqual([1, 1])
    expect(await count('SELECT count(*) FROM family_poll_votes WHERE poll_id=? AND user_id=?', poll.id, 'bob')).toBe(1)

    // Alice sees her own pick, Carol (no vote) sees none
    const aliceView = (await listPolls('s-alice'))[0]
    expect(aliceView.myOptionId).toBe(optA.id)
    const carolView = (await listPolls('s-carol'))[0]
    expect(carolView.myOptionId).toBeNull()
    expect(carolView.options.map((o: any) => o.votes)).toEqual([1, 1])
  })

  it('rejects votes on closed polls, foreign options, and viewer votes', async () => {
    const poll = ((await (await createPoll({ question: 'Q1?', options: ['A', 'B'] })).json()) as any).poll
    const other = ((await (await createPoll({ question: 'Q2?', options: ['X', 'Y'] })).json()) as any).poll

    expect((await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: other.options[0].id }, 's-bob')).status).toBe(404)
    expect((await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: 'missing' }, 's-bob')).status).toBe(404)
    expect((await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id }, 's-carol')).status).toBe(403)
    expect((await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id }, 's-dave')).status).toBe(404)

    const closed = await req(`${pollsUrl('f1')}/${poll.id}/close`, 'POST', {}, 's-alice')
    expect(closed.status).toBe(200)
    const closedPoll = ((await closed.json()) as any).poll
    expect(closedPoll).toMatchObject({ status: 'CLOSED' })
    expect(closedPoll.closedAt).toBeTruthy()

    const late = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id }, 's-bob')
    expect(late.status).toBe(409)
    expect(((await late.json()) as any).error.code).toBe('POLL_CLOSED')
  })

  it('atomically rejects late votes and vote changes after close without writing rows', async () => {
    const poll = ((await (await createPoll({ question: 'Q?', options: ['A', 'B'] })).json()) as any).poll
    const [optA, optB] = poll.options

    expect((await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optA.id }, 's-bob')).status).toBe(200)
    expect((await req(`${pollsUrl('f1')}/${poll.id}/close`, 'POST', {}, 's-alice')).status).toBe(200)

    // Changing an existing vote after close: rejected, original vote intact
    const lateChange = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optB.id }, 's-bob')
    expect(lateChange.status).toBe(409)
    expect(((await lateChange.json()) as any).error.code).toBe('POLL_CLOSED')
    expect(await count('SELECT count(*) FROM family_poll_votes WHERE poll_id=? AND user_id=? AND option_id=?', poll.id, 'bob', optA.id)).toBe(1)
    expect(await count('SELECT count(*) FROM family_poll_votes WHERE poll_id=? AND user_id=?', poll.id, 'bob')).toBe(1)

    // A first vote cast after close inserts nothing at all
    const lateVote = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: optA.id }, 's-alice')
    expect(lateVote.status).toBe(409)
    expect(await count('SELECT count(*) FROM family_poll_votes WHERE poll_id=? AND user_id=?', poll.id, 'alice')).toBe(0)
    expect((await listPolls())[0]).toMatchObject({ status: 'CLOSED', totalVotes: 1 })
  })

  it('lets only the creator or a family OWNER close and delete a poll', async () => {
    const alicePoll = ((await (await createPoll({ question: 'Alice?', options: ['A', 'B'] })).json()) as any).poll
    const bobPoll = ((await (await createPoll({ question: 'Bob?', options: ['A', 'B'] }, 's-bob')).json()) as any).poll

    // Member who did not create it cannot close or delete
    expect((await req(`${pollsUrl('f1')}/${alicePoll.id}/close`, 'POST', {}, 's-bob')).status).toBe(403)
    expect((await req(`${pollsUrl('f1')}/${alicePoll.id}`, 'DELETE', undefined, 's-bob')).status).toBe(403)

    // Creator can close their own; the OWNER can close a member's poll
    expect((await req(`${pollsUrl('f1')}/${bobPoll.id}/close`, 'POST', {}, 's-bob')).status).toBe(200)
    expect((await req(`${pollsUrl('f1')}/${alicePoll.id}/close`, 'POST', {}, 's-alice')).status).toBe(200)

    // OWNER deletes a member's poll (votes cascade); creator deletes their own
    await req(`${pollsUrl('f1')}/${bobPoll.id}/vote`, 'PUT', { optionId: bobPoll.options[0].id }, 's-bob').catch(() => undefined)
    const carolPoll = ((await (await createPoll({ question: 'Mine?', options: ['A', 'B'] }, 's-bob')).json()) as any).poll
    expect((await req(`${pollsUrl('f1')}/${carolPoll.id}`, 'DELETE', undefined, 's-alice')).status).toBe(200)
    expect(await count('SELECT count(*) FROM family_polls WHERE id=?', carolPoll.id)).toBe(0)

    expect((await req(`${pollsUrl('f1')}/${alicePoll.id}`, 'DELETE', undefined, 's-alice')).status).toBe(200)
    expect((await listPolls()).map((p) => p.id)).toEqual([bobPoll.id])
  })

  it('does not leak polls or votes across families', async () => {
    const poll = ((await (await createPoll({ question: 'F1?', options: ['A', 'B'] })).json()) as any).poll
    await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id })

    expect(await listPolls('s-dave', 'f2')).toEqual([])
    expect((await req(`${pollsUrl('f2')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id }, 's-dave')).status).toBe(404)
    expect((await req(`${pollsUrl('f2')}/${poll.id}`, 'DELETE', undefined, 's-dave')).status).toBe(404)
  })
})

describe('Sort-order concurrency regression (review A/B)', () => {
  it('keeps concurrent creates unique and repairs duplicate keys on move instead of 500', async () => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) => createTask({ kind: 'SHOPPING', title: `item-${i}` })),
    )
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201, 201, 201])
    const created = await Promise.all(responses.map((r) => r.json())) as any[]
    const keys = created.map((b) => b.task.sortOrder)
    expect(new Set(keys).size).toBe(8)

    // Seed duplicate keys directly, then move between the duplicated pair:
    // this used to throw from generateKeyBetween and surface as a 500.
    // Anchors must come from the actual list order after seeding (concurrent
    // creates finish in nondeterministic order and duplicate keys fall back
    // to createdAt/id), never from request initiation order — reversed or
    // non-adjacent anchors from initiation order made this test flaky.
    await query("UPDATE family_tasks SET sort_order='Vzzzz' WHERE family_id='f1' AND kind='SHOPPING'")
    const seededFirst = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    const [anchorAfter, anchorBefore, moving] = [seededFirst[0], seededFirst[1], seededFirst[2]]

    const moved = await req(`${tasksUrl('f1')}/reorder`, 'POST', {
      taskId: moving.id,
      version: moving.version,
      afterId: anchorAfter.id,
      beforeId: anchorBefore.id,
    })
    expect(moved.status).toBe(200)

    const afterMove = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    expect(new Set(afterMove.map((t) => t.sortOrder)).size).toBe(afterMove.length)
    // The moved task now sits strictly between the two anchors.
    expect(afterMove.slice(0, 3).map((t) => t.id)).toEqual([anchorAfter.id, moving.id, anchorBefore.id])

    // Same repair must hold for a PATCH move between duplicated keys.
    await query("UPDATE family_tasks SET sort_order='Vzzzz' WHERE family_id='f1' AND kind='SHOPPING'")
    const seeded = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    const [first, middle, last] = [seeded[0], seeded[1], seeded[2]]
    const patched = await req(`${tasksUrl('f1')}/${first.id}`, 'PATCH', {
      version: first.version,
      afterId: middle.id,
      beforeId: last.id,
    })
    expect(patched.status).toBe(200)
    const afterPatch = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    expect(new Set(afterPatch.map((t) => t.sortOrder)).size).toBe(afterPatch.length)
    expect(afterPatch.slice(0, 3).map((t) => t.id)).toEqual([middle.id, first.id, last.id])
  })

  it('places non-adjacent-anchor moves without creating a duplicate key', async () => {
    for (let i = 0; i < 6; i++) {
      await createTask({ kind: 'SHOPPING', title: `item-${i}` })
    }
    await query("UPDATE family_tasks SET sort_order='Vzzzz' WHERE family_id='f1' AND kind='SHOPPING'")
    const seeded = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    const [afterAnchor, , , , beforeAnchor, moving] = seeded as any[]

    const moved = await req(`${tasksUrl('f1')}/reorder`, 'POST', {
      taskId: moving.id,
      version: moving.version,
      afterId: afterAnchor.id,
      beforeId: beforeAnchor.id,
    })
    expect(moved.status).toBe(200)

    const after = await listTasks('s-alice', 'f1', '?kind=SHOPPING')
    expect(new Set(after.map((t) => t.sortOrder)).size).toBe(after.length)
    // Placed immediately after afterId, hence strictly before beforeId.
    expect(after[1].id).toBe(moving.id)
    expect(after.findIndex((t) => t.id === beforeAnchor.id)).toBeGreaterThan(1)
  })

  it('reassigns sortOrder when kind changes without anchors (assignee/due kept)', async () => {
    const chore = ((await (await createTask({ kind: 'CHORE', title: '먼저 청소' })).json()) as any).task
    const shopping = ((await (await createTask({
      kind: 'SHOPPING',
      title: '시장',
      assigneeUserId: 'bob',
      dueDate: '2026-12-25',
    })).json()) as any).task

    const patched = await req(`${tasksUrl('f1')}/${shopping.id}`, 'PATCH', {
      version: shopping.version,
      kind: 'CHORE',
    })
    expect(patched.status).toBe(200)
    const movedTask = ((await patched.json()) as any).task
    // Fresh end-of-list key in the new kind, not the carried-over SHOPPING key.
    expect(movedTask.sortOrder).not.toBe(shopping.sortOrder)
    expect(movedTask.assigneeUserId).toBe('bob')
    expect(movedTask.dueDate).toBe('2026-12-25')

    const chores = await listTasks('s-alice', 'f1', '?kind=CHORE')
    expect(chores.map((t) => t.id)).toEqual([chore.id, shopping.id])
    expect(new Set(chores.map((t) => t.sortOrder)).size).toBe(chores.length)
  })

  it('serves a single task by id with the same permission and isolation rules', async () => {
    const task = ((await (await createTask({ kind: 'CHORE', title: '단건' })).json()) as any).task

    const byOwner = await req(`${tasksUrl('f1')}/${task.id}`, 'GET')
    expect(byOwner.status).toBe(200)
    expect(((await byOwner.json()) as any).task).toMatchObject({ id: task.id, title: '단건' })
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'GET', undefined, 's-carol')).status).toBe(200)
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'GET', undefined, 's-dave')).status).toBe(404)
    expect((await req(`${tasksUrl('f2')}/${task.id}`, 'GET', undefined, 's-dave')).status).toBe(404)
    expect((await req(`${tasksUrl('f1')}/missing-id`, 'GET')).status).toBe(404)
    expect((await req(`${tasksUrl('f3')}/${task.id}`, 'GET', undefined, 's-erin')).status).toBe(403)
  })

  it('rejects VIEWER assignees but keeps a departed assignee on title-only edits', async () => {
    expect((await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'carol' })).status).toBe(400)
    const viewerAttempt = await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'carol' })
    expect(((await viewerAttempt.json()) as any).error.code).toBe('INVALID_ASSIGNEE')

    const task = ((await (await createTask({ kind: 'CHORE', title: '청소', assigneeUserId: 'bob' })).json()) as any).task
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 1, assigneeUserId: 'carol' })).status).toBe(400)

    // Bob leaves the family: a title-only PATCH must not re-validate the
    // stored assignee (the row keeps pointing at the departed member).
    await query("DELETE FROM family_members WHERE user_id='bob'")
    const patched = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 1, title: '욕실 청소' })
    expect(patched.status).toBe(200)
    expect(((await patched.json()) as any).task).toMatchObject({ title: '욕실 청소', assigneeUserId: 'bob' })
  })

  it('does not revalidate an unchanged assignee on non-CHORE tasks (SF4)', async () => {
    const task = ((await (await createTask({ kind: 'SHOPPING', title: '장보기', assigneeUserId: 'bob' })).json()) as any).task
    // Bob becomes a VIEWER after the fact (legacy data shape).
    await query("UPDATE family_members SET role='VIEWER' WHERE user_id='bob' AND family_id='f1'")

    // Re-sending the stored assignee unchanged must not block the edit...
    const sameAssignee = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', {
      version: 1, title: '장보기 수정', assigneeUserId: 'bob',
    })
    expect(sameAssignee.status).toBe(200)
    expect(((await sameAssignee.json()) as any).task).toMatchObject({ assigneeUserId: 'bob', version: 2 })

    // ...and omitting it (what the web form now does for non-CHORE) keeps it.
    const omitted = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 2, title: '장보기 재수정' })
    expect(omitted.status).toBe(200)
    expect(((await omitted.json()) as any).task).toMatchObject({ assigneeUserId: 'bob', version: 3 })

    // Actually changing the assignee is still validated.
    expect((await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 3, assigneeUserId: 'carol' })).status).toBe(400)
    const changed = await req(`${tasksUrl('f1')}/${task.id}`, 'PATCH', { version: 3, assigneeUserId: 'alice' })
    expect(changed.status).toBe(200)
    expect(((await changed.json()) as any).task).toMatchObject({ assigneeUserId: 'alice', version: 4 })
  })

  it('links notice notifications to the notice tab', async () => {
    await createTask({ kind: 'NOTICE', title: '공지입니다' })
    const rows = (await env.DB.prepare("SELECT link_url FROM notifications WHERE type='TASK_NOTICE'").all() as any).results
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r: any) => String(r.link_url).includes('tab=notice'))).toBe(true)
  })

  it('closes polls atomically (second close keeps first closed_at) and classifies vote failures', async () => {
    const poll = ((await (await createPoll({ question: '메뉴?', options: ['A', 'B'] })).json()) as any).poll
    const [optA] = poll.options

    expect((await req(`${pollsUrl('f1')}/${poll.id}/close`, 'POST', {}, 's-alice')).status).toBe(200)
    await query("UPDATE family_polls SET closed_at='2026-01-01T00:00:00.000Z' WHERE id=?", poll.id)
    const secondClose = await req(`${pollsUrl('f1')}/${poll.id}/close`, 'POST', {}, 's-alice')
    expect(secondClose.status).toBe(200)
    expect(((await secondClose.json()) as any).poll.closedAt).toBe('2026-01-01T00:00:00.000Z')

    // Closed poll wins over a foreign option; a deleted poll is a plain 404.
    const lateForeign = await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: 'missing-option' }, 's-bob')
    expect(lateForeign.status).toBe(409)
    expect(((await lateForeign.json()) as any).error.code).toBe('POLL_CLOSED')

    const gone = ((await (await createPoll({ question: '삭제?', options: ['A', 'B'] })).json()) as any).poll
    expect((await req(`${pollsUrl('f1')}/${gone.id}`, 'DELETE', undefined, 's-alice')).status).toBe(200)
    const lateGone = await req(`${pollsUrl('f1')}/${gone.id}/vote`, 'PUT', { optionId: optA.id }, 's-bob')
    expect(lateGone.status).toBe(404)
  })
})

describe('Migration 0008', () => {
  it('is idempotent and cascades when a family is deleted', async () => {
    local.exec(migration('0008_tasks.sql'))
    local.exec(migration('0008_tasks.sql'))

    const task = ((await (await createTask({ kind: 'SHOPPING', title: 'f2 item' }, 's-dave', 'f2')).json()) as any).task
    const poll = ((await (await createPoll({ question: 'Q?', options: ['A', 'B'] }, 's-dave', 'f2')).json()) as any).poll
    await req(`${pollsUrl('f2')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id }, 's-dave')

    await query("DELETE FROM families WHERE id='f2'")
    expect(await count('SELECT count(*) FROM family_tasks WHERE id=?', task.id)).toBe(0)
    expect(await count('SELECT count(*) FROM family_polls WHERE id=?', poll.id)).toBe(0)
    expect(await count('SELECT count(*) FROM family_poll_options WHERE poll_id=?', poll.id)).toBe(0)
    expect(await count('SELECT count(*) FROM family_poll_votes WHERE poll_id=?', poll.id)).toBe(0)
  })

  it('enforces one vote per user at the database level', async () => {
    const poll = ((await (await createPoll({ question: 'Q?', options: ['A', 'B'] })).json()) as any).poll
    await req(`${pollsUrl('f1')}/${poll.id}/vote`, 'PUT', { optionId: poll.options[0].id })
    await expect(
      query(
        'INSERT INTO family_poll_votes(poll_id,option_id,user_id,created_at) VALUES(?,?,?,?)',
        poll.id,
        poll.options[1].id,
        'alice',
        stamp,
      ),
    ).rejects.toThrow()
  })
})
