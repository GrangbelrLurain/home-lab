import {
  ALLOWED_AUDIO_MIME_TYPES,
  MAX_AUDIO_BYTES,
  transcribeOutput,
  type TranscribeDeps,
  type TranscribeInput,
  type TranscribeResult,
} from './types'

const ALLOWED_SET = new Set<string>(ALLOWED_AUDIO_MIME_TYPES)

function normalizeTranscribeRaw(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  if ('error' in obj && !('text' in obj)) {
    return null
  }
  if ('text' in obj) {
    if (obj.text === null || obj.text === undefined) {
      return { text: '' }
    }
    if (typeof obj.text === 'string') {
      return { text: obj.text.trim() }
    }
    return null
  }
  if ('transcription_info' in obj || 'segments' in obj || 'word_count' in obj) {
    return { text: '' }
  }
  return null
}

export async function transcribeAudioWith(
  deps: TranscribeDeps,
  familyId: string,
  input: TranscribeInput,
): Promise<TranscribeResult> {
  if (!ALLOWED_SET.has(input.mimeType) || input.audio.byteLength === 0) {
    return { ok: false, error: 'UNSUPPORTED_INPUT' }
  }
  if (input.audio.byteLength > MAX_AUDIO_BYTES) {
    return { ok: false, error: 'INPUT_TOO_LARGE' }
  }

  const allowed = await deps.guard.checkAndConsume(familyId)
  if (!allowed) {
    return { ok: false, error: 'QUOTA_EXCEEDED' }
  }

  const deadlineController =
    deps.timeoutMs !== undefined && deps.timeoutMs > 0 ? new AbortController() : null
  const deadlineTimer =
    deadlineController !== null
      ? setTimeout(() => deadlineController.abort(), deps.timeoutMs)
      : null

  try {
    let raw: unknown
    try {
      const result = await deps.provider.run(input, deadlineController?.signal)
      raw = result.raw
    } catch {
      return { ok: false, error: 'TRANSCRIBE_FAILED' }
    }

    const validated = transcribeOutput.safeParse(normalizeTranscribeRaw(raw))
    if (!validated.success) {
      return { ok: false, error: 'TRANSCRIBE_FAILED' }
    }

    return { ok: true, text: validated.data.text }
  } finally {
    if (deadlineTimer !== null) clearTimeout(deadlineTimer)
  }
}
