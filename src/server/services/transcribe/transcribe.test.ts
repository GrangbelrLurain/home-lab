import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../db/client'
import { createTranscribeDeps, TranscribeConfigError } from './factory'
import { MockTranscribeProvider } from './providers/mock'
import {
  DEFAULT_TRANSCRIBE_MODEL,
  uint8ArrayToBase64,
  WorkersAiTranscribeProvider,
} from './providers/workers-ai'
import { transcribeAudioWith } from './transcribe'
import { MAX_AUDIO_BYTES, normalizeAudioMimeType, type TranscribeGuard, type TranscribeProvider } from './types'

function memGuard(limit = 100): TranscribeGuard & { used: number } {
  const g = {
    used: 0,
    async checkAndConsume() {
      if (g.used >= limit) return false
      g.used++
      return true
    },
  }
  return g
}

function baseEnv(): Env {
  return {
    DB: {} as D1Database,
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test',
    SESSION_SECRET: 'test',
  }
}

describe('transcribe service and providers', () => {
  it('normalizeAudioMimeType accepts the 4 allowed formats with optional codec params and rejects others', () => {
    expect(normalizeAudioMimeType('audio/webm')).toBe('audio/webm')
    expect(normalizeAudioMimeType('audio/webm;codecs=opus')).toBe('audio/webm')
    expect(normalizeAudioMimeType('audio/mp4; codecs=mp4a.40.2')).toBe('audio/mp4')
    expect(normalizeAudioMimeType('AUDIO/OGG;codecs=opus')).toBe('audio/ogg')
    expect(normalizeAudioMimeType('audio/wav')).toBe('audio/wav')
    expect(normalizeAudioMimeType('audio/mpeg')).toBeNull()
    expect(normalizeAudioMimeType('video/webm')).toBeNull()
    expect(normalizeAudioMimeType('')).toBeNull()
  })

  it('transcribeAudioWith enforces size and empty input without consuming quota', async () => {
    const provider: TranscribeProvider = {
      name: 'mock',
      run: vi.fn(async () => ({ raw: { text: 'ok' } })),
    }
    const guard = memGuard(5)

    const empty = await transcribeAudioWith({ provider, guard }, 'f1', {
      audio: new Uint8Array(0),
      mimeType: 'audio/webm',
    })
    expect(empty).toEqual({ ok: false, error: 'UNSUPPORTED_INPUT' })

    const oversized = await transcribeAudioWith({ provider, guard }, 'f1', {
      audio: new Uint8Array(MAX_AUDIO_BYTES + 1),
      mimeType: 'audio/webm',
    })
    expect(oversized).toEqual({ ok: false, error: 'INPUT_TOO_LARGE' })
    expect(provider.run).not.toHaveBeenCalled()
    expect(guard.used).toBe(0)
  })

  it('transcribeAudioWith normalizes empty Whisper outputs to empty string and fails on invalid shapes', async () => {
    const guard = memGuard(10)

    const emptyText = await transcribeAudioWith(
      { provider: { name: 'ai', run: async () => ({ raw: { text: '   ' } }) }, guard },
      'f1',
      { audio: new Uint8Array([1, 2, 3]), mimeType: 'audio/webm' },
    )
    expect(emptyText).toEqual({ ok: true, text: '' })

    const vadFiltered = await transcribeAudioWith(
      {
        provider: {
          name: 'ai',
          run: async () => ({ raw: { transcription_info: { duration_after_vad: 0 } } }),
        },
        guard,
      },
      'f1',
      { audio: new Uint8Array([1, 2, 3]), mimeType: 'audio/ogg' },
    )
    expect(vadFiltered).toEqual({ ok: true, text: '' })

    const invalidShape = await transcribeAudioWith(
      { provider: { name: 'ai', run: async () => ({ raw: { unexpected: 123 } }) }, guard },
      'f1',
      { audio: new Uint8Array([1, 2, 3]), mimeType: 'audio/wav' },
    )
    expect(invalidShape).toEqual({ ok: false, error: 'TRANSCRIBE_FAILED' })
  })

  it('WorkersAiTranscribeProvider sends base64 audio with language ko and vad_filter true', async () => {
    const calls: Array<{ model: string; body: Record<string, unknown> }> = []
    const ai = {
      run: async (model: string, body: Record<string, unknown>) => {
        calls.push({ model, body })
        return { text: '  내일 오전 열시 중앙시장  ' }
      },
    } as unknown as Ai

    const provider = new WorkersAiTranscribeProvider({
      ai,
      model: DEFAULT_TRANSCRIBE_MODEL,
      timeoutMs: 5000,
    })

    const sample = new Uint8Array(100_000).fill(65)
    const res = await transcribeAudioWith({ provider, guard: memGuard() }, 'f1', {
      audio: sample,
      mimeType: 'audio/mp4',
    })

    expect(res).toEqual({ ok: true, text: '내일 오전 열시 중앙시장' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.model).toBe('@cf/openai/whisper-large-v3-turbo')
    expect(calls[0]!.body).toEqual({
      audio: uint8ArrayToBase64(sample),
      language: 'ko',
      vad_filter: true,
    })
  })

  it('WorkersAiTranscribeProvider aborts on timeout and handles error responses', async () => {
    const hangingAi = {
      run: () => new Promise(() => {}),
    } as unknown as Ai
    const slowProvider = new WorkersAiTranscribeProvider({
      ai: hangingAi,
      model: DEFAULT_TRANSCRIBE_MODEL,
      timeoutMs: 20,
    })
    const timeoutRes = await transcribeAudioWith(
      { provider: slowProvider, guard: memGuard(), timeoutMs: 20 },
      'f1',
      { audio: new Uint8Array([1, 2]), mimeType: 'audio/webm' },
    )
    expect(timeoutRes).toEqual({ ok: false, error: 'TRANSCRIBE_FAILED' })

    const errAi = {
      run: async () => ({ status: 429 }),
    } as unknown as Ai
    const errProvider = new WorkersAiTranscribeProvider({
      ai: errAi,
      model: DEFAULT_TRANSCRIBE_MODEL,
    })
    const errRes = await transcribeAudioWith(
      { provider: errProvider, guard: memGuard() },
      'f1',
      { audio: new Uint8Array([1, 2]), mimeType: 'audio/webm' },
    )
    expect(errRes).toEqual({ ok: false, error: 'TRANSCRIBE_FAILED' })
  })

  it('createTranscribeDeps switches mock/live, validates AI binding, and allows model override', () => {
    const mockEnv = { ...baseEnv(), PARSE_MODE: 'mock' }
    expect(createTranscribeDeps(mockEnv).provider).toBeInstanceOf(MockTranscribeProvider)

    const missingAi = { ...baseEnv(), PARSE_MODE: 'live' }
    expect(() => createTranscribeDeps(missingAi)).toThrow(TranscribeConfigError)

    const customAiEnv = {
      ...baseEnv(),
      PARSE_MODE: 'live',
      TRANSCRIBE_WORKERS_AI_MODEL: '@cf/openai/whisper-tiny-en',
      AI: { run: async () => ({ text: 'ok' }) } as unknown as Ai,
    }
    const deps = createTranscribeDeps(customAiEnv)
    expect(deps.provider).toBeInstanceOf(WorkersAiTranscribeProvider)
  })

  it('createTranscribeDeps uses TRANSCRIBE_TIMEOUT_MS or its own default without inheriting PARSE_TIMEOUT_MS', () => {
    const inheritedCandidate = {
      ...baseEnv(),
      PARSE_MODE: 'mock',
      PARSE_TIMEOUT_MS: '45000',
    }
    expect(createTranscribeDeps(inheritedCandidate).timeoutMs).toBe(15_000)

    const invalidParseTimeout = {
      ...baseEnv(),
      PARSE_MODE: 'mock',
      PARSE_TIMEOUT_MS: 'not-a-number',
    }
    expect(createTranscribeDeps(invalidParseTimeout).timeoutMs).toBe(15_000)

    const explicitTranscribeTimeout = {
      ...baseEnv(),
      PARSE_MODE: 'mock',
      PARSE_TIMEOUT_MS: '45000',
      TRANSCRIBE_TIMEOUT_MS: '20000',
    }
    expect(createTranscribeDeps(explicitTranscribeTimeout).timeoutMs).toBe(20_000)

    expect(() =>
      createTranscribeDeps({ ...baseEnv(), PARSE_MODE: 'mock', TRANSCRIBE_TIMEOUT_MS: '0' }),
    ).toThrow(TranscribeConfigError)
  })
})
