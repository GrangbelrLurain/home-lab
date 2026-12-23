import { describe, expect, it } from 'vitest'
import { buildExternalMapUrl, getExternalMapLabel } from './map-open'

describe('map-open', () => {
  it('returns provider-specific Korean labels', () => {
    expect(getExternalMapLabel('NAVER')).toBe('네이버 지도에서 열기')
    expect(getExternalMapLabel('GOOGLE')).toBe('구글 지도에서 열기')
    expect(getExternalMapLabel('MANUAL')).toBe('지도에서 열기')
    expect(getExternalMapLabel(undefined)).toBe('지도에서 열기')
  })

  it('prefers explicit safe http/https mapUrl when provided', () => {
    expect(
      buildExternalMapUrl({
        title: '속초시장',
        mapProvider: 'NAVER',
        mapUrl: 'https://naver.me/example',
      }),
    ).toBe('https://naver.me/example')
  })

  it('rejects unsafe javascript: mapUrl and falls back to provider search', () => {
    const url = buildExternalMapUrl({
      title: '속초해수욕장',
      mapProvider: 'NAVER',
      mapUrl: 'javascript:alert(1)',
    })
    expect(url).toBe('https://map.naver.com/p/search/%EC%86%8D%EC%B4%88%ED%95%B4%EC%88%98%EC%9A%95%EC%9E%A5')
  })

  it('builds Google Maps coordinate query when lat/lng and GOOGLE provider are given', () => {
    const url = buildExternalMapUrl({
      title: '설악산',
      placeName: '설악산 국립공원',
      lat: 38.1731,
      lng: 128.4872,
      mapProvider: 'GOOGLE',
    })
    expect(url).toContain('https://www.google.com/maps/search/?api=1&query=')
    expect(decodeURIComponent(url)).toContain('38.1731,128.4872 (설악산 국립공원)')
  })

  it('falls back to Naver coordinate URL when no name/address is present', () => {
    const url = buildExternalMapUrl({
      title: '   ',
      lat: 38.2,
      lng: 128.59,
      mapProvider: 'NAVER',
    })
    expect(url).toBe('https://map.naver.com/p/?c=128.59,38.2,15,0,0,0,dh')
  })
})
