/* PLAN AHORA · Sección «¿Qué planta o animal es?»: foto o canto -> especies posibles de la zona.
   - Todo se calcula en el móvil (identificar-motor.js): ni las fotos ni los audios se envían a ningún sitio.
   - Fotos: BioCLIP (Imageomics) para cualquier ser vivo + Pl@ntNet (flora del suroeste de Europa) para plantas.
   - Cantos: BirdNET+ V3.0 (Cornell / TU Chemnitz).
   - Zona y época: observaciones de iNaturalist (datos/especies.json) y modelo geográfico de BirdNET (datos/especies_epoca.json).
   - Ficha: Wikipedia e iNaturalist, con autor y licencia de cada foto y grabación. */
(function () {
  'use strict';

  const CASA = { lat: 37.90125, lon: -6.79731 };
  const CAJA_MODELOS = 'plan-ahora-modelos';   // sw.js no la borra al actualizar la app
  const MB = 1048576;
  const PIEZAS = {
    wasm: { url: 'vendor/onnxruntime/ort-wasm-simd-threaded.wasm?v=1', bytes: 14848852 },
    vida: { url: 'modelos/vida.onnx?v=1', bytes: 89102795 },
    plantas: { url: 'modelos/plantas.onnx?v=1', bytes: 39741167 },
    cantos: { url: 'modelos/cantos.onnx?v=1', bytes: 68058418 }
  };
  const PAQUETES = { foto: ['wasm', 'vida', 'plantas'], audio: ['wasm', 'cantos'] };
  // Archivos pequeños que también hacen falta sin cobertura (al pedirlos, sw.js los guarda)
  const PEQUENOS = {
    foto: ['modelos/especies_vectores.bin?v=1', 'modelos/plantas_etiquetas.json?v=1'],
    audio: ['modelos/cantos_etiquetas.json?v=1'],
    todos: ['datos/especies.json', 'datos/especies_epoca.json', 'vendor/onnxruntime/ort.wasm.min.js', 'vendor/onnxruntime/ort-wasm-simd-threaded.mjs', 'identificar-motor.js?v=1']
  };
  const pequenos = (p) => PEQUENOS[p].concat(PEQUENOS.todos);
  const megas = (p) => Math.round(PAQUETES[p].reduce((s, k) => s + PIEZAS[k].bytes, 0) / MB);

  const SR = 32000, VENTANA = 3 * SR, PASO = 1.5 * SR, MAX_SEG = 60;
  const MESES = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  const NOMBRE_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const GRUPOS = {
    planta: ['🌿', 'Planta'], hongo: ['🍄', 'Seta u hongo'], ave: ['🐦', 'Ave'], mamifero: ['🦌', 'Mamífero'], reptil: ['🦎', 'Reptil'],
    anfibio: ['🐸', 'Anfibio'], pez: ['🐟', 'Pez'], insecto: ['🦋', 'Insecto'], aracnido: ['🕷️', 'Arácnido'], molusco: ['🐌', 'Molusco'], animal: ['🐾', 'Animal']
  };
  // Avisos de seguridad de especies conocidas de la zona
  const CUIDADO = {
    'Thaumetopoea pityocampa': 'Procesionaria del pino: sus pelos provocan alergias fuertes y es muy peligrosa para los perros. No la toques y aleja al perro.',
    'Vipera latastei': 'Víbora venenosa. Déjale espacio y no intentes cogerla. Si muerde, llama al 112.',
    'Buthus occitanus': 'Escorpión con picadura muy dolorosa. No lo toques. Si pica, consulta al 112.',
    'Scolopendra cingulata': 'Escolopendra: su mordedura es muy dolorosa. No la toques.',
    'Latrodectus tredecimguttatus': 'Viuda negra europea: mordedura peligrosa. No la toques. Si muerde, llama al 112.',
    'Berberomeloe majalis': 'Aceitera: suelta un líquido irritante. No la toques.',
    'Nerium oleander': 'Adelfa: planta muy tóxica, también para los perros.',
    'Ricinus communis': 'Ricino: semillas muy venenosas.',
    'Conium maculatum': 'Cicuta: planta mortal si se ingiere. Se confunde con otras parecidas.',
    'Digitalis purpurea': 'Dedalera: planta muy tóxica.',
    'Digitalis thapsi': 'Dedalera: planta muy tóxica.',
    'Daphne gnidium': 'Torvisco: planta muy tóxica e irritante.',
    'Datura stramonium': 'Estramonio: planta muy tóxica.',
    'Mandragora autumnalis': 'Mandrágora: planta muy tóxica.',
    'Oenanthe crocata': 'Nabo del diablo: planta mortal si se ingiere.',
    'Arum italicum': 'Aro: planta tóxica, sobre todo los frutos.',
    'Amanita phalloides': 'Oronja verde: seta mortal.'
  };
  const DOMESTICOS = new Set(['Canis familiaris', 'Felis catus', 'Equus caballus', 'Equus asinus', 'Bos taurus', 'Ovis aries', 'Capra hircus', 'Gallus gallus']);
  const NOMBRES = { 'Sus scrofa': 'Jabalí o cerdo ibérico' };
  const RUIDOS = ['Gun', 'Chainsaw', 'Aircraft', 'Boat', 'Explosion', 'Engine', 'Fire', 'Fireworks', 'Hammer', 'Motor vehicle', 'Music', 'Power tool', 'Train', 'Sawing', 'Siren', 'Vehicle horn'];

  const P = () => window.PA;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const est = { fase: 'inicio', tipo: null, img: null, foco: null, resultados: [], aviso: '', error: '', progreso: '', listo: {} };
  // Ajustes medidos con fotos reales de la comarca (iNaturalist, 2026)
  const ZONA_A = 0.8, ZONA_B = 0.5, ZONA_PN = 1, PESO_PN = 0.75, TEMP = 45, SUAVE = 0.65, PARECIDO_MINIMO = 0.45;
  let turno = 0;    // cada análisis nuevo invalida el anterior

  // ---------------------------------------------------------------------
  //  Datos de la zona
  // ---------------------------------------------------------------------
  let datos = null;
  async function leer(url, como) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('No se pudo cargar ' + url);
    return r[como]();
  }
  function cargarDatos() {
    if (!datos) {
      datos = Promise.all([leer('datos/especies.json', 'json'), leer('datos/especies_epoca.json', 'json')]).then(([e, ep]) => {
        const lista = e.especies.map((x, i) => ({
          i, id: x[0], sci: x[1], comun: NOMBRES[x[1]] || x[2], grupo: x[3], cerca: x[4], amplio: x[5], meses: x[6],
          foto: x[7] ? { url: x[7][0], autor: x[7][1], lic: x[7][2] } : null, wiki: x[8]
        }));
        return { lista, porNombre: new Map(lista.map((x) => [x.sci, x])), epoca: ep.especies, actualizado: e.actualizado };
      });
      datos.catch(() => { datos = null; });
    }
    return datos;
  }
  const semana = (d) => d.getMonth() * 4 + Math.min(3, Math.floor((d.getDate() - 1) / 7));   // 0-47, como BirdNET

  // ---------------------------------------------------------------------
  //  Modelos: se descargan una vez y se guardan en el móvil
  // ---------------------------------------------------------------------
  const descargando = {};
  async function guardada(k) {
    try { const c = await caches.open(CAJA_MODELOS); return await c.match(PIEZAS[k].url); } catch (e) { return null; }
  }
  function pieza(k, avance) {
    const oyentes = (descargando[k] = descargando[k] || { avisar: [], p: null });
    if (avance) oyentes.avisar.push(avance);
    if (!oyentes.p) {
      oyentes.p = (async () => {
        const g = await guardada(k);
        if (g) return g.arrayBuffer();
        const r = await fetch(PIEZAS[k].url);
        if (!r.ok || !r.body) throw new Error('descarga');
        const total = PIEZAS[k].bytes, todo = new Uint8Array(total), lector = r.body.getReader();
        let n = 0;
        for (;;) {
          const { done, value } = await lector.read();
          if (done) break;
          if (n + value.length > total) throw new Error('descarga');
          todo.set(value, n); n += value.length;
          oyentes.avisar.forEach((f) => f(n));
        }
        if (n !== total) throw new Error('descarga');
        try {
          const c = await caches.open(CAJA_MODELOS);
          // fuera las versiones viejas de esta misma pieza
          for (const q of await c.keys()) if (new URL(q.url).pathname === new URL(PIEZAS[k].url, location.href).pathname) await c.delete(q);
          await c.put(PIEZAS[k].url, new Response(todo, { headers: { 'Content-Type': 'application/octet-stream' } }));
          if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
        } catch (e) { /* sin sitio para guardarlo: funciona igual, pero se volverá a descargar */ }
        return todo.buffer;
      })();
      const fin = () => { delete descargando[k]; };
      oyentes.p.then(fin, fin);
    }
    return oyentes.p;
  }
  async function descargar(paquete, decir) {
    const ks = PAQUETES[paquete], hecho = {}, fuera = {};
    const total = ks.reduce((s, k) => s + PIEZAS[k].bytes, 0);
    for (const k of ks) {
      fuera[k] = await pieza(k, (n) => {
        hecho[k] = n;
        decir(ks.reduce((s, x) => s + (hecho[x] || 0), 0) / MB, total / MB);
      });
      hecho[k] = PIEZAS[k].bytes;
    }
    return fuera;
  }
  async function comprobarListo() {
    for (const p of Object.keys(PAQUETES)) est.listo[p] = (await Promise.all(PAQUETES[p].map(guardada).concat(pequenos(p).map((u) => caches.match(u).catch(() => null))))).every(Boolean);
  }

  // El motor vive en un hilo aparte. Solo uno a la vez, para no agotar la memoria del iPhone.
  let motor = null;
  function apagar() {
    if (!motor) return;
    motor.w.terminate();
    motor.espera.forEach((x) => x.mal(new Error('cancelado')));
    motor = null;
  }
  async function encender(paquete, decir) {
    if (motor && motor.paquete === paquete) return motor.listo;
    apagar();
    const m = motor = { paquete, w: new Worker('identificar-motor.js?v=1'), n: 0, espera: new Map() };
    m.pedir = (msg, transferir) => new Promise((ok, mal) => {
      msg.n = ++m.n; m.espera.set(msg.n, { ok, mal }); m.w.postMessage(msg, transferir || []);
    });
    m.w.onmessage = (e) => {
      const x = m.espera.get(e.data.n); if (!x) return;
      m.espera.delete(e.data.n);
      if (e.data.error) x.mal(new Error(e.data.error)); else x.ok(e.data.salida);
    };
    m.w.onerror = () => { m.espera.forEach((x) => x.mal(new Error('motor'))); m.espera.clear(); if (motor === m) apagar(); };
    m.listo = (async () => {
      const b = await descargar(paquete, decir);
      est.listo[paquete] = true;
      if (motor !== m) throw new Error('cancelado');
      decir(null);
      let wasm = b.wasm;
      for (const k of PAQUETES[paquete]) {
        if (k === 'wasm') continue;
        await m.pedir({ tipo: 'cargar', nombre: k, modelo: b[k], wasm }, [b[k]].concat(wasm ? [wasm] : []));
        wasm = null;
      }
      return m;
    })();
    m.listo.catch(() => { if (motor === m) apagar(); });
    return m.listo;
  }

  // ---------------------------------------------------------------------
  //  Fotos
  // ---------------------------------------------------------------------
  function abrirImagen(file) {
    return new Promise((ok, mal) => {
      const u = URL.createObjectURL(file), img = new Image();
      img.onload = () => ok({ img, url: u });
      img.onerror = () => { URL.revokeObjectURL(u); mal(new Error('formato')); };
      img.src = u;
    });
  }
  // Recorta y reduce a mitades sucesivas (si no, el móvil deja «dientes de sierra» que confunden al modelo)
  function recorte(img, r, lado) {
    let c = document.createElement('canvas'), w = Math.min(Math.round(r.w), 2048), h = Math.max(1, Math.round(w * r.h / r.w));
    c.width = w; c.height = h;
    let g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h);
    while (w > lado * 2 && h > lado * 2) {
      const d = document.createElement('canvas'); d.width = w >> 1; d.height = h >> 1;
      g = d.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, d.width, d.height);
      c = d; w = d.width; h = d.height;
    }
    const f = document.createElement('canvas'); f.width = f.height = lado;
    g = f.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, lado, lado);
    return g.getImageData(0, 0, lado, lado).data;
  }
  function tensor(px, lado, media, desv) {
    const n = lado * lado, t = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) t[k * n + i] = (px[i * 4 + k] / 255 - media[k]) / desv[k];
    return t;
  }
  const VIDA = { lado: 224, media: [0.48145466, 0.4578275, 0.40821073], desv: [0.26862954, 0.26130258, 0.27577711] };
  const PLANTAS = { lado: 512, media: [0.485, 0.456, 0.406], desv: [0.229, 0.224, 0.225] };

  let vectores = null, etPlantas = null;
  async function cargarFoto() {
    if (!vectores) {
      const [b, et] = await Promise.all([leer('modelos/especies_vectores.bin?v=1', 'arrayBuffer'), leer('modelos/plantas_etiquetas.json?v=1', 'json')]);
      const d = await cargarDatos();
      if (b.byteLength !== d.lista.length * DIM) throw new Error('vectores y especies no coinciden');
      vectores = new Int8Array(b); etPlantas = et;
    }
  }
  const DIM = 512, ESCALA = 250.638;   // la escala con la que especies_vectores.py guarda los vectores en int8
  const suave = (l) => { let m = -Infinity; for (const x of l) if (x > m) m = x; let s = 0; const r = l.map((x) => { const e = Math.exp(x - m); s += e; return e; }); return r.map((x) => x / s); };
  // Peso de cada especie según cuánto se ve en la zona y en este mes
  function peso(e, mes) {
    if (DOMESTICOS.has(e.sci)) return ZONA_A * Math.log(500) + ZONA_B * Math.log(0.25);   // hay muchos, pero casi nadie los apunta en iNaturalist
    const tot = e.meses.reduce((a, b) => a + b, 0), cerca = e.meses[mes] + e.meses[(mes + 1) % 12] + e.meses[(mes + 11) % 12];
    return ZONA_A * Math.log(e.cerca * 4 + e.amplio + 1) + ZONA_B * Math.log((cerca + 1) / (tot + 4));
  }
  // Une los dos modelos y la zona. emb: suma de vectores BioCLIP ya normalizados; pn: puntuaciones de Pl@ntNet
  function parecidos(emb) {
    let n = 0; for (const x of emb) n += x * x; n = Math.sqrt(n);
    const total = vectores.length / DIM, r = new Array(total);
    for (let i = 0; i < total; i++) {
      let s = 0; const o = i * DIM;
      for (let k = 0; k < DIM; k++) s += vectores[o + k] * emb[k];
      r[i] = s / (ESCALA * n);
    }
    return r;
  }
  function combinar(cos, pn, lista, mes) {
    const pri = lista.map((e) => peso(e, mes));
    const p = suave(cos.map((c, i) => TEMP * c + pri[i]));
    const fuera = lista.map((e, i) => ({ sci: e.sci, comun: e.comun, grupo: e.grupo, e, conf: p[i] }));
    if (!pn) return fuera;
    const masa = fuera.reduce((s, r) => s + (r.grupo === 'planta' ? r.conf : 0), 0);
    const mejor = new Map();     // especie -> mejor puntuación de Pl@ntNet (hay sinónimos)
    let m = -Infinity; for (const x of pn) if (x > m) m = x;
    etPlantas.nombres.forEach((sci, i) => { const v = pn[i] - m; if (!mejor.has(sci) || mejor.get(sci) < v) mejor.set(sci, v); });
    const porNombre = new Map(lista.map((e, i) => [e.sci, i]));
    const nombres = [...mejor.keys()];
    const q = suave(nombres.map((sci) => mejor.get(sci) + ZONA_PN * (porNombre.has(sci) ? pri[porNombre.get(sci)] : ZONA_B * Math.log(0.25))));
    fuera.forEach((r) => { if (r.grupo === 'planta') r.conf *= 1 - PESO_PN; });
    nombres.forEach((sci, k) => {
      const c = PESO_PN * masa * q[k], i = porNombre.get(sci);
      if (i != null) { if (lista[i].grupo === 'planta') fuera[i].conf += c; }
      else if (c > 0.02) fuera.push({ sci, comun: '', grupo: 'planta', e: null, conf: c });
    });
    return fuera;
  }
  async function analizarFoto() {
    const yo = ++turno, img = est.img;
    ponerTrabajando('foto', 'Preparando la foto…');
    try {
      const [d, m] = await Promise.all([cargarDatos(), encender('foto', decirDescarga(yo)), cargarFoto()]);
      if (yo !== turno) return;
      decir(yo, 'Mirando la foto…', 0.2);
      await new Promise((ok) => setTimeout(ok, 30));
      const W = img.naturalWidth, H = img.naturalHeight, cuadro = (lado, cx, cy) => {
        const l = Math.min(lado, W, H); return { x: Math.max(0, Math.min(W - l, cx - l / 2)), y: Math.max(0, Math.min(H - l, cy - l / 2)), w: l, h: l };
      };
      const f = est.foco, l = f ? f.w : Math.min(W, H), cx = f ? f.x + f.w / 2 : W / 2, cy = f ? f.y + f.h / 2 : H / 2;
      const cortes = f ? [cuadro(l, cx, cy), cuadro(l * 1.5, cx, cy)] : [cuadro(l, cx, cy), cuadro(l * 0.6, cx, cy)];
      const suma = new Float32Array(DIM);
      for (let i = 0; i < cortes.length; i++) {
        const v = await m.pedir({ tipo: 'usar', nombre: 'vida', entrada: tensor(recorte(img, cortes[i], VIDA.lado), VIDA.lado, VIDA.media, VIDA.desv), forma: [1, 3, VIDA.lado, VIDA.lado] });
        if (yo !== turno) return;
        let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n);
        for (let k = 0; k < DIM; k++) suma[k] += v[k] / n;
        decir(yo, 'Comparando con las especies de la zona…', 0.4 + i * 0.2);
      }
      const mes = new Date().getMonth(), cos = parecidos(suma), maximo = Math.max(...cos);
      let r = combinar(cos, null, d.lista, mes);
      if (r.reduce((s, x) => s + (x.grupo === 'planta' ? x.conf : 0), 0) > 0.05) {
        decir(yo, 'Mirando los detalles de la planta…', 0.8);
        const pn = await m.pedir({ tipo: 'usar', nombre: 'plantas', entrada: tensor(recorte(img, cortes[0], PLANTAS.lado), PLANTAS.lado, PLANTAS.media, PLANTAS.desv), forma: [1, 3, PLANTAS.lado, PLANTAS.lado] });
        if (yo !== turno) return;
        r = combinar(cos, pn, d.lista, mes);
      }
      // Sin suavizar, el modelo se cree más seguro de lo que acierta
      const tot = r.reduce((s, x) => s + Math.pow(x.conf, SUAVE), 0);
      r.forEach((x) => { x.conf = Math.pow(x.conf, SUAVE) / tot; });
      r.sort((a, b) => b.conf - a.conf);
      est.resultados = []; est.maximo = maximo;
      if (maximo < PARECIDO_MINIMO) est.aviso = 'No veo claro ningún animal ni planta. Toca la foto justo encima, o haz otra más cerca y con buena luz.';
      else {
        est.resultados = r.filter((x, i) => i < 5 && (i === 0 || x.conf > 0.015));
        if (r[0].conf < 0.25) est.aviso = 'No lo tengo claro. Estas son las que más se parecen; una foto más cerca y enfocada ayuda mucho.';
      }
      est.fase = 'resultado'; repintar();
    } catch (e) { if (yo === turno) fallo(textoError(e)); }
  }

  // ---------------------------------------------------------------------
  //  Cantos
  // ---------------------------------------------------------------------
  let grab = null;
  async function grabar() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !Ctx) throw new Error('micro');
    const ctx = new Ctx();
    ctx.resume();     // en iPhone hay que hacerlo en el propio toque
    let flujo;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) { ctx.close(); throw new Error(e.name === 'NotAllowedError' ? 'permiso' : 'micro'); }
    const fuente = ctx.createMediaStreamSource(flujo), trozos = [];
    const nodo = ctx.createScriptProcessor(4096, 1, 1);
    const g = grab = { ctx, flujo, trozos, ini: performance.now(), nivel: 0, niveles: [] };
    nodo.onaudioprocess = (e) => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0)); trozos.push(d);
      let m = 0; for (let i = 0; i < d.length; i += 8) m = Math.max(m, Math.abs(d[i]));
      g.niveles.push(m); if (g.niveles.length > 48) g.niveles.shift();
    };
    fuente.connect(nodo); nodo.connect(ctx.destination);
    g.nodo = nodo; g.fuente = fuente;
    g.reloj = setInterval(() => {
      const s = (performance.now() - g.ini) / 1000;
      const t = document.querySelector('#id-tiempo'), b = document.querySelector('#id-barras');
      if (t) t.textContent = `${Math.floor(s)} s`;
      if (b) b.innerHTML = g.niveles.map((x) => `<i style="height:${Math.max(4, Math.min(100, Math.sqrt(x) * 130)).toFixed(0)}%"></i>`).join('');
      if (s >= MAX_SEG) parar();
    }, 120);
  }
  function soltarMicro() {
    if (!grab) return null;
    const g = grab; grab = null;
    clearInterval(g.reloj);
    g.nodo.disconnect(); g.fuente.disconnect(); g.flujo.getTracks().forEach((t) => t.stop());
    const n = g.trozos.reduce((s, x) => s + x.length, 0), todo = new Float32Array(n);
    let k = 0; g.trozos.forEach((x) => { todo.set(x, k); k += x.length; });
    const sr = g.ctx.sampleRate; g.ctx.close();
    return { pcm: todo, sr };
  }
  function parar() {
    const r = soltarMicro(); if (!r) return;
    if (r.pcm.length < r.sr) { fallo('La grabación es muy corta. Graba al menos 3 segundos.'); return; }
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const b = new Off(1, 1, r.sr).createBuffer(1, r.pcm.length, r.sr);
    b.getChannelData(0).set(r.pcm);
    analizarAudio(b);
  }
  async function a32k(buffer) {
    const seg = Math.min(buffer.duration, MAX_SEG), Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const off = new Off(1, Math.ceil(seg * SR), SR), s = off.createBufferSource();
    s.buffer = buffer; s.connect(off.destination); s.start();
    const r = (await off.startRendering()).getChannelData(0);
    if (r.length >= VENTANA) return r;
    const relleno = new Float32Array(VENTANA); relleno.set(r); return relleno;
  }
  function wav(pcm) {
    const b = new DataView(new ArrayBuffer(44 + pcm.length * 2)), t = (p, s) => { for (let i = 0; i < s.length; i++) b.setUint8(p + i, s.charCodeAt(i)); };
    let pico = 0.01; for (const x of pcm) pico = Math.max(pico, Math.abs(x));
    t(0, 'RIFF'); b.setUint32(4, 36 + pcm.length * 2, true); t(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, SR, true); b.setUint32(28, SR * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); t(36, 'data'); b.setUint32(40, pcm.length * 2, true);
    const k = 0.9 / pico;   // se sube el volumen para poder oírlo
    for (let i = 0; i < pcm.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i] * k)) * 32767, true);
    return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
  }

  let etiquetasCanto = null;
  const logit = (x) => { const c = Math.min(1 - 1e-6, Math.max(1e-6, x)); return Math.log(c / (1 - c)); };

  async function analizarAudio(buffer) {
    const yo = ++turno;
    ponerTrabajando('audio', 'Preparando el audio…');
    try {
      const pcm = await a32k(buffer);
      if (yo !== turno) return;
      est.audio = { pcm }; est.recuerdo = null;
      const [d, m] = await Promise.all([cargarDatos(), encender('audio', decirDescarga(yo)), cargarEtiquetasCanto()]);
      const n = Math.max(1, Math.ceil((pcm.length - VENTANA) / PASO) + 1);
      const maximo = new Float32Array(etiquetasCanto.nombres.length), donde = new Uint16Array(maximo.length), veces = new Uint16Array(maximo.length);
      for (let v = 0; v < n; v++) {
        if (yo !== turno) return;
        decir(yo, `Escuchando… ${v + 1} de ${n}`, v / n);
        const ini = Math.min(v * PASO, pcm.length - VENTANA), x = pcm.slice(ini, ini + VENTANA);
        const s = await m.pedir({ tipo: 'usar', nombre: 'cantos', entrada: x, forma: [1, VENTANA], salida: 'predictions' }, [x.buffer]);
        for (let i = 0; i < s.length; i++) {
          if (s[i] >= 0.2) veces[i]++;
          if (s[i] > maximo[i]) { maximo[i] = s[i]; donde[i] = v; }
        }
      }
      if (yo !== turno) return;
      const w = semana(new Date()), todos = [], ruidos = [];
      etiquetasCanto.nombres.forEach((sci, i) => {
        const p = maximo[i] * (etiquetasCanto.factor[i] || 1);
        if (p < 0.1) return;
        if (RUIDOS.includes(sci)) { if (p > 0.4) ruidos.push(sci); return; }
        if (sci === 'Homo sapiens') { if (p > 0.4) ruidos.push(sci); return; }
        const conf = confianzaCanto(p, d.epoca[sci], w, veces[i]);
        if (conf < 0.2) return;
        const e = d.porNombre.get(sci);
        todos.push({ sci, comun: (e && e.comun) || etiquetasCanto.comun[sci] || '', grupo: e ? e.grupo : etiquetasCanto.grupo[sci] || 'ave', conf, e, seg: donde[i] * 1.5, raro: !d.epoca[sci] });
      });
      todos.sort((a, b) => b.conf - a.conf);
      est.resultados = todos.slice(0, 8);
      est.aviso = todos.length ? '' : ruidos.includes('Homo sapiens') ? 'Solo oigo voces. Graba en silencio, apuntando el móvil hacia el canto.'
        : ruidos.length ? 'Solo oigo ruido de fondo. Acércate al canto y vuelve a probar.'
        : 'No reconozco ningún canto claro. Acércate, apunta con el micrófono del móvil y graba 10 o 20 segundos.';
      est.fase = 'resultado'; repintar();
    } catch (e) { if (yo === turno) fallo(textoError(e)); }
  }
  // Ajusta la puntuación del modelo con lo normal que es la especie aquí y en esta semana (método de BirdNET Live)
  function confianzaCanto(p, epoca, w, veces) {
    const geo = Math.max(0.005, epoca ? epoca[w] / 100 : 0.005), lp = logit(p), tope = logit(0.99);
    const peso = Math.min(1, Math.max(0, (tope - lp) / (tope - logit(0.35))));
    const x = lp + Math.pow(peso, 1.1) * (logit(Math.min(0.9, geo)) - logit(0.6)) * 0.3 + (veces >= 3 ? 0.4 : 0);
    return 1 / (1 + Math.exp(-x));
  }
  async function cargarEtiquetasCanto() {
    if (!etiquetasCanto) etiquetasCanto = await leer('modelos/cantos_etiquetas.json?v=1', 'json');
    return etiquetasCanto;
  }
  async function archivoAudio(file) {
    ponerTrabajando('audio', 'Abriendo el audio…');
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx();
      const datosAudio = await file.arrayBuffer();
      const b = await new Promise((ok, mal) => { const p = ctx.decodeAudioData(datosAudio, ok, mal); if (p && p.catch) p.catch(mal); });
      ctx.close();
      if (b.duration > MAX_SEG + 1) est.nota = `He escuchado solo el primer minuto.`;
      analizarAudio(b);
    } catch (e) { fallo('No puedo abrir ese audio. Prueba con una nota de voz (m4a), mp3 o wav.'); }
  }

  // ---------------------------------------------------------------------
  //  Pantalla
  // ---------------------------------------------------------------------
  const visible = () => P() && P().vista() === 'especies';
  function repintar() { if (visible()) P().repintar(); }
  function decir(yo, txt, parte) {
    if (yo !== turno) return;
    est.progreso = txt; est.parte = parte;
    const t = document.querySelector('#id-prog'), b = document.querySelector('#id-prog-barra');
    if (t) t.textContent = txt;
    if (b) { b.style.width = Math.round((parte || 0) * 100) + '%'; b.parentElement.classList.toggle('sin-fin', parte == null); }
  }
  const decirDescarga = (yo) => (n, total) => {
    if (n == null) decir(yo, 'Arrancando…', null);
    else decir(yo, `Descargando el identificador (solo la primera vez): ${Math.round(n)} de ${Math.round(total)} MB`, n / total);
  };
  function ponerTrabajando(tipo, txt) { est.fase = 'trabajando'; est.tipo = tipo; est.progreso = txt; est.parte = null; est.error = ''; est.aviso = ''; est.resultados = []; repintar(); }
  function fallo(txt) { est.fase = 'error'; est.error = txt; repintar(); }
  function textoError(e) {
    const m = (e && e.message) || '';
    if (m === 'descarga' || /fetch|load failed|network/i.test(m)) return 'No he podido descargar el identificador. Hace falta conexión la primera vez; vuelve a probar con wifi.';
    if (m === 'formato') return 'No puedo abrir esa foto. Prueba con otra (JPG, PNG o HEIC del iPhone).';
    return 'El móvil se ha quedado sin memoria o algo ha fallado. Cierra otras apps y vuelve a probar.';
  }
  const palabra = (r) => r.raro ? 'Muy raro por aquí' : r.grupo === 'hongo' ? (r.conf >= 0.5 ? 'Se parece' : 'Se parece algo') : r.conf >= 0.85 ? 'Muy probable' : r.conf >= 0.5 ? 'Probable' : r.conf >= 0.25 ? 'Posible' : 'Poco probable';
  const nombre = (r) => { const n = r.comun || r.sci; return n[0].toUpperCase() + n.slice(1); };
  const SERPIENTES = /^(Vipera|Natrix|Coronella|Malpolon|Hemorrhois|Zamenis|Macroprotodon) /;

  function zonaTexto(r) {
    const e = r.e;
    if (!e) return 'Sin observaciones registradas cerca';
    if (e.cerca) return `${e.cerca === 1 ? '1 observación' : e.cerca + ' observaciones'} a menos de 60 km`;
    return `Vista en la comarca amplia (${e.amplio} a menos de 150 km)`;
  }
  function tarjeta(r, n) {
    const g = GRUPOS[r.grupo] || GRUPOS.animal, f = r.e && r.e.foto;
    return `<article class="id-esp" data-esp="${n}" role="button" tabindex="0">
      <span class="id-mini">${f ? `<img src="${esc(f.url.replace('/medium.', '/small.'))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<i>${g[0]}</i></span>
      <span class="id-txt"><b>${esc(nombre(r))}</b>${r.comun ? `<em>${esc(r.sci)}</em>` : ''}
        <small><span class="id-conf c${r.raro ? 1 : r.conf >= 0.85 && r.grupo !== 'hongo' ? 3 : r.conf >= 0.5 ? 2 : 1}">${palabra(r)}</span> ${esc(zonaTexto(r))}</small></span>
      <span class="flecha">›</span></article>`;
  }

  function botones() {
    return `<div class="id-botones">
      <label class="id-boton foto"><span>📷</span><b>Foto</b><small>Plantas, setas y animales</small><input type="file" accept="image/*" id="id-foto" hidden></label>
      <button type="button" class="id-boton canto" id="id-grabar"><span>🎙️</span><b>Grabar canto</b><small>Pájaros, ranas y grillos</small></button>
    </div>
    <p class="id-otros"><label class="enlace">Usar un audio guardado<input type="file" accept="audio/*,.m4a,.mp3,.wav" id="id-audio" hidden></label></p>`;
  }
  function pintar() {
    const l = P().lista();
    document.body.classList.add('sin-mapa');
    if (est.fase === 'grabando') {
      l.innerHTML = `<div class="id-grabando"><p class="id-tiempo"><span class="id-punto"></span> Grabando <b id="id-tiempo">0 s</b></p><div id="id-barras" class="id-barras"></div>
        <p class="meta">Apunta el móvil hacia el canto y no hables. Con 10 o 20 segundos basta.</p>
        <button type="button" class="h-listo" id="id-parar">Parar y ver qué es</button><button type="button" class="h-borrar" id="id-cancelar">Cancelar</button></div>`;
      return [];
    }
    let h = '';
    if (est.fase === 'inicio') {
      h += botones() + `<p class="aviso">🔒 La foto y el audio se analizan en tu móvil: no se envían a ningún sitio.</p>`;
      const falta = [!est.listo.foto && `fotos (${megas('foto')} MB)`, !est.listo.audio && `cantos (${megas('audio')} MB)`].filter(Boolean);
      h += falta.length ? `<div class="id-preparar"><b>Prepáralo con wifi antes de salir</b><p class="meta">La primera vez se descarga el identificador de ${falta.join(' y el de ')}. Después funciona sin cobertura.</p>
          <button type="button" class="h-btn" id="id-descargar">Descargar ahora</button><div class="id-prog" hidden><i id="id-prog-barra2"></i></div><p class="meta" id="id-prog2"></p></div>`
        : '<p class="meta id-ok">✓ Listo para usar sin cobertura.</p>';
    } else {
      if (est.tipo === 'foto' && est.img) {
        const f = est.foco, W = est.img.naturalWidth, H = est.img.naturalHeight;
        h += `<div class="id-foto" id="id-toca" style="aspect-ratio:${W}/${H}"><img src="${est.url}" alt="Tu foto">${f ? `<i style="left:${f.x / W * 100}%;top:${f.y / H * 100}%;width:${f.w / W * 100}%;height:${f.h / H * 100}%"></i>` : ''}</div>
          <p class="meta id-pista">${f ? '<button type="button" class="enlace" id="id-entera">Mirar la foto entera</button>' : '👆 Toca justo encima del animal o la flor para afinar.'}</p>`;
      }
      if (est.fase === 'trabajando') h += `<div class="id-espera"><p id="id-prog">${esc(est.progreso)}</p><div class="id-prog${est.parte == null ? ' sin-fin' : ''}"><i id="id-prog-barra" style="width:${Math.round((est.parte || 0) * 100)}%"></i></div></div>`;
      if (est.fase === 'error') h += `<div class="aviso peligro">${esc(est.error)}</div>`;
      if (est.fase === 'resultado') {
        if (est.aviso) h += `<div class="aviso">${esc(est.aviso)}</div>`;
        const r = est.resultados;
        if (r.length) {
          h += `<h2 class="seccion">${est.tipo === 'audio' ? 'Lo que se oye' : r[0].conf >= 0.85 && r[0].grupo !== 'hongo' && !SERPIENTES.test(r[0].sci) ? 'Lo más probable' : 'Podría ser'}</h2>`;
          if (r.some((x) => x.grupo === 'hongo')) h += '<div class="aviso peligro"><b>🍄 No comas ninguna seta por lo que diga esta app.</b> Con una foto no se distinguen las venenosas de sus parecidas. Llévala a un experto o a una asociación micológica.</div>';
          if (r.slice(0, 3).some((x) => SERPIENTES.test(x.sci))) h += '<div class="aviso peligro"><b>🐍 No la cojas ni la acorrales.</b> En la zona hay víboras y algunas culebras se les parecen mucho: no te fíes del resultado. Si muerde, llama al 112.</div>';
          h += r.map(tarjeta).join('');
          if (r.some((x) => x.grupo === 'planta')) h += '<p class="aviso">🌿 Es una orientación, no una confirmación. No comas ni prepares infusiones con plantas identificadas aquí: hay tóxicas muy parecidas.</p>';
        }
        if (est.nota) h += `<p class="meta">${esc(est.nota)}</p>`;
      }
      h += est.fase === 'trabajando' ? '<button type="button" class="h-borrar" id="id-nuevo">Cancelar</button>' : `<h2 class="seccion">Probar otra vez</h2>${botones()}`;
    }
    l.innerHTML = h;
    return [];
  }

  // ---------------------------------------------------------------------
  //  Ficha de la especie
  // ---------------------------------------------------------------------
  let hoja = null, sonido = null;
  function callar() { if (sonido) { sonido.pause(); sonido = null; } }
  function cerrarFicha() { callar(); if (hoja) { if (hoja.mapa) hoja.mapa.remove(); hoja.remove(); hoja = null; } }
  const lic = (l) => (l || '').toUpperCase().replace('CC0', 'dominio público (CC0)');
  const inat = (ruta, p) => leer('https://api.inaturalist.org/v2/' + ruta + '?' + Object.entries(p).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'), 'json');
  // La ficha nunca debe sugerir que algo se come: esas frases de Wikipedia se quitan
  const COMER = /comest|culinar|gastron|cocin|sabor|\bcom(e|en|er|ido|ida)\b|consum|alimentaci[oó]n humana|infusi|medicinal|seta de|delici|apreciad|edible|cook|medicin/i;
  function sinComida(txt, grupo) {
    if (grupo !== 'hongo' && grupo !== 'planta') return txt;
    return (txt.match(/[^.]+(?:\.(?!\s)[^.]*)*(?:\.\s*|$)/g) || [txt]).filter((f) => !COMER.test(f)).join('').trim();
  }
  function epocaHTML(r, d) {
    const e = r.e, ep = d.epoca[r.sci];
    let v = null, nota = '';
    if (ep) { v = MESES.map((_, m) => Math.max(...ep.slice(m * 4, m * 4 + 4))); nota = 'Probabilidad de encontrarla en la zona cada mes (modelo de BirdNET).'; }
    else if (e && e.meses.reduce((a, b) => a + b, 0) >= 5) { v = e.meses; nota = 'Observaciones de cada mes en la comarca (iNaturalist).'; }
    if (!v) return '';
    const max = Math.max(...v), hoy = new Date().getMonth();
    const ahora = v[hoy] / max;
    return `<h3>Cuándo se ve</h3><div class="id-meses">${v.map((x, m) => `<span class="${m === hoy ? 'hoy' : ''}"><i style="height:${Math.max(3, x / max * 100)}%"></i>${MESES[m]}</span>`).join('')}</div>
      <p class="meta">${ahora >= 0.5 ? `Buena época ahora, en ${NOMBRE_MES[hoy]}.` : ahora >= 0.15 ? `En ${NOMBRE_MES[hoy]} se ve menos.` : `En ${NOMBRE_MES[hoy]} es raro verla.`} ${nota}</p>`;
  }
  async function abrirFicha(r) {
    cerrarFicha();
    const d = await cargarDatos(), g = GRUPOS[r.grupo] || GRUPOS.animal, yo = hoja = document.createElement('div');
    yo.className = 'hoja-fondo';
    const audioMio = est.tipo === 'audio' && est.audio && r.seg != null;
    yo.innerHTML = `<div class="hoja id-ficha" role="dialog" aria-modal="true" aria-label="${esc(nombre(r))}"><button class="hoja-cerrar" data-cerrar aria-label="Cerrar">✕</button>
      <h2 class="h-titulo">${esc(nombre(r))}</h2><p class="meta">${r.comun ? `<em>${esc(r.sci)}</em> · ` : ''}${g[0]} ${g[1]} · <b>${palabra(r)}</b></p>
      ${CUIDADO[r.sci] ? `<div class="aviso peligro">⚠️ ${esc(CUIDADO[r.sci])}</div>` : ''}
      ${r.grupo === 'hongo' ? '<div class="aviso peligro"><b>No la comas.</b> Esta foto no basta para saber si es venenosa.</div>' : ''}
      <figure id="id-f-foto" class="id-f-foto"></figure>
      ${r.grupo === 'ave' || r.grupo === 'anfibio' || audioMio ? `<div class="h-botones">${audioMio ? '<button type="button" class="h-btn" id="id-mio">▶ Tu grabación</button>' : ''}<button type="button" class="h-btn" id="id-ref">▶ Cómo suena</button></div><p class="meta" id="id-ref-autor"></p>` : ''}
      <h3>Qué es</h3><p id="id-f-texto" class="meta">Buscando información…</p>
      <h3>Dónde se ha visto</h3><p class="meta" id="id-f-zona">${esc(zonaTexto(r))}.</p><div id="id-f-mapa" class="id-f-mapa" hidden></div>
      ${epocaHTML(r, d)}
      ${r.grupo === 'planta' ? '<p class="aviso">🌿 No la comas ni la uses en infusiones por lo que diga esta ficha.</p>' : ''}
      <p class="meta id-fuentes" id="id-f-fuentes"></p></div>`;
    document.body.appendChild(yo);
    const $ = (s) => yo.querySelector(s), viva = () => hoja === yo;
    const fuentes = [r.e || r.id ? `<a href="https://www.inaturalist.org/taxa/${encodeURIComponent((r.e || r).id)}" target="_blank" rel="noopener">iNaturalist</a>` : `<a href="https://www.inaturalist.org/taxa/${encodeURIComponent(r.sci.replace(/ /g, '-'))}" target="_blank" rel="noopener">iNaturalist</a>`];
    const pieFuentes = () => { $('#id-f-fuentes').innerHTML = 'Fuentes: ' + fuentes.join(' · ') + ` · Datos de la zona revisados el ${esc(P().fechaCorta(d.actualizado))}.`; };
    pieFuentes();
    const ponerFoto = (f) => {
      if (!viva() || !f || !/^https:\/\//.test(f.url)) return;
      $('#id-f-foto').innerHTML = `<img src="${esc(f.url)}" alt="${esc(nombre(r))}" referrerpolicy="no-referrer"><figcaption>Foto: ${esc(f.autor || 'iNaturalist')}${/CC|rights/i.test(f.autor || '') ? '' : ' · ' + esc(lic(f.lic))}</figcaption>`;
      $('#id-f-foto img').onerror = () => { $('#id-f-foto').innerHTML = ''; };
    };
    if (r.e && r.e.foto) ponerFoto(r.e.foto);

    // --- sonidos ---
    const tocar = (boton, url, texto) => {
      const era = sonido && sonido.boton === boton; callar();
      yo.querySelectorAll('.h-btn').forEach((b) => { if (b.dataset.t) b.textContent = b.dataset.t; });
      if (era) return;
      boton.dataset.t = texto; boton.textContent = '■ Parar';
      sonido = new Audio(url); sonido.boton = boton;
      sonido.onended = () => { boton.textContent = texto; sonido = null; };
      sonido.onerror = () => { boton.textContent = 'No se puede reproducir'; sonido = null; };
      sonido.play().catch(() => { /* ya avisa onerror */ });
    };
    if (audioMio) {
      let url = null;
      $('#id-mio').onclick = (ev) => {
        if (!url) { const i = Math.max(0, Math.min(Math.round(r.seg * SR) - SR / 2, est.audio.pcm.length - VENTANA)); url = wav(est.audio.pcm.slice(Math.max(0, i), i + VENTANA + SR)); }
        tocar(ev.currentTarget, url, '▶ Tu grabación');
      };
    }

    // --- iNaturalist: dónde, foto libre y canto de referencia ---
    const taxon = r.e ? { taxon_id: r.e.id } : { taxon_name: r.sci };
    if (!(r.e && r.e.foto)) {
      inat('observations', { ...taxon, quality_grade: 'research', photo_license: 'cc0,cc-by,cc-by-nc,cc-by-sa,cc-by-nc-sa', order_by: 'votes', per_page: 1, fields: '(photos:(url:!t,attribution:!t,license_code:!t))' })
        .then((j) => { const f = j.results.length && j.results[0].photos.find((x) => x.license_code); if (f) ponerFoto({ url: f.url.replace('/square.', '/medium.'), autor: f.attribution, lic: f.license_code }); }).catch(() => {});
    }
    inat('observations', { ...taxon, lat: CASA.lat, lng: CASA.lon, radius: 60, verifiable: 'true', order_by: 'observed_on', per_page: 100, fields: '(location:!t,observed_on:!t,place_guess:!t,uri:!t,obscured:!t)' })
      .then((j) => { if (viva()) pintarDonde(yo, j, r); }).catch(() => {});
    if ($('#id-ref')) {
      const b = $('#id-ref'); b.disabled = true;
      const pedirCanto = (extra) => inat('observations', { ...taxon, ...extra, sounds: 'true', quality_grade: 'research', order_by: 'votes', per_page: 10, fields: '(sounds:(file_url:!t,attribution:!t,license_code:!t),uri:!t)' })
        .then((j) => { for (const o of j.results) for (const s of o.sounds || []) if (s.license_code && /^https:\/\//.test(s.file_url || '')) return { ...s, uri: o.uri }; return null; });
      pedirCanto({ place_id: 6774 }).then((s) => s || pedirCanto({})).then((s) => {
        if (!viva()) return;
        if (!s) { b.remove(); return; }
        b.disabled = false; b.onclick = () => tocar(b, s.file_url, '▶ Cómo suena');
        $('#id-ref-autor').textContent = 'Canto de referencia: ' + (s.attribution || 'iNaturalist');
      }).catch(() => { if (viva()) b.remove(); });
    }

    // --- Wikipedia en español ---
    leer('https://es.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(r.sci.replace(/ /g, '_')), 'json').then((w) => {
      if (!viva()) return;
      const t = w.type === 'standard' ? sinComida(w.extract || '', r.grupo) : '';
      $('#id-f-texto').className = t ? '' : 'meta';
      $('#id-f-texto').textContent = t || 'Wikipedia no tiene un resumen útil de esta especie en español.';
      if (w.type === 'standard') { fuentes.unshift(`<a href="${esc(w.content_urls.desktop.page)}" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA)`); pieFuentes(); }
    }).catch((e) => { if (viva()) $('#id-f-texto').textContent = navigator.onLine === false ? 'Sin conexión: la descripción se verá cuando tengas cobertura.' : 'Wikipedia no tiene ficha de esta especie en español.'; });

    yo.addEventListener('click', (ev) => { if (ev.target === yo || ev.target.closest('[data-cerrar]')) cerrarFicha(); });
  }
  function pintarDonde(yo, j, r) {
    const z = yo.querySelector('#id-f-zona'), o = j.results.map((x) => {
      const [lat, lon] = String(x.location || '').split(',').map(Number);
      return { ...x, lat, lon, km: P().distancia(CASA, { lat, lon }) };
    }).filter((x) => isFinite(x.lat) && isFinite(x.lon));
    if (!o.length) { z.textContent = r.e ? zonaTexto(r) + '. Sin puntos que enseñar en el mapa.' : 'Nadie la ha registrado en iNaturalist a menos de 60 km. Puede ser rara aquí, cultivada, o la app se equivoca.'; return; }
    const exactas = o.filter((x) => !x.obscured), c = (exactas.length ? exactas : o).slice().sort((a, b) => a.km - b.km)[0], u = o[0];
    z.innerHTML = `La más cercana, a <b>${esc(P().fmtKm(c.km))}</b> de la casa${c.place_guess ? ` (${esc(c.place_guess)})` : ''}. La última, el ${esc(P().fechaCorta(u.observed_on))}. ${j.total_results > o.length ? `En el mapa, las ${o.length} más recientes de ${j.total_results}.` : ''}${exactas.length < o.length ? ' De algunas especies protegidas solo se da un punto aproximado.' : ''}`;
    if (!window.L) return;
    const caja = yo.querySelector('#id-f-mapa'); caja.hidden = false;
    const m = yo.mapa = L.map(caja, { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(m);
    L.marker([CASA.lat, CASA.lon], { icon: L.divIcon({ className: 'id-casa', html: '🏠', iconSize: [24, 24] }) }).addTo(m);
    const pts = o.map((x) => {
      L.circleMarker([x.lat, x.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: '#1f8a6d', fillOpacity: x.obscured ? 0.45 : 0.95 })
        .bindPopup(`${esc(P().fechaCorta(x.observed_on))}${x.place_guess ? '<br>' + esc(x.place_guess) : ''}${/^https:\/\/(www\.)?inaturalist\.org\//.test(x.uri || '') ? `<br><a href="${esc(x.uri)}" target="_blank" rel="noopener">Ver la observación</a>` : ''}`).addTo(m);
      return [x.lat, x.lon];
    });
    m.fitBounds(pts.concat([[CASA.lat, CASA.lon]]), { padding: [18, 18], maxZoom: 13 });
  }

  // ---------------------------------------------------------------------
  //  Toques
  // ---------------------------------------------------------------------
  function limpiar() { turno++; est.fase = 'inicio'; est.nota = ''; est.foco = null; est.resultados = []; est.audio = null; if (est.url) { URL.revokeObjectURL(est.url); est.url = null; est.img = null; } }
  function salir() {
    document.body.classList.remove('sin-mapa');
    cerrarFicha(); soltarMicro(); apagar();
    if (est.fase === 'grabando' || est.fase === 'trabajando') limpiar();
  }
  document.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (e.target.id === 'id-foto') {
      e.target.value = ''; limpiar(); ponerTrabajando('foto', 'Abriendo la foto…');
      try { const a = await abrirImagen(f); est.img = a.img; est.url = a.url; analizarFoto(); } catch (x) { fallo(textoError(x)); }
    } else if (e.target.id === 'id-audio') { e.target.value = ''; limpiar(); archivoAudio(f); }
  });
  document.addEventListener('click', async (e) => {
    if (!visible()) return;
    const b = e.target.closest('button, .id-esp, #id-toca'); if (!b || (hoja && hoja.contains(b))) return;
    if (b.dataset.esp) abrirFicha(est.resultados[+b.dataset.esp]);
    else if (b.id === 'id-grabar') {
      limpiar();
      try { await grabar(); est.fase = 'grabando'; est.tipo = 'audio'; repintar(); }
      catch (x) { est.tipo = 'audio'; fallo(x.message === 'permiso' ? 'No tengo permiso para usar el micrófono. En el iPhone: Ajustes, Apps, Safari, Micrófono, Permitir. Después vuelve a probar.' : 'No puedo usar el micrófono de este dispositivo.'); }
    } else if (b.id === 'id-parar') parar();
    else if (b.id === 'id-cancelar' || b.id === 'id-nuevo') { soltarMicro(); limpiar(); if (motor) apagar(); repintar(); }
    else if (b.id === 'id-entera') { est.foco = null; analizarFoto(); }
    else if (b.id === 'id-toca' && est.fase !== 'trabajando') {
      const c = b.getBoundingClientRect(), W = est.img.naturalWidth, H = est.img.naturalHeight, x = (e.clientX - c.left) / c.width * W, y = (e.clientY - c.top) / c.height * H;
      // si toca otra vez cerca del mismo sitio, se acerca más
      const a = est.foco, dentro = a && Math.hypot(x - a.x - a.w / 2, y - a.y - a.h / 2) < a.w * 0.35;
      const l = Math.max(120, dentro ? a.w * 0.6 : Math.min(W, H) * 0.45), lado = Math.min(l, W, H);
      est.foco = { x: Math.max(0, Math.min(W - lado, x - lado / 2)), y: Math.max(0, Math.min(H - lado, y - lado / 2)), w: lado, h: lado };
      analizarFoto();
    } else if (b.id === 'id-descargar') {
      b.disabled = true; b.textContent = 'Descargando…';
      const caja = document.querySelector('.id-preparar .id-prog'); if (caja) caja.hidden = false;
      try {
        for (const p of ['foto', 'audio']) if (!est.listo[p]) {
          await Promise.all(pequenos(p).map((u) => leer(u, 'arrayBuffer')));
          await descargar(p, (n, t) => { const i = document.querySelector('#id-prog-barra2'), s = document.querySelector('#id-prog2'); if (i) i.style.width = n / t * 100 + '%'; if (s) s.textContent = `${p === 'foto' ? 'Fotos' : 'Cantos'}: ${Math.round(n)} de ${Math.round(t)} MB`; });
        }
        await comprobarListo();
        if (est.fase === 'inicio') repintar();
      } catch (x) { const s = document.querySelector('#id-prog2'); b.disabled = false; b.textContent = 'Reintentar'; if (s) s.textContent = textoError(new Error('descarga')); }
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && hoja) cerrarFicha();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('id-esp')) { e.preventDefault(); e.target.click(); }
  });
  window.addEventListener('pagehide', () => soltarMicro());

  comprobarListo().then(() => { if (est.fase === 'inicio') repintar(); });
  window.PAEspecies = { pintar, salir, pista: () => 'Haz una foto o graba un canto y mira qué es', estado: est };
})();
