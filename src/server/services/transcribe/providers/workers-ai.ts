import type { TranscribeInput, TranscribeProvider, TranscribeProviderResult } from '../types'

export const DEFAULT_TRANSCRIBE_MODEL = '@cf/openai/whisper-large-v3-turbo'

export type WorkersAiTranscribeConfig = {
  ai: Ai
  model: string
  timeoutMs?: number
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x2000
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)))
  }
  return btoa(chunks.join(''))
}

function assertValidWorkersAiOutput(raw: unknown): unknown {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (obj.status === 429 || obj.status === 403) {
      throw new Error(`Workers AI request failed (${obj.status})`)
    }
    if ('error' in obj && !('text' in obj)) {
      throw new Error('Workers AI request failed')
    }
  }
  return raw
}

export class WorkersAiTranscribeProvider implements TranscribeProvider {
  readonly name = 'workers-ai'

  constructor(private readonly config: WorkersAiTranscribeConfig) {}

  async run(input: TranscribeInput, signal?: AbortSignal): Promise<TranscribeProviderResult> {
    if (signal?.aborted) {
      throw new Error('Workers AI request aborted')
    }

    const controller = new AbortController()
    const timeoutMs = this.config.timeoutMs ?? 15_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const audioBase64 = uint8ArrayToBase64(input.audio)
      const runPromise = this.config.ai.run(
        this.config.model as Parameters<Ai['run']>[0],
        {
          audio: audioBase64,
          language: 'ko',
          vad_filter: true,
        } as Record<string, unknown>,
      )

      const abortPromise = new Promise<never>((_, reject) => {
        if (controller.signal.aborted) {
          reject(new Error('Workers AI request aborted'))
          return
        }
        controller.signal.addEventListener(
          'abort',
          () => reject(new Error('Workers AI request aborted')),
          { once: true },
        )
      })

      runPromise.catch(() => {})
      const output = await Promise.race([runPromise, abortPromise])
      return { raw: assertValidWorkersAiOutput(output) }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
