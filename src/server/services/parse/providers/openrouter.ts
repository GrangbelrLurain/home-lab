import { buildParseMessages, PARSE_JSON_SCHEMA } from '../prompt'
import type { ParseInput, ParseProvider, ProviderResult } from '../types'

export type OpenRouterProviderConfig = {
  apiKey: string
  textModel?: string
  visionModel?: string
  timeoutMs?: number
  zdr?: boolean
  fetch?: typeof fetch
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

function parseJsonContent(content: unknown): unknown {
  if (content && typeof content === 'object') return content
  if (typeof content === 'string') {
    const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    return JSON.parse(cleaned)
  }
  return content
}

export class OpenRouterParseProvider implements ParseProvider {
  readonly name = 'openrouter'
  readonly supports: { text: boolean; image: boolean }

  constructor(private readonly config: OpenRouterProviderConfig) {
    this.supports = {
      text: Boolean(config.textModel),
      image: Boolean(config.visionModel),
    }
  }

  async run(input: ParseInput, signal?: AbortSignal): Promise<ProviderResult> {
    const model = input.type === 'text' ? this.config.textModel : this.config.visionModel
    if (!model) {
      throw new Error(`OpenRouter model not configured for ${input.type}`)
    }

    if (signal?.aborted) {
      throw new Error('OpenRouter request aborted')
    }

    const controller = new AbortController()
    const timeoutMs = this.config.timeoutMs ?? 15_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const fetchImpl = this.config.fetch ?? fetch
      const response = await fetchImpl(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: buildParseMessages(input),
          ...(this.config.zdr !== false
            ? { provider: { zdr: true, require_parameters: true } }
            : {}),
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'parse_output',
              strict: true,
              schema: PARSE_JSON_SCHEMA,
            },
          },
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        throw new Error(`OpenRouter request failed (${response.status})`)
      }

      const payload = (await response.json()) as {
        choices?: { finish_reason?: unknown; message?: { content?: unknown } }[]
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      const firstChoice = payload.choices?.[0]
      if (firstChoice?.finish_reason === 'length') {
        throw new Error('OpenRouter output truncated at max_tokens')
      }
      const content = firstChoice?.message?.content
      return {
        raw: parseJsonContent(content),
        usage: payload.usage
          ? {
              inputTokens: payload.usage.prompt_tokens,
              outputTokens: payload.usage.completion_tokens,
            }
          : undefined,
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
