import type { Env } from '../../db/client'
import { D1ParseGuard } from '../parse/guard'
import { MockTranscribeProvider } from './providers/mock'
import { DEFAULT_TRANSCRIBE_MODEL, WorkersAiTranscribeProvider } from './providers/workers-ai'
import type { TranscribeDeps } from './types'

const DEFAULT_DAILY_LIMIT = 30
const DEFAULT_TIMEOUT_MS = 15_000

export class TranscribeConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TranscribeConfigError'
  }
}

function parseIntOption(raw: string | undefined, fallback: number, name: string, min = 0): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) {
    throw new TranscribeConfigError(`Invalid ${name} value`)
  }
  return n
}

export function createTranscribeDeps(env: Env): TranscribeDeps {
  const dailyLimit = parseIntOption(env.PARSE_DAILY_LIMIT, DEFAULT_DAILY_LIMIT, 'PARSE_DAILY_LIMIT', 0)
  const timeoutMs = parseIntOption(
    env.TRANSCRIBE_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    'TRANSCRIBE_TIMEOUT_MS',
    1,
  )
  const guard = new D1ParseGuard(env.DB, dailyLimit)

  const mode = (env.TRANSCRIBE_MODE?.trim() || env.PARSE_MODE?.trim() || '')
  if (mode === 'mock') {
    return { provider: new MockTranscribeProvider(), guard, timeoutMs }
  }

  if (!env.AI) {
    throw new TranscribeConfigError('AI binding is required for transcribe provider')
  }

  const model = env.TRANSCRIBE_WORKERS_AI_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL
  return {
    provider: new WorkersAiTranscribeProvider({
      ai: env.AI,
      model,
      timeoutMs,
    }),
    guard,
    timeoutMs,
  }
}
