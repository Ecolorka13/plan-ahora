/* PLAN AHORA · app sin servidor: lee los JSON del repositorio y calcula tiempo, luz, luna y distancia en el móvil. */
(function () {
  'use strict';

  const CASA = { lat: 37.90125, lon: -6.79731, nombre: 'Casas Rurales Antigua Estación' };
  const COLORES = {
    visitar: '#b5542d', comer: '#c8901a', ruta: '#2f6b3a', museo: '#6a4fa3', naturaleza: '#2f7fa8',
    agua: '#1c8fc4', productor: '#9a5b1e', copas: '#a3277f', evento: '#d23a5a', foto: '#e0a100', especial: '#7a3fb0', perro: '#a0522d', grupo: '#c2410c',
    pueblo: '#2c5fa8', aldea: '#5c9a2e'
  };
  const NOMBRES_CAT = {
    todo: 'Todo', visitar: 'Visitar', comer: 'Comer', ruta: 'Rutas', museo: 'Museos',
    naturaleza: 'Naturaleza', agua: 'Agua', productor: 'Productores'
  };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const POR_PAGINA = 60;
  const URL_ANADIR = 'https://github.com/Ecolorka13/plan-ahora/issues/new?template=plan.yml&title=Plan%3A%20';

  // Secciones de la app (en este orden salen en Inicio)
  const VISTAS = {
    hoy: { icono: '🎉', titulo: 'Hoy y finde', color: '#d23a5a' },
    siempre: { icono: '🗺️', titulo: 'Explorar todo', color: '#2f6b3a' },
    pueblos: { icono: '🏘️', titulo: 'Pueblos y aldeas', color: '#2c5fa8' },
    grupo: { icono: '🤝', titulo: 'Planes en grupo', color: '#c2410c' },
    copas: { icono: '🍸', titulo: 'De copas', color: '#a3277f' },
    especies: { icono: '🦉', titulo: '¿Qué planta o animal es?', color: '#1f8a6d' },
    foto: { icono: '📷', titulo: 'Modo fotógrafo', color: '#e0a100' },
    noche: { icono: '🌙', titulo: 'Noche', color: '#2b3a67' },
    temporada: { icono: '🍂', titulo: 'Temporada', color: '#b5542d' },
    perro: { icono: '🐾', titulo: 'Con perro', color: '#a0522d' },
    agua: { icono: '💧', titulo: 'Agua y baño', color: '#1c8fc4' },
    comida: { icono: '🧀', titulo: 'Comida de verdad', color: '#c8901a' },
    escapadas: { icono: '🇵🇹', titulo: 'Portugal y escapadas', color: '#7a3fb0' },
    hechos: { icono: '✅', titulo: 'Lo que he hecho', color: '#1f8a3b' },
    buscar: { icono: '🔎', titulo: 'Buscar', color: '#2f6b3a' },
    ahora: { icono: '⚡', titulo: '¿Qué hago ahora?', color: '#2f6b3a' }
  };

  const estado = {
    vista: 'inicio',
    km: Number(guardado('km')) || 30,
    cat: 'todo',
    siempre: [],
    eventos: [],
    especiales: [],
    anuales: [],
    temporada: [],
    destinos: [],
    escapadas: [],
    grupos: [],
    salidas: [], // salidas de los grupos con fecha (también van en eventos)
    pueblos: [], // solo para poner nombre a los sitios
    nucleos: [], // sección «Pueblos y aldeas»
    pueblo: null, // id del pueblo abierto dentro de su sección
    vets: null,
    actualizado: {},
    tiempo: null,
    pronostico: {},
    mostrados: POR_PAGINA,
    semilla: 1,
    vistosAhora: new Set(),
    palabras: [],
    desde: 'casa', // desde dónde se mide: 'casa' o 'mi' (tu posición de ahora; nunca se guarda)
    yo: null,
    listo: false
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

  // Punto desde el que se mide todo: la casa o donde estás ahora
  const origen = () => estado.desde === 'mi' && estado.yo ? estado.yo : CASA;
  const DATOS_KM = 50; // la app solo tiene sitios hasta esta distancia de la casa
  const lejosDeTodo = () => origen() !== CASA && distancia(CASA, origen()) > DATOS_KM;
  // Radio elegido. Si estás fuera de la zona no se corta: si no, la lista saldría vacía
  const limite = () => lejosDeTodo() ? Infinity : estado.km;
  // Un sitio suelto sin carretera conocida va en línea recta: para no colarlo delante, al ordenar se le suma un 40 %
  const kmOrden = (p) => p.km == null ? Infinity : p.recta ? p.km * 1.4 : p.km;
  const porKm = (a, b) => { const x = kmOrden(a), y = kmOrden(b); return x === y ? 0 : x - y; };

  // ---------- utilidades ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isoLocal = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const hoyISO = () => isoLocal(new Date());
  const masDias = (iso, n) => isoLocal(new Date(Date.parse(iso + 'T12:00:00') + n * 86400000));
  const fechaCorta = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
  const urlSegura = (u, manual) => /^https?:\/\//i.test(u || '') && (manual || !/instagram\.com|facebook\.com/i.test(u)) ? u : null;
  const fmtKm = (k) => (k < 10 ? k.toFixed(1).replace('.', ',') : Math.round(k)) + ' km';
  const kmCorto = (k) => k < 0.95 ? Math.max(10, Math.round(k * 100) * 10) + ' m' : fmtKm(k); // andando por un pueblo importan los metros
  const RECTA = ' en línea recta';
  const chipKm = (p) => p.km == null ? '' : `<span class="km">${origen() === CASA ? '🏡' : '📍'} ${kmCorto(p.km)}${p.recta ? `<small>${RECTA}</small>` : ''}</span>`;
  const hhmm = (iso) => iso ? iso.slice(11, 16) : '';
  const hora = (d) => d ? d.toTimeString().slice(0, 5) : '—';
  const mesActual = () => new Date().getMonth() + 1;

  function nombreDia(iso) {
    const hoy = hoyISO();
    if (iso === hoy) return 'Hoy';
    if (iso === masDias(hoy, 1)) return 'Mañana';
    return new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  const diaSemanaCorto = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });

  function finDeFinde() {
    const dia = new Date().getDay();
    return masDias(hoyISO(), dia === 0 ? 0 : 7 - dia);
  }

  async function cargarJSON(ruta) {
    try {
      const r = await fetch(ruta, { cache: 'no-cache' });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  // Generador aleatorio con semilla (para que «Otras 3 ideas» cambie de verdad)
  function azar(semilla) {
    let a = semilla >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- horario de OpenStreetMap: ¿abierto ahora? (formatos sencillos) ----------
  const DIAS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  // Franjas [inicio, fin] en minutos de un día de la semana; si cruza la medianoche, fin pasa de 1440.
  // [] = ese día cierra; null = no se sabe.
  function franjasDia(oh, dia) {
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
      if (/off|closed/i.test(horas)) { resultado = []; continue; }
      const franjas = [...horas.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)];
      if (!franjas.length) return null;
      resultado = franjas.map((f) => {
        const ini = +f[1] * 60 + +f[2]; let fin = +f[3] * 60 + +f[4]; if (fin <= ini) fin += 1440;
        return [ini, fin];
      });
    }
    return resultado === null && /^(?:(?:Mo|Tu|We|Th|Fr|Sa|Su)[-,]?)+\s/.test(oh) ? [] : resultado;
  }
  function abiertoAhora(oh) {
    if (!oh) return null;
    if (/24\/7/.test(oh)) return true;
    const ahora = new Date(), dia = ahora.getDay(), min = ahora.getHours() * 60 + ahora.getMinutes();
    // De madrugada puede seguir abierto lo que abrió ayer (p. ej. 22:00-04:00)
    const ayer = franjasDia(oh, (dia + 6) % 7), hoy = franjasDia(oh, dia);
    if (ayer && ayer.some(([, fin]) => min + 1440 < fin)) return true;
    return hoy && hoy.some(([ini, fin]) => min >= ini && min < fin);
  }

  // ---------- sol, luna y Vía Láctea (cálculo astronómico sencillo, en el móvil) ----------
  const RAD = Math.PI / 180, DIA_MS = 864e5, J1970 = 2440588, J2000 = 2451545, OBL = RAD * 23.4397;
  const aDias = (fecha) => fecha.valueOf() / DIA_MS - 0.5 + J1970 - J2000;
  const ascRecta = (l, b) => Math.atan2(Math.sin(l) * Math.cos(OBL) - Math.tan(b) * Math.sin(OBL), Math.cos(l));
  const declinacion = (l, b) => Math.asin(Math.sin(b) * Math.cos(OBL) + Math.cos(b) * Math.sin(OBL) * Math.sin(l));
  const tiempoSideral = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;
  function coordSol(d) {
    const M = RAD * (357.5291 + 0.98560028 * d);
    const L = M + RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + RAD * 102.9372 + Math.PI;
    return { dec: declinacion(L, 0), ra: ascRecta(L, 0) };
  }
  function coordLuna(d) {
    const L = RAD * (218.316 + 13.176396 * d), M = RAD * (134.963 + 13.064993 * d), F = RAD * (93.272 + 13.229350 * d);
    const l = L + RAD * 6.289 * Math.sin(M), b = RAD * 5.128 * Math.sin(F);
    return { ra: ascRecta(l, b), dec: declinacion(l, b), dist: 385001 - 20905 * Math.cos(M) };
  }
  function altura(fecha, c) {
    const lw = RAD * -CASA.lon, phi = RAD * CASA.lat, d = aDias(fecha);
    const H = tiempoSideral(d, lw) - c.ra;
    return Math.asin(Math.sin(phi) * Math.sin(c.dec) + Math.cos(phi) * Math.cos(c.dec) * Math.cos(H)) / RAD;
  }
  const alturaSol = (f) => altura(f, coordSol(aDias(f)));
  const alturaLuna = (f) => altura(f, coordLuna(aDias(f)));
  // Centro galáctico (Sagitario): AR 17h45m, Dec −29°
  const alturaViaLactea = (f) => altura(f, { ra: RAD * 266.4, dec: RAD * -29.0 });

  function iluminacionLuna(fecha) {
    const d = aDias(fecha), s = coordSol(d), m = coordLuna(d), sdist = 149598000;
    const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
    const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi));
    const ang = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    return { fraccion: (1 + Math.cos(inc)) / 2, fase: 0.5 + 0.5 * inc * (ang < 0 ? -1 : 1) / Math.PI };
  }
  function nombreFase(f, ilum) {
    const crece = f < 0.5;
    if (ilum == null) ilum = (1 - Math.cos(2 * Math.PI * f)) / 2;
    if (ilum < 0.03) return ['🌑', 'Luna nueva'];
    if (ilum > 0.97) return ['🌕', 'Luna llena'];
    if (ilum < 0.4) return crece ? ['🌒', 'Creciente'] : ['🌘', 'Menguante'];
    if (ilum <= 0.6) return crece ? ['🌓', 'Cuarto creciente'] : ['🌗', 'Cuarto menguante'];
    return crece ? ['🌔', 'Gibosa creciente'] : ['🌖', 'Gibosa menguante'];
  }
  // Momentos del día en que una altura cruza un umbral (barrido cada 4 minutos)
  function cruces(funcAltura, isoDia, umbral) {
    const ini = new Date(isoDia + 'T00:00:00'), sube = [], baja = [];
    let prev = funcAltura(ini);
    for (let m = 4; m <= 1440; m += 4) {
      const t = new Date(ini.getTime() + m * 60000), a = funcAltura(t);
      if (prev < umbral && a >= umbral) sube.push(new Date(t.getTime() - 4 * 60000 * (a - umbral) / (a - prev)));
      if (prev >= umbral && a < umbral) baja.push(new Date(t.getTime() - 4 * 60000 * (umbral - a) / (prev - a)));
      prev = a;
    }
    return { sube: sube[0] || null, baja: baja[0] || null };
  }
  function luzDelDia(iso) {
    const sol = cruces(alturaSol, iso, -0.833), dorada = cruces(alturaSol, iso, 6), azul = cruces(alturaSol, iso, -4), civil = cruces(alturaSol, iso, -6);
    return {
      amanecer: sol.sube, atardecer: sol.baja,
      doradaMan: [azul.sube, dorada.sube], doradaTar: [dorada.baja, azul.baja],
      azulMan: [civil.sube, azul.sube], azulTar: [azul.baja, civil.baja]
    };
  }

  // ---------- mapa (se crea al abrir la primera sección) ----------
  let mapa = null, circulo = null, capa = null, marcaYo = null;
  const marcadores = new Map();
  function prepararMapa() {
    if (mapa) { mapa.invalidateSize(); return; }
    mapa = L.map('mapa', { zoomControl: false, attributionControl: true }).setView([CASA.lat, CASA.lon], 10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(mapa);
    const iconoCasa = L.divIcon({
      className: '', iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<div style="width:30px;height:30px;border-radius:50%;background:#2f6b3a;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:15px">🏡</div>'
    });
    L.marker([CASA.lat, CASA.lon], { icon: iconoCasa, zIndexOffset: 1000 }).addTo(mapa).bindPopup('<b>' + CASA.nombre + '</b><br>Almonaster la Real');
    capa = L.layerGroup().addTo(mapa);
  }

  function dibujarRadio(ajustar, puntos) {
    if (circulo) { circulo.remove(); circulo = null; }
    if (marcaYo) { marcaYo.remove(); marcaYo = null; }
    const o = origen(), sinRadio = lejosDeTodo() || ['escapadas', 'ahora', 'hechos', 'buscar', 'grupo'].includes(estado.vista) || !!estado.pueblo;
    if (o !== CASA) marcaYo = L.marker([o.lat, o.lon], { zIndexOffset: 1100, icon: L.divIcon({ className: '', iconSize: [20, 20], iconAnchor: [10, 10], html: '<div class="pin-yo"></div>' }) }).addTo(mapa).bindPopup('<b>Estás aquí</b>');
    if (!sinRadio) circulo = L.circle([o.lat, o.lon], { radius: estado.km * 1000, color: '#2f6b3a', weight: 2, fill: true, fillOpacity: 0.04, interactive: false }).addTo(mapa);
    if (!ajustar) return;
    if (estado.pueblo) {
      // Dentro de un pueblo: el mapa se acerca a sus calles y a lo que tiene al lado
      if (puntos && puntos.length) mapa.fitBounds(L.latLngBounds(puntos.map((x) => [x.p.lat, x.p.lon])), { padding: [24, 24], maxZoom: 15 });
      return;
    }
    if (sinRadio && puntos && puntos.length) {
      const b = L.latLngBounds([[o.lat, o.lon]].concat(puntos.filter((x) => x.p.lat != null).slice(0, lejosDeTodo() ? 30 : undefined).map((x) => [x.p.lat, x.p.lon])));
      mapa.fitBounds(b, { padding: [24, 24], maxZoom: 12 });
    } else if (circulo) mapa.fitBounds(circulo.getBounds(), { padding: [6, 6] });
  }

  // ---------- tiempo (Open-Meteo, en el móvil) ----------
  const WMO = (c) => c === 0 ? ['☀️', 'Despejado'] : c <= 2 ? ['🌤️', 'Poco nuboso'] : c === 3 ? ['☁️', 'Nublado']
    : c <= 48 ? ['🌫️', 'Niebla'] : c <= 57 ? ['🌦️', 'Llovizna'] : c <= 67 ? ['🌧️', 'Lluvia'] : c <= 77 ? ['🌨️', 'Nieve']
    : c <= 82 ? ['🌦️', 'Chubascos'] : c <= 86 ? ['🌨️', 'Nieve'] : ['⛈️', 'Tormenta'];

  async function cargarTiempo() {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${CASA.lat}&longitude=${CASA.lon}` +
      '&current=temperature_2m,weather_code,cloud_cover,is_day' +
      '&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,cloud_cover,weather_code,precipitation_probability,visibility' +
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
    pintar(false);
  }

  function idxHora(fechaHora) {
    const d = estado.tiempo; if (!d) return -1;
    const clave = isoLocal(fechaHora) + 'T' + String(fechaHora.getHours()).padStart(2, '0') + ':00';
    return d.hourly.time.indexOf(clave);
  }
  const datoHora = (campo, fecha) => { const i = idxHora(fecha); return i >= 0 && estado.tiempo.hourly[campo] ? estado.tiempo.hourly[campo][i] : null; };

  // Situación de ahora: lluvia, nubes, temperatura, luz
  function situacionHoy() {
    const d = estado.tiempo, ahora = new Date(), hoy = hoyISO(), luz = luzDelDia(hoy);
    const s = { ahora, luz, amanecer: luz.amanecer, atardecer: luz.atardecer, temp: null, max: null, lluvioso: false, nubesAhora: null, nubesAtardecer: null, lluviaAyer: 0, nieblaHoy: false };
    if (!d) return s;
    const i = d.daily.time.indexOf(hoy);
    const iH = idxHora(ahora);
    const prob = iH >= 0 ? Math.max(...d.hourly.precipitation_probability.slice(iH, iH + 3).map((x) => x || 0)) : 0;
    s.temp = d.current.temperature_2m;
    s.max = d.daily.temperature_2m_max[i];
    s.lluvioso = d.current.weather_code >= 51 || prob >= 60;
    s.nubesAhora = d.current.cloud_cover;
    s.nubesAtardecer = luz.atardecer ? datoHora('cloud_cover', luz.atardecer) : null;
    s.lluviaAyer = i > 0 ? d.daily.precipitation_sum[i - 1] : 0;
    s.nieblaHoy = iH >= 0 && d.hourly.weather_code.slice(Math.max(0, iH - 2), iH + 3).some((c) => c === 45 || c === 48);
    return s;
  }

  // ---------- datos ----------
  // Km por carretera (carreteras.js, calculados aquí mismo). Donde no llega el mapa de carreteras, línea recta y marcado: p.recta
  let medidor = { o: null, por: null };
  function conDist(p) {
    if (p.lat == null || p.lon == null) return Object.assign(p, { km: null, radio: null, recta: false });
    const o = origen(), C = window.PACarreteras;
    if (medidor.o !== o || (!medidor.por && C && C.lista())) medidor = { o, por: C && C.lista() ? C.desde(o) : null };
    const k = medidor.por ? medidor.por(p) : null;
    // radio: en línea recta, para el círculo de 30/40/50 km (por carretera se quedarían fuera casi la mitad de los sitios)
    const radio = distancia(o, p);
    return Object.assign(p, { radio, km: k == null ? radio : k, recta: k == null });
  }
  function recalcularKm() {
    [estado.siempre, estado.eventos, estado.especiales, estado.anuales, estado.destinos, estado.escapadas, estado.nucleos, estado.grupos, estado.salidas, estado.vets || []].forEach((l) => l.forEach(conDist));
    if (estado.vets) estado.vets.sort(porKm);
  }

  async function cargarDatos() {
    const carreteras = window.PACarreteras ? window.PACarreteras.cargar() : Promise.resolve(false);
    let aTiempo = false;
    carreteras.then((ok) => { if (ok && estado.listo && !aTiempo) { recalcularKm(); estado.ultimasIdeas = null; pintar(false); } });
    const [s, e, m, mu, t, de, es, gr, sg, pu] = await Promise.all([
      cargarJSON('datos/siempre.json'), cargarJSON('datos/eventos.json'), cargarJSON('datos/manual.json'),
      cargarJSON('datos/municipios.json'), cargarJSON('datos/temporada.json'), cargarJSON('datos/destinos.json'),
      cargarJSON('datos/escapadas.json'), cargarJSON('datos/grupos.json'), cargarJSON('datos/salidas_grupo.json'), cargarJSON('datos/pueblos.json'),
      // Con mala cobertura no se espera a las carreteras: se empieza en línea recta y se corrige al llegar
      Promise.race([carreteras, new Promise((ok) => setTimeout(ok, 3000))])
    ]);
    cargarJSON('datos/palabras_clave.json').then((pc) => { prepararPalabras(pc); pintar(false); });
    estado.pueblos = ((mu && mu.municipios) || []).filter((x) => x.tipo !== 'hamlet');

    estado.siempre = ((s && s.planes) || []).concat(((m && m.planes) || []).map((p, i) => Object.assign({
      id: 'manual-p' + i, categoria: 'visitar', tipo: 'Añadido a mano', fuente: 'Añadido a mano', manual: true
    }, p, { manual: true }))).filter((p) => p.lat != null).map(conDist);

    const hoy = hoyISO();
    estado.grupos = ((gr && gr.grupos) || []).map(conDist);
    estado.salidas = ((sg && sg.salidas) || []).filter((x) => x.inicio.slice(0, 10) >= hoy).map(conDist);
    estado.eventos = ((e && e.eventos) || []).concat(estado.salidas, ((m && m.eventos) || []).map((p, i) => Object.assign({
      id: 'manual-e' + i, fuente: 'Añadido a mano'
    }, p, { manual: true }))).filter((ev) => ev.inicio && (ev.fin || ev.inicio).slice(0, 10) >= hoy).map(conDist)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));
    estado.especiales = ((e && e.especiales) || []).filter((ev) => ev.inicio && (ev.fin || ev.inicio).slice(0, 10) >= hoy).map(conDist);
    estado.anuales = ((e && e.anuales) || []).map(conDist);
    estado.temporada = (t && t.temporada) || [];
    estado.destinos = ((de && de.destinos) || []).map(conDist);
    estado.escapadas = ((es && es.lugares) || []).map(conDist);
    estado.nucleos = ((pu && pu.lugares) || []).map((x) => Object.assign(x, { etiquetas: ['pueblos'] })).map(conDist);
    juntarPueblos();
    estado.actualizado = { pueblos: pu && pu.actualizado, grupo: sg && sg.actualizado, siempre: s && s.actualizado, hoy: e && e.actualizado, escapadas: es && es.actualizado, temporada: t && t.actualizado };
    aTiempo = !!(window.PACarreteras && window.PACarreteras.lista());
    estado.listo = true;
    pintar(false);
  }

  async function cargarVets() {
    if (estado.vets) return;
    const d = await cargarJSON('datos/veterinarios.json');
    estado.vets = ((d && d.veterinarios) || []).map(conDist).sort(porKm);
    estado.vets.actualizado = d && d.actualizado;
    if (estado.vista === 'perro' || (estado.vista === 'buscar' && estado.q)) pintar(false);
  }

  // ---------- filtros comunes ----------
  const dentro = (p) => p.radio == null || p.radio <= limite();
  const cerca = (filtro) => estado.siempre.filter((p) => p.radio <= limite() && filtro(p)).sort(porKm);
  const temporadaDelMes = (mes, seccion) => estado.temporada.filter((t) => t.meses.includes(mes) && (!seccion || (t.secciones || []).includes(seccion)));

  function eventosHoy() {
    const hoy = hoyISO(), fin = finDeFinde();
    const proximos = [], masAdelante = [];
    estado.eventos.filter(dentro).forEach((ev) => { (ev.inicio.slice(0, 10) <= fin ? proximos : masAdelante).push(ev); });
    return { proximos, masAdelante, hoy, fin };
  }

  // ---------- enlaces y tarjetas ----------
  const enlaceLlegar = (p) => p.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}` : null;
  const enlace = (url, txt) => `<a href="${esc(url)}" target="_blank" rel="noopener">${txt}</a>`;
  const llamar = (tel, txt) => `<a href="tel:${esc(String(tel).split(/[;,]/)[0].replace(/[^\d+]/g, ''))}">${txt || 'Llamar'}</a>`;
  const buscarMaps = (q, zoom) => `https://www.google.com/maps/search/${encodeURIComponent(q)}/@${origen().lat.toFixed(3)},${origen().lon.toFixed(3)},${zoom || 11}z`;
  const buscarGoogle = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

  function pueblo(p) {
    if (p.localidad) return p.localidad;
    if (p.municipio) return p.municipio;
    let mejor = null, dm = Infinity;
    estado.pueblos.forEach((x) => { const d = distancia(x, p); if (d < dm) { dm = d; mejor = x; } });
    return mejor && dm < 15 ? mejor.nombre : '';
  }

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
    if (p.bloque) return accionesGrupo(p);
    const acc = [];
    if (p.lat != null) acc.push(enlace(enlaceGoogleMaps(p.nombre, p), ['comer', 'productor', 'copas'].includes(p.categoria) ? '⭐ Reseñas y fotos' : '📍 Google Maps'));
    const ll = enlaceLlegar(p); if (ll) acc.push(enlace(ll, '🚗 Cómo llegar'));
    const web = urlSegura(p.web || (p.manual && p.url), p.manual); if (web) acc.push(enlace(web, '🌐 Web'));
    if (p.telefono) acc.push(llamar(p.telefono, '📞 Llamar'));
    const wiki = enlaceWikipedia(p); if (wiki) acc.push(enlace(wiki, '📖 Wikipedia'));
    if (p.categoria === 'ruta' || p.tipo === 'Cumbre' || p.tipo === 'Cascada') {
      acc.push(enlace(buscarGoogle('site:wikiloc.com ' + p.nombre + ' ' + pueblo(p)), '🥾 Wikiloc'));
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

  // Botón «Lo hice» (capa privada de cada dispositivo, ver hechos.js)
  const botonHecho = (p) => window.PAHechos ? window.PAHechos.boton(p) : '';
  function buscarPlan(id) {
    for (const l of [estado.siempre, estado.eventos, estado.especiales, estado.escapadas, estado.anuales, estado.destinos, estado.nucleos, estado.grupos]) {
      const p = l.find((x) => x.id === id); if (p) return p;
    }
    return null;
  }

  // Miniatura: la foto (se abre en grande al tocarla) o, si no hay, el icono de su palabra clave
  const ICONO_CAT = { visitar: '📍', comer: '🍽️', ruta: '🥾', museo: '🏛️', naturaleza: '🌳', agua: '💧', productor: '🧺', copas: '🍸' };
  const GENERICAS = new Set(['gratis', 'con-perro', 'con-ninos', 'fotografia', 'lluvia', 'atardecer', 'patrimonio', 'portugal', 'escapada', 'terraza', 'tradiciones']);
  function iconoDe(x) {
    const et = (x.etiquetas || []).filter((e) => PALABRA[e]);
    const e = et.find((k) => !GENERICAS.has(k)) || et[0];
    return e ? PALABRA[e].icono : x.titulo ? '🎉' : ICONO_CAT[x.categoria] || '📍';
  }
  function miniatura(x) {
    const ico = `<span class="mini-ico">${x.icono && !x.foto ? esc(x.icono) : iconoDe(x)}</span>`;
    const f = x.foto;
    if (!f || !/^https:\/\//.test(f.mini || '')) return `<span class="mini" aria-hidden="true">${ico}</span>`;
    return `<a class="mini" href="${esc(f.grande)}" target="_blank" rel="noopener" aria-label="Ver la foto en grande">${ico}` +
      `<img src="${esc(f.mini)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()"></a>`;
  }
  const creditoFoto = (x) => x.foto && x.foto.credito ? ` · Foto: ${esc(x.foto.credito)}` : '';
  const textoFuente = (p) => urlSegura(p.fuente_url, p.manual) ? enlace(p.fuente_url, esc(p.fuente)) : esc(p.fuente || '');

  function tarjetaSiempre(p, extra) {
    extra = extra || {};
    const color = extra.color || COLORES[p.categoria] || COLORES.visitar;
    const det = [];
    if (extra.nota) det.push(extra.nota);
    if (p.descripcion) det.push(esc(p.descripcion));
    const ab = abiertoAhora(p.horario);
    if (extra.horario) det.push(extra.horario);
    else if (p.horario) det.push((ab === true ? '<b class="abierto">Abierto ahora</b> · ' : ab === false ? '<b class="cerrado">Cerrado ahora</b> · ' : '') + '🕒 ' + esc(p.horario));
    if (p.cocina) det.push('🍽️ ' + esc(p.cocina.replace(/;/g, ', ').replace(/_/g, ' ')));
    if (p.distancia_ruta) det.push('🥾 ' + esc(p.distancia_ruta) + (/km/i.test(p.distancia_ruta) ? '' : ' km'));
    if (p.altura) det.push('⛰️ ' + esc(p.altura) + ' m');
    if (p.perros === 'si') det.push('🐾 Admite perros');
    else if (p.perros === 'atado') det.push('🐾 Admite perros atados');
    else if (p.perros === 'no') det.push('🚫 No admite perros');
    if (p.terraza && p.categoria === 'comer') det.push('☀️ Con terraza');
    if (p.de_pago === true) det.push('🎟️ De pago');
    else if (p.de_pago === false) det.push('🆓 Gratis');
    if (p.telefono) det.push('📞 ' + esc(p.telefono.split(/[;,]/)[0]));
    const acc = accionesPlan(p);
    return `<article class="plan" data-id="${esc(p.id)}" style="--c:${color}">
      ${extra.porque ? `<div class="porque">${extra.porque}</div>` : ''}
      ${miniatura(p)}
      <div class="fila"><h3>${esc(p.nombre)}</h3>${chipKm(p)}</div>
      <div class="meta">${esc(p.tipo || '')}${p.localidad ? ' · ' + esc(p.localidad) : ''}${p.copas === 'por_confirmar' ? ' · ⚠️ sin confirmar' : ''}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      ${botonHecho(p)}
      <div class="fuente">Fuente: ${textoFuente(p)} · verificado ${fechaCorta(p.verificado)}${extra.fuente || ''}${creditoFoto(p)}</div>
    </article>`;
  }

  function tarjetaEvento(ev, color, porque) {
    const dia = ev.inicio.slice(0, 10), hoy = hoyISO();
    const h = ev.todo_el_dia || ev.inicio.length < 11 ? 'Todo el día' : ev.inicio.slice(11, 16) + (ev.fin && ev.fin.length > 10 && ev.fin.slice(0, 10) === dia ? '–' + ev.fin.slice(11, 16) : '');
    const varios = ev.fin && ev.fin.slice(0, 10) !== dia ? ` · hasta el ${fechaCorta(ev.fin)}` : '';
    const p = estado.pronostico[dia < hoy ? hoy : dia];
    const pron = p ? `<span class="pron">${p.icono} ${p.min}°/${p.max}°${p.lluvia != null && p.lluvia >= 30 ? ' · 💧' + p.lluvia + '%' : ''}</span>` : '';
    const acc = accionesEvento(ev);
    return `<article class="plan" data-id="${esc(ev.id)}" style="--c:${color || COLORES.evento}">
      ${porque ? `<div class="porque">${porque}</div>` : ''}
      ${miniatura(ev)}
      <div class="fila"><h3>${esc(ev.titulo)}</h3>${chipKm(ev)}</div>
      <div class="fila"><div class="meta">${color ? esc(nombreDia(dia < hoy ? hoy : dia)) + ' · ' : ''}${esc(h)}${varios}${ev.municipio ? ' · ' + esc(ev.municipio) : ''}</div>${pron}</div>
      ${ev.lugar && ev.lugar !== ev.municipio ? `<div class="meta">📍 ${esc(ev.lugar)}</div>` : ''}
      ${ev.descripcion ? `<div class="detalle">${esc(ev.descripcion)}</div>` : ''}
      ${ev.por_que ? `<div class="detalle">✨ <b>${esc(ev.por_que)}</b></div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      ${botonHecho(ev)}
      <div class="fuente">Fuente: ${textoFuente(ev)} · verificado ${fechaCorta(ev.verificado)}${creditoFoto(ev)}</div>
    </article>`;
  }

  // Tarjeta de temporada (sin lugar fijo)
  function rangoMeses(meses) {
    if (meses.length === 12) return 'Todo el año';
    const n = (m) => MESES[m - 1].slice(0, 3);
    return meses.length === 1 ? MESES[meses[0] - 1] : `${n(meses[0])}–${n(meses[meses.length - 1])}`;
  }
  function tarjetaTemporada(t) {
    const acc = [];
    if (t.buscar) acc.push(enlace(buscarGoogle(t.buscar + ' ' + new Date().getFullYear()), '🔎 Buscar fechas y sitios'));
    return `<article class="plan" style="--c:${COLORES.visitar}">
      ${miniatura(t)}
      <div class="fila"><h3>${t.foto ? esc(t.icono || '') + ' ' : ''}${esc(t.titulo)}</h3><span class="pron">${esc(rangoMeses(t.meses))}</span></div>
      <div class="meta">${esc(t.tipo || '')}</div>
      <div class="detalle">${esc(t.texto)}${t.consejo ? `<br>💡 ${esc(t.consejo)}` : ''}</div>
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      <div class="fuente">Fuente: ${textoFuente(t)} · verificado ${fechaCorta(t.verificado)}${creditoFoto(t)}</div>
    </article>`;
  }
  function tarjetaAnual(a) {
    const acc = accionesEvento(a);
    return `<article class="plan" data-id="${esc(a.id)}" style="--c:${COLORES.evento}">
      ${miniatura(a)}
      <div class="fila"><h3>🎉 ${esc(a.titulo)}</h3>${chipKm(a)}</div>
      <div class="meta">Cada año en ${esc(a.mes)}${a.municipio ? ' · ' + esc(a.municipio) : ''}${a.proxima_aprox ? ' · próxima hacia el ' + fechaCorta(a.proxima_aprox) : ''}</div>
      ${a.descripcion ? `<div class="detalle">${esc(a.descripcion)}</div>` : ''}
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      ${botonHecho(a)}
      <div class="fuente">Fuente: ${textoFuente(a)} · verificado ${fechaCorta(a.verificado)}${creditoFoto(a)}</div>
    </article>`;
  }

  function tarjetaDestino(d) {
    const acc = [enlace(enlaceGoogleMaps(d.nombre.split(' y ')[0], d), '📍 Google Maps'), enlace(enlaceLlegar(d), '🚗 Cómo llegar')];
    return `<article class="plan" data-id="${esc(d.id)}" style="--c:${COLORES.especial}">
      ${miniatura(d)}
      <div class="fila"><h3>${d.pais === 'PT' ? '🇵🇹' : '🇪🇸'} ${esc(d.nombre)}</h3>${chipKm(d)}</div>
      <div class="detalle">${esc(d.texto)}</div>
      <div class="acciones">${acc.join('')}</div>
      ${botonHecho(d)}
      <div class="fuente">Fuente: ${textoFuente(d)} · verificado ${fechaCorta(d.verificado)}${creditoFoto(d)}</div>
    </article>`;
  }

  function listaPorDias(lista, desde) {
    let html = '', diaActual = '';
    const diaDe = (ev) => ev.inicio.slice(0, 10) < desde ? desde : ev.inicio.slice(0, 10);
    // Dentro de cada día, primero lo más cercano
    lista.slice().sort((a, b) => diaDe(a).localeCompare(diaDe(b)) || porKm(a, b)).forEach((ev) => {
      const d = diaDe(ev);
      if (d !== diaActual) { diaActual = d; html += `<div class="dia">${esc(nombreDia(d))}</div>`; }
      html += tarjetaEvento(ev);
    });
    return html;
  }

  // Ayuda para pintar un bloque de planes y apuntarlos al mapa
  function bloque(titulo, lista, puntos, opciones) {
    opciones = opciones || {};
    if (!lista.length) return '';
    lista.forEach((p) => puntos.push({ p, color: opciones.color || COLORES[p.categoria] || COLORES.visitar, sub: p.tipo }));
    const html = lista.map((p) => tarjetaSiempre(p, opciones)).join('');
    if (opciones.plegado) return `<details class="despues"><summary>${esc(titulo)} (${lista.length})</summary>${html}</details>`;
    return (titulo ? `<div class="dia">${esc(titulo)}</div>` : '') + html;
  }

  // =====================================================================
  //  ¿QUÉ HAGO AHORA?  3 ideas según la hora, el tiempo, lo abierto y el día
  // =====================================================================
  function ideasAhora() {
    const s = situacionHoy(), ahora = s.ahora, h = ahora.getHours() + ahora.getMinutes() / 60, mes = mesActual();
    const hoy = hoyISO();
    const minAtardecer = s.atardecer ? (s.atardecer - ahora) / 60000 : null;
    const deNoche = s.amanecer && s.atardecer ? (ahora < s.amanecer || ahora > new Date(s.atardecer.getTime() + 40 * 60000)) : (h < 8 || h > 20);
    const madrugada = h < 6.5;
    const calor = (s.temp != null && s.temp >= 30) || (s.max != null && s.max >= 33 && h >= 12 && h < 19);
    const despejado = s.nubesAhora != null ? s.nubesAhora < 35 : true;
    const rnd = azar(estado.semilla * 7919 + Number(hoy.replace(/-/g, '')));
    const abiertoOk = (p) => abiertoAhora(p.horario) !== false;
    const base = estado.siempre.filter((p) => p.radio <= Math.max(limite(), 30) && !estado.vistosAhora.has(p.id)).sort(porKm);
    const de = (f) => base.filter((p) => f(p) && abiertoOk(p));

    const fmt = (d) => hora(d);
    const tipos = [];
    const add = (clave, peso, lista, porque) => { if (lista.length && peso > 0) tipos.push({ clave, peso: peso + rnd() * 25, lista, porque }); };

    // Eventos de hoy que aún no han pasado
    const evs = estado.eventos.filter((ev) => {
      if (!dentro(ev) || estado.vistosAhora.has(ev.id)) return false;
      const ini = ev.inicio.slice(0, 10), fin = (ev.fin || ev.inicio).slice(0, 10);
      if (ini > hoy || fin < hoy) return false;
      if (ev.inicio.length > 10 && ini === hoy) { const hi = +ev.inicio.slice(11, 13) + +ev.inicio.slice(14, 16) / 60; return hi >= h - 1.5; }
      return true;
    });
    add('evento', 120, evs, '📅 Pasa hoy');

    const comerAhora = (h >= 12.5 && h < 16) || (h >= 20 && h < 23.5);
    const restaurantes = de((p) => p.categoria === 'comer' && /Restaurante|Terraza/.test(p.tipo));
    add('comer', comerAhora ? 90 : 0, restaurantes.sort((a, b) => (abiertoAhora(b.horario) === true) - (abiertoAhora(a.horario) === true)),
      h < 17 ? '🍽️ Es hora de comer' : '🍽️ Es hora de cenar');
    add('cafe', h >= 8 && h < 12 || h >= 16.5 && h < 19.5 ? 35 : 0, de((p) => p.tipo === 'Cafetería'), '☕ Para un café');

    const techo = de((p) => p.categoria === 'museo' || /Cueva|Monasterio|Templo|Mina|Galería/.test(p.tipo));
    add('techo', !deNoche && (s.lluvioso || calor) ? 95 : !deNoche ? 30 : 0, techo, s.lluvioso ? '☔ Llueve: bajo techo' : calor ? '🌡️ Hace calor: a la sombra' : '🏛️ Para visitar');

    const andar = de((p) => p.categoria === 'ruta' || ['Cascada', 'Espacio natural', 'Cumbre'].includes(p.tipo));
    const quedaLuz = minAtardecer == null || minAtardecer > 150;
    add('ruta', !deNoche && !s.lluvioso && !calor && quedaLuz ? (h < 12 ? 75 : 55) : 0, andar, h < 12 ? '🥾 Buena hora para andar' : '🥾 Aún quedan horas de luz');

    const visitar = de((p) => ['Castillo', 'Fortaleza', 'Ruinas', 'Yacimiento arqueológico', 'Monumento', 'Puerta histórica', 'Torre', 'Dolmen', 'Monasterio', 'Palacio'].includes(p.tipo));
    add('visitar', !deNoche && !s.lluvioso ? 50 : 0, visitar, '🏰 Para ver hoy');

    const miradores = de((p) => ['Mirador', 'Cumbre', 'Castillo'].includes(p.tipo));
    const nubesOk = s.nubesAtardecer == null || s.nubesAtardecer < 85;
    add('atardecer', minAtardecer != null && minAtardecer > 0 && minAtardecer < 180 && nubesOk && !s.lluvioso ? 100 : 0, miradores,
      `🌅 Atardecer a las ${fmt(s.atardecer)}`);

    const agua = de((p) => p.categoria === 'agua' && !/Embalse|Lago|Río/.test(p.tipo));
    add('agua', !deNoche && mes >= 6 && mes <= 9 && (s.temp == null || s.temp >= 25) ? 95 : 0, agua, '🏊 Día de baño');

    const ilum = iluminacionLuna(ahora).fraccion;
    const estrellas = de((p) => ['Mirador', 'Cumbre'].includes(p.tipo));
    add('estrellas', deNoche && despejado && !s.lluvioso && (h >= 19 || h < 5) ? (ilum < 0.5 ? 90 : 45) : 0, estrellas,
      ilum < 0.5 ? '✨ Noche despejada: a ver estrellas' : '🌕 Noche clara: paseo con luna');

    const bares = de((p) => /Bar|Pub|Terraza/.test(p.tipo));
    add('bar', deNoche && h >= 19 && h < 24 || (h < 1.5) ? 70 : 0, bares, '🍷 Para tomar algo');

    // De madrugada o muy tarde: ideas para mañana temprano
    if (madrugada || h >= 23) {
      add('mananaruta', 60, andar, '🌄 Para mañana temprano');
      add('mananavisita', 50, visitar, '🌄 Para mañana');
    }
    // Siempre algo de reserva
    add('reserva-visita', 10, visitar.length ? visitar : techo, '🏰 Para ver');
    add('reserva-comer', 5, de((p) => p.categoria === 'comer'), '🍽️ Para comer o tomar algo');

    tipos.sort((a, b) => b.peso - a.peso);
    const elegidos = [], usados = new Set();
    for (const t of tipos) {
      if (elegidos.length >= 3) break;
      const grupo = t.clave.split('-')[0];
      if (usados.has(grupo)) continue;
      const libres = t.lista.filter((p) => !elegidos.some((e) => e.p.id === p.id));
      if (!libres.length) continue;
      // entre los más cercanos, uno al azar (así no siempre sale el mismo)
      const top = t.clave === 'evento' ? libres.slice(0, 3) : libres.slice(0, 8);
      const p = top[Math.floor(rnd() * top.length)];
      elegidos.push({ p, porque: t.porque, clave: t.clave });
      usados.add(grupo);
    }
    elegidos.sort((a, b) => porKm(a.p, b.p)); // las 3 ideas, de más cerca a más lejos
    return { s, elegidos };
  }

  function pintarAhora() {
    const { s, elegidos } = ideasAhora();
    const puntos = [];
    const ahora = s.ahora;
    const dia = ahora.toLocaleDateString('es-ES', { weekday: 'long' });
    const tiempoTxt = s.temp != null ? ` · ${WMO(estado.tiempo.current.weather_code)[0]} ${Math.round(s.temp)}°` : '';
    let html = `<p class="nota">Ahora: ${esc(dia)}, ${hora(ahora)}${tiempoTxt}${s.atardecer ? ` · el sol se pone a las ${hora(s.atardecer)}` : ''}</p>`;
    if (window.PANoche) html += window.PANoche.avisoAhora();
    if (!estado.listo) html += '<p class="vacio">Cargando planes…</p>';
    else if (!elegidos.length) html += '<p class="vacio">No encuentro nada ahora mismo. Prueba con 50 km o mira Explorar todo.</p>';
    elegidos.forEach(({ p, porque }, i) => {
      const color = ['#2f6b3a', '#c8901a', '#2f7fa8'][i];
      if (p.titulo) { html += tarjetaEvento(p, COLORES.evento, porque); puntos.push({ p, color: COLORES.evento, sub: porque }); }
      else { html += tarjetaSiempre(p, { porque, color }); puntos.push({ p, color, sub: porque }); }
    });
    if (elegidos.length) html += '<button class="otra" id="otra">🔄 Otras 3 ideas</button>';
    html += '<p class="nota">Las ideas cambian con la hora, el tiempo y lo que está abierto. Si un sitio no tiene horario publicado, llama antes de ir.</p>';
    $('#lista').innerHTML = html;
    estado.ultimasIdeas = elegidos.map((e) => e.p.id);
    estado.ideasCompletas = estado.listo && !!estado.tiempo;
    return puntos;
  }

  // =====================================================================
  //  HOY Y FINDE
  // =====================================================================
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
    if (estado.especiales.length) {
      html += '<h2 class="seccion">✨ Merece el viaje</h2><p class="nota">Algo especial a menos de 100 km, aunque quede fuera de tu radio.</p>';
      html += estado.especiales.slice().sort(porKm).map((ev) => tarjetaEvento(ev, COLORES.especial)).join('');
      estado.especiales.forEach((ev) => puntos.push({ p: ev, color: COLORES.especial, sub: '✨ Merece el viaje' }));
    }
    // Esta noche en el cielo (sección Noche)
    if (window.PANoche) html += window.PANoche.resumenHoy();
    // De temporada este mes (para que nunca esté vacío)
    const tem = temporadaDelMes(mesActual()).filter((t) => t.tipo !== 'Perro').slice(0, 3);
    if (tem.length) html += '<h2 class="seccion">🍂 De temporada</h2>' + tem.map(tarjetaTemporada).join('') + '<a class="mas" href="#temporada" style="text-align:center;text-decoration:none">Ver todo el calendario de temporada</a>';

    if (!proximos.length) {
      const lluvia = s.lluvioso;
      html += `<h2 class="seccion">Planes para hoy${lluvia ? ' (con lluvia)' : ''}</h2>`;
      html += lluvia
        ? bloque('Bajo techo', cerca((p) => (p.categoria === 'museo' || /Cueva|Monasterio|Templo|Mina/.test(p.tipo)) && abiertoAhora(p.horario) !== false).slice(0, 4), puntos)
        : bloque('Para visitar', cerca((p) => ['Castillo', 'Fortaleza', 'Monasterio', 'Yacimiento arqueológico'].includes(p.tipo)).slice(0, 3), puntos) +
          bloque('Para andar', cerca((p) => p.categoria === 'ruta' || ['Mirador', 'Cascada'].includes(p.tipo)).slice(0, 3), puntos);
    }
    if (masAdelante.length) {
      html += `<details class="despues"><summary>Más adelante (${masAdelante.length})</summary>${listaPorDias(masAdelante, masDias(fin, 1))}</details>`;
    }
    html += `<a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir un plan que he visto</a>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  EXPLORAR TODO (antes «Siempre»)
  // =====================================================================
  const listaSiempre = () => cerca((p) => estado.cat === 'todo' || p.categoria === estado.cat);
  function pintarSiempre() {
    const lista = listaSiempre();
    $('#lista').innerHTML = !lista.length
      ? `<p class="vacio">${estado.listo ? 'Nada en esta categoría a esta distancia.' : 'Cargando planes…'}</p>`
      : lista.slice(0, estado.mostrados).map((p) => tarjetaSiempre(p)).join('') +
        (lista.length > estado.mostrados ? `<button class="mas" id="mas">Ver más (${lista.length - estado.mostrados})</button>` : '');
    return lista.map((p) => ({ p, color: COLORES[p.categoria] || COLORES.visitar, sub: p.tipo }));
  }

  // =====================================================================
  //  MODO FOTÓGRAFO
  // =====================================================================
  function orientacionGrados(o) {
    if (o == null) return null;
    const txt = String(o).trim().toUpperCase().split(/[-;]/)[0];
    const card = { N: 0, NNE: 22, NE: 45, ENE: 67, E: 90, ESE: 112, SE: 135, SSE: 157, S: 180, SSW: 202, SW: 225, WSW: 247, W: 270, WNW: 292, NW: 315, NNW: 337, O: 270, SO: 225, NO: 315 };
    if (txt in card) return card[txt];
    const n = parseFloat(txt); return isNaN(n) ? null : ((n % 360) + 360) % 360;
  }

  function nieblaAmanecer(isoDia) {
    const d = estado.tiempo; if (!d) return null;
    const am = luzDelDia(isoDia).amanecer; if (!am) return null;
    const horas = [-1, 0, 1].map((k) => new Date(am.getTime() + k * 3600000));
    const hum = horas.map((t) => datoHora('relative_humidity_2m', t)).filter((x) => x != null);
    const viento = horas.map((t) => datoHora('wind_speed_10m', t)).filter((x) => x != null);
    const codigos = horas.map((t) => datoHora('weather_code', t));
    const vis = horas.map((t) => datoHora('visibility', t)).filter((x) => x != null);
    if (!hum.length) return null;
    const hMax = Math.max(...hum), vMin = Math.min(...viento), visMin = vis.length ? Math.min(...vis) : 99999;
    let nivel = 'Baja', icono = '🟢';
    if (codigos.some((c) => c === 45 || c === 48) || visMin < 1000 || (hMax >= 97 && vMin < 7)) { nivel = 'Alta'; icono = '🔴'; }
    else if (hMax >= 92 && vMin < 10) { nivel = 'Media'; icono = '🟡'; }
    return { nivel, icono, amanecer: am, humedad: Math.round(hMax), viento: Math.round(vMin) };
  }

  function nochesEstrellas() {
    const out = [], hoy = hoyISO();
    for (let k = 0; k < 7; k++) {
      const dia = masDias(hoy, k);
      let oscurasDespejadas = 0, horasVL = [], horasConDato = 0;
      for (let hh = 21; hh <= 29; hh++) {
        const t = new Date(dia + 'T00:00:00'); t.setHours(hh, 0, 0, 0);
        const nubes = datoHora('cloud_cover', t);
        if (nubes != null) horasConDato++;
        const oscuro = alturaSol(t) < -18 && (alturaLuna(t) < 0 || iluminacionLuna(t).fraccion < 0.15);
        if (oscuro && (nubes == null || nubes < 25)) {
          oscurasDespejadas++;
          if (alturaViaLactea(t) > 10) horasVL.push(t);
        }
      }
      const il = iluminacionLuna(new Date(dia + 'T23:00:00'));
      const valor = oscurasDespejadas >= 4 ? ['⭐⭐⭐', 'Muy buena'] : oscurasDespejadas >= 2 ? ['⭐⭐', 'Buena'] : oscurasDespejadas >= 1 ? ['⭐', 'Regular'] : ['—', 'Mala'];
      out.push({
        dia, valor, luna: nombreFase(il.fase, il.fraccion), pct: Math.round(il.fraccion * 100), sinDato: horasConDato === 0,
        vl: horasVL.length ? `${hora(horasVL[0])}–${hora(new Date(horasVL[horasVL.length - 1].getTime() + 3600000))}` : null
      });
    }
    return out;
  }

  function consejoLuz(s) {
    if (s.nieblaHoy || (s.lluviaAyer >= 2 && (s.nubesAhora || 0) < 80)) return ['Niebla o humedad tras la lluvia: pueblos y castillos entre brumas y castañares con ambiente.', ['Castillo', 'Mirador', 'Fortaleza', 'Monasterio', 'Cumbre']];
    if (s.lluvioso) return ['Día de lluvia: reflejos en calles empedradas, fuentes y cascadas con caudal, y retratos con luz suave.', ['Fuente', 'Cascada', 'Puente histórico', 'Molino de agua', 'Monumento']];
    if (s.nubesAtardecer != null && s.nubesAtardecer >= 20 && s.nubesAtardecer <= 70) return ['Nubes sueltas a la hora de la puesta: buen cielo con color. Busca un mirador al oeste.', ['Mirador', 'Cumbre', 'Castillo']];
    if (s.nubesAtardecer != null && s.nubesAtardecer > 70) return ['Cielo cubierto: luz suave y sin sombras duras, ideal para bosque, agua y detalles.', ['Cascada', 'Fuente', 'Cueva', 'Puente histórico', 'Ruinas']];
    return ['Cielo limpio: luz dura a mediodía, mejor en la hora dorada. La Sierra tiene cielos muy oscuros para estrellas.', ['Mirador', 'Cumbre', 'Castillo', 'Ruinas']];
  }

  function pintarFoto() {
    const s = situacionHoy(), puntos = [], hoy = hoyISO();
    const luz = s.luz, il = iluminacionLuna(new Date()), [icoLuna, fase] = nombreFase(il.fase, il.fraccion);
    const luna = cruces(alturaLuna, hoy, 0.13), lunaMan = cruces(alturaLuna, masDias(hoy, 1), 0.13);
    const horaLuna = (a, b) => a ? hora(a) : b ? 'mañana ' + hora(b) : '—';
    const rango = (a) => `${hora(a[0])}–${hora(a[1])}`;
    let html = '<h2 class="seccion">Luz de hoy</h2><div class="datos-foto">' +
      `<div class="dato"><small>🌅 Hora dorada</small><b>${rango(luz.doradaTar)}</b><span>Mañana: ${rango(luz.doradaMan)}</span></div>` +
      `<div class="dato"><small>🌆 Hora azul</small><b>${rango(luz.azulTar)}</b><span>Mañana: ${rango(luz.azulMan)}</span></div>` +
      `<div class="dato"><small>☀️ Sol</small><b>${hora(luz.amanecer)} · ${hora(luz.atardecer)}</b><span>sale · se pone</span></div>` +
      `<div class="dato"><small>${icoLuna} Luna</small><b>${esc(fase)} · ${Math.round(il.fraccion * 100)}%</b><span>sale ${horaLuna(luna.sube, lunaMan.sube)} · se pone ${horaLuna(luna.baja, lunaMan.baja)}</span></div>` +
      '</div>';
    // Brújula: por dónde sale y se pone el sol, la luna y la Vía Láctea
    const B = window.PABrujula;
    if (B) {
      const vl = nochesEstrellas().find((x) => x.dia === hoy && x.vl);
      html += `<div class="fila-brujula">${B.botonSol()}${B.botonLuna('🧭 Dónde está la Luna')}${vl ? B.botonViaLactea(vl.vl, '🧭 Vía Láctea') : ''}</div>`;
    }

    // Niebla al amanecer (mañana, o hoy si aún no ha amanecido)
    const diaNiebla = luz.amanecer && new Date() < luz.amanecer ? hoy : masDias(hoy, 1);
    const n = nieblaAmanecer(diaNiebla);
    if (n) {
      html += `<div class="aviso${n.nivel === 'Alta' ? ' ok' : ''}">${n.icono} <b>Niebla al amanecer ${diaNiebla === hoy ? 'de hoy' : 'de mañana'}: ${n.nivel}</b>` +
        `<div class="meta">Amanece a las ${hora(n.amanecer)} · humedad ${n.humedad}% · viento ${n.viento} km/h. Es una estimación para la casa: en el fondo de los valles suele haber más niebla que arriba.</div></div>`;
    }
    const [txtLuz, tiposLuz] = consejoLuz(s);
    html += `<div class="aviso">📷 ${esc(txtLuz)}</div>`;

    // Noches para estrellas
    const noches = nochesEstrellas();
    html += '<h2 class="seccion">🌌 Noches para estrellas</h2><p class="nota">Cielo oscuro = sin sol, sin luna (o casi) y con pocas nubes entre las 21:00 y las 5:00.</p><table class="noches">' +
      noches.map((x) => `<tr><td>${esc(diaSemanaCorto(x.dia))}</td><td>${x.valor[0]} ${esc(x.valor[1])}${x.sinDato ? ' (sin previsión de nubes)' : ''}${x.vl ? `<br><small>🌌 Vía Láctea ${x.vl}</small>` : ''}</td><td>${x.luna[0]} ${x.pct}%</td></tr>`).join('') +
      '</table>' +
      '<a class="mas" href="#noche" style="text-align:center;text-decoration:none">🌙 Satélites, planetas y lluvias de estrellas en la sección Noche</a>';

    // Miradores por orientación
    const mir = cerca((p) => p.tipo === 'Mirador');
    const oeste = [], este = [], otros = [];
    mir.forEach((p) => {
      const g = orientacionGrados(p.orientacion);
      if (g == null) otros.push(p); else if (g >= 200 && g <= 340) oeste.push(p); else if (g >= 20 && g <= 160) este.push(p); else otros.push(p);
    });
    html += '<h2 class="seccion">Miradores</h2>';
    html += bloque('🌇 Para el atardecer (miran al oeste)', oeste.slice(0, 6), puntos, { color: COLORES.foto });
    html += bloque('🌄 Para el amanecer (miran al este)', este.slice(0, 6), puntos, { color: COLORES.foto });
    if (!oeste.length && !este.length) html += '<p class="nota">OpenStreetMap aún no indica hacia dónde mira cada mirador de la zona. Mira el mapa: los que dan a valles abiertos al oeste son los mejores para la puesta.</p>';
    html += bloque('Otros miradores', otros.slice(0, 20), puntos, { color: COLORES.foto, plegado: oeste.length + este.length > 0 });

    // Sitios que encajan con la luz de hoy
    const sitios = cerca((p) => tiposLuz.includes(p.tipo) && p.tipo !== 'Mirador');
    const vistos = new Set(), elegidos = [];
    sitios.forEach((p) => { if (elegidos.length < 4 && !vistos.has(p.tipo)) { vistos.add(p.tipo); elegidos.push(p); } });
    html += bloque('📷 Encajan con la luz de hoy', elegidos, puntos, { color: COLORES.foto });

    // Temporada de colores y fenómenos
    const tem = temporadaDelMes(mesActual(), 'foto');
    if (tem.length) html += '<h2 class="seccion">🍂 Ahora en temporada</h2>' + tem.map(tarjetaTemporada).join('');
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  TEMPORADA
  // =====================================================================
  function pintarTemporada() {
    const mes = mesActual(), sig = mes % 12 + 1, puntos = [];
    const anualesMes = (m) => estado.anuales.filter((a) => MESES.indexOf((a.mes || '').toLowerCase()) + 1 === m);
    const bloqueMes = (m) => {
      const t = estado.temporada.filter((x) => x.meses.includes(m) && x.meses.length < 12);
      const a = anualesMes(m);
      a.forEach((x) => x.lat != null && puntos.push({ p: x, color: COLORES.evento, sub: 'Cada año en ' + x.mes }));
      return t.map(tarjetaTemporada).join('') + a.map(tarjetaAnual).join('');
    };
    let html = `<p class="nota">Lo que pasa cada año en la Sierra, aunque nadie lo publique. Las fechas exactas cambian: usa «Buscar fechas».</p>`;
    html += `<h2 class="seccion">Ahora, en ${MESES[mes - 1]}</h2>` + (bloqueMes(mes) || '<p class="vacio">Nada especial este mes.</p>');
    html += `<h2 class="seccion">El mes que viene, ${MESES[sig - 1]}</h2>` + (bloqueMes(sig) || '<p class="vacio">Nada especial.</p>');
    html += '<h2 class="seccion">Todo el año</h2>';
    for (let k = 2; k <= 11; k++) {
      const m = (mes - 1 + k) % 12 + 1;
      const n = estado.temporada.filter((x) => x.meses.includes(m) && x.meses.length < 12).length + anualesMes(m).length;
      if (n) html += `<details class="despues"><summary>${MESES[m - 1][0].toUpperCase() + MESES[m - 1].slice(1)} (${n})</summary>${bloqueMes(m)}</details>`;
    }
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  CON PERRO
  // =====================================================================
  function avisoCalorPerro(s) {
    const t = s.max != null ? Math.round(s.max) : null;
    if (t == null) return '';
    if (t >= 30) return `<div class="aviso peligro">🌡️ <b>Hoy hasta ${t}°: peligro de golpe de calor.</b><div class="meta">Pasea solo temprano o al anochecer, evita el asfalto (quema las almohadillas), lleva siempre agua y nunca lo dejes en el coche.</div></div>`;
    if (t >= 25) return `<div class="aviso">🌡️ <b>Hoy hasta ${t}°: calor para tu perro.</b><div class="meta">Rutas con sombra y agua, paseos cortos en las horas centrales y agua a mano.</div></div>`;
    if (t <= 5) return `<div class="aviso">🥶 <b>Hoy máxima de ${t}°.</b><div class="meta">Los perros pequeños o de pelo corto agradecen abrigo.</div></div>`;
    return `<div class="aviso ok">🐾 Hoy hasta ${t}°: buen día para salir con tu perro.</div>`;
  }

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
    return `<article class="plan" data-id="${esc(v.id)}" style="--c:#d23a5a">
      <div class="fila"><h3>${esc(v.nombre)}</h3>${chipKm(v)}</div>
      <div class="meta">${etiquetas}${esc(v.localidad || pueblo(v))}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      <div class="acciones">${acc.join('')}</div>
      <div class="fuente">Fuente: ${enlace(v.fuente_url, 'OpenStreetMap')} · verificado ${fechaCorta(v.verificado)}</div>
    </article>`;
  }

  function pintarPerro() {
    const s = situacionHoy(), puntos = [];
    let html = avisoCalorPerro(s);
    temporadaDelMes(mesActual(), 'perro').filter((t) => t.tipo === 'Perro').forEach((t) => {
      html += `<div class="aviso${t.id === 't-procesionaria' ? ' peligro' : ''}">${esc(t.icono)} <b>${esc(t.titulo)}</b><div class="meta">${esc(t.texto)} ${esc(t.consejo || '')}</div></div>`;
    });

    const admiten = cerca((p) => p.perros === 'si' || p.perros === 'atado');
    html += '<h2 class="seccion">Admiten perros</h2>';
    html += admiten.length ? bloque('', admiten.slice(0, 25), puntos, { color: COLORES.perro })
      : '<p class="nota">Todavía hay pocos sitios marcados como «admite perros» en OpenStreetMap por aquí.</p>';
    html += `<div class="acciones grande">${enlace(buscarMaps('restaurantes que admiten perros'), '🔎 Restaurantes que admiten perros (Google Maps)')}</div>`;

    const terrazas = cerca((p) => p.categoria === 'comer' && p.terraza && !p.perros);
    html += bloque('☀️ Terrazas (pregunta si admiten perros)', terrazas.slice(0, 12), puntos, { plegado: true });

    const conAgua = cerca((p) => p.categoria === 'ruta' || ['Cascada', 'Espacio natural', 'Zona de baño', 'Playa fluvial', 'Playa', 'Río'].includes(p.tipo));
    html += bloque('🥾 Rutas y sitios con agua para pasear', conAgua.slice(0, 10), puntos);
    html += '<p class="nota">En espacios naturales y con ganado, lleva al perro atado. Recoge siempre sus cacas.</p>';

    // Veterinarios
    html += '<h2 class="seccion">🩺 Veterinarios</h2>';
    html += `<div class="acciones grande">${enlace(buscarMaps('urgencias veterinarias 24 horas', 10), '🚨 Urgencias 24 h en Google Maps')}${enlace(buscarMaps('veterinario'), '🔎 Veterinarios en Google Maps')}</div>`;
    if (!estado.vets) { cargarVets(); html += '<p class="vacio">Cargando veterinarios…</p>'; }
    else {
      const urg = estado.vets.filter((v) => v.urgencias || v.hospital).slice(0, 6);
      const cercanos = estado.vets.filter((v) => !urg.includes(v)).slice(0, 8);
      html += '<p class="nota">Llama siempre antes de ir: horarios y teléfonos vienen de OpenStreetMap y pueden no estar al día.</p>';
      if (urg.length) html += '<div class="dia">Urgencias y hospitales</div>' + urg.map(tarjetaVet).join('');
      if (cercanos.length) html += `<div class="dia">Los más cercanos a ${origen() === CASA ? 'la casa' : 'ti'}</div>` + cercanos.map(tarjetaVet).join('');
      urg.concat(cercanos).forEach((v) => puntos.push({ p: v, color: '#d23a5a', sub: 'Veterinario' }));
    }
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  AGUA Y BAÑO
  // =====================================================================
  function pintarAgua() {
    const s = situacionHoy(), mes = mesActual(), puntos = [];
    const enTemporada = mes >= 6 && mes <= 9;
    let html = enTemporada
      ? `<div class="aviso ok">🏊 <b>Temporada de baño</b> (junio a septiembre)${s.max != null ? ` · hoy hasta ${Math.round(s.max)}°` : ''}.<div class="meta">Comprueba en cada sitio si el baño está permitido: algunos embalses son de agua de boca.</div></div>`
      : `<div class="aviso">💧 <b>Fuera de temporada de baño</b> (es de junio a septiembre). Ahora el agua está fría: son buenos sitios para pasear, comer en el campo y hacer fotos.</div>`;
    temporadaDelMes(mes, 'agua').filter((t) => t.id !== 't-bano').forEach((t) => { html += `<div class="aviso">${esc(t.icono)} <b>${esc(t.titulo)}.</b> ${esc(t.texto)}</div>`; });

    html += bloque('🏖️ Zonas de baño y playas fluviales', cerca((p) => ['Zona de baño', 'Playa fluvial', 'Playa'].includes(p.tipo)), puntos);
    html += bloque('🏊 Piscinas', cerca((p) => p.tipo === 'Piscina'), puntos);
    html += bloque('🌊 Embalses, lagos y ríos', cerca((p) => ['Embalse', 'Lago', 'Río'].includes(p.tipo)).slice(0, 20), puntos);
    html += bloque('💦 Cascadas', cerca((p) => p.tipo === 'Cascada'), puntos, { color: COLORES.agua });
    html += bloque('⛲ Fuentes y manantiales', cerca((p) => p.tipo === 'Fuente'), puntos, { color: COLORES.agua, plegado: true });
    if (!puntos.length) html += `<p class="vacio">${estado.listo ? 'Los sitios de agua llegarán con la próxima actualización de datos.' : 'Cargando…'}</p>`;
    html += `<div class="acciones grande">${enlace(buscarMaps('piscina natural'), '🔎 Piscinas naturales en Google Maps')}${enlace(buscarMaps('piscina municipal'), '🔎 Piscinas municipales en Google Maps')}</div>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  COMIDA DE VERDAD
  // =====================================================================
  const GRUPOS_PRODUCTOR = {
    todo: ['Todo', () => true],
    jamon: ['Jamón e ibéricos', (p) => /Jamones|Carnicería|chacinas/i.test(p.tipo)],
    queso: ['Queso', (p) => /Queser/i.test(p.tipo)],
    miel: ['Miel', (p) => /Miel|Apicultor/i.test(p.tipo)],
    otros: ['Otros', (p) => !/Jamones|Carnicería|Queser|Miel|Apicultor/i.test(p.tipo)]
  };

  function pintarComida() {
    const puntos = [], mes = mesActual();
    let html = '';
    const platos = temporadaDelMes(mes, 'comida');
    if (platos.length) {
      html += '<h2 class="seccion">🥘 De temporada ahora</h2>';
      html += platos.map((t) => `<div class="plato"><b>${esc(t.icono)} ${esc(t.titulo)}</b><span class="acciones">` +
        (t.maps ? enlace(buscarMaps(t.maps), '📍 Dónde') : '') + (t.buscar ? enlace(buscarGoogle(t.buscar), '🔎 Buscar') : '') + '</span></div>').join('');
      html += '<p class="nota">No sabemos qué tiene hoy cada restaurante: busca o llama antes.</p>';
    }
    const productores = cerca((p) => p.categoria === 'productor');
    const g = GRUPOS_PRODUCTOR[estado.cat] ? estado.cat : 'todo';
    const lista = productores.filter(GRUPOS_PRODUCTOR[g][1]);
    html += '<h2 class="seccion">🧀 Productores y venta directa</h2>';
    html += lista.length ? bloque('', lista.slice(0, 40), puntos)
      : `<p class="nota">${estado.listo ? 'Aún hay pocos productores en OpenStreetMap con este filtro. Prueba en Google Maps:' : 'Cargando…'}</p>`;
    html += `<div class="acciones grande">${enlace(buscarMaps('secadero de jamones'), '🍖 Secaderos de jamón')}${enlace(buscarMaps('quesería artesanal'), '🧀 Queserías')}${enlace(buscarMaps('miel artesana'), '🍯 Miel')}</div>`;

    const rest = cerca((p) => p.categoria === 'comer' && p.tipo === 'Restaurante');
    const abiertos = rest.filter((p) => abiertoAhora(p.horario) === true);
    html += bloque('🍽️ Restaurantes abiertos ahora', abiertos.slice(0, 8), puntos);
    html += bloque(`🍽️ Restaurantes más cerca de ${origen() === CASA ? 'la casa' : 'ti'}`, rest.filter((p) => !abiertos.includes(p)).slice(0, 15), puntos, { plegado: true });
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  DE COPAS (locales marcados por scripts/copas.py y los que añade Eco con la palabra «Copas»)
  // =====================================================================
  const esCopas = (p) => p.copas === 'si' || (p.manual && (p.etiquetas || []).includes('copas'));
  const DIAS_ES = { Mo: 'lun', Tu: 'mar', We: 'mié', Th: 'jue', Fr: 'vie', Sa: 'sáb', Su: 'dom', PH: 'festivos', off: 'cerrado', closed: 'cerrado' };
  const horarioLegible = (oh) => oh.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|off|closed)\b/g, (d) => DIAS_ES[d]).replace(/\s*;\s*/g, ' · ').replace(/,(?=\d)/g, ' y ');
  const horaMin = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  // ¿Y esta noche? Hasta las 6:00 cuenta todavía la noche de ayer. orden: 0 abierto, 1 abre luego, 2 no se sabe, 3 cerrado
  function estaNoche(p) {
    if (!p.horario) return { orden: 2, txt: '🕒 Sin horario publicado: llama o mira Google Maps antes de ir' };
    const ref = new Date(Date.now() - 6 * 3600000);
    const ahora = new Date(), min = ahora.getHours() * 60 + ahora.getMinutes() + (isoLocal(ref) !== isoLocal(ahora) ? 1440 : 0);
    const franjas = franjasDia(p.horario, ref.getDay()), detalle = '<br>🕒 ' + esc(horarioLegible(p.horario));
    if (!franjas) return { orden: 2, txt: '🕒 ' + esc(horarioLegible(p.horario)) };
    const abierta = franjas.find(([ini, fin]) => min >= ini && min < fin);
    if (abierta) return { orden: 0, txt: `<b class="abierto">Abierto ahora</b> · cierra a las ${horaMin(abierta[1])}${detalle}` };
    const luego = franjas.find(([ini]) => ini > min);
    if (luego) return { orden: 1, txt: `<b class="abierto">Hoy abre a las ${horaMin(luego[0])}</b> · cierra a las ${horaMin(luego[1])}${detalle}` };
    return { orden: 3, txt: `<b class="cerrado">${franjas.length ? 'Ya ha cerrado' : 'Hoy no abre'}</b>${detalle}` };
  }

  // Eventos hasta el domingo que son de salir: palabra clave «Copas», o música y fiesta a partir de las 21:00
  function eventosDeNoche() {
    return eventosHoy().proximos.filter((ev) => {
      const et = ev.etiquetas || [], h = ev.inicio.length > 10 ? +ev.inicio.slice(11, 13) : null;
      return et.includes('copas') || (h != null && (h >= 21 || h < 5) && et.some((e) => ['musica', 'fiestas', 'flamenco', 'carnaval'].includes(e)));
    });
  }

  function pintarCopas() {
    const puntos = [], evs = eventosDeNoche();
    let html = '';
    if (evs.length) {
      html += '<h2 class="seccion">🎶 Fiesta y música hasta el domingo</h2>' + listaPorDias(evs, hoyISO());
      evs.forEach((ev) => puntos.push({ p: ev, color: COLORES.evento, sub: nombreDia(ev.inicio.slice(0, 10)) }));
    }
    const locales = cerca(esCopas).map((p) => ({ p, n: estaNoche(p) }));
    const tarjeta = ({ p, n }) => {
      puntos.push({ p, color: COLORES.copas, sub: p.tipo });
      const ref = p.referencia ? ` · Horario y datos: ${enlace(p.referencia_url, esc(p.referencia))}, consultado ${fechaCorta(p.consultado)}` : '';
      const donde = p.localidad || pueblo(p);
      return tarjetaSiempre(p.localidad ? p : Object.assign({}, p, { localidad: donde }), { color: COLORES.copas, horario: n.txt, fuente: ref });
    };
    const grupo = (titulo, ordenes) => {
      const l = locales.filter((x) => ordenes.includes(x.n.orden)).sort((a, b) => porKm(a.p, b.p));
      return l.length ? `<div class="dia">${titulo}</div>` + l.map(tarjeta).join('') : '';
    };
    html += grupo('🍸 Abiertos ahora', [0]) + grupo('🌙 Abren luego', [1]) + grupo('📞 Sin horario publicado', [2]) + grupo('🚪 Cerrados esta noche', [3]);
    if (!locales.length) html += `<p class="vacio">${estado.listo ? 'No hay locales de copas confirmados a esta distancia.' : 'Cargando…'}</p>`;
    const lejos = estado.siempre.filter((p) => esCopas(p) && p.radio > limite() && p.radio <= 50).length;
    if (lejos) html += `<p class="nota">Hay ${lejos} más entre ${estado.km} y 50 km: cambia la distancia arriba.</p>`;
    const dudosos = cerca((p) => p.copas === 'por_confirmar').map((p) => ({ p, n: estaNoche(p) }));
    if (dudosos.length) {
      html += `<details class="despues"><summary>Por confirmar (${dudosos.length})</summary><p class="nota">Figuran como pub o local de copas, pero no hemos podido comprobar que sigan abiertos.</p>${dudosos.map(tarjeta).join('')}</details>`;
    }
    html += `<div class="acciones grande">${enlace(buscarMaps('bar de copas'), '🔎 Bares de copas en Google Maps')}${enlace(buscarMaps('discoteca'), '🔎 Discotecas en Google Maps')}</div>`;
    html += '<p class="nota">En los pueblos muchos solo abren viernes, sábado y vísperas de festivo. Si vas en coche, que alguien no beba.</p>';
    html += `<a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir un local o una fiesta (marca «Copas»)</a>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  PUEBLOS Y ALDEAS (scripts/pueblos.py): qué hay en cada uno, juntando lo que ya tiene la app
  // =====================================================================
  const SERVICIOS = {
    iglesia: ['⛪', 'Iglesia o ermita'], agua: ['🚰', 'Agua potable'], fuente: ['⛲', 'Fuente'], merendero: ['🧺', 'Merendero'], parque: ['🛝', 'Parque infantil'],
    tienda: ['🛒', 'Tienda'], panaderia: ['🥖', 'Panadería'], farmacia: ['💊', 'Farmacia'], medico: ['🩺', 'Centro médico'],
    cajero: ['🏧', 'Cajero'], gasolinera: ['⛽', 'Gasolinera'], tren: ['🚉', 'Tren'], bus: ['🚌', 'Parada de autobús']
  };
  const GRUPOS_PUEBLO = [
    ['🏰', 'para visitar', 'Para visitar', (p) => p.categoria === 'visitar' || p.categoria === 'museo'],
    ['🥾', 'rutas', 'Rutas', (p) => p.categoria === 'ruta', 'ruta'],
    ['🌳', 'de naturaleza y agua', 'Naturaleza y agua', (p) => p.categoria === 'naturaleza' || p.categoria === 'agua'],
    ['🍽️', 'para comer o tomar algo', 'Para comer o tomar algo', (p) => p.categoria === 'comer' || p.categoria === 'copas'],
    ['🧺', 'productores', 'Productores', (p) => p.categoria === 'productor', 'productor']
  ];
  const FILTROS_PUEBLO = { todo: ['Todo', () => true], pueblo: ['Pueblos', (x) => x.tipo === 'Pueblo'], aldea: ['Aldeas', (x) => x.tipo === 'Aldea'] };
  const ALCANCE = { Pueblo: 2.5, Aldea: 1.5 }; // km en línea recta hasta los que un sitio cuenta como suyo
  const ALREDEDOR = 4;
  const colorPueblo = (x) => x.tipo === 'Pueblo' ? COLORES.pueblo : COLORES.aldea;
  const enlacePueblo = (x, txt) => `<a href="#pueblos/${esc(x.id)}">${txt}</a>`;

  // Cada sitio y cada evento va a su núcleo más cercano. Se hace una vez, al cargar los datos.
  function juntarPueblos() {
    const porNombre = {};
    estado.nucleos.forEach((x) => { x.sitios = []; x.eventos = []; x.anuales = []; if (x.tipo === 'Pueblo') porNombre[norm(x.nombre)] = x; });
    const masCercano = (p) => {
      let mejor = null, dm = Infinity;
      if (p.lat != null) estado.nucleos.forEach((x) => { const d = distancia(x, p); if (d < dm) { dm = d; mejor = x; } });
      return mejor && dm <= ALCANCE[mejor.tipo] ? mejor : null;
    };
    estado.siempre.forEach((p) => { const x = masCercano(p); if (x) x.sitios.push(p); });
    ['eventos', 'anuales'].forEach((k) => estado[k].forEach((ev) => { const x = porNombre[norm(ev.municipio)] || masCercano(ev); if (x) x[k].push(ev); }));
  }

  const listaPueblos = () => estado.nucleos.filter((x) => x.radio <= limite() && (FILTROS_PUEBLO[estado.cat] || FILTROS_PUEBLO.todo)[1](x)).sort(porKm);
  // Lo de alrededor que merece el paseo, de más cerca a más lejos del pueblo (no de la casa)
  const alrededorDe = (x) => estado.siempre.filter((p) => !x.sitios.includes(p) && ['visitar', 'museo', 'ruta', 'naturaleza', 'agua'].includes(p.categoria))
    .map((p) => ({ p, d: distancia(x, p) })).filter((y) => y.d <= ALREDEDOR).sort((a, b) => a.d - b.d);

  function metaPueblo(x) {
    const suyo = x.municipio && norm(x.municipio) === norm(x.nombre);
    return x.tipo + (x.municipio && !suyo ? ' de ' + esc(x.municipio) : '') +
      (x.habitantes ? ` · ${x.habitantes < 10 ? 'menos de 10' : x.habitantes.toLocaleString('es-ES')} habitantes${x.habitantes_fecha ? ` (${esc(x.habitantes_fecha)})` : ''}` : '');
  }

  function tarjetaPueblo(x) {
    const det = [], fin = finDeFinde();
    const evs = x.eventos.filter((ev) => ev.inicio.slice(0, 10) <= fin).length;
    if (evs) det.push(`<b>🎉 ${evs} ${evs === 1 ? 'evento' : 'eventos'} hasta el domingo</b>`);
    const cuentas = GRUPOS_PUEBLO.map(([ico, txt, , f, uno]) => { const n = x.sitios.filter(f).length; return n ? `${ico} ${n} ${n === 1 && uno ? uno : txt}` : ''; }).filter(Boolean);
    if (cuentas.length) det.push(cuentas.join(' · '));
    // Nombres propios: primero lo más conocido (con foto o Wikipedia)
    const vale = (p) => (p.foto ? 2 : 0) + (p.wikidata || p.wikipedia ? 2 : 0) + (p.categoria === 'visitar' || p.categoria === 'museo' ? 1 : 0);
    const ver = x.sitios.filter((p) => ['visitar', 'museo', 'naturaleza', 'agua', 'ruta'].includes(p.categoria)).sort((a, b) => vale(b) - vale(a)).slice(0, 3);
    if (ver.length) det.push('👀 ' + ver.map((p) => esc(p.nombre)).join(', '));
    const serv = Object.keys(SERVICIOS).filter((k) => (x.servicios || []).some((v) => v.clase === k));
    if (serv.length) det.push(serv.map((k) => `<span class="serv">${SERVICIOS[k][0]} ${SERVICIOS[k][1]}</span>`).join(' '));
    if (!ver.length) {
      const c = alrededorDe(x)[0];
      if (c) det.push(`👣 Al lado: ${esc(c.p.nombre)}, a ${kmCorto(c.d)}${RECTA}`);
    }
    const acc = [enlacePueblo(x, '🔍 Qué hay'), ...accionesPlan(x)];
    return `<article class="plan" data-id="${esc(x.id)}" style="--c:${colorPueblo(x)}">
      ${miniatura(x)}
      <div class="fila"><h3>${esc(x.nombre)}</h3>${chipKm(x)}</div>
      <div class="meta">${metaPueblo(x)}</div>
      ${det.length ? `<div class="detalle">${det.join('<br>')}</div>` : ''}
      <div class="acciones">${acc.join('')}</div>
      ${botonHecho(x)}
      <div class="fuente">Fuente: ${textoFuente(x)} · verificado ${fechaCorta(x.verificado)}${creditoFoto(x)}</div>
    </article>`;
  }

  // Un pueblo abierto: todo lo que hay en él y al lado
  function pintarUnPueblo(x) {
    const puntos = [{ p: x, color: colorPueblo(x), sub: x.tipo, r: 11 }];
    let html = `<a class="volver" href="#pueblos">‹ Todos los pueblos y aldeas</a>`;
    html += `<div class="fila"><div class="meta">${metaPueblo(x)}</div>${chipKm(x)}</div><div class="acciones">${accionesPlan(x).join('')}</div>${botonHecho(x)}`;
    if (x.eventos.length) {
      html += '<h2 class="seccion">🎉 Eventos</h2>' + listaPorDias(x.eventos, hoyISO());
      x.eventos.forEach((ev) => puntos.push({ p: ev, color: COLORES.evento, sub: nombreDia(ev.inicio.slice(0, 10)) }));
    }
    const serv = Object.keys(SERVICIOS).map((k) => (x.servicios || []).find((v) => v.clase === k)).filter(Boolean);
    if (serv.length) {
      html += '<h2 class="seccion">En el pueblo</h2><div class="servicios">' + serv.map((v) => {
        const [ico, txt] = SERVICIOS[v.clase];
        return enlace(enlaceLlegar(v), `${ico} ${esc(v.nombre && !['agua', 'fuente', 'bus', 'cajero'].includes(v.clase) ? v.nombre : txt)}${v.n > 1 ? ` <small>y ${v.n - 1} más</small>` : ''}`);
      }).join('') + `</div><p class="nota">Tócalo y te lleva. Datos de ${enlace(x.fuente_url, 'OpenStreetMap')}, verificados el ${fechaCorta(x.verificado)}: puede haber más cosas sin apuntar.</p>`;
    }
    GRUPOS_PUEBLO.forEach(([ico, , titulo, f]) => { html += bloque(`${ico} ${titulo}`, x.sitios.filter(f).sort(porKm), puntos); });
    if (x.anuales.length) html += '<div class="dia">📅 Cada año</div>' + x.anuales.map(tarjetaAnual).join('');
    const cerca4 = alrededorDe(x).slice(0, 12);
    if (cerca4.length) {
      html += `<h2 class="seccion">👣 Alrededor</h2><p class="nota">A menos de ${ALREDEDOR} km en línea recta, de más cerca a más lejos de ${esc(x.nombre)}. En las rutas se mide hasta un punto de la ruta, no hasta su inicio.</p>` +
        cerca4.map(({ p, d }) => { puntos.push({ p, color: COLORES[p.categoria], sub: p.tipo }); return tarjetaSiempre(p, { nota: `👣 A ${kmCorto(d)} de ${esc(x.nombre)}${RECTA}` }); }).join('');
    }
    if (puntos.length === 1 && !serv.length) html += '<p class="vacio">Todavía no hay nada apuntado aquí en OpenStreetMap. Es un sitio para ir a descubrirlo.</p>';
    html += `<a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir algo que conozco aquí</a>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  function pintarPueblos() {
    const x = estado.pueblo && estado.nucleos.find((y) => y.id === estado.pueblo);
    $('#titulo-seccion').textContent = '🏘️ ' + (x ? x.nombre : VISTAS.pueblos.titulo);
    if (x) return pintarUnPueblo(x);
    if (estado.pueblo && estado.listo) estado.pueblo = null; // enlace a un pueblo que ya no está
    const lista = listaPueblos();
    $('#lista').innerHTML = !lista.length
      ? `<p class="vacio">${estado.listo ? 'No hay pueblos ni aldeas a esta distancia.' : 'Cargando…'}</p>`
      : lista.slice(0, estado.mostrados).map(tarjetaPueblo).join('') +
        (lista.length > estado.mostrados ? `<button class="mas" id="mas">Ver más (${lista.length - estado.mostrados})</button>` : '');
    if (estado.listo) $('#lista').insertAdjacentHTML('beforeend', '<a class="mas" href="#escapadas" style="text-align:center;text-decoration:none">🇵🇹 Los pueblos portugueses están en Portugal y escapadas</a>');
    return lista.map((p) => ({ p, color: colorPueblo(p), sub: metaPueblo(p), r: p.tipo === 'Pueblo' ? 9 : 6 }));
  }

  // =====================================================================
  //  PLANES EN GRUPO (datos/grupos.json a mano + datos/salidas_grupo.json, scripts/grupos.py)
  // =====================================================================
  const diasHasta = (iso) => Math.round((Date.parse(iso.slice(0, 10) + 'T12:00:00') - Date.parse(hoyISO() + 'T12:00:00')) / 864e5);
  const cuantoFalta = (iso) => { const n = diasHasta(iso); return n === 0 ? 'Es hoy' : n === 1 ? 'Es mañana' : `Faltan ${n} días`; };
  const NOMBRE_BLOQUE = { repite: 'Te ves con la misma gente', ayuda: 'Voluntariado', pregunta: 'Sin fecha publicada', confirmar: 'Sin actividad reciente confirmada' };

  // Abre WhatsApp o el correo con el mensaje ya escrito; no se envía nada hasta que lo manda la persona
  function escribirA(g, mensaje, asunto) {
    if (!mensaje) return [];
    const acc = [];
    if (g.whatsapp) acc.push(enlace(`https://wa.me/${g.whatsapp}?text=${encodeURIComponent(mensaje)}`, '💬 WhatsApp ya escrito'));
    else if (g.email) acc.push(`<a href="mailto:${esc(g.email)}?subject=${encodeURIComponent(asunto || g.asunto || g.nombre)}&amp;body=${encodeURIComponent(mensaje)}">✉️ Correo ya escrito</a>`);
    else acc.push(`<button type="button" class="b-copiar" data-copiar="${esc(mensaje)}">📋 Copiar mensaje</button>`);
    return acc;
  }
  function accionesGrupo(g) {
    const acc = escribirA(g, g.mensaje);
    const web = urlSegura(g.web); if (web) acc.push(enlace(web, g.web_txt || '🌐 Web'));
    if (g.telefono) acc.push(llamar(g.telefono, '📞 Llamar'));
    (g.enlaces || []).forEach(([txt, u]) => { if (urlSegura(u)) acc.push(enlace(u, esc(txt))); });
    return acc;
  }
  // Próxima clase de una actividad semanal
  // Festivos de fecha fija en Andalucía; los locales y los que cambian de día no están, por eso se avisa
  const FESTIVOS = ['01-01', '01-06', '02-28', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25'];
  function proximaClase(g) {
    const ahora = new Date(), hm = hora(ahora);
    for (let i = 0; i < 8; i++) {
      const iso = masDias(hoyISO(), i), dia = new Date(iso + 'T12:00:00').getDay() || 7;
      if (FESTIVOS.includes(iso.slice(5))) continue;
      const c = (g.clases || []).filter((x) => x.dia === dia && iso >= x.desde && iso <= x.hasta && (i > 0 || x.hora > hm)).sort((a, b) => a.hora.localeCompare(b.hora))[0];
      if (c) return `📅 <b>Próximo día: ${esc(nombreDia(iso).toLowerCase())} a las ${esc(c.hora)}</b> (${esc(c.que)}, si no es festivo local)`;
    }
    return '';
  }

  function tarjetaGrupo(g) {
    const meses = (Date.now() - Date.parse(g.verificado)) / 2629746e3, acc = accionesGrupo(g), det = [];
    if (g.fecha && g.fecha >= hoyISO()) det.push(`📅 <b>${cuantoFalta(g.fecha)}</b>`);
    const clase = proximaClase(g); if (clase) det.push(clase);
    det.push('🗓️ ' + esc(g.cuando), '🙋 <b>¿Puedo ir por mi cuenta?</b> ' + esc(g.solo), '🎟️ ' + esc(g.precio), '👣 <b>Primer paso:</b> ' + esc(g.paso));
    return `<article class="plan" data-id="${esc(g.id)}" style="--c:${g.bloque === 'confirmar' ? '#8a8a8a' : COLORES.grupo}">
      ${g.meses_ojo && g.meses_ojo.includes(mesActual()) && g.bloque !== 'confirmar' ? '<div class="porque">⏰ Buen momento para preguntar</div>' : ''}
      ${miniatura(g)}
      <div class="fila"><h3>${esc(g.nombre)}</h3>${chipKm(g)}</div>
      <div class="meta">${esc(g.tipo)} · ${esc(g.localidad)}</div>
      <div class="detalle grupo-det"><p>${esc(g.que)}</p>${det.map((d) => `<p>${d}</p>`).join('')}</div>
      ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
      ${botonHecho(g)}
      <div class="fuente">${esc(g.actividad)} Fuente: ${textoFuente(g)} · verificado ${fechaCorta(g.verificado)}${meses > 6 ? ' · ⚠️ hace más de 6 meses: confírmalo antes de ir' : ''}</div>
    </article>`;
  }

  function tarjetaSalida(x) {
    const g = estado.grupos.find((y) => y.id === x.grupo) || {}, dia = x.inicio.slice(0, 10), h = hhmm(x.inicio);
    const cerrada = x.cierre && x.cierre < hoyISO(), p = estado.pronostico[dia];
    const acc = [enlace(x.url, cerrada ? '🌐 Ver la salida' : '✍️ Apuntarme')].concat(
      escribirA(g, `Hola. He visto «${x.titulo}», del ${nombreDiaLargo(dia)}. Iría por mi cuenta. ¿Queda sitio? ¿Alguien sale desde la zona de Almonaster la Real para compartir coche?`, x.titulo),
      enlace(enlaceLlegar(x), '🚗 Cómo llegar'));
    return `<article class="plan" data-id="${esc(x.id)}" style="--c:${COLORES.evento}">
      <div class="porque">${cuantoFalta(dia)}${x.cierre ? (cerrada ? ' · plazo cerrado, pregunta si queda sitio' : ` · apúntate hasta el ${esc(nombreDiaLargo(x.cierre))}`) : ''}</div>
      <div class="fila"><h3>${esc(x.titulo)}</h3>${chipKm(x)}</div>
      <div class="fila"><div class="meta">${esc(nombreDiaLargo(dia))}${h ? ` · ${h}` : ''} · sale de ${esc(x.municipio)}</div>${p ? `<span class="pron">${p.icono} ${p.min}°/${p.max}°</span>` : ''}</div>
      <div class="detalle">${[x.descripcion && '🥾 ' + esc(x.descripcion), x.precio && '🎟️ ' + esc(x.precio), g.solo && '🙋 ' + esc(g.nombre) + '. ¿Por tu cuenta? ' + esc(g.solo)].filter(Boolean).join('<br>')}</div>
      <div class="acciones">${acc.join('')}</div>
      ${botonHecho(x)}
      <div class="fuente">Fuente: ${textoFuente(x)} · verificado ${fechaCorta(x.verificado)}</div>
    </article>`;
  }
  const nombreDiaLargo = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');

  function pintarGrupo() {
    const puntos = [];
    if (!estado.grupos.length) { $('#lista').innerHTML = `<p class="vacio">${estado.listo ? 'No se han podido cargar los grupos.' : 'Cargando…'}</p>`; return puntos; }
    const de = (b) => estado.grupos.filter((g) => g.bloque === b).sort(porKm);
    // Varios grupos comparten pueblo: en el mapa se separan unos 500 m para que se puedan tocar todos
    const enMapa = (g) => {
      const mismos = estado.grupos.filter((x) => x.lat === g.lat && x.lon === g.lon), i = mismos.indexOf(g), a = 2 * Math.PI * i / mismos.length;
      return mismos.length < 2 ? g : Object.assign({}, g, { lat: g.lat + 0.0045 * Math.sin(a), lon: g.lon + 0.0057 * Math.cos(a) });
    };
    let html = '<div class="aviso ok">🤝 <b>Para ir por tu cuenta.</b><div class="meta">Para conocer gente funciona mejor repetir con el mismo grupo que probar uno distinto cada semana. Los botones «ya escrito» abren un mensaje preparado: lo revisas y lo mandas tú.</div></div>';
    if (estado.salidas.length) html += '<h2 class="seccion">📅 Con fecha</h2>' + estado.salidas.map(tarjetaSalida).join('');
    estado.salidas.forEach((x) => puntos.push({ p: x, color: COLORES.evento, sub: nombreDiaLargo(x.inicio.slice(0, 10)) }));
    const seccion = (b, titulo, nota) => {
      const l = de(b);
      l.forEach((g) => puntos.push({ p: enMapa(g), color: COLORES.grupo, sub: NOMBRE_BLOQUE[b] }));
      return l.length ? `<h2 class="seccion">${titulo}</h2>${nota ? `<p class="nota">${nota}</p>` : ''}${l.map(tarjetaGrupo).join('')}` : '';
    };
    html += seccion('repite', '🔁 Para ver a la misma gente') + seccion('ayuda', '🙌 Echar una mano') +
      seccion('pregunta', '✉️ Pregunta por la próxima', 'Han tenido actividad en el último año, pero no publican la próxima fecha.');
    const dudosos = de('confirmar');
    if (dudosos.length) {
      dudosos.forEach((g) => puntos.push({ p: enMapa(g), color: '#8a8a8a', sub: NOMBRE_BLOQUE.confirmar }));
      html += `<details class="despues"><summary>Por confirmar (${dudosos.length})</summary><p class="nota">Existen o han existido, pero no hemos podido comprobar que sigan activos. Pregunta antes.</p>${dudosos.map(tarjetaGrupo).join('')}</details>`;
    }
    html += `<a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir una quedada (marca «En grupo»)</a>`;
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  PORTUGAL Y ESCAPADAS
  // =====================================================================
  function tarjetaEscapada(p) { return tarjetaSiempre(p, { color: COLORES.especial }); }

  function pintarEscapadas() {
    const puntos = [];
    let html = '';
    if (estado.especiales.length) {
      html += '<h2 class="seccion">✨ Algo gordo estos días</h2>' + estado.especiales.slice().sort(porKm).map((ev) => tarjetaEvento(ev, COLORES.especial)).join('');
      estado.especiales.forEach((ev) => puntos.push({ p: ev, color: COLORES.especial, sub: '✨ Merece el viaje' }));
    }
    const sec = estado.sub === 'es' ? 'ES' : 'PT';
    const dest = estado.destinos.filter((d) => d.pais === sec).sort(porKm);
    const osm = estado.escapadas.filter((x) => x.pais === sec).sort(porKm);
    if (sec === 'PT') html += '<div class="aviso">⏰ En Portugal es <b>una hora menos</b> que en España. La frontera está a unos 30 km de la casa.</div>';
    else html += '<p class="nota">Lo que queda a más de 50 km de la casa pero merece un día entero.</p>';
    html += dest.map(tarjetaDestino).join('');
    dest.forEach((d) => puntos.push({ p: d, color: COLORES.especial, sub: d.pais === 'PT' ? '🇵🇹 Portugal' : 'Escapada' }));
    if (osm.length) {
      html += `<details class="despues"${dest.length ? '' : ' open'}><summary>Más sitios en ${sec === 'PT' ? 'Portugal' : 'España'} (${osm.length})</summary>${osm.slice(0, 80).map(tarjetaEscapada).join('')}</details>`;
      osm.slice(0, 80).forEach((p) => puntos.push({ p, color: '#9b7bc4', sub: p.tipo }));
    } else if (estado.listo) {
      html += '<p class="nota">Más sitios llegarán con la próxima actualización de datos del jueves.</p>';
    }
    $('#lista').innerHTML = html;
    return puntos;
  }

  // =====================================================================
  //  BUSCAR: todo lo que tiene la app, sin tildes ni mayúsculas
  // =====================================================================
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'a', 'al', 'con', 'por', 'para', 'un', 'una']);
  // Lo que no tiene palabra clave propia (el resto sale de datos/palabras_clave.json)
  const SINONIMOS = { evento: 'evento eventos agenda', vet: 'veterinario veterinaria vet perro urgencias' };
  const indice = new WeakMap();
  function textoBusqueda(x, tipo) {
    if (indice.has(x)) return indice.get(x);
    const partes = [x.nombre, x.titulo, x.tipo, x.localidad, x.municipio, x.lugar, x.descripcion, x.que, x.texto, x.consejo, x.cocina, x.mes,
      NOMBRES_CAT[x.categoria], SINONIMOS[x.categoria], SINONIMOS[tipo], x.pais === 'PT' ? 'portugal' : ''];
    if (x.lat != null && !x.localidad && !x.municipio) partes.push(pueblo(x));
    if (x.perros === 'si' || x.perros === 'atado') partes.push('perro perros admite perros');
    if (x.de_pago === false) partes.push('gratis');
    if (x.terraza) partes.push('terraza');
    (x.etiquetas || []).forEach((id) => { const v = PALABRA[id]; if (v) partes.push(v.nombre, v.sinonimos.join(' ')); });
    if (x.palabras_extra) partes.push(x.palabras_extra);
    const r = { todo: norm(partes.filter(Boolean).join(' ').replace(/[;_]/g, ' ')), nombre: norm(x.nombre || x.titulo) };
    indice.set(x, r);
    return r;
  }
  function palabrasBusqueda(q) {
    return norm(q).split(/[^a-z0-9]+/).filter((w) => w && !VACIAS.has(w));
  }
  // Palabras clave (datos/palabras_clave.json): cada ficha trae sus «etiquetas» ocultas
  const PALABRA = {};
  function prepararPalabras(pc) {
    estado.palabras = (pc && pc.palabras) || [];
    estado.gruposPalabras = (pc && pc.grupos) || [];
    estado.palabras.forEach((v) => {
      PALABRA[v.id] = v;
      v.terminos = [v.nombre].concat(v.sinonimos || []).map(palabrasBusqueda).filter((t) => t.length);
    });
  }
  const igualPalabra = (w, t) => w === t || w === t + 's' || w === t + 'es' || t === w + 's' || t === w + 'es';
  // ¿Lo escrito nombra palabras clave? Las busca de izquierda a derecha (la más larga primero).
  // Devuelve { grupos: [{ ids, palabras }], resto } o null si no nombra ninguna.
  function palabraClaveDe(palabras) {
    const grupos = [], resto = [];
    let i = 0;
    while (i < palabras.length) {
      let largo = 0, ids = [];
      estado.palabras.forEach((v) => v.terminos.forEach((t) => {
        if (t.length < largo || i + t.length > palabras.length) return;
        if (!t.every((w, k) => igualPalabra(palabras[i + k], w))) return;
        if (t.length > largo) { largo = t.length; ids = [v.id]; } else if (!ids.includes(v.id)) ids.push(v.id);
      }));
      if (largo) { grupos.push({ ids, palabras: palabras.slice(i, i + largo) }); i += largo; } else resto.push(palabras[i++]);
    }
    return grupos.length ? { grupos, resto } : null;
  }
  // Para una palabra clave sin etiqueta: solo vale la palabra entera en el texto (no «bar» dentro de «Barrancos»)
  function textoConPalabras(x, palabras, tipo) {
    const t = textoBusqueda(x, tipo);
    return palabras.every((w) => new RegExp('\\b' + w.replace(/e?s$/, '') + '(s|es)?\\b').test(t.todo)) ? palabras.length : 0;
  }
  // Puntuación: 0 = no vale. Todas las palabras tienen que estar; vale más si están en el nombre.
  function puntuarTexto(x, palabras, tipo) {
    const t = textoBusqueda(x, tipo);
    let total = 0;
    for (const w of palabras) {
      const formas = [w];
      if (w.length > 4 && w.endsWith('es')) formas.push(w.slice(0, -2));
      if (w.length > 3 && w.endsWith('s')) formas.push(w.slice(0, -1));
      const f = formas.find((v) => t.todo.includes(v));
      if (!f) return 0;
      const i = t.nombre.indexOf(f);
      total += i === 0 ? 4 : i > 0 && /[^a-z0-9]/.test(t.nombre[i - 1]) ? 3 : i > 0 ? 2 : 1;
    }
    return total;
  }
  // Primero las fichas que tienen la palabra clave; después las que solo la mencionan en el texto.
  function puntuar(x, palabras, tipo, clave) {
    if (!clave) return puntuarTexto(x, palabras, tipo);
    let total = 0;
    for (const g of clave.grupos) {
      if ((x.etiquetas || []).some((e) => g.ids.includes(e))) { total += 10; continue; }
      const r = textoConPalabras(x, g.palabras, tipo);
      if (!r) return 0;
      total += r;
    }
    if (clave.resto.length) {
      const r = puntuarTexto(x, clave.resto, tipo);
      if (!r) return 0;
      total += r;
    }
    return total;
  }

  // Botón «Palabras clave»: las que tienen algo disponible ahora, con cuántos planes
  function panelPalabras() {
    const cuenta = {};
    estado.siempre.concat(estado.destinos, estado.escapadas, estado.grupos, estado.eventos, estado.especiales, estado.temporada)
      .forEach((x) => (x.etiquetas || []).forEach((e) => { cuenta[e] = (cuenta[e] || 0) + 1; }));
    if (!estado.palabras.length) return '<p class="vacio">Cargando palabras clave…</p>';
    return estado.gruposPalabras.map((g) => {
      const chips = estado.palabras.filter((v) => v.grupo === g && cuenta[v.id])
        .map((v) => `<button type="button" data-q="${esc(v.nombre)}">${v.icono} ${esc(v.nombre)} <span class="cuenta">${cuenta[v.id]}</span></button>`).join('');
      return chips ? `<div class="dia">${esc(g)}</div><div class="sugerencias">${chips}</div>` : '';
    }).join('');
  }

  function pintarBuscar() {
    const q = estado.q || '', palabras = palabrasBusqueda(q), puntos = [];
    $('#q-palabras').classList.toggle('activo', !palabras.length);
    if (!palabras.length) {
      $('#lista').innerHTML = `<p class="nota">Escribe un sitio, un pueblo o lo que te apetezca (sin importar tildes), o toca una palabra clave.</p>` + panelPalabras();
      return puntos;
    }
    const clave = palabraClaveDe(palabras);
    if (!estado.vets) cargarVets();
    const deNoche = palabras.some((w) => /^(noche|nocturn|estrell|satelit|starlink|iss|espacial|planeta|luna|eclipse|cielo|astronom|perseid|geminid|cuadrantid|lactea|meteor|fugaz|telescop|observator|venus|jupiter|saturno|marte)/.test(w));
    const mejor = {};
    // Primero lo que encaja de lleno (tiene la palabra clave, o lo escrito está en su nombre); dentro de eso, lo más cercano
    const deLleno = (s) => +(clave ? s >= 10 * clave.grupos.length : s >= 3 * palabras.length);
    const encontrar = (lista, tipo, grupo) => {
      const r = lista.map((x) => ({ x, s: puntuar(x, palabras, tipo, clave) })).filter((y) => y.s > 0)
        .sort((a, b) => deLleno(b.s) - deLleno(a.s) || porKm(a.x, b.x) || b.s - a.s);
      mejor[grupo] = r.reduce((m, y) => Math.max(m, y.s), 0);
      return r.map((y) => y.x);
    };
    const eventos = encontrar(estado.especiales.concat(estado.eventos), 'evento', 'eventos').sort((a, b) => a.inicio.localeCompare(b.inicio));
    const sitios = encontrar(estado.siempre.concat(estado.destinos, estado.escapadas, estado.grupos), null, 'sitios');
    const temporada = encontrar(estado.temporada.filter((t) => t.meses.includes(mesActual())).concat(estado.temporada.filter((t) => !t.meses.includes(mesActual()))), null, 'temporada');
    const vets = encontrar(estado.vets || [], 'vet', 'vets');
    const pueblos = encontrar(estado.nucleos, null, 'pueblos');
    const total = pueblos.length + eventos.length + sitios.length + temporada.length + vets.length;
    const nombreClave = clave ? clave.grupos.map((g) => g.ids.map((id) => PALABRA[id].icono + ' ' + PALABRA[id].nombre).join(' o ')).join(' + ') : '';
    const deCopas = clave && clave.grupos.some((g) => g.ids.includes('copas'));
    const dePueblos = clave && clave.grupos.some((g) => g.ids.includes('pueblos'));
    const enGrupo = clave && clave.grupos.some((g) => g.ids.includes('grupo'));
    let html = (dePueblos ? '<a class="ir-seccion pueblos" href="#pueblos">🏘️ <span><b>Sección Pueblos y aldeas</b><small>Todos en el mapa, con lo que hay en cada uno</small></span><span class="flecha">›</span></a>' : enGrupo ? '<a class="ir-seccion grupo" href="#grupo">🤝 <span><b>Sección Planes en grupo</b><small>Salidas, clubes, asociaciones y voluntariado a los que puedes ir por tu cuenta</small></span><span class="flecha">›</span></a>' : deCopas ? '<a class="ir-seccion copas" href="#copas">🍸 <span><b>Sección De copas</b><small>Pubs, bares de copas y discotecas, y cuáles abren esta noche</small></span><span class="flecha">›</span></a>' : deNoche ? '<a class="ir-seccion" href="#noche">🌙 <span><b>Sección Noche</b><small>Satélites, planetas, luna, lluvias de estrellas y dónde mirar el cielo</small></span><span class="flecha">›</span></a>' : '') +
      `<p class="nota">${total ? `${total} ${total === 1 ? 'resultado' : 'resultados'} para «${esc(q.trim())}»${nombreClave ? ` · ${clave.grupos.length > 1 ? 'palabras clave' : 'palabra clave'} ${esc(nombreClave)}` : ''}` : `Nada para «${esc(q.trim())}». Prueba con otra palabra o con el nombre del pueblo.`}</p>`;
    const bloques = {};
    if (pueblos.length) {
      const [ya, resto] = [pueblos.slice(0, 4), pueblos.slice(4, 40)];
      bloques.pueblos = `<div class="dia">🏘️ Pueblos y aldeas (${pueblos.length})</div>` + ya.map(tarjetaPueblo).join('') +
        (resto.length ? `<details class="despues"><summary>Ver ${resto.length} más</summary>${resto.map(tarjetaPueblo).join('')}</details>` : '');
      ya.concat(resto).forEach((p) => puntos.push({ p, color: colorPueblo(p), sub: metaPueblo(p) }));
    }
    if (eventos.length) {
      bloques.eventos = `<div class="dia">🎉 Eventos por fecha (${eventos.length})</div>` + eventos.map((ev) => tarjetaEvento(ev, ev.por_que ? COLORES.especial : COLORES.evento)).join('');
      eventos.forEach((ev) => puntos.push({ p: ev, color: COLORES.evento, sub: '🎉 ' + nombreDia(ev.inicio.slice(0, 10)) }));
    }
    if (sitios.length) {
      const vis = sitios.slice(0, estado.mostrados);
      bloques.sitios = `<div class="dia">📍 Sitios (${sitios.length})</div>` + vis.map((p) => p.bloque ? tarjetaGrupo(p) : p.texto ? tarjetaDestino(p) : tarjetaSiempre(p, p.pais ? { color: COLORES.especial } : {})).join('') +
        (sitios.length > vis.length ? `<button class="mas" id="mas">Ver más (${sitios.length - vis.length})</button>` : '');
      vis.forEach((p) => puntos.push({ p, color: p.bloque ? COLORES.grupo : p.pais ? COLORES.especial : COLORES[p.categoria] || COLORES.visitar, sub: p.tipo }));
    }
    if (temporada.length) bloques.temporada = `<div class="dia">🍂 Temporada (${temporada.length})</div>` + temporada.map(tarjetaTemporada).join('');
    if (vets.length) {
      bloques.vets = `<div class="dia">🐾 Veterinarios (${vets.length > 10 ? 'los 10 más cerca de ' + vets.length : vets.length})</div>` + vets.slice(0, 10).map(tarjetaVet).join('');
      vets.slice(0, 10).forEach((v) => puntos.push({ p: v, color: '#d23a5a', sub: 'Veterinario' }));
    }
    // Primero el grupo que mejor encaja con lo escrito (a igualdad: pueblos, eventos, sitios, temporada, veterinarios)
    html += ['pueblos', 'eventos', 'sitios', 'temporada', 'vets'].filter((k) => bloques[k]).sort((a, b) => mejor[b] - mejor[a]).map((k) => bloques[k]).join('');
    if (!estado.listo) html += '<p class="vacio">Cargando planes…</p>';
    $('#lista').innerHTML = html;
    return puntos;
  }

  let esperaBusqueda = null;
  function buscar(q, inmediato) {
    estado.q = q;
    clearTimeout(esperaBusqueda);
    const hacer = () => { estado.mostrados = POR_PAGINA; $('#lista').scrollTop = 0; pintar(true); };
    if (inmediato) hacer(); else esperaBusqueda = setTimeout(hacer, 180);
    $('#q-borrar').hidden = !q;
  }

  // =====================================================================
  //  INICIO: todo de un vistazo
  // =====================================================================
  function pistaInicio(clave) {
    const s = situacionHoy(), mes = mesActual();
    switch (clave) {
      case 'hoy': {
        const n = eventosHoy().proximos.length;
        return n ? `${n} ${n === 1 ? 'evento' : 'eventos'} hasta el domingo` : 'Eventos, fiestas y lo especial';
      }
      case 'siempre': return `${estado.siempre.filter(dentro).length || '…'} sitios: visitar, rutas, comer`;
      case 'pueblos': {
        const l = estado.nucleos.filter(dentro), n = l.filter((x) => x.tipo === 'Pueblo').length;
        return l.length ? `${n} pueblos y ${l.length - n} aldeas · qué hay en cada uno` : 'Qué hay en cada pueblo y en cada aldea';
      }
      case 'copas': {
        const n = cerca(esCopas).length;
        return n ? `${n} ${n === 1 ? 'local' : 'locales'}${lejosDeTodo() ? '' : ` a ${estado.km} km`} · pubs y discotecas` : 'Pubs, bares de copas y discotecas';
      }
      case 'grupo': {
        const x = estado.salidas[0];
        return x ? `Próxima salida: ${diaSemanaCorto(x.inicio.slice(0, 10))}, ${x.municipio} · clubes y voluntariado` : 'Salidas, clubes, asociaciones y voluntariado';
      }
      case 'foto': {
        const il = iluminacionLuna(new Date());
        return `Hora dorada ${hora(s.luz.doradaTar[0])} · ${nombreFase(il.fase, il.fraccion)[0]} luna ${Math.round(il.fraccion * 100)}%`;
      }
      case 'especies': return 'Haz una foto o graba un canto y mira qué es';
      case 'noche': return window.PANoche ? window.PANoche.pista() : 'Satélites, planetas, luna y estrellas';
      case 'temporada': {
        const t = temporadaDelMes(mes).filter((x) => x.meses.length < 12 && x.tipo !== 'Perro').slice(0, 3);
        return t.length ? t.map((x) => x.icono + ' ' + x.titulo.split(/[:(]/)[0].trim()).join(' · ') : 'Lo que pasa cada año';
      }
      case 'perro': {
        if (s.max != null && s.max >= 28) return `🌡️ Ojo, ${Math.round(s.max)}° hoy · sitios y veterinarios`;
        if (mes <= 4) return '🐛 Ojo a la procesionaria · sitios y veterinarios';
        return 'Sitios que admiten perros y veterinarios';
      }
      case 'agua': return mes >= 6 && mes <= 9 ? 'Temporada de baño · ríos, charcos y piscinas' : 'Ríos, cascadas y embalses · baño en verano';
      case 'comida': {
        const t = temporadaDelMes(mes, 'comida').filter((x) => x.meses.length < 12)[0];
        return (t ? t.icono + ' ' + t.titulo.split(/[:(]/)[0].trim() + ' · ' : '') + 'jamón, queso y miel de aquí';
      }
      case 'escapadas': return 'Barrancos, Serpa, Mértola… y algo gordo más lejos';
      case 'hechos': return window.PAHechos ? window.PAHechos.pista() : '';
      default: return '';
    }
  }

  function pintarInicio() {
    const s = situacionHoy(), ahora = new Date();
    const dia = ahora.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    const tarjetas = Object.keys(VISTAS).filter((k) => k !== 'ahora' && k !== 'buscar').map((k) => {
      const v = VISTAS[k];
      return `<a class="tarjeta-sec" href="#${k}" style="--c:${v.color}"><span class="ico">${v.icono}</span><span class="txt"><b>${esc(v.titulo)}</b><small>${esc(pistaInicio(k))}</small></span><span class="flecha">›</span></a>`;
    }).join('');
    $('#inicio').innerHTML = `<div class="inicio-in">
      <div class="portada" role="img" aria-label="Planes en Los Gallos">
        <img src="img/portada-800.webp" srcset="img/portada-800.webp 800w, img/portada-1600.webp 1600w" sizes="(max-width: 792px) 100vw, 760px" width="1600" height="648" alt="">
        <svg class="planes-en" viewBox="0 0 405 100" aria-hidden="true"><path fill-rule="evenodd" d="M0,0 L31,0 L40,9 L40,49 L31,58 L14,58 L14,100 L0,100Z M14,14 L26,14 L26,44 L14,44Z M49,0 L63,0 L63,86 L89,86 L89,100 L49,100Z M111,0 L138,0 L138,100 L124,100 L124,62 L112,62 L112,100 L98,100 L98,13Z M118,14 L124,14 L124,48 L112,48 L112,20Z M147,0 L161,0 L173,60 L173,0 L187,0 L187,100 L173,100 L161,40 L161,100 L147,100Z M196,0 L236,0 L236,14 L210,14 L210,43 L231,43 L231,57 L210,57 L210,86 L236,86 L236,100 L196,100Z M254,0 L276,0 L285,9 L285,30 L271,30 L271,14 L259,14 L259,43 L276,43 L285,52 L285,91 L276,100 L254,100 L245,91 L245,70 L259,70 L259,86 L271,86 L271,57 L254,57 L245,48 L245,9Z M316,0 L356,0 L356,14 L330,14 L330,43 L351,43 L351,57 L330,57 L330,86 L356,86 L356,100 L316,100Z M365,0 L379,0 L391,60 L391,0 L405,0 L405,100 L391,100 L379,40 L379,100 L365,100Z"/></svg>
      </div>
      <p class="saludo">${esc(dia[0].toUpperCase() + dia.slice(1))}${s.atardecer ? ` · 🌅 ${hora(s.atardecer)}` : ''}</p>
      <a class="busca-inicio" href="#buscar" role="search"><span class="ico">🔎</span><span>Buscar un sitio, pueblo o plan…</span></a>
      <a class="boton-ahora" href="#ahora"><span class="ico">⚡</span><span><b>¿Qué hago ahora?</b><small>3 ideas para este momento, según la hora, el tiempo y lo que está abierto</small></span></a>
      <div class="rejilla">${tarjetas}</div>
      <a class="anadir" href="${URL_ANADIR}" target="_blank" rel="noopener">＋ Añadir un plan que he visto</a>
      <p class="pie-inicio">Planes a 30, 40 y 50 km de ${esc(CASA.nombre)} (Almonaster la Real).<br>${estado.actualizado.siempre ? `Datos revisados el ${fechaCorta(estado.actualizado.siempre)} · se actualizan cada jueves.` : ''}</p>
    </div>`;
  }

  // =====================================================================
  //  NAVEGACIÓN Y PINTADO
  // =====================================================================
  const PINTORES = {
    ahora: pintarAhora, hoy: pintarHoy, siempre: pintarSiempre, foto: pintarFoto, temporada: pintarTemporada,
    noche: () => window.PANoche ? window.PANoche.pintar() : [],
    especies: () => window.PAEspecies ? window.PAEspecies.pintar() : [],
    perro: pintarPerro, agua: pintarAgua, comida: pintarComida, copas: pintarCopas, pueblos: pintarPueblos, grupo: pintarGrupo, escapadas: pintarEscapadas, buscar: pintarBuscar
  };

  function pintarControles() {
    document.querySelectorAll('.radios button').forEach((b) => b.classList.toggle('activo', Number(b.dataset.km) === estado.km));
    document.querySelectorAll('.barra a').forEach((a) => a.classList.toggle('activo', a.dataset.ir === estado.vista));
    document.body.classList.toggle('sin-radio', lejosDeTodo() || ['escapadas', 'temporada', 'hechos', 'buscar', 'especies', 'grupo'].includes(estado.vista) || !!estado.pueblo);
    const f = $('#filtros'), sp = $('#subpestanas');
    sp.innerHTML = estado.vista === 'escapadas'
      ? ['pt', 'es'].map((k) => `<button role="tab" data-sub="${k}" class="${(estado.sub || 'pt') === k ? 'activo' : ''}">${k === 'pt' ? '🇵🇹 Portugal' : '🇪🇸 Más lejos en España'}</button>`).join('')
      : '';
    if (estado.vista === 'siempre') {
      const cuentas = { todo: 0 };
      estado.siempre.forEach((p) => { if (dentro(p)) { cuentas.todo++; cuentas[p.categoria] = (cuentas[p.categoria] || 0) + 1; } });
      f.innerHTML = Object.keys(NOMBRES_CAT).filter((c) => cuentas[c]).map((c) =>
        `<button data-cat="${c}" class="${c === estado.cat ? 'activo' : ''}">${NOMBRES_CAT[c]} <span class="cuenta">${cuentas[c]}</span></button>`).join('');
    } else if (estado.vista === 'comida') {
      const prod = estado.siempre.filter((p) => dentro(p) && p.categoria === 'productor');
      f.innerHTML = prod.length ? Object.keys(GRUPOS_PRODUCTOR).map((g) => {
        const n = prod.filter(GRUPOS_PRODUCTOR[g][1]).length;
        return n ? `<button data-cat="${g}" class="${g === (GRUPOS_PRODUCTOR[estado.cat] ? estado.cat : 'todo') ? 'activo' : ''}">${GRUPOS_PRODUCTOR[g][0]} <span class="cuenta">${n}</span></button>` : '';
      }).join('') : '';
    } else if (estado.vista === 'pueblos' && !estado.pueblo) {
      const l = estado.nucleos.filter(dentro);
      f.innerHTML = l.length ? Object.keys(FILTROS_PUEBLO).map((g) => `<button data-cat="${g}" class="${g === estado.cat ? 'activo' : ''}">` +
        `${g === 'todo' ? '' : `<i class="punto" style="background:${COLORES[g]}"></i>`}${FILTROS_PUEBLO[g][0]} <span class="cuenta">${l.filter(FILTROS_PUEBLO[g][1]).length}</span></button>`).join('') : '';
    } else f.innerHTML = '';
  }

  function pintarMapa(puntos) {
    capa.clearLayers();
    marcadores.clear();
    puntos.forEach(({ p, color, sub, r }) => {
      if (p.lat == null || marcadores.has(p.id)) return;
      const m = L.circleMarker([p.lat, p.lon], { radius: r || 7, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95 });
      const acc = p.titulo ? accionesEvento(p) : accionesPlan(p);
      if (p.categoria === 'pueblo' && p.id !== estado.pueblo) acc.unshift(enlacePueblo(p, '🔍 Qué hay'));
      const img = p.foto && /^https:\/\//.test(p.foto.mini || '') ? `<a href="${esc(p.foto.grande)}" target="_blank" rel="noopener"><img class="pop-foto" src="${esc(p.foto.mini)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()"></a>` : '';
      m.bindPopup(img + `<b>${esc(p.nombre || p.titulo)}</b><br>${esc(sub || '')}${p.km != null ? ` · a ${kmCorto(p.km)}${p.recta ? RECTA : ''} de ${origen() === CASA ? 'la casa' : 'ti'}` : ''}` +
        (acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''), { maxWidth: 260 });
      m.on('click', () => seleccionar(p.id, false));
      m.addTo(capa);
      marcadores.set(p.id, m);
    });
  }

  function pintarPie() {
    const v = estado.vista;
    const act = v === 'hoy' ? estado.actualizado.hoy : v === 'escapadas' ? estado.actualizado.escapadas : v === 'temporada' ? estado.actualizado.temporada : v === 'grupo' ? estado.actualizado.grupo : v === 'pueblos' ? estado.actualizado.pueblos : estado.actualizado.siempre;
    const src = v === 'hoy' ? 'Agendas oficiales, prensa y lo que añades tú.'
      : v === 'temporada' ? 'Calendario tradicional y Andalucía Turismo.'
      : v === 'grupo' ? 'Webs de los propios grupos y prensa. Las salidas con fecha se leen cada jueves; las fichas de los grupos se revisan a mano.'
      : v === 'buscar' ? 'Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, agendas oficiales y lo que añades tú.'
      : v === 'foto' ? 'Sol y luna calculados en tu móvil. Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.'
      : v === 'noche' ? 'Cielo calculado en tu móvil al abrir la app (órbitas de <a href="https://celestrak.org/" target="_blank" rel="noopener">CelesTrak</a>, satellite.js y Astronomy Engine). Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.'
      : 'Lugares de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.';
    $('#lista').insertAdjacentHTML('beforeend', '<footer class="pie">' + (act ? `Datos revisados el ${fechaCorta(act)} · se actualizan cada jueves. ` : '') + src +
      ' Tiempo: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.</footer>');
  }

  function pintarPieEspecies() {
    const e = (u, t) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
    $('#lista').insertAdjacentHTML('beforeend', '<footer class="pie">Reconocimiento: ' + e('https://github.com/birdnet-team/birdnet-live-app', 'BirdNET+ V3.0') + ' (cantos), ' +
      e('https://huggingface.co/imageomics/bioclip', 'BioCLIP') + ' y ' + e('https://huggingface.co/PlantNet/mobilenetv4-hybrid-m-plantclef2024', 'Pl@ntNet') +
      ' (fotos). Especies de la zona: ' + e('https://www.inaturalist.org/', 'iNaturalist') + '.</footer>');
  }

  // ---------- «Más cerca de»: la casa o mí ahora ----------
  // Secciones sin lugares, o con otro orden propio (temporada va por meses; lo hecho, por fecha), no lo llevan
  const CON_ORDEN = ['ahora', 'hoy', 'siempre', 'pueblos', 'grupo', 'copas', 'foto', 'noche', 'perro', 'agua', 'comida', 'escapadas', 'buscar'];
  const geo = { buscando: false, error: 0, turno: 0 };

  function pintarOrden() {
    const caja = $('#orden');
    caja.hidden = !CON_ORDEN.includes(estado.vista) || (estado.vista === 'buscar' && !palabrasBusqueda(estado.q || '').length);
    if (caja.hidden) return;
    const mi = estado.desde === 'mi';
    caja.querySelectorAll('button').forEach((b) => {
      const activo = b.dataset.desde === estado.desde;
      b.classList.toggle('activo', activo); b.setAttribute('aria-pressed', activo);
    });
    let txt = '';
    if (geo.buscando) txt = mi ? '📡 Actualizando tu ubicación…' : '📡 Buscando dónde estás… Mientras, mido desde la casa.';
    else if (geo.error === 1) txt = '⚠️ No tengo permiso para ver tu ubicación, así que mido desde la casa. En el iPhone: Ajustes › Privacidad y seguridad › Localización › Sitios web de Safari › «Al usar la app». Luego toca otra vez «Mí ahora».';
    else if (geo.error) txt = '⚠️ No he podido encontrarte, así que mido desde la casa. Sal a cielo abierto y toca otra vez «Mí ahora».';
    else if (mi) {
      const y = estado.yo, kmCasa = distancia(CASA, y);
      let cercano = null, dm = 3;
      estado.pueblos.forEach((x) => { const d = distancia(x, y); if (d < dm) { dm = d; cercano = x; } });
      txt = `Por carretera desde donde estás${kmCasa < 0.3 ? ' (en la casa)' : cercano ? ` (${esc(cercano.nombre)})` : ''}, a las ${hora(new Date(y.t))}.`;
      if (y.precision > 1000) txt += ` ⚠️ Ubicación aproximada (±${fmtKm(y.precision / 1000)}): activa «Ubicación exacta» en los ajustes.`;
      if (kmCasa > DATOS_KM) txt += ` Estás a ${fmtKm(kmCasa)} de la casa, y la app solo tiene sitios de esa zona.`;
    }
    const conCirculo = medidor.por && !document.body.classList.contains('sin-radio');
    if (conCirculo && !geo.buscando && !geo.error) txt = (txt || 'Km por carretera.') + ` El círculo de ${estado.km} km es en línea recta.`;
    if (estado.listo && !medidor.por) {
      txt += window.PACarreteras && window.PACarreteras.lista() ? ' ⚠️ Estás fuera del mapa de carreteras de la app: los km son en línea recta.' : ' ⚠️ No se ha cargado el mapa de carreteras: los km son en línea recta.';
      txt = txt.replace('Por carretera desde', 'Desde');
    }
    $('#orden-estado').innerHTML = txt.trim();
  }

  function cambiarOrigen(desde, yo, arriba) {
    estado.desde = desde; estado.yo = yo;
    recalcularKm();
    estado.ultimasIdeas = null;
    if (arriba) { estado.mostrados = POR_PAGINA; $('#lista').scrollTop = 0; }
    pintar(true);
  }

  // Pide la posición de este momento. Si falla se vuelve a la casa: nunca se da por buena una posición vieja.
  function ubicarme(tocado) {
    const turno = ++geo.turno;
    geo.buscando = true; geo.error = 0;
    pintarOrden();
    const bien = (p) => {
      if (turno !== geo.turno) return;
      geo.buscando = false;
      const yo = { lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy, t: Date.now() };
      // Si no te has movido, no se toca la lista que estás leyendo
      if (!tocado && estado.yo && distancia(estado.yo, yo) < 0.1) { estado.yo.t = yo.t; pintarOrden(); return; }
      cambiarOrigen('mi', yo, tocado);
    };
    const mal = (codigo) => {
      if (turno !== geo.turno) return;
      geo.buscando = false; geo.error = codigo;
      if (estado.desde === 'mi') cambiarOrigen('casa', null, true); else pintarOrden();
    };
    if (!navigator.geolocation) { mal(2); return; }
    navigator.geolocation.getCurrentPosition(bien, (e) => {
      if (e.code === 1) { mal(1); return; }
      if (turno !== geo.turno) return;
      // Bajo techo el GPS puede no llegar: segundo intento con wifi y antenas
      navigator.geolocation.getCurrentPosition(bien, (e2) => mal(e2.code), { enableHighAccuracy: false, timeout: 10000, maximumAge: 0 });
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  }
  // Al cambiar de sección o volver a la app, la posición de hace más de un minuto se vuelve a pedir
  function refrescarUbicacion() {
    if (window.PACarreteras && !window.PACarreteras.lista() && estado.listo) window.PACarreteras.cargar().then((ok) => { if (ok) { recalcularKm(); pintar(false); } });
    if (estado.desde === 'mi' && !geo.buscando && Date.now() - estado.yo.t > 60000) ubicarme(false);
  }

  // Pinta la vista actual. ajustar = recolocar el mapa.
  function pintar(ajustar) {
    pintarControles();
    pintarOrden();
    if (estado.vista === 'inicio') { pintarInicio(); return; }
    // en «¿Qué hago ahora?» no cambiamos las ideas solo porque lleguen datos nuevos… salvo si aún no había ninguna
    if (!ajustar && estado.vista === 'ahora' && estado.ultimasIdeas && estado.ultimasIdeas.length && estado.ideasCompletas) {
      return;
    }
    if (estado.vista === 'hechos') { dibujarRadio(false); if (window.PAHechos) window.PAHechos.pintar(ajustar); return; }
    estado.mostrados = estado.mostrados || POR_PAGINA;
    const puntos = PINTORES[estado.vista]();
    if (estado.vista === 'especies') { pintarPieEspecies(); return; }
    pintarPie();
    dibujarRadio(ajustar, puntos);
    pintarMapa(puntos);
  }

  // ruta: el nombre de una sección, o «pueblos/<id>» para un pueblo abierto
  function irA(ruta, desdeHash) {
    let [vista, pueblo] = ruta.split('/');
    if (!VISTAS[vista]) vista = 'inicio';
    pueblo = vista === 'pueblos' && pueblo || null;
    // «Atrás» avisa dos veces (popstate y hashchange): la segunda no debe mover la lista
    if (desdeHash && irA.hecho && vista === estado.vista && pueblo === estado.pueblo) return;
    irA.hecho = true;
    // Al volver de un pueblo a la lista, se queda donde estabas
    if (estado.vista === 'pueblos' && !estado.pueblo && pueblo) estado.dondeIba = $('#lista').scrollTop;
    const alVolver = vista === 'pueblos' && !pueblo && estado.pueblo ? estado.dondeIba || 0 : 0;
    estado.pueblo = pueblo;
    const cambia = vista !== estado.vista;
    if (cambia && estado.vista === 'especies' && window.PAEspecies) window.PAEspecies.salir();
    estado.vista = vista;
    if (cambia) { estado.cat = 'todo'; estado.mostrados = POR_PAGINA; estado.ultimasIdeas = null; }
    document.body.classList.toggle('en-inicio', vista === 'inicio');
    $('#inicio').hidden = vista !== 'inicio';
    $('#seccion').hidden = vista === 'inicio';
    if (vista !== 'inicio') {
      prepararMapa();
      $('#titulo-seccion').textContent = VISTAS[vista].icono + ' ' + VISTAS[vista].titulo;
      $('#titulo-seccion').hidden = vista === 'buscar';
      $('#caja-buscar').hidden = vista !== 'buscar';
      $('#q-palabras').hidden = vista !== 'buscar';
      if (vista === 'buscar') { $('#q').value = estado.q || ''; $('#q-borrar').hidden = !estado.q; }
      $('#lista').scrollTop = 0;
    } else $('#inicio').scrollTop = 0;
    pintar(true);
    if (alVolver) $('#lista').scrollTop = alVolver;
    refrescarUbicacion();
    if (!desdeHash) {
      const h = vista === 'inicio' ? '' : '#' + vista + (pueblo ? '/' + pueblo : '');
      if (location.hash !== h) history.pushState(null, '', h || location.pathname);
    }
  }

  function seleccionar(id, desdeLista) {
    document.querySelectorAll('.plan.sel').forEach((e) => e.classList.remove('sel'));
    let el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`);
    if (!el && !desdeLista && ['siempre', 'pueblos'].includes(estado.vista) && !estado.pueblo) {
      const i = (estado.vista === 'siempre' ? listaSiempre() : listaPueblos()).findIndex((p) => p.id === id);
      if (i >= 0) { estado.mostrados = i + 20; PINTORES[estado.vista](); pintarPie(); el = document.querySelector(`.plan[data-id="${CSS.escape(id)}"]`); }
    }
    if (el) {
      const det = el.closest('details'); if (det) det.open = true;
      el.classList.add('sel');
      if (!desdeLista) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const m = marcadores.get(id);
    if (m && desdeLista) { mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 13)); m.openPopup(); }
  }

  // ---------- eventos de la interfaz ----------
  window.addEventListener('hashchange', () => irA(location.hash.slice(1) || 'inicio', true));
  window.addEventListener('popstate', () => irA(location.hash.slice(1) || 'inicio', true));
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const destino = a.getAttribute('href').slice(1) || 'inicio';
    if (destino === 'ahora' && estado.vista === 'ahora') { estado.semilla++; estado.ultimasIdeas = null; }
    irA(destino);
    if (destino === 'buscar') $('#q').focus();
  });
  document.querySelector('.radios').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.km = Number(b.dataset.km); guardar('km', estado.km); estado.ultimasIdeas = null; pintar(true);
  });
  $('#orden').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.desde === 'mi') { ubicarme(true); return; }
    geo.turno++; geo.buscando = false; geo.error = 0;
    cambiarOrigen('casa', null, true);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescarUbicacion(); });
  $('#subpestanas').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.sub = b.dataset.sub; $('#lista').scrollTop = 0; pintar(true);
  });
  $('#filtros').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    estado.cat = b.dataset.cat; $('#lista').scrollTop = 0; pintar(false);
  });
  $('#lista').addEventListener('click', (e) => {
    if (e.target.closest('a, summary')) return;
    if (e.target.dataset.copiar) {
      const b = e.target, fin = (t) => { b.textContent = t; setTimeout(() => { b.textContent = '📋 Copiar mensaje'; }, 2500); };
      (navigator.clipboard ? navigator.clipboard.writeText(b.dataset.copiar) : Promise.reject()).then(() => fin('✓ Copiado: pégalo en su formulario'), () => fin('No se ha podido copiar'));
      return;
    }
    if (e.target.id === 'mas') {
      estado.mostrados += POR_PAGINA;
      const y = $('#lista').scrollTop; pintarMapa(PINTORES[estado.vista]()); pintarPie(); $('#lista').scrollTop = y; return;
    }
    if (e.target.id === 'otra') {
      (estado.ultimasIdeas || []).forEach((id) => estado.vistosAhora.add(id));
      estado.semilla++; estado.ultimasIdeas = null; $('#lista').scrollTop = 0;
      pintar(true);
      return;
    }
    if (e.target.dataset.q) { $('#q').value = e.target.dataset.q; buscar(e.target.dataset.q, true); return; }
    const t = e.target.closest('.plan'); if (t && t.dataset.id) seleccionar(t.dataset.id, true);
  });
  $('#q').addEventListener('input', (e) => buscar(e.target.value));
  $('#caja-buscar').addEventListener('submit', (e) => { e.preventDefault(); buscar($('#q').value, true); $('#q').blur(); });
  $('#q-palabras').addEventListener('click', () => { $('#q').value = ''; buscar('', true); });
  $('#q-borrar').addEventListener('click', () => { $('#q').value = ''; buscar('', true); $('#q').focus(); });
  // En el ordenador, la tecla «/» abre el buscador
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || /input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable) return;
    e.preventDefault(); irA('buscar'); $('#q').focus();
  });

  // Lo que necesita hechos.js
  window.PA = {
    CASA, buscarPlan, irA, repintar: () => pintar(false), mapa: () => mapa, capa: () => capa,
    // lo que necesita noche.js
    vista: () => estado.vista, lista: () => $('#lista'), esc, hora, fechaCorta, nombreDia, diaSemanaCorto, hoyISO, hoyISOde: isoLocal, masDias, mesActual,
    datoHora, nochesEstrellas, iluminacionLuna, nombreFase, cruces, alturaLuna, alturaSol, enlace, buscarGoogle, buscarMaps,
    distancia, fmtKm, // lo que necesita identificar.js
    bloque, cerca, temporadaDelMes, tarjetaTemporada, eventosHoy, tarjetaEvento, abiertoAhora, COLORES
  };

  irA(location.hash.slice(1) || 'inicio', true);
  if (window.PAHechos) window.PAHechos.iniciar();
  cargarDatos();
  cargarTiempo();
  // El cielo de la noche se calcula un poco después, para no frenar la apertura
  setTimeout(() => { if (window.PANoche) window.PANoche.iniciar(); }, 1500);

  // Service worker: busca versión nueva al abrir y al volver a la app, y recarga una vez cuando la hay
  if ('serviceWorker' in navigator) {
    const habiaControl = !!navigator.serviceWorker.controller;
    let recargado = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (habiaControl && !recargado) { recargado = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update(); });
    }).catch(() => {});
  }
})();
