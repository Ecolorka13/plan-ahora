/* PLAN AHORA · app sin servidor: lee los JSON del repositorio y calcula tiempo, luz y distancia en el móvil. */
(function () {
  'use strict';

  const CASA = { lat: 37.90125, lon: -6.79731, nombre: 'Casas Rurales Antigua Estación' };
  const COLORES = {
    visitar: '#b5542d', comer: '#c8901a', ruta: '#2f6b3a', museo: '#6a4fa3', naturaleza: '#2f7fa8',
    evento: '#d23a5a', foto: '#e0a100', especial: '#7a3fb0'
  };
  const NOMBRES_CAT = { todo: 'Todo', visitar: 'Visitar', comer: 'Comer', ruta: 'Rutas', museo: 'Museos', naturaleza: 'Naturaleza' };
  const POR_PAGINA = 60;
  const URL_ANADIR = 'https://github.com/Ecolorka13/plan-ahora/issues/new?template=plan.yml&title=Plan%3A%20';

  const estado = {
    km: Number(guardado('km')) || 30,
    tab: guardado('tab') === 'siempre' ? 'siempre' : 'hoy',
    cat: 'todo',
    siempre: [],
    eventos: [],
    pueblos: [],       // municipios con nombre, para buscar en Google Maps
    vets: null,        // veterinarios.json
    actualizado: {},
    tiempo: null,      // datos de Open-Meteo
    pronostico: {},    // fecha -> {icono, max, min, lluvia}
    mostrados: POR_PAGINA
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
  const isoLocal = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const hoyISO = () => isoLocal(new Date());
  const masDias = (iso, n) => isoLocal(new Date(Date.parse(iso + 'T12:00:00') + n * 86400000));
  const fechaCorta = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
  // enlaces a redes solo en los planes que añades tú a mano
  const urlSegura = (u, manual) => /^https?:\/\//i.test(u || '') && (manual || !/instagram\.com|facebook\.com/i.test(u)) ? u : null;
  const fmtKm = (k) => (k < 10 ? k.toFixed(1).replace('.', ',') : Math.round(k)) + ' km';
  const hhmm = (iso) => iso ? iso.slice(11, 16) : '';
  const sumarMin = (iso, m) => { const d = new Date(iso); d.setMinutes(d.getMinutes() + m); return d.toTimeString().slice(0, 5); };

  function nombreDia(iso) {
    const hoy = hoyISO();
    if (iso === hoy) return 'Hoy';
    if (iso === masDias(hoy, 1)) return 'Mañana';
    return new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  // último día de "este finde": el domingo que viene (o hoy si es domingo)
  function finDeFinde() {
    const hoy = new Date();
    const dia = hoy.getDay(); // 0 domingo
    return masDias(hoyISO(), dia === 0 ? 0 : 7 - dia);
  }

  async function cargarJSON(ruta) {
    try {
      const r = await fetch(ruta, { cache: 'no-cache' });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  // ---------- horario de OpenStreetMap: ¿abierto ahora? (formatos sencillos) ----------
  const DIAS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  function abiertoAhora(oh) {
    if (!oh) return null;
    if (/24\/7/.test(oh)) return true;
    const ahora = new Date(), dia = ahora.getDay(), min = ahora.getHours() * 60 + ahora.getMinutes();
    let resultado = null;
    for (const regla of oh.split(';').map((r) => r.trim()).filter(Boolean)) {
      const m = regla.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?)+)?\s*(.*)$/);
      if (!m) return null;
      const diasTxt = m[1], horas = m[2].trim();
      let aplica = !diasTxt;
      if (diasTxt) {
        for (const tramo of diasTxt.split(',').filter(Boolean)) {
          const [a, b] = tramo.split('-').map((x) => DIAS.indexOf(x));
          if (b === undefined) { if (a === dia) aplica = true; }
          else if (a <= b ? dia >= a && dia <= b : dia >= a || dia <= b) aplica = true;
        }
      }
      if (/^(PH|SH)/.test(regla)) continue;
      if (!aplica) continue;
      if (/off|closed/i.test(horas)) { resultado = false; continue; }
      const franjas = [...horas.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)];
      if (!franjas.length) return null;
      resultado = franjas.some((f) => {
        const ini = +f[1] * 60 + +f[2]; let fin = +f[3] * 60 + +f[4]; if (fin <= ini) fin += 1440;
        return min >= ini && min < fin;
      });
    }
    return resultado === null && /^(?:(?:Mo|Tu|We|Th|Fr|Sa|Su)[-,]?)+\s/.test(oh) ? false : resultado;
  }

  // ---------- mapa ----------
  const mapa = L.map('mapa', { zoomControl: false, attributionControl: true }).setView([CASA.lat, CASA.lon], 10);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(mapa);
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

  // ---------- tiempo y luz (Open-Meteo, en el móvil) ----------
  const WMO = (c) => c === 0 ? ['☀️', 'Despejado'] : c <= 2 ? ['🌤️', 'Poco nuboso'] : c === 3 ? ['☁️', 'Nublado']
    : c <= 48 ? ['🌫️', 'Niebla'] : c <= 57 ? ['🌦️', 'Llovizna'] : c <= 67 ? ['🌧️', 'Lluvia'] : c <= 77 ? ['🌨️', 'Nieve']
    : c <= 82 ? ['🌦️', 'Chubascos'] : c <= 86 ? ['🌨️', 'Nieve'] : ['⛈️', 'Tormenta'];

  async function cargarTiempo() {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${CASA.lat}&longitude=${CASA.lon}` +
      '&current=temperature_2m,weather_code,cloud_cover,is_day' +
      '&hourly=cloud_cover,weather_code,precipitation_probability,visibility' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset' +
      '&timezone=Europe%2FMadrid&past_days=1&forecast_days=16';
    const d = await cargarJSON(url);
    if (!d || !d.current) { $('#tiempo').textContent = 'Almonaster la Real'; return; }
    estado.tiempo = d;
    const i = d.daily.time.indexOf(hoyISO());
    const [ico, txt] = WMO(d.current.weather_code);
    const max = Math.round(d.daily.temperature_2m_max[i]), min = Math.round(d.daily.temperature_2m_min[i]);
    $('#tiempo').textContent = `${ico} ${Math.round(d.current.temperature_2m)}° ${txt} · ${min}°/${max}° en la casa`;
    d.daily.time.forEach((f, k) => {
      estado.pronostico[f] = {
        icono: WMO(d.daily.weather_code[k])[0],
        max: Math.round(d.daily.temperature_2m_max[k]), min: Math.round(d.daily.temperature_2m_min[k]),
        lluvia: d.daily.precipitation_probability_max ? d.daily.precipitation_probability_max[k] : null
      };
    });
    if (estado.tab === 'hoy') pintarTodo(false);
  }

  // Situación de hoy para sugerir planes y fotos
  function situacionHoy() {
    const d = estado.tiempo;
    if (!d) return null;
    const hoy = hoyISO(), i = d.daily.time.indexOf(hoy);
    const horaAhora = new Date().getHours();
    const idxHora = d.hourly.time.findIndex((t) => t.startsWith(hoy) && +t.slice(11, 13) === horaAhora);
    const atardecer = d.daily.sunset[i], amanecer = d.daily.sunrise[i];
    const hAtard = +atardecer.slice(11, 13);
    const idxAtard = d.hourly.time.findIndex((t) => t.startsWith(hoy) && +t.slice(11, 13) === hAtard);
    const llueveAhora = d.current.weather_code >= 51;
    const probLluvia = idxHora >= 0 ? Math.max(...d.hourly.precipitation_probability.slice(idxHora, idxHora + 4).map((x) => x || 0)) : 0;
    const lluviaAyer = i > 0 ? d.daily.precipitation_sum[i - 1] : 0;
    const nieblaHoy = d.hourly.weather_code.slice(Math.max(0, idxHora - 2), idxHora + 3).some((c) => c === 45 || c === 48);
    return {
      lluvioso: llueveAhora || probLluvia >= 60,
      nubesAtardecer: idxAtard >= 0 ? d.hourly.cloud_cover[idxAtard] : d.current.cloud_cover,
      nubesAhora: d.current.cloud_cover,
      lluviaAyer, nieblaHoy, amanecer, atardecer,
      esDeDia: !!d.current.is_day,
      despejadoNoche: d.daily.weather_code[i] <= 1
    };
  }

  // Consejo de fotografía de hoy (hora dorada / azul y tipo de luz)
  function consejoFoto(s) {
    const doradaIni = sumarMin(s.atardecer, -50), azulFin = sumarMin(s.atardecer, 30);
    const doradaMan = sumarMin(s.amanecer, 50);
    let luz, tipos;
    if (s.nieblaHoy || (s.lluviaAyer >= 2 && s.nubesAhora < 80)) {
      luz = 'Niebla o humedad tras la lluvia: pueblos y castillos entre brumas y bosques de castaños con ambiente.';
      tipos = ['Castillo', 'Mirador', 'Fortaleza', 'Monasterio', 'Cumbre'];
    } else if (s.lluvioso) {
      luz = 'Día de lluvia: reflejos en calles empedradas, fuentes y cascadas con caudal, y retratos con luz suave.';
      tipos = ['Fuente', 'Cascada', 'Puente histórico', 'Molino de agua', 'Monumento'];
    } else if (s.nubesAtardecer >= 20 && s.nubesAtardecer <= 70) {
      luz = 'Nubes sueltas a la hora de la puesta: buen cielo con color. Busca un mirador orientado al oeste.';
      tipos = ['Mirador', 'Cumbre', 'Castillo'];
    } else if (s.nubesAtardecer > 70) {
      luz = 'Cielo cubierto: luz suave y sin sombras duras, ideal para bosque, agua y detalles.';
      tipos = ['Cascada', 'Fuente', 'Cueva', 'Puente histórico', 'Ruinas'];
    } else {
      luz = 'Cielo limpio: luz dura a mediodía, mejor en la hora dorada. Noche despejada para estrellas (Reserva Starlight de Sierra Morena).';
      tipos = ['Mirador', 'Cumbre', 'Castillo', 'Ruinas'];
    }
    return {
      texto: `🌅 Hora dorada ${hhmm(s.amanecer)}–${doradaMan} y ${doradaIni}–${hhmm(s.atardecer)} · 🌆 hora azul ${hhmm(s.atardecer)}–${azulFin}`,
      luz, tipos
    };
  }

  // ---------- datos ----------
  async function cargarDatos() {
    const [s, e, m, mu] = await Promise.all([cargarJSON('datos/siempre.json'), cargarJSON('datos/eventos.json'), cargarJSON('datos/manual.json'), cargarJSON('datos/municipios.json')]);
    estado.pueblos = ((mu && mu.municipios) || []).filter((x) => x.tipo !== 'hamlet');
    const conDist = (p) => (p.lat != null && p.lon != null) ? Object.assign(p, { km: distancia(CASA, p) }) : Object.assign(p, { km: null });

    estado.siempre = ((s && s.planes) || []).concat(((m && m.planes) || []).map((p, i) => Object.assign({
      id: 'manual-p' + i, categoria: 'visitar', tipo: 'Añadido a mano', fuente: 'Añadido a mano', manual: true
    }, p, { manual: true }))).filter((p) => p.lat != null).map(conDist);

    const hoy = hoyISO();
    estado.eventos = ((e && e.eventos) || []).concat(((m && m.eventos) || []).map((p, i) => Object.assign({
      id: 'manual-e' + i, fuente: 'Añadido a mano'
    }, p, { manual: true }))).filter((ev) => ev.inicio && (ev.fin || ev.inicio).slice(0, 10) >= hoy).map(conDist)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));

    estado.especiales = ((e && e.especiales) || []).filter((ev) => ev.inicio && (ev.fin || ev.inicio).slice(0, 10) >= hoy).map(conDist);
    estado.actualizado = { siempre: s && s.actualizado, hoy: e && e.actualizado };
    pintarTodo(false);
  }

  // ---------- qué se ve en cada pestaña ----------
  const dentro = (p) => p.km == null || p.km <= estado.km;

  function eventosHoy() {
    const hoy = hoyISO(), fin = finDeFinde();
    const proximos = [], masAdelante = [];
    estado.eventos.filter(dentro).forEach((ev) => {
      (ev.inicio.slice(0, 10) <= fin ? proximos : masAdelante).push(ev);
    });
    return { proximos, masAdelante, hoy, fin };
  }

  // Planes de "Siempre" que encajan hoy: según el tiempo y si están abiertos
  function sugerencias(s) {
    const cerca = estado.siempre.filter((p) => p.km <= estado.km && abiertoAhora(p.horario) !== false);
    const elegir = (filtro, n) => cerca.filter(filtro).sort((a, b) => a.km - b.km).slice(0, n);
    const lluvia = s && s.lluvioso;
    const grupos = lluvia
      ? [['Con lluvia, bajo techo', elegir((p) => p.categoria === 'museo' || /Cueva|Monasterio|Templo|Mina/.test(p.tipo), 4)]]
      : [['Para visitar', elegir((p) => p.categoria === 'museo' || ['Castillo', 'Fortaleza', 'Monasterio', 'Yacimiento arqueológico', 'Lugar de interés'].includes(p.tipo), 3)],
         ['Para andar', elegir((p) => p.categoria === 'ruta' || ['Mirador', 'Cascada', 'Espacio natural', 'Área de picnic'].includes(p.tipo), 3)]];
    grupos.push(['Para comer', elegir((p) => p.categoria === 'comer' && p.tipo === 'Restaurante', 3)]);
    return grupos.filter(([, l]) => l.length);
  }

  function sitiosFoto(consejo) {
    const cand = estado.siempre.filter((p) => p.km <= estado.km && consejo.tipos.includes(p.tipo));
    // variedad: uno de cada tipo, lo más cerca posible
    const vistos = new Set(), out = [];
    for (const p of cand.sort((a, b) => a.km - b.km)) {
      if (vistos.has(p.tipo) && out.length < 2) continue;
      vistos.add(p.tipo); out.push(p);
      if (out.length >= 3) break;
    }
    return out;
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
    $('#n-hoy').textContent = eventosHoy().proximos.length || '';
  }

  function pintarMapa(puntos) {
    capa.clearLayers();
    marcadores.clear();
    puntos.forEach(({ p, color, sub }) => {
      if (p.lat == null || marcadores.has(p.id)) return;
      const m = L.circleMarker([p.lat, p.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95 });
      const acc = p.titulo ? accionesEvento(p) : accionesPlan(p);
      m.bindPopup(`<b>${esc(p.nombre || p.titulo)}</b><br>${esc(sub || '')}${p.km != null ? ' · ' + fmtKm(p.km) : ''}` +
        (acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''), { maxWidth: 260 });
      m.on('click', () => seleccionar(p.id, false));
      m.addTo(capa);
      marcadores.set(p.id, m);
    });
  }

  const enlaceLlegar = (p) => p.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}` : null;
  const enlace = (url, txt) => `<a href="${esc(url)}" target="_blank" rel="noopener">${txt}</a>`;
  const llamar = (tel, txt) => `<a href="tel:${esc(String(tel).split(/[;,]/)[0].replace(/[^\d+]/g, ''))}">${txt || 'Llamar'}</a>`;

  // pueblo más cercano (para que Google Maps encuentre el sitio por su nombre)
  function pueblo(p) {
    if (p.localidad) return p.localidad;
    if (p.municipio) return p.municipio;
    let mejor = null, dm = Infinity;
    estado.pueblos.forEach((x) => { const d = distancia(x, p); if (d < dm) { dm = d; mejor = x; } });
    return mejor && dm < 15 ? mejor.nombre : '';
  }

  // Ficha de Google Maps del sitio: fotos de la gente, reseñas, horario y teléfono (enlace gratuito, sin API)
  function enlaceGoogleMaps(nombre, p) {
    const donde = pueblo(p);
    const q = nombre ? [nombre, donde && !nombre.toLowerCase().includes(donde.toLowerCase()) ? donde : ''].filter(Boolean).join(', ') : `${p.lat},${p.lon}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  }

  function enlaceWikipedia(p) {
    if (p.wikipedia) {
      const [lang, t] = p.wikipedia.includes(':') ? p.wikipedia.split(/:(.+)/) : ['es', p.wikipedia];
      return `https://${encodeURIComponent(lang)}.wikipedia.org/wiki/${encodeURIComponent(t)}`;
    }
    if (/^Q\d+$/.test(p.wikidata || '')) return `https://www.wikidata.org/wiki/Special:GoToLinkedPage/eswiki/${p.wikidata}`;
    return null;
  }

  function accionesPlan(p) {
    const acc = [];
    if (p.lat != null) acc.push(enlace(enlaceGoogleMaps(p.nombre, p), '📍 Google Maps'));
    const ll = enlaceLlegar(p); if (ll) acc.push(enlace(ll, '🚗 Cómo llegar'));
    const web = urlSegura(p.web || (p.manual && p.url), p.manual); if (web) acc.push(enlace(web, '🌐 Web'));
    if (p.telefono) acc.push(llamar(p.telefono, '📞 Llamar'));
    const wiki = enlaceWikipedia(p); if (wiki) acc.push(enlace(wiki, '📖 Wikipedia'));
    if (p.categoria === 'ruta' || p.tipo === 'Cumbre' || p.tipo === 'Cascada') {
      acc.push(enlace(`https://www.google.com/search?q=${encodeURIComponent('site:wikiloc.com ' + p.nombre + ' ' + pueblo(p))}`, '🥾 Wikiloc'));
    }
    if (p.commons) acc.push(enlace(`https://commons.wikimedia.org/wiki/${encodeURIComponent(p.commons.replace(/ /g, '_'))}`, '🖼️ Fotos'));
    return acc;
  }

  function accionesEvento(ev) {
    const acc = [];
    if (ev.lat != null) acc.push(enlace(enlaceGoogleMaps(ev.lugar && ev.lugar !== ev.municipio ? ev.lugar : '', ev), '📍 Google Maps'));
    const ll = enlaceLlegar(ev); if (ll) acc.push(enlace(ll, '🚗 Cómo llegar'));
    const u = urlSegura(ev.url, ev.manual); if (u) acc.push(enlace(u, '🌐 Más información'));
    return acc;
  }

  function tarjetaSiempre(p, extra) {
    const color = extra && extra.color || COLORES[p.categoria] || COLORES.visitar;
    const det = [];
    if (extra && extra.nota) det.push(extra.nota);
    if (p.descripcion) det.push(esc(p.descripcion));
    const ab = abiertoAhora(p.horario);
    if (p.horario) det.push((ab === true ? '<b class="abierto">Abierto ahora</b> · ' : '') + '🕒 ' + esc(p.horario));
    if (p.cocina) det.push('🍽️ ' + esc(p.cocina.replace(/;/g, ', ').replace(/_/g, ' ')));
    if (p.distancia_ruta) det.push('🥾 ' + esc(p.distancia_ruta) + (/km/i.test(p.distancia_ruta) ? '' : ' km'));
    if (p.altura) det.push('⛰️ ' + esc(p.altura) + ' m');
    const acc = accionesPlan(p);
    if (p.telefono) det.push('📞 ' + esc(p.telefono.split(/[;,]/)[0]));
    const fuente = urlSegura(p.fuente_url, p.manual) ? `<a href="${esc(p.fuente_url)}" target="_blank" rel="noopener">${esc(p.fuente)}</a>` : esc(p.fuente || '');
    return `<article class="plan" data-id="${esc(p.id)}" style="--c:${color}">
      <div class="fila"><h3>${esc(p.nombre)}</h3><span class="km">${fmtKm(p.km)}</span></div>
      <div class="meta">${esc(p.tipo || '')}${p.localidad ? ' · ' + esc(p.localidad) : ''}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: ${fuente} · verificado ${fechaCorta(p.verificado)}</div>
    </article>`;
  }

  function tarjetaEvento(ev, color) {
    const dia = ev.inicio.slice(0, 10), hoy = hoyISO();
    const hora = ev.todo_el_dia || ev.inicio.length < 11 ? 'Todo el día' : ev.inicio.slice(11, 16) + (ev.fin && ev.fin.length > 10 && ev.fin.slice(0, 10) === dia ? '–' + ev.fin.slice(11, 16) : '');
    const varios = ev.fin && ev.fin.slice(0, 10) !== dia ? (dia < hoy ? ` · hasta el ${fechaCorta(ev.fin)}` : ` · hasta el ${fechaCorta(ev.fin)}`) : '';
    const p = estado.pronostico[dia < hoy ? hoy : dia];
    const pron = p ? `<span class="pron">${p.icono} ${p.min}°/${p.max}°${p.lluvia != null && p.lluvia >= 30 ? ' · 💧' + p.lluvia + '%' : ''}</span>` : '';
    const acc = accionesEvento(ev);
    const fuente = urlSegura(ev.fuente_url, ev.manual) ? `<a href="${esc(ev.fuente_url)}" target="_blank" rel="noopener">${esc(ev.fuente)}</a>` : esc(ev.fuente || '');
    return `<article class="plan" data-id="${esc(ev.id)}" style="--c:${color || COLORES.evento}">
      <div class="fila"><h3>${esc(ev.titulo)}</h3>${ev.km != null ? `<span class="km">${fmtKm(ev.km)}</span>` : ''}</div>
      <div class="fila"><div class="meta">${color ? esc(nombreDia(dia < hoy ? hoy : dia)) + ' · ' : ''}${esc(hora)}${varios}${ev.municipio ? ' · ' + esc(ev.municipio) : ''}</div>${pron}</div>
      ${ev.lugar && ev.lugar !== ev.municipio ? `<div class="meta">📍 ${esc(ev.lugar)}</div>` : ''}
      ${ev.descripcion ? `<div class="detalle">${esc(ev.descripcion)}</div>` : ''}
      ${ev.por_que ? `<div class="detalle">✨ <b>${esc(ev.por_que)}</b></div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: ${fuente} · verificado ${fechaCorta(ev.verificado)}</div>
    </article>`;
  }

  function listaPorDias(lista, desde) {
    let html = '', diaActual = '';
    lista.forEach((ev) => {
      const d = ev.inicio.slice(0, 10) < desde ? desde : ev.inicio.slice(0, 10);
      if (d !== diaActual) { diaActual = d; html += `<div class="dia">${esc(nombreDia(d))}</div>`; }
      html += tarjetaEvento(ev);
    });
    return html;
  }

  function pintarHoy() {
    const { proximos, masAdelante, hoy, fin } = eventosHoy();
    const s = situacionHoy();
    const puntos = [];
    let html = '';
    const esFinde = [0, 5, 6].includes(new Date().getDay());
    html += `<h2 class="seccion">${esFinde ? 'Hoy y este fin de semana' : 'Hoy y hasta el domingo'}</h2>`;
    if (proximos.length) {
      html += listaPorDias(proximos, hoy);
      proximos.forEach((ev) => puntos.push({ p: ev, color: COLORES.evento, sub: nombreDia(ev.inicio.slice(0, 10) < hoy ? hoy : ev.inicio.slice(0, 10)) }));
    } else {
      html += '<p class="vacio">No hay eventos publicados para estos días. Aquí tienes planes que encajan con hoy 👇</p>';
    }

    // lo excepcional, aunque esté a 100 km
    const especiales = estado.especiales || [];
    if (especiales.length) {
      html += '<h2 class="seccion">✨ Merece el viaje</h2><p class="nota">Algo especial a menos de 100 km, aunque quede fuera de tu radio.</p>';
      html += especiales.map((ev) => tarjetaEvento(ev, COLORES.especial)).join('');
      especiales.forEach((ev) => puntos.push({ p: ev, color: COLORES.especial, sub: '✨ Merece el viaje · ' + nombreDia(ev.inicio.slice(0, 10) < hoy ? hoy : ev.inicio.slice(0, 10)) }));
    }

    // rincón del fotógrafo
    if (s) {
      const c = consejoFoto(s);
      const sitios = sitiosFoto(c);
      html += `<h2 class="seccion">📷 Fotos hoy</h2><div class="foto"><div>${esc(c.texto)}</div><div class="meta">${esc(c.luz)}</div></div>`;
      html += sitios.map((p) => tarjetaSiempre(p, { color: COLORES.foto, nota: '📷 <b>Buen sitio para fotos hoy</b>' })).join('');
      sitios.forEach((p) => puntos.push({ p, color: COLORES.foto, sub: '📷 Fotos hoy · ' + p.tipo }));
    }

    // planes que encajan hoy
    const grupos = sugerencias(s);
    if (grupos.length) {
      html += `<h2 class="seccion">Planes para hoy${s && s.lluvioso ? ' (con lluvia)' : ''}</h2>`;
      grupos.forEach(([titulo, lista]) => {
        html += `<div class="dia">${esc(titulo)}</div>` + lista.map((p) => tarjetaSiempre(p)).join('');
        lista.forEach((p) => puntos.push({ p, color: COLORES[p.categoria] || COLORES.visitar, sub: p.tipo }));
      });
    }

    if (masAdelante.length) {
      html += `<details class="despues"><summary>Más adelante (${masAdelante.length})</summary>${listaPorDias(masAdelante, masDias(fin, 1))}</details>`;
    }
    html += `<a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir un plan que he visto</a>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  function pintarSiempre() {
    const lista = estado.siempre.filter((p) => p.km <= estado.km && (estado.cat === 'todo' || p.categoria === estado.cat)).sort((a, b) => a.km - b.km);
    $('#lista').innerHTML = !lista.length
      ? '<p class="vacio">Cargando planes…</p>'
      : lista.slice(0, estado.mostrados).map((p) => tarjetaSiempre(p)).join('') +
        (lista.length > estado.mostrados ? `<button class="mas" id="mas">Ver más (${lista.length - estado.mostrados})</button>` : '');
    return lista.map((p) => ({ p, color: COLORES[p.categoria] || COLORES.visitar, sub: p.tipo }));
  }

  function pintarPie() {
    const act = estado.actualizado[estado.tab];
    $('#pie').innerHTML = (act ? `Datos revisados el ${fechaCorta(act)} · se actualizan cada jueves. ` : '') +
      (estado.tab === 'siempre' ? 'Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.' : 'Agendas oficiales, prensa y lo que añades tú.') +
      ' Tiempo: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.';
  }

  function pintarLista() {
    const puntos = estado.tab === 'hoy' ? pintarHoy() : pintarSiempre();
    pintarPie();
    return puntos;
  }

  function pintarTodo(ajustar) {
    estado.mostrados = POR_PAGINA;
    pintarControles();
    pintarCuentas();
    dibujarRadio(ajustar);
    pintarMapa(pintarLista());
  }

  function seleccionar(id, desdeLista) {
    document.querySelectorAll('.plan.sel').forEach((e) => e.classList.remove('sel'));
    let el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`);
    if (!el && !desdeLista && estado.tab === 'siempre') {
      const i = estado.siempre.filter((p) => p.km <= estado.km && (estado.cat === 'todo' || p.categoria === estado.cat)).sort((a, b) => a.km - b.km).findIndex((p) => p.id === id);
      if (i >= 0) { estado.mostrados = i + 20; pintarLista(); el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`); }
    }
    if (el) {
      const det = el.closest('details'); if (det) det.open = true;
      el.classList.add('sel');
      if (!desdeLista) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const m = marcadores.get(id);
    if (m && desdeLista) { mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 13)); m.openPopup(); }
  }

  // ---------- veterinarios (botón 🐾) ----------
  const URL_VETS_GOOGLE = `https://www.google.com/maps/search/veterinario/@${CASA.lat},${CASA.lon},11z`;
  const URL_URG_GOOGLE = `https://www.google.com/maps/search/urgencias+veterinarias+24+horas/@${CASA.lat},${CASA.lon},10z`;

  function tarjetaVet(v) {
    const ab = abiertoAhora(v.horario);
    const det = [];
    if (v.direccion) det.push('📍 ' + esc(v.direccion));
    if (v.horario) det.push((ab === true ? '<b class="abierto">Abierto ahora</b> · ' : ab === false ? '<b class="cerrado">Cerrado ahora</b> · ' : '') + '🕒 ' + esc(v.horario));
    if (v.telefono) det.push('📞 ' + esc(v.telefono.split(/[;,]/)[0]));
    const acc = [];
    if (v.telefono_urgencias) acc.push(llamar(v.telefono_urgencias, '🚨 Urgencias'));
    if (v.telefono) acc.push(llamar(v.telefono, '📞 Llamar'));
    acc.push(enlace(enlaceGoogleMaps(v.nombre, v), '📍 Google Maps'));
    acc.push(enlace(enlaceLlegar(v), '🚗 Cómo llegar'));
    const web = urlSegura(v.web); if (web) acc.push(enlace(web, '🌐 Web'));
    const etiquetas = (v.urgencias ? '<span class="etiqueta urg">Urgencias</span>' : '') + (v.hospital ? '<span class="etiqueta">Hospital</span>' : '');
    return `<article class="plan" style="--c:#d23a5a">
      <div class="fila"><h3>${esc(v.nombre)}</h3><span class="km">${fmtKm(v.km)}</span></div>
      <div class="meta">${etiquetas}${esc(v.localidad || pueblo(v))}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      <div class="acciones">${acc.join('')}</div>
      <div class="fuente">Fuente: ${enlace(v.fuente_url, 'OpenStreetMap')} · verificado ${fechaCorta(v.verificado)}</div>
    </article>`;
  }

  async function abrirVets() {
    const dlg = $('#vets');
    if (!estado.vets) {
      const d = await cargarJSON('datos/veterinarios.json');
      estado.vets = ((d && d.veterinarios) || []).map((v) => Object.assign(v, { km: distancia(CASA, v) })).sort((a, b) => a.km - b.km);
      estado.vets.actualizado = d && d.actualizado;
    }
    const lista = estado.vets;
    const urg = lista.filter((v) => v.urgencias || v.hospital);
    const cerca = lista.slice(0, 15);
    let html = `<p class="nota">Llama siempre antes de ir: horarios y teléfonos vienen de OpenStreetMap y pueden no estar al día.</p>
      <div class="acciones grande">${enlace(URL_VETS_GOOGLE, '🔎 Veterinarios en Google Maps')}${enlace(URL_URG_GOOGLE, '🚨 Urgencias 24 h en Google Maps')}</div>`;
    if (!lista.length) html += '<p class="vacio">La lista de veterinarios estará aquí tras la próxima actualización de datos. Mientras, usa los botones de Google Maps.</p>';
    if (urg.length) html += '<div class="dia">Urgencias y hospitales</div>' + urg.slice(0, 8).map(tarjetaVet).join('');
    if (cerca.length) html += '<div class="dia">Los más cercanos a la casa</div>' + cerca.filter((v) => !urg.slice(0, 8).includes(v)).map(tarjetaVet).join('');
    if (lista.actualizado) html += `<p class="fuente">Lista revisada el ${fechaCorta(lista.actualizado)} · se actualiza cada jueves.</p>`;
    $('#vets-lista').innerHTML = html;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  $('#btn-vets').addEventListener('click', abrirVets);
  $('#vets-cerrar').addEventListener('click', () => { const d = $('#vets'); if (d.close) d.close(); else d.removeAttribute('open'); });
  $('#vets').addEventListener('click', (e) => { if (e.target.id === 'vets' && e.target.close) e.target.close(); });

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
    if (e.target.closest('a, summary')) return;
    if (e.target.id === 'mas') {
      estado.mostrados += POR_PAGINA;
      const y = $('#lista').scrollTop; pintarMapa(pintarLista()); $('#lista').scrollTop = y; return;
    }
    const t = e.target.closest('.plan'); if (t) seleccionar(t.dataset.id, true);
  });

  pintarTodo(true);
  cargarDatos();
  cargarTiempo();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
