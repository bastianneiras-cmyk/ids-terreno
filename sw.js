/* Service worker · APP IDS EN TERRENO · YUVAL SpA
 * Cambia VERSION en cada publicación para forzar la actualización en los celulares. */
const VERSION = 'ids-v1.1.0';
const FUENTES = 'ids-fuentes-v1';
const SHELL = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './config.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon-180.png',
  './icons/favicon-32.png',
  './img/logo-yuval.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== FUENTES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // la API (POST) nunca pasa por la caché
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(desdeCacheYActualizar(req));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(primeroCache(req, FUENTES));
  }
});

// App: responde al tiro desde la caché (funciona sin señal) y actualiza en segundo plano.
async function desdeCacheYActualizar(req) {
  const cache = await caches.open(VERSION);
  const esNavegacion = req.mode === 'navigate';
  const enCache = (await cache.match(req, { ignoreSearch: true })) ||
    (esNavegacion ? await cache.match('./index.html') : undefined);
  const red = fetch(req).then((resp) => {
    if (resp && resp.ok && resp.type === 'basic') cache.put(req, resp.clone());
    return resp;
  }).catch(() => undefined);
  return enCache || (await red) || new Response('Sin conexión', { status: 503, statusText: 'Sin conexión' });
}

async function primeroCache(req, nombre) {
  const cache = await caches.open(nombre);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const resp = await fetch(req);
    if (resp && (resp.ok || resp.type === 'opaque')) cache.put(req, resp.clone());
    return resp;
  } catch (x) {
    return new Response('', { status: 503 });
  }
}

// Background Sync (Android/Chrome): avisa a la app abierta que reintente la cola.
self.addEventListener('sync', (e) => {
  if (e.tag === 'ids-sync') {
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((cs) => cs.forEach((c) => c.postMessage('sincronizar'))));
  }
});
