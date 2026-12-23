import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoogleDriveClient, StorageError } from './drive'

const env = { DB: {} as D1Database, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', SESSION_SECRET: 'test' }
const response = (status: number, body = '') => new Response(body, { status })

describe('Google Drive error mapping', () => {
  afterEach(() => vi.unstubAllGlobals())
  it.each([[401, 'DISCONNECTED', ''], [403, 'DISCONNECTED', ''], [404, 'FOLDER_MISSING', ''], [403, 'QUOTA', 'storageQuotaExceeded']] as const)('maps HTTP %i to %s', async (status, kind, body) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'access' }), { status: 200 }))
      .mockResolvedValueOnce(response(status, body))
    vi.stubGlobal('fetch', fetchMock)
    const client = new GoogleDriveClient(env, { refreshToken: 'refresh' })
    await expect(client.ensureRootFolder('family')).rejects.toMatchObject({ kind })
  })
  it('maps quota failures raised while uploading', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'access' }), { status: 200 }))
      .mockResolvedValueOnce(response(403, 'storageQuotaExceeded'))
    vi.stubGlobal('fetch', fetchMock)
    const client = new GoogleDriveClient(env, { refreshToken: 'refresh' })
    await expect(client.upload('folder', 'x.pdf', 'application/pdf', new Uint8Array([1]))).rejects.toBeInstanceOf(StorageError)
  })
})
