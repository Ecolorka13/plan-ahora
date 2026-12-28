/* PLAN AHORA · Brújula para encontrar en el cielo lo que dice cada ficha (satélites, planetas, Luna, Sol, Vía Láctea…).
   - En el móvil usa la orientación del teléfono (DeviceOrientation). En iPhone hay que pedir permiso con un toque.
   - El botón 🧭 de la cabecera usa la misma ventana para señalar hacia la casa desde donde esté el móvil (GPS). Funciona sin cobertura.
   - En el ordenador (o sin sensor) se ve una brújula fija con el norte arriba.
   Todo se calcula en el móvil; no se guarda nada. */
(function () {
  'use strict';

  const CASA = { lat: 37.90125, lon: -6.79731 };
  const RAD = Math.PI / 180;
  const RUMBOS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
  const norm = (a) => ((a % 360) + 360) % 360;
  const norm180 = (a) => { a = norm(a); return a > 180 ? a - 360 : a; };
  const rumbo = (az) => RUMBOS[Math.round(norm(az) / 45) % 8];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hora = (f) => f.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  // ---------- posiciones en el cielo (acimut desde el norte hacia el este, altura sobre el horizonte) ----------
  const J1970 = 2440588, J2000 = 2451545, OBL = RAD * 23.4397;
  const aDias = (f) => f.valueOf() / 864e5 - 0.5 + J1970 - J2000;
  function altAz(fecha, raRad, decRad) {
    const d = aDias(fecha), phi = CASA.lat * RAD;
    const H = RAD * (280.16 + 360.9856235 * d) + CASA.lon * RAD - raRad;
    const alt = Math.asin(Math.sin(phi) * Math.sin(decRad) + Math.cos(phi) * Math.cos(decRad) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(decRad) * Math.cos(phi)) + Math.PI;
    return { az: norm(az / RAD), alt: alt / RAD };
  }
  const ascRecta = (l, b) => Math.atan2(Math.sin(l) * Math.cos(OBL) - Math.tan(b) * Math.sin(OBL), Math.cos(l));
  const declinacion = (l, b) => Math.asin(Math.sin(b) * Math.cos(OBL) + Math.cos(b) * Math.sin(OBL) * Math.sin(l));
  // Con astronomy-engine (si ya está cargado) la posición es exacta; si no, un cálculo sencillo (±1°)
  function cuerpo(nombre) {
    return (f) => {
      const A = window.Astronomy;
      if (A) {
        const obs = new A.Observer(CASA.lat, CASA.lon, 600);
        const eq = A.Equator(nombre, f, obs, true, true);
        const h = A.Horizon(f, obs, eq.ra, eq.dec); // sin refracción, como el resto de la app
        return { az: h.azimuth, alt: h.altitude };
      }
      const d = aDias(f);
      if (nombre === 'Sun') {
        const M = RAD * (357.5291 + 0.98560028 * d);
        const L = M + RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + RAD * 102.9372 + Math.PI;
        return altAz(f, ascRecta(L, 0), declinacion(L, 0));
      }
      if (nombre === 'Moon') {
        const L = RAD * (218.316 + 13.176396 * d), M = RAD * (134.963 + 13.064993 * d), F = RAD * (93.272 + 13.229350 * d);
        const l = L + RAD * 6.289 * Math.sin(M), b = RAD * 5.128 * Math.sin(F);
        return altAz(f, ascRecta(l, b), declinacion(l, b));
      }
      return null;
    };
  }
  // Un punto fijo del cielo (radiante de una lluvia de estrellas, centro de la Vía Láctea…): AR y Dec en grados
  const fijo = (raGrados, decGrados) => (f) => altAz(f, raGrados * RAD, decGrados * RAD);

  // ---------- sensor de orientación ----------
  const sen = { escuchando: false, abs: false, heading: null, elev: null, modo: null, off: null, sx: 0, sy: 0, ex: null, precision: null, ultimo: 0 };
  function rotacion(alpha, beta, gamma) {
    // Matriz de giro del W3C (Z-X'-Y''): del móvil a la Tierra (x = este, y = norte, z = arriba)
    const x = beta * RAD, y = gamma * RAD, z = alpha * RAD;
    const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z), sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
    return {
      m12: -cX * sZ, m22: cZ * cX, m32: sX,
      m13: cY * sZ * sX + cZ * sY, m23: sZ * sY - cZ * cY * sX, m33: cX * cY
    };
  }
  function procesar(alpha, beta, gamma) {
    if (alpha == null || beta == null || gamma == null) return;
    const m = rotacion(alpha, beta, gamma);
    let h, el = null, modo;
    if (m.m33 > 0.75) {
      // Plano, con la pantalla hacia arriba: manda la parte de arriba del móvil
      h = Math.atan2(m.m12, m.m22) / RAD; modo = 'plano';
    } else {
      // Levantado: manda hacia dónde mira la cámara de atrás
      const vx = -m.m13, vy = -m.m23, vz = -m.m33;
      h = Math.atan2(vx, vy) / RAD; el = Math.asin(Math.max(-1, Math.min(1, vz))) / RAD; modo = 'apuntar';
      if (el > 80) h = sen.heading == null ? h : sen.heading; // mirando al cénit el rumbo no significa nada
    }
    // Suavizado (media circular) para que la aguja no tiemble
    const k = 0.25;
    sen.sx = sen.heading == null ? Math.sin(h * RAD) : sen.sx * (1 - k) + Math.sin(h * RAD) * k;
    sen.sy = sen.heading == null ? Math.cos(h * RAD) : sen.sy * (1 - k) + Math.cos(h * RAD) * k;
    sen.heading = norm(Math.atan2(sen.sx, sen.sy) / RAD);
    sen.elev = el == null ? null : (sen.elev == null ? el : sen.elev * (1 - k) + el * k);
    sen.modo = modo;
    sen.ultimo = Date.now();
  }
  function onAbsoluta(e) { if (e.alpha == null) return; sen.abs = true; procesar(e.alpha, e.beta, e.gamma); }
  function onRelativa(e) {
    if (e.webkitCompassHeading != null && !isNaN(e.webkitCompassHeading)) {
      // iPhone: alpha no mira al norte; se corrige con webkitCompassHeading cuando el móvil está casi plano
      sen.precision = e.webkitCompassAccuracy;
      const plano = Math.abs(e.beta) < 40 && Math.abs(e.gamma) < 40;
      const off = norm(e.alpha - (360 - e.webkitCompassHeading));
      if (sen.off == null) sen.off = off;
      else if (plano) sen.off = norm(sen.off + norm180(off - sen.off) * 0.2);
      procesar(norm(e.alpha - sen.off), e.beta, e.gamma);
      return;
    }
    if (!sen.abs && e.absolute === true) procesar(e.alpha, e.beta, e.gamma);
  }
  function escuchar() {
    if (sen.escuchando) return;
    sen.escuchando = true;
    window.addEventListener('deviceorientationabsolute', onAbsoluta, true);
    window.addEventListener('deviceorientation', onRelativa, true);
  }
  const necesitaPermiso = () => typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  const hayTactil = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  function pedirPermiso() {
    return DeviceOrientationEvent.requestPermission().then((r) => {
      if (r === 'granted') { try { localStorage.setItem('pa-brujula', '1'); } catch (e) { /* nada */ } escuchar(); return true; }
      return false;
    }).catch(() => false);
  }

  let permisoPedido = false;

  // ---------- fichas registradas ----------
  const fichas = new Map();
  let contador = 0;
  function boton(cfg, texto) {
    const id = 'b' + (++contador);
    fichas.set(id, cfg);
    if (fichas.size > 300) fichas.delete(fichas.keys().next().value);
    return `<button type="button" class="b-brujula" data-brujula="${id}">${esc(texto || '🧭 Ver en la brújula')}</button>`;
  }

  // ---------- hacia casa ----------
  // Rumbo inicial y distancia en línea recta de un punto a otro
  function haciaPunto(de, a) {
    const f1 = de.lat * RAD, f2 = a.lat * RAD, dl = (a.lon - de.lon) * RAD;
    const az = norm(Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / RAD);
    const h = Math.sin((f2 - f1) / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
    return { az, m: 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))) };
  }
  const distancia = (m) => m < 1000 ? Math.max(10, Math.round(m / 10) * 10) + ' m'
    : (m / 1000).toLocaleString('es-ES', { maximumFractionDigits: m < 100000 ? 1 : 0 }) + ' km';
  const gps = { vigia: null, pos: null, error: 0, desde: 0, reintento: null };
  function pararGPS() {
    if (gps.vigia != null) navigator.geolocation.clearWatch(gps.vigia);
    clearTimeout(gps.reintento);
    gps.vigia = null;
  }
  function seguirGPS() {
    pararGPS();
    if (!navigator.geolocation) { gps.error = 2; return; }
    gps.vigia = navigator.geolocation.watchPosition((p) => {
      gps.pos = { lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy }; gps.error = 0;
      recalcular();
    }, (e) => {
      gps.error = e.code;
      if (e.code === 1) gps.pos = null; // sin permiso
      else gps.reintento = setTimeout(() => { if (abierta && abierta.cfg === HACIA_CASA) seguirGPS(); }, 3000);
      recalcular();
    }, { enableHighAccuracy: true, maximumAge: 10000 });
  }
  const HACIA_CASA = {
    titulo: '🏡 Hacia casa', sub: 'Los Gallos, en línea recta desde donde estás', suelo: true,
    objetivos: [{ nombre: 'Casa', icono: '🏡', vivo: () => gps.pos && haciaPunto(gps.pos, CASA) }],
    alAbrir: (permiso) => {
      gps.pos = null; gps.error = 0; gps.desde = Date.now();
      // Primero la brújula y luego la ubicación, para que el iPhone no junte las dos preguntas
      permiso.then(() => { if (abierta && abierta.cfg === HACIA_CASA) { gps.desde = Date.now(); seguirGPS(); } });
    },
    alCerrar: pararGPS
  };
  // Al volver a la app tras un rato en el bolsillo, la posición guardada ya no vale
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && abierta && abierta.cfg === HACIA_CASA && gps.error !== 1) { gps.pos = null; gps.desde = Date.now(); recalcular(); seguirGPS(); }
  });

  // ---------- ventana ----------
  let abierta = null; // { cfg, sel, cuadro, temporizador, alineado }
  function posicion(o, f) {
    if (o.vivo) { try { return o.vivo(f || new Date()); } catch (e) { return null; } }
    return { az: o.az, alt: o.alt };
  }

  function dial() {
    let ticks = '';
    for (let g = 0; g < 360; g += 10) {
      const largo = g % 90 === 0 ? 14 : g % 30 === 0 ? 9 : 5;
      ticks += `<line x1="0" y1="-128" x2="0" y2="${-128 + largo}" transform="rotate(${g})"/>`;
    }
    const letras = [['N', 0], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SO', 225], ['O', 270], ['NO', 315]]
      .map(([t, g]) => `<g transform="rotate(${g})"><text y="-102" data-g="${g}" class="${t === 'N' ? 'norte' : t.length > 1 ? 'chica' : ''}" transform="rotate(${-g} 0 -102)">${t}</text></g>`).join('');
    return `<svg class="brj-svg" viewBox="-150 -150 300 300" aria-hidden="true">
      <circle r="132" class="aro"/>
      <g class="rosa">${ticks}${letras}<g class="marcas"></g></g>
      <g class="flecha"><path d="M0,-78 L14,-48 L5,-48 L5,40 L-5,40 L-5,-48 L-14,-48Z"/></g>
      <circle r="6" class="centro"/>
      <path d="M0,-146 L-11,-128 L11,-128Z" class="indice"/>
    </svg>`;
  }

  function abrir(id, permiso) {
    const cfg = id === 'casa' ? HACIA_CASA : fichas.get(id); if (!cfg) return;
    cerrar();
    const caja = document.createElement('div');
    caja.className = 'brj-fondo';
    caja.innerHTML = `<div class="brj" role="dialog" aria-modal="true" aria-label="Brújula">
      <div class="brj-cab"><div><b>${esc(cfg.titulo)}</b>${cfg.sub ? `<small>${esc(cfg.sub)}</small>` : ''}</div><button type="button" class="brj-x" aria-label="Cerrar">✕</button></div>
      ${cfg.objetivos.length > 1 ? `<div class="brj-chips">${cfg.objetivos.map((o, i) => `<button type="button" data-i="${i}">${esc(o.icono || '•')} ${esc(o.nombre)}</button>`).join('')}</div>` : ''}
      <div class="brj-cuerpo">
        <div class="brj-dial">${dial()}</div>
        ${cfg.suelo ? '' : '<div class="brj-altura" aria-hidden="true"><span class="cenit">90°</span><div class="barra"><i class="obj"></i><i class="movil"></i></div><span>0°</span></div>'}
      </div>
      <div class="brj-instr" aria-live="polite"></div>
      <div class="brj-alt"></div>
      <button type="button" class="brj-activar" hidden>🧭 Activar la brújula del móvil</button>
      <p class="brj-nota"></p>
      ${cfg.suelo ? '<p class="brj-nota extra">Es la dirección en línea recta, no un camino: para volver, sigue el sendero o la carretera.</p>' : ''}
      ${cfg.nota ? `<p class="brj-nota extra">${esc(cfg.nota)}</p>` : ''}
    </div>`;
    document.body.appendChild(caja);
    document.body.classList.add('con-brujula');
    let sel = cfg.objetivos.findIndex((o) => o.principal);
    if (sel < 0) sel = 0;
    abierta = { cfg, sel, caja, alineado: false, abiertaEn: Date.now(), pos: null };
    caja.addEventListener('click', (e) => {
      if (e.target === caja || e.target.closest('.brj-x')) { cerrar(); return; }
      const c = e.target.closest('.brj-chips button');
      if (c) { abierta.sel = +c.dataset.i; abierta.alineado = false; recalcular(); return; }
      if (e.target.closest('.brj-activar')) pedirPermiso().then(() => pintarEstado());
    });
    // Android y otros: se empieza a escuchar sin preguntar. iPhone: si ya dio permiso antes, se intenta directamente.
    // (escuchar sin permiso no molesta: si el navegador no lo deja, simplemente no llegan datos)
    escuchar();
    if (necesitaPermiso() && !permisoPedido) { let ya = false; try { ya = localStorage.getItem('pa-brujula') === '1'; } catch (e) { /* nada */ } if (ya) pedirPermiso(); }
    if (cfg.alAbrir) cfg.alAbrir(permiso || Promise.resolve());
    recalcular();
    abierta.temporizador = setInterval(recalcular, cfg.cada || 2000);
    bucle();
  }

  function cerrar() {
    if (!abierta) return;
    clearInterval(abierta.temporizador);
    cancelAnimationFrame(abierta.raf);
    if (abierta.cfg.alCerrar) abierta.cfg.alCerrar();
    abierta.caja.remove();
    document.body.classList.remove('con-brujula');
    abierta = null;
  }

  function recalcular() {
    if (!abierta) return;
    const { cfg, caja } = abierta, ahora = new Date();
    abierta.pos = posicion(cfg.objetivos[abierta.sel], ahora);
    caja.querySelectorAll('.brj-chips button').forEach((b, i) => b.classList.toggle('on', i === abierta.sel));
    // Marcas de todos los objetivos sobre la rosa
    const marcas = cfg.objetivos.map((o, i) => {
      const p = posicion(o, ahora); if (!p) return '';
      const prin = i === abierta.sel;
      return `<g transform="rotate(${p.az.toFixed(1)})" class="${prin ? 'prin' : 'otra'}${p.alt < 0 ? ' bajo' : ''}">
        <line x1="0" y1="-132" x2="0" y2="-118"/>
        <circle cy="-142" r="${prin ? 15 : 10}"/><text y="-142" data-g="${p.az.toFixed(1)}" transform="rotate(${(-p.az).toFixed(1)} 0 -142)">${esc(o.icono || '•')}</text></g>`;
    }).join('');
    caja.querySelector('.marcas').innerHTML = marcas;
    pintarEstado();
  }

  const avisoPrecision = () => sen.precision != null && (sen.precision < 0 || sen.precision > 25)
    ? ' ⚠️ La brújula está poco precisa: aléjate de coches y metales y mueve el móvil dibujando un 8.'
    : ' Aléjate de coches y metales: desvían la brújula.';
  const sinSensor = (az) => necesitaPermiso() ? 'Toca «Activar la brújula» para que la flecha siga al móvil. Mientras, el norte está arriba.'
    : hayTactil() ? 'Este móvil no da la orientación al navegador: la brújula está fija con el norte arriba. Usa la brújula del móvil y busca los ' + az + '°.'
      : 'En el ordenador la brújula está fija con el norte arriba. Ábrela en el móvil para que gire contigo.';

  // Un sitio en tierra (la casa): sin altura, con distancia y avisos del GPS
  function pintarSuelo(p, vivo, esperando, instr, alt, nota) {
    instr.className = 'brj-instr';
    if (!p) {
      const lento = Date.now() - gps.desde > 20000;
      instr.textContent = gps.error === 1 ? 'No tengo permiso para ver tu ubicación' : 'Buscando tu posición…';
      alt.textContent = gps.error === 1 ? 'En el iPhone: Ajustes › Privacidad y seguridad › Localización › Sitios web de Safari › «Al usar la app». Luego cierra esta ventana y toca otra vez 🧭.'
        : gps.error || lento ? 'Está tardando. Ponte a cielo abierto y comprueba que la localización del móvil está encendida.' : '';
      nota.textContent = 'El GPS no necesita cobertura, pero sin ella puede tardar un minuto en encontrarte.';
      return;
    }
    const az = Math.round(p.az) % 360, prec = Math.round(gps.pos.precision || 0);
    if (p.m < 60 && prec < 200) {
      instr.className = 'brj-instr ok'; instr.textContent = '🏡 ¡Ya estás en casa!'; alt.textContent = ''; nota.textContent = '';
      return;
    }
    alt.innerHTML = `La casa está a <b>${distancia(p.m)}</b> en línea recta, al ${rumbo(p.az)} (${az}°).`;
    // Si el error del GPS desvía mucho el rumbo, no se da por bueno
    if (prec > p.m / 3) {
      instr.textContent = 'Afinando tu posición…';
      nota.textContent = `De momento el GPS solo te sitúa con un margen de ${distancia(prec)}, y la flecha puede fallar. Ponte a cielo abierto. Si no mejora, activa «Ubicación exacta» en los ajustes de localización.`;
      abierta.alineado = false;
      return;
    }
    if (vivo) {
      const d = Math.round(norm180(p.az - sen.heading)), ok = Math.abs(d) <= 8;
      instr.className = 'brj-instr' + (ok ? ' ok' : '');
      instr.textContent = ok ? '✅ ¡Está para allá!' : `Gira ${Math.abs(d)}° a la ${d > 0 ? 'derecha ➡️' : 'izquierda ⬅️'}`;
      if (ok && !abierta.alineado && navigator.vibrate) navigator.vibrate(60);
      abierta.alineado = ok;
      nota.textContent = (sen.modo === 'apuntar' ? 'La flecha sigue hacia dónde mira la cámara de atrás.' : 'Sujeta el móvil plano y gira sobre ti hasta que la flecha apunte arriba.') + avisoPrecision();
    } else {
      instr.textContent = `Mira al ${rumbo(p.az)} (${az}°)`;
      nota.textContent = esperando ? 'Buscando la brújula del móvil…' : sinSensor(az);
    }
  }

  function pintarEstado() {
    if (!abierta) return;
    const { caja } = abierta, p = abierta.pos, o = abierta.cfg.objetivos[abierta.sel];
    const vivo = sen.heading != null && Date.now() - sen.ultimo < 1500;
    const instr = caja.querySelector('.brj-instr'), alt = caja.querySelector('.brj-alt'), nota = caja.querySelector('.brj-nota'), activar = caja.querySelector('.brj-activar');
    const esperando = Date.now() - abierta.abiertaEn < 1500;
    activar.hidden = vivo || !necesitaPermiso();
    if (abierta.cfg.suelo) { pintarSuelo(p, vivo, esperando, instr, alt, nota); return; }
    if (!p) { instr.textContent = 'No he podido calcular dónde está.'; alt.textContent = ''; return; }
    const az = Math.round(p.az), altura = Math.round(p.alt);
    const puños = Math.round(Math.max(0, p.alt) / 10 * 2) / 2;
    const ent = Math.floor(puños), medio = puños % 1 ? ' y medio' : '';
    const cuantos = puños === 0.5 ? 'medio puño' : ent === 1 ? `un puño${medio}` : `unos ${ent} puños${medio}`;
    const txtPuños = puños < 0.5 ? 'casi en el horizonte' : `${cuantos} por encima del horizonte, con el brazo estirado`;
    let hint = '';
    if (vivo) {
      const d = Math.round(norm180(p.az - sen.heading));
      const okAz = Math.abs(d) <= 8;
      let okAlt = true, txtAlt = '';
      if (sen.modo === 'apuntar' && sen.elev != null && p.alt >= 0) {
        const de = Math.round(p.alt - sen.elev);
        okAlt = Math.abs(de) <= 8;
        txtAlt = okAlt ? '' : de > 0 ? ` · sube el móvil ${de}°` : ` · baja el móvil ${-de}°`;
      }
      instr.className = 'brj-instr' + (okAz && okAlt ? ' ok' : '');
      instr.textContent = okAz
        ? (p.alt < 0 ? '✅ Es esa dirección (ahora está bajo el horizonte)' : okAlt ? (sen.modo === 'apuntar' ? '✅ ¡Ahí! Míralo por encima del móvil' : `✅ ¡Ahí! Ahora levanta la vista ${altura}°`) : '✅ Dirección buena' + txtAlt)
        : `Gira ${Math.abs(d)}° a la ${d > 0 ? 'derecha' : 'izquierda'} ${d > 0 ? '➡️' : '⬅️'}${txtAlt}`;
      if (okAz && okAlt && !abierta.alineado) { abierta.alineado = true; if (navigator.vibrate) navigator.vibrate(60); }
      if (!okAz) abierta.alineado = false;
      hint = sen.modo === 'apuntar'
        ? 'Modo apuntar: la flecha sigue hacia dónde mira la cámara de atrás. Levanta el móvil hasta que la altura coincida.'
        : 'Sujeta el móvil plano, con la pantalla hacia arriba, y gira sobre ti hasta que la flecha apunte arriba. Luego levántalo como para hacer una foto y te guía también en altura.';
      hint += avisoPrecision();
    } else {
      instr.className = 'brj-instr';
      instr.textContent = `Mira al ${rumbo(p.az)} (${az}°)`;
      hint = esperando ? 'Buscando la brújula del móvil…' : sinSensor(az);
    }
    alt.innerHTML = p.alt < 0
      ? `<b>${esc(o.nombre)}</b>: ${o.vivo ? 'ahora está bajo el horizonte' : 'bajo el horizonte'} (${altura}°), al ${rumbo(p.az)}.`
      : `<b>${esc(o.nombre)}</b>: al ${rumbo(p.az)} (${az}°), a ${altura}° de altura: ${txtPuños}.${o.hora ? ' ' + esc(o.hora) : ''}`;
    nota.textContent = hint;
    // Barra de altura
    const barra = caja.querySelector('.brj-altura');
    barra.querySelector('.obj').style.bottom = Math.max(0, Math.min(90, p.alt)) / 90 * 100 + '%';
    barra.querySelector('.obj').style.opacity = p.alt < 0 ? 0.35 : 1;
    const movil = barra.querySelector('.movil');
    const conElev = vivo && sen.modo === 'apuntar' && sen.elev != null;
    movil.hidden = !conElev;
    if (conElev) movil.style.bottom = Math.max(0, Math.min(90, sen.elev)) / 90 * 100 + '%';
  }

  function bucle() {
    if (!abierta) return;
    let ultimo = 0;
    const paso = (t) => {
      if (!abierta) return;
      if (t - ultimo > 33) {
        ultimo = t;
        const h = sen.heading != null && Date.now() - sen.ultimo < 1500 ? sen.heading : 0;
        const p = abierta.pos;
        abierta.caja.querySelector('.rosa').setAttribute('transform', `rotate(${(-h).toFixed(1)})`);
        // Letras e iconos siempre derechos
        abierta.caja.querySelectorAll('.rosa text').forEach((t) => {
          const g = +t.dataset.g, y = t.getAttribute('y');
          t.setAttribute('transform', `rotate(${(h - g).toFixed(1)} 0 ${y})`);
        });
        abierta.caja.querySelector('.flecha').style.display = p ? '' : 'none'; // sin posición no se señala a ningún lado
        abierta.caja.querySelector('.flecha').setAttribute('transform', `rotate(${p ? (p.az - h).toFixed(1) : 0})`);
        if (t - (abierta.ultEstado || 0) > 200) { abierta.ultEstado = t; pintarEstado(); }
      }
      abierta.raf = requestAnimationFrame(paso);
    };
    abierta.raf = requestAnimationFrame(paso);
  }

  // Un toque en «🧭 …» abre la brújula (antes que nada, para no mover el mapa)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-brujula]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    // En iPhone el permiso se pide con este mismo toque
    permisoPedido = false;
    let permiso = null;
    if (necesitaPermiso() && sen.ultimo === 0) { permisoPedido = true; permiso = pedirPermiso(); permiso.then(() => pintarEstado()); }
    abrir(b.dataset.brujula, permiso);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrar(); });
  window.addEventListener('hashchange', cerrar);

  // ---------- botones listos para Sol, Luna y Vía Láctea ----------
  // Próximo momento en que un astro cruza la altura «umbral» (subiendo o bajando), en las próximas «horas»
  function cruce(fn, desde, horas, umbral, sube) {
    let t0 = desde, a0 = fn(t0).alt;
    for (let m = 10; m <= horas * 60; m += 10) {
      const t1 = new Date(desde.getTime() + m * 60e3), a1 = fn(t1).alt;
      if (sube ? (a0 < umbral && a1 >= umbral) : (a0 >= umbral && a1 < umbral)) {
        return new Date(t0.getTime() + (t1 - t0) * (umbral - a0) / (a1 - a0));
      }
      t0 = t1; a0 = a1;
    }
    return null;
  }
  const diaHora = (f) => {
    const hoy = new Date(), man = new Date(hoy.getTime() + 864e5);
    const d = f.toDateString() === hoy.toDateString() ? '' : f.toDateString() === man.toDateString() ? 'mañana ' : f.toLocaleDateString('es-ES', { weekday: 'short' }) + ' ';
    return d + hora(f);
  };
  // En el horizonte (sale o se pone): altura 0 para la brújula
  const enHorizonte = (fn, f) => { const p = fn(f); return { az: p.az, alt: 0 }; };

  function botonSol(texto) {
    const sol = cuerpo('Sun'), ahora = new Date(), obj = [];
    const sale = cruce(sol, ahora, 30, -0.833, true), pone = cruce(sol, ahora, 30, -0.833, false);
    const arriba = sol(ahora).alt > 0;
    if (pone) obj.push(Object.assign({ nombre: 'Se pone ' + diaHora(pone), icono: '🌇', principal: true, hora: `Se pone a las ${hora(pone)}.` }, enHorizonte(sol, pone)));
    if (sale) obj.push(Object.assign({ nombre: 'Sale ' + diaHora(sale), icono: '🌄', hora: `Sale a las ${hora(sale)}.` }, enHorizonte(sol, sale)));
    if (arriba) obj.push({ nombre: 'Ahora', icono: '☀️', vivo: sol });
    obj.sort((x, y) => (x.vivo ? 1 : 0) - (y.vivo ? 1 : 0));
    return boton({
      titulo: '☀️ El Sol', sub: 'Por dónde sale y por dónde se pone', objetivos: obj,
      nota: 'Sirve para encuadrar antes de que llegue la luz: colócate donde la brújula marca el punto exacto del horizonte. Si hay montes delante, el sol aparece un poco más tarde y algo más al sur.'
    }, texto || '🧭 Por dónde sale y se pone el sol');
  }
  function botonLuna(texto) {
    const luna = cuerpo('Moon'), ahora = new Date(), obj = [];
    const arriba = luna(ahora).alt > 0;
    const sale = cruce(luna, ahora, 30, 0.13, true), pone = cruce(luna, ahora, 30, 0.13, false);
    obj.push({ nombre: 'Ahora', icono: '🌙', vivo: luna, principal: arriba });
    if (sale) obj.push(Object.assign({ nombre: 'Sale ' + diaHora(sale), icono: '🌕', principal: !arriba, hora: `Sale a las ${hora(sale)}.` }, enHorizonte(luna, sale)));
    if (pone) obj.push(Object.assign({ nombre: 'Se pone ' + diaHora(pone), icono: '🌘', hora: `Se pone a las ${hora(pone)}.` }, enHorizonte(luna, pone)));
    return boton({ titulo: '🌙 La Luna', sub: 'Dónde está y por dónde sale y se pone', objetivos: obj,
      nota: 'Al salir, la Luna se ve grande y anaranjada: buena foto con el teleobjetivo sobre un castillo o un pueblo.' }, texto || '🧭 Dónde');
  }
  function botonViaLactea(horas, texto) {
    const centro = fijo(266.4, -29.0); // centro de la galaxia, en Sagitario
    return boton({ titulo: '🌌 Centro de la Vía Láctea', sub: horas ? 'Esta noche, ' + horas : '',
      objetivos: [{ nombre: 'Ahora', icono: '🌌', vivo: centro }],
      nota: 'Es la parte más brillante de la franja lechosa, en Sagitario, siempre baja hacia el sur. Se ve solo con cielo muy oscuro, sin luna y tras 15 minutos a oscuras.' }, texto || '🧭 Dónde');
  }

  window.PABrujula = { boton, abrir, cerrar, cuerpo, fijo, rumbo, botonSol, botonLuna, botonViaLactea, sensor: sen };
})();
