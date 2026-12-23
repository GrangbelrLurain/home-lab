import type { Env } from '../db/client'

export type StorageErrorKind = 'DISCONNECTED' | 'QUOTA' | 'FOLDER_MISSING' | 'UNKNOWN'
export class StorageError extends Error {
  constructor(readonly kind: StorageErrorKind, message: string) { super(message); this.name = 'StorageError' }
}
export interface DriveClient {
  ensureRootFolder(familyName: string): Promise<string>
  ensureFolder(parentId: string, name: string): Promise<string>
  upload(folderId: string, name: string, mime: string, bytes: Uint8Array): Promise<string>
  download(fileId: string): Promise<Uint8Array>
  trash(fileId: string): Promise<void>
  thumbnail?(fileId: string): Promise<Uint8Array | null>
  health(): Promise<boolean>
}

type DriveConnection = { id?: string; encryptedRefreshToken?: string; refreshToken?: string; rootFolderId?: string | null }
const mapError = (status: number, body = ''): StorageError => {
  if (/storageQuotaExceeded|quota/i.test(body)) return new StorageError('QUOTA', 'Google Drive storage quota exceeded')
  if (status === 401 || status === 403) return new StorageError('DISCONNECTED', 'Google Drive connection is unavailable')
  if (status === 404) return new StorageError('FOLDER_MISSING', 'Google Drive file or folder is missing')
  return new StorageError('UNKNOWN', `Google Drive request failed (${status})`)
}

export class GoogleDriveClient implements DriveClient {
  private token?: string
  constructor(private readonly env: Env, private readonly connection: DriveConnection) {}
  private async accessToken() {
    if (this.token) return this.token
    const refresh = this.connection.refreshToken
    if (!refresh) throw new StorageError('DISCONNECTED', 'Google Drive connection is unavailable')
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: this.env.GOOGLE_CLIENT_ID, client_secret: this.env.GOOGLE_CLIENT_SECRET, refresh_token: refresh, grant_type: 'refresh_token' }) })
    if (!response.ok) throw mapError(response.status, await response.text())
    const result = await response.json() as { access_token?: string }
    if (!result.access_token) throw new StorageError('UNKNOWN', 'Google did not return an access token')
    this.token = result.access_token
    return this.token
  }
  private async api(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${await this.accessToken()}`)
    const response = await fetch(`https://www.googleapis.com/drive/v3${path}`, { ...init, headers })
    if (!response.ok) throw mapError(response.status, await response.clone().text())
    return response
  }
  private async folder(parentId: string | null, name: string) {
    const query = `name='${name.replaceAll("'", "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentId ? ` and '${parentId}' in parents` : ''}`
    const found = await (await this.api(`/files?q=${encodeURIComponent(query)}&fields=files(id)`)).json() as { files?: { id: string }[] }
    if (found.files?.[0]) return found.files[0].id
    const created = await (await this.api('/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }) })).json() as { id: string }
    return created.id
  }
  ensureRootFolder(familyName: string) { return this.folder(null, `FamilyApp - ${familyName}`) }
  ensureFolder(parentId: string, name: string) { return this.folder(parentId, name) }
  async upload(folderId: string, name: string, mime: string, bytes: Uint8Array) {
    const boundary = `orca-${crypto.randomUUID()}`
    const prefix = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`)
    const suffix = new TextEncoder().encode(`\r\n--${boundary}--`)
    const body = new Uint8Array(prefix.length + bytes.length + suffix.length); body.set(prefix); body.set(bytes, prefix.length); body.set(suffix, prefix.length + bytes.length)
    const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body })
    if (!response.ok) throw mapError(response.status, await response.text())
    return (await response.json() as { id: string }).id
  }
  async download(fileId: string) { return new Uint8Array(await (await this.api(`/files/${encodeURIComponent(fileId)}?alt=media`)).arrayBuffer()) }
  async trash(fileId: string) { await this.api(`/files/${encodeURIComponent(fileId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }) }
  async thumbnail(fileId: string): Promise<Uint8Array | null> { const meta = await (await this.api(`/files/${encodeURIComponent(fileId)}?fields=thumbnailLink`)).json() as { thumbnailLink?: string }; if (!meta.thumbnailLink) return null; const response = await fetch(meta.thumbnailLink, { headers: { Authorization: `Bearer ${await this.accessToken()}` } }); if (!response.ok) throw mapError(response.status); return new Uint8Array(await response.arrayBuffer()) }
  async health() { try { await this.api('/about?fields=user'); return true } catch { return false } }
}

export class MockDriveClient implements DriveClient {
  constructor(private readonly env: Env) {}
  private async makeFolder(parentId: string | null, name: string) {
    const { results } = await this.env.DB.prepare('SELECT id FROM dev_drive_folders WHERE parent_id IS ? AND name = ?').bind(parentId, name).all<{ id: string }>()
    const row = results[0]
    if (row) return row.id
    const id = `mock-folder-${crypto.randomUUID()}`
    await this.env.DB.prepare('INSERT INTO dev_drive_folders (id,parent_id,name) VALUES (?,?,?)').bind(id, parentId, name).run(); return id
  }
  ensureRootFolder(name: string) { return this.makeFolder(null, `FamilyApp - ${name}`) }
  ensureFolder(parentId: string, name: string) { return this.makeFolder(parentId, name) }
  async upload(_folderId: string, _name: string, _mime: string, bytes: Uint8Array) { const id = `mock-file-${crypto.randomUUID()}`; await this.env.DB.prepare('INSERT INTO dev_drive_blobs (id,bytes,trashed) VALUES (?,?,0)').bind(id, bytes).run(); return id }
  async download(id: string) { const row = await this.env.DB.prepare('SELECT bytes FROM dev_drive_blobs WHERE id=? AND trashed=0').bind(id).first<{ bytes: ArrayBuffer | Uint8Array }>(); if (!row) throw new StorageError('FOLDER_MISSING', 'Mock file is missing'); return new Uint8Array(row.bytes as ArrayBuffer) }
  async trash(id: string) { await this.env.DB.prepare('UPDATE dev_drive_blobs SET trashed=1 WHERE id=?').bind(id).run() }
  async health() { return true }
}

export function getDriveClient(env: Env, connection: DriveConnection): DriveClient {
  if (env.DRIVE_MODE === 'mock') return new MockDriveClient(env)
  return new GoogleDriveClient(env, connection)
}
