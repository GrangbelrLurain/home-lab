import { describe, expect, it } from 'vitest'
import { ApiError } from './api-client'
import {
  API_KEY_PLACEHOLDER,
  buildClaudeCodeMcpCommand,
  buildMcpCurlToolsListCommand,
  buildMcpEndpoint,
  buildMcpJsonConfig,
  countActiveApiKeys,
  formatApiKeyDate,
  formatApiKeyLastUsed,
  getApiKeyErrorMessage,
  getApiKeyStatus,
  getExpiryDays,
  getMcpConnectionExamples,
} from './trip-api-key-helpers'

describe('trip-api-key-helpers', () => {
  it('maps expiry options to days', () => {
    expect(getExpiryDays('none')).toBeUndefined()
    expect(getExpiryDays('30')).toBe(30)
    expect(getExpiryDays('90')).toBe(90)
    expect(getExpiryDays('365')).toBe(365)
  })

  it('derives key status and counts active keys', () => {
    const now = Date.parse('2026-12-21T00:00:00.000Z')
    const keys = [
      { revokedAt: null, expiresAt: null },
      { revokedAt: null, expiresAt: '2026-12-25T00:00:00.000Z' },
      { revokedAt: null, expiresAt: '2026-12-20T00:00:00.000Z' },
      { revokedAt: '2026-12-19T00:00:00.000Z', expiresAt: null },
    ]
    expect(getApiKeyStatus(keys[0]!, now)).toBe('active')
    expect(getApiKeyStatus(keys[1]!, now)).toBe('active')
    expect(getApiKeyStatus(keys[2]!, now)).toBe('expired')
    expect(getApiKeyStatus(keys[3]!, now)).toBe('revoked')
    expect(countActiveApiKeys(keys, now)).toBe(2)
  })

  it('builds MCP endpoint without double slash', () => {
    expect(buildMcpEndpoint('https://example.com')).toBe('https://example.com/mcp')
    expect(buildMcpEndpoint('https://example.com/')).toBe('https://example.com/mcp')
  })

  it('formats nullable dates gracefully', () => {
    expect(formatApiKeyDate(null)).toBe('없음')
    expect(formatApiKeyDate('invalid')).toBe('-')
    expect(formatApiKeyLastUsed(null)).toBe('사용 기록 없음')
    expect(formatApiKeyLastUsed('invalid')).toBe('사용 기록 없음')
    expect(formatApiKeyDate('2026-12-21T00:00:00.000Z')).toContain('2026')
    expect(formatApiKeyLastUsed('2026-12-21T05:30:00.000Z')).toContain('2026')
  })

  it('maps server API errors to Korean messages', () => {
    expect(getApiKeyErrorMessage(new ApiError('KEY_LIMIT_EXCEEDED', 'limit', 409), 'fallback')).toContain('10개')
    expect(getApiKeyErrorMessage(new ApiError('OTHER', 'conflict', 409), 'fallback')).toContain('10개')
    expect(getApiKeyErrorMessage(new ApiError('FORBIDDEN', 'forbidden', 403), 'fallback')).toContain('ORGANIZER')
    expect(getApiKeyErrorMessage(new ApiError('NOT_FOUND', 'missing', 404), 'fallback')).toContain('찾을 수 없습니다')
    expect(getApiKeyErrorMessage(new ApiError('VALIDATION_ERROR', 'bad', 400), 'fallback')).toContain('입력값')
    expect(getApiKeyErrorMessage(new Error('unknown'), '기본 메시지')).toBe('기본 메시지')
  })
})

describe('MCP connection examples', () => {
  const endpoint = 'https://home-lab.example.com/mcp'

  it('builds the Claude Code registration command with the key placeholder', () => {
    expect(buildClaudeCodeMcpCommand(endpoint)).toBe(
      `claude mcp add --transport http family-trip ${endpoint} --header "Authorization: Bearer ${API_KEY_PLACEHOLDER}"`,
    )
  })

  it('builds a parseable JSON config with type, url, and Authorization header', () => {
    expect(JSON.parse(buildMcpJsonConfig(endpoint))).toEqual({
      mcpServers: {
        'family-trip': {
          type: 'http',
          url: endpoint,
          headers: { Authorization: `Bearer ${API_KEY_PLACEHOLDER}` },
        },
      },
    })
  })

  it('builds a curl tools/list check against the endpoint', () => {
    const command = buildMcpCurlToolsListCommand(endpoint)
    expect(command).toContain(`curl -s -X POST '${endpoint}'`)
    expect(command).toContain(`Authorization: Bearer ${API_KEY_PLACEHOLDER}`)
    expect(command).toContain('"method":"tools/list"')
    expect(command).toContain('"jsonrpc":"2.0"')
  })

  it('returns all three examples using the placeholder, never a real key', () => {
    const examples = getMcpConnectionExamples(endpoint)
    expect(examples.map((example) => example.id)).toEqual([
      'claude-code',
      'json-config',
      'curl-tools-list',
    ])
    for (const example of examples) {
      expect(example.code).toContain(endpoint)
      expect(example.code).toContain(API_KEY_PLACEHOLDER)
      expect(example.code).toContain('Bearer <키>')
    }
    expect(API_KEY_PLACEHOLDER).toBe('<키>')
  })

  it('normalizes a trailing slash on the endpoint', () => {
    expect(buildClaudeCodeMcpCommand(`${endpoint}/`)).toContain(`family-trip ${endpoint} `)
    expect(buildMcpJsonConfig(`${endpoint}/`)).toContain(`"url": "${endpoint}"`)
  })
})
