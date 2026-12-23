import { Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import { db, type AppEnv } from '../db/client'
import { familyMembers, families, files, notifications, storageConnections, tripBookings, tripParticipants, trips } from '../db/schema'
import { decryptToken } from '../services/crypto'
import { getDriveClient, StorageError } from '../services/drive'
import { bad, now, uuid } from './common'
import { canFamily, canTrip } from '../../core/lib/policy'

const allowedMime = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'])
const maxBytes = 10 * 1024 * 1024
const unavailable = (c: any) => c.json({ error: { code: 'STORAGE_UNAVAILABLE', message: '저장소 확인 필요' } }, 503)

async function activeConnection(env: AppEnv['Bindings'], familyId: string) {
  const [family] = await db(env).select().from(families).where(eq(families.id, familyId)).limit(1)
  const [connection] = family?.activeStorageConnectionId ? await db(env).select().from(storageConnections).where(eq(storageConnections.id, family.activeStorageConnectionId)).limit(1) : []
  return { family, connection }
}
async function notifyOwners(env: AppEnv['Bindings'], familyId: string) {
  const owners = await db(env).select({ userId: familyMembers.userId }).from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.role, 'OWNER')))
  for (const owner of owners) await db(env).insert(notifications).values({ id: uuid(), userId: owner.userId, type: 'STORAGE_UNAVAILABLE', title: '저장소 확인 필요', body: '가족 Google Drive 저장소를 확인해 주세요.', linkUrl: `/families/${familyId}/settings/storage`, isRead: false, createdAt: now() })
}
async function recordStorageFailure(env: AppEnv['Bindings'], connection: { id: string } | undefined, error: unknown) {
  if (!connection) return
  if (error instanceof StorageError && error.kind === 'DISCONNECTED') {
    await db(env).update(storageConnections).set({ status: 'DISCONNECTED' }).where(eq(storageConnections.id, connection.id))
  }
}
async function clientFor(env: AppEnv['Bindings'], connection: NonNullable<Awaited<ReturnType<typeof activeConnection>>['connection']>) {
  if (env.DRIVE_MODE === 'mock') return getDriveClient(env, connection)
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error('TOKEN_ENCRYPTION_KEY is required')
  const refreshToken = await decryptToken(connection.encryptedRefreshToken, env.TOKEN_ENCRYPTION_KEY)
  return getDriveClient(env, { id: connection.id, refreshToken, rootFolderId: connection.rootFolderId })
}
async function familyReadAccess(env: AppEnv['Bindings'], familyId: string, userId: string) {
  const [member] = await db(env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
  return !!member
}

export const fileRoutes = new Hono<AppEnv>()
  .post('/files/upload', async (c) => {
    const form = await c.req.parseBody()
    const file = form.file
    const familyId = typeof form.familyId === 'string' ? form.familyId : ''
    const tripId = typeof form.tripId === 'string' ? form.tripId : undefined
    const bookingId = typeof form.bookingId === 'string' ? form.bookingId : undefined
    const kind = typeof form.kind === 'string' ? form.kind : ''
    if (!(file instanceof File) || !familyId || !['booking', 'expense', 'album', 'vault'].includes(kind)) return bad(c, 'VALIDATION_ERROR', 'file, familyId, and a valid kind are required')
    if (file.size > maxBytes) return bad(c, 'FILE_TOO_LARGE', 'Files must be 10 MB or smaller', 413)
    if (!allowedMime.has(file.type)) return c.json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Only images and PDF files are supported' } }, 415)
    const userId = c.get('user').id
    const [familyMember] = await db(c.env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    if (!familyMember) return bad(c, 'NOT_FOUND', 'Family not found', 404)
    if (!canFamily(familyMember.role as 'OWNER' | 'MEMBER' | 'VIEWER', 'edit')) return bad(c, 'FORBIDDEN', 'Insufficient family permissions', 403)
    if (tripId) {
      const [participant] = await db(c.env).select().from(tripParticipants).where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, userId))).limit(1)
      const [trip] = await db(c.env).select().from(trips).where(and(eq(trips.id, tripId), eq(trips.hostFamilyId, familyId))).limit(1)
      if (!participant || !trip) return bad(c, 'NOT_FOUND', 'Trip not found', 404)
      if (!canTrip(participant.role as 'ORGANIZER' | 'MEMBER' | 'GUEST', 'edit')) return bad(c, 'FORBIDDEN', 'Insufficient trip permissions', 403)
      if (bookingId) {
        const [booking] = await db(c.env).select().from(tripBookings).where(and(eq(tripBookings.id, bookingId), eq(tripBookings.tripId, tripId))).limit(1)
        if (!booking || kind !== 'booking') return bad(c, 'NOT_FOUND', 'Booking not found', 404)
      }
    } else if (bookingId) {
      return bad(c, 'VALIDATION_ERROR', 'bookingId requires tripId', 400)
    }
    const { family, connection } = await activeConnection(c.env, familyId)
    if (!family || !connection || connection.status !== 'CONNECTED') { await notifyOwners(c.env, familyId); return unavailable(c) }
    try {
      const drive = await clientFor(c.env, connection)
      const root = connection.rootFolderId || await drive.ensureRootFolder(family.name)
      let folder = root
      if (tripId) {
        folder = await drive.ensureFolder(folder, 'trips')
        folder = await drive.ensureFolder(folder, tripId)
        folder = await drive.ensureFolder(folder, kind === 'booking' ? 'bookings' : kind === 'expense' ? 'expenses' : kind)
      } else if (kind === 'vault') {
        folder = await drive.ensureFolder(folder, 'vault')
        folder = await drive.ensureFolder(folder, familyId)
      } else {
        folder = await drive.ensureFolder(folder, kind === 'album' ? 'albums' : kind === 'booking' ? 'bookings' : 'expenses')
      }
      const driveFileId = await drive.upload(folder, file.name, file.type, new Uint8Array(await file.arrayBuffer()))
      const id = uuid()
      await db(c.env).insert(files).values({ id, storageConnectionId: connection.id, driveFileId, uploadedBy: userId, entityType: bookingId ? 'booking' : tripId ? `trip:${kind}` : `family:${kind}`, entityId: bookingId || tripId || familyId, fileName: file.name, mimeType: file.type, sizeBytes: file.size, status: 'ACTIVE', createdAt: now() })
      if (root !== connection.rootFolderId) await db(c.env).update(storageConnections).set({ rootFolderId: root }).where(eq(storageConnections.id, connection.id))
      return c.json({ file: { id, name: file.name, mimeType: file.type, sizeBytes: file.size } }, 201)
    } catch (error) {
      await recordStorageFailure(c.env, connection, error)
      await notifyOwners(c.env, familyId)
      if (error instanceof StorageError && error.kind === 'QUOTA') return c.json({ error: { code: 'STORAGE_QUOTA', message: 'Google Drive storage quota exceeded' } }, 503)
      return unavailable(c)
    }
  })
  .get('/files/:fileId/thumbnail', async (c) => streamFile(c, true))
  .get('/files/:fileId', async (c) => streamFile(c, false))
  .delete('/files/:fileId', async (c) => {
    const [file] = await db(c.env).select().from(files).where(eq(files.id, c.req.param('fileId'))).limit(1)
    if (!file) return bad(c, 'NOT_FOUND', 'File not found', 404)
    const familyId = file.entityType.startsWith('family:') ? file.entityId : file.entityType === 'booking'
      ? (await db(c.env).select({ hostFamilyId: trips.hostFamilyId }).from(tripBookings).innerJoin(trips, eq(tripBookings.tripId, trips.id)).where(eq(tripBookings.id, file.entityId)).limit(1))[0]?.hostFamilyId
      : (await db(c.env).select({ hostFamilyId: trips.hostFamilyId }).from(trips).where(eq(trips.id, file.entityId)).limit(1))[0]?.hostFamilyId
    if (!familyId || !await fileWriteAccess(c.env, file.entityType, file.entityId, familyId, c.get('user').id)) return bad(c, 'FORBIDDEN', 'Insufficient file permissions', 403)
    if (file.status !== 'DELETED') {
      const [connection] = await db(c.env).select().from(storageConnections).where(eq(storageConnections.id, file.storageConnectionId)).limit(1)
      try {
        if (!connection || connection.status !== 'CONNECTED') throw new StorageError('DISCONNECTED', 'Storage is disconnected')
        await (await clientFor(c.env, connection)).trash(file.driveFileId)
      } catch (error) { await recordStorageFailure(c.env, connection, error); await notifyOwners(c.env, familyId); return unavailable(c) }
      await db(c.env).update(files).set({ status: 'DELETED' }).where(eq(files.id, file.id))
    }
    return c.json({ ok: true })
  })

