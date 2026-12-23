// Codes the Drive OAuth callback hands to /families/:id/settings/storage?error=<CODE>.
// The page only ever shows these fixed strings; the query value itself is never rendered.
export const STORAGE_ERROR_MESSAGES = {
  OAUTH_STATE_INVALID:
    '연결 시도가 만료되었거나 이미 처리되었어요. 뒤로 가기·새로고침을 했거나 10분이 지났을 때 생길 수 있어요. 다시 연결해 주세요.',
  ACCESS_DENIED: 'Google Drive 접근을 허용하지 않아 연결하지 않았어요. 연결하려면 다시 시도하고 권한을 허용해 주세요.',
  OAUTH_CODE_MISSING: 'Google에서 인증 정보를 받지 못했어요. 다시 연결해 주세요.',
  FORBIDDEN: '가족 대표(Owner)만 Google Drive를 연결할 수 있어요.',
  STORAGE_CONNECT_FAILED: 'Google Drive 연결에 실패했어요. 잠시 후 다시 시도해 주세요.',
} as const

export type StorageErrorCode = keyof typeof STORAGE_ERROR_MESSAGES

export const GENERIC_STORAGE_ERROR_MESSAGE = 'Google Drive 연결에 실패했어요. 잠시 후 다시 시도해 주세요.'

export function getStorageErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null
  return Object.hasOwn(STORAGE_ERROR_MESSAGES, code) ? STORAGE_ERROR_MESSAGES[code as StorageErrorCode] : GENERIC_STORAGE_ERROR_MESSAGE
}

// `/` is only ever an OAuth-callback landing spot (the real home is /families). The callback redirects there with
// ?error=CODE when the family is unknown; the code is mapped to a fixed message, handed to /families through
// navigation state, and the query is dropped.
export const HOME_ERROR_STATE_KEY = 'homeErrorMessage'

export function resolveHomeRedirect(search: string): { to: string; state: { homeErrorMessage: string } | undefined } {
  const homeErrorMessage = getStorageErrorMessage(new URLSearchParams(search).get('error'))
  return { to: '/families', state: homeErrorMessage ? { homeErrorMessage } : undefined }
}

export function readHomeErrorNotice(state: unknown): string | null {
  if (!state || typeof state !== 'object') return null
  const value = (state as Record<string, unknown>)[HOME_ERROR_STATE_KEY]
  const known: readonly string[] = [...Object.values(STORAGE_ERROR_MESSAGES), GENERIC_STORAGE_ERROR_MESSAGE]
  return typeof value === 'string' && known.includes(value) ? value : null
}
