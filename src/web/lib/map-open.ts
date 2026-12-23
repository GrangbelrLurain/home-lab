// TODO: Replace with src/core/lib/map-link.ts once Phase 3-A lands

export type MapProviderType = 'NAVER' | 'GOOGLE' | 'MANUAL'

export interface MapLinkTarget {
  title: string
  placeName?: string | null
  address?: string | null
  lat?: number | null
  lng?: number | null
  mapProvider?: MapProviderType | null
  mapUrl?: string | null
  /** Saved Google Maps URL, when one is stored (enables the 구글 지도 chip). */
  googleMapUrl?: string | null
  /** Saved Naver Map URL, when one is stored (enables the 네이버 지도 chip). */
  naverMapUrl?: string | null
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function getExternalMapLabel(provider?: MapProviderType | null): string {
  if (provider === 'NAVER') return '네이버 지도에서 열기'
  if (provider === 'GOOGLE') return '구글 지도에서 열기'
  return '지도에서 열기'
}

export type DetectedMapProvider = 'GOOGLE' | 'NAVER'

export interface ExternalMapLink {
  provider: DetectedMapProvider | null
  /** Full accessible/tool-tip label, e.g. 구글 지도에서 열기 */
  label: string
  /** Visible chip text next to the provider logo, e.g. Google 지도 / 지도 (NAVER wordmark precedes it) */
  shortLabel: string
  href: string
}

// NAVER's chip shows the official NAVER wordmark image followed by '지도';
// GOOGLE's chip shows the Google Maps pin followed by 'Google 지도'.
export function getExternalMapShortLabel(provider?: DetectedMapProvider | null): string {
  if (provider === 'NAVER') return '지도'
  if (provider === 'GOOGLE') return 'Google 지도'
  return '지도 열기'
}

export function detectMapProvider(url: string | null | undefined): DetectedMapProvider | null {
  if (!isSafeHttpUrl(url)) return null
  let hostname: string
  try {
    hostname = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  if (
    hostname === 'maps.app.goo.gl'
    || /(^|\.)google\.[a-z.]+$/.test(hostname)
  ) {
    return 'GOOGLE'
  }
  if (
    hostname === 'naver.me'
    || hostname === 'naver.com'
    || hostname.endsWith('.naver.com')
  ) {
    return 'NAVER'
  }
  return null
}

function buildProviderMapUrl(provider: DetectedMapProvider, target: MapLinkTarget): string {
  const queryText = (target.placeName || target.address || target.title).trim()
  const hasCoords = typeof target.lat === 'number' && Number.isFinite(target.lat)
    && typeof target.lng === 'number' && Number.isFinite(target.lng)

  if (provider === 'NAVER') {
    if (queryText) {
      return `https://map.naver.com/p/search/${encodeURIComponent(queryText)}`
    }
    if (hasCoords) {
      return `https://map.naver.com/p/?c=${target.lng},${target.lat},15,0,0,0,dh`
    }
    return 'https://map.naver.com/'
  }

  if (hasCoords) {
    const q = queryText ? `${target.lat},${target.lng} (${queryText})` : `${target.lat},${target.lng}`
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
  }

  if (queryText) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryText)}`
  }

  return 'https://www.google.com/maps'
}

function toExternalMapLink(provider: DetectedMapProvider | null, href: string): ExternalMapLink {
  return {
    provider,
    label: getExternalMapLabel(provider),
    shortLabel: getExternalMapShortLabel(provider),
    href,
  }
}

/**
 * Resolve the map chip(s) to show for a place.
 *
 * Only providers with a SAVED URL get a chip: a saved Google URL enables the
 * 구글 지도 chip, a saved Naver URL enables the 네이버 지도 chip, and both
 * saved URLs show both chips. Search links are never generated from the
 * place name/address/coordinates here — showing a provider the user never
 * saved a link for was a bug. A saved URL on an unrecognised host shows the
 * single generic "지도 열기" chip, and with no saved URL at all there is no
 * chip. Unsafe URLs are ignored. The provider of a saved `mapUrl` is
 * detected from its host (the stored provider field can be stale/MANUAL);
 * explicit `googleMapUrl`/`naverMapUrl` win over the detected `mapUrl`.
 */
export function buildExternalMapLinks(target: MapLinkTarget): ExternalMapLink[] {
  const byProvider = new Map<DetectedMapProvider, string>()
  let genericUrl: string | null = null

  if (isSafeHttpUrl(target.googleMapUrl)) {
    byProvider.set('GOOGLE', target.googleMapUrl)
  }
  if (isSafeHttpUrl(target.naverMapUrl)) {
    byProvider.set('NAVER', target.naverMapUrl)
  }
  if (isSafeHttpUrl(target.mapUrl)) {
    const detected = detectMapProvider(target.mapUrl)
    if (detected) {
      if (!byProvider.has(detected)) {
        byProvider.set(detected, target.mapUrl)
      }
    } else if (!genericUrl) {
      genericUrl = target.mapUrl
    }
  }

  const links: ExternalMapLink[] = []
  for (const provider of ['GOOGLE', 'NAVER'] as const) {
    const href = byProvider.get(provider)
    if (href) {
      links.push(toExternalMapLink(provider, href))
    }
  }
  if (links.length > 0) {
    return links
  }
  if (genericUrl) {
    return [toExternalMapLink(null, genericUrl)]
  }
  return []
}

// Legacy single-link helper (still used by PinMap): unlike buildExternalMapLinks
// it generates a provider search URL when no saved URL exists.
export function buildExternalMapUrl(target: MapLinkTarget): string {
  if (isSafeHttpUrl(target.mapUrl)) {
    return target.mapUrl
  }

  return buildProviderMapUrl(target.mapProvider === 'NAVER' ? 'NAVER' : 'GOOGLE', target)
}
