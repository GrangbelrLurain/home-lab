import { buildParseMessages, PARSE_JSON_SCHEMA } from '../prompt'
import type { ParseInput, ParseProvider, ProviderResult } from '../types'

export type WorkersAiProviderConfig = {
  ai: Ai
  model: string
  timeoutMs?: number
}

function isHttp429Or403(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { status?: unknown; code?: unknown; message?: unknown }
  if (e.status === 429 || e.status === 403 || e.code === 429 || e.code === 403) return true
  return typeof e.message === 'string' && /\b(429|403)\b/.test(e.message)
}

function isResponseFormatUnsupported(err: unknown): boolean {
  if (isHttp429Or403(err)) return false
  if (!err || typeof err !== 'object') return false
  const e = err as { message?: unknown }
  return typeof e.message === 'string' && /\b(response_format|json_schema)\b/i.test(e.message)
}

function extractJsonPayload(raw: unknown): unknown {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (obj.status === 429 || obj.status === 403) {
      throw new Error(`Workers AI request failed (${obj.status})`)
    }
    if ('error' in obj && !('candidates' in obj) && !('response' in obj) && !('choices' in obj)) {
      throw new Error('Workers AI request failed')
    }
    if (obj.finish_reason === 'length') {
      throw new Error('Workers AI output truncated at max_tokens')
    }
    if ('candidates' in obj) return obj
    if ('response' in obj) return extractJsonPayload(obj.response)
    if (Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === 'object') {
      const choice = obj.choices[0] as { finish_reason?: unknown; message?: { content?: unknown } }
      if (choice.finish_reason === 'length') {
        throw new Error('Workers AI output truncated at max_tokens')
      }
      if (choice.message?.content !== undefined) return extractJsonPayload(choice.message.content)
    }
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    return JSON.parse(cleaned)
  }
  return raw
}

export class WorkersAiParseProvider implements ParseProvider {
  readonly name = 'workers-ai'
  readonly supports = { text: true, image: true }

  constructor(private readonly config: WorkersAiProviderConfig) {}

  async run(input: ParseInput, signal?: AbortSignal): Promise<ProviderResult> {
    if (signal?.aborted) {
      throw new Error('Workers AI request aborted')
    }

    const controller = new AbortController()
    const timeoutMs = this.config.timeoutMs ?? 15_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const messages = buildParseMessages(input)

      const baseBody = {
        messages,
        max_tokens: 2048,
        chat_template_kwargs: { enable_thinking: false },
      }

      const runPromise = (async () => {
        try {
          return await this.config.ai.run(this.config.model as Parameters<Ai['run']>[0], {
            ...baseBody,
            response_format: { type: 'json_schema', json_schema: PARSE_JSON_SCHEMA },
          } as Record<string, unknown>)
        } catch (err) {
          if (controller.signal.aborted || !isResponseFormatUnsupported(err)) throw err
          return await this.config.ai.run(this.config.model as Parameters<Ai['run']>[0], {
            ...baseBody,
          } as Record<string, unknown>)
        }
      })()

      const abortPromise = new Promise<never>((_, reject) => {
        if (controller.signal.aborted) {
          reject(new Error('Workers AI request aborted'))
          return
        }
        controller.signal.addEventListener('abort', () => reject(new Error('Workers AI request aborted')), { once: true })
      })

      runPromise.catch(() => {})
      const output = await Promise.race([runPromise, abortPromise])
      return { raw: extractJsonPayload(output) }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
