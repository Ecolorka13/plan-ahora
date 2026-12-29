/* PLAN AHORA · Km por carretera calculados en el móvil, sin mandar la ubicación a nadie y también sin cobertura.
   Lee la red de carreteras de la zona (datos/carreteras.bin, de OpenStreetMap; formato en scripts/carreteras.py)
   y busca el camino más rápido en coche. Devuelve los km de ese camino. */
(function () {
  'use strict';
  const CELDA = 0.02;          // cuadrícula para encontrar la carretera más cercana (unos 2 km)
  const MAX_FUERA = 6000;      // más lejos que esto de una carretera conocida, no se da por bueno
  const GRADO = 111200;
  let red = null, carga = null;
  const enganches = new WeakMap();

  function leer(buf) {
    const b = new Uint8Array(buf);
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'PAC1') throw new Error('formato');
    let i = 4;
    const v = () => { let r = 0, m = 1, x; do { x = b[i++]; r += (x & 127) * m; m *= 128; } while (x > 127); return r; };
    const z = () => { const n = v(); return n & 1 ? -(n + 1) / 2 : n / 2; };
    const N = v(), la = new Int32Array(N), lo = new Int32Array(N);
    for (let k = 0, y = 0, x = 0; k < N; k++) { la[k] = y += z(); lo[k] = x += z(); }
    const T = v(), A = new Int32Array(T), B = new Int32Array(T), M = new Float64Array(T), S = new Float64Array(T), F = new Uint8Array(T);
    const ini = new Int32Array(T + 1), py = [], px = [];
    for (let t = 0, a = 0; t < T; t++) {
      a += z(); A[t] = a; B[t] = a + z(); M[t] = v(); S[t] = M[t] / v(); F[t] = v();
      ini[t] = py.length;
      let y = la[a], x = lo[a]; py.push(y); px.push(x);
      for (let n = v(); n > 0; n--) { y += z(); x += z(); py.push(y); px.push(x); }
      py.push(la[B[t]]); px.push(lo[B[t]]);
    }
    ini[T] = py.length;
    if (i !== b.length) throw new Error('archivo incompleto');
    // Vecinos de cada cruce
    const pr = new Int32Array(N + 1);
    for (let t = 0; t < T; t++) { pr[A[t] + 1]++; if (!(F[t] & 1)) pr[B[t] + 1]++; }
    for (let k = 0; k < N; k++) pr[k + 1] += pr[k];
    const pos = pr.slice(), sal = new Int32Array(pr[N]);
    for (let t = 0; t < T; t++) { sal[pos[A[t]]++] = t; if (!(F[t] & 1)) sal[pos[B[t]]++] = t; }
    // Cuadrícula de segmentos (sin autovías: a ellas solo se entra por los accesos)
    const rejilla = new Map();
    for (let t = 0; t < T; t++) {
      if (F[t] & 2) continue;
      for (let k = ini[t]; k < ini[t + 1] - 1; k++) {
        const y0 = celda(Math.min(py[k], py[k + 1])), y1 = celda(Math.max(py[k], py[k + 1]));
        const x0 = celda(Math.min(px[k], px[k + 1])), x1 = celda(Math.max(px[k], px[k + 1]));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const c = y * 100000 + x, l = rejilla.get(c);
          if (l) l.push(t, k); else rejilla.set(c, [t, k]);
        }
      }
    }
    return { N, A, B, M, S, F, ini, py, px, pr, sal, rejilla };
  }
  const celda = (e5) => Math.floor(e5 / 1e5 / CELDA);

  // Punto de carretera más cercano: { t: tramo, f: fracción recorrida desde A, fuera: metros hasta la carretera }
  function enganchar(p) {
    if (enganches.has(p)) return enganches.get(p);
    const { ini, py, px, rejilla } = red;
    const Y = p.lat * 1e5, X = p.lon * 1e5, ky = GRADO / 1e5, kx = ky * Math.cos(p.lat * Math.PI / 180);
    const cy = celda(Y), cx = celda(X), lado = CELDA * GRADO * Math.cos(p.lat * Math.PI / 180);
    let mejor = MAX_FUERA, t = -1, k = -1, u = 0;
    for (let r = 0; r <= 4 && (r - 1) * lado < mejor; r++) {
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(y - cy), Math.abs(x - cx)) !== r) continue;
        const l = rejilla.get(y * 100000 + x);
        if (!l) continue;
        for (let i = 0; i < l.length; i += 2) {
          const q = l[i + 1], ax = (px[q] - X) * kx, ay = (py[q] - Y) * ky, dx = (px[q + 1] - px[q]) * kx, dy = (py[q + 1] - py[q]) * ky;
          const l2 = dx * dx + dy * dy, w = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
          const d = Math.hypot(ax + w * dx, ay + w * dy);
          if (d < mejor) { mejor = d; t = l[i]; k = q; u = w; }
        }
      }
    }
    let r = null;
    if (t >= 0) {
      let antes = 0, total = 0;
      for (let q = ini[t]; q < ini[t + 1] - 1; q++) {
        const s = Math.hypot((px[q + 1] - px[q]) * kx, (py[q + 1] - py[q]) * ky);
        if (q < k) antes += s; else if (q === k) antes += s * u;
        total += s;
      }
      r = { t, f: total ? antes / total : 0, fuera: mejor };
    }
    enganches.set(p, r);
    return r;
  }

  // Prepara los km desde un punto a cualquier otro. Devuelve null si el punto queda fuera del mapa de carreteras.
  function desde(o) {
    const e = red && enganchar(o);
    if (!e) return null;
    const { N, A, B, M, S, F, pr, sal } = red;
    const seg = new Float64Array(N).fill(Infinity), met = new Float64Array(N), hecho = new Uint8Array(N);
    const mk = [], mv = []; // montón: tiempo y cruce
    const meter = (n, s, m) => {
      if (s >= seg[n]) return;
      seg[n] = s; met[n] = m;
      let i = mk.length; mk.push(s); mv.push(n);
      while (i) { const j = (i - 1) >> 1; if (mk[j] <= s) break; mk[i] = mk[j]; mv[i] = mv[j]; i = j; }
      mk[i] = s; mv[i] = n;
    };
    const sacar = () => {
      const n = mv[0], s = mk.pop(), w = mv.pop(), L = mk.length;
      if (L) {
        let i = 0;
        for (;;) { let j = 2 * i + 1; if (j >= L) break; if (j + 1 < L && mk[j + 1] < mk[j]) j++; if (mk[j] >= s) break; mk[i] = mk[j]; mv[i] = mv[j]; i = j; }
        mk[i] = s; mv[i] = w;
      }
      return n;
    };
    if (!(F[e.t] & 1)) meter(A[e.t], S[e.t] * e.f, M[e.t] * e.f);
    meter(B[e.t], S[e.t] * (1 - e.f), M[e.t] * (1 - e.f));
    while (mk.length) {
      const n = sacar();
      if (hecho[n]) continue;
      hecho[n] = 1;
      for (let i = pr[n]; i < pr[n + 1]; i++) { const t = sal[i], d = A[t] === n ? B[t] : A[t]; if (!hecho[d]) meter(d, seg[n] + S[t], met[n] + M[t]); }
    }
    return (p) => {
      const q = enganchar(p);
      if (!q) return null;
      const { t, f } = q, unico = F[t] & 1;
      let s = seg[A[t]] + S[t] * f, m = met[A[t]] + M[t] * f;
      if (!unico && seg[B[t]] + S[t] * (1 - f) < s) { s = seg[B[t]] + S[t] * (1 - f); m = met[B[t]] + M[t] * (1 - f); }
      if (t === e.t && (!unico || f >= e.f) && S[t] * Math.abs(f - e.f) <= s) { s = 0; m = M[t] * Math.abs(f - e.f); }
      return s === Infinity ? null : (m + e.fuera + q.fuera) / 1000;
    };
  }

  function cargar() {
    if (!carga) {
      carga = fetch('datos/carreteras.bin').then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((b) => { red = leer(b); return true; }).catch(() => { carga = null; return false; });
    }
    return carga;
  }
  window.PACarreteras = { cargar, desde, lista: () => !!red };
})();
