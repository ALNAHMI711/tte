/* TTE service worker: app-shell caching only.
 *
 * Security rules:
 * - Only same-origin GET requests are ever cached (JS/CSS/icons/manifest).
 * - Supabase, Binance and every other cross-origin request bypass the cache
 *   entirely, so market data, sessions and account data are never stored.
 * - Navigations are network-first so a new deployment is picked up at once;
 *   the cached shell is only an offline fallback.
 */
const CACHE_NAME = 'tte-shell-v1';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  // Never intercept cross-origin traffic (Supabase API/Auth, Binance, fonts).
  if (url.origin !== self.location.origin) return;
  // Never cache anything that looks like an API/auth endpoint, even same-origin.
  if (/\/(rest|auth|functions)\/v1\//.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
