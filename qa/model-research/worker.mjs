// ORT 1.31.1 worker for model-research. Uses the same dist bundle + asyncify wasm that the app
// bundles (onnxruntime-web-birefnet@1.31.1). One worker handles init -> create -> run(s).
let ort = null;
let session = null;
let lastInput = null;
let envInfo = null;

function errInfo(e) {
  return {
    name: e && e.name ? e.name : 'Error',
    message: String((e && e.message) || e).slice(0, 3000),
    stack: String((e && e.stack) || '').slice(0, 2000),
  };
}
function log(stage, data) { self.postMessage({ type: 'log', t: Math.round(performance.now()), stage, data }); }

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const id = msg.id;
  try {
    if (msg.op === 'init') {
      const t0 = performance.now();
      ort = await import('/ort/ort.webgpu.bundle.min.mjs');
      ort.env.logLevel = msg.logLevel || 'warning';
      const threads = msg.numThreads === undefined ? 4 : msg.numThreads;
      ort.env.wasm.numThreads = threads;
      ort.env.wasm.wasmPaths = {
        mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs',
        wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm',
      };
      let gpu = null;
      if (typeof navigator !== 'undefined' && navigator.gpu) {
        gpu = { present: true, adapter: null, error: null };
        try {
          const adapter = await navigator.gpu.requestAdapter();
          if (adapter) {
            const info = adapter.info || {};
            gpu.adapter = {
              vendor: info.vendor || null, architecture: info.architecture || null,
              device: info.device || null, description: info.description || null,
              isFallbackAdapter: adapter.isFallbackAdapter === undefined ? null : adapter.isFallbackAdapter,
              features: Array.from(adapter.features || []).slice(0, 40),
            };
          }
        } catch (e) { gpu.error = errInfo(e); }
      } else {
        gpu = { present: false };
      }
      envInfo = {
        ortVersion: (ort.env.versions && (ort.env.versions.common || ort.env.versions.webgpu)) || null,
        versions: ort.env.versions || null,
        crossOriginIsolated: self.crossOriginIsolated === true,
        hardwareConcurrency: navigator.hardwareConcurrency || null,
        wasmThreadsRequested: threads,
        wasmThreadsEffective: ort.env.wasm.numThreads,
        wasmPaths: ort.env.wasm.wasmPaths,
        gpu,
        initMs: performance.now() - t0,
      };
      log('init', { ortVersion: envInfo.ortVersion, crossOriginIsolated: envInfo.crossOriginIsolated, wasmThreads: envInfo.wasmThreadsEffective, gpu: gpu && gpu.adapter });
      self.postMessage({ id, ok: true, result: envInfo });
      return;
    }

    if (msg.op === 'create') {
      if (session) { try { await session.release(); } catch {} session = null; }
      lastInput = null;
      const tFetch = performance.now();
      const r = await fetch(msg.modelUrl, { cache: 'no-store' });
      if (!r.ok) throw new Error('model fetch failed: HTTP ' + r.status);
      const buf = await r.arrayBuffer();
      const fetchMs = performance.now() - tFetch;
      const tCreate = performance.now();
      let createErr = null;
      const opts = { executionProviders: [msg.ep], graphOptimizationLevel: 'all' };
      if (msg.ep === 'webgpu' && msg.powerPreference && ort.env.webgpu) {
        try { ort.env.webgpu.powerPreference = msg.powerPreference; } catch {}
      }
      try { session = await ort.InferenceSession.create(buf, opts); } catch (e) { createErr = errInfo(e); }
      const createMs = performance.now() - tCreate;
      if (!session) {
        self.postMessage({ id, ok: true, result: { ok: false, phase: 'create', ep: msg.ep, modelBytes: buf.byteLength, fetchMs, createMs, error: createErr } });
        return;
      }
      let inputMetadata = null, outputMetadata = null;
      try { inputMetadata = session.inputMetadata ? JSON.parse(JSON.stringify(session.inputMetadata)) : null; } catch {}
      try { outputMetadata = session.outputMetadata ? JSON.parse(JSON.stringify(session.outputMetadata)) : null; } catch {}
      const res = {
        ok: true, ep: msg.ep, modelBytes: buf.byteLength, fetchMs, createMs,
        inputNames: Array.from(session.inputNames || []),
        outputNames: Array.from(session.outputNames || []),
        inputMetadata, outputMetadata,
        webgpuDeviceSet: !!(ort.env.webgpu && ort.env.webgpu.device),
      };
      log('create', { ep: msg.ep, createMs: Math.round(createMs), inputs: res.inputNames, outputs: res.outputNames });
      self.postMessage({ id, ok: true, result: res });
      return;
    }

    if (msg.op === 'run') {
      if (!session) throw new Error('run before create');
      if (msg.data) {
        lastInput = { data: new Float32Array(msg.data), dims: msg.dims };
      }
      if (!lastInput) throw new Error('run without input');
      const inputName = msg.inputName || Array.from(session.inputNames)[0];
      const tensor = new ort.Tensor('float32', lastInput.data, lastInput.dims);
      const t0 = performance.now();
      const outs = await session.run({ [inputName]: tensor });
      const ms = performance.now() - t0;
      const keys = Object.keys(outs);
      const outputs = [];
      const transfers = [];
      for (const k of keys) {
        const o = outs[k];
        // Copy so transfer does not detach any tensor-owned buffer we might reuse.
        const copy = o.data.slice();
        outputs.push({ name: k, dims: Array.from(o.dims), type: o.type, data: copy.buffer, length: copy.length });
        transfers.push(copy.buffer);
      }
      const resolvers = {};
      try { resolvers.dims = Array.from(lastInput.dims); } catch {}
      self.postMessage({ id, ok: true, result: { ok: true, ms, inputName, outputs, runDims: resolvers.dims } }, transfers);
      return;
    }

    if (msg.op === 'dispose') {
      if (session) { try { await session.release(); } catch {} session = null; }
      self.postMessage({ id, ok: true, result: { ok: true } });
      return;
    }

    throw new Error('unknown op ' + msg.op);
  } catch (e) {
    self.postMessage({ id, ok: false, error: errInfo(e) });
  }
};
