import * as React from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { LogIn, ShieldCheck, Wrench } from 'lucide-react'
import { ApiError, devMockLogin, getInvitePreview } from '../../lib/api-client'
import { Button } from '../../components/ui/button'
import { Section } from '../../components/ui/section'
import { resolveLoginRedirect } from '../../lib/login-redirect'
import {
  canRetryWithPendingInvite,
  getLoginErrorMessage,
  shouldDropPendingInvite,
  shouldRevalidatePendingInvite,
} from '../../lib/login-errors'
import {
  clearPendingInvite,
  loadPendingInvite,
  revalidatePendingInvite,
  savePendingInvite,
} from '../../lib/pending-invite'

export function LoginPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [mockLoading, setMockLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const errorCode = searchParams.get('error')
  // After a failed Google callback the server cannot put the invite token in the redirect URL,
  // so a retry reuses the one this tab remembered before leaving for Google.
  const [pendingInvite, setPendingInvite] = React.useState(() =>
    canRetryWithPendingInvite(errorCode) ? loadPendingInvite() : null,
  )
  // INVITE_REQUIRED: the invite is either dead or only the cookie was lost. Ask the server before offering it again.
  const [revalidating, setRevalidating] = React.useState(
    () => shouldRevalidatePendingInvite(errorCode) && loadPendingInvite() !== null,
  )
  const invite = searchParams.get('invite') || pendingInvite
  const callbackErrorMessage = revalidating
    ? null
    : getLoginErrorMessage(errorCode, { inviteKept: shouldRevalidatePendingInvite(errorCode) && Boolean(pendingInvite) })

  React.useEffect(() => {
    if (shouldDropPendingInvite(errorCode)) clearPendingInvite()
  }, [errorCode])

  React.useEffect(() => {
    if (!revalidating) return
    let cancelled = false
    void revalidatePendingInvite(async (token) => {
      try {
        await getInvitePreview(token)
        return true
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) return false
        throw err
      }
    }).then((token) => {
      if (cancelled) return
      setPendingInvite(token)
      setRevalidating(false)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const redirect = resolveLoginRedirect(searchParams.get('redirect'))
  const isMockAuth = import.meta.env.VITE_AUTH_MODE === 'mock'

  const googleAuthHref = invite
    ? `/api/v1/auth/google?invite=${encodeURIComponent(invite)}`
    : '/api/v1/auth/google'

  async function handleMockLogin() {
    setMockLoading(true)
    setError(null)
    try {
      await devMockLogin()
      navigate(redirect, { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '개발용 로그인에 실패했습니다.')
    } finally {
      setMockLoading(false)
    }
  }

  return (
    <div className="min-h-dvh bg-canvas px-page-x py-10 flex items-center justify-center">
      <div className="w-full max-w-md space-y-section-gap">
        <Section bordered className="p-6">
          <div className="space-y-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-container bg-accent-soft text-accent">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-text">우리 가족 허브</h1>
            <p className="text-base text-text-secondary">
              초대받은 가족과 지인만 이용할 수 있는 프라이빗 공간입니다.
            </p>
          </div>

          <div className="mt-6 space-y-stack">
            {!isMockAuth && (
              <a href={googleAuthHref} className="block" onClick={() => invite && savePendingInvite(invite)}>
                <Button size="lg" className="w-full">
                  <LogIn className="h-5 w-5" aria-hidden="true" />
                  Google 계정으로 로그인
                </Button>
              </a>
            )}

            {isMockAuth && (
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={handleMockLogin}
                disabled={mockLoading}
              >
                <Wrench className="h-5 w-5" aria-hidden="true" />
                {mockLoading ? '개발용 로그인 중...' : '개발용 로그인 (Mock)'}
              </Button>
            )}

            {callbackErrorMessage && (
              <p role="alert" className="rounded-control bg-danger-soft p-3 text-sm font-medium leading-relaxed text-danger">
                {callbackErrorMessage}
                {pendingInvite && canRetryWithPendingInvite(errorCode) && ' 초대 정보는 그대로 유지돼요.'}
              </p>
            )}

            {error && (
              <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger">
                {error}
              </p>
            )}
          </div>

          <p className="mt-6 text-center text-sm leading-relaxed text-text-secondary">
            처음 오셨다면 가족이 보내준 초대 링크를 통해 접속해 주세요.
          </p>
        </Section>

        <nav
          aria-label="서비스 안내"
          className="flex items-center justify-center gap-4 text-xs text-text-secondary"
        >
          <a href="/about" className="hover:underline">
            서비스 소개
          </a>
          <span aria-hidden="true">·</span>
          <a href="/privacy" className="hover:underline">
            개인정보처리방침
          </a>
          <span aria-hidden="true">·</span>
          <a href="/terms" className="hover:underline">
            이용약관
          </a>
        </nav>
      </div>
    </div>
  )
}
