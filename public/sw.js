/* Performance Sportive — service worker (static implementation only). */
const CACHE_PREFIX = 'performance-sportive-'
const CACHE = CACHE_PREFIX + 'v6'

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon-64.png',
  '/favicon.ico',
  // Cairo TTFs are required by the text-based PDF generator, including offline.
  '/fonts/Cairo_400Regular.ttf',
  '/fonts/Cairo_700Bold.ttf',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  )
})

async function networkFirst(request, isNavigation) {
  let cache
  try {
    cache = await caches.open(CACHE)
  } catch (_) {
    try {
      return await fetch(request)
    } catch (err) {
      return offlineResponse(isNavigation)
    }
  }

  try {
    const response = await fetch(request)
    // Only cache successful, same-origin, basic responses.
    if (response && response.ok && response.type === 'basic' && !request.headers.has('range')) {
      cache.put(request, response.clone()).catch(() => {})
    }
    return response
  } catch (_) {
    const cached = await cache.match(request).catch(() => undefined)
    if (cached) return cached

    if (isNavigation) {
      const shell = await cache.match('/index.html').catch(() => undefined)
      if (shell) return shell
      const root = await cache.match('/').catch(() => undefined)
      if (root) return root
    }

    // Never leave the fetch event unhandled when neither network nor cache works.
    return offlineResponse(isNavigation)
  }
}

function offlineResponse(isNavigation) {
  if (isNavigation) {
    return new Response(
      '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>Performance Sportive</title><body style="font-family:sans-serif;padding:2rem;text-align:center">لا تتوفر نسخة دون اتصال.</body></html>',
      { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    )
  }
  return new Response('', { status: 503, statusText: 'Offline' })
}

// The page asks a waiting worker to activate as soon as an update is installed.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  let url
  try {
    url = new URL(request.url)
  } catch (_) {
    return
  }
  // Never intercept or cache cross-origin requests.
  if (url.origin !== self.location.origin) return

  event.respondWith(networkFirst(request, request.mode === 'navigate'))
})
