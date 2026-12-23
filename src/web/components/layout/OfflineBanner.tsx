import * as React from 'react'
import { WifiOff } from 'lucide-react'

export function OfflineBanner() {
  const [offline, setOffline] = React.useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false
    return navigator.onLine === false
  })

  React.useEffect(() => {
    const goOffline = () => setOffline(true)
    const goOnline = () => setOffline(false)
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online', goOnline)
    }
  }, [])

  if (!offline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b-stroke border-warn-border bg-warn-soft px-3 py-2 text-sm font-semibold text-warn"
    >
      <div className="mx-auto flex max-w-4xl items-center justify-center gap-2 text-center">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>오프라인 상태입니다 · 저장된 일정과 예약만 볼 수 있어요.</span>
      </div>
    </div>
  )
}
