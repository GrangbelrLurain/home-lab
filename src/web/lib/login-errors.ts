// Codes the OAuth callback hands to /login?error=<CODE>.
// The login page only ever shows these fixed strings; the query value itself is never rendered.
export const LOGIN_ERROR_MESSAGES = {
  OAUTH_STATE:
    '로그인 시도가 만료되었거나 이미 처리되었어요. 여러 탭에서 동시에 로그인했거나, 뒤로 가기·새로고침을 했을 때 생길 수 있어요. 아래 버튼으로 다시 로그인해 주세요.',
  OAUTH_EXCHANGE: 'Google 계정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  INVITE_REQUIRED:
    '처음 오셨다면 가족이 보내준 초대 링크로 접속해 주세요. 초대가 만료되었거나 취소되었다면 초대한 분께 새 초대 링크를 요청해 주세요.',
  INVITE_EXHAUSTED: '이 초대 링크는 이미 사용되었어요. 초대한 분께 새 초대 링크를 요청해 주세요.',
  EMAIL_CONFLICT:
    '이 이메일은 이미 다른 계정에 연결되어 있어요. 이전에 가입할 때 사용한 Google 계정으로 로그인해 주세요.',
} as const

export type LoginErrorCode = keyof typeof LOGIN_ERROR_MESSAGES

export const GENERIC_LOGIN_ERROR_MESSAGE = '로그인에 실패했어요. 잠시 후 다시 시도해 주세요.'

function isLoginErrorCode(code: string | null | undefined): code is LoginErrorCode {
  return typeof code === 'string' && Object.hasOwn(LOGIN_ERROR_MESSAGES, code)
}

// Shown for INVITE_REQUIRED only after the stored invite was re-checked and is still valid
// (the server cookie was lost, e.g. expired, but the invite itself is fine).
export const INVITE_KEPT_MESSAGE =
  '로그인 중 초대 정보가 사라졌어요. 초대는 아직 유효하니 아래 버튼으로 다시 로그인해 주세요. 초대 정보는 그대로 유지돼요.'

export function getLoginErrorMessage(
  code: string | null | undefined,
  options: { inviteKept?: boolean } = {},
): string | null {
  if (!code) return null
  if (code === 'INVITE_REQUIRED' && options.inviteKept) return INVITE_KEPT_MESSAGE
  return isLoginErrorCode(code) ? LOGIN_ERROR_MESSAGES[code] : GENERIC_LOGIN_ERROR_MESSAGE
}

// The attempt failed but the invite was never judged: reuse the stored invite right away.
export function canRetryWithPendingInvite(code: string | null | undefined): boolean {
  return code === 'OAUTH_STATE' || code === 'OAUTH_EXCHANGE'
}

// INVITE_REQUIRED means "no usable invite reached the server": either the invite is dead or only the cookie was lost.
// Ask the server (public preview) before offering the stored invite again.
export function shouldRevalidatePendingInvite(code: string | null | undefined): boolean {
  return code === 'INVITE_REQUIRED'
}

export function shouldDropPendingInvite(code: string | null | undefined): boolean {
  return code === 'INVITE_EXHAUSTED' || code === 'EMAIL_CONFLICT'
}
