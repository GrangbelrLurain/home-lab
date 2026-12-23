import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import app from '../src/server'
import { db, type Env } from '../src/server/db/client'
import {
  buildCalendarFeed,
  DEFAULT_EVENT_MINUTES,
  escapeIcsText,
  foldIcsLine,
  type IcsFeedItem,
  type IcsTripContext,
} from '../src/core/lib/ics'
import { hashApiKey } from '../src/server/services/trip-api-keys/crypto'

class LocalD1 {
  prepareCalls = 0
  constructor(private SQL: SqlJsStatic, private raw: SqlDatabase) {}
  prepare(query: string) { this.prepareCalls++; return this.bind(query, []) }
  private bind(query: string, params: unknown[]) {
    const raw = this.raw
    const exec = <T>(fn: (st: Statement) => T) => { const st = raw.prepare(query); try { st.bind(params as (string | number | null | Uint8Array | boolean)[]); return fn(st) } finally { st.free() } }
    const collect = () => exec(st => { const out: Record<string, unknown>[] = []; while (st.step()) out.push(st.getAsObject()); return out })
    return {
      bind: (...p: unknown[]) => this.bind(query, p),
      all: async () => ({ results: collect(), success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }),
      first: async (col?: string) => { const row = collect()[0]; return col ? row?.[col] ?? null : row ?? null },
      run: async () => { exec(st => { while (st.step()) {} }); return { success: true, meta: { changes: raw.getRowsModified(), last_row_id: raw.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0, duration: 0 } } },
      raw: async () => exec(st => { const rows: unknown[][] = []; while (st.step()) rows.push(st.get()); return rows }),
    }
  }
  async batch(statements: any[]) {
    this.raw.exec('BEGIN')
    try {
      const result = []
      for (const st of statements) result.push(await st.run())
      this.raw.exec('COMMIT')
      return result
    } catch (e) { this.raw.exec('ROLLBACK'); throw e }
  }
  exec(sql: string) { this.raw.exec(sql); return { count: 0, duration: 0 } }
}

let env: Env
let raw: SqlDatabase
let d1: LocalD1
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'
const database = () => db(env)

async function query(sql: string, ...values: unknown[]) { await env.DB.prepare(sql).bind(...values).run() }
async function user(uid: string) {
  await query('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)', uid, `google-${uid}`, `${uid}@example.com`, uid, stamp)
  await query('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', `s-${uid}`, uid, expiry, stamp)
  return `s-${uid}`
}
async function seedTrip(tripId: string, opts: { title?: string; startDate?: string; endDate?: string; status?: string; kind?: string } = {}) {
  await query(
    `INSERT INTO trips(id,host_family_id,title,start_date,end_date,base_currency,default_exchange_rates,status,kind,created_by,created_at,updated_at,version) VALUES(?,'f',?,?,?,?,'{}',?,?,'org',?,?,1)`,
    tripId, opts.title ?? 'Trip', opts.startDate ?? '2026-12-19', opts.endDate ?? '2026-12-23', 'KRW', opts.status ?? 'PLANNING', opts.kind ?? 'TRIP', stamp, stamp,
  )
  await query('INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES(?,?,?,?,?,?,1)', `p-org-${tripId}`, tripId, 'org', 'f', 'ORGANIZER', stamp)
}
async function seedItemRaw(itemId: string, tripId: string, opts: { dayNumber?: number | null; title?: string; isArchived?: number } = {}) {
  await query(
    'INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,start_time,title,is_archived,version) VALUES(?,?,?,\'a\',NULL,?,?,1)',
    itemId, tripId, opts.dayNumber === undefined ? 1 : opts.dayNumber, opts.title ?? itemId, opts.isArchived ?? 0,
  )
}
function req(path: string, method = 'GET', body?: unknown, sid: string | undefined = 's-org', headers: Record<string, string> = {}) {
  const allHeaders: Record<string, string> = { ...headers }
  if (sid) allHeaders.Cookie = `session=${sid}`
  if (body !== undefined) allHeaders['Content-Type'] = 'application/json'
  return app.request(`http://localhost/api/v1${path}`, { method, headers: allHeaders, body: body !== undefined ? JSON.stringify(body) : undefined }, env)
}
function fetchFeed(token: string) {
  return app.request(`http://localhost/api/v1/calendar-feed/${token}.ics`, { method: 'GET' }, env)
}
async function issueFeed(sid = 's-org'): Promise<{ url: string; createdAt: string; token: string }> {
  const res = await req('/me/calendar-feed', 'POST', undefined, sid)
  expect(res.status).toBe(201)
  const body = (await res.json()) as { url: string; createdAt: string }
  const token = /calendar-feed\/([A-Za-z0-9_-]{43})\.ics$/.exec(body.url)?.[1] ?? ''
  expect(token).toHaveLength(43)
  return { ...body, token }
}

