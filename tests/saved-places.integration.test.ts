import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type Statement } from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { savedPlaceSchema } from '../src/core/schemas/saved_places'
import app from '../src/server'
import type { Env } from '../src/server/db/client'

class LocalD1 {
  private batchQueue: Promise<void> = Promise.resolve()
  constructor(
    private readonly raw: SqlDatabase,
    private gate?: (query: string) => Promise<void>,
  ) {}
  setGate(gate?: (query: string) => Promise<void>) {
    this.gate = gate
  }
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
      all: async () => {
        const results = collect()
        await this.gate?.(query)
        return { results, success: true, meta: { changes: raw.getRowsModified(), duration: 0 } }
      },
      first: async (col?: string) => {
        const row = collect()[0]
        await this.gate?.(query)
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

async function query(sql: string, ...values: unknown[]) {
  await env.DB.prepare(sql).bind(...values).run()
}

async function seedUser(uid: string, familyId?: string, role?: string) {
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
  if (familyId && role) {
    await query(
      'INSERT INTO family_members(id,family_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
      `fm-${uid}`,
      familyId,
      uid,
      role,
      stamp,
    )
  }
}

function req(path: string, method = 'GET', body?: unknown, sid = 's-alice') {
  return app.request(
    `http://localhost/api/v1${path}`,
    {
      method,
      headers: {
        Cookie: `session=${sid}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  )
}

async function listPlaces(sid = 's-alice', familyId?: string) {
  const res = await req(familyId ? `/saved-places?familyId=${familyId}` : '/saved-places', 'GET', undefined, sid)
  expect(res.status).toBe(200)
  return ((await res.json()) as any).places as any[]
}

async function createPlace(body: Record<string, unknown>, sid = 's-alice') {
  const res = await req('/saved-places', 'POST', body, sid)
  return res
}

function makeBarrier(match: (q: string) => boolean) {
  let waiting = 0
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  return async (q: string) => {
    if (!match(q)) return
    waiting += 1
    if (waiting === 2) release()
    await gate
  }
}

beforeEach(async () => {
  const SQL: SqlJsStatic = await initSqlJs()
  const raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys=ON')
  local = new LocalD1(raw)
  for (const file of ['0001_share_docs.sql', '0002_family_app.sql', '0007_saved_places.sql']) {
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
    "INSERT INTO families(id,name,type,enabled_features,created_at) VALUES('f1','Family One','HOUSEHOLD','[]',?),('f2','Family Two','HOUSEHOLD','[]',?)",
    stamp,
    stamp,
  )
  await seedUser('alice', 'f1', 'OWNER')
  await seedUser('bob', 'f1', 'MEMBER')
  await seedUser('carol', 'f2', 'OWNER')
  await seedUser('dave')
})

describe('Saved places visibility and permissions', () => {
  it('keeps a private place visible only to its owner', async () => {
    const created = await createPlace({ alias: '우리집', name: '우리집' })
    expect(created.status).toBe(201)
    const place = ((await created.json()) as any).place
    expect(place).toMatchObject({
      ownerUserId: 'alice',
      familyId: null,
      alias: '우리집',
      name: '우리집',
      icon: 'pin',
      ownerIsMe: true,
      version: 1,
    })
    // The shared response schema includes ownerIsMe
    expect(savedPlaceSchema.parse(place).ownerIsMe).toBe(true)

    expect((await listPlaces('s-alice')).map((x) => x.id)).toEqual([place.id])
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(place.id)
    expect((await listPlaces('s-carol')).map((x) => x.id)).not.toContain(place.id)
    // ?familyId= filter excludes private places
    expect((await listPlaces('s-alice', 'f1')).map((x) => x.id)).not.toContain(place.id)

    // Direct access by others is hidden (404)
    expect((await req(`/saved-places/${place.id}`, 'GET', undefined, 's-bob')).status).toBe(404)
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-bob')).status).toBe(404)
    expect((await req(`/saved-places/${place.id}?version=1`, 'DELETE', undefined, 's-bob')).status).toBe(404)
    expect((await req(`/saved-places/${place.id}`, 'GET', undefined, 's-carol')).status).toBe(404)
  })

  it('shares a place to a family read-only for members and invisible to non-members', async () => {
    const created = await createPlace({ alias: '아버님댁', name: '아버님댁', familyId: 'f1', icon: 'parents' })
    expect(created.status).toBe(201)
    const place = ((await created.json()) as any).place
    expect(place).toMatchObject({ familyId: 'f1', icon: 'parents', ownerIsMe: true })

    const bobList = await listPlaces('s-bob')
    expect(bobList).toHaveLength(1)
    expect(bobList[0]).toMatchObject({ id: place.id, familyId: 'f1', ownerIsMe: false })
    expect((await listPlaces('s-bob', 'f1')).map((x) => x.id)).toEqual([place.id])
    expect((await req(`/saved-places/${place.id}`, 'GET', undefined, 's-bob')).status).toBe(200)

    // Non-member cannot see it at all
    expect((await listPlaces('s-carol')).map((x) => x.id)).not.toContain(place.id)
    expect((await listPlaces('s-carol', 'f1')).map((x) => x.id)).not.toContain(place.id)
    expect((await req(`/saved-places/${place.id}`, 'GET', undefined, 's-carol')).status).toBe(404)
    // Non-member direct writes are hidden as 404, not 403
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-carol')).status).toBe(404)
    expect((await req(`/saved-places/${place.id}?version=1`, 'DELETE', undefined, 's-carol')).status).toBe(404)

    // Family member (non-owner) cannot modify or delete: 403
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, name: 'No' }, 's-bob')).status).toBe(403)
    expect((await req(`/saved-places/${place.id}?version=1`, 'DELETE', undefined, 's-bob')).status).toBe(403)
    // A stale version from a non-owner member is still 403, never a 409 version oracle
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 99, name: 'No' }, 's-bob')).status).toBe(403)
    expect((await req(`/saved-places/${place.id}?version=99`, 'DELETE', undefined, 's-bob')).status).toBe(403)

    // Owner can unshare; the place becomes private again
    const unshared = await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, familyId: null })
    expect(unshared.status).toBe(200)
    expect(((await unshared.json()) as any).place).toMatchObject({ familyId: null, version: 2 })
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(place.id)
  })

  it('rejects sharing to a family the requester does not belong to with 403', async () => {
    // alice is not a member of f2
    expect((await createPlace({ alias: 'a1', name: 'A1', familyId: 'f2' })).status).toBe(403)
    // bob is not a member of f2 either
    expect((await createPlace({ alias: 'b1', name: 'B1', familyId: 'f2' }, 's-bob')).status).toBe(403)
    // nonexistent family is also not a membership
    expect((await createPlace({ alias: 'a2', name: 'A2', familyId: 'missing' })).status).toBe(403)

    // PATCH into a non-member family is rejected too
    const created = await createPlace({ alias: '개인장소', name: '개인장소' })
    const place = ((await created.json()) as any).place
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, familyId: 'f2' })).status).toBe(403)
    expect(await env.DB.prepare('SELECT family_id FROM saved_places WHERE id=?').bind(place.id).first('family_id')).toBeNull()
  })

  it('stops visibility when a member leaves the family and keeps shared places as private when the family is deleted', async () => {
    const shared = ((await (await createPlace({ alias: '공유장소', name: '공유장소', familyId: 'f1' })).json()) as any).place
    const priv = ((await (await createPlace({ alias: '개인장소', name: '개인장소' })).json()) as any).place

    await query("DELETE FROM family_members WHERE family_id='f1' AND user_id='bob'")
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(shared.id)
    expect((await req(`/saved-places/${shared.id}`, 'GET', undefined, 's-bob')).status).toBe(404)
    // Leaving does not delete the row: owner and remaining members still see it
    expect((await listPlaces('s-alice')).map((x) => x.id)).toContain(shared.id)

    await query("DELETE FROM families WHERE id='f1'")
    // ON DELETE SET NULL: the shared place survives as a private place
    expect(await env.DB.prepare('SELECT count(*) FROM saved_places WHERE id=?').bind(shared.id).first('count(*)')).toBe(1)
    expect(await env.DB.prepare('SELECT family_id FROM saved_places WHERE id=?').bind(shared.id).first('family_id')).toBeNull()
    expect(await env.DB.prepare('SELECT count(*) FROM saved_places WHERE id=?').bind(priv.id).first('count(*)')).toBe(1)
    const aliceIds = (await listPlaces('s-alice')).map((x) => x.id)
    expect(aliceIds).toHaveLength(2)
    expect(aliceIds).toContain(shared.id)
    expect(aliceIds).toContain(priv.id)
    // bob lost the family entirely, so he sees neither place
    expect((await listPlaces('s-bob')).map((x) => x.id)).toEqual([])
  })
})

describe('Saved places validation and optimistic locking', () => {
  it('rejects a duplicate alias for the same owner with 409, but allows it for another owner', async () => {
    expect((await createPlace({ alias: '아버님댁', name: '아버님댁' })).status).toBe(201)
    const dup = await createPlace({ alias: '아버님댁', name: '다른 집' })
    expect(dup.status).toBe(409)
    expect(((await dup.json()) as any).error.code).toBe('ALIAS_CONFLICT')

    // Same alias owned by bob is a different (owner, alias) pair
    expect((await createPlace({ alias: '아버님댁', name: '아버님댁' }, 's-bob')).status).toBe(201)

    // Renaming onto an existing alias of the same owner conflicts too
    const second = ((await (await createPlace({ alias: '어머니댁', name: '어머니댁' })).json()) as any).place
    const renamed = await req(`/saved-places/${second.id}`, 'PATCH', { version: 1, alias: '아버님댁' })
    expect(renamed.status).toBe(409)
    expect(((await renamed.json()) as any).error.code).toBe('ALIAS_CONFLICT')
  })

  it('enforces optimistic locking on PATCH and DELETE (version required)', async () => {
    const place = ((await (await createPlace({ alias: 'x1', name: 'X1' })).json()) as any).place

    // Version is required on PATCH
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { name: 'No' })).status).toBe(400)

    // Stale PATCH -> 409 VERSION_CONFLICT
    const stale = await req(`/saved-places/${place.id}`, 'PATCH', { version: 99, name: 'Stale' })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as any).error.code).toBe('VERSION_CONFLICT')

    const ok = await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, name: 'X1-updated' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as any).place.version).toBe(2)

    // The pre-update version is now stale
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, name: 'Again' })).status).toBe(409)

    // DELETE requires a valid version
    expect((await req(`/saved-places/${place.id}`, 'DELETE')).status).toBe(400)
    expect((await req(`/saved-places/${place.id}?version=abc`, 'DELETE')).status).toBe(400)
    expect((await req(`/saved-places/${place.id}?version=1`, 'DELETE')).status).toBe(409)

    expect((await req(`/saved-places/${place.id}?version=2`, 'DELETE')).status).toBe(200)
    expect((await listPlaces('s-alice')).map((x) => x.id)).not.toContain(place.id)
  })

  it('rejects a single coordinate with 400 and accepts address-only places', async () => {
    expect((await createPlace({ alias: 'c1', name: 'C1', lat: 37.5 })).status).toBe(400)
    expect((await createPlace({ alias: 'c2', name: 'C2', lng: 127.0 })).status).toBe(400)
    expect((await createPlace({ alias: 'c3', name: 'C3', lat: 91, lng: 127.0 })).status).toBe(400)
    expect((await createPlace({ alias: 'c4', name: 'C4', lat: null, lng: 127.0 })).status).toBe(400)
    expect((await createPlace({ alias: 'c7', name: 'C7', lat: -91, lng: 127.0 })).status).toBe(400)
    expect((await createPlace({ alias: 'c8', name: 'C8', lat: 37.5, lng: 181 })).status).toBe(400)
    expect((await createPlace({ alias: 'c9', name: 'C9', lat: 37.5, lng: -181 })).status).toBe(400)

    const paired = await createPlace({ alias: 'c5', name: 'C5', lat: 37.5, lng: 127.0 })
    expect(paired.status).toBe(201)
    const pairedPlace = ((await paired.json()) as any).place

    // PATCH that breaks the pair (clearing only lat) is rejected against the merged row
    expect((await req(`/saved-places/${pairedPlace.id}`, 'PATCH', { version: 1, lat: null })).status).toBe(400)
    // PATCH adding only lat onto a coordinate-less place is rejected too
    const bare = ((await (await createPlace({ alias: 'c6', name: 'C6', address: '주소만 있음' })).json()) as any).place
    expect(bare).toMatchObject({ address: '주소만 있음', lat: null, lng: null, googleMapUrl: null, naverMapUrl: null })
    expect((await req(`/saved-places/${bare.id}`, 'PATCH', { version: 1, lat: 37.5 })).status).toBe(400)
    // Clearing both coordinates together works
    expect((await req(`/saved-places/${pairedPlace.id}`, 'PATCH', { version: 1, lat: null, lng: null })).status).toBe(200)
  })

  it('rejects non-http(s) map URLs with 400', async () => {
    expect(
      (await createPlace({ alias: 'u1', name: 'U1', googleMapUrl: 'javascript:alert(1)' })).status,
    ).toBe(400)
    expect(
      (await createPlace({ alias: 'u2', name: 'U2', naverMapUrl: 'javascript:alert(1)' })).status,
    ).toBe(400)
    expect(
      (await createPlace({ alias: 'u3', name: 'U3', googleMapUrl: 'ftp://example.com/map' })).status,
    ).toBe(400)
    expect(
      (await createPlace({ alias: 'u5', name: 'U5', googleMapUrl: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==' })).status,
    ).toBe(400)
    expect(
      (await createPlace({ alias: 'u6', name: 'U6', naverMapUrl: 'data:text/plain,hello' })).status,
    ).toBe(400)

    const ok = await createPlace({
      alias: 'u4',
      name: 'U4',
      googleMapUrl: 'https://maps.google.com/?q=Seoul',
      naverMapUrl: 'https://map.naver.com/p/search/Seoul',
    })
    expect(ok.status).toBe(201)
    const place = ((await ok.json()) as any).place
    expect(
      (await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, googleMapUrl: 'javascript:alert(1)' })).status,
    ).toBe(400)
  })

  it('disappears for everyone after the owner deletes it', async () => {
    const place = ((await (await createPlace({ alias: '공유장소', name: '공유장소', familyId: 'f1' })).json()) as any).place
    expect((await listPlaces('s-bob')).map((x) => x.id)).toContain(place.id)

    expect((await req(`/saved-places/${place.id}?version=1`, 'DELETE')).status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) FROM saved_places WHERE id=?').bind(place.id).first('count(*)')).toBe(0)
    expect((await listPlaces('s-alice')).map((x) => x.id)).not.toContain(place.id)
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(place.id)
    expect((await req(`/saved-places/${place.id}`, 'GET')).status).toBe(404)
  })
})

describe('Saved places cross-review regressions', () => {
  it('returns 401 without a session and an empty list for a user with no families (dave)', async () => {
    expect((await req('/saved-places', 'GET', undefined, '')).status).toBe(401)
    expect((await req('/saved-places', 'POST', { alias: 'x', name: 'X' }, '')).status).toBe(401)

    await createPlace({ alias: '우리집', name: '우리집', familyId: 'f1' })
    expect(await listPlaces('s-dave')).toEqual([])
    expect(await listPlaces('s-dave', 'f1')).toEqual([])
  })

  it('hides a shared place from family members after the owner leaves, and only lets the owner unshare', async () => {
    const place = ((await (await createPlace({ alias: '공유장소', name: '공유장소', familyId: 'f1' })).json()) as any).place
    expect((await listPlaces('s-bob')).map((x) => x.id)).toEqual([place.id])

    await query("DELETE FROM family_members WHERE family_id='f1' AND user_id='alice'")

    // The owner is no longer a current family member, so members lose visibility
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(place.id)
    expect((await listPlaces('s-bob', 'f1')).map((x) => x.id)).not.toContain(place.id)
    expect((await req(`/saved-places/${place.id}`, 'GET', undefined, 's-bob')).status).toBe(404)
    // The owner still sees and owns the row so she can unshare it
    expect((await listPlaces('s-alice')).map((x) => x.id)).toContain(place.id)

    // Editing while it stays shared to f1 now fails the membership revalidation
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, note: '변경' })).status).toBe(403)
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, familyId: 'f1', note: '변경' })).status).toBe(403)

    // Unsharing is allowed; afterwards the owner can edit it as a private place
    const unshared = await req(`/saved-places/${place.id}`, 'PATCH', { version: 1, familyId: null })
    expect(unshared.status).toBe(200)
    expect(((await unshared.json()) as any).place).toMatchObject({ familyId: null, version: 2 })
    expect((await req(`/saved-places/${place.id}`, 'PATCH', { version: 2, note: '변경됨' })).status).toBe(200)
    expect((await listPlaces('s-bob')).map((x) => x.id)).not.toContain(place.id)
  })

  it('treats aliases case-insensitively for the same owner', async () => {
    expect((await createPlace({ alias: 'Home', name: '집' })).status).toBe(201)
    const dupLower = await createPlace({ alias: 'home', name: '집2' })
    expect(dupLower.status).toBe(409)
    expect(((await dupLower.json()) as any).error.code).toBe('ALIAS_CONFLICT')
    expect((await createPlace({ alias: 'HOME ', name: '집3' })).status).toBe(409)
    // A different owner may still use the same alias
    expect((await createPlace({ alias: 'home', name: '집' }, 's-bob')).status).toBe(201)

    const second = ((await (await createPlace({ alias: 'Other', name: '다른곳' })).json()) as any).place
    const renamed = await req(`/saved-places/${second.id}`, 'PATCH', { version: 1, alias: 'hOmE' })
    expect(renamed.status).toBe(409)
    expect(((await renamed.json()) as any).error.code).toBe('ALIAS_CONFLICT')
  })

  it('normalizes whitespace-only address/note to null and rejects control characters', async () => {
    const ok = await createPlace({ alias: 'n1', name: 'N1', address: '   ', note: '  메모  ' })
    expect(ok.status).toBe(201)
    const place = ((await ok.json()) as any).place
    expect(place.address).toBeNull()
    expect(place.note).toBe('메모')

    expect((await createPlace({ alias: 'bad\nalias', name: 'X' })).status).toBe(400)
    expect((await createPlace({ alias: 'n2', name: 'bad\rname' })).status).toBe(400)
    expect((await createPlace({ alias: 'n3', name: 'X', address: 'bad\naddress' })).status).toBe(400)
    expect((await createPlace({ alias: 'n4', name: 'X', note: 'bad\u0000note' })).status).toBe(400)

    // Surrounding whitespace on map URLs is trimmed before storing
    const urlPlace = ((await (await createPlace({
      alias: 'n5',
      name: 'X',
      googleMapUrl: '  https://maps.google.com/?q=Seoul  ',
    })).json()) as any).place
    expect(urlPlace.googleMapUrl).toBe('https://maps.google.com/?q=Seoul')
  })

  it('allows only one of two concurrent creates with the same alias', async () => {
    local.setGate(makeBarrier((q) => q.includes('from "saved_places"')))
    const [r1, r2] = await Promise.all([
      createPlace({ alias: 'Race', name: 'Race1' }),
      createPlace({ alias: 'Race', name: 'Race2' }),
    ])
    local.setGate(undefined)

    expect([r1.status, r2.status].sort()).toEqual([201, 409])
    const loser = r1.status === 409 ? r1 : r2
    expect(((await loser.json()) as any).error.code).toBe('ALIAS_CONFLICT')
    expect(
      await env.DB.prepare("SELECT count(*) FROM saved_places WHERE owner_user_id='alice' AND lower(alias)='race'").first('count(*)'),
    ).toBe(1)
  })
})
