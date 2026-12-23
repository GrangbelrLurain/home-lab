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

const eventsUrl = (familyId: string) => `/families/${familyId}/events`

async function createEvent(body: Record<string, unknown>, sid = 's-alice', familyId = 'f1') {
  return req(eventsUrl(familyId), 'POST', body, sid)
}

async function listEvents(sid = 's-alice', familyId = 'f1', from = '2026-12-01', to = '2026-12-31') {
  const res = await req(`${eventsUrl(familyId)}?from=${from}&to=${to}`, 'GET', undefined, sid)
  expect(res.status).toBe(200)
  return ((await res.json()) as any).items as any[]
}

async function listUpcoming(sid = 's-alice', familyId = 'f1', queryString = '') {
  const res = await req(`${eventsUrl(familyId)}/upcoming${queryString}`, 'GET', undefined, sid)
  expect(res.status).toBe(200)
  return ((await res.json()) as any).items as any[]
}

function kstTodayParts(): { today: string; tomorrow: string; monthDayDaysAgo: string } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)!.value
  const today = `${get('year')}-${get('month')}-${get('day')}`
  const shifted = (deltaDays: number) => {
    const d = new Date(`${today}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + deltaDays)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  return { today, tomorrow: shifted(1), monthDayDaysAgo: shifted(-30).slice(5) }
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  const raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0004_trips.sql', '0012_trip_kind_tools.sql', '0009_calendar.sql']) {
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
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f1','Family One','HOUSEHOLD','[\"tasks\",\"calendar\"]',?),('f2','Family Two','HOUSEHOLD','[\"tasks\",\"calendar\"]',?),('f3','Old Family','HOUSEHOLD','[\"trips\"]',?)",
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

describe('Calendar permission matrix', () => {
  it('lets OWNER and MEMBER write, VIEWER read-only (403 on writes)', async () => {
    const byOwner = await createEvent({ kind: 'EVENT', title: '가족 여행', startDate: '2026-12-24' })
    expect(byOwner.status).toBe(201)
    const event = ((await byOwner.json()) as any).event
    expect(event).toMatchObject({ kind: 'EVENT', title: '가족 여행', startDate: '2026-12-24', endDate: '2026-12-24', isAllDay: true, repeat: 'NONE', version: 1, familyId: 'f1' })

    expect((await createEvent({ kind: 'EVENT', title: '장보기', startDate: '2026-12-25' }, 's-bob')).status).toBe(201)

    expect((await req(`${eventsUrl('f1')}?from=2026-12-01&to=2026-12-31`, 'GET', undefined, 's-carol')).status).toBe(200)
    expect((await listEvents('s-carol')).map((e) => e.title)).toEqual(['가족 여행', '장보기'])

    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25' }, 's-carol')).status).toBe(403)
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, title: 'No' }, 's-carol')).status).toBe(403)
    expect((await req(`${eventsUrl('f1')}/${event.id}?version=1`, 'DELETE', undefined, 's-carol')).status).toBe(403)
  })

  it('hides everything from non-members and trip guests with 404', async () => {
    const created = ((await (await createEvent({ kind: 'EVENT', title: '여행', startDate: '2026-12-24' })).json()) as any).event

    for (const sid of ['s-dave', 's-frank', 's-gina']) {
      expect((await req(`${eventsUrl('f1')}?from=2026-12-01&to=2026-12-31`, 'GET', undefined, sid)).status).toBe(404)
      expect((await req(eventsUrl('f1'), 'POST', { kind: 'EVENT', title: 'X', startDate: '2026-12-25' }, sid)).status).toBe(404)
      expect((await req(`${eventsUrl('f1')}/${created.id}`, 'PATCH', { version: 1, title: 'No' }, sid)).status).toBe(404)
      expect((await req(`${eventsUrl('f1')}/upcoming`, 'GET', undefined, sid)).status).toBe(404)
    }
    expect((await req(eventsUrl('f1'), 'GET', undefined, '')).status).toBe(401)
  })

  it('isolates families from each other (IDOR)', async () => {
    const mine = ((await (await createEvent({ kind: 'EVENT', title: 'f1 일정', startDate: '2026-12-24' })).json()) as any).event
    const theirs = ((await (await createEvent({ kind: 'EVENT', title: 'f2 일정', startDate: '2026-12-24' }, 's-dave', 'f2')).json()) as any).event

    expect((await listEvents('s-alice', 'f1')).map((e) => e.id)).toEqual([mine.id])
    expect((await listEvents('s-dave', 'f2')).map((e) => e.id)).toEqual([theirs.id])
    expect((await req(`${eventsUrl('f2')}/${mine.id}`, 'PATCH', { version: 1, title: 'No' }, 's-dave')).status).toBe(404)
    expect((await req(`${eventsUrl('f2')}/${mine.id}?version=1`, 'DELETE', undefined, 's-dave')).status).toBe(404)
  })

  it('returns 403 FEATURE_DISABLED when the calendar module is off for the family', async () => {
    const get = await req(`${eventsUrl('f3')}?from=2026-12-01&to=2026-12-31`, 'GET', undefined, 's-erin')
    expect(get.status).toBe(403)
    expect(((await get.json()) as any).error.code).toBe('FEATURE_DISABLED')
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25' }, 's-erin', 'f3')).status).toBe(403)
    expect((await req(`${eventsUrl('f3')}/upcoming`, 'GET', undefined, 's-erin')).status).toBe(403)
    expect((await req(`${eventsUrl('f3')}?from=2026-12-01&to=2026-12-31`, 'GET', undefined, 's-alice')).status).toBe(404)
  })

  it('enables calendar by default for newly created families (existing families untouched)', async () => {
    const res = await req('/families', 'POST', { name: 'New Family', type: 'HOUSEHOLD' }, 's-frank')
    expect(res.status).toBe(201)
    const body = (await res.json()) as any
    expect(body.family.enabledFeatures).toContain('calendar')

    const list = await req(`${eventsUrl(body.family.id)}?from=2026-12-01&to=2026-12-31`, 'GET', undefined, 's-frank')
    expect(list.status).toBe(200)
    expect(((await list.json()) as any).items).toEqual([])

    const stored = await env.DB.prepare("SELECT enabled_features FROM families WHERE id='f3'").first('enabled_features')
    expect(JSON.parse(stored as string)).toEqual(['trips'])
  })
})

describe('Calendar CRUD, defaults and validation', () => {
  it('validates kind, dates, times, title and person membership', async () => {
    expect((await createEvent({ kind: 'BOGUS', title: 'X', startDate: '2026-12-25' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: '   ', startDate: '2026-12-25' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-02-30' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25', endDate: '2026-12-24' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25', isAllDay: false })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25', isAllDay: false, startTime: '9am' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: 'X', startDate: '2026-12-25', isAllDay: false, startTime: '10:00', endTime: '09:00' })).status).toBe(400)
    expect((await createEvent({ kind: 'BIRTHDAY', title: '생일', startDate: '2010-01-01', personUserId: 'dave' })).status).toBe(400)
    expect((await createEvent({ kind: 'BIRTHDAY', title: '생일', startDate: '2010-01-01', personUserId: 'ghost' })).status).toBe(400)
  })

  it('applies defaults: birthday repeats yearly, timed events keep times, all-day drops times', async () => {
    const birthday = await createEvent({ kind: 'BIRTHDAY', title: '아빠 생신', startDate: '1960-05-05', personUserId: 'bob' })
    expect(birthday.status).toBe(201)
    expect(((await birthday.json()) as any).event).toMatchObject({ repeat: 'YEARLY', endDate: '1960-05-05', isAllDay: true, startTime: null, personUserId: 'bob' })

    const anniversary = await createEvent({ kind: 'ANNIVERSARY', title: '결혼기념일', startDate: '2020-12-25' })
    expect(((await anniversary.json()) as any).event.repeat).toBe('YEARLY')

    const timed = await createEvent({ kind: 'EVENT', title: '점심 약속', startDate: '2026-12-24', isAllDay: false, startTime: '12:00', endTime: '13:00' })
    expect(timed.status).toBe(201)
    expect(((await timed.json()) as any).event).toMatchObject({ isAllDay: false, startTime: '12:00', endTime: '13:00', repeat: 'NONE' })

    const allDayWithTimes = await createEvent({ kind: 'EVENT', title: '종일 행사', startDate: '2026-12-26', isAllDay: true, startTime: '09:00', endTime: '10:00' })
    expect(((await allDayWithTimes.json()) as any).event).toMatchObject({ startTime: null, endTime: null })
  })

  it('enforces optimistic locking on PATCH and DELETE (409 on stale version)', async () => {
    const event = ((await (await createEvent({ kind: 'EVENT', title: '회의', startDate: '2026-12-24' })).json()) as any).event

    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { title: 'No' })).status).toBe(400)

    const stale = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 99, title: 'Stale' })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as any).error.code).toBe('VERSION_CONFLICT')

    const ok = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, title: '주간 회의' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as any).event).toMatchObject({ title: '주간 회의', version: 2 })

    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, title: 'Again' })).status).toBe(409)

    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'DELETE')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}/${event.id}?version=1`, 'DELETE')).status).toBe(409)
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'DELETE', { version: 2 })).status).toBe(200)
    expect(await count('SELECT count(*) FROM family_events WHERE id=?', event.id)).toBe(0)
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 3, title: 'X' })).status).toBe(404)
  })

  it('rejects event spans over 365 days on create and update', async () => {
    // The cap is 365 (not 366): a 366-day YEARLY span in a leap year would
    // overlap the next year's occurrence on the anchor day.
    expect((await createEvent({ kind: 'EVENT', title: '너무 김', startDate: '2026-01-01', endDate: '2027-06-01' })).status).toBe(400)
    expect((await createEvent({ kind: 'EVENT', title: '윤년 366일', startDate: '2024-01-01', endDate: '2025-01-01' })).status).toBe(400)
    // Exactly 365 days (leap year 2024-01-01 -> 2024-12-31) is allowed.
    const ok = await createEvent({ kind: 'EVENT', title: '윤년 한 해', startDate: '2024-01-01', endDate: '2024-12-31' })
    expect(ok.status).toBe(201)
    const event = ((await ok.json()) as any).event
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, endDate: '2025-01-01' })).status).toBe(400)
  })

  it('serves a single event by id with the same permission and isolation rules', async () => {
    const event = ((await (await createEvent({ kind: 'BIRTHDAY', title: '생일', startDate: '1990-12-25', personUserId: 'bob' })).json()) as any).event

    const byOwner = await req(`${eventsUrl('f1')}/${event.id}`, 'GET')
    expect(byOwner.status).toBe(200)
    expect(((await byOwner.json()) as any).event).toMatchObject({ id: event.id, title: '생일', repeat: 'YEARLY' })
    // VIEWER may read a single event too
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'GET', undefined, 's-carol')).status).toBe(200)
    // Non-member, other-family IDOR, unknown id, and disabled module
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'GET', undefined, 's-dave')).status).toBe(404)
    expect((await req(`${eventsUrl('f2')}/${event.id}`, 'GET', undefined, 's-dave')).status).toBe(404)
    expect((await req(`${eventsUrl('f1')}/missing-id`, 'GET')).status).toBe(404)
    expect((await req(`${eventsUrl('f3')}/${event.id}`, 'GET', undefined, 's-erin')).status).toBe(403)
  })

  it('validates ranges on update against the merged row', async () => {
    const event = ((await (await createEvent({ kind: 'EVENT', title: '여행', startDate: '2026-12-24', endDate: '2026-12-26' })).json()) as any).event
    expect((await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, endDate: '2026-12-23' })).status).toBe(400)
    const ok = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, endDate: '2026-12-27' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as any).event).toMatchObject({ endDate: '2026-12-27' })
  })
})

