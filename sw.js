const CACHE_NAME = 'inventaria-v1.3.0';
const REQUIRED_ASSETS = ['./index.html', './manifest.json'];
const OPTIONAL_ASSETS = ['./icon-192.png', './icon-512.png', './icon-maskable-512.png'];

function isExternalApiOrDb(url) {
  const h = url.hostname.toLowerCase();
  if (h === 'fonts.googleapis.com' || h === 'fonts.gstatic.com') return false;
  if (
    h.includes('firestore') ||
    h.includes('firebaseio.com') ||
    h.includes('firebaseapp.com') ||
    h.includes('identitytoolkit') ||
    h.includes('securetoken') ||
    h.includes('generativelanguage') ||
    h.includes('googleapis.com')
  ) {
    return true;
  }
  return false;
}

function shouldCacheResponse(request, response) {
  if (!response || response.status !== 200 || response.redirected) return false;
  try {
    const reqUrl = new URL(request.url);
    const sameOrigin = reqUrl.origin === self.location.origin;
    const isAllowedStatic =
      reqUrl.hostname.endsWith('gstatic.com') ||
      reqUrl.hostname === 'fonts.googleapis.com';
    return sameOrigin || isAllowedStatic;
  } catch (_) {
    return false;
  }
}

async function cleanRedirectedResponse(response) {
  if (!response || !response.redirected) return response;
  const blob = await response.blob();
  return new Response(blob, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Imprescindibles: si fallan, falla la instalación para conservar el SW anterior
    for (const url of REQUIRED_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' }));
    }
    const indexCopy = await cache.match('./index.html');
    if (indexCopy) {
      await cache.put('./', indexCopy.clone());
    }
    // Opcionales: nunca tumban la instalación
    for (const url of OPTIONAL_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' })).catch(() => {});
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const currentCache = await caches.open(CACHE_NAME);
    const hasIndex = await currentCache.match('./index.html', { ignoreSearch: true });
    if (hasIndex) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      );
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let reqUrl;
  try {
    reqUrl = new URL(event.request.url);
  } catch (_) {
    return;
  }

  if (reqUrl.protocol !== 'http:' && reqUrl.protocol !== 'https:') return;
  if (isExternalApiOrDb(reqUrl)) return;

  // Navegación: estrictamente offline-first
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match('./index.html', { ignoreSearch: true })) ||
        (await cache.match('./', { ignoreSearch: true })) ||
        (await cache.match('index.html', { ignoreSearch: true }));

      const refreshPromise = fetch(new Request('./index.html', { cache: 'reload' }))
        .then(async (netRes) => {
          if (shouldCacheResponse(new Request(new URL('./index.html', self.location.href).href), netRes)) {
            await cache.put('./index.html', netRes.clone());
            await cache.put('./', netRes.clone());
          }
          return netRes;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(refreshPromise);
        return cleanRedirectedResponse(cached);
      }

      const netRes = await refreshPromise;
      if (netRes) {
        return cleanRedirectedResponse(netRes);
      }

      return new Response('Sin conexión y sin copia en caché disponible.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })());
    return;
  }

  // Estáticos: cache-first con refresco en segundo plano
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request, { ignoreSearch: true });

    const bgRefresh = fetch(event.request)
      .then(async (netRes) => {
        if (shouldCacheResponse(event.request, netRes)) {
          await cache.put(event.request, netRes.clone());
        }
        return netRes;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(bgRefresh);
      return cached;
    }

    const netRes = await bgRefresh;
    if (netRes) {
      return netRes;
    }

    return new Response('Recurso no disponible sin conexión.', {
      status: 504,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  })());
});
