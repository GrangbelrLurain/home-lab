import * as React from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ArrowLeft, CalendarDays, Compass, ListChecks, Settings, Users } from 'lucide-react'
import { cn } from '../../lib/utils'
import { OfflineBanner } from './OfflineBanner'

interface AppShellProps {
  title: string
  backTo?: string
  rightAction?: React.ReactNode
  hideNav?: boolean
  children: React.ReactNode
}

const navItems = [
  { label: '같이', to: '/trips', icon: Compass, match: (p: string) => p.startsWith('/trips') },
  {
    label: '할 일',
    to: '/tasks',
    icon: ListChecks,
    match: (p: string) => p.startsWith('/tasks'),
  },
  {
    label: '캘린더',
    to: '/calendar',
    icon: CalendarDays,
    match: (p: string) => p.startsWith('/calendar'),
  },
  {
    label: '가족',
    to: '/families',
    icon: Users,
    match: (p: string) => p.startsWith('/families') || p.startsWith('/onboarding'),
  },
  { label: '설정', to: '/settings', icon: Settings, match: (p: string) => p.startsWith('/settings') },
]

export function AppShell({
  title,
  backTo,
  rightAction,
  hideNav = false,
  children,
}: AppShellProps) {
  const location = useLocation()
  const navigate = useNavigate()

  return (
    <div className="min-h-dvh bg-canvas text-text flex flex-col">
      <header className="sticky top-0 z-20 border-b-stroke border-line bg-surface/95 backdrop-blur-xs shadow-float">
        <div className="mx-auto flex min-h-[56px] w-full max-w-2xl items-center justify-between gap-inline px-3">
          <div className="flex min-w-0 items-center gap-inline">
            {backTo && (
              <button
                type="button"
                onClick={() => navigate(backTo)}
                aria-label="뒤로 가기"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <h1 className="truncate text-lg font-extrabold tracking-tight text-text">
              {title}
            </h1>
          </div>
          {rightAction && <div className="shrink-0">{rightAction}</div>}
        </div>
        <OfflineBanner />
      </header>

      <main className={cn('mx-auto w-full max-w-2xl flex-1 px-page-x py-page-y', !hideNav && 'pb-24')}>
        {children}
      </main>

      {!hideNav && (
        <nav
          aria-label="주요 메뉴"
          className="fixed inset-x-0 bottom-0 z-30 border-t-stroke border-line bg-surface/95 backdrop-blur-xs shadow-float pb-[env(safe-area-inset-bottom)]"
        >
          <div className="mx-auto grid max-w-2xl grid-cols-5">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = item.match(location.pathname)
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    'flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[13px] font-bold transition-colors',
                    active ? 'text-accent' : 'text-text-secondary hover:text-text',
                  )}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon className={cn('h-5 w-5', active && 'stroke-[2.5]')} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              )
            })}
          </div>
        </nav>
      )}
    </div>
  )
}
