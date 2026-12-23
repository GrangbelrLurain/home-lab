import * as React from 'react'
import { useNavigate } from 'react-router'
import { Bell, Clock, Download, LogOut, Smartphone, Type } from 'lucide-react'
import type { TimeFormat } from '../../../core/lib/time-format'
import { useFontScale } from '../../components/layout/FontScaleProvider'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { AppShell } from '../../components/layout/AppShell'
import { Button } from '../../components/ui/button'
import { ListRow, Section, SectionHeader, SegmentedControl } from '../../components/ui/section'
import {
  type FontScale,
  logout,
  registerPushSubscription,
  unregisterPushSubscription,
} from '../../lib/api-client'
import { CalendarFeedSection } from './CalendarFeedSection'
import { WidgetTokensSection } from './WidgetTokensSection'

const PUSH_PREF_KEY = 'home_lab_push_enabled'

const SCALE_OPTIONS: Array<{ value: FontScale; label: string; sample: string }> = [
  { value: 'normal', label: '보통', sample: '16px' },
  { value: 'large', label: '크게', sample: '18px' },
  { value: 'xlarge', label: '아주 크게', sample: '20px' },
]

const TIME_FORMAT_OPTIONS: Array<{ value: TimeFormat; label: string; sample: string }> = [
  { value: '24h', label: '24시간', sample: '14:30' },
  { value: '12h', label: '12시간 (오전·오후)', sample: '오후 2:30' },
]