async function streamFile(c: any, thumbnail: boolean) {
  const [file] = await db(c.env).select().from(files).where(and(eq(files.id, c.req.param('fileId')), eq(files.status, 'ACTIVE'))).limit(1)
  if (!file) return bad(c, 'NOT_FOUND', 'File not found', 404)
  const isTrip = file.entityType.startsWith('trip:')
  const isBooking = file.entityType === 'booking'
  const familyId = isTrip ? (await db(c.env).select({ hostFamilyId: trips.hostFamilyId }).from(trips).where(eq(trips.id, file.entityId)).limit(1))[0]?.hostFamilyId : isBooking
    ? (await db(c.env).select({ hostFamilyId: trips.hostFamilyId }).from(tripBookings).innerJoin(trips, eq(tripBookings.tripId, trips.id)).where(eq(tripBookings.id, file.entityId)).limit(1))[0]?.hostFamilyId
    : file.entityId
  if (!familyId || !await fileReadAccess(c.env, file.entityType, file.entityId, familyId, c.get('user').id)) return bad(c, 'NOT_FOUND', 'File not found', 404)
  const [connection] = await db(c.env).select().from(storageConnections).where(eq(storageConnections.id, file.storageConnectionId)).limit(1)
  if (!connection || connection.status !== 'CONNECTED') { await notifyOwners(c.env, familyId); return unavailable(c) }
  try {
    const drive = await clientFor(c.env, connection)
    const bytes = thumbnail && drive.thumbnail ? await drive.thumbnail(file.driveFileId) : null
    const data = bytes || await drive.download(file.driveFileId)
    const safeName = file.fileName.replace(/[^\w.-]/g, '_') || 'download'
    const encodedName = encodeURIComponent(file.fileName).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    return new Response(Uint8Array.from(data).buffer, { headers: { 'Content-Type': thumbnail && bytes ? 'image/jpeg' : file.mimeType, 'Content-Length': String(data.byteLength), 'Cache-Control': 'private, max-age=60', ETag: `"${file.id}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}` } })
  } catch (error) { await recordStorageFailure(c.env, connection, error); await notifyOwners(c.env, familyId); return unavailable(c) }
}

