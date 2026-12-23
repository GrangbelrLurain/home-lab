import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { eq } from 'drizzle-orm'
import { db, type AppEnv } from '../../db/client'
import { trips } from '../../db/schema'
import { tripAccess, tripMemberWrite } from '../../middleware/trip-access'
import { createTranscribeDeps, TranscribeConfigError } from '../../services/transcribe/factory'
import { transcribeAudioWith } from '../../services/transcribe/transcribe'
import {
  MAX_AUDIO_BYTES,
  normalizeAudioMimeType,
  type TranscribeFailure,
} from '../../services/transcribe/types'
import { bad } from '../common'

const MAX_REQUEST_BODY_BYTES = MAX_AUDIO_BYTES + 64 * 1024

const FAILURE_STATUS: Record<TranscribeFailure, 400 | 413 | 429 | 502> = {
  INPUT_TOO_LARGE: 413,
  UNSUPPORTED_INPUT: 400,
  QUOTA_EXCEEDED: 429,
  TRANSCRIBE_FAILED: 502,
}

const FAILURE_MESSAGE: Record<TranscribeFailure, string> = {
  INPUT_TOO_LARGE: 'Audio exceeds maximum allowed size (2MB)',
  UNSUPPORTED_INPUT: 'Unsupported audio format',
  QUOTA_EXCEEDED: 'Daily parse limit exceeded',
  TRANSCRIBE_FAILED: 'Transcription failed',
}

interface AudioFileLike {
  size: number
  type: string
  arrayBuffer(): Promise<ArrayBuffer>
}

function isAudioFileLike(value: unknown): value is AudioFileLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'size' in value &&
    typeof (value as AudioFileLike).size === 'number' &&
    'type' in value &&
    typeof (value as AudioFileLike).type === 'string' &&
    'arrayBuffer' in value &&
    typeof (value as AudioFileLike).arrayBuffer === 'function'
  )
}

export const tripTranscribeRoutes = new Hono<AppEnv>().post(
  '/trips/:tripId/transcribe',
  tripAccess('edit'),
  tripMemberWrite,
  bodyLimit({
    maxSize: MAX_REQUEST_BODY_BYTES,
    onError: (c) => bad(c, 'INPUT_TOO_LARGE', 'Request body exceeds maximum allowed size', 413),
  }),
  async (c) => {
    const tripId = c.req.param('tripId')!
    const [trip] = await db(c.env)
      .select({
        id: trips.id,
        hostFamilyId: trips.hostFamilyId,
        status: trips.status,
      })
      .from(trips)
      .where(eq(trips.id, tripId))
      .limit(1)
    if (!trip) return bad(c, 'NOT_FOUND', 'Trip not found', 404)
    if (trip.status === 'CANCELLED') {
      return bad(c, 'TRIP_CANCELLED', 'Cancelled trips cannot be transcribed', 409)
    }

    const contentType = c.req.header('content-type') || ''
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return bad(c, 'VALIDATION_ERROR', 'multipart/form-data with a single audio file is required', 400)
    }

    let form: Record<string, unknown>
    try {
      form = await c.req.parseBody({ all: true })
    } catch {
      return bad(c, 'VALIDATION_ERROR', 'Invalid multipart form body', 400)
    }

    const audioFiles: AudioFileLike[] = []
    let hasUnexpectedFiles = false
    for (const [key, value] of Object.entries(form)) {
      const items = Array.isArray(value) ? value : [value]
      for (const item of items) {
        if (isAudioFileLike(item)) {
          if (key === 'audio') {
            audioFiles.push(item)
          } else {
            hasUnexpectedFiles = true
          }
        }
      }
    }

    if (hasUnexpectedFiles || audioFiles.length !== 1) {
      return bad(c, 'VALIDATION_ERROR', 'Exactly one audio file in the audio field is required', 400)
    }

    const file = audioFiles[0]!
    if (file.size <= 0) {
      return bad(c, 'VALIDATION_ERROR', 'Audio file must not be empty', 400)
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return bad(c, 'INPUT_TOO_LARGE', FAILURE_MESSAGE.INPUT_TOO_LARGE, 413)
    }

    const mimeType = normalizeAudioMimeType(file.type)
    if (!mimeType) {
      return bad(c, 'UNSUPPORTED_INPUT', FAILURE_MESSAGE.UNSUPPORTED_INPUT, 400)
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength <= 0) {
      return bad(c, 'VALIDATION_ERROR', 'Audio file must not be empty', 400)
    }
    if (bytes.byteLength > MAX_AUDIO_BYTES) {
      return bad(c, 'INPUT_TOO_LARGE', FAILURE_MESSAGE.INPUT_TOO_LARGE, 413)
    }

    let deps
    try {
      deps = createTranscribeDeps(c.env)
    } catch (error) {
      if (error instanceof TranscribeConfigError) {
        return bad(c, 'CONFIG', error.message, 503)
      }
      throw error
    }

    const result = await transcribeAudioWith(deps, trip.hostFamilyId, {
      audio: bytes,
      mimeType,
    })
    if (!result.ok) {
      return bad(c, result.error, FAILURE_MESSAGE[result.error], FAILURE_STATUS[result.error])
    }

    return c.json({ text: result.text })
  },
)