const encoder = new TextEncoder()
function unfold(ics: string): string[] {
  const out: string[] = []
  for (const line of ics.split('\r\n')) {
    if (line.startsWith(' ') && out.length) out[out.length - 1] += line.slice(1)
    else out.push(line)
  }
  if (out[out.length - 1] === '') out.pop()
  return out
}
type ParsedEvent = Record<string, string>
function eventsOf(ics: string): ParsedEvent[] {
  const events: ParsedEvent[] = []
  let cur: ParsedEvent | null = null
  for (const line of unfold(ics)) {
    if (line === 'BEGIN:VEVENT') cur = {}
    else if (line === 'END:VEVENT' && cur) { events.push(cur); cur = null }
    else if (cur) {
      const i = line.indexOf(':')
      if (i > 0) cur[line.slice(0, i)] = line.slice(i + 1)
    }
  }
  return events
}
function prop(ev: ParsedEvent, name: string): string | undefined {
  for (const [k, v] of Object.entries(ev)) if (k === name || k.startsWith(`${name};`)) return v
  return undefined
}
function uidOf(ev: ParsedEvent): string { return prop(ev, 'UID') ?? '' }

beforeEach(async () => {
  const SQL = await initSqlJs()
  raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  d1 = new LocalD1(SQL, raw)
  const migrationFiles = readdirSync(resolve(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const file of migrationFiles) {
    d1.exec(readFileSync(resolve(process.cwd(), 'migrations', file), 'utf8'))
  }
  env = { DB: d1 as unknown as D1Database, GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', SESSION_SECRET: 'test', PUSH_MODE: 'mock' }
  await query("INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f','Family','HOUSEHOLD','[\"trips\"]',?)", stamp)
  await user('org'); await user('member'); await user('guest'); await user('other')
  await seedTrip('trip', { title: '겨울 여행' })
  await query("INSERT INTO trip_participants(id,trip_id,user_id,role,joined_at,version) VALUES('p-member','trip','member','MEMBER',?,1),('p-guest','trip','guest','GUEST',?,1)", stamp, stamp)
})

describe('ics builder (unit)', () => {
  const now = new Date('2026-12-20T00:00:00.000Z')
  const trip = (patch: Partial<IcsTripContext> = {}): IcsTripContext =>
    ({ id: 'trip1', title: '겨울 여행', startDate: '2026-12-19', version: 1, ...patch })
  const item = (patch: Partial<IcsFeedItem> = {}): IcsFeedItem =>
    ({ id: 'item1', tripId: 'trip1', dayNumber: 2, startTime: '09:30', title: '박물관', placeName: null, address: null, version: 1, ...patch })
  const build = (items: IcsFeedItem[], t: IcsTripContext = trip(), baseUrl = 'https://example.com') =>
    buildCalendarFeed({ tripsById: new Map([[t.id, t]]), items, baseUrl, now })

  it('escapes TEXT and cannot inject property lines', () => {
    const evil = '악의;제목,쉼표\\역슬래시\r\nBEGIN:VFRAUD\r\nSUMMARY:가짜'
    const ics = build([item({ title: evil })])
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(ics).not.toContain('\r\nBEGIN:VFRAUD')
    const [ev] = eventsOf(ics)
    expect(prop(ev!, 'SUMMARY')).toBe('악의\\;제목\\,쉼표\\\\역슬래시\\nBEGIN:VFRAUD\\nSUMMARY:가짜')
    expect(escapeIcsText('a\tb\x00c\x7fd')).toBe('abcd')
    expect(escapeIcsText('x\ry\nz\r\nw')).toBe('x\\ny\\nz\\nw')
  })

  it('folds at 75 octets without splitting code points and round-trips', () => {
    const longTitle = `${'가'.repeat(40)}😀${'나'.repeat(40)};${'다'.repeat(30)}`
    const ics = build([item({ title: longTitle, placeName: '장'.repeat(35), address: '주'.repeat(35) })])
    for (const line of ics.split('\r\n')) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    }
    const [ev] = eventsOf(ics)
    expect(prop(ev!, 'SUMMARY')).toBe(escapeIcsText(longTitle))
    expect(prop(ev!, 'LOCATION')).toBe(escapeIcsText(`${'장'.repeat(35)}, ${'주'.repeat(35)}`))
    // foldIcsLine itself: continuation lines carry the leading space
    const folded = foldIcsLine(`SUMMARY:${'😀'.repeat(30)}`)
    for (const line of folded.split('\r\n')) expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    expect(folded.split('\r\n').slice(1).every((l) => l.startsWith(' '))).toBe(true)
  })

  it('builds the VCALENDAR header and fixed +0900 VTIMEZONE with CRLF endings', () => {
    const ics = build([item()])
    expect(ics.endsWith('\r\n')).toBe(true)
    expect(ics).not.toMatch(/[^\r]\n/)
    expect(ics).not.toMatch(/\r(?!\n)/)
    const lines = unfold(ics)
    expect(lines.slice(0, 9)).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//home-lab//trip-calendar-feed//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:여행 일정',
      'X-WR-TIMEZONE:Asia/Seoul',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H',
    ])
    expect(lines).toContain('BEGIN:VTIMEZONE')
    expect(lines).toContain('TZOFFSETTO:+0900')
    expect(lines).toContain('TZOFFSETFROM:+0900')
    expect(lines.at(-1)).toBe('END:VCALENDAR')
  })

  it('timed events get DTSTAMP, stable UID, SEQUENCE and a default 60 minute end', () => {
    expect(DEFAULT_EVENT_MINUTES).toBe(60)
    const [ev] = eventsOf(build([item({ version: 3 })], trip({ version: 4 })))
    expect(prop(ev!, 'UID')).toBe('itinerary-item1@home-lab')
    expect(prop(ev!, 'DTSTAMP')).toBe('20261220T000000Z')
    expect(prop(ev!, 'SEQUENCE')).toBe('5')
    expect(prop(ev!, 'DTSTART')).toBe('20261220T093000')
    expect(prop(ev!, 'DTEND')).toBe('20261220T103000')
    expect(prop(ev!, 'TRANSP')).toBeUndefined()
  })

  it('rolls timed ends over midnight, month, year and leap day', () => {
    const cases: Array<{ startDate: string; dayNumber: number; start: string; end: string }> = [
      // 23:30 + 60 minutes rolls into the next day
      { startDate: '2026-12-19', dayNumber: 2, start: '20261220T233000', end: '20261221T003000' },
      // month rollover
      { startDate: '2026-01-31', dayNumber: 2, start: '20260201T233000', end: '20260202T003000' },
      // year rollover
      { startDate: '2026-12-31', dayNumber: 1, start: '20261231T233000', end: '20270101T003000' },
      // leap day: 2024 is a leap year, day 2 lands on Feb 29
      { startDate: '2024-02-28', dayNumber: 2, start: '20240229T233000', end: '20240301T003000' },
      // non-leap year: day 2 lands on Mar 1
      { startDate: '2023-02-28', dayNumber: 2, start: '20230301T233000', end: '20230302T003000' },
    ]
    for (const c of cases) {
      const [ev] = eventsOf(build([item({ dayNumber: c.dayNumber, startTime: '23:30' })], trip({ startDate: c.startDate })))
      expect(prop(ev!, 'DTSTART')).toBe(c.start)
      expect(prop(ev!, 'DTEND')).toBe(c.end)
    }
  })

  it('all-day events use DATE values with an exclusive end and TRANSPARENT', () => {
    const [ev] = eventsOf(build([item({ dayNumber: 3, startTime: null })], trip({ startDate: '2026-12-31' })))
    expect(prop(ev!, 'DTSTART')).toBe('20270102')
    expect(prop(ev!, 'DTEND')).toBe('20270103')
    expect(prop(ev!, 'TRANSP')).toBe('TRANSPARENT')
  })

  it('LOCATION joins place and address once and is omitted when both are empty', () => {
    const [both] = eventsOf(build([item({ placeName: '박물관', address: '서울시 어딘가 1' })]))
    expect(prop(both!, 'LOCATION')).toBe('박물관\\, 서울시 어딘가 1')
    const [same] = eventsOf(build([item({ placeName: '같은곳', address: '같은곳' })]))
    expect(prop(same!, 'LOCATION')).toBe('같은곳')
    const [none] = eventsOf(build([item({ placeName: '  ', address: null })]))
    expect(prop(none!, 'LOCATION')).toBeUndefined()
  })

  it('DESCRIPTION carries the trip title and itinerary link; URL matches; no LAST-MODIFIED', () => {
    const ics = build([item()], trip(), 'https://example.com/')
    const [ev] = eventsOf(ics)
    expect(prop(ev!, 'URL')).toBe('https://example.com/trips/trip1/itinerary')
    expect(prop(ev!, 'DESCRIPTION')).toBe('겨울 여행\\nhttps://example.com/trips/trip1/itinerary')
    expect(ics).not.toContain('LAST-MODIFIED')
    expect(ics).not.toContain('DTSTART;VALUE=DATE-TIME')
  })
})

