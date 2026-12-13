// Service worker mínimo: guarda la página para que abra rápido y sin conexión.
const CACHE = 'plan-ahora-v16';
const ARCHIVOS = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'hechos.js?v=1', 'brujula.js?v=1', 'noche.js?v=3', 'app.js?v=14', 'estilos.css?v=14', 'vendor/satellite/satellite.min.js?v=2', 'vendor/astronomy/astronomy.browser.min.js?v=1', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'img/portada-800.webp', 'img/portada-1600.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Primero la red; si no hay conexión, lo guardado.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request))
  );
});
