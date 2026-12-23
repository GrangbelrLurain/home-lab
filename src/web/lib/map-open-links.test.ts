import { describe, expect, it } from 'vitest'
import {
  buildExternalMapLinks,
  detectMapProvider,
  getExternalMapShortLabel,
} from './map-open'

describe('detectMapProvider', () => {
  it('detects Google hosts including the maps.app.goo.gl shortlink', () => {
    expect(detectMapProvider('https://www.google.com/maps/search/?api=1&query=맛집')).toBe('GOOGLE')
    expect(detectMapProvider('https://maps.app.goo.gl/abc123')).toBe('GOOGLE')
    expect(detectMapProvider('https://www.google.co.kr/maps')).toBe('GOOGLE')
  })

  it('detects Naver hosts including the naver.me shortlink', () => {
    expect(detectMapProvider('https://map.naver.com/p/search/맛집')).toBe('NAVER')
    expect(detectMapProvider('https://naver.me/abc123')).toBe('NAVER')
  })

  it('returns null for unknown hosts, unsafe URLs, and empty input', () => {
    expect(detectMapProvider('https://map.kakao.com/link/search/맛집')).toBeNull()
    expect(detectMapProvider('javascript:alert(1)')).toBeNull()
    expect(detectMapProvider('not-a-url')).toBeNull()
    expect(detectMapProvider(null)).toBeNull()
    expect(detectMapProvider(undefined)).toBeNull()
  })
})

describe('getExternalMapShortLabel', () => {
  it('returns labelled chip text per provider (official logo sits beside the text)', () => {
    expect(getExternalMapShortLabel('GOOGLE')).toBe('Google 지도')
    expect(getExternalMapShortLabel('NAVER')).toBe('지도')
    expect(getExternalMapShortLabel(null)).toBe('지도 열기')
  })
})

describe('buildExternalMapLinks', () => {
  it('shows only the Google chip when only a Google URL is saved', () => {
    const links = buildExternalMapLinks({
      title: '카페 이름',
      placeName: '카페 이름',
      lat: 37.5,
      lng: 127.0,
      mapProvider: 'MANUAL',
      mapUrl: 'https://maps.app.goo.gl/xyz789',
    })
    expect(links).toEqual([
      {
        provider: 'GOOGLE',
        label: '구글 지도에서 열기',
        shortLabel: 'Google 지도',
        href: 'https://maps.app.goo.gl/xyz789',
      },
    ])
  })

  it('shows only the Naver chip when only a Naver URL is saved (detected host wins over stale provider)', () => {
    const links = buildExternalMapLinks({
      title: '맛집 이름',
      placeName: '맛집 이름',
      lat: 37.5547,
      lng: 126.9707,
      mapProvider: 'GOOGLE',
      mapUrl: 'https://naver.me/example',
    })
    expect(links).toEqual([
      {
        provider: 'NAVER',
        label: '네이버 지도에서 열기',
        shortLabel: '지도',
        href: 'https://naver.me/example',
      },
    ])
  })

  it('shows both chips when both provider URLs are saved', () => {
    const links = buildExternalMapLinks({
      title: '전망대',
      googleMapUrl: 'https://maps.app.goo.gl/google1',
      naverMapUrl: 'https://naver.me/naver1',
    })
    expect(links.map((l) => l.provider)).toEqual(['GOOGLE', 'NAVER'])
    expect(links.map((l) => l.shortLabel)).toEqual(['Google 지도', '지도'])
    expect(links.map((l) => l.href)).toEqual([
      'https://maps.app.goo.gl/google1',
      'https://naver.me/naver1',
    ])
  })

  it('shows both chips when the saved mapUrl covers one provider and the explicit field covers the other', () => {
    const links = buildExternalMapLinks({
      title: '전망대',
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=전망대',
      naverMapUrl: 'https://map.naver.com/p/search/전망대',
    })
    expect(links.map((l) => l.provider)).toEqual(['GOOGLE', 'NAVER'])
    expect(links[0].href).toBe('https://www.google.com/maps/search/?api=1&query=전망대')
    expect(links[1].href).toBe('https://map.naver.com/p/search/전망대')
  })

  it('shows no chip when no URL is saved, even with a name/address and coordinates', () => {
    expect(
      buildExternalMapLinks({
        title: '전망대',
        placeName: '전망대',
        address: '서울특별시 어딘가',
        lat: 37.5547,
        lng: 126.9707,
        mapProvider: 'NAVER',
      }),
    ).toEqual([])
    expect(buildExternalMapLinks({ title: '맛집 이름', mapProvider: 'GOOGLE' })).toEqual([])
    expect(buildExternalMapLinks({ title: '   ' })).toEqual([])
  })

  it('shows a single generic chip for an unrecognised saved URL', () => {
    const links = buildExternalMapLinks({
      title: '맛집 이름',
      mapProvider: 'MANUAL',
      mapUrl: 'https://map.kakao.com/link/search/맛집',
    })
    expect(links).toEqual([
      {
        provider: null,
        shortLabel: '지도 열기',
        label: '지도에서 열기',
        href: 'https://map.kakao.com/link/search/맛집',
      },
    ])
  })

  it('ignores an unsafe saved URL instead of generating provider search links', () => {
    expect(
      buildExternalMapLinks({
        title: '맛집 이름',
        mapProvider: 'NAVER',
        mapUrl: 'javascript:alert(1)',
      }),
    ).toEqual([])
    expect(
      buildExternalMapLinks({
        title: '맛집 이름',
        googleMapUrl: 'javascript:alert(1)',
        naverMapUrl: null,
      }),
    ).toEqual([])
  })

  it('keeps the saved link as the only chip when it cannot be searched on the other provider', () => {
    const links = buildExternalMapLinks({
      title: '   ',
      mapUrl: 'https://map.naver.com/p/search/맛집',
    })
    expect(links).toEqual([
      expect.objectContaining({ provider: 'NAVER', href: 'https://map.naver.com/p/search/맛집' }),
    ])
  })
})
