/* PLAN AHORA · Motor del identificador. Corre en segundo plano (Web Worker) dentro del móvil:
   ni las fotos ni los audios salen del dispositivo.
   Mensajes que recibe: { tipo:'cargar', nombre, modelo, wasm } y { tipo:'usar', n, nombre, entrada, forma }. */
/* global ort */
importScripts('vendor/onnxruntime/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;      // GitHub Pages no permite varios hilos
ort.env.wasm.wasmPaths = new URL('vendor/onnxruntime/', self.location.href).href;
ort.env.logLevel = 'error';

const sesiones = {};

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.tipo === 'cargar') {
      if (m.wasm) ort.env.wasm.wasmBinary = m.wasm;
      sesiones[m.nombre] = await ort.InferenceSession.create(new Uint8Array(m.modelo), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      self.postMessage({ n: m.n });
    } else if (m.tipo === 'usar') {
      const s = sesiones[m.nombre];
      const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', m.entrada, m.forma) });
      const salida = r[m.salida || s.outputNames[0]].data;
      const copia = Float32Array.from(salida);
      self.postMessage({ n: m.n, salida: copia }, [copia.buffer]);
    }
  } catch (err) {
    self.postMessage({ n: m.n, error: String((err && err.message) || err) });
  }
};
