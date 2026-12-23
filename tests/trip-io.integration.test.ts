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
let raw: SqlDatabase
const stamp = '2026-12-18T00:00:00.000Z'
const expiry = '2099-01-01T00:00:00.000Z'

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function seedUser(uid: string, name = `이름-${uid}`) {
  await query(
    'INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)',
    uid,
    `google-${uid}`,
    `${uid}@secret-email.test`,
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

function req(path: string, method = 'GET', body?: unknown, sid = 's-org') {
  return app.request(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      Cookie: `session=${sid}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  }, env)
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
    PARSE_DAILY_LIMIT: '0', // must not block trip-io even when AI parse limit is 0
  }

  await seedUser('org', '김대표')
  await seedUser('member', '이멤버')
  await seedUser('viewer', '박뷰어')
  await seedUser('guest', '최게스트')
  await seedUser('other', '타가족사용자')

  await query(
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f1','우리집','HOUSEHOLD','[\"trips\"]',?),('f2','남의집','HOUSEHOLD','[\"trips\"]',?)",
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES('fm-1','f1','org','OWNER',?),('fm-2','f1','member','MEMBER',?),('fm-3','f2','other','OWNER',?)",
    stamp,
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trips(id,host_family_id,title,destination,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip-1','f1','겨울 여행','강릉','2026-12-19','2026-12-23','KRW','{}','PLANNING','org',?,?,1),('trip-2','f2','타가족 여행','부산','2026-12-19','2026-12-21','KRW','{}','PLANNING','other',?,?,1)",
    stamp,
    stamp,
    stamp,
    stamp,
  )
  await query(
    "INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-org','trip-1','org','f1','ORGANIZER',?,1),('p-mem','trip-1','member','f1','MEMBER',?,1),('p-v','trip-1','viewer',NULL,'VIEWER',?,1),('p-g','trip-1','guest',NULL,'GUEST',?,1),('p-oth','trip-2','other','f2','ORGANIZER',?,1)",
    stamp,
    stamp,
    stamp,
    stamp,
    stamp,
  )

  await query(
    "INSERT INTO trip_places(id,trip_id,category,name,address,lat,lng,map_provider,link_url,memo,status,version) VALUES('pl-1','trip-1','FOOD','맛집A','강릉시 1',37.75,128.87,'GOOGLE','https://maps.google.com/?q=37.75,128.87','맛있음','SELECTED',1),('pl-foreign','trip-2','FOOD','남의장소','부산',null,null,null,null,null,'CANDIDATE',1)",
  )
  await query(
    "INSERT INTO trip_place_votes(id,trip_id,place_id,user_id,vote,version) VALUES('v-1','trip-1','pl-1','org',1,1)",
  )
  await query(
    "INSERT INTO trip_itinerary_items(id,trip_id,day_number,sort_order,start_time,title,place_name,address,lat,lng,map_provider,map_url,memo,place_id,is_archived,version) VALUES('it-1','trip-1',1,'Vzzzz','10:00','도착','맛집A','강릉시 1',37.75,128.87,'GOOGLE','https://maps.google.com/?q=37.75,128.87','점심','pl-1',0,1),('it-foreign','trip-2',1,'Vzzzz','09:00','타여행일정',null,null,null,null,null,null,null,null,0,1)",
  )
  await query(
    "INSERT INTO trip_bookings(id,trip_id,category,title,confirmation_code,start_at,end_at,address,memo,version) VALUES('bk-1','trip-1','STAY','강릉 호텔','CONF-99','2026-12-19T15:00','2026-12-23T11:00','강릉시 해변로','체크인 15시',1)",
  )
  await query(
    "INSERT INTO trip_checklist_items(id,trip_id,scope,title,assignee_user_id,is_checked,sort_order,version) VALUES('ck-shared','trip-1','SHARED','충전기','org',0,'Vzzzz',1),('ck-mem-personal','trip-1','PERSONAL','멤버 개인짐','member',1,'W0001',1)",
  )
  await query(
    "INSERT INTO trip_expenses(id,trip_id,paid_by_user_id,category,title,original_amount,original_currency,exchange_rate,base_amount,pool_covered_amount,spent_at,version) VALUES('ex-1','trip-1','org','FOOD','저녁식사',50000,'KRW',1,50000,0,?,1)",
    stamp,
  )
})

describe('Trip JSON export / import API integration', () => {
  it('enforces auth and family/trip permissions on export, preview, and apply', async () => {
    // Unauthenticated
    expect((await app.request('http://localhost/api/v1/trips/trip-1/export', {}, env)).status).toBe(401)

    // Other family / non-participant -> 404
    expect((await req('/trips/trip-1/export', 'GET', undefined, 's-other')).status).toBe(404)
    expect((await req('/trips/trip-1/import/preview', 'POST', {}, 's-other')).status).toBe(404)
    expect((await req('/trips/trip-1/import/apply', 'POST', {}, 's-other')).status).toBe(404)

    // VIEWER and GUEST -> 403
    for (const sid of ['s-viewer', 's-guest']) {
      expect((await req('/trips/trip-1/export', 'GET', undefined, sid)).status).toBe(403)
      expect((await req('/trips/trip-1/import/preview', 'POST', {}, sid)).status).toBe(403)
      expect((await req('/trips/trip-1/import/apply', 'POST', {}, sid)).status).toBe(403)
    }

    // ORGANIZER & MEMBER -> 200 on export
    expect((await req('/trips/trip-1/export', 'GET', undefined, 's-org')).status).toBe(200)
    expect((await req('/trips/trip-1/export', 'GET', undefined, 's-member')).status).toBe(200)
  })

  it('export contains only allowed phase-1 data without PII, tokens, userIds, expenses, votes, or participants', async () => {
    const res = await req('/trips/trip-1/export', 'GET', undefined, 's-org')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')

    const text = await res.text()
    const data = JSON.parse(text)

    expect(data.schemaVersion).toBe(1)
    expect(data.trip).toEqual({
      id: 'trip-1',
      title: '겨울 여행',
      destination: '강릉',
      startDate: '2026-12-19',
      endDate: '2026-12-23',
    })
    expect(Object.keys(data).sort()).toEqual([
      '_guide',
      '_schema',
      'bookings',
      'checklists',
      'itinerary',
      'places',
      'schemaVersion',
      'trip',
    ])
    expect(data._guide).toBeDefined()
    expect(data._schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    expect(data.itinerary).toHaveLength(1)
    expect(data.bookings).toHaveLength(1)
    // org should see ck-shared, NOT member's personal item
    expect(data.checklists.map((c: any) => c.id)).toEqual(['ck-shared'])
    expect(data.places).toHaveLength(1)

    // No PII / tokens / internal userId / excluded modules anywhere
    for (const forbidden of [
      'secret-email.test',
      '김대표',
      '이멤버',
      'assigneeUserId',
      'createdBy',
      'hostFamilyId',
      'paidByUserId',
      'userId',
      'token',
      '저녁식사',
      '멤버 개인짐',
      'p-org',
      'v-1',
      'ex-1',
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('round-trip: export -> import/preview without changes classifies every row as unchanged', async () => {
    const exported = await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()
    const previewRes = await req('/trips/trip-1/import/preview', 'POST', exported, 's-org')
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as any
    expect(preview.errors).toEqual([])
    expect(preview.summary).toEqual({
      add: 0,
      update: 0,
      delete: 0,
      unchanged: 4,
      conflict: 0,
    })
    expect(preview.items.every((item: any) => item.status === 'unchanged')).toBe(true)
  })

  it('preview classifies add/update/delete/unchanged/conflict, ignores omitted rows, and rejects invalid/foreign payloads without touching parse quota', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any

    // Simulate concurrent DB change on bk-1 so its version becomes 2
    await query("UPDATE trip_bookings SET version = 2, memo = 'DB변경' WHERE id = 'bk-1'")

    const edited = {
      ...exported,
      itinerary: [
        ...exported.itinerary,
        { dayNumber: 2, startTime: '14:00', title: '카페 투어' },
      ],
      bookings: [
        { ...exported.bookings[0], memo: '내 수정' }, // version 1 vs DB 2 -> conflict
      ],
      checklists: [
        { id: 'ck-shared', version: 1, _delete: true },
      ],
      places: [], // pl-1 omitted -> MUST NOT be deleted
    }

    const previewRes = await req('/trips/trip-1/import/preview', 'POST', edited, 's-org')
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as any
    expect(preview.errors).toEqual([])
    expect(preview.summary).toEqual({
      add: 1,
      update: 0,
      delete: 1,
      unchanged: 1,
      conflict: 1,
    })

    // Unknown key rejected (400)
    const badKey = await req(
      '/trips/trip-1/import/preview',
      'POST',
      { ...exported, unknownKey: 1 },
      's-org',
    )
    expect(badKey.status).toBe(400)

    // Foreign trip row ID reported in errors (rejected on apply)
    const foreignIdPayload = {
      ...exported,
      itinerary: [{ id: 'it-foreign', version: 1, title: '탈취 시도' }],
    }
    const foreignPreview = await req('/trips/trip-1/import/preview', 'POST', foreignIdPayload, 's-org')
    expect(foreignPreview.status).toBe(200)
    expect(((await foreignPreview.json()) as any).errors.length).toBeGreaterThan(0)

    // TripId mismatch rejected (400)
    const tripMismatch = await req(
      '/trips/trip-1/import/preview',
      'POST',
      { ...exported, trip: { ...exported.trip, id: 'trip-2' } },
      's-org',
    )
    expect(tripMismatch.status).toBe(400)

    // > 1MB body rejected with 413
    const hugeBody = JSON.stringify({
      ...exported,
      itinerary: [{ title: 'A'.repeat(1_100_000) }],
    })
    const hugeRes = await req('/trips/trip-1/import/preview', 'POST', hugeBody, 's-org')
    expect(hugeRes.status).toBe(413)

    // > 500 rows rejected with 400
    const tooManyRows = {
      ...exported,
      itinerary: Array.from({ length: 501 }, (_, i) => ({ title: `일정 ${i}` })),
    }
    expect((await req('/trips/trip-1/import/preview', 'POST', tooManyRows, 's-org')).status).toBe(400)

    // Parse quota & cache untouched
    expect(await env.DB.prepare('SELECT count(*) FROM parse_daily_usage').first('count(*)')).toBe(0)
    expect(await env.DB.prepare('SELECT count(*) FROM parse_cache').first('count(*)')).toBe(0)
  })

  it('apply persists approved add/update/delete, increments version, excludes conflicts by default, and supports conflict overwrite when explicitly approved', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any

    // Simulate concurrent edit on bk-1 -> version becomes 2
    await query("UPDATE trip_bookings SET version = 2 WHERE id = 'bk-1'")

    const payload = {
      ...exported,
      itinerary: [
        { ...exported.itinerary[0], title: '도착 수정' }, // update (version 1 -> 2)
        { dayNumber: 2, startTime: '15:00', title: '신규 일정' }, // add
      ],
      bookings: [
        { ...exported.bookings[0], memo: '충돌 덮어쓰기 테스트' }, // conflict (version 1 vs DB 2)
      ],
      checklists: [
        { id: 'ck-shared', version: 1, _delete: true }, // delete
        { scope: 'PERSONAL', title: '새 개인물품', isChecked: false }, // add personal
      ],
      places: [
        { ...exported.places[0], memo: '후보지 메모 수정' }, // update (version 1 -> 2)
      ],
      approvedKeys: ['itinerary:0', 'itinerary:1', 'checklists:0', 'checklists:1', 'places:0'],
    }

    // Apply WITHOUT overwriteConflictKeys -> conflict bk-1 MUST be skipped, others applied
    const applyRes = await req('/trips/trip-1/import/apply', 'POST', payload, 's-org')
    expect(applyRes.status).toBe(200)
    const applyJson = (await applyRes.json()) as any
    expect(applyJson.applied).toEqual({
      added: 2,
      updated: 2,
      deleted: 1,
      skippedConflicts: 1,
    })

    // Verify DB state & version bumps
    const it1 = await env.DB.prepare("SELECT title, version FROM trip_itinerary_items WHERE id='it-1'").first<any>()
    expect(it1).toEqual({ title: '도착 수정', version: 2 })

    const newIt = await env.DB.prepare("SELECT title, day_number, version FROM trip_itinerary_items WHERE title='신규 일정'").first<any>()
    expect(newIt).toEqual({ title: '신규 일정', day_number: 2, version: 1 })

    const ckDeleted = await env.DB.prepare("SELECT count(*) FROM trip_checklist_items WHERE id='ck-shared'").first('count(*)')
    expect(ckDeleted).toBe(0)

    const ckPersonal = await env.DB.prepare("SELECT assignee_user_id, scope FROM trip_checklist_items WHERE title='새 개인물품'").first<any>()
    expect(ckPersonal).toEqual({ assignee_user_id: 'org', scope: 'PERSONAL' })

    const pl1 = await env.DB.prepare("SELECT memo, version FROM trip_places WHERE id='pl-1'").first<any>()
    expect(pl1).toEqual({ memo: '후보지 메모 수정', version: 2 })

    // bk-1 was NOT overwritten (still version 2, original memo)
    const bk1 = await env.DB.prepare("SELECT memo, version FROM trip_bookings WHERE id='bk-1'").first<any>()
    expect(bk1).toEqual({ memo: '체크인 15시', version: 2 })

    // Now explicitly overwrite the conflict key ('bookings:0') with pinned expectedVersion: 2
    const overwritePayload = {
      schemaVersion: 1,
      trip: exported.trip,
      itinerary: [],
      bookings: [{ ...exported.bookings[0], memo: '충돌 덮어쓰기 완료' }],
      checklists: [],
      places: [],
      approvedKeys: [],
      overwriteConflictKeys: [{ key: 'bookings:0', expectedVersion: 2 }],
    }
    const overwriteRes = await req('/trips/trip-1/import/apply', 'POST', overwritePayload, 's-org')
    expect(overwriteRes.status).toBe(200)
    const bkAfterOverwrite = await env.DB.prepare("SELECT memo, version FROM trip_bookings WHERE id='bk-1'").first<any>()
    expect(bkAfterOverwrite).toEqual({ memo: '충돌 덮어쓰기 완료', version: 3 })
  })

  it('rejects overwriteConflictKeys with 409 if DB version advanced further between preview and apply', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any

    // Preview sees DB at version 2
    await query("UPDATE trip_bookings SET version = 2, memo = 'v2 내용' WHERE id = 'bk-1'")
    const previewRes = await req(
      '/trips/trip-1/import/preview',
      'POST',
      {
        ...exported,
        bookings: [{ ...exported.bookings[0], memo: 'A의 덮어쓰기' }],
      },
      's-org',
    )
    expect(previewRes.status).toBe(200)
    const previewJson = (await previewRes.json()) as any
    expect(previewJson.items.find((i: any) => i.key === 'bookings:0')?.currentVersion).toBe(2)

    // Another user edits bk-1 again before A clicks apply -> DB becomes version 3
    await query("UPDATE trip_bookings SET version = 3, memo = 'B의 최신 v3 내용' WHERE id = 'bk-1'")

    const applyRes = await req(
      '/trips/trip-1/import/apply',
      'POST',
      {
        ...exported,
        itinerary: [],
        checklists: [],
        places: [],
        bookings: [{ ...exported.bookings[0], memo: 'A의 덮어쓰기' }],
        approvedKeys: [],
        overwriteConflictKeys: [{ key: 'bookings:0', expectedVersion: 2 }],
      },
      's-org',
    )
    expect(applyRes.status).toBe(409)
    expect((await applyRes.json()) as any).toMatchObject({ error: { code: 'VERSION_CONFLICT' } })

    // DB v3 must remain untouched
    const bk1 = await env.DB.prepare("SELECT memo, version FROM trip_bookings WHERE id='bk-1'").first<any>()
    expect(bk1).toEqual({ memo: 'B의 최신 v3 내용', version: 3 })
  })

  it('excludes _delete and conflict when approvedKeys is omitted, respects approvedKeys: [], and never overwrites conflicts via approvedKeys', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any
    await query("UPDATE trip_bookings SET version = 2 WHERE id = 'bk-1'")

    // 1. approvedKeys omitted -> add/update apply, _delete and conflict are excluded
    const omittedRes = await req(
      '/trips/trip-1/import/apply',
      'POST',
      {
        ...exported,
        itinerary: [{ ...exported.itinerary[0], title: '제목 변경' }],
        bookings: [{ ...exported.bookings[0], memo: '충돌' }],
        checklists: [{ id: 'ck-shared', version: 1, _delete: true }],
        places: [{ category: 'CAFE', name: '신규 카페' }],
      },
      's-org',
    )
    expect(omittedRes.status).toBe(200)
    expect((await omittedRes.json()) as any).toMatchObject({
      applied: { added: 1, updated: 1, deleted: 0, skippedConflicts: 1 },
    })
    expect(await env.DB.prepare("SELECT count(*) FROM trip_checklist_items WHERE id='ck-shared'").first('count(*)')).toBe(1)

    // 2. approvedKeys: [] (and putting conflict key into approvedKeys) -> nothing applied, conflict skipped
    const emptyApprovedRes = await req(
      '/trips/trip-1/import/apply',
      'POST',
      {
        ...exported,
        itinerary: [{ dayNumber: 2, title: '추가되면 안됨' }],
        bookings: [{ ...exported.bookings[0], memo: '충돌 덮어쓰기 금지' }],
        checklists: [],
        places: [],
        approvedKeys: ['bookings:0'], // conflict key in approvedKeys must NOT overwrite
      },
      's-org',
    )
    expect(emptyApprovedRes.status).toBe(200)
    expect((await emptyApprovedRes.json()) as any).toMatchObject({
      applied: { added: 0, updated: 0, deleted: 0, skippedConflicts: 1 },
    })
    expect(await env.DB.prepare("SELECT count(*) FROM trip_itinerary_items WHERE title='추가되면 안됨'").first('count(*)')).toBe(0)
    expect(await env.DB.prepare("SELECT memo FROM trip_bookings WHERE id='bk-1'").first('memo')).toBe('체크인 15시')
  })

  it('returns warnings in preview when itinerary references a place deleted in the same batch', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any
    const previewRes = await req(
      '/trips/trip-1/import/preview',
      'POST',
      {
        ...exported,
        itinerary: [
          exported.itinerary[0],
          { title: '새 일정', placeId: 'pl-1' },
        ],
        places: [{ id: 'pl-1', version: 1, _delete: true }],
      },
      's-org',
    )
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as any
    expect(preview.errors).toEqual([])
    expect(preview.warnings.some((w: any) => w.code === 'DELETED_PLACE_REFERENCE' && w.entity === 'itinerary' && w.field === 'placeId')).toBe(true)
    expect(preview.warnings.some((w: any) => w.code === 'PLACE_DELETE_CASCADE' && w.entity === 'places')).toBe(true)
  })

  it('guardStmt rolls back the entire batch with 409 APPLY_FAILED when a row version changes mid-batch', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any

    // Trigger bumps pl-1 version right before it-1 is updated, causing pl-1 or it-1 version WHERE guard to match 0 rows
    await query(
      "CREATE TRIGGER bump_it_version_mid_batch AFTER INSERT ON trip_places BEGIN UPDATE trip_itinerary_items SET version = version + 1 WHERE id = 'it-1'; END",
    )

    const res = await req(
      '/trips/trip-1/import/apply',
      'POST',
      {
        ...exported,
        places: [{ category: 'CAFE', name: '새 장소' }],
        itinerary: [{ ...exported.itinerary[0], title: '경합 롤백 대상' }],
        bookings: [],
        checklists: [],
        approvedKeys: ['places:0', 'itinerary:0'],
      },
      's-org',
    )

    expect(res.status).toBe(409)
    expect((await res.json()) as any).toMatchObject({ error: { code: 'APPLY_FAILED' } })

    // Both the place insert and itinerary update must be rolled back
    expect(await env.DB.prepare("SELECT count(*) FROM trip_places WHERE name='새 장소'").first('count(*)')).toBe(0)
    expect(await env.DB.prepare("SELECT title, version FROM trip_itinerary_items WHERE id='it-1'").first<any>()).toEqual({
      title: '도착',
      version: 1,
    })
  })

  it('apply rolls back the entire transaction if any single row fails validation or DB constraint', async () => {
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any

    // Case 1: One row has foreign ID -> entire apply fails, nothing changes
    const badRowPayload = {
      ...exported,
      itinerary: [
        { ...exported.itinerary[0], title: '반영되면 안됨' },
        { id: 'it-foreign', version: 1, title: '타여행' },
      ],
    }
    const res1 = await req('/trips/trip-1/import/apply', 'POST', badRowPayload, 's-org')
    expect(res1.status).toBe(400)
    expect(await env.DB.prepare("SELECT title, version FROM trip_itinerary_items WHERE id='it-1'").first<any>()).toEqual({
      title: '도착',
      version: 1,
    })

    // Case 2: DB trigger aborts second mutation in D1 batch -> first mutation is rolled back
    await query("CREATE TRIGGER fail_second_insert BEFORE INSERT ON trip_bookings BEGIN SELECT RAISE(ABORT,'boom'); END")
    const rollbackPayload = {
      ...exported,
      itinerary: [{ ...exported.itinerary[0], title: '롤백되어야함' }],
      bookings: [{ category: 'ETC', title: '실패할 예약' }],
    }
    const res2 = await req('/trips/trip-1/import/apply', 'POST', rollbackPayload, 's-org')
    expect(res2.status).toBeGreaterThanOrEqual(400)
    expect(await env.DB.prepare("SELECT title, version FROM trip_itinerary_items WHERE id='it-1'").first<any>()).toEqual({
      title: '도착',
      version: 1,
    })
    expect(await env.DB.prepare('SELECT count(*) FROM trip_bookings').first('count(*)')).toBe(1)
  })

  it('export includes _guide/_schema even when trip has no rows, and tampered _guide/_schema does not affect preview/apply', async () => {
    await query("INSERT INTO trips(id,host_family_id,title,destination,start_date,end_date,base_currency,default_exchange_rates,status,created_by,created_at,updated_at,version) VALUES('trip-empty','f1','빈 여행',null,'2026-12-19','2026-12-20','KRW','{}','PLANNING','org',?,?,1)", stamp, stamp)
    await query("INSERT INTO trip_participants(id,trip_id,user_id,source_family_id,role,joined_at,version) VALUES('p-empty','trip-empty','org','f1','ORGANIZER',?,1)", stamp)

    const emptyRes = await req('/trips/trip-empty/export', 'GET', undefined, 's-org')
    expect(emptyRes.status).toBe(200)
    const emptyJson = (await emptyRes.json()) as any
    expect(emptyJson._guide.rules.length).toBeGreaterThan(0)
    expect(emptyJson._guide.examples.itinerary).toBeDefined()
    expect(emptyJson._guide.examples.bookings).toBeDefined()
    expect(emptyJson._guide.examples.checklists).toBeDefined()
    expect(emptyJson._guide.examples.places).toBeDefined()
    expect(emptyJson._schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    // Preview with modified _guide/_schema on trip-1 -> still unchanged
    const exported = (await (await req('/trips/trip-1/export', 'GET', undefined, 's-org')).json()) as any
    const previewRes = await req(
      '/trips/trip-1/import/preview',
      'POST',
      {
        ...exported,
        _guide: ['modified'],
        _schema: { changed: true },
        _extraNote: 'ignored',
      },
      's-org',
    )
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as any
    expect(preview.summary).toEqual({
      add: 0,
      update: 0,
      delete: 0,
      unchanged: 4,
      conflict: 0,
    })
  })

  it('GET /trips/:tripId/export/schema enforces auth/permissions and returns schema + guide without trip data or PII', async () => {
    // Unauthenticated
    expect((await app.request('http://localhost/api/v1/trips/trip-1/export/schema', {}, env)).status).toBe(401)

    // Other family -> 404
    expect((await req('/trips/trip-1/export/schema', 'GET', undefined, 's-other')).status).toBe(404)

    // Non-existent trip -> 404
    expect((await req('/trips/trip-nonexistent/export/schema', 'GET', undefined, 's-org')).status).toBe(404)

    // VIEWER and GUEST -> 403
    for (const sid of ['s-viewer', 's-guest']) {
      expect((await req('/trips/trip-1/export/schema', 'GET', undefined, sid)).status).toBe(403)
    }

    // ORGANIZER & MEMBER -> 200
    expect((await req('/trips/trip-1/export/schema', 'GET', undefined, 's-member')).status).toBe(200)
    const res = await req('/trips/trip-1/export/schema', 'GET', undefined, 's-org')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')

    const text = await res.text()
    const body = JSON.parse(text)
    expect(Object.keys(body).sort()).toEqual(['_guide', '_schema', 'schemaVersion'])
    expect(body.schemaVersion).toBe(1)
    expect(body._guide.rules.length).toBeGreaterThan(0)
    expect(body._schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    // No trip data or PII in schema endpoint
    for (const forbidden of [
      '겨울 여행',
      '강릉',
      'trip-1',
      '맛집A',
      '강릉 호텔',
      '충전기',
      'secret-email.test',
      '김대표',
      '이멤버',
      'f1',
      'google-org',
      'p-org',
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })
})
