import { z } from 'zod'
import type { ParseGuard } from '../parse/types'

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024 // 2MB

export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
] as const

export type AllowedAudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number]

const ALLOWED_AUDIO_SET = new Set<string>(ALLOWED_AUDIO_MIME_TYPES)

export function normalizeAudioMimeType(rawMime: string | undefined | null): AllowedAudioMimeType | null {
  if (!rawMime) return null
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? ''
  return ALLOWED_AUDIO_SET.has(base) ? (base as AllowedAudioMimeType) : null
}

export const transcribeOutput = z.object({
  text: z.string(),
})
export type TranscribeOutput = z.infer<typeof transcribeOutput>

export type TranscribeInput = {
  audio: Uint8Array
  mimeType: AllowedAudioMimeType
}

export type TranscribeProviderResult = {
  raw: unknown
}

export interface TranscribeProvider {
  readonly name: string
  run(input: TranscribeInput, signal?: AbortSignal): Promise<TranscribeProviderResult>
}

export type TranscribeGuard = Pick<ParseGuard, 'checkAndConsume'>

export type TranscribeFailure =
  | 'INPUT_TOO_LARGE'
  | 'UNSUPPORTED_INPUT'
  | 'QUOTA_EXCEEDED'
  | 'TRANSCRIBE_FAILED'

export type TranscribeResult =
  | { ok: true; text: string }
  | { ok: false; error: TranscribeFailure }

export type TranscribeDeps = {
  provider: TranscribeProvider
  guard: TranscribeGuard
  timeoutMs?: number
}
