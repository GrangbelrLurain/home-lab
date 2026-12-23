import { describe, expect, it } from 'vitest'
import { buildExternalBrowserUrl, detectInAppBrowser } from './in-app-browser'

describe('in-app-browser detection', () => {
  it('detects KakaoTalk on Android and builds Chrome intent URL', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 KAKAOTALK 10.5.0'
    const info = detectInAppBrowser(ua)
    expect(info).toEqual({
      isInApp: true,
      appName: 'KAKAOTALK',
      isAndroid: true,
      isIOS: false,
    })

    expect(buildExternalBrowserUrl('https://family.example.com/invite/family/abc', ua)).toBe(
      'intent://family.example.com/invite/family/abc#Intent;scheme=https;package=com.android.chrome;end',
    )
  })

  it('detects KakaoTalk on iOS and returns null intent URL', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 KAKAOTALK'
    const info = detectInAppBrowser(ua)
    expect(info).toEqual({
      isInApp: true,
      appName: 'KAKAOTALK',
      isAndroid: false,
      isIOS: true,
    })
    expect(buildExternalBrowserUrl('https://family.example.com/invite/family/abc', ua)).toBeNull()
  })

  it('returns isInApp=false for standard Chrome and Safari', () => {
    const chromeUa =
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'
    expect(detectInAppBrowser(chromeUa).isInApp).toBe(false)
    expect(buildExternalBrowserUrl('https://family.example.com/invite/family/abc', chromeUa)).toBeNull()
  })
})