async function fileReadAccess(env: AppEnv['Bindings'], entityType: string, entityId: string, familyId: string, userId: string) {
  if (entityType.startsWith('trip:') || entityType === 'booking') {
    // Trip-attached files are participant-only: no family-membership fallback.
    const tripId = entityType === 'booking' ? (await db(env).select({ tripId: tripBookings.tripId }).from(tripBookings).where(eq(tripBookings.id, entityId)).limit(1))[0]?.tripId : entityId
    const [participant] = tripId ? await db(env).select().from(tripParticipants).where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, userId))).limit(1) : []
    return !!participant && canTrip(participant.role as 'ORGANIZER' | 'MEMBER' | 'GUEST', 'view')
  }
  return familyReadAccess(env, familyId, userId)
}

async function fileWriteAccess(env: AppEnv['Bindings'], entityType: string, entityId: string, familyId: string, userId: string) {
  if (entityType.startsWith('family:')) {
    const [member] = await db(env).select().from(familyMembers).where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId))).limit(1)
    return !!member && canFamily(member.role as 'OWNER' | 'MEMBER' | 'VIEWER', 'edit')
  }
  const tripId = entityType === 'booking' ? (await db(env).select({ tripId: tripBookings.tripId }).from(tripBookings).where(eq(tripBookings.id, entityId)).limit(1))[0]?.tripId : entityId
  const [participant] = tripId ? await db(env).select().from(tripParticipants).where(and(eq(tripParticipants.tripId, tripId), eq(tripParticipants.userId, userId))).limit(1) : []
  return !!participant && participant.role !== 'GUEST' && canTrip(participant.role as 'ORGANIZER' | 'MEMBER' | 'GUEST', 'edit')
}