export function SettingsPage() {
  const { fontScale, setFontScale } = useFontScale()
  const { timeFormat, setTimeFormat } = useTimeFormat()
  const navigate = useNavigate()
  const [pushEnabled, setPushEnabled] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.localStorage.getItem(PUSH_PREF_KEY) === 'true'
  })
  const [pushBusy, setPushBusy] = React.useState(false)
  const [pushStatus, setPushStatus] = React.useState<string>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return '이 브라우저는 웹 푸시를 지원하지 않습니다. (Mock 모드 토글 가능)'
    }
    if (Notification.permission === 'granted') return '알림 권한이 허용되어 있습니다.'
    if (Notification.permission === 'denied') return '브라우저에서 알림이 차단되어 있습니다.'
    return '알림이 꺼져 있습니다.'
  })
  const [loggingOut, setLoggingOut] = React.useState(false)
  const [installPrompt, setInstallPrompt] = React.useState<
    (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null
  >(null)
  const [installDone, setInstallDone] = React.useState(false)

  React.useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(
        e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> },
      )
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  async function handleInstallPwa() {
    if (!installPrompt) return
    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice.outcome === 'accepted') {
      setInstallDone(true)
      setInstallPrompt(null)
    }
  }

  async function handleTogglePush() {
    setPushBusy(true)
    try {
      if (pushEnabled) {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready.catch(() => null)
          const sub = await reg?.pushManager?.getSubscription().catch(() => null)
          if (sub) {
            await unregisterPushSubscription(sub.endpoint).catch(() => {})
            await sub.unsubscribe().catch(() => {})
          }
        }
        window.localStorage.setItem(PUSH_PREF_KEY, 'false')
        setPushEnabled(false)
        setPushStatus('푸시 알림이 꺼졌습니다.')
        return
      }

      const isMockMode = import.meta.env.VITE_AUTH_MODE === 'mock'
      if ('Notification' in window && Notification.permission !== 'granted' && !isMockMode) {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          setPushStatus('브라우저에서 알림 권한이 허용되지 않았습니다.')
          return
        }
      }

      let registered = false
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready.catch(() => null)
        const sub = await reg?.pushManager?.getSubscription().catch(() => null)
        if (sub) {
          await registerPushSubscription(sub.toJSON())
          registered = true
        }
      }

      if (!registered) {
        await registerPushSubscription({
          endpoint: `https://mock.push.local/${crypto.randomUUID()}`,
          keys: { p256dh: 'mock-p256dh', auth: 'mock-auth' },
        }).catch(() => {})
      }

      window.localStorage.setItem(PUSH_PREF_KEY, 'true')
      setPushEnabled(true)
      setPushStatus(
        isMockMode
          ? 'Mock 모드로 푸시 알림이 켜졌습니다.'
          : '푸시 알림이 활성화되었습니다.',
      )
    } finally {
      setPushBusy(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await logout()
    } finally {
      setLoggingOut(false)
      navigate('/login', { replace: true })
    }
  }

  return (
    <AppShell title="설정">
      <div className="space-y-section-gap">
        <div className="space-y-2">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-inline">
                <Type className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                글자 크기
              </span>
            }
            description="보기 편한 크기를 선택하면 앱 전체 글자가 함께 커집니다."
          />
          <Section className="p-section-x">
            <SegmentedControl
              fullWidth
              ariaLabel="글자 크기 선택"
              value={fontScale}
              onChange={(scale) => setFontScale(scale, true)}
              options={SCALE_OPTIONS.map((opt) => ({
                value: opt.value,
                ariaLabel: `${opt.label} (${opt.sample})`,
                label: (
                  <span className="flex flex-col items-center leading-tight py-0.5">
                    <span>{opt.label}</span>
                    <span className="text-[11px] font-medium text-muted">{opt.sample}</span>
                  </span>
                ),
              }))}
            />
          </Section>
        </div>

        <div className="space-y-2">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-inline">
                <Clock className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                시간 표시
              </span>
            }
            description="24시간제 또는 12시간제(오전·오후) 중 선택하면 일정 시간 표시와 입력 방식이 함께 바뀝니다."
          />
          <Section className="p-section-x">
            <SegmentedControl
              fullWidth
              ariaLabel="시간 표시 선택"
              value={timeFormat}
              onChange={setTimeFormat}
              options={TIME_FORMAT_OPTIONS.map((opt) => ({
                value: opt.value,
                ariaLabel: `${opt.label} (${opt.sample})`,
                label: (
                  <span className="flex flex-col items-center leading-tight py-0.5">
                    <span>{opt.label}</span>
                    <span className="text-[11px] font-medium text-muted">{opt.sample}</span>
                  </span>
                ),
              }))}
            />
          </Section>
        </div>

        <div className="space-y-2">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-inline">
                <Bell className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                알림 설정
              </span>
            }
            description="새 댓글, 준비물 담당 지정, 출발 D-1 알림을 받습니다."
          />
          <Section>
            <ListRow className="flex items-center justify-between gap-stack">
              <p className="text-sm font-medium text-text-secondary">{pushStatus}</p>
              <Button
                variant={pushEnabled ? 'primary' : 'outline'}
                size="sm"
                role="switch"
                aria-checked={pushEnabled}
                disabled={pushBusy}
                onClick={handleTogglePush}
                className="shrink-0"
              >
                {pushEnabled ? '켜짐' : '켜기'}
              </Button>
            </ListRow>
          </Section>
        </div>

        <div className="space-y-2">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-inline">
                <Smartphone className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                홈 화면에 앱 추가 (PWA)
              </span>
            }
            description="인터넷이 느리거나 끊긴 곳에서도 아이콘 하나로 빠르게 열 수 있습니다."
          />
          {installPrompt && !installDone ? (
            <Section className="p-section-x">
              <Button variant="primary" size="default" className="w-full" onClick={handleInstallPwa}>
                <Download className="h-4 w-4" aria-hidden="true" />
                홈 화면에 바로 설치
              </Button>
            </Section>
          ) : (
            <Section divided>
              <ListRow className="text-sm text-text-secondary">
                <strong className="text-text">아이폰 (Safari):</strong> 하단{' '}
                <strong className="text-text">공유(□↑)</strong> →{' '}
                <strong className="text-text">홈 화면에 추가</strong>
              </ListRow>
              <ListRow className="text-sm text-text-secondary">
                <strong className="text-text">안드로이드 (Chrome):</strong> 우측 상단{' '}
                <strong className="text-text">⋮ 메뉴</strong> →{' '}
                <strong className="text-text">홈 화면에 추가</strong>
              </ListRow>
            </Section>
          )}
        </div>

        <CalendarFeedSection />

        <WidgetTokensSection />

        <div className="pt-2">
          <Button
            variant="outline"
            size="lg"
            className="w-full text-danger border-danger-border hover:bg-danger-soft"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            <LogOut className="h-5 w-5" aria-hidden="true" />
            {loggingOut ? '로그아웃 중...' : '로그아웃'}
          </Button>
        </div>
      </div>
    </AppShell>
  )
}
