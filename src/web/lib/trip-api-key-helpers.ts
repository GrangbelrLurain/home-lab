import type { TripApiKeyItem, TripApiKeyScope } from './api-client'

export const MAX_ACTIVE_TRIP_API_KEYS = 10

export type ApiKeyExpiryOption = 'none' | '30' | '90' | '365'

export const API_KEY_EXPIRY_OPTIONS: ReadonlyArray<{
  value: ApiKeyExpiryOption
  label: string
  days?: number
}> = [
  { value: 'none', label: '없음' },
  { value: '30', label: '30일', days: 30 },
  { value: '90', label: '90일', days: 90 },
  { value: '365', label: '1년', days: 365 },
]

export const API_KEY_SCOPE_OPTIONS: ReadonlyArray<{
  value: TripApiKeyScope
  label: string
}> = [
  { value: 'READ', label: '읽기' },
  { value: 'WRITE', label: '읽기·쓰기' },
]

export type ApiKeyStatus = 'active' | 'expired' | 'revoked'

export function getExpiryDays(option: ApiKeyExpiryOption): number | undefined {
  return API_KEY_EXPIRY_OPTIONS.find((item) => item.value === option)?.days
}

export function getApiKeyStatus(
  key: Pick<TripApiKeyItem, 'revokedAt' | 'expiresAt'>,
  nowMs: number = Date.now(),
): ApiKeyStatus {
  if (key.revokedAt) return 'revoked'
  if (key.expiresAt) {
    const expiresMs = Date.parse(key.expiresAt)
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) return 'expired'
  }
  return 'active'
}

export function countActiveApiKeys(
  keys: ReadonlyArray<Pick<TripApiKeyItem, 'revokedAt' | 'expiresAt'>>,
  nowMs: number = Date.now(),
): number {
  return keys.filter((key) => getApiKeyStatus(key, nowMs) === 'active').length
}

export function buildMcpEndpoint(origin: string): string {
  const normalized = origin.endsWith('/') ? origin.slice(0, -1) : origin
  return `${normalized}/mcp`
}

export function formatApiKeyDate(iso: string | null): string {
  if (!iso) return '없음'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '-'
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(ms))
}

export function formatApiKeyLastUsed(iso: string | null): string {
  if (!iso) return '사용 기록 없음'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '사용 기록 없음'
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms))
}

/**
 * Placeholder shown in connection examples in place of a real API key.
 * Examples never interpolate an issued raw key; the user replaces this
 * placeholder with their own key when copying an example into their tool.
 */
export const API_KEY_PLACEHOLDER = '<키>'

export type McpConnectionExampleId = 'claude-code' | 'json-config' | 'curl-tools-list'

export interface McpConnectionExample {
  id: McpConnectionExampleId
  title: string
  description: string
  code: string
}

function normalizeMcpEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '')
}

export function buildClaudeCodeMcpCommand(endpoint: string): string {
  return `claude mcp add --transport http family-trip ${normalizeMcpEndpoint(endpoint)} --header "Authorization: Bearer ${API_KEY_PLACEHOLDER}"`
}

export function buildMcpJsonConfig(endpoint: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        'family-trip': {
          type: 'http',
          url: normalizeMcpEndpoint(endpoint),
          headers: {
            Authorization: `Bearer ${API_KEY_PLACEHOLDER}`,
          },
        },
      },
    },
    null,
    2,
  )
}

export function buildMcpCurlToolsListCommand(endpoint: string): string {
  return [
    `curl -s -X POST '${normalizeMcpEndpoint(endpoint)}' \\`,
    `  -H 'Authorization: Bearer ${API_KEY_PLACEHOLDER}' \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -H 'Accept: application/json, text/event-stream' \\`,
    `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
  ].join('\n')
}

/** Connection examples for common MCP clients. `endpoint` is the MCP URL shown in the sheet. */
export function getMcpConnectionExamples(endpoint: string): McpConnectionExample[] {
  return [
    {
      id: 'claude-code',
      title: 'Claude Code',
      description: '터미널에서 실행해 서버를 등록합니다.',
      code: buildClaudeCodeMcpCommand(endpoint),
    },
    {
      id: 'json-config',
      title: '일반 JSON 설정',
      description: 'MCP 클라이언트 설정 파일의 mcpServers에 추가합니다.',
      code: buildMcpJsonConfig(endpoint),
    },
    {
      id: 'curl-tools-list',
      title: '연결 확인 (curl)',
      description: 'tools/list 요청으로 주소와 키 인증이 되는지 확인합니다.',
      code: buildMcpCurlToolsListCommand(endpoint),
    },
  ]
}

export function getApiKeyErrorMessage(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
      ? err.code
      : undefined
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined

  if (code === 'KEY_LIMIT_EXCEEDED' || status === 409) {
    return `활성 API 키는 최대 ${MAX_ACTIVE_TRIP_API_KEYS}개까지 발급할 수 있습니다. 사용하지 않는 키를 폐기한 뒤 다시 시도해 주세요.`
  }
  if (code === 'FORBIDDEN' || status === 403) {
    return 'API 키는 주최자(ORGANIZER)만 관리할 수 있습니다.'
  }
  if (code === 'NOT_FOUND' || status === 404) {
    return 'API 키를 찾을 수 없습니다.'
  }
  if (code === 'VALIDATION_ERROR' || status === 400) {
    return '입력값을 확인해 주세요. 키 이름은 1~60자여야 합니다.'
  }
  if (err instanceof TypeError) {
    return '네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
  }
  return fallback
}