describe('calendar feed integration (real trip API)', () => {
  async function createItemViaApi(body: Record<string, unknown>) {
    const res = await req('/trips/trip/itinerary', 'POST', body)
    expect(res.status).toBe(201)
    return (await res.json() as { item: { id: string; version: number } }).item
  }

  it('add via API appears; edit keeps UID with higher SEQUENCE; delete removes it', async () => {
    const { token } = await issueFeed()
    const created = await createItemViaApi({ dayNumber: 2, startTime: '09:30', title: '첫 일정', placeName: '역', memo: '비밀메모XYZ' })

    let feedRes = await fetchFeed(token)
    expect(feedRes.status).toBe(200)
    let text = await feedRes.text()
    let events = eventsOf(text)
    expect(events).toHaveLength(1)
    expect(prop(events[0]!, 'SUMMARY')).toBe('첫 일정')
    expect(prop(events[0]!, 'DTSTART')).toBe('20261220T093000')
    expect(text).not.toContain('비밀메모XYZ')
    const uid = uidOf(events[0]!)
    const seqBefore = Number(prop(events[0]!, 'SEQUENCE'))

    const patched = await req(`/trips/trip/itinerary/${created.id}`, 'PATCH', { version: created.version, title: '바뀐 일정' })
    expect(patched.status).toBe(200)

    text = await (await fetchFeed(token)).text()
    events = eventsOf(text)
    expect(events).toHaveLength(1)
    expect(uidOf(events[0]!)).toBe(uid)
    expect(prop(events[0]!, 'SUMMARY')).toBe('바뀐 일정')
    expect(Number(prop(events[0]!, 'SEQUENCE'))).toBeGreaterThan(seqBefore)

    const deletedItem = await req('/trips/trip/itinerary', 'GET')
    const current = (await deletedItem.json() as { items: Array<{ id: string; version: number }> }).items.find((i) => i.id === created.id)!
    const del = await req(`/trips/trip/itinerary/${created.id}?version=${current.version}`, 'DELETE')
    expect(del.status).toBe(200)
    text = await (await fetchFeed(token)).text()
    expect(eventsOf(text)).toHaveLength(0)
    expect(text).not.toContain(uid)
  })

  it('trip start-date change via API keeps UIDs, SEQUENCE never drops, dates stay correct, archived items disappear', async () => {
    const { token } = await issueFeed()
    await createItemViaApi({ dayNumber: 2, startTime: '10:00', title: '날짜 일정' })
    await createItemViaApi({ dayNumber: 1, startTime: null, title: '종일 일정' })

    const before = eventsOf(await (await fetchFeed(token)).text())
    const beforeByUid = new Map(before.map((e) => [uidOf(e), e]))
    expect(before).toHaveLength(2)

    const patchTripDates = async (startDate: string, endDate: string) => {
      const { trip: currentTrip } = await (await req('/trips/trip', 'GET')).json() as { trip: { version: number } }
      const res = await req('/trips/trip', 'PATCH', { version: currentTrip.version, startDate, endDate })
      expect(res.status).toBe(200)
    }

    // Start one day earlier: items stay on their calendar dates (day numbers
    // shift up), UIDs are stable and SEQUENCE never goes down.
    await patchTripDates('2026-12-18', '2026-12-22')
    const shifted = eventsOf(await (await fetchFeed(token)).text())
    expect(shifted).toHaveLength(2)
    for (const ev of shifted) {
      const prev = beforeByUid.get(uidOf(ev))!
      expect(prev).toBeTruthy()
      expect(Number(prop(ev, 'SEQUENCE'))).toBeGreaterThanOrEqual(Number(prop(prev, 'SEQUENCE')))
    }
    const timedAfterShift = shifted.find((e) => prop(e, 'SUMMARY') === '날짜 일정')!
    expect(prop(timedAfterShift, 'DTSTART')).toBe('20261220T100000')
    const allDayAfterShift = shifted.find((e) => prop(e, 'SUMMARY') === '종일 일정')!
    expect(prop(allDayAfterShift, 'DTSTART')).toBe('20261219')
    expect(prop(allDayAfterShift, 'DTEND')).toBe('20261220')

    // Start two days later: the all-day item (Dec 19) falls out of the range
    // and is archived, so it disappears from the feed; the timed item (Dec 20)
    // survives on its calendar date.
    await patchTripDates('2026-12-20', '2026-12-24')
    const finalEvents = eventsOf(await (await fetchFeed(token)).text())
    expect(finalEvents).toHaveLength(1)
    expect(prop(finalEvents[0]!, 'SUMMARY')).toBe('날짜 일정')
    expect(prop(finalEvents[0]!, 'DTSTART')).toBe('20261220T100000')
    expect(Number(prop(finalEvents[0]!, 'SEQUENCE'))).toBeGreaterThanOrEqual(Number(prop(timedAfterShift, 'SEQUENCE')))
  })

  it('merges trips, includes GATHERING and GUEST viewing, excludes cancelled/archived/unassigned/others', async () => {
    await seedTrip('trip2', { title: '두 번째 여행', startDate: '2027-01-05', endDate: '2027-01-07' })
    await seedItemRaw('trip2-item', 'trip2', { title: '두번째일정' })

    await seedTrip('trip-gathering', { title: '모임', kind: 'GATHERING' })
    await seedItemRaw('gathering-item', 'trip-gathering', { title: '모임일정' })

    await seedTrip('trip-cancelled', { title: '취소여행', status: 'CANCELLED' })
    await seedItemRaw('cancelled-item', 'trip-cancelled', { title: '취소일정' })

    await seedTrip('trip-other', { title: '남의 여행' })
    await query("DELETE FROM trip_participants WHERE trip_id='trip-other' AND user_id='org'")
    await query("INSERT INTO trip_participants(id,trip_id,user_id,role,joined_at,version) VALUES('p-other-trip','trip-other','other','ORGANIZER',?,1)", stamp)
    await seedItemRaw('other-item', 'trip-other', { title: '남의일정' })

    await seedItemRaw('archived-item', 'trip', { title: '보관일정', isArchived: 1 })
    await seedItemRaw('unassigned-item', 'trip', { title: '미배정일정', dayNumber: null })
    await createItemViaApi({ dayNumber: 1, startTime: '08:00', title: '메인일정' })

    const { token } = await issueFeed()
    const text = await (await fetchFeed(token)).text()
    expect(text).toContain('메인일정')
    expect(text).toContain('두번째일정')
    expect(text).toContain('모임일정')
    expect(text).not.toContain('취소일정')
    expect(text).not.toContain('보관일정')
    expect(text).not.toContain('미배정일정')
    expect(text).not.toContain('남의일정')

    // GUEST participants can view too: the guest's own feed includes the trip.
    const guest = await issueFeed('s-guest')
    const guestText = await (await fetchFeed(guest.token)).text()
    expect(guestText).toContain('메인일정')
  })

  it('a removed participant loses that trip at the next fetch', async () => {
    await createItemViaApi({ dayNumber: 1, startTime: null, title: '공유 일정' })
    const member = await issueFeed('s-member')
    expect(await (await fetchFeed(member.token)).text()).toContain('공유 일정')

    const remove = await req('/trips/trip/participants/member', 'DELETE')
    expect(remove.status).toBe(200)

    const afterText = await (await fetchFeed(member.token)).text()
    expect(afterText).not.toContain('공유 일정')
  })
})

