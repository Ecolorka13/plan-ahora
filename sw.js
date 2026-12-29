// Service worker mínimo: guarda la página para que abra rápido y sin conexión.
// Los modelos del identificador (cientos de MB) los guarda identificar.js en su propia caja: aquí ni se copian ni se borran.
const CACHE_MODELOS = 'plan-ahora-modelos';
const CACHE = 'plan-ahora-v20';
const ARCHIVOS = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'hechos.js?v=1', 'brujula.js?v=2', 'noche.js?v=3', 'identificar.js?v=1', 'identificar-motor.js?v=1', 'carreteras.js?v=1', 'datos/carreteras.bin', 'app.js?v=17', 'estilos.css?v=18', 'vendor/satellite/satellite.min.js?v=2', 'vendor/astronomy/astronomy.browser.min.js?v=1', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'img/portada-800.webp', 'img/portada-1600.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_MODELOS).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Primero la red; si no hay conexión, o es tan mala que tarda más de 4 segundos (en la sierra), lo guardado.
// Tras una petición atascada, las siguientes esperan poco durante medio minuto para que la app no se abra a tirones.
let atascoHasta = 0;
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (/\.(onnx|wasm)$/.test(new URL(e.request.url).pathname)) return;
  let contestada = false;
  const red = fetch(e.request, { cache: 'no-cache' }).then(r => {
    contestada = true;
    if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copia))); }
    return r;
  });
  e.waitUntil(red.catch(() => {}));
  e.respondWith(caches.match(e.request).then(guardado => {
    if (!guardado) return red;
    const espera = new Promise(ok => setTimeout(() => {
      if (!contestada) atascoHasta = Date.now() + 30000;
      ok(guardado);
    }, Date.now() < atascoHasta ? 300 : 4000));
    return Promise.race([red.catch(() => guardado), espera]);
  }));
});
