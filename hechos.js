/* PLAN AHORA · «Lo que he hecho»: planes hechos, estrellas, notas y fotos con su sitio en el mapa.
   Todo se guarda SOLO en el móvil u ordenador de cada persona (IndexedDB). No sale de ahí salvo que:
   - la persona guarde una copia (archivo) con «Guardar copia», o
   - conecte en Ajustes su propio repositorio PRIVADO de GitHub (opción avanzada, pensada para Eco). */
(function () {
  'use strict';

  const PA = () => window.PA;            // utilidades de app.js (se rellenan al arrancar)
  const CLAVE_GH = 'pa-privado-github';  // { repo: 'usuario/nombre', token }
  const CLAVE_BORRAR = 'pa-privado-borrar';
  const CLAVE_SYNC = 'pa-privado-sync';
  const MAX_BYTES = 300 * 1024;

  let hechos = [];          // en memoria (incluye borrados como «lápidas» para sincronizar)
  let cargado = false;
  const urls = new Map();   // id de foto -> objectURL
  let estadoSync = '';      // texto para la cabecera

  // ---------------------------------------------------------------------
  //  Pequeñas utilidades
  // ---------------------------------------------------------------------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nuevoId = (pre) => pre + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const ahoraMs = () => Date.now();
  const hoyISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fechaLarga = (iso) => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const estrellasTxt = (n) => n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '';
  const vivos = () => hechos.filter((h) => !h.borrado);
  const fotosVivas = (h) => (h.fotos || []).filter((f) => !f.borrado);
  function leerLS(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function escribirLS(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* nada */ } }
  const github = () => leerLS(CLAVE_GH, null);

  // ---------------------------------------------------------------------
  //  Almacén en el dispositivo (IndexedDB)
  // ---------------------------------------------------------------------
  let dbPromesa = null;
  function db() {
    if (!dbPromesa) {
      dbPromesa = new Promise((ok, mal) => {
        const r = indexedDB.open('plan-ahora-privado', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('hechos', { keyPath: 'id' });
          r.result.createObjectStore('fotos', { keyPath: 'id' });
        };
        r.onsuccess = () => ok(r.result);
        r.onerror = () => mal(r.error);
      });
    }
    return dbPromesa;
  }
  async function tx(almacen, modo, fn) {
    const d = await db();
    return new Promise((ok, mal) => {
      const t = d.transaction(almacen, modo);
      const s = t.objectStore(almacen);
      let res;
      Promise.resolve(fn(s)).then((r) => { res = r; });
      t.oncomplete = () => ok(res);
      t.onerror = () => mal(t.error);
      t.onabort = () => mal(t.error);
    });
  }
  const pedir = (req) => new Promise((ok, mal) => { req.onsuccess = () => ok(req.result); req.onerror = () => mal(req.error); });
  async function leerTodos() { return tx('hechos', 'readonly', (s) => pedir(s.getAll())); }
  async function guardarHecho(h) { return tx('hechos', 'readwrite', (s) => { s.put(h); }); }
  async function guardarFoto(f) { return tx('fotos', 'readwrite', (s) => { s.put(f); }); }
  async function leerFoto(id) { return tx('fotos', 'readonly', (s) => pedir(s.get(id))); }
  async function fotosPendientes() { return tx('fotos', 'readonly', (s) => pedir(s.getAll())).then((l) => l.filter((f) => !f.subida)); }
  async function borrarFotoLocal(id) { return tx('fotos', 'readwrite', (s) => { s.delete(id); }); }

  // ---------------------------------------------------------------------
  //  Cargar y guardar
  // ---------------------------------------------------------------------
  async function iniciar() {
    try {
      hechos = await leerTodos();
      cargado = true;
      // Pide al navegador que no borre estos datos por falta de espacio
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (e) {
      cargado = true; hechos = [];
      estadoSync = '⚠️ Este navegador no deja guardar datos (¿modo privado?).';
    }
    repintar();
    if (github()) sincronizar();
  }

  function repintar() { if (PA() && PA().repintar) PA().repintar(); }

  let temporizador = null;
  function cambiado(h) {
    h.modificado = ahoraMs();
    if (!hechos.includes(h)) hechos.push(h);
    guardarHecho(h).catch(() => aviso('No se pudo guardar en este dispositivo.'));
    if (github()) { clearTimeout(temporizador); temporizador = setTimeout(sincronizar, 2500); }
  }

  const dePlan = (planId) => vivos().find((h) => h.planId === planId) || null;

  // ---------------------------------------------------------------------
  //  Fotos: leer el GPS de la foto (EXIF) y reducirla a ~300 KB
  // ---------------------------------------------------------------------
  async function leerExif(file) {
    try {
      const buf = await file.slice(0, 256 * 1024).arrayBuffer();
      const v = new DataView(buf);
      if (v.getUint16(0) !== 0xFFD8) return {};
      let o = 2;
      while (o + 10 < v.byteLength) {
        const marca = v.getUint16(o), largo = v.getUint16(o + 2);
        if ((marca & 0xFF00) !== 0xFF00) break;
        if (marca === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) return leerTiff(v, o + 10);
        o += 2 + largo;
      }
    } catch (e) { /* foto sin datos o formato raro */ }
    return {};
  }
  function leerTiff(v, t) {
    const le = v.getUint16(t) === 0x4949;
    const u16 = (p) => v.getUint16(p, le), u32 = (p) => v.getUint32(p, le);
    const ifd = (p) => { const n = u16(p), tags = {}; for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; tags[u16(e)] = e; } return tags; };
    const ascii = (e) => { const n = u32(e + 4), p = n > 4 ? t + u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(p + i); if (!c) break; s += String.fromCharCode(c); } return s; };
    const tres = (e) => { const p = t + u32(e + 8), r = []; for (let i = 0; i < 3; i++) { const a = u32(p + i * 8), b = u32(p + i * 8 + 4); r.push(b ? a / b : 0); } return r[0] + r[1] / 60 + r[2] / 3600; };
    const out = {};
    const ifd0 = ifd(t + u32(t + 4));
    if (ifd0[0x8769]) {
      const ex = ifd(t + u32(ifd0[0x8769] + 8));
      const f = ex[0x9003] ? ascii(ex[0x9003]) : '';
      const m = f.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/);
      if (m) out.tomada = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    }
    if (ifd0[0x8825]) {
      const g = ifd(t + u32(ifd0[0x8825] + 8));
      if (g[2] && g[4]) {
        let lat = tres(g[2]), lon = tres(g[4]);
        if (g[1] && ascii(g[1]) === 'S') lat = -lat;
        if (g[3] && ascii(g[3]) === 'W') lon = -lon;
        if ((lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) { out.lat = +lat.toFixed(6); out.lon = +lon.toFixed(6); }
      }
    }
    return out;
  }

  function cargarImagen(file) {
    return new Promise((ok, mal) => {
      const u = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(u); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(u); mal(new Error('formato')); };
      img.src = u;
    });
  }
  const aBlob = (c, q) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
  async function reducir(file) {
    const img = await cargarImagen(file);
    for (const lado of [1600, 1280, 1000]) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.82, 0.72, 0.62]) {
        const b = await aBlob(c, q);
        if (b && b.size <= MAX_BYTES) return b;
        if (lado === 1000 && q === 0.62 && b) return b;
      }
    }
    throw new Error('formato');
  }

  function miPosicion() {
    return new Promise((ok) => {
      if (!navigator.geolocation) return ok(null);
      navigator.geolocation.getCurrentPosition(
        (p) => ok({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) }),
        () => ok(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
    });
  }

  async function anadirFotos(h, files) {
    let sinGps = 0, malas = 0;
    for (const file of files) {
      try {
        const exif = await leerExif(file);
        const blob = await reducir(file);
        const f = { id: nuevoId('f'), tomada: exif.tomada || null, modificado: ahoraMs() };
        if (exif.lat != null) Object.assign(f, { lat: exif.lat, lon: exif.lon, origen: 'foto' });
        else {
          // Sin GPS en la foto. Si es de ahora mismo (cámara), uso dónde está el móvil.
          const reciente = ahoraMs() - (file.lastModified || 0) < 30 * 60000 && (!exif.tomada || ahoraMs() - Date.parse(exif.tomada) < 30 * 60000);
          const pos = reciente ? await miPosicion() : null;
          if (pos) Object.assign(f, pos, { origen: 'gps' });
          else { Object.assign(f, { lat: h.lat, lon: h.lon, origen: 'plan' }); sinGps++; }
        }
        await guardarFoto({ id: f.id, blob, subida: false });
        h.fotos = (h.fotos || []).concat(f);
        cambiado(h);
      } catch (e) { malas++; }
    }
    const partes = [];
    if (malas) partes.push(`${malas} foto${malas > 1 ? 's' : ''} no se ${malas > 1 ? 'pudieron' : 'pudo'} leer (prueba con JPG).`);
    if (sinGps) partes.push(`${sinGps === 1 ? 'Una foto no traía' : sinGps + ' fotos no traían'} su ubicación: ${sinGps === 1 ? 'la he puesto' : 'las he puesto'} en el sitio del plan. Tócala para ajustarla.`);
    return partes.join(' ');
  }

  async function urlFoto(id) {
    if (urls.has(id)) return urls.get(id);
    let reg = await leerFoto(id).catch(() => null);
    if (!reg && github()) {
      const blob = await ghFoto(id).catch(() => null);
      if (blob) { reg = { id, blob, subida: true }; guardarFoto(reg).catch(() => {}); }
    }
    if (!reg) return null;
    const u = URL.createObjectURL(reg.blob);
    urls.set(id, u);
    return u;
  }
  // Rellena las <img data-foto="id"> que haya en un contenedor
  function cargarMiniaturas(raiz) {
    (raiz || document).querySelectorAll('img[data-foto]:not([src])').forEach(async (img) => {
      const u = await urlFoto(img.dataset.foto);
      if (u) img.src = u; else img.classList.add('sin-foto');
    });
  }

  // ---------------------------------------------------------------------
  //  «Lo hice» desde un plan
  // ---------------------------------------------------------------------
  function boton(p) {
    if (!p || !p.id) return '';
    const h = cargado ? dePlan(p.id) : null;
    if (h) return `<button class="lohice hecho" data-lohice="${esc(p.id)}">✅ Hecho${h.estrellas ? ' · ' + '★'.repeat(h.estrellas) : ''}${fotosVivas(h).length ? ' · 📷 ' + fotosVivas(h).length : ''}</button>`;
    return `<button class="lohice" data-lohice="${esc(p.id)}">✓ Lo hice</button>`;
  }

  function loHice(planId) {
    let h = dePlan(planId);
    if (!h) {
      const p = PA().buscarPlan(planId);
      if (!p) return;
      h = {
        id: nuevoId('h'), planId, nombre: p.nombre || p.titulo, tipo: p.tipo || (p.titulo ? 'Evento' : ''),
        localidad: p.localidad || p.municipio || '', lat: p.lat, lon: p.lon,
        fecha: hoyISO(), estrellas: 0, nota: '', fotos: []
      };
      cambiado(h);
      repintar();
    }
    abrirFicha(h.id);
  }

  // Buscar el plan entre los de la app (o apuntar uno propio)
  const sinAcentos = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function abrirBuscador() {
    const el = abrirHoja(`
      <h2 class="h-titulo">¿Qué has hecho?</h2>
      <input class="h-in" data-buscar placeholder="Escribe el sitio (ej. castillo, Aracena…)" autocomplete="off">
      <div class="h-resultados"></div>
      <button class="h-btn h-otro" data-propio>📍 No está en la lista: apuntarlo donde estoy</button>`);
    const caja = el.querySelector('.h-resultados');
    const todos = (PA().todosLosPlanes ? PA().todosLosPlanes() : []).filter((p) => p && p.id && p.lat != null);
    const pintarRes = (q) => {
      q = sinAcentos(q.trim());
      if (q.length < 2) { caja.innerHTML = '<p class="nota">Escribe al menos dos letras.</p>'; return; }
      const vistos = new Set();
      const res = todos.filter((p) => {
        const t = sinAcentos([p.nombre || p.titulo, p.localidad || p.municipio, p.tipo].join(' '));
        if (!q.split(/\s+/).every((w) => t.includes(w)) || vistos.has(p.id)) return false;
        vistos.add(p.id); return true;
      }).sort((a, b) => (a.km || 0) - (b.km || 0)).slice(0, 12);
      caja.innerHTML = res.length
        ? res.map((p) => `<button class="h-res" data-elegir="${esc(p.id)}"><b>${esc(p.nombre || p.titulo)}</b><small>${esc([p.tipo, p.localidad || p.municipio].filter(Boolean).join(' · '))}${dePlan(p.id) ? ' · ✅ ya hecho' : ''}</small></button>`).join('')
        : '<p class="nota">No lo encuentro. Usa el botón de abajo para apuntarlo igualmente.</p>';
    };
    pintarRes('');
    const inp = el.querySelector('[data-buscar]');
    inp.addEventListener('input', () => pintarRes(inp.value));
    setTimeout(() => inp.focus(), 50);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-elegir]');
      if (b) loHice(b.dataset.elegir);
    });
  }

  async function nuevoPropio() {
    const pos = await miPosicion();
    const h = { id: nuevoId('h'), planId: null, nombre: '', tipo: 'Mío', localidad: '', lat: pos ? pos.lat : null, lon: pos ? pos.lon : null, fecha: hoyISO(), estrellas: 0, nota: '', fotos: [] };
    cambiado(h);
    repintar();
    abrirFicha(h.id, { enfocarNombre: true, sinPos: !pos });
  }

  // ---------------------------------------------------------------------
  //  Hoja (ventana desde abajo) reutilizable
  // ---------------------------------------------------------------------
  let hoja = null;
  function abrirHoja(html) {
    cerrarHoja();
    hoja = document.createElement('div');
    hoja.className = 'hoja-fondo';
    hoja.innerHTML = `<div class="hoja" role="dialog" aria-modal="true"><button class="hoja-cerrar" data-cerrar aria-label="Cerrar">✕</button>${html}</div>`;
    hoja.addEventListener('click', (e) => { if (e.target === hoja || e.target.closest('[data-cerrar]')) cerrarHoja(); });
    document.body.appendChild(hoja);
    return hoja.querySelector('.hoja');
  }
  function cerrarHoja() { if (hoja) { hoja.remove(); hoja = null; repintar(); } }
  function aviso(txt) {
    const a = document.createElement('div');
    a.className = 'tostada'; a.textContent = txt;
    document.body.appendChild(a);
    setTimeout(() => a.remove(), 5200);
  }

  // ---------------------------------------------------------------------
  //  Ficha de un plan hecho
  // ---------------------------------------------------------------------
  function abrirFicha(id, op) {
    op = op || {};
    const h = hechos.find((x) => x.id === id);
    if (!h) return;
    const propio = !h.planId;
    const el = abrirHoja(`
      ${propio
        ? `<input class="h-nombre" data-campo="nombre" placeholder="¿Qué hiciste? (ej. Paseo al castillo)" value="${esc(h.nombre)}">`
        : `<h2 class="h-titulo">${esc(h.nombre)}</h2><p class="meta">${esc([h.tipo, h.localidad].filter(Boolean).join(' · '))}</p>`}
      <div class="h-estrellas" role="radiogroup" aria-label="Puntuación">
        ${[1, 2, 3, 4, 5].map((n) => `<button data-estrella="${n}" class="${n <= h.estrellas ? 'on' : ''}" aria-label="${n} estrellas">★</button>`).join('')}
      </div>
      <label class="h-campo">Cuándo <input type="date" data-campo="fecha" value="${esc(h.fecha)}" max="${hoyISO()}"></label>
      <textarea data-campo="nota" rows="2" placeholder="Una nota para acordarte (opcional)">${esc(h.nota)}</textarea>
      <div class="h-fotos">${fotosVivas(h).map((f) => `<button class="h-mini" data-verfoto="${esc(f.id)}"><img data-foto="${esc(f.id)}" alt="">${f.origen === 'plan' ? '<span class="h-ojo">📍?</span>' : ''}</button>`).join('')}
        <label class="h-anadir">＋ Fotos<input type="file" accept="image/*" multiple hidden data-subir></label>
      </div>
      <p class="nota h-msg">${op.sinPos ? 'No he podido saber dónde estás. Puedes añadir una foto con ubicación o colocarlo en el mapa más tarde.' : ''}</p>
      <button class="h-listo" data-cerrar>Listo</button>
      <button class="h-borrar" data-borrar>Ya no lo marco como hecho</button>`);
    cargarMiniaturas(el);
    if (op.enfocarNombre) setTimeout(() => { const i = el.querySelector('.h-nombre'); if (i) i.focus(); }, 50);

    el.addEventListener('input', (e) => {
      const c = e.target.dataset.campo; if (!c) return;
      h[c] = e.target.value; cambiado(h);
    });
    el.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-subir]')) return;
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      el.querySelector('.h-msg').textContent = 'Guardando fotos…';
      const msg = await anadirFotos(h, files);
      abrirFicha(h.id);
      if (msg) hoja.querySelector('.h-msg').textContent = msg;
    });
    el.addEventListener('click', (e) => {
      const s = e.target.closest('[data-estrella]');
      if (s) {
        const n = +s.dataset.estrella;
        h.estrellas = h.estrellas === n ? 0 : n; cambiado(h);
        el.querySelectorAll('[data-estrella]').forEach((b) => b.classList.toggle('on', +b.dataset.estrella <= h.estrellas));
        return;
      }
      const v = e.target.closest('[data-verfoto]');
      if (v) { abrirFoto(h.id, v.dataset.verfoto); return; }
      const b = e.target.closest('[data-borrar]');
      if (b) {
        if (!b.classList.contains('seguro')) { b.classList.add('seguro'); b.textContent = '¿Seguro? Se borran también sus fotos. Toca otra vez.'; return; }
        borrarHecho(h); cerrarHoja();
      }
    });
  }

  function borrarHecho(h) {
    const ids = (h.fotos || []).map((f) => f.id);
    h.borrado = true; h.fotos = (h.fotos || []).map((f) => Object.assign(f, { borrado: true }));
    cambiado(h);
    ids.forEach((id) => { borrarFotoLocal(id).catch(() => {}); });
    if (github()) escribirLS(CLAVE_BORRAR, leerLS(CLAVE_BORRAR, []).concat(ids));
  }

  // ---------------------------------------------------------------------
  //  Una foto: verla, ver dónde se hizo y ajustar el punto
  // ---------------------------------------------------------------------
  const ORIGEN = {
    foto: '📍 Ubicación sacada de la propia foto.',
    gps: '📍 Ubicación del móvil cuando añadiste la foto.',
    mapa: '📍 Ubicación que colocaste en el mapa.',
    plan: '📍 La foto no traía ubicación: está en el sitio del plan. Puedes ajustarla.'
  };
  function abrirFoto(hid, fid) {
    const h = hechos.find((x) => x.id === hid), f = h && fotosVivas(h).find((x) => x.id === fid);
    if (!f) return;
    const volver = f.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lon}` : null;
    const el = abrirHoja(`
      <img class="h-grande" data-foto="${esc(f.id)}" alt="">
      <p class="nota">${f.tomada ? 'Hecha el ' + esc(fechaLarga(f.tomada.slice(0, 10))) + ' a las ' + esc(f.tomada.slice(11, 16)) + '. ' : ''}${f.lat != null ? ORIGEN[f.origen] || '' : 'Sin ubicación.'}</p>
      <div class="h-botones">
        ${volver ? `<a class="h-btn" href="${esc(volver)}" target="_blank" rel="noopener">🚗 Cómo volver aquí</a>` : ''}
        <button class="h-btn" data-colocar>🗺️ Colocar en el mapa</button>
        <button class="h-btn" data-aqui>📍 Estoy aquí ahora</button>
      </div>
      <button class="h-listo" data-volver>Volver</button>
      <button class="h-borrar" data-quitar>Quitar esta foto</button>`);
    cargarMiniaturas(el);
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-volver]')) { abrirFicha(h.id); return; }
      if (e.target.closest('[data-aqui]')) {
        const pos = await miPosicion();
        if (!pos) { aviso('No he podido saber dónde estás. Revisa el permiso de ubicación.'); return; }
        Object.assign(f, pos, { origen: 'gps', modificado: ahoraMs() }); cambiado(h);
        aviso('Hecho: la foto está ahora donde estás.'); abrirFoto(hid, fid); return;
      }
      if (e.target.closest('[data-colocar]')) { colocarEnMapa(h, f); return; }
      const q = e.target.closest('[data-quitar]');
      if (q) {
        if (!q.classList.contains('seguro')) { q.classList.add('seguro'); q.textContent = '¿Seguro? Toca otra vez para quitarla.'; return; }
        Object.assign(f, { borrado: true, modificado: ahoraMs() }); cambiado(h);
        borrarFotoLocal(f.id).catch(() => {});
        if (github()) escribirLS(CLAVE_BORRAR, leerLS(CLAVE_BORRAR, []).concat([f.id]));
        abrirFicha(h.id);
      }
    });
  }

  // Lleva a la pantalla «Lo que he hecho» y espera un toque en el mapa
  function colocarEnMapa(h, f) {
    cerrarHoja();
    if (location.hash !== '#hechos') PA().irA('hechos');
    const m = PA().mapa();
    if (!m) return;
    if (f.lat != null) m.setView([f.lat, f.lon], Math.max(m.getZoom(), 15));
    const banda = document.createElement('div');
    banda.className = 'banda-colocar';
    banda.innerHTML = 'Toca el mapa donde hiciste la foto <button>Cancelar</button>';
    document.body.appendChild(banda);
    const fin = () => { m.off('click', alTocar); banda.remove(); document.body.classList.remove('colocando'); };
    const alTocar = (e) => {
      Object.assign(f, { lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6), origen: 'mapa', modificado: ahoraMs() });
      if (h.lat == null) { h.lat = f.lat; h.lon = f.lon; }
      cambiado(h); fin(); repintar(); aviso('Foto colocada en el mapa.');
    };
    banda.querySelector('button').onclick = fin;
    document.body.classList.add('colocando');
    m.on('click', alTocar);
  }

  // ---------------------------------------------------------------------
  //  Pantalla «Lo que he hecho» (mapa + lista)
  // ---------------------------------------------------------------------
  function pista() {
    const v = vivos();
    if (!v.length) return 'Marca «Lo hice», puntúa y guarda tus fotos';
    const nf = v.reduce((a, h) => a + fotosVivas(h).length, 0);
    return `${v.length} ${v.length === 1 ? 'plan' : 'planes'}${nf ? ' · ' + nf + ' fotos' : ''} · solo en este móvil`;
  }

  function pintar(ajustar) {
    const lista = document.querySelector('#lista');
    const v = vivos().sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.modificado - a.modificado);
    const gh = github();
    let html = '<button class="h-listo h-nuevo" data-nuevo>＋ Añadir un plan que he hecho</button>';
    html += `<p class="nota privado">🔒 ${gh ? 'Guardado en este dispositivo y copiado en tu GitHub privado.' : 'Solo lo ves tú: se guarda en este dispositivo, no se envía a nadie.'} <button class="enlace" data-ajustes>Copia y ajustes</button></p>`;
    if (estadoSync) html += `<p class="nota">${esc(estadoSync)}</p>`;
    const iphone = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (iphone && !navigator.standalone && !gh) {
      html += `<div class="aviso">📲 <b>Para que no se borren:</b> toca <b>Compartir ⬆️</b> y <b>«Añadir a pantalla de inicio»</b>, y abre la app desde ese icono.</div>`;
    }
    if (!v.length) {
      html += `<div class="h-ayuda"><b>Aún no has apuntado nada.</b> Hay dos formas:
        <ol><li>Toca el botón verde de arriba, <b>＋ Añadir un plan que he hecho</b>, y busca el sitio.</li>
        <li>O, en cualquier plan de la app (en la lista o al tocar un punto del mapa), toca <b>✓ Lo hice</b>.</li></ol>
        Después podrás ponerle estrellas, una nota y fotos. Cada foto queda en el mapa donde la hiciste.</div>`;
    }
    html += v.map((h) => {
      const fs = fotosVivas(h);
      return `<article class="plan hecho-tarjeta" data-hecho="${esc(h.id)}" style="--c:#1f8a3b">
        <div class="fila"><h3>${esc(h.nombre || 'Sin nombre')}</h3><span class="h-est">${estrellasTxt(h.estrellas)}</span></div>
        <div class="meta">${esc(fechaLarga(h.fecha))}${h.localidad ? ' · ' + esc(h.localidad) : ''}</div>
        ${h.nota ? `<div class="detalle">${esc(h.nota)}</div>` : ''}
        ${fs.length ? `<div class="h-tira">${fs.slice(0, 6).map((f) => `<img data-foto="${esc(f.id)}" alt="">`).join('')}${fs.length > 6 ? `<span>+${fs.length - 6}</span>` : ''}</div>` : ''}
      </article>`;
    }).join('');
    lista.innerHTML = html;
    cargarMiniaturas(lista);
    pintarMapa(v, ajustar);
  }

  const iconoFoto = () => L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="pin-foto">📷</div>' });
  const iconoHecho = () => L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html: '<div class="pin-hecho">✓</div>' });

  function pintarMapa(v, ajustar) {
    const capa = PA().capa(), m = PA().mapa();
    if (!capa || !m) return;
    capa.clearLayers();
    const puntos = [[PA().CASA.lat, PA().CASA.lon]];
    v.forEach((h) => {
      const fs = fotosVivas(h).filter((f) => f.lat != null);
      const cab = `<b>${esc(h.nombre || 'Sin nombre')}</b><br>${esc(fechaLarga(h.fecha))}${h.estrellas ? ' · ' + estrellasTxt(h.estrellas) : ''}`;
      if (!fs.length && h.lat != null) {
        L.marker([h.lat, h.lon], { icon: iconoHecho() }).addTo(capa)
          .bindPopup(cab + `<div class="acciones"><a href="#" data-abrir="${esc(h.id)}">Abrir</a></div>`);
        puntos.push([h.lat, h.lon]);
      }
      fs.forEach((f) => {
        const volver = `https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lon}`;
        const mk = L.marker([f.lat, f.lon], { icon: iconoFoto() }).addTo(capa)
          .bindPopup(`${cab}<img class="pop-foto" data-foto="${esc(f.id)}" alt="">` +
            `<div class="acciones"><a href="${esc(volver)}" target="_blank" rel="noopener">🚗 Cómo volver</a><a href="#" data-abrir="${esc(h.id)}">Abrir</a></div>`, { maxWidth: 240, minWidth: 180 });
        mk.on('popupopen', (e) => cargarMiniaturas(e.popup.getElement()));
        puntos.push([f.lat, f.lon]);
      });
    });
    if (ajustar && puntos.length > 1) m.fitBounds(L.latLngBounds(puntos), { padding: [28, 28], maxZoom: 14 });
  }

  // ---------------------------------------------------------------------
  //  Ajustes: copia de seguridad y (avanzado) GitHub privado
  // ---------------------------------------------------------------------
  function abrirAjustes() {
    const gh = github();
    const el = abrirHoja(`
      <h2 class="h-titulo">🔒 Tus planes hechos</h2>
      <p class="nota">Se guardan <b>solo en este dispositivo</b>. Nadie más los ve, ni siquiera quien te pasó la app. Si borras la app o cambias de móvil, se pierden… salvo que guardes una copia.</p>
      <div class="h-botones">
        <button class="h-btn" data-exportar>💾 Guardar copia</button>
        <label class="h-btn">📂 Recuperar copia<input type="file" accept=".json,application/json" hidden data-importar></label>
      </div>
      <p class="nota">«Guardar copia» crea un archivo con tus planes y fotos. Guárdalo en Archivos, mándatelo por correo o súbelo a tu nube. Para pasarlo a otro móvil, ábrelo allí con «Recuperar copia».</p>
      <p class="nota h-msg"></p>
      <details class="h-avanzado"${gh ? ' open' : ''}>
        <summary>Avanzado: copia automática en GitHub</summary>
        ${gh ? `<p class="nota">Conectado a <b>${esc(gh.repo)}</b> (privado). ${esc(leerLS(CLAVE_SYNC, {}).cuando ? 'Última copia: ' + new Date(leerLS(CLAVE_SYNC, {}).cuando).toLocaleString('es-ES') : '')}</p>
          <div class="h-botones"><button class="h-btn" data-sync>🔄 Sincronizar ahora</button><button class="h-btn" data-desconectar>Desconectar</button></div>`
        : `<p class="nota">Para quien tenga cuenta de GitHub: tus planes y fotos se copian solos en un repositorio <b>privado</b> tuyo y se ven en todos tus dispositivos. Necesitas el nombre del repositorio y un token que solo pueda tocar ese repositorio (permiso «Contents: Read and write»).</p>
          <input class="h-in" data-repo placeholder="usuario/repositorio-privado" autocapitalize="off" autocorrect="off" spellcheck="false">
          <input class="h-in" data-token type="password" placeholder="Token (github_pat_…)" autocapitalize="off" autocorrect="off" spellcheck="false">
          <button class="h-btn" data-conectar>Conectar</button>`}
      </details>
      <button class="h-listo" data-cerrar>Listo</button>`);
    const msg = (t) => { el.querySelector('.h-msg').textContent = t; };
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-exportar]')) { msg('Preparando la copia…'); msg(await exportar()); return; }
      if (e.target.closest('[data-sync]')) { msg('Sincronizando…'); await sincronizar(); msg(estadoSync); return; }
      const d = e.target.closest('[data-desconectar]');
      if (d) {
        if (!d.classList.contains('seguro')) { d.classList.add('seguro'); d.textContent = '¿Seguro? Toca otra vez'; return; }
        escribirLS(CLAVE_GH, null); escribirLS(CLAVE_SYNC, null); estadoSync = ''; abrirAjustes(); return;
      }
      if (e.target.closest('[data-conectar]')) {
        const repo = el.querySelector('[data-repo]').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
        const token = el.querySelector('[data-token]').value.trim();
        msg('Comprobando…');
        msg(await conectar(repo, token));
      }
    });
    el.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-importar]')) return;
      const f = e.target.files && e.target.files[0];
      if (f) { msg('Recuperando…'); msg(await importar(f)); }
    });
  }

  const blobABase64 = (b) => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(b); });
  const base64ABlob = (s, tipo) => { const bin = atob(s.replace(/\s/g, '')); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: tipo || 'image/jpeg' }); };

  async function exportar() {
    try {
      const v = hechos.slice();
      const fotos = {};
      for (const h of v) for (const f of fotosVivas(h)) {
        const reg = await leerFoto(f.id).catch(() => null);
        if (reg) fotos[f.id] = await blobABase64(reg.blob);
      }
      const datos = { app: 'PLAN AHORA', tipo: 'planes-hechos', version: 1, guardado: new Date().toISOString(), hechos: v, fotos };
      const nombre = `plan-ahora-mis-planes-${hoyISO()}.json`;
      const archivo = new File([JSON.stringify(datos)], nombre, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [archivo] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
        try { await navigator.share({ files: [archivo], title: 'Copia de mis planes' }); return 'Copia lista. Guárdala en Archivos o donde prefieras.'; }
        catch (e) { if (e && e.name === 'AbortError') return 'Has cancelado la copia.'; }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(archivo); a.download = nombre;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return `Copia descargada: ${nombre}`;
    } catch (e) { return 'No se pudo crear la copia.'; }
  }

  async function importar(file) {
    try {
      const datos = JSON.parse(await file.text());
      if (datos.tipo !== 'planes-hechos' || !Array.isArray(datos.hechos)) return 'Ese archivo no es una copia de PLAN AHORA.';
      for (const [id, b64] of Object.entries(datos.fotos || {})) {
        if (!(await leerFoto(id).catch(() => null))) await guardarFoto({ id, blob: base64ABlob(b64), subida: false });
      }
      const antes = vivos().length;
      fusionar(datos.hechos);
      for (const h of hechos) await guardarHecho(h);
      repintar();
      if (github()) sincronizar();
      const n = vivos().length - antes;
      return n > 0 ? `Recuperados ${n} planes.` : 'Copia leída: ya tenías todo lo que traía.';
    } catch (e) { return 'No he podido leer ese archivo.'; }
  }

  // Une dos listas: gana lo último que se tocó; las fotos se juntan una a una
  function fusionarUno(a, b) {
    const nuevo = (b.modificado || 0) > (a.modificado || 0) ? b : a;
    const fotos = new Map();
    (a.fotos || []).concat(b.fotos || []).forEach((f) => {
      const x = fotos.get(f.id);
      if (!x || (f.modificado || 0) > (x.modificado || 0) || (f.borrado && !x.borrado)) fotos.set(f.id, f);
    });
    return Object.assign({}, nuevo, { fotos: Array.from(fotos.values()) });
  }
  function fusionar(otros) {
    let cambio = false;
    const porId = new Map(hechos.map((h) => [h.id, h]));
    otros.forEach((o) => {
      const yo = porId.get(o.id);
      const r = yo ? fusionarUno(yo, o) : o;
      if (!yo || JSON.stringify(r) !== JSON.stringify(yo)) { porId.set(o.id, r); cambio = true; }
    });
    hechos = Array.from(porId.values());
    return cambio;
  }

  // ---------------------------------------------------------------------
  //  GitHub privado (opcional). Archivos: hechos.json y fotos/<id>.jpg
  // ---------------------------------------------------------------------
  async function gh(ruta, op) {
    const c = github();
    op = op || {};
    const r = await fetch(`https://api.github.com/repos/${c.repo}${ruta}`, Object.assign({}, op, {
      cache: 'no-store',
      headers: Object.assign({ Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, op.headers || {})
    }));
    return r;
  }

  async function conectar(repo, token) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return 'Escribe el repositorio como usuario/nombre.';
    if (!token) return 'Falta el token.';
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' } });
      if (r.status === 401) return 'GitHub dice que el token no vale. Cópialo otra vez.';
      if (r.status === 404) return 'No encuentro ese repositorio con ese token. Revisa el nombre y que el token tenga acceso a él.';
      if (!r.ok) return 'GitHub no responde ahora. Prueba en un rato.';
      const info = await r.json();
      if (!info.private) return '⛔ Ese repositorio es PÚBLICO: cualquiera vería tus fotos. Usa uno privado.';
      if (info.permissions && !info.permissions.push) return 'El token solo puede leer. Dale permiso «Contents: Read and write».';
    } catch (e) { return 'Sin conexión. Prueba cuando tengas internet.'; }
    escribirLS(CLAVE_GH, { repo, token });
    await sincronizar();
    setTimeout(abrirAjustes, 0);
    return estadoSync;
  }

  const textoABase64 = (t) => { const b = new TextEncoder().encode(t); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const base64ATexto = (s) => { const bin = atob(s.replace(/\s/g, '')); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new TextDecoder().decode(a); };

  async function ghFoto(id) {
    const r = await gh(`/contents/fotos/${id}.jpg`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    return r.ok ? r.blob() : null;
  }

  async function leerRemoto() {
    const r = await gh('/contents/hechos.json');
    if (r.status === 404) return { lista: [], sha: null };
    if (!r.ok) throw new Error('leer ' + r.status);
    const j = await r.json();
    let texto = j.content ? base64ATexto(j.content) : '';
    if (!texto) { const raw = await gh('/contents/hechos.json', { headers: { Accept: 'application/vnd.github.raw+json' } }); texto = await raw.text(); }
    const datos = JSON.parse(texto || '{}');
    return { lista: datos.hechos || [], sha: j.sha };
  }

  let sincronizando = null;
  function sincronizar() {
    if (!github()) return Promise.resolve();
    if (!sincronizando) sincronizando = sincronizarYa().finally(() => { sincronizando = null; });
    return sincronizando;
  }
  async function sincronizarYa() {
    if (!navigator.onLine) { estadoSync = '📴 Sin conexión: se copiará cuando vuelva internet.'; repintarSiHechos(); return; }
    try {
      // 1) fotos nuevas
      for (const f of await fotosPendientes()) {
        const r = await gh(`/contents/fotos/${f.id}.jpg`, { method: 'PUT', body: JSON.stringify({ message: 'Foto ' + f.id, content: await blobABase64(f.blob) }) });
        if (r.ok || r.status === 422) await guardarFoto(Object.assign(f, { subida: true }));
        else if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error('permiso ' + r.status);
      }
      // 2) fotos borradas
      const borrar = leerLS(CLAVE_BORRAR, []);
      const quedan = [];
      for (const id of borrar) {
        const r = await gh(`/contents/fotos/${id}.jpg`);
        if (r.status === 404) continue;
        if (!r.ok) { quedan.push(id); continue; }
        const { sha } = await r.json();
        const d = await gh(`/contents/fotos/${id}.jpg`, { method: 'DELETE', body: JSON.stringify({ message: 'Quitar foto ' + id, sha }) });
        if (!d.ok && d.status !== 404) quedan.push(id);
      }
      escribirLS(CLAVE_BORRAR, quedan);
      // 3) la lista (dos intentos por si otro dispositivo escribió a la vez)
      for (let intento = 0; intento < 3; intento++) {
        const { lista, sha } = await leerRemoto();
        const cambioLocal = fusionar(lista);
        if (cambioLocal) for (const h of hechos) await guardarHecho(h);
        const texto = JSON.stringify({ app: 'PLAN AHORA', version: 1, hechos }, null, 1);
        const remotoIgual = sha && JSON.stringify(lista.map(ordenar).sort(porId)) === JSON.stringify(hechos.map(ordenar).sort(porId));
        if (remotoIgual) break;
        const r = await gh('/contents/hechos.json', { method: 'PUT', body: JSON.stringify(Object.assign({ message: 'Planes hechos ' + hoyISO(), content: textoABase64(texto) }, sha ? { sha } : {})) });
        if (r.ok) break;
        if (r.status !== 409 && r.status !== 422) throw new Error('guardar ' + r.status);
      }
      escribirLS(CLAVE_SYNC, { cuando: Date.now() });
      estadoSync = '';
    } catch (e) {
      estadoSync = /permiso/.test(e.message) ? '⚠️ GitHub no deja copiar: revisa el token en «Copia y ajustes».' : '⚠️ No se pudo copiar en GitHub; se reintentará.';
    }
    repintarSiHechos();
  }
  const ordenar = (h) => JSON.parse(JSON.stringify(h, Object.keys(h).sort()));
  const porId = (a, b) => (a.id < b.id ? -1 : 1);
  function repintarSiHechos() { if (location.hash === '#hechos' && !hoja) repintar(); }

  window.addEventListener('online', () => sincronizar());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizar(); });

  // ---------------------------------------------------------------------
  //  Clics dentro de la lista y de los popups del mapa
  // ---------------------------------------------------------------------
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lohice]');
    if (b) { e.preventDefault(); e.stopImmediatePropagation(); loHice(b.dataset.lohice); return; }
    const ab = e.target.closest('[data-abrir]');
    if (ab) { e.preventDefault(); e.stopImmediatePropagation(); abrirFicha(ab.dataset.abrir); return; }
    if (e.target.closest('[data-ajustes]')) { abrirAjustes(); return; }
    if (e.target.closest('[data-propio]')) { nuevoPropio(); return; }
    if (e.target.closest('[data-nuevo]')) { abrirBuscador(); return; }
    const t = e.target.closest('[data-hecho]');
    if (t && !e.target.closest('a')) abrirFicha(t.dataset.hecho);
  }, true);

  window.PAHechos = { iniciar, boton, pista, pintar, hechoDe: dePlan };
})();