describe('Calendar range queries', () => {
  it('rejects ranges over 62 days and invalid/missing bounds', async () => {
    // 62 inclusive days is allowed, 63 is not.
    expect((await req(`${eventsUrl('f1')}?from=2026-01-01&to=2026-03-03`, 'GET')).status).toBe(200)
    expect((await req(`${eventsUrl('f1')}?from=2026-01-01&to=2026-03-04`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}?from=2026-12-01`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}?to=2026-12-31`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}?from=2026-13-01&to=2026-12-31`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}?from=2026-12-31&to=2026-12-01`, 'GET')).status).toBe(400)
  })

  it('expands yearly birthdays into the queried year (2000-02-29 -> 2027-02-28)', async () => {
    await createEvent({ kind: 'BIRTHDAY', title: '윤년 생일', startDate: '2000-02-29', personUserId: 'alice' })
    const feb2027 = await listEvents('s-alice', 'f1', '2027-02-01', '2027-02-28')
    expect(feb2027).toHaveLength(1)
    expect(feb2027[0]).toMatchObject({ title: '윤년 생일', occurrenceStartDate: '2027-02-28', occurrenceEndDate: '2027-02-28' })
    expect(await listEvents('s-alice', 'f1', '2027-03-01', '2027-03-31')).toEqual([])
  })

  it('includes multi-day events overlapping the range edges with shifted occurrences', async () => {
    await createEvent({ kind: 'EVENT', title: '연말 여행', startDate: '2026-12-30', endDate: '2027-01-02' })
    const jan = await listEvents('s-alice', 'f1', '2027-01-01', '2027-01-31')
    expect(jan).toHaveLength(1)
    expect(jan[0]).toMatchObject({ occurrenceStartDate: '2026-12-30', occurrenceEndDate: '2027-01-02' })
    expect(await listEvents('s-alice', 'f1', '2027-01-03', '2027-01-31')).toEqual([])
  })
})

