const APP_NAME = '가족 앱'

export function resolveWebRouteTitle(pathname: string): string {
  if (pathname === '/login') return `로그인 · ${APP_NAME}`
  if (pathname === '/onboarding') return `가족 시작하기 · ${APP_NAME}`
  if (pathname.startsWith('/invite/')) return `초대장 · ${APP_NAME}`
  if (pathname === '/families') return `내 가족 · ${APP_NAME}`
  if (/^\/families\/[^/]+\/settings\/storage$/.test(pathname)) return `저장소 설정 · ${APP_NAME}`
  if (pathname.startsWith('/families/')) return `가족 상세 · ${APP_NAME}`
  if (pathname === '/trips' || pathname === '/trips/new') return `같이 · ${APP_NAME}`
  if (/^\/trips\/[^/]+\/itinerary$/.test(pathname)) return `일정 · ${APP_NAME}`
  if (/^\/trips\/[^/]+\/places$/.test(pathname)) return `장소 후보 · ${APP_NAME}`
  if (/^\/trips\/[^/]+\/bookings$/.test(pathname)) return `예약 · ${APP_NAME}`
  if (/^\/trips\/[^/]+\/checklists$/.test(pathname)) return `준비물 · ${APP_NAME}`
  if (/^\/trips\/[^/]+\/expenses$/.test(pathname)) return `정산 · ${APP_NAME}`
  if (pathname.startsWith('/trips/')) return `같이 · ${APP_NAME}`
  if (pathname === '/tasks') return `할 일 · ${APP_NAME}`
  if (pathname === '/calendar') return `캘린더 · ${APP_NAME}`
  if (pathname === '/settings') return `설정 · ${APP_NAME}`
  return APP_NAME
}
