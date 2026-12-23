import type { Env } from '../../db/client'
import { D1ParseGuard } from './guard'
import { MockParseProvider } from './providers/mock'
import { OpenRouterParseProvider } from './providers/openrouter'
import { WorkersAiParseProvider } from './providers/workers-ai'
import type { ParseDeps, ParseProvider } from './types'

const DEFAULT_DAILY_LIMIT = 30
const DEFAULT_TIMEOUT_MS = 15_000
const KNOWN_PROVIDERS = new Set(['mock', 'workers-ai', 'openrouter'])

export class ParseConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ParseConfigError'
  }
}

function parseIntOption(raw: string | undefined, fallback: number, name: string, min = 0): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) {
    throw new ParseConfigError(`Invalid ${name} value`)
  }
  return n
}

function parseChainNames(rawChain: string): string[] {
  const names = rawChain
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (names.length === 0) {
    throw new ParseConfigError('PARSE_CHAIN must not be empty')
  }
  for (const name of names) {
    if (!KNOWN_PROVIDERS.has(name)) {
      throw new ParseConfigError(`Unknown parse provider: ${name}`)
    }
  }
  return names
}

export function createParseDeps(
  env: Env,
  inputType: 'text' | 'image' = 'text',
  fetchImpl?: typeof fetch,
): ParseDeps {
  const dailyLimit = parseIntOption(env.PARSE_DAILY_LIMIT, DEFAULT_DAILY_LIMIT, 'PARSE_DAILY_LIMIT', 0)
  const timeoutMs = parseIntOption(env.PARSE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 'PARSE_TIMEOUT_MS', 1)
  const guard = new D1ParseGuard(env.DB, dailyLimit)

  if (env.PARSE_MODE === 'mock') {
    return { providers: [new MockParseProvider()], guard, timeoutMs }
  }

  const rawChain =
    inputType === 'image' && env.PARSE_IMAGE_CHAIN?.trim()
      ? env.PARSE_IMAGE_CHAIN
      : env.PARSE_CHAIN

  if (!rawChain || !rawChain.trim()) {
    throw new ParseConfigError('PARSE_CHAIN is required when PARSE_MODE is not mock')
  }

  const allowExternal = env.PARSE_ALLOW_EXTERNAL !== 'false'
  const chainNames = parseChainNames(rawChain).filter((name) => allowExternal || name !== 'openrouter')
  if (chainNames.length === 0) {
    throw new ParseConfigError('No parse providers remain after applying PARSE_ALLOW_EXTERNAL=false')
  }

  const providers: ParseProvider[] = chainNames.map((name) => {
    if (name === 'mock') {
      return new MockParseProvider()
    }
    if (name === 'workers-ai') {
      if (!env.AI) {
        throw new ParseConfigError('AI binding is required for workers-ai provider')
      }
      if (!env.PARSE_WORKERS_AI_MODEL?.trim()) {
        throw new ParseConfigError('PARSE_WORKERS_AI_MODEL is required for workers-ai provider')
      }
      return new WorkersAiParseProvider({
        ai: env.AI,
        model: env.PARSE_WORKERS_AI_MODEL.trim(),
        timeoutMs,
      })
    }
    if (!env.OPENROUTER_API_KEY?.trim()) {
      throw new ParseConfigError('OPENROUTER_API_KEY is required for openrouter provider')
    }
    const textModel = env.PARSE_OPENROUTER_MODEL?.trim() || undefined
    const visionModel = env.PARSE_OPENROUTER_VISION_MODEL?.trim() || undefined
    if (!textModel && !visionModel) {
      throw new ParseConfigError('PARSE_OPENROUTER_MODEL or PARSE_OPENROUTER_VISION_MODEL is required for openrouter provider')
    }
    return new OpenRouterParseProvider({
      apiKey: env.OPENROUTER_API_KEY.trim(),
      textModel,
      visionModel,
      timeoutMs,
      zdr: env.PARSE_OPENROUTER_ZDR !== 'false',
      fetch: fetchImpl,
    })
  })

  return { providers, guard, timeoutMs }
}
