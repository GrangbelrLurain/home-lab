export type InAppBrowserKind = 'KAKAOTALK' | 'INSTAGRAM' | 'FACEBOOK' | 'LINE' | 'NAVER'

export interface InAppBrowserInfo {
  isInApp: boolean
  appName: InAppBrowserKind | null
  isAndroid: boolean
  isIOS: boolean
}

export function detectInAppBrowser(userAgent: string): InAppBrowserInfo {
  const isAndroid = /Android/i.test(userAgent)
  const isIOS = /iPhone|iPad|iPod/i.test(userAgent)

  let appName: InAppBrowserKind | null = null
  if (/KAKAOTALK/i.test(userAgent)) appName = 'KAKAOTALK'
  else if (/Instagram/i.test(userAgent)) appName = 'INSTAGRAM'
  else if (/FBAN|FBAV/i.test(userAgent)) appName = 'FACEBOOK'
  else if (/Line\//i.test(userAgent)) appName = 'LINE'
  else if (/NAVER\(inapp/i.test(userAgent)) appName = 'NAVER'

  return {
    isInApp: appName !== null,
    appName,
    isAndroid,
    isIOS,
  }
}

export function buildExternalBrowserUrl(currentUrl: string, userAgent: string): string | null {
  const info = detectInAppBrowser(userAgent)
  if (!info.isInApp || !info.isAndroid) return null

  try {
    const parsed = new URL(currentUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    const stripped = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash ? encodeURIComponent(parsed.hash) : ''}`
    return `intent://${stripped}#Intent;scheme=${parsed.protocol.replace(':', '')};package=com.android.chrome;end`
  } catch {
    return null
  }
}
