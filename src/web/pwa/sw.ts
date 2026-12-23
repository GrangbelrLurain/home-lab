/// <reference lib="es2022" />

const APP_SHELL_CACHE = 'family-app-shell-v3'
const APP_SHELL_CACHE_PREFIX = 'family-app-shell-'
const TRIP_CACHE_PREFIX = 'trip-cache-'
const APP_SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']
const PUBLIC_STATIC_PATHS = new Set([
  '/privacy',
  '/privacy/',
  '/privacy.html',
  '/about',
  '/about/',
  '/about.html',
  '/terms',
  '/terms/',
  '/terms.html',
])

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void
}

interface SwFetchEvent extends Event {
  request: Request
  respondWith(response: Promise<Response> | Response): void
}

interface SwPushEvent extends Event {
  data?: {
    text(): string
    json(): unknown
  } | null
  waitUntil(promise: Promise<unknown>): void
}

interface SwNotificationClickEvent extends Event {
  notification: Notification & { data?: { linkUrl?: string } }
  waitUntil(promise: Promise<unknown>): void
}

interface SwMessageEvent extends Event {
  data: unknown
  ports: readonly MessagePort[]
}

interface SwWindowClient {
  url: string
  focus(): Promise<SwWindowClient>
  navigate?(url: string): Promise<SwWindowClient | null>
}

interface SwGlobalScope {
  clients: {
    claim(): Promise<void>
    matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>
    openWindow(url: string): Promise<SwWindowClient | null>
  }
  registration: ServiceWorkerRegistration
  skipWaiting(): Promise<void>
  addEventListener(type: 'install', listener: (event: SwExtendableEvent) => void): void
  addEventListener(type: 'activate', listener: (event: SwExtendableEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void
  addEventListener(type: 'push', listener: (event: SwPushEvent) => void): void
  addEventListener(type: 'notificationclick', listener: (event: SwNotificationClickEvent) => void): void
}

const sw = self as unknown as SwGlobalScope

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL_ASSETS).catch(() => undefined)),
  )
  void sw.skipWaiting()
})

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(APP_SHELL_CACHE_PREFIX) && key !== APP_SHELL_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => sw.clients.claim()),
  )
})

async function matchTripCaches(request: Request): Promise<Response | undefined> {
  const keys = await caches.keys()
  const tripKeys = keys.filter((key) => key.startsWith(TRIP_CACHE_PREFIX))
  for (const key of tripKeys) {
    const cache = await caches.open(key)
    const hit = await cache.match(request)
    if (hit) return hit
  }
  return undefined
}

sw.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Let public static legal/about documents bypass the service worker completely
  if (PUBLIC_STATIC_PATHS.has(url.pathname)) return

  // Browser navigations into the API (OAuth callbacks that 302 back into the app) must go straight to the network:
  // never answer them from the cache, never fall back to the cached SPA shell, and never swallow the redirect.
  if (request.mode === 'navigate' && url.pathname.startsWith('/api/')) return

  // Network-first for API GET requests with trip-cache-* fallback for offline reading
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await matchTripCaches(request)
        if (cached) return cached
        return new Response(
          JSON.stringify({
            error: {
              code: 'OFFLINE_UNAVAILABLE',
              message: '오프라인 상태이며 저장된 데이터가 없습니다.',
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        )
      }),
    )
    return
  }

  // Navigation requests: network-first, fallback to cached shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            void caches.open(APP_SHELL_CACHE).then((cache) => cache.put('/', copy))
          }
          return res
        })
        .catch(async () => (await caches.match('/')) || Response.error()),
    )
    return
  }

  // Static assets: cache-first, then network
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request).then((res) => {
        if (res.ok && url.pathname.startsWith('/assets/')) {
          const copy = res.clone()
          void caches.open(APP_SHELL_CACHE).then((cache) => cache.put(request, copy))
        }
        return res
      })
    }),
  )
})

type SwIncomingMessage =
  | { type: 'CACHE_TRIP'; tripId: string; urls: string[] }
  | { type: 'DELETE_TRIP_CACHE'; tripId: string }
  | { type: 'GET_CACHED_TRIPS' }

async function handleSwMessage(data: SwIncomingMessage): Promise<unknown> {
  if (data.type === 'CACHE_TRIP') {
    const cacheName = `${TRIP_CACHE_PREFIX}${data.tripId}`
    const cache = await caches.open(cacheName)
    let cachedCount = 0
    for (const rawUrl of data.urls) {
      try {
        const res = await fetch(rawUrl, { credentials: 'include' })
        if (res.ok) {
          await cache.put(rawUrl, res)
          cachedCount += 1
        }
      } catch {
        // Ignore individual URL failure so other offline assets still save
      }
    }
    return { ok: true, type: 'CACHE_TRIP', tripId: data.tripId, cachedCount }
  }

  if (data.type === 'DELETE_TRIP_CACHE') {
    const deleted = await caches.delete(`${TRIP_CACHE_PREFIX}${data.tripId}`)
    return { ok: true, type: 'DELETE_TRIP_CACHE', tripId: data.tripId, deleted }
  }

  if (data.type === 'GET_CACHED_TRIPS') {
    const keys = await caches.keys()
    const tripIds = keys
      .filter((key) => key.startsWith(TRIP_CACHE_PREFIX))
      .map((key) => key.slice(TRIP_CACHE_PREFIX.length))
    return { ok: true, type: 'GET_CACHED_TRIPS', tripIds }
  }

  return { ok: false, error: 'Unknown message type' }
}

sw.addEventListener('message', (event) => {
  const port = event.ports[0]
  const payload = event.data as SwIncomingMessage | undefined
  if (!payload || !payload.type) {
    port?.postMessage({ ok: false, error: 'Invalid message payload' })
    return
  }

  const work = handleSwMessage(payload)
    .then((result) => port?.postMessage(result))
    .catch((err: unknown) => {
      port?.postMessage({
        ok: false,
        error: err instanceof Error ? err.message : 'Service worker error',
      })
    })

  // Keep SW alive until message work finishes
  void work
})

sw.addEventListener('push', (event) => {
  let title = '가족 앱 알림'
  let body = '새로운 소식이 있습니다.'
  let linkUrl = '/'

  if (event.data) {
    try {
      const parsed = event.data.json() as { title?: string; body?: string; linkUrl?: string; link_url?: string }
      if (parsed.title) title = parsed.title
      if (parsed.body) body = parsed.body
      linkUrl = parsed.linkUrl || parsed.link_url || '/'
    } catch {
      body = event.data.text()
    }
  }

  event.waitUntil(
    sw.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { linkUrl },
    }),
  )
})

sw.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawLink = event.notification.data?.linkUrl || '/'
  const targetUrl = new URL(rawLink, self.location.origin).toString()

  event.waitUntil(
    sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === targetUrl) {
          return client.focus()
        }
      }
      return sw.clients.openWindow(targetUrl)
    }),
  )
})
