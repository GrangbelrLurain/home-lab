export const TRIP_CACHE_PREFIX = 'trip-cache-'

export type SwRequestMessage =
  | { type: 'CACHE_TRIP'; tripId: string; urls: string[] }
  | { type: 'DELETE_TRIP_CACHE'; tripId: string }
  | { type: 'GET_CACHED_TRIPS' }

export type SwResponseMessage =
  | { ok: true; type: 'CACHE_TRIP'; tripId: string; cachedCount: number }
  | { ok: true; type: 'DELETE_TRIP_CACHE'; tripId: string; deleted: boolean }
  | { ok: true; type: 'GET_CACHED_TRIPS'; tripIds: string[] }
  | { ok: false; error: string }

export function tripCacheName(tripId: string): string {
  return `${TRIP_CACHE_PREFIX}${tripId}`
}

export function parseTripIdFromCacheName(cacheName: string): string | null {
  if (!cacheName.startsWith(TRIP_CACHE_PREFIX)) return null
  const tripId = cacheName.slice(TRIP_CACHE_PREFIX.length)
  return tripId.length > 0 ? tripId : null
}

export function createCacheTripMessage(tripId: string, urls: string[]): SwRequestMessage {
  const cleanUrls = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)))
  return { type: 'CACHE_TRIP', tripId, urls: cleanUrls }
}

export function createDeleteTripCacheMessage(tripId: string): SwRequestMessage {
  return { type: 'DELETE_TRIP_CACHE', tripId }
}

export function createListCachedTripsMessage(): SwRequestMessage {
  return { type: 'GET_CACHED_TRIPS' }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null
  }
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  } catch (err) {
    console.warn('Service worker registration failed', err)
    return null
  }
}

async function postSwMessage<T extends SwResponseMessage>(message: SwRequestMessage): Promise<T> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('이 브라우저는 오프라인 저장을 지원하지 않습니다.')
  }
  const registration = await navigator.serviceWorker.ready
  const worker = registration.active || navigator.serviceWorker.controller
  if (!worker) {
    throw new Error('서비스 워커가 아직 준비되지 않았습니다.')
  }

  return new Promise<T>((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = window.setTimeout(() => {
      reject(new Error('오프라인 저장 응답 시간이 초과되었습니다.'))
    }, 15000)

    channel.port1.onmessage = (event: MessageEvent<T>) => {
      window.clearTimeout(timer)
      const data = event.data
      if (!data || !data.ok) {
        reject(new Error(data && 'error' in data ? data.error : '오프라인 저장 요청 실패'))
        return
      }
      resolve(data)
    }

    worker.postMessage(message, [channel.port2])
  })
}

export async function cacheTripOffline(tripId: string, urls: string[]): Promise<number> {
  const res = await postSwMessage<Extract<SwResponseMessage, { type: 'CACHE_TRIP' }>>(
    createCacheTripMessage(tripId, urls),
  )
  return res.cachedCount
}

export async function removeTripOfflineCache(tripId: string): Promise<boolean> {
  const res = await postSwMessage<Extract<SwResponseMessage, { type: 'DELETE_TRIP_CACHE' }>>(
    createDeleteTripCacheMessage(tripId),
  )
  return res.deleted
}

export async function listCachedTrips(): Promise<string[]> {
  const res = await postSwMessage<Extract<SwResponseMessage, { type: 'GET_CACHED_TRIPS' }>>(
    createListCachedTripsMessage(),
  )
  return res.tripIds
}
