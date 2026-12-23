import { describe, expect, it } from 'vitest'
import { resolveLoginRedirect } from './login-redirect'
import { buildExternalBrowserUrl } from './in-app-browser'

describe('cross-review navigation regressions', () => {
  it('M-4: accepts only local single-slash login redirects', () => {
    expect(resolveLoginRedirect('/trips/abc')).toBe('/trips/abc')
    expect(resolveLoginRedirect('//evil.example')).toBe('/families')
    expect(resolveLoginRedirect('https://evil.example')).toBe('/families')
  })

  it('L-3: preserves URL fragments inside Android intent data without creating a second Intent delimiter', () => {
    const url = buildExternalBrowserUrl('https://example.test/path?q=one#section', 'Android KAKAOTALK')
    expect(url).toBe('intent://example.test/path?q=one%23section#Intent;scheme=https;package=com.android.chrome;end')
  })
})
