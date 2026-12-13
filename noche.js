/* PLAN AHORA · Sección «Noche»: el cielo sobre la casa, calculado en el móvil al abrir la app.
   - Satélites (Estación Espacial Internacional, estación china y Starlink): órbitas públicas de CelesTrak + satellite.js.
   - Planetas, lluvias de estrellas, eclipses y conjunciones: astronomy-engine.
   - Nubes: Open-Meteo (lo carga app.js).
   Nada se guarda en el repositorio: todo se calcula aquí. */
(function () {
  'use strict';

  const OBS = { lat: 37.90125, lon: -6.79731, altM: 600 };
  const VENDOR = ['vendor/satellite/satellite.min.js?v=2', 'vendor/astronomy/astronomy.browser.min.js?v=1'];
  const CELESTRAK = 'https://celestrak.org/NORAD/elements/gp.php?FORMAT=json&GROUP=';
  const FUENTE_ORBITAS = 'https://celestrak.org/NORAD/elements/';
  const CACHE_HORAS = 6;          // CelesTrak pide no descargar lo mismo más de una vez cada pocas horas
  const DIAS_PASOS = 4;           // los pasos solo son fiables unos pocos días
  const COLOR = '#2b3a67';

  // Brillo «estándar» (a 1000 km y medio iluminado). Más negativo = más brillante.
  const ESTACIONES = {
    25544: { nombre: 'Estación Espacial Internacional', corto: 'ISS', icono: '🛰️', std: -1.8 },
    48274: { nombre: 'Estación espacial china', corto: 'Tiangong', icono: '🛰️', std: -0.8 }
  };

  // Lluvias de estrellas principales (fecha del máximo, mes-día; radiante en AR/Dec, grados) · Organización Internacional de Meteoros
  const LLUVIAS = [
    { id: 'cuadrantidas', ra: 230, dec: 49, nombre: 'Cuadrántidas', pico: '01-04', thz: 80, hora: 'de madrugada, mirando al noreste' },
    { id: 'liridas', ra: 272, dec: 33, nombre: 'Líridas', pico: '04-22', thz: 18, hora: 'de madrugada, mirando al este' },
    { id: 'eta-acuaridas', ra: 338, dec: -1, nombre: 'Eta Acuáridas', pico: '05-06', thz: 40, hora: 'antes del amanecer, mirando al este' },
    { id: 'delta-acuaridas', ra: 340, dec: -16, nombre: 'Delta Acuáridas', pico: '07-30', thz: 20, hora: 'de madrugada, mirando al sur' },
    { id: 'perseidas', ra: 48, dec: 58, nombre: 'Perseidas', pico: '08-12', thz: 100, hora: 'de medianoche al amanecer, mirando al noreste' },
    { id: 'orionidas', ra: 95, dec: 16, nombre: 'Oriónidas', pico: '10-21', thz: 20, hora: 'de madrugada, mirando al este' },
    { id: 'leonidas', ra: 152, dec: 22, nombre: 'Leónidas', pico: '11-17', thz: 15, hora: 'de madrugada, mirando al este' },
    { id: 'geminidas', ra: 112, dec: 33, nombre: 'Gemínidas', pico: '12-14', thz: 120, hora: 'toda la noche, mejor a partir de las 23:00' },
    { id: 'ursidas', ra: 217, dec: 76, nombre: 'Úrsidas', pico: '12-22', thz: 10, hora: 'de madrugada, mirando al norte' }
  ];
  const PLANETAS = [
    ['Mercury', 'Mercurio', '☿️'], ['Venus', 'Venus', '✨'], ['Mars', 'Marte', '🔴'], ['Jupiter', 'Júpiter', '🪐'], ['Saturn', 'Saturno', '🪐']
  ];
  const NOMBRE_ASTRO = { Moon: 'la Luna', Mercury: 'Mercurio', Venus: 'Venus', Mars: 'Marte', Jupiter: 'Júpiter', Saturn: 'Saturno' };

  const est = { iniciado: false, listo: false, error: null, pasos: [], starlink: null, cielo: null, epoca: null, calculado: null };

  // ---------- utilidades ----------
  const P = () => window.PA;
  const RAD = Math.PI / 180;
  const RUMBOS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
  const rumbo = (az) => RUMBOS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
  const fmtMag = (m) => (m < 0 ? '−' : '') + Math.abs(m).toFixed(1).replace('.', ',');
  function textoBrillo(m) {
    if (m <= -2) return 'Muy brillante, más que cualquier estrella';
    if (m <= 0) return 'Brillante, como las estrellas más brillantes';
    if (m <= 2) return 'Se ve bien a simple vista';
    if (m <= 3.5) return 'Se ve sin prismáticos, lejos de farolas';
    return 'Débil: solo con cielo muy oscuro';
  }
  function textoAltura(el) {
    if (el >= 70) return 'casi encima de tu cabeza';
    if (el >= 45) return 'muy alto';
    if (el >= 25) return 'a media altura';
    return 'bajo, cerca del horizonte';
  }
  const dormir = () => new Promise((r) => setTimeout(r, 0));
  function cargarScript(src) {
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar ' + src));
      document.head.appendChild(s);
    });
  }
  function leer(k) { try { return JSON.parse(localStorage.getItem('pa-' + k)); } catch (e) { return null; } }
  function escribir(k, v) { try { localStorage.setItem('pa-' + k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }

  // ---------- órbitas de CelesTrak (con caché en el móvil) ----------
  async function orbitas() {
    const guardadas = leer('orbitas');
    if (guardadas && Date.now() - guardadas.t < CACHE_HORAS * 3600e3) return guardadas;
    try {
      const [a, b] = await Promise.all([
        fetch(CELESTRAK + 'stations').then((r) => r.ok ? r.json() : Promise.reject(r.status)),
        fetch(CELESTRAK + 'last-30-days').then((r) => r.ok ? r.json() : Promise.reject(r.status))
      ]);
      const nuevas = {
        t: Date.now(),
        estaciones: a.filter((x) => ESTACIONES[x.NORAD_CAT_ID]),
        starlink: b.filter((x) => /^STARLINK/.test(x.OBJECT_NAME))
      };
      escribir('orbitas', nuevas);
      return nuevas;
    } catch (e) {
      // sin conexión: valen las guardadas si no tienen más de 3 días
      if (guardadas && Date.now() - guardadas.t < 3 * 864e5) return guardadas;
      throw new Error('No he podido descargar las órbitas de los satélites (¿sin conexión?).');
    }
  }

  // Starlink ya en funcionamiento: se baja la lista entera (TLE, ~1,5 MB) como mucho cada 3 días
  // y se guarda solo una muestra de ~300 para contar cuántos pasan esta noche.
  const MUESTRA = 300;
  async function flotaStarlink() {
    const g = leer('flota');
    if (g && Date.now() - g.t < 3 * 864e5) return g;
    try {
      const txt = await fetch('https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle').then((r) => r.ok ? r.text() : Promise.reject(r.status));
      const l = txt.split(/\r?\n/).map((x) => x.trim());
      const tles = [];
      for (let i = 0; i < l.length - 1; i++) if (l[i].startsWith('1 ') && l[i + 1] && l[i + 1].startsWith('2 ')) { tles.push([l[i], l[i + 1]]); i++; }
      if (tles.length < 100) throw new Error('lista corta');
      const k = Math.max(1, tles.length / MUESTRA), muestra = [];
      for (let i = 0; i * k < tles.length && muestra.length < MUESTRA; i++) muestra.push(tles[Math.floor(i * k)]);
      const nueva = { t: Date.now(), total: tles.length, tles: muestra };
      escribir('flota', nueva);
      return nueva;
    } catch (e) {
      return g || null;
    }
  }

  async function contarFlota() {
    const f = await flotaStarlink();
    if (!f) return null;
    const pa = P(), dia = diaNoche();
    const desde = Math.max(Date.now(), Date.parse(dia + 'T17:00:00')), hasta = Date.parse(pa.masDias(dia, 1) + 'T08:00:00');
    if (hasta <= desde) return null;
    const objetos = f.tles.map((t) => ({ tle: t, info: { tipo: 'flota', std: 6 } }));
    // Solo geometría (iluminado, cielo oscuro y a más de 30°): el brillo real de cada Starlink no se puede predecir bien
    const pasos = await calcularPasos(objetos, { paso: 60, desde, hasta, minEl: 30 });
    const escala = f.total / f.tles.length;
    const porHora = {};
    pasos.forEach((p) => { const h = p.tMax.getHours(); porHora[h] = (porHora[h] || 0) + escala; });
    // Franja con más pasos al anochecer y al amanecer: la hora punta y sus vecinas con al menos la mitad
    const franja = (lista) => {
      const hs = lista.filter((h) => porHora[h]).sort((a, b) => porHora[b] - porHora[a]);
      if (!hs.length) return null;
      const umbral = porHora[hs[0]] / 2;
      let a = hs[0], b = hs[0];
      while (porHora[(a + 23) % 24] >= umbral && lista.includes((a + 23) % 24)) a = (a + 23) % 24;
      while (porHora[(b + 1) % 24] >= umbral && lista.includes((b + 1) % 24)) b = (b + 1) % 24;
      return [a, (b + 1) % 24];
    };
    const franjas = [franja([16, 17, 18, 19, 20, 21, 22, 23]), franja([0, 1, 2, 3, 4, 5, 6, 7, 8])].filter(Boolean);
    const total = pasos.length * escala;
    const redondeo = total < 10 ? 1 : total < 200 ? 10 : 100;
    return { total: Math.round(total / redondeo) * redondeo, enOrbita: f.total, franjas, dia };
  }

  // Lanzamientos de Starlink recientes: los satélites recién lanzados van bajos y en fila («tren»)
  function gruposStarlink(lista) {
    const g = {};
    lista.forEach((x) => { const k = x.OBJECT_ID.slice(0, 8); (g[k] = g[k] || []).push(x); });
    return Object.keys(g).map((k) => {
      const v = g[k];
      const edades = v.map((x) => x.REV_AT_EPOCH / x.MEAN_MOTION + (Date.now() - Date.parse(x.EPOCH + 'Z')) / 864e5).sort((a, b) => a - b);
      const mm = v.map((x) => x.MEAN_MOTION).sort((a, b) => a - b);
      const edad = edades[Math.floor(edades.length / 2)], mov = mm[Math.floor(mm.length / 2)];
      return { lanzamiento: k, n: v.length, edad, tren: edad <= 10, bajos: mov >= 15.55, sats: v };
    }).filter((x) => x.n >= 5 && x.bajos && x.edad <= 45).sort((a, b) => a.edad - b.edad);
  }

  // ---------- pasos visibles: satélite iluminado por el sol, cielo oscuro en la casa y más de 10° sobre el horizonte ----------
  async function calcularPasos(objetos, opciones) {
    opciones = opciones || {};
    const S = window.satellite;
    const gd = { latitude: OBS.lat * RAD, longitude: OBS.lon * RAD, height: OBS.altM / 1000 };
    const obsEcf = S.geodeticToEcf(gd);
    const PASO = opciones.paso || 30; // segundos
    const ini = opciones.desde || Date.now() - 10 * 60e3;
    const n = Math.ceil(((opciones.hasta || Date.now() + DIAS_PASOS * 864e5) - ini) / 1000 / PASO);
    // El sol, una vez para todos los satélites
    const pasos = [];
    for (let i = 0; i < n; i++) {
      const fecha = new Date(ini + i * PASO * 1000);
      const gmst = S.gstime(fecha);
      const sol = S.sunPos(S.jday(fecha)).rsun;
      const solKm = { x: sol.x * 149597870.7, y: sol.y * 149597870.7, z: sol.z * 149597870.7 };
      const elSol = S.ecfToLookAngles(gd, S.eciToEcf(solKm, gmst)).elevation / RAD;
      pasos.push({ fecha, gmst, sol, solKm, elSol, util: elSol < -6 && elSol > -40 });
    }
    const resultado = [];
    for (const o of objetos) {
      let rec;
      try { rec = o.tle ? S.twoline2satrec(o.tle[0], o.tle[1]) : S.json2satrec(o.omm); } catch (e) { continue; }
      let seg = null;
      const minEl = opciones.minEl || 15;
      const cerrar = () => {
        if (seg && seg.maxEl >= minEl && seg.fin - seg.ini >= 50e3) resultado.push(Object.assign({}, o.info, seg, { src: o }));
        seg = null;
      };
      for (const p of pasos) {
        if (!p.util) { cerrar(); continue; }
        let pv; try { pv = S.propagate(rec, p.fecha); } catch (e) { pv = null; }
        if (!pv || !pv.position || typeof pv.position !== 'object') { cerrar(); continue; }
        const pos = pv.position;
        const la = S.ecfToLookAngles(gd, S.eciToEcf(pos, p.gmst));
        const el = la.elevation / RAD;
        if (el < 10 || S.shadowFraction(p.sol, pos) > 0.5) { cerrar(); continue; }
        // brillo: distancia y ángulo de fase (sol–satélite–observador)
        const obsEci = S.ecfToEci(obsEcf, p.gmst);
        const a = { x: p.solKm.x - pos.x, y: p.solKm.y - pos.y, z: p.solKm.z - pos.z };
        const b = { x: obsEci.x - pos.x, y: obsEci.y - pos.y, z: obsEci.z - pos.z };
        const la1 = Math.hypot(a.x, a.y, a.z), lb = Math.hypot(b.x, b.y, b.z);
        const fase = Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (la1 * lb))));
        const F = Math.max(1e-3, (Math.sin(fase) + (Math.PI - fase) * Math.cos(fase)));
        const mag = o.info.std + 5 * Math.log10(la.rangeSat / 1000) - 2.5 * Math.log10(F);
        const az = la.azimuth / RAD;
        if (!seg) seg = { ini: p.fecha, azIni: az, elIni: el, maxEl: el, tMax: p.fecha, azMax: az, mag };
        seg.fin = p.fecha; seg.azFin = az; seg.elFin = el;
        if (el > seg.maxEl) { seg.maxEl = el; seg.tMax = p.fecha; seg.azMax = az; }
        if (mag < seg.mag) seg.mag = mag;
      }
      cerrar();
      await dormir(); // deja respirar a la pantalla
    }
    return resultado;
  }

  // Los Starlink de un mismo lanzamiento que pasan seguidos se cuentan como un solo paso
  function agruparStarlink(pasos, grupo) {
    const lista = pasos.filter((p) => p.lanzamiento === grupo.lanzamiento).sort((a, b) => a.ini - b.ini);
    const out = [];
    lista.forEach((p) => {
      const ult = out[out.length - 1];
      if (ult && p.ini - ult.fin <= 5 * 60e3) {
        if (p.fin >= ult.fin) { ult.fin = p.fin; ult.azFin = p.azFin; ult.elFin = p.elFin; }
        if (p.maxEl > ult.maxEl) { ult.maxEl = p.maxEl; ult.tMax = p.tMax; ult.azMax = p.azMax; ult.src = p.src; }
        ult.mag = Math.min(ult.mag, p.mag); ult.n++;
      } else out.push(Object.assign({}, p, { n: 1 }));
    });
    return out.filter((p) => p.n >= (grupo.tren ? 3 : 2));
  }

  // ---------- planetas, lluvias, eclipses y conjunciones (astronomy-engine) ----------
  const A = () => window.Astronomy;
  function observador() { return new (A().Observer)(OBS.lat, OBS.lon, OBS.altM); }
  function horizonte(cuerpo, fecha, obs) {
    const eq = A().Equator(cuerpo, fecha, obs, true, true);
    const h = A().Horizon(fecha, obs, eq.ra, eq.dec, 'normal');
    return { alt: h.altitude, az: h.azimuth, vec: eq.vec };
  }

  // Noche de un día: de las 17:00 de ese día a las 8:00 del siguiente
  function planetasNoche(isoDia) {
    const obs = observador(), out = [];
    const ini = new Date(isoDia + 'T17:00:00');
    const muestras = [];
    for (let m = 0; m <= 15 * 60; m += 15) {
      const f = new Date(ini.getTime() + m * 60e3);
      muestras.push({ f, sol: horizonte('Sun', f, obs).alt });
    }
    PLANETAS.forEach(([id, nombre, icono]) => {
      let primero = null, ultimo = null, mejor = null;
      muestras.forEach((s) => {
        const umbral = id === 'Mercury' || id === 'Venus' ? -4 : -7;
        if (s.sol > umbral) return;
        const h = horizonte(id, s.f, obs);
        if (h.alt < 8) return;
        if (!primero) primero = s.f;
        ultimo = s.f;
        if (!mejor || h.alt > mejor.alt) mejor = { f: s.f, alt: h.alt, az: h.az };
      });
      if (!mejor) return;
      const mag = A().Illumination(id, mejor.f).mag;
      out.push({ id, nombre, icono, desde: primero, hasta: ultimo, mejor, mag });
    });
    return out.sort((a, b) => a.mag - b.mag);
  }

  function lunaIlum(fecha) { return A().Illumination('Moon', fecha).phase_fraction; }

  function proximasLluvias(desde, dias) {
    const out = [], obs = observador();
    [desde.getFullYear(), desde.getFullYear() + 1].forEach((y) => LLUVIAS.forEach((l) => {
      const pico = new Date(`${y}-${l.pico}T03:00:00`);
      const d = (pico - desde) / 864e5;
      if (d < -1 || d > dias) return;
      const il = lunaIlum(pico), alta = horizonte('Moon', pico, obs).alt > 0;
      const lunaTxt = il < 0.25 || !alta ? 'La luna casi no molesta: buen año para verla.'
        : il < 0.6 ? `Luna al ${Math.round(il * 100)}%: se verán menos, busca un sitio sin luna directa.`
          : `Luna al ${Math.round(il * 100)}%: molesta bastante, solo se verán las más brillantes.`;
      out.push({ tipo: 'lluvia', id: l.id, fecha: pico, icono: '🌠', titulo: `Lluvia de estrellas: ${l.nombre}`,
        texto: `Máximo la noche del ${diaLargo(new Date(pico.getTime() - 864e5))} al ${diaLargo(pico)}, ${l.hora}. Hasta unas ${l.thz} estrellas fugaces por hora con cielo perfecto (en la práctica, bastantes menos).`,
        extra: lunaTxt, bueno: il < 0.4 || !alta,
        brj: { objetivos: [
          { nombre: 'Radiante ahora', icono: '🌠', vivo: (f) => B().fijo(l.ra, l.dec)(f), principal: true },
          { nombre: 'En el máximo', icono: '⭐', vivo: () => B().fijo(l.ra, l.dec)(pico), hora: `Madrugada del ${diaLargo(pico)}, a las ${P().hora(pico)}.` }
        ], nota: 'Las estrellas fugaces parecen salir de este punto (el radiante), pero cruzan todo el cielo: mira a unos 40° de él, hacia la zona más oscura. Cuanto más alto está el radiante, más se ven.' } });
    }));
    return out;
  }

  function proximosEclipses(desde, anios) {
    const out = [], obs = observador(), hasta = new Date(desde.getTime() + anios * 365 * 864e5);
    try {
      let e = A().SearchLunarEclipse(desde);
      for (let i = 0; i < 12 && e.peak.date < hasta; i++) {
        const alt = horizonte('Moon', e.peak.date, obs).alt;
        if (alt > 0 && e.kind !== 'penumbral') {
          out.push({ tipo: 'eclipse', fecha: e.peak.date, icono: '🌘',
            titulo: e.kind === 'total' ? 'Eclipse total de Luna' : 'Eclipse parcial de Luna',
            texto: `Máximo a las ${P().hora(e.peak.date)}${e.kind === 'total' ? `; la Luna se pone rojiza durante unos ${Math.round(e.sd_total * 2)} minutos` : ''}. Se ve sin protección, a simple vista.`,
            bueno: true, brj: { objetivos: [
              Object.assign({ nombre: 'En el máximo', icono: '🌘', principal: true, hora: `Máximo a las ${P().hora(e.peak.date)}.` }, vivoCuerpo('Moon')(e.peak.date)),
              { nombre: 'La Luna ahora', icono: '🌙', vivo: vivoCuerpo('Moon') }] } });
        }
        e = A().NextLunarEclipse(e.peak);
      }
    } catch (err) { /* sin eclipses */ }
    try {
      let s = A().SearchLocalSolarEclipse(desde, obs);
      for (let i = 0; i < 12 && s.peak.time.date < hasta; i++) {
        if (s.peak.altitude > 0) {
          const pct = Math.round(s.obscuration * 100);
          out.push({ tipo: 'eclipse', fecha: s.peak.time.date, icono: '🌒',
            titulo: s.kind === 'total' ? 'Eclipse total de Sol' : s.kind === 'annular' ? 'Eclipse anular de Sol' : 'Eclipse parcial de Sol',
            texto: `Desde la casa, el Sol se tapa un ${pct}% a las ${P().hora(s.peak.time.date)}. ⚠️ Mirarlo solo con gafas de eclipse homologadas.`,
            bueno: true, brj: { objetivos: [
              Object.assign({ nombre: 'En el máximo', icono: '🌒', principal: true, hora: `Máximo a las ${P().hora(s.peak.time.date)}.` }, vivoCuerpo('Sun')(s.peak.time.date)),
              { nombre: 'El Sol ahora', icono: '☀️', vivo: vivoCuerpo('Sun') }], nota: '⚠️ No mires nunca al Sol sin gafas de eclipse homologadas: usa la brújula para orientarte y el trípode, no los ojos.' } });
        }
        s = A().NextLocalSolarEclipse(s.peak.time, obs);
      }
    } catch (err) { /* sin eclipses */ }
    return out;
  }

  function separacion(a, b) {
    const d = (a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z));
    return Math.acos(Math.max(-1, Math.min(1, d))) / RAD;
  }
  function proximasConjunciones(desde, dias) {
    const obs = observador(), cuerpos = ['Moon', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Mercury'];
    const PASO_H = 2, n = dias * 24 / PASO_H, serie = [];
    for (let i = 0; i <= n; i++) {
      const f = new Date(desde.getTime() + i * PASO_H * 3600e3);
      const v = {}; cuerpos.forEach((c) => { v[c] = A().Equator(c, f, obs, true, true).vec; });
      serie.push({ f, v });
    }
    const out = [];
    for (let i = 0; i < cuerpos.length; i++) for (let j = i + 1; j < cuerpos.length; j++) {
      const a = cuerpos[i], b = cuerpos[j], limite = a === 'Moon' ? 4 : 2.5;
      if (b === 'Mercury' && a !== 'Venus' && a !== 'Moon') continue;
      const sep = serie.map((s) => separacion(s.v[a], s.v[b]));
      for (let k = 1; k < sep.length - 1; k++) {
        if (!(sep[k] <= sep[k - 1] && sep[k] < sep[k + 1] && sep[k] < limite)) continue;
        // ¿se ve esa noche? buscamos la mejor hora con cielo oscuro y los dos altos
        const centro = serie[k].f;
        let mejor = null;
        for (let m = -14 * 60; m <= 14 * 60; m += 20) {
          const f = new Date(centro.getTime() + m * 60e3);
          const sol = horizonte('Sun', f, obs).alt; if (sol > -6) continue;
          const ha = horizonte(a, f, obs), hb = horizonte(b, f, obs);
          const baja = Math.min(ha.alt, hb.alt); if (baja < 8) continue;
          const sepF = separacion(ha.vec, hb.vec);
          if (sepF > limite + 1) continue;
          const nota = baja - sepF * 3;
          if (!mejor || nota > mejor.nota) mejor = { f, nota, sep: sepF, az: (ha.az + hb.az) / 2, alt: baja };
        }
        if (!mejor) continue;
        out.push({ tipo: 'conjuncion', fecha: mejor.f, icono: a === 'Moon' ? '🌙' : '✨',
          titulo: `${NOMBRE_ASTRO[a][0].toUpperCase() + NOMBRE_ASTRO[a].slice(1)} y ${NOMBRE_ASTRO[b]}, juntos`,
          texto: `${diaLargo(mejor.f)} hacia las ${P().hora(mejor.f)}, mirando al ${rumbo(mejor.az)}: separados ${mejor.sep < 1 ? 'menos de 1°' : 'unos ' + Math.round(mejor.sep) + '°'} (un dedo con el brazo estirado mide 1°). Se ve a simple vista.`,
          bueno: true, brj: { objetivos: [
            { nombre: 'Hacia las ' + P().hora(mejor.f), icono: a === 'Moon' ? '🌙' : '✨', az: mejor.az, alt: mejor.alt, principal: true, hora: `${diaLargo(mejor.f)} hacia las ${P().hora(mejor.f)}.` },
            { nombre: NOMBRE_ASTRO[a][0].toUpperCase() + NOMBRE_ASTRO[a].slice(1) + ' ahora', icono: a === 'Moon' ? '🌙' : '⭐', vivo: vivoCuerpo(a) }] } });
      }
    }
    return out;
  }

  // ---------- brújula (brujula.js) ----------
  const B = () => window.PABrujula;
  const vivoCuerpo = (id) => (f) => { const h = horizonte(id, f, observador()); return { az: h.az, alt: h.alt }; };
  function vivoSatelite(p) {
    const S = window.satellite; if (!S || !p.src) return null;
    let rec; try { rec = p.src.tle ? S.twoline2satrec(p.src.tle[0], p.src.tle[1]) : S.json2satrec(p.src.omm); } catch (e) { return null; }
    const gd = { latitude: OBS.lat * RAD, longitude: OBS.lon * RAD, height: OBS.altM / 1000 };
    return (f) => {
      const pv = S.propagate(rec, f);
      if (!pv || !pv.position || typeof pv.position !== 'object') return null;
      const la = S.ecfToLookAngles(gd, S.eciToEcf(pv.position, S.gstime(f)));
      return { az: la.azimuth / RAD, alt: la.elevation / RAD };
    };
  }
  function botonPaso(p) {
    if (!B()) return '';
    const pa = P(), ahora = new Date(), obj = [];
    const vivo = p.ini - ahora < 15 * 60e3 && p.fin > ahora ? vivoSatelite(p) : null;
    const enCurso = vivo && p.ini <= ahora;
    if (vivo) obj.push({ nombre: enCurso ? 'Ahora' : 'En directo', icono: '🛰️', vivo, principal: enCurso });
    obj.push({ nombre: 'Aparece ' + pa.hora(p.ini), icono: '↗️', az: p.azIni, alt: p.elIni != null ? p.elIni : 10, principal: !enCurso, hora: `Sale a las ${pa.hora(p.ini)}.` });
    obj.push({ nombre: 'Más alto ' + pa.hora(p.tMax), icono: '⬆️', az: p.azMax, alt: p.maxEl, hora: `A las ${pa.hora(p.tMax)}.` });
    obj.push({ nombre: 'Se va ' + pa.hora(p.fin), icono: '↘️', az: p.azFin, alt: p.elFin != null ? p.elFin : 10, hora: `Desaparece a las ${pa.hora(p.fin)}.` });
    return B().boton({
      titulo: '🛰️ ' + p.nombre, sub: `${pa.nombreDia(pa.hoyISOde(p.ini))}, de ${pa.hora(p.ini)} a ${pa.hora(p.fin)}`, objetivos: obj, cada: vivo ? 1000 : 2000,
      nota: 'Colócate un minuto antes mirando a «Aparece»: saldrá por ahí, cerca del horizonte, y cruzará el cielo hacia «Se va». Es un punto de luz que avanza sin parpadear.'
    }, '🧭 Dónde mirar');
  }
  function botonPlaneta(x) {
    if (!B()) return '';
    const pa = P(), vivo = vivoCuerpo(x.id), ahora = new Date();
    const alto = ahora >= x.desde && ahora <= new Date(x.hasta.getTime() + 15 * 60e3) && vivo(ahora).alt > 5;
    return B().boton({
      titulo: `${x.icono} ${x.nombre}`, sub: `Se ve de ${pa.hora(x.desde)} a ${pa.hora(new Date(x.hasta.getTime() + 15 * 60e3))}`,
      objetivos: [{ nombre: 'Ahora', icono: x.icono, vivo, principal: alto }, { nombre: 'Mejor, ' + pa.hora(x.mejor.f), icono: '⭐', az: x.mejor.az, alt: x.mejor.alt, principal: !alto, hora: `Mejor hacia las ${pa.hora(x.mejor.f)}.` }],
      nota: 'Los planetas brillan fijos, sin parpadear como las estrellas.'
    }, '🧭 Dónde');
  }

  const diaLargo = (f) => f.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

  // ---------- carga y cálculo ----------
  async function iniciar() {
    if (est.iniciado) return;
    est.iniciado = true;
    try {
      await Promise.all(VENDOR.map(cargarScript));
    } catch (e) { est.error = 'No se han podido cargar las herramientas de cálculo del cielo.'; avisar(); return; }
    // Planetas, lluvias, eclipses y conjunciones (no necesitan internet)
    try {
      const ahora = new Date();
      est.cielo = {
        lluvias: proximasLluvias(ahora, 45),
        eclipses: proximosEclipses(ahora, 3),
        conjunciones: proximasConjunciones(ahora, 30)
      };
    } catch (e) { est.cielo = { lluvias: [], eclipses: [], conjunciones: [] }; }
    avisar();
    // Satélites (necesitan las órbitas del día)
    try {
      const o = await orbitas();
      const grupos = gruposStarlink(o.starlink || []);
      est.starlink = grupos;
      const objetos = (o.estaciones || []).map((x) => ({ omm: x, info: Object.assign({ tipo: 'estacion' }, ESTACIONES[x.NORAD_CAT_ID]) }));
      grupos.forEach((g) => g.sats.forEach((x) => objetos.push({ omm: x, info: {
        tipo: 'starlink', lanzamiento: g.lanzamiento, tren: g.tren, icono: '🛰️',
        nombre: g.tren ? 'Tren de satélites Starlink' : 'Satélites Starlink recién lanzados', corto: 'Starlink',
        std: g.tren ? 3.0 : 4.5 } })));
      const crudos = await calcularPasos(objetos);
      const estaciones = crudos.filter((p) => p.tipo === 'estacion').map((p) => Object.assign(p, { n: 1 }));
      const sl = [].concat(...grupos.map((g) => agruparStarlink(crudos, g))).filter((p) => p.mag <= 5);
      est.pasos = estaciones.concat(sl).filter((p) => p.mag <= 4.5 || p.tipo === 'starlink').sort((a, b) => a.ini - b.ini);
      est.epoca = (o.estaciones && o.estaciones[0] ? o.estaciones[0].EPOCH : new Date(o.t).toISOString()).slice(0, 10);
      est.calculado = new Date();
      est.listo = true;
    } catch (e) { est.error = e.message || 'No he podido calcular los satélites.'; }
    avisar();
    // La flota de Starlink, aparte y sin prisa (solo cuenta cuántos pasan)
    try { est.flota = await contarFlota(); } catch (e) { est.flota = null; }
    if (est.flota) avisar();
  }
  function avisar() {
    const pa = P(); if (!pa) return;
    if (['noche', 'hoy', 'inicio'].includes(pa.vista())) pa.repintar();
  }

  // =====================================================================
  //  PINTAR
  // =====================================================================
  // La «noche de hoy»: si es de madrugada, la que empezó ayer
  const diaNoche = () => { const pa = P(), h = new Date().getHours(); return h < 7 ? pa.masDias(pa.hoyISO(), -1) : pa.hoyISO(); };

  function nubesNoche(isoDia) {
    const pa = P(), v = [];
    for (let hh = 21; hh <= 26; hh++) {
      const t = new Date(isoDia + 'T00:00:00'); t.setHours(hh, 0, 0, 0);
      const x = pa.datoHora('cloud_cover', t); if (x != null) v.push(x);
    }
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  }

  function veredicto() {
    const pa = P(), dia = diaNoche(), nubes = nubesNoche(dia), noches = pa.nochesEstrellas();
    const n = noches.find((x) => x.dia === dia) || noches[0];
    const lluvia = pa.datoHora('precipitation_probability', new Date(dia + 'T22:00:00'));
    if (nubes == null) return { clase: '', icono: '🌙', titulo: 'Esta noche: sin previsión de nubes todavía', texto: 'Cuando cargue el tiempo te digo si merece la pena salir a mirar el cielo.' };
    if (nubes >= 70 || (lluvia != null && lluvia >= 60)) return { clase: 'peligro', icono: '☁️', titulo: 'Esta noche no', texto: `Cielo cubierto (${nubes}% de nubes entre las 21:00 y las 2:00)${lluvia >= 60 ? ' y probable lluvia' : ''}. Mira abajo qué noche de la semana pinta mejor.` };
    if (nubes >= 35) return { clase: '', icono: '⛅', titulo: 'Esta noche, a ratos', texto: `Nubes a ratos (${nubes}%). Puedes ver la Luna, los planetas y los satélites más brillantes entre claros.` };
    const oscuras = n && n.valor[1] !== 'Mala';
    const il = pa.iluminacionLuna(new Date(dia + 'T23:00:00'));
    if (oscuras) return { clase: 'ok', icono: '✅', titulo: 'Esta noche sí: cielo oscuro', texto: `Despejado (${nubes}% de nubes) y con poca luna (${Math.round(il.fraccion * 100)}%). Noche buena para estrellas${n.vl ? ' y Vía Láctea' : ''}.` };
    return { clase: 'ok', icono: '🌕', titulo: 'Esta noche sí, con luna', texto: `Despejado (${nubes}% de nubes), pero la Luna (${Math.round(il.fraccion * 100)}%) aclara el cielo: bien para la Luna, los planetas y los satélites; peor para la Vía Láctea.` };
  }

  function nubesA(fecha) {
    const x = P().datoHora('cloud_cover', fecha);
    if (x == null) return '';
    return x < 25 ? ` · ✅ despejado (${x}% nubes)` : x < 60 ? ` · ⛅ algunas nubes (${x}%)` : ` · ☁️ nublado (${x}%), difícil`;
  }

  function tarjetaPaso(p, extra) {
    const pa = P(), esc = pa.esc;
    const dur = Math.max(1, Math.round((p.fin - p.ini) / 60e3));
    const quien = p.tren ? `Unos ${p.n} satélites en fila, uno detrás de otro` : `${p.n} satélites Starlink, sueltos y seguidos`;
    const titulo = '🛰️ ' + p.nombre;
    return `<article class="plan paso" style="--c:${COLOR}">
      ${extra && extra.porque ? `<div class="porque">${extra.porque}</div>` : ''}
      <div class="fila"><h3>${esc(titulo)}</h3><span class="km">${pa.hora(p.ini)}</span></div>
      <div class="meta">${esc(pa.nombreDia(pa.hoyISOde(p.ini)))} · de ${pa.hora(p.ini)} a ${pa.hora(p.fin)} (${dur} min)${nubesA(p.tMax)}</div>
      <div class="detalle">${p.tipo === 'starlink' ? esc(quien) + '.<br>' : ''}↗️ Aparece por el <b>${rumbo(p.azIni)}</b>, pasa ${textoAltura(p.maxEl)} (${Math.round(p.maxEl)}°) por el ${rumbo(p.azMax)} a las ${pa.hora(p.tMax)} y se va por el <b>${rumbo(p.azFin)}</b>.<br>
      💡 ${textoBrillo(p.mag)} (magnitud ${fmtMag(p.mag)}). Es un punto de luz que avanza sin parpadear.</div>
      ${botonPaso(p)}
      <div class="fuente">Órbitas: ${pa.enlace(FUENTE_ORBITAS, 'CelesTrak')} del ${pa.fechaCorta(est.epoca)} · calculado en tu móvil ${pa.hora(est.calculado)}</div>
    </article>`;
  }

  function tarjetaCielo(x) {
    const pa = P(), esc = pa.esc;
    return `<article class="plan" style="--c:${COLOR}">
      <div class="fila"><h3>${x.icono} ${esc(x.titulo)}</h3><span class="km">${esc(cuando(x.fecha))}</span></div>
      <div class="detalle">${esc(x.texto)}${x.extra ? '<br>' + esc(x.extra) : ''}</div>
      ${x.brj && B() ? B().boton(Object.assign({ titulo: `${x.icono} ${x.titulo}`, sub: cuando(x.fecha) }, x.brj), '🧭 Dónde mirar') : ''}
      <div class="fuente">Calculado en tu móvil con ${pa.enlace('https://github.com/cosinekitty/astronomy', 'Astronomy Engine')}${x.tipo === 'lluvia' ? ' · fechas de la ' + pa.enlace('https://www.imo.net/resources/calendar/', 'IMO') : ''} · ${pa.fechaCorta(pa.hoyISO())}</div>
    </article>`;
  }
  function cuando(f) {
    const pa = P(), d = Math.round((Date.parse(pa.hoyISOde(f) + 'T12:00:00') - Date.parse(pa.hoyISO() + 'T12:00:00')) / 864e5);
    if (d <= 0) return 'Hoy'; if (d === 1) return 'Mañana'; if (d < 7) return `En ${d} días`;
    return f.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: d > 300 ? 'numeric' : undefined });
  }

  function pintar() {
    const pa = P(), esc = pa.esc, puntos = [];
    iniciar();
    const v = veredicto(), dia = diaNoche();
    let html = `<div class="aviso veredicto ${v.clase}"><b>${v.icono} ${esc(v.titulo)}</b><div class="meta">${esc(v.texto)}</div></div>`;

    // Datos de esta noche
    const ahora = new Date(), il = pa.iluminacionLuna(ahora), [icoLuna, fase] = pa.nombreFase(il.fase, il.fraccion);
    const luna = pa.cruces(pa.alturaLuna, dia, 0.13), lunaMan = pa.cruces(pa.alturaLuna, pa.masDias(dia, 1), 0.13);
    const horaLuna = (a, b) => a ? pa.hora(a) : b ? 'mañ. ' + pa.hora(b) : '—';
    const astro = pa.cruces(pa.alturaSol, dia, -18), astroMan = pa.cruces(pa.alturaSol, pa.masDias(dia, 1), -18);
    const noche = pa.nochesEstrellas().find((x) => x.dia === dia);
    const nubes = nubesNoche(dia);
    html += '<div class="datos-foto">' +
      `<div class="dato"><small>${icoLuna} Luna</small><b>${esc(fase)} · ${Math.round(il.fraccion * 100)}%</b><span>sale ${horaLuna(luna.sube, lunaMan.sube)} · se pone ${horaLuna(luna.baja, lunaMan.baja)}</span>${B() ? B().botonLuna() : ''}</div>` +
      `<div class="dato"><small>🌑 Noche cerrada</small><b>${pa.hora(astro.baja)} – ${pa.hora(astroMan.sube)}</b><span>sin rastro de luz del sol</span></div>` +
      `<div class="dato"><small>🌌 Vía Láctea</small><b>${noche && noche.vl ? noche.vl : 'No se ve'}</b><span>${noche && noche.vl ? 'el centro, hacia el sur' : 'el centro sale de marzo a octubre'}</span>${noche && noche.vl && B() ? B().botonViaLactea(noche.vl) : ''}</div>` +
      `<div class="dato"><small>☁️ Nubes de noche</small><b>${nubes == null ? '—' : nubes + '%'}</b><span>de 21:00 a 2:00 · Open-Meteo</span></div>` +
      '</div>';

    // Satélites
    html += '<h2 class="seccion">🛰️ Satélites que se ven</h2>';
    if (est.error) html += `<p class="vacio">${esc(est.error)}</p>`;
    else if (!est.listo) html += '<p class="vacio">Calculando las órbitas de los satélites…</p>';
    else {
      const proximos = est.pasos.filter((p) => p.fin > ahora);
      const sl = est.starlink || [];
      const tren = sl.find((g) => g.tren);
      html += `<p class="nota">Solo pasos de noche, con el satélite iluminado por el sol y por encima de 15°. Los horarios son fiables para ${DIAS_PASOS} días y pueden moverse un minuto; ve 5 minutos antes.</p>`;
      if (tren) html += `<div class="aviso ok">🚂 <b>¡Hay tren de Starlink!</b><div class="meta">Lanzamiento de hace ${Math.max(1, Math.round(tren.edad))} días: ${tren.n} satélites en fila. Se ve como una fila de luces que cruza el cielo y solo dura unos días, hasta que se separan.</div></div>`;
      else html += `<p class="nota">🚂 Ahora no hay «tren» de Starlink a la vista: solo se forma 1 o 2 semanas después de cada lanzamiento. La app lo detecta sola y te lo pondrá aquí.${proximos.some((p) => p.tipo === 'starlink') ? ' Abajo salen los Starlink de lanzamientos recientes que aún van bajos: son más débiles.' : ''}</p>`;
      const f = est.flota;
      if (f && f.dia === dia && f.total > 0) {
        const h = (x) => String(x).padStart(2, '0') + ':00';
        const fr = f.franjas.map((x) => `de ${h(x[0])} a ${h(x[1])}`).join(' y ');
        html += `<div class="aviso">🛰️ <b>Esta noche pasan por encima unos ${f.total.toLocaleString('es-ES')} Starlink en funcionamiento</b>` +
          `<div class="meta">${fr ? `Sobre todo ${fr}, cuando ya es de noche aquí pero a ellos aún les da el sol. ` : ''}Casi todos son muy débiles: con cielo muy oscuro, lejos de farolas y tras 15 minutos a oscuras, se distinguen algunos como estrellas tenues que avanzan en línea recta, sin parpadear. Cuenta aproximada, hecha con una muestra de los ${f.enOrbita.toLocaleString('es-ES')} que hay en órbita.</div></div>`;
      }
      if (!proximos.length) html += '<p class="vacio">No hay pasos visibles en los próximos días.</p>';
      let diaAnt = '';
      proximos.forEach((p) => {
        const d = pa.hoyISOde(p.ini);
        if (d !== diaAnt) { html += `<div class="dia">${esc(pa.nombreDia(d))}</div>`; diaAnt = d; }
        html += tarjetaPaso(p);
      });
    }

    // Planetas
    if (window.Astronomy) {
      const pl = planetasNoche(dia);
      html += '<h2 class="seccion">🪐 Planetas esta noche</h2>';
      html += pl.length ? '<table class="noches">' + pl.map((x) =>
        `<tr><td>${x.icono} ${esc(x.nombre)}</td><td>de ${pa.hora(x.desde)} a ${pa.hora(new Date(x.hasta.getTime() + 15 * 60e3))}<br><small>mejor hacia las ${pa.hora(x.mejor.f)}, ${textoAltura(x.mejor.alt)} al ${rumbo(x.mejor.az)}</small><br>${botonPlaneta(x)}</td><td>${textoBrillo(x.mag).split(/[,:]/)[0]}</td></tr>`).join('') + '</table>' +
        '<p class="nota">Los planetas no parpadean como las estrellas. Con prismáticos se ven las lunas de Júpiter.</p>'
        : '<p class="nota">Esta noche no hay planetas brillantes a buena altura.</p>';

      // Próximamente
      const c = est.cielo || { lluvias: [], eclipses: [], conjunciones: [] };
      const prox = c.lluvias.concat(c.conjunciones, c.eclipses).filter((x) => x.fecha > new Date(ahora.getTime() - 12 * 3600e3)).sort((a, b) => a.fecha - b.fecha);
      html += '<h2 class="seccion">📅 Próximamente en el cielo</h2>';
      html += prox.length ? prox.slice(0, 12).map(tarjetaCielo).join('') : '<p class="nota">Nada especial en las próximas semanas.</p>';
    } else if (!est.error) html += '<p class="vacio">Calculando planetas, lluvias de estrellas y eclipses…</p>';

    // Noches de la semana
    const noches = pa.nochesEstrellas();
    html += '<h2 class="seccion">🌌 Noches para estrellas</h2><p class="nota">Cielo oscuro = sin sol, sin luna (o casi) y con pocas nubes entre las 21:00 y las 5:00.</p><table class="noches">' +
      noches.map((x) => `<tr><td>${esc(pa.diaSemanaCorto(x.dia))}</td><td>${x.valor[0]} ${esc(x.valor[1])}${x.sinDato ? ' (sin previsión de nubes)' : ''}${x.vl ? `<br><small>🌌 Vía Láctea ${x.vl}</small>` : ''}</td><td>${x.luna[0]} ${x.pct}%</td></tr>`).join('') + '</table>';

    // Lugares
    html += '<h2 class="seccion">🔭 Dónde mirar el cielo</h2><p class="nota">La Sierra de Aracena tiene cielos muy oscuros (Sierra Morena es Reserva y Destino Starlight). Aléjate de las farolas, deja que la vista se acostumbre 15 minutos y lleva abrigo: arriba refresca.</p>';
    html += pa.bloque('', pa.cerca((p) => ['Mirador', 'Cumbre'].includes(p.tipo)).slice(0, 8), puntos, { color: COLOR });
    const guiadas = pa.cerca((p) => (p.etiquetas || []).includes('estrellas') && !['Mirador', 'Cumbre'].includes(p.tipo));
    if (guiadas.length) html += pa.bloque('🧑‍🏫 Observación del cielo', guiadas.slice(0, 6), puntos, { color: COLOR });
    html += `<div class="acciones grande">${pa.enlace(pa.buscarGoogle('observación astronómica guiada Sierra de Aracena'), '🧑‍🏫 Buscar observaciones astronómicas guiadas')}${pa.enlace(pa.buscarMaps('observatorio astronómico', 9), '🔭 Observatorios en Google Maps')}</div>`;

    html += pa.bloque('🏰 Paseo de noche: castillos y fortalezas', pa.cerca((p) => ['Castillo', 'Fortaleza'].includes(p.tipo)).slice(0, 6), puntos, { color: COLOR, nota: '🌙 Muchos se iluminan de noche: buen paseo después de cenar.' });

    // Berrea y otras cosas de temporada al anochecer
    const tem = pa.temporadaDelMes(pa.mesActual()).filter((t) => ['t-berrea'].includes(t.id));
    if (tem.length) html += '<h2 class="seccion">🦌 Al anochecer</h2>' + tem.map(pa.tarjetaTemporada).join('');

    // Eventos de noche hasta el domingo
    const evs = pa.eventosHoy().proximos.filter((ev) => ev.inicio.length > 10 && +ev.inicio.slice(11, 13) >= 20);
    if (evs.length) {
      html += '<h2 class="seccion">🎶 Eventos por la noche</h2>' + evs.map((ev) => pa.tarjetaEvento(ev, pa.COLORES.evento)).join('');
      evs.forEach((ev) => puntos.push({ p: ev, color: pa.COLORES.evento, sub: '🎶 ' + pa.nombreDia(ev.inicio.slice(0, 10)) }));
    }

    // Cenar y tomar algo
    const abiertos = pa.cerca((p) => p.categoria === 'comer' && /Restaurante|Bar|Pub|Terraza/.test(p.tipo) && pa.abiertoAhora(p.horario) === true);
    html += '<h2 class="seccion">🍷 Cenar y tomar algo</h2>';
    html += abiertos.length ? pa.bloque('Abiertos ahora', abiertos.slice(0, 8), puntos)
      : '<p class="nota">No hay sitios con horario publicado abiertos ahora mismo. Estos son los más cercanos: llama antes.</p>' +
        pa.bloque('', pa.cerca((p) => p.categoria === 'comer' && /Restaurante|Bar|Pub/.test(p.tipo)).slice(0, 6), puntos);

    pa.lista().innerHTML = html;
    return puntos;
  }

  // ---------- trocitos para otras secciones ----------
  // «Hoy y finde»: un resumen de esta noche
  function resumenHoy() {
    const pa = P(); iniciar();
    const v = veredicto(), ahora = new Date(), dia = diaNoche();
    const finNoche = new Date(pa.masDias(dia, 1) + 'T08:00:00');
    const items = [];
    est.pasos.filter((p) => p.fin > ahora && p.ini < finNoche && (p.mag <= 3 || p.tren)).slice(0, 2)
      .forEach((p) => items.push(`🛰️ <b>${pa.hora(p.ini)}</b> ${pa.esc(p.tipo === 'starlink' ? (p.tren ? 'tren de Starlink' : 'Starlink') : p.corto === 'ISS' ? 'Estación Espacial Internacional' : p.nombre)}: del ${rumbo(p.azIni)} al ${rumbo(p.azFin)}`));
    if (window.Astronomy) {
      planetasNoche(dia).slice(0, 2).forEach((x) => items.push(`${x.icono} ${pa.esc(x.nombre)} desde las ${pa.hora(x.desde)}, al ${rumbo(x.mejor.az)}`));
      const c = est.cielo; if (c) c.lluvias.concat(c.conjunciones, c.eclipses).filter((x) => x.fecha > ahora && x.fecha - ahora < 3 * 864e5)
        .forEach((x) => items.push(`${x.icono} ${pa.esc(x.titulo)} · ${pa.esc(cuando(x.fecha).toLowerCase())}`));
    }
    return `<h2 class="seccion">🌙 Esta noche en el cielo</h2><div class="aviso veredicto ${v.clase}"><b>${v.icono} ${pa.esc(v.titulo)}</b>` +
      (items.length ? `<div class="meta">${items.join('<br>')}</div>` : '') + '</div>' +
      '<a class="mas" href="#noche" style="text-align:center;text-decoration:none">Ver la sección Noche</a>';
  }

  // «¿Qué hago ahora?»: aviso si pasa algo en las próximas 2 horas
  function avisoAhora() {
    const pa = P(), ahora = new Date();
    const p = est.pasos.find((x) => x.fin > ahora && x.ini - ahora < 2 * 3600e3 && (x.mag <= 3 || x.tren));
    if (!p) return '';
    const min = Math.round((p.ini - ahora) / 60e3);
    return `<div class="aviso ok">🛰️ <b>${min <= 0 ? '¡Ahora mismo!' : `En ${min} min`} pasa ${pa.esc(p.tipo === 'starlink' ? (p.tren ? 'el tren de Starlink' : 'un grupo de Starlink') : 'la ' + p.nombre)}</b>` +
      `<div class="meta">A las ${pa.hora(p.ini)} por el ${rumbo(p.azIni)} hacia el ${rumbo(p.azFin)}, ${textoAltura(p.maxEl)}. ${textoBrillo(p.mag)}. <a href="#noche">Ver la sección Noche</a></div></div>`;
  }

  // Pista en Inicio
  function pista() {
    const ahora = new Date();
    const p = est.pasos.find((x) => x.fin > ahora && (x.mag <= 3 || x.tren));
    const pa = P(), v = veredicto();
    const trozos = [v.icono + ' ' + v.titulo.replace(/: .*/, '')];
    if (p) {
      const d = pa.nombreDia(pa.hoyISOde(p.ini));
      trozos.push(`🛰️ ${p.tipo === 'starlink' ? 'Starlink' : p.corto} ${d === 'Hoy' ? 'a las' : d.toLowerCase().split(/[ ,]/)[0]} ${pa.hora(p.ini)}`);
    }
    else trozos.push('Satélites, planetas y estrellas');
    return trozos.join(' · ');
  }

  window.PANoche = { iniciar, pintar, resumenHoy, avisoAhora, pista, estado: est };
})();