describe('Calendar upcoming anniversaries', () => {
  it('returns soonest birthdays/anniversaries with D-day labels and respects limit', async () => {
    const { today, tomorrow, monthDayDaysAgo } = kstTodayParts()
    const todayMonthDay = today.slice(5)
    const tomorrowMonthDay = tomorrow.slice(5)

    await createEvent({ kind: 'BIRTHDAY', title: '오늘 생일', startDate: `1990-${todayMonthDay}`, personUserId: 'bob' })
    await createEvent({ kind: 'ANNIVERSARY', title: '내일 기념일', startDate: `2020-${tomorrowMonthDay}` })
    await createEvent({ kind: 'EVENT', title: '미래 일정', startDate: today })
    // A yearly birthday already passed this year wraps to next year.
    await createEvent({ kind: 'BIRTHDAY', title: '작년 이미 지난 생일', startDate: `1990-${monthDayDaysAgo}`, personUserId: 'alice' })

    const items = await listUpcoming()
    expect(items.map((i) => i.title)).toEqual(['오늘 생일', '내일 기념일', '작년 이미 지난 생일'])
    expect(items[0]).toMatchObject({ date: today, daysUntil: 0, dDayLabel: 'D-Day' })
    expect(items[1]).toMatchObject({ date: tomorrow, daysUntil: 1, dDayLabel: 'D-1' })
    expect(items[2].daysUntil).toBeGreaterThan(1)
    expect(items[2].dDayLabel).toBe(`D-${items[2].daysUntil}`)

    const limited = await listUpcoming('s-alice', 'f1', '?limit=2')
    expect(limited.map((i) => i.title)).toEqual(['오늘 생일', '내일 기념일'])

    // Plain future events are opt-in via kinds=
    const all = await listUpcoming('s-alice', 'f1', '?kinds=EVENT,BIRTHDAY,ANNIVERSARY&limit=10')
    expect(all.map((i) => i.title)).toContain('미래 일정')

    expect((await req(`${eventsUrl('f1')}/upcoming?limit=0`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}/upcoming?limit=abc`, 'GET')).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}/upcoming?kinds=BOGUS`, 'GET')).status).toBe(400)
  })

  it('does not send in-app notifications for events', async () => {
    await createEvent({ kind: 'ANNIVERSARY', title: '기념일', startDate: '2020-12-25' })
    expect(await count('SELECT count(*) FROM notifications')).toBe(0)
  })
})

