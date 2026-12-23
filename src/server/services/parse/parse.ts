import { normalizeParseRaw } from './prompt'
import {
  MAX_IMAGE_BYTES,
  MAX_TEXT_LENGTH,
  parseOutput,
  type ParseDeps,
  type ParseInput,
  type ParseResult,
} from './types'

function decodedBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '')
  if (clean.length === 0) return 0
  let padding = 0
  if (clean.endsWith('==')) padding = 2
  else if (clean.endsWith('=')) padding = 1
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

export async function computeParseCacheKey(familyId: string, input: ParseInput): Promise<string> {
  const content = input.type === 'text' ? input.text : `${input.mimeType}\0${input.base64}`
  const tripKey = input.trip
    ? JSON.stringify([input.trip.title, input.trip.destination, input.trip.startDate, input.trip.endDate])
    : ''
  const payload = `${familyId}\0${input.type}\0${input.today}\0${input.timezone}\0${tripKey}\0${content}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function parseInputWith(
  deps: ParseDeps,
  familyId: string,
  input: ParseInput,
): Promise<ParseResult> {
  if (input.type === 'text') {
    if (input.text.length > MAX_TEXT_LENGTH) {
      return { ok: false, error: 'INPUT_TOO_LARGE', attempts: [] }
    }
  } else if (decodedBase64Bytes(input.base64) > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'INPUT_TOO_LARGE', attempts: [] }
  }

  if (!deps.providers.some((p) => p.supports[input.type])) {
    return {
      ok: false,
      error: 'UNSUPPORTED_INPUT',
      attempts: deps.providers.map((p) => ({ provider: p.name, reason: 'UNSUPPORTED' as const })),
    }
  }

  const hash = await computeParseCacheKey(familyId, input)
  const cached = await deps.guard.getCache(hash)
  if (cached !== null) {
    return { ok: true, provider: 'cache', candidates: cached, cached: true }
  }

  const allowed = await deps.guard.checkAndConsume(familyId)
  if (!allowed) {
    return { ok: false, error: 'QUOTA_EXCEEDED', attempts: [] }
  }

  const attempts: { provider: string; reason: 'ERROR' | 'INVALID_OUTPUT' | 'UNSUPPORTED' }[] = []
  const deadlineController =
    deps.timeoutMs !== undefined && deps.timeoutMs > 0 ? new AbortController() : null
  const deadlineTimer =
    deadlineController !== null
      ? setTimeout(() => deadlineController.abort(), deps.timeoutMs)
      : null

  try {
    for (const provider of deps.providers) {
      if (!provider.supports[input.type]) {
        attempts.push({ provider: provider.name, reason: 'UNSUPPORTED' })
        continue
      }
      if (deadlineController?.signal.aborted) {
        attempts.push({ provider: provider.name, reason: 'ERROR' })
        continue
      }

      let raw: unknown
      try {
        const result = await provider.run(input, deadlineController?.signal)
        raw = result.raw
      } catch {
        attempts.push({ provider: provider.name, reason: 'ERROR' })
        continue
      }

      const validated = parseOutput.safeParse(normalizeParseRaw(raw, input.timezone))
      if (!validated.success) {
        attempts.push({ provider: provider.name, reason: 'INVALID_OUTPUT' })
        continue
      }

      await deps.guard.setCache(hash, validated.data.candidates)
      return {
        ok: true,
        provider: provider.name,
        candidates: validated.data.candidates,
        cached: false,
      }
    }

    return { ok: false, error: 'ALL_PROVIDERS_FAILED', attempts }
  } finally {
    if (deadlineTimer !== null) clearTimeout(deadlineTimer)
  }
}
