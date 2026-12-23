import * as React from 'react'
import { useNavigate, useParams } from 'react-router'
import { Check, Copy, ExternalLink, LogIn, UserPlus, Wrench } from 'lucide-react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Section } from '../../components/ui/section'
import { ErrorState, LoadingState } from '../../components/ui/states'
import {
  acceptInvite,
  ApiError,
  devMockLogin,
  getInvitePreview,
  type InvitePreview,
} from '../../lib/api-client'
import { buildExternalBrowserUrl, detectInAppBrowser } from '../../lib/in-app-browser'
import { copyShareText } from '../../lib/kakao-share'
import { formatVisibleFeatureList } from '../../lib/trip-helpers'
import { clearPendingInvite, savePendingInvite } from '../../lib/pending-invite'

export function InvitePage({ kind }: { kind: 'FAMILY' | 'TRIP' }) {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [preview, setPreview] = React.useState<InvitePreview | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [accepting, setAccepting] = React.useState(false)
  const [needsLogin, setNeedsLogin] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [mockLoading, setMockLoading] = React.useState(false)
  const isMockAuth = import.meta.env.VITE_AUTH_MODE === 'mock'

  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const inAppInfo = React.useMemo(() => detectInAppBrowser(userAgent), [userAgent])
  const externalBrowserUrl = React.useMemo(
    () => (typeof window !== 'undefined' ? buildExternalBrowserUrl(window.location.href, userAgent) : null),
    [userAgent],
  )

  const loadPreview = React.useCallback(async () => {
    if (!token) {
      setError('유효하지 않은 초대 링크입니다.')
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await getInvitePreview(token)
      setPreview(data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '초대 정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [token])

  React.useEffect(() => {
    void loadPreview()
  }, [loadPreview])

  async function handleCopy() {
    await copyShareText(window.location.href)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2500)
  }

  async function handleAccept() {
    setAccepting(true)
    setError(null)
    setNeedsLogin(false)
    try {
      await acceptInvite(token)
      clearPendingInvite()
      navigate(kind === 'TRIP' ? '/trips' : '/families', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setNeedsLogin(true)
      } else {
        setError(err instanceof ApiError ? err.message : '초대 수락에 실패했습니다.')
      }
    } finally {
      setAccepting(false)
    }
  }

  async function handleMockLoginAndAccept() {
    setMockLoading(true)
    setError(null)
    try {
      await devMockLogin()
      await acceptInvite(token)
      navigate(kind === 'TRIP' ? '/trips' : '/families', { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '개발용 로그인 합류에 실패했습니다.')
    } finally {
      setMockLoading(false)
    }
  }

  const targetTitle = preview
    ? 'familyName' in preview
      ? preview.familyName
      : preview.tripTitle
    : ''

  return (
    <div className="min-h-dvh bg-canvas px-page-x py-8 flex items-center justify-center">
      <div className="w-full max-w-md space-y-section-gap">
        {inAppInfo.isInApp && (
          <Section bordered className="border-warn-border bg-warn-soft p-5 space-y-stack">
            <h2 className="text-lg font-bold text-warn">외부 브라우저에서 열어 주세요</h2>
            <p className="text-sm leading-relaxed text-text">
              카카오톡 등 인앱 브라우저에서는 Google 로그인이 차단됩니다.
              {inAppInfo.isIOS
                ? ' 오른쪽 아래 또는 위 메뉴에서 "Safari로 열기"를 눌러 주세요.'
                : ' 오른쪽 위 메뉴에서 "다른 브라우저로 열기(Chrome)"를 선택하거나 링크를 복사해 주세요.'}
            </p>
            <div className="flex flex-col gap-inline">
              {externalBrowserUrl && (
                <a href={externalBrowserUrl} className="block">
                  <Button size="lg" className="w-full">
                    <ExternalLink className="h-5 w-5" aria-hidden="true" />
                    Chrome으로 열기
                  </Button>
                </a>
              )}
              <Button variant="outline" size="lg" className="w-full" onClick={handleCopy}>
                {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                {copied ? '초대 링크가 복사되었습니다' : '초대 링크 복사하기'}
              </Button>
            </div>
          </Section>
        )}

        {loading && <LoadingState message="초대 정보를 확인하고 있습니다..." />}

        {!loading && error && !preview && (
          <ErrorState title="초대장을 확인할 수 없습니다" message={error} onRetry={loadPreview} />
        )}

        {!loading && preview && (
          <Section bordered className="p-6 space-y-5">
            <div className="text-center space-y-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-container bg-accent-soft text-accent">
                <UserPlus className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex justify-center">
                <Badge variant="default">
                  {kind === 'TRIP' ? '게스트 초대' : '가족 합류 초대'} · {preview.role}
                </Badge>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-text">{targetTitle}</h1>
              <p className="text-base text-text-secondary">
                {kind === 'TRIP'
                  ? preview.targetType === 'TRIP' && preview.visibleTools
                    ? `초대를 수락하면 ${formatVisibleFeatureList({ enabledTools: preview.visibleTools, visibleTools: preview.visibleTools })}를 함께 볼 수 있습니다.`
                    : '초대를 수락하면 일정과 함께한 내용을 볼 수 있습니다.'
                  : '초대를 수락하면 가족 공간에 합류합니다.'}
              </p>
            </div>

            {error && (
              <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger">
                {error}
              </p>
            )}

            {needsLogin ? (
              <div className="space-y-stack">
                <p className="text-sm font-medium text-text-secondary text-center">
                  {isMockAuth
                    ? '먼저 개발용 계정으로 로그인하면 자동으로 합류됩니다.'
                    : '먼저 Google 계정으로 로그인하면 자동으로 합류됩니다.'}
                </p>
                {isMockAuth ? (
                  <Button
                    size="lg"
                    className="w-full"
                    onClick={handleMockLoginAndAccept}
                    disabled={mockLoading}
                  >
                    <Wrench className="h-5 w-5" aria-hidden="true" />
                    {mockLoading ? '합류 처리 중...' : '개발용 로그인으로 합류하기 (Mock)'}
                  </Button>
                ) : (
                  <a
                    href={`/api/v1/auth/google?invite=${encodeURIComponent(token)}`}
                    className="block"
                    onClick={() => savePendingInvite(token)}
                  >
                    <Button size="lg" className="w-full">
                      <LogIn className="h-5 w-5" aria-hidden="true" />
                      Google로 로그인하고 합류하기
                    </Button>
                  </a>
                )}
              </div>
            ) : (
              <div className="space-y-inline">
                <Button
                  size="lg"
                  className="w-full"
                  onClick={handleAccept}
                  disabled={accepting || mockLoading || inAppInfo.isInApp}
                >
                  {accepting ? '합류 처리 중...' : '초대 수락하고 시작하기'}
                </Button>
                {!inAppInfo.isInApp && isMockAuth && (
                  <Button
                    variant="outline"
                    size="lg"
                    className="w-full"
                    onClick={handleMockLoginAndAccept}
                    disabled={accepting || mockLoading}
                  >
                    <Wrench className="h-5 w-5" aria-hidden="true" />
                    {mockLoading ? '합류 처리 중...' : '처음 오셨다면 개발용 로그인으로 합류 (Mock)'}
                  </Button>
                )}
                {!inAppInfo.isInApp && !isMockAuth && (
                  <a
                    href={`/api/v1/auth/google?invite=${encodeURIComponent(token)}`}
                    className="block"
                    onClick={() => savePendingInvite(token)}
                  >
                    <Button variant="outline" size="lg" className="w-full">
                      <LogIn className="h-5 w-5" aria-hidden="true" />
                      처음 오셨다면 Google 로그인으로 합류
                    </Button>
                  </a>
                )}
              </div>
            )}
          </Section>
        )}
      </div>
    </div>
  )
}