describe('Calendar review regression (A/B)', () => {
  it('accepts {isAllDay:false} alone on timed events and validates after merging', async () => {
    const timed = ((await (await createEvent({
      kind: 'EVENT', title: '회의', startDate: '2026-12-24', isAllDay: false, startTime: '09:00', endTime: '10:00',
    })).json()) as any).event
    // Previously rejected by zod before the service could merge the stored time.
    const merged = await req(`${eventsUrl('f1')}/${timed.id}`, 'PATCH', { version: 1, isAllDay: false })
    expect(merged.status).toBe(200)
    expect(((await merged.json()) as any).event).toMatchObject({ isAllDay: false, startTime: '09:00', endTime: '10:00' })

    const allDay = ((await (await createEvent({ kind: 'EVENT', title: '종일', startDate: '2026-12-25' })).json()) as any).event
    // Merged row has no startTime, so switching to timed without one is a 400.
    expect((await req(`${eventsUrl('f1')}/${allDay.id}`, 'PATCH', { version: 1, isAllDay: false })).status).toBe(400)
    const switched = await req(`${eventsUrl('f1')}/${allDay.id}`, 'PATCH', { version: 1, isAllDay: false, startTime: '09:00' })
    expect(switched.status).toBe(200)
    expect(((await switched.json()) as any).event).toMatchObject({ isAllDay: false, startTime: '09:00', endTime: '09:00' })
  })

  it('rejects time-only patches on all-day events instead of silently dropping them', async () => {
    const allDay = ((await (await createEvent({ kind: 'EVENT', title: '종일 행사', startDate: '2026-12-24' })).json()) as any).event
    expect((await req(`${eventsUrl('f1')}/${allDay.id}`, 'PATCH', { version: 1, startTime: '09:00', endTime: '10:00' })).status).toBe(400)
    expect((await req(`${eventsUrl('f1')}/${allDay.id}`, 'PATCH', { version: 1, isAllDay: true, startTime: '09:00' })).status).toBe(400)
    // The stored row is untouched.
    const fresh = ((await (await req(`${eventsUrl('f1')}/${allDay.id}`, 'GET')).json()) as any).event
    expect(fresh).toMatchObject({ isAllDay: true, startTime: null, version: 1 })
  })

  it('keeps a departed person on title-only edits but rejects reassigning them explicitly', async () => {
    const event = ((await (await createEvent({
      kind: 'BIRTHDAY', title: '생일', startDate: '1990-12-25', personUserId: 'bob',
    })).json()) as any).event

    await query("DELETE FROM family_members WHERE user_id='bob'")

    const titleOnly = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 1, title: '새 제목' })
    expect(titleOnly.status).toBe(200)
    expect(((await titleOnly.json()) as any).event).toMatchObject({ title: '새 제목', personUserId: 'bob' })

    const explicit = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 2, personUserId: 'bob' })
    expect(explicit.status).toBe(400)
    expect(((await explicit.json()) as any).error.code).toBe('INVALID_PERSON')

    const cleared = await req(`${eventsUrl('f1')}/${event.id}`, 'PATCH', { version: 2, personUserId: null })
    expect(cleared.status).toBe(200)
    expect(((await cleared.json()) as any).event.personUserId).toBeNull()
  })

  it('still allows a VIEWER as the birthday person (calendar person is a subject)', async () => {
    const created = await createEvent({ kind: 'BIRTHDAY', title: '뷰어 생일', startDate: '1990-12-25', personUserId: 'carol' })
    expect(created.status).toBe(201)
    expect(((await created.json()) as any).event.personUserId).toBe('carol')
  })

  it('allows unrelated edits on legacy 366-day events but caps changed dates (SF2)', async () => {
    // Seed directly: 366-day spans can no longer be created via the API.
    await query(
      "INSERT INTO family_events(id,family_id,kind,title,start_date,end_date,is_all_day,repeat,created_by,created_at,updated_at,version) VALUES('legacy366','f1','EVENT','레거시','2024-01-01','2025-01-01',1,'NONE','alice',?,?,1)",
      stamp,
      stamp,
    )

    const titleOnly = await req(`${eventsUrl('f1')}/legacy366`, 'PATCH', { version: 1, title: '새 제목' })
    expect(titleOnly.status).toBe(200)
    expect(((await titleOnly.json()) as any).event).toMatchObject({ title: '새 제목', version: 2 })

    // The web form always sends start/end; sending the stored dates back is unchanged.
    const webStyle = await req(`${eventsUrl('f1')}/legacy366`, 'PATCH', {
      version: 2, title: '또 제목', startDate: '2024-01-01', endDate: '2025-01-01',
    })
    expect(webStyle.status).toBe(200)

    // Extending the span is a date change and stays capped...
    expect((await req(`${eventsUrl('f1')}/legacy366`, 'PATCH', { version: 3, endDate: '2025-01-02' })).status).toBe(400)
    // ...while shortening it back under the cap is fine.
    const shortened = await req(`${eventsUrl('f1')}/legacy366`, 'PATCH', { version: 3, endDate: '2024-12-31' })
    expect(shortened.status).toBe(200)
    expect(((await shortened.json()) as any).event).toMatchObject({ endDate: '2024-12-31', version: 4 })
  })

  it('dedupes overlapping yearly occurrences in the server occurrence list (MN2)', async () => {
    await query(
      "INSERT INTO family_events(id,family_id,kind,title,start_date,end_date,is_all_day,repeat,created_by,created_at,updated_at,version) VALUES('legacy366y','f1','EVENT','레거시 반복','2024-01-01','2025-01-01',1,'YEARLY','alice',?,?,1)",
      stamp,
      stamp,
    )
    const onSharedDay = (await listEvents('s-alice', 'f1', '2025-01-01', '2025-01-01')).filter((e) => e.id === 'legacy366y')
    expect(onSharedDay).toHaveLength(1)
    expect(onSharedDay[0]).toMatchObject({ occurrenceStartDate: '2025-01-01' })

    const wide = (await listEvents('s-alice', 'f1', '2024-12-01', '2025-01-31')).filter((e) => e.id === 'legacy366y')
    expect(wide.map((e) => [e.occurrenceStartDate, e.occurrenceEndDate])).toEqual([
      ['2024-01-01', '2024-12-31'],
      ['2025-01-01', '2026-01-02'],
    ])
  })

  it('reports in-progress occurrences as today (D-Day) in upcoming', async () => {
    const { today } = kstTodayParts()
    const shifted = (deltaDays: number) => {
      const d = new Date(`${today}T00:00:00Z`)
      d.setUTCDate(d.getUTCDate() + deltaDays)
      const pad = (n: number) => String(n).padStart(2, '0')
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    }
    // YEARLY multi-day birthday whose current occurrence spans today.
    const yearlyStart = `1990-${shifted(-2).slice(5)}`
    const yearlyEndDate = new Date(`${yearlyStart}T00:00:00Z`)
    yearlyEndDate.setUTCDate(yearlyEndDate.getUTCDate() + 4)
    const endPad = (n: number) => String(n).padStart(2, '0')
    const yearlyEnd = `${yearlyEndDate.getUTCFullYear()}-${endPad(yearlyEndDate.getUTCMonth() + 1)}-${endPad(yearlyEndDate.getUTCDate())}`
    expect((await createEvent({
      kind: 'BIRTHDAY', title: '진행 중 생일', startDate: yearlyStart, endDate: yearlyEnd, personUserId: 'bob',
    })).status).toBe(201)

    const items = await listUpcoming()
    const ongoing = items.find((i) => i.title === '진행 중 생일')
    expect(ongoing).toMatchObject({ date: today, daysUntil: 0, dDayLabel: 'D-Day' })
  })
})

describe('Migration 0009', () => {
  it('is idempotent and cascades when a family is deleted', async () => {
    local.exec(migration('0009_calendar.sql'))
    local.exec(migration('0009_calendar.sql'))

    const event = ((await (await createEvent({ kind: 'EVENT', title: 'f2 일정', startDate: '2026-12-24' }, 's-dave', 'f2')).json()) as any).event
    await query("DELETE FROM families WHERE id='f2'")
    expect(await count('SELECT count(*) FROM family_events WHERE id=?', event.id)).toBe(0)
  })

  it('enforces the end_date >= start_date check at the database level', async () => {
    await expect(
      query(
        "INSERT INTO family_events(id,family_id,kind,title,start_date,end_date,is_all_day,repeat,created_by,created_at,updated_at,version) VALUES('bad1','f1','EVENT','x','2026-12-25','2026-12-24',1,'NONE','alice',?,?,1)",
        stamp,
        stamp,
      ),
    ).rejects.toThrow()
  })
})