describe('calendar feed management and token lifecycle', () => {
  it('management routes require a session (401)', async () => {
    expect((await req('/me/calendar-feed', 'GET', undefined, '')).status).toBe(401)
    expect((await req('/me/calendar-feed', 'POST', undefined, '')).status).toBe(401)
    expect((await req('/me/calendar-feed', 'DELETE', undefined, '')).status).toBe(401)
  })

  it('issues a feed, serves it without a cookie with strict headers, and stores only the hash', async () => {
    const issued = await issueFeed()
    expect(issued.createdAt).toBeTruthy()

    const rows = raw.exec('SELECT user_id, token_hash, created_at, last_fetched_at FROM calendar_feeds')[0].values
    expect(rows).toHaveLength(1)
    expect(rows.flat()).not.toContain(issued.token)
    expect(rows[0][1]).toBe(await hashApiKey(issued.token))

    const res = await fetchFeed(issued.token)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="trips.ics"')

    // last_fetched_at is recorded once, then throttled
    const firstFetched = raw.exec('SELECT last_fetched_at FROM calendar_feeds')[0].values[0][0]
    expect(firstFetched).toBeTruthy()
    await fetchFeed(issued.token)
    expect(raw.exec('SELECT last_fetched_at FROM calendar_feeds')[0].values[0][0]).toBe(firstFetched)

    const statusRes = await req('/me/calendar-feed')
    expect(statusRes.status).toBe(200)
    const statusText = await statusRes.text()
    const status = JSON.parse(statusText) as Record<string, unknown>
    expect(Object.keys(status).sort()).toEqual(['active', 'createdAt', 'lastFetchedAt'])
    expect(status.active).toBe(true)
    expect(statusText).not.toContain(issued.token)
    expect(statusText).not.toContain(String(rows[0][1]))
  })

  it('HEAD mirrors GET headers with an empty body; unknown HEAD and POST are 404', async () => {
    const { token } = await issueFeed()
    const headRes = await app.request(`http://localhost/api/v1/calendar-feed/${token}.ics`, { method: 'HEAD' }, env)
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    expect(headRes.headers.get('cache-control')).toBe('private, no-store')
    expect(await headRes.text()).toBe('')

    const unknownHead = await app.request(`http://localhost/api/v1/calendar-feed/${'A'.repeat(43)}.ics`, { method: 'HEAD' }, env)
    expect(unknownHead.status).toBe(404)

    const postRes = await app.request(`http://localhost/api/v1/calendar-feed/${token}.ics`, { method: 'POST' }, env)
    expect(postRes.status).toBe(404)
  })

  it('malformed, unknown, rotated and revoked tokens give an identical 404 (never 401)', async () => {
    const first = await issueFeed()
    const second = await issueFeed()
    expect(second.token).not.toBe(first.token)

    const bodies: string[] = []
    const collect = async (res: Response) => {
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toContain('no-store')
      bodies.push(await res.text())
    }
    await collect(await fetchFeed('not-a-token'))
    await collect(await fetchFeed('A'.repeat(43)))
    await collect(await fetchFeed(first.token)) // rotated away

    await req('/me/calendar-feed', 'DELETE')
    await collect(await fetchFeed(second.token)) // revoked

    for (const body of bodies) expect(body).toBe(bodies[0])
    const parsed = JSON.parse(bodies[0]!) as { error: { code: string } }
    expect(parsed.error.code).toBe('NOT_FOUND')

    // malformed paths under the feed prefix also stay 404, not 401
    const bare = await app.request('http://localhost/api/v1/calendar-feed/', { method: 'GET' }, env)
    expect(bare.status).toBe(404)
    expect(await bare.text()).toBe(bodies[0])
    const extra = await app.request(`http://localhost/api/v1/calendar-feed/${second.token}.ics/extra`, { method: 'GET' }, env)
    expect(extra.status).toBe(404)
  })

  it('POST sets no-store and honors APP_BASE_URL as the public origin', async () => {
    env.APP_BASE_URL = 'https://trips.example.com/'
    const res = await req('/me/calendar-feed', 'POST')
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const body = await res.json() as { url: string }
    expect(body.url.startsWith('https://trips.example.com/api/v1/calendar-feed/')).toBe(true)
    expect(body.url).not.toContain('//api/v1/calendar-feed//')
    expect(body.url.endsWith('.ics')).toBe(true)
  })

  it('DELETE revokes with 204 and is idempotent; status flips to inactive', async () => {
    await issueFeed()
    expect((await req('/me/calendar-feed', 'DELETE')).status).toBe(204)
    expect((await req('/me/calendar-feed', 'DELETE')).status).toBe(204)
    const status = await (await req('/me/calendar-feed')).json() as { active: boolean; createdAt: string | null }
    expect(status).toEqual({ active: false, createdAt: null, lastFetchedAt: null })
  })
})
