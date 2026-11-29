/* PLAN AHORA · app sin servidor: lee los JSON del repositorio y calcula tiempo y distancia en el móvil. */
(function () {
  'use strict';

  const CASA = { lat: 37.90125, lon: -6.79731, nombre: 'Casas Rurales Antigua Estación' };
  const COLORES = {
    visitar: '#b5542d', comer: '#c8901a', ruta: '#2f6b3a', museo: '#6a4fa3', naturaleza: '#2f7fa8', evento: '#d23a5a', anual: '#e58aa0'
  };
  const NOMBRES_CAT = { todo: 'Todo', visitar: 'Visitar', comer: 'Comer', ruta: 'Rutas', museo: 'Museos', naturaleza: 'Naturaleza' };
  const POR_PAGINA = 60;

  const estado = {
    km: Number(guardado('km')) || 30,
    tab: guardado('tab') || 'siempre',
    cat: 'todo',
    siempre: [],
    eventos: [],
    anuales: [],
    actualizado: {},
    pronostico: {},   // fecha -> {icono, max, min}
    mostrados: POR_PAGINA,
    sel: null
  };

  function guardado(k) { try { return localStorage.getItem('pa-' + k); } catch (e) { return null; } }
  function guardar(k, v) { try { localStorage.setItem('pa-' + k, v); } catch (e) { /* sin almacenamiento */ } }

  // ---------- distancia (se calcula aquí, en el móvil) ----------
  function distancia(a, b) {
    const r = 6371, rad = Math.PI / 180;
    const dLa = (b.lat - a.lat) * rad, dLo = (b.lon - a.lon) * rad;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLo / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(h));
  }

  // ---------- utilidades ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hoyISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fechaCorta = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
  const urlSegura = (u) => /^https?:\/\//i.test(u || '') && !/instagram\.com|facebook\.com/i.test(u) ? u : null;
  const fmtKm = (k) => (k < 10 ? k.toFixed(1).replace('.', ',') : Math.round(k)) + ' km';

  function nombreDia(iso) {
    const hoy = hoyISO();
    const man = new Date(Date.parse(hoy + 'T12:00:00') + 86400000).toISOString().slice(0, 10);
    if (iso === hoy) return 'Hoy';
    if (iso === man) return 'Mañana';
    const d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  async function cargarJSON(ruta) {
    try {
      const r = await fetch(ruta, { cache: 'no-cache' });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  // ---------- mapa ----------
  const mapa = L.map('mapa', { zoomControl: false, attributionControl: true }).setView([CASA.lat, CASA.lon], 10);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '&copy; OpenStreetMap'
  }).addTo(mapa);
  const iconoCasa = L.divIcon({
    className: '', iconSize: [30, 30], iconAnchor: [15, 15],
    html: '<div style="width:30px;height:30px;border-radius:50%;background:#2f6b3a;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:15px">🏡</div>'
  });
  L.marker([CASA.lat, CASA.lon], { icon: iconoCasa, zIndexOffset: 1000 }).addTo(mapa).bindPopup('<b>' + CASA.nombre + '</b><br>Almonaster la Real');
  let circulo = null;
  const capa = L.layerGroup().addTo(mapa);
  const marcadores = new Map();

  function dibujarRadio(ajustar) {
    if (circulo) circulo.remove();
    circulo = L.circle([CASA.lat, CASA.lon], { radius: estado.km * 1000, color: '#2f6b3a', weight: 2, fill: true, fillOpacity: 0.04, interactive: false }).addTo(mapa);
    if (ajustar) mapa.fitBounds(circulo.getBounds(), { padding: [6, 6] });
  }

  // ---------- tiempo (Open-Meteo, en el móvil) ----------
  const WMO = (c) => c === 0 ? ['☀️', 'Despejado'] : c <= 2 ? ['🌤️', 'Poco nuboso'] : c === 3 ? ['☁️', 'Nublado']
    : c <= 48 ? ['🌫️', 'Niebla'] : c <= 57 ? ['🌦️', 'Llovizna'] : c <= 67 ? ['🌧️', 'Lluvia'] : c <= 77 ? ['🌨️', 'Nieve']
    : c <= 82 ? ['🌦️', 'Chubascos'] : c <= 86 ? ['🌨️', 'Nieve'] : ['⛈️', 'Tormenta'];

  async function cargarTiempo() {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${CASA.lat}&longitude=${CASA.lon}` +
      '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      '&timezone=Europe%2FMadrid&forecast_days=16';
    const d = await cargarJSON(url);
    if (!d || !d.current) { $('#tiempo').textContent = 'Almonaster la Real'; return; }
    const [ico, txt] = WMO(d.current.weather_code);
    const max = Math.round(d.daily.temperature_2m_max[0]), min = Math.round(d.daily.temperature_2m_min[0]);
    $('#tiempo').textContent = `${ico} ${Math.round(d.current.temperature_2m)}° ${txt} · ${min}°/${max}° en la casa`;
    d.daily.time.forEach((f, i) => {
      estado.pronostico[f] = {
        icono: WMO(d.daily.weather_code[i])[0],
        max: Math.round(d.daily.temperature_2m_max[i]), min: Math.round(d.daily.temperature_2m_min[i]),
        lluvia: d.daily.precipitation_probability_max ? d.daily.precipitation_probability_max[i] : null
      };
    });
    if (estado.tab === 'eventos') pintarLista();
  }

  // ---------- datos ----------
  async function cargarDatos() {
    const [s, e, m] = await Promise.all([cargarJSON('datos/siempre.json'), cargarJSON('datos/eventos.json'), cargarJSON('datos/manual.json')]);
    const conDist = (p) => (p.lat != null && p.lon != null) ? Object.assign(p, { km: distancia(CASA, p) }) : Object.assign(p, { km: null });

    estado.siempre = ((s && s.planes) || []).concat(((m && m.planes) || []).map((p, i) => Object.assign({
      id: 'manual-p' + i, categoria: 'visitar', tipo: 'Plan añadido a mano', fuente: 'Añadido a mano'
    }, p))).filter((p) => p.lat != null).map(conDist);

    const hoy = hoyISO();
    estado.eventos = ((e && e.eventos) || []).concat(((m && m.eventos) || []).map((p, i) => Object.assign({
      id: 'manual-e' + i, fuente: 'Añadido a mano'
    }, p))).filter((ev) => ev.inicio && (ev.fin || ev.inicio).slice(0, 10) >= hoy).map(conDist)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));
    estado.anuales = ((e && e.anuales) || []).map((a) => Object.assign(a, { anual: true })).map(conDist);

    estado.actualizado = { siempre: s && s.actualizado, eventos: e && e.actualizado };
    pintarTodo(false);
  }

  // ---------- filtrado ----------
  function visibles() {
    if (estado.tab === 'siempre') {
      return estado.siempre.filter((p) => p.km <= estado.km && (estado.cat === 'todo' || p.categoria === estado.cat))
        .sort((a, b) => a.km - b.km);
    }
    // eventos sin coordenadas se muestran igualmente (son de la zona)
    return estado.eventos.filter((ev) => ev.km == null || ev.km <= estado.km)
      .concat(estado.anuales.filter((a) => a.km <= estado.km));
  }

  // ---------- pintar ----------
  function pintarControles() {
    document.querySelectorAll('.radios button').forEach((b) => b.classList.toggle('activo', Number(b.dataset.km) === estado.km));
    document.querySelectorAll('.pestanas button').forEach((b) => {
      const on = b.dataset.tab === estado.tab;
      b.classList.toggle('activo', on);
      b.setAttribute('aria-selected', on);
    });
    const f = $('#filtros');
    if (estado.tab !== 'siempre') { f.innerHTML = ''; return; }
    const cuentas = { todo: 0 };
    estado.siempre.forEach((p) => { if (p.km <= estado.km) { cuentas.todo++; cuentas[p.categoria] = (cuentas[p.categoria] || 0) + 1; } });
    f.innerHTML = Object.keys(NOMBRES_CAT).filter((c) => cuentas[c]).map((c) =>
      `<button data-cat="${c}" class="${c === estado.cat ? 'activo' : ''}">${NOMBRES_CAT[c]} <span class="cuenta">${cuentas[c]}</span></button>`
    ).join('');
  }

  function pintarCuentas() {
    $('#n-siempre').textContent = estado.siempre.filter((p) => p.km <= estado.km).length || '';
    $('#n-eventos').textContent = (estado.eventos.filter((ev) => ev.km == null || ev.km <= estado.km).length +
      estado.anuales.filter((a) => a.km <= estado.km).length) || '';
  }

  function pintarMapa(lista) {
    capa.clearLayers();
    marcadores.clear();
    lista.forEach((p) => {
      if (p.lat == null) return;
      const color = p.anual ? COLORES.anual : estado.tab === 'eventos' ? COLORES.evento : (COLORES[p.categoria] || COLORES.visitar);
      const m = L.circleMarker([p.lat, p.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95 });
      const titulo = p.nombre || p.titulo;
      const sub = p.anual ? 'Suele ser en ' + p.mes : estado.tab === 'eventos' ? nombreDia(p.inicio.slice(0, 10)) + (p.todo_el_dia || p.inicio.length < 11 ? '' : ' · ' + p.inicio.slice(11, 16)) : p.tipo;
      m.bindPopup(`<b>${esc(titulo)}</b><br>${esc(sub)} · ${fmtKm(p.km)}`);
      m.on('click', () => seleccionar(p.id, false));
      m.addTo(capa);
      marcadores.set(p.id, m);
    });
  }

  function enlaceLlegar(p) {
    return p.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}` : null;
  }

  function tarjetaSiempre(p) {
    const color = COLORES[p.categoria] || COLORES.visitar;
    const det = [];
    if (p.descripcion) det.push(esc(p.descripcion));
    if (p.horario) det.push('🕒 ' + esc(p.horario));
    if (p.cocina) det.push('🍽️ ' + esc(p.cocina.replace(/;/g, ', ').replace(/_/g, ' ')));
    if (p.distancia_ruta) det.push('🥾 ' + esc(p.distancia_ruta) + (/km/i.test(p.distancia_ruta) ? '' : ' km'));
    if (p.altura) det.push('⛰️ ' + esc(p.altura) + ' m');
    const acc = [];
    const ll = enlaceLlegar(p); if (ll) acc.push(`<a href="${ll}" target="_blank" rel="noopener">Cómo llegar</a>`);
    const web = urlSegura(p.web); if (web) acc.push(`<a href="${esc(web)}" target="_blank" rel="noopener">Web</a>`);
    if (p.telefono) acc.push(`<a href="tel:${esc(p.telefono.split(/[;,]/)[0].replace(/\s/g, ''))}">Llamar</a>`);
    if (p.wikipedia) { const [lang, t] = p.wikipedia.includes(':') ? p.wikipedia.split(/:(.+)/) : ['es', p.wikipedia]; acc.push(`<a href="https://${esc(lang)}.wikipedia.org/wiki/${encodeURIComponent(t)}" target="_blank" rel="noopener">Wikipedia</a>`); }
    const fuente = urlSegura(p.fuente_url) ? `<a href="${esc(p.fuente_url)}" target="_blank" rel="noopener">${esc(p.fuente)}</a>` : esc(p.fuente || '');
    return `<article class="plan" data-id="${esc(p.id)}" style="--c:${color}">
      <div class="fila"><h3>${esc(p.nombre)}</h3><span class="km">${fmtKm(p.km)}</span></div>
      <div class="meta">${esc(p.tipo || '')}${p.localidad ? ' · ' + esc(p.localidad) : ''}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: ${fuente} · verificado ${fechaCorta(p.verificado)}</div>
    </article>`;
  }

  function tarjetaEvento(ev) {
    const dia = ev.inicio.slice(0, 10);
    const hora = ev.todo_el_dia || ev.inicio.length < 11 ? 'Todo el día' : ev.inicio.slice(11, 16) + (ev.fin && ev.fin.length > 10 && ev.fin.slice(0, 10) === dia ? '–' + ev.fin.slice(11, 16) : '');
    const varios = ev.fin && ev.fin.slice(0, 10) !== dia ? ` · hasta el ${fechaCorta(ev.fin)}` : '';
    const p = estado.pronostico[dia < hoyISO() ? hoyISO() : dia];
    const pron = p ? `<span class="pron">${p.icono} ${p.min}°/${p.max}°${p.lluvia != null && p.lluvia >= 30 ? ' · 💧' + p.lluvia + '%' : ''}</span>` : '';
    const acc = [];
    const ll = enlaceLlegar(ev); if (ll) acc.push(`<a href="${ll}" target="_blank" rel="noopener">Cómo llegar</a>`);
    const u = urlSegura(ev.url); if (u) acc.push(`<a href="${esc(u)}" target="_blank" rel="noopener">Más información</a>`);
    const fuente = urlSegura(ev.fuente_url) ? `<a href="${esc(ev.fuente_url)}" target="_blank" rel="noopener">${esc(ev.fuente)}</a>` : esc(ev.fuente || '');
    return `<article class="plan" data-id="${esc(ev.id)}" style="--c:${COLORES.evento}">
      <div class="fila"><h3>${esc(ev.titulo)}</h3>${ev.km != null ? `<span class="km">${fmtKm(ev.km)}</span>` : ''}</div>
      <div class="fila"><div class="meta">${esc(hora)}${varios}${ev.municipio ? ' · ' + esc(ev.municipio) : ''}</div>${pron}</div>
      ${ev.lugar && ev.lugar !== ev.municipio ? `<div class="meta">📍 ${esc(ev.lugar)}</div>` : ''}
      ${ev.descripcion ? `<div class="detalle">${esc(ev.descripcion)}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: ${fuente} · verificado ${fechaCorta(ev.verificado)}</div>
    </article>`;
  }

  function tarjetaAnual(a) {
    const acc = [];
    const ll = enlaceLlegar(a); if (ll) acc.push(`<a href="${ll}" target="_blank" rel="noopener">Cómo llegar</a>`);
    const u = urlSegura(a.url); if (u) acc.push(`<a href="${esc(u)}" target="_blank" rel="noopener">Más información</a>`);
    const aprox = new Date(a.proxima_aprox + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
    return `<article class="plan" data-id="${esc(a.id)}" style="--c:${COLORES.anual}">
      <div class="fila"><h3>${esc(a.titulo)}</h3><span class="km">${fmtKm(a.km)}</span></div>
      <div class="meta">Suele ser en <b>${esc(a.mes)}</b> (hacia el ${esc(aprox)}${a.dias > 1 ? ', ' + a.dias + ' días' : ''}) · fecha por confirmar${a.municipio ? ' · ' + esc(a.municipio) : ''}</div>
      ${a.descripcion ? `<div class="detalle">${esc(a.descripcion)}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: <a href="${esc(a.fuente_url)}" target="_blank" rel="noopener">${esc(a.fuente)}</a> · verificado ${fechaCorta(a.verificado)}</div>
    </article>`;
  }

  function pintarLista() {
    const lista = visibles();
    const cont = $('#lista');
    if (!lista.length) {
      cont.innerHTML = estado.tab === 'siempre'
        ? '<p class="vacio">Todavía no hay planes descargados. Se cargan solos en unos minutos.</p>'
        : '<p class="vacio">Ahora mismo no hay eventos publicados en las agendas oficiales de la zona para las próximas semanas.<br>Se revisan cada jueves por la mañana.</p>';
    } else if (estado.tab === 'siempre') {
      cont.innerHTML = lista.slice(0, estado.mostrados).map(tarjetaSiempre).join('') +
        (lista.length > estado.mostrados ? `<button class="mas" id="mas">Ver más (${lista.length - estado.mostrados})</button>` : '');
    } else {
      let html = '', diaActual = '';
      const hoy = hoyISO();
      const conFecha = lista.filter((x) => !x.anual), anuales = lista.filter((x) => x.anual);
      if (!conFecha.length) html += '<p class="vacio">No hay eventos con fecha publicados para las próximas semanas.</p>';
      conFecha.forEach((ev) => {
        const d = ev.inicio.slice(0, 10) < hoy ? hoy : ev.inicio.slice(0, 10);
        if (d !== diaActual) { diaActual = d; html += `<div class="dia">${esc(nombreDia(d))}</div>`; }
        html += tarjetaEvento(ev);
      });
      if (anuales.length) {
        html += '<div class="dia">Fiestas y ferias del año</div><p class="nota">Se celebran cada año. La fecha es la habitual: confírmala antes de ir.</p>';
        html += anuales.map(tarjetaAnual).join('');
      }
      cont.innerHTML = html;
    }
    const act = estado.actualizado[estado.tab];
    $('#pie').innerHTML = (act ? `Datos revisados el ${fechaCorta(act)} · se actualizan cada jueves. ` : '') +
      (estado.tab === 'siempre' ? 'Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.' : 'Agendas oficiales de ayuntamientos y turismo.') +
      ' Tiempo: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.';
    return lista;
  }

  function pintarTodo(ajustar) {
    estado.mostrados = POR_PAGINA;
    pintarControles();
    pintarCuentas();
    dibujarRadio(ajustar);
    const lista = pintarLista();
    pintarMapa(lista);
  }

  function seleccionar(id, desdeLista) {
    estado.sel = id;
    document.querySelectorAll('.plan.sel').forEach((e) => e.classList.remove('sel'));
    let el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`);
    if (!el && !desdeLista) {
      // está más abajo de lo mostrado: ampliar la lista
      const i = visibles().findIndex((p) => p.id === id);
      if (i >= 0) { estado.mostrados = i + 20; pintarLista(); el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`); }
    }
    if (el) {
      el.classList.add('sel');
      if (!desdeLista) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const m = marcadores.get(id);
    if (m && desdeLista) { mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 13)); m.openPopup(); }
  }

  // ---------- eventos de la interfaz ----------
  document.querySelector('.radios').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.km = Number(b.dataset.km); guardar('km', estado.km); pintarTodo(true);
  });
  document.querySelector('.pestanas').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.tab = b.dataset.tab; guardar('tab', estado.tab); $('#lista').scrollTop = 0; pintarTodo(true);
  });
  $('#filtros').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.cat = b.dataset.cat; $('#lista').scrollTop = 0; pintarTodo(false);
  });
  $('#lista').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    if (e.target.id === 'mas') {
      estado.mostrados += POR_PAGINA;
      const y = $('#lista').scrollTop; pintarLista(); $('#lista').scrollTop = y; return;
    }
    const t = e.target.closest('.plan'); if (t) seleccionar(t.dataset.id, true);
  });

  pintarTodo(true);
  cargarDatos();
  cargarTiempo();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
