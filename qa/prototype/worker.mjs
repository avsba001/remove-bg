// P1 runtime prototype worker. Runs one scenario per dedicated Worker.
// Protocol: onmessage({...config}) -> postMessage({type:'log',...})* -> postMessage({type:'result', result}).

const CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/';
const EXPECTED = {
  mjs: { bytes: 49241, sha256: '2004e7fc76dd246901aaec08a7268cfb9832dcafa9e5a889b7f23f990ffe16ab', mime: 'application/javascript' },
  wasm: { bytes: 23013109, sha256: 'd7de09721a4bbc4f3c8a8b8824da82475189bda7ebcfd9ac83e5b162a7d7d479', mime: 'application/wasm' },
  model: { bytes: 98451949, sha256: 'cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81', mime: 'application/octet-stream' },
};

// Capture console output (e.g. ORT's own warnings) so it can be returned in the result.
const consoleBuffer = [];
const consoleStats = { total: 0, webgpuValidationErrors: 0, firstValidationError: null };
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    let text = '';
    try { text = args.map((a) => { try { return typeof a === 'string' ? a : a instanceof Error ? (a.message || a.stack || String(a)) : JSON.stringify(a); } catch { return String(a); } }).join(' '); } catch { text = '[unserializable console args]'; }
    consoleStats.total++;
    if (/WebGPU validation error/.test(text)) {
      consoleStats.webgpuValidationErrors++;
      if (!consoleStats.firstValidationError) consoleStats.firstValidationError = text.slice(0, 2400);
    }
    if (consoleBuffer.length < 120) consoleBuffer.push((level + ': ' + text).slice(0, 900));
    try { orig(...args); } catch {}
  };
}
self.addEventListener('unhandledrejection', (e) => { consoleBuffer.push('unhandledrejection: ' + String(e.reason)); });

const serErr = (e) => ({
  name: e?.name, message: e?.message !== undefined ? String(e.message) : String(e),
  code: e?.code, stack: e?.stack ? String(e.stack).split('\n').slice(0, 8).join('\n') : undefined,
});

async function sha256Hex(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

// Cache key: synthetic same-origin URLs (never fetched over the network).
const cacheKeyFor = (src) => new URL('/__qa-cache/' + encodeURIComponent(src), self.location.origin).href;
const metaKeyFor = (src) => new URL('/__qa-cache-meta/' + encodeURIComponent(src), self.location.origin).href;

async function readMeta(cache, src) {
  try {
    const res = await cache.match(metaKeyFor(src));
    return res ? await res.json() : null;
  } catch { return null; }
}

async function loadBytes(cfg, role, src, log) {
  const spec = EXPECTED[role];
  const expectedSha = (cfg.expectedSha256 && cfg.expectedSha256[role]) || (spec && spec.sha256);
  const mime = (cfg.mimes && cfg.mimes[role]) || (spec && spec.mime) || 'application/octet-stream';
  const cacheName = cfg.cacheName || null;
  const useCache = !!cacheName && cfg.cacheMode !== 'network';
  const out = { role, src, expectedSha256: expectedSha, cacheName, cacheMode: cfg.cacheMode || 'network' };
  let cache = null;
  if (useCache) cache = await caches.open(cacheName);

  if (useCache) {
    const t0 = performance.now();
    let hit = null;
    try { hit = await cache.match(cacheKeyFor(src)); } catch (e) { out.cacheMatchError = serErr(e); }
    if (hit) {
      const buf = await hit.arrayBuffer();
      out.cacheReadMs = performance.now() - t0;
      const t1 = performance.now();
      const hash = await sha256Hex(buf);
      out.hashMs = performance.now() - t1;
      out.source = 'cache';
      out.bytes = buf.byteLength;
      out.sha256 = hash;
      out.integrityOk = expectedSha ? hash === expectedSha : null;
      out.meta = await readMeta(cache, src);
      if (out.integrityOk === false) {
        log('cache-integrity-mismatch', { role, src, got: hash, expected: expectedSha });
        await cache.delete(cacheKeyFor(src));
        await cache.delete(metaKeyFor(src));
        out.cacheEvicted = true;
      } else {
        out.blob = new Blob([buf], { type: mime });
        out.buf = buf;
        log('cache-hit', { role, bytes: buf.byteLength, sha256: hash, cacheReadMs: Math.round(out.cacheReadMs), hashMs: Math.round(out.hashMs) });
        return out;
      }
    }
  }
  if (cfg.cacheMode === 'cache-only') {
    const e = new Error('cache miss for ' + role + ': ' + src); e.name = 'CacheMissError'; throw e;
  }

  const tFetch = performance.now();
  const res = await fetch(src, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
  out.status = res.status;
  if (!res.ok) { const e = new Error('fetch ' + role + ' failed: HTTP ' + res.status + ' ' + src); e.name = 'FetchError'; throw e; }
  const buf = await res.arrayBuffer();
  out.fetchMs = performance.now() - tFetch;
  out.bytes = buf.byteLength;
  out.source = 'network';
  const tHash = performance.now();
  const hash = await sha256Hex(buf);
  out.hashMs = performance.now() - tHash;
  out.sha256 = hash;
  out.integrityOk = expectedSha ? hash === expectedSha : null;
  if (expectedSha && hash !== expectedSha) {
    const e = new Error('integrity check failed for ' + role + ': expected ' + expectedSha + ', got ' + hash);
    e.name = 'IntegrityError'; throw e;
  }
  out.blob = new Blob([buf], { type: mime });
  out.buf = buf;
  if (useCache) {
    const tPut = performance.now();
    try {
      await cache.put(cacheKeyFor(src), new Response(out.blob, { headers: { 'content-type': mime, 'content-length': String(buf.byteLength) } }));
      await cache.put(metaKeyFor(src), new Response(JSON.stringify({ role, src, sha256: hash, bytes: buf.byteLength, mime, storedAt: new Date().toISOString() }), { headers: { 'content-type': 'application/json' } }));
      out.cacheWriteMs = performance.now() - tPut;
      out.cached = true;
    } catch (e) {
      out.cacheWriteError = serErr(e);
      throw e;
    }
  }
  log('fetched', { role, bytes: buf.byteLength, sha256: hash, fetchMs: Math.round(out.fetchMs), hashMs: Math.round(out.hashMs), cacheWriteMs: Math.round(out.cacheWriteMs || 0) });
  return out;
}

const fileSummary = (f) => {
  if (!f) return f;
  const { buf, blob, ...rest } = f;
  return { ...rest, hasBuf: !!buf, blobBytes: blob ? blob.size : undefined };
};

async function probeEnv() {
  const env = {
    origin: self.location.origin, href: self.location.href, workerName: self.name || '',
    userAgent: self.navigator.userAgent,
    secureContext: self.isSecureContext,
    crossOriginIsolated: self.crossOriginIsolated,
    hasCaches: typeof caches !== 'undefined',
    hasCryptoSubtle: !!(self.crypto && self.crypto.subtle),
    hardwareConcurrency: self.navigator.hardwareConcurrency,
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hasGpu: !!(self.navigator && self.navigator.gpu),
    hasOffscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    hasCreateImageBitmap: typeof createImageBitmap !== 'undefined',
  };
  try { env.storage = await navigator.storage.estimate(); } catch (e) { env.storageError = serErr(e); }
  try { env.cacheNames = await caches.keys(); } catch (e) { env.cacheNamesError = serErr(e); }
  return env;
}

const adapterInfoOf = (adapter) => {
  if (!adapter) return null;
  const i = adapter.info;
  return {
    info: i ? { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description, subgroupMinSize: i.subgroupMinSize, subgroupMaxSize: i.subgroupMaxSize } : null,
    isFallbackAdapter: adapter.isFallbackAdapter ?? null,
    featureCount: adapter.features ? adapter.features.size : null,
    features: adapter.features ? [...adapter.features].slice(0, 20) : [],
    limits: adapter.limits ? { maxTextureDimension2D: adapter.limits.maxTextureDimension2D, maxBufferSize: adapter.limits.maxBufferSize, maxComputeWorkgroupsPerDimension: adapter.limits.maxComputeWorkgroupsPerDimension, maxComputeInvocationsPerWorkgroup: adapter.limits.maxComputeInvocationsPerWorkgroup, maxComputeWorkgroupSizeX: adapter.limits.maxComputeWorkgroupSizeX } : null,
  };
};

async function probeWebGpu(withDevice, log) {
  const out = { hasGpu: !!(self.navigator && self.navigator.gpu), withDevice: !!withDevice };
  if (!out.hasGpu) return out;
  try {
    const t0 = performance.now();
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    out.adapterMs = performance.now() - t0;
    out.adapter = adapterInfoOf(adapter);
    if (adapter && withDevice) {
      const t1 = performance.now();
      const device = await adapter.requestDevice();
      out.deviceMs = performance.now() - t1;
      out.device = { ok: !!device, label: device.label || '' };
      try { device.destroy && device.destroy(); } catch {}
      if (log) log('webgpu-device-probe', out.device);
    }
    try {
      const fb = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
      out.fallbackAdapter = fb ? adapterInfoOf(fb) : null;
    } catch (e) { out.fallbackError = serErr(e); }
  } catch (e) { out.error = serErr(e); }
  return out;
}

function instrumentGpu() {
  const stats = { requestAdapterCalls: 0, requestDeviceCalls: 0, adapters: [], devices: 0, errors: [] };
  try {
    const gpu = self.navigator && self.navigator.gpu;
    if (!gpu) return stats;
    const origReq = gpu.requestAdapter && gpu.requestAdapter.bind(gpu);
    if (origReq) {
      try {
        gpu.requestAdapter = async function (...a) {
          stats.requestAdapterCalls++;
          try {
            const ad = await origReq(...a);
            stats.adapters.push(ad ? { info: ad.info ? { vendor: ad.info.vendor, architecture: ad.info.architecture, device: ad.info.device, description: ad.info.description } : null, isFallbackAdapter: ad.isFallbackAdapter ?? null } : null);
            return ad;
          } catch (e) { stats.errors.push('requestAdapter: ' + String(e)); throw e; }
        };
        stats.patchedRequestAdapter = gpu.requestAdapter !== origReq;
      } catch (e) { stats.requestAdapterPatchError = String(e); }
    }
    if (typeof GPUAdapter !== 'undefined' && GPUAdapter.prototype && GPUAdapter.prototype.requestDevice) {
      const origDev = GPUAdapter.prototype.requestDevice;
      try {
        GPUAdapter.prototype.requestDevice = async function (...a) {
          stats.requestDeviceCalls++;
          const d = await origDev.apply(this, a);
          stats.devices++;
          return d;
        };
        stats.patchedRequestDevice = true;
      } catch (e) { stats.requestDevicePatchError = String(e); }
    }
  } catch (e) { stats.instrumentError = String(e); }
  return stats;
}

function f16ToF32(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i]; const s = (h & 0x8000) >> 15; const e = (h & 0x7c00) >> 10; const f = h & 0x03ff;
    if (e === 0) out[i] = (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    else if (e === 0x1f) out[i] = f ? NaN : (s ? -Infinity : Infinity);
    else out[i] = (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
  }
  return out;
}

function tensorNumbers(out) {
  const data = out.data;
  if (data instanceof Float32Array) return data;
  if (data instanceof Uint16Array && out.type === 'float16') return f16ToF32(data);
  if (Array.isArray(data)) return Float32Array.from(data);
  return null;
}

function statsOf(arr) {
  if (!arr) return null;
  let min = Infinity, max = -Infinity, sum = 0, finite = 0, nonFinite = 0;
  let sumAlpha = 0, alphaMin = Infinity, alphaMax = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Number.isFinite(v)) {
      finite++; sum += v; if (v < min) min = v; if (v > max) max = v;
      const sig = 1 / (1 + Math.exp(-v)); const alpha = 255 * sig;
      sumAlpha += alpha; if (alpha < alphaMin) alphaMin = alpha; if (alpha > alphaMax) alphaMax = alpha;
    } else nonFinite++;
  }
  return {
    length: arr.length, min, max, mean: finite ? sum / finite : null, finite, nonFinite,
    alphaMean255: finite ? sumAlpha / finite : null, alphaMin255: alphaMin, alphaMax255: alphaMax,
    first8: Array.from(arr.slice(0, 8)), middle4: Array.from(arr.slice((arr.length >> 1) - 2, (arr.length >> 1) + 2)),
  };
}

async function buildInput(imageUrl, size) {
  const res = await fetch(imageUrl, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('image fetch failed: HTTP ' + res.status);
  const image = await createImageBitmap(await res.blob());
  const { width, height } = image;
  const ctx = new OffscreenCanvas(size, size).getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2d context unavailable');
  ctx.drawImage(image, 0, 0, size, size);
  const frame = ctx.getImageData(0, 0, size, size);
  image.close();
  const pixels = size * size;
  const input = new Float32Array(3 * pixels);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++) for (let i = 0; i < pixels; i++) input[c * pixels + i] = (frame.data[4 * i + c] / 255 - mean[c]) / std[c];
  return { input, width, height };
}

async function cacheSnapshot(name) {
  const cache = await caches.open(name);
  const reqs = await cache.keys();
  const entries = [];
  for (const req of reqs) {
    const res = await cache.match(req);
    let size = null; let kind = 'response';
    if (res) {
      try { const blob = await res.blob(); size = blob.size; } catch (e) { size = 'err:' + String(e); }
      if (req.url.includes('/__qa-cache-meta/')) kind = 'meta';
      else if (req.url.includes('/__qa-cache/')) kind = 'payload';
    }
    entries.push({ url: req.url, size, kind, contentType: res ? res.headers.get('content-type') : null });
  }
  return { name, count: entries.length, entries };
}

async function runCache(cfg, log) {
  const sources = cfg.sources || {};
  const srcs = {
    mjs: sources.mjs || CDN + 'ort-wasm-simd-threaded.jsep.mjs',
    wasm: sources.wasm || CDN + 'ort-wasm-simd-threaded.jsep.wasm',
    model: sources.model || '/model/model_fp16.onnx',
  };
  const roles = cfg.roles || ['mjs', 'wasm', 'model'];
  const out = { mode: 'cache', env: await probeEnv(), cacheName: cfg.cacheName || 'qa-cache', cacheMode: cfg.cacheMode || 'cache-first', sources: srcs, files: [] };
  for (const role of roles) {
    const t0 = performance.now();
    const f = await loadBytes(cfg, role, srcs[role], log);
    f.totalMs = performance.now() - t0;
    // read back exactly what Cache Storage retained, to prove persistence/consistency
    if (cfg.verifyReadback !== false && cfg.cacheMode !== 'network') {
      const cache = await caches.open(out.cacheName);
      const hit = await cache.match(cacheKeyFor(srcs[role]));
      if (hit) {
        const buf = await hit.arrayBuffer();
        f.readbackBytes = buf.byteLength;
        f.readbackSha256 = await sha256Hex(buf);
        f.readbackOk = (buf.byteLength === f.bytes) && (!f.sha256 || f.readbackSha256 === f.sha256);
      } else f.readbackOk = false;
    }
    out.files.push(fileSummary(f));
    log('cache-role-done', { role, source: f.source, bytes: f.bytes, readbackOk: f.readbackOk });
  }
  out.storage = await navigator.storage.estimate();
  out.snapshot = await cacheSnapshot(out.cacheName);
  return out;
}

async function runQuota(cfg, log) {
  const cacheName = cfg.cacheName || 'qa-quota-test';
  const bytes = cfg.bytes || 98451949;
  const out = { mode: 'quota', env: await probeEnv(), cacheName, bytes };
  out.before = await navigator.storage.estimate();
  const cache = await caches.open(cacheName);
  if (cfg.smallKeyFirst) {
    await cache.put('/__qa-quota/small.bin', new Response(new Blob([new Uint8Array(1024)], { type: 'application/octet-stream' })));
    out.smallBefore = (await cache.keys()).map((r) => r.url);
  }
  const t0 = performance.now();
  try {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
    await cache.put('/__qa-quota/huge.bin', new Response(blob, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes) } }));
    out.putOk = true;
  } catch (e) {
    out.putOk = false;
    out.error = serErr(e);
  }
  out.putMs = performance.now() - t0;
  out.after = await navigator.storage.estimate();
  try {
    const keys = await cache.keys();
    out.keysAfter = keys.map((r) => r.url);
    const huge = await cache.match('/__qa-quota/huge.bin');
    if (huge) { const b = await huge.blob(); out.hugeEntryBytes = b.size; } else out.hugeEntryBytes = null;
  } catch (e) { out.inspectError = serErr(e); }
  return out;
}

// Track Worker instances created inside this worker (ORT pthread workers) and any errors they raise.
const workerStats = { created: [], errors: [], closed: [] };
try {
  const OrigWorker = self.Worker;
  self.Worker = class extends OrigWorker {
    constructor(url, options) {
      super(url, options);
      const rec = { t: Math.round(performance.now()), url: String(url), name: (options && options.name) || '', type: (options && options.type) || '' };
      workerStats.created.push(rec);
      this.addEventListener('error', (ev) => workerStats.errors.push({ t: Math.round(performance.now()), url: rec.url, name: rec.name, message: ev.message || '', filename: ev.filename || '', lineno: ev.lineno || 0 }));
      this.addEventListener('close', () => { rec.closed = true; });
    }
  };
  self.Worker.prototype = OrigWorker.prototype;
} catch (e) { workerStats.instrumentError = String(e); }

async function runOrt(cfg, log) {
  const tAll = performance.now();
  const sourcesCfg = cfg.sources || {};
  const sources = {
    mjs: sourcesCfg.mjs || CDN + 'ort-wasm-simd-threaded.jsep.mjs',
    wasm: sourcesCfg.wasm || CDN + 'ort-wasm-simd-threaded.jsep.wasm',
    model: sourcesCfg.model || '/model/model_fp16.onnx',
  };
  const entryUrl = cfg.entryUrl || '/ort/ort.webgpu.bundle.min.mjs';
  const wasmPathsMode = cfg.wasmPathsMode || 'blob';
  if (cfg.wasmPathsMode === 'blob' && /bundle/.test(entryUrl) && !cfg.allowBundleBlobMjs) {
    // Still run: bundle ignores the mjs override; documented in notes.
  }
  const out = {
    mode: 'ort', env: await probeEnv(), sources, files: [], timings: {},
    config: { entryUrl, ep: cfg.ep || 'auto', wasmPathsMode, cacheMode: cfg.cacheMode || 'network', cacheName: cfg.cacheName || null, numThreads: cfg.numThreads ?? 'auto', cacheModel: cfg.cacheModel !== false, imageUrl: cfg.imageUrl || '/og.png' },
  };
  log('start', out.config);
  if (cfg.probeGpu !== false) out.webgpuProbe = await probeWebGpu(!!cfg.withDevice, log);
  const gpuStats = instrumentGpu();

  // 1) runtime files through the selected loading mode
  let wasmPaths;
  const needMjsBlob = wasmPathsMode === 'blob' || wasmPathsMode === 'blob-mjs-only';
  const needWasmBlob = wasmPathsMode === 'blob' || wasmPathsMode === 'blob-wasm-only';
  if (needMjsBlob || needWasmBlob) {
    let mjs = null, wasm = null;
    if (needMjsBlob) { mjs = await loadBytes(cfg, 'mjs', sources.mjs, log); out.files.push(fileSummary(mjs)); }
    if (needWasmBlob) { wasm = await loadBytes(cfg, 'wasm', sources.wasm, log); out.files.push(fileSummary(wasm)); }
    out.blobUrls = {};
    if (mjs) { out.blobUrls.mjs = URL.createObjectURL(mjs.blob); }
    if (wasm) { out.blobUrls.wasm = URL.createObjectURL(wasm.blob); }
    wasmPaths = {
      mjs: needMjsBlob ? out.blobUrls.mjs : sources.mjs,
      wasm: needWasmBlob ? out.blobUrls.wasm : sources.wasm,
    };
  } else if (wasmPathsMode === 'object-http') {
    wasmPaths = { mjs: sources.mjs, wasm: sources.wasm };
  } else if (wasmPathsMode === 'string') {
    wasmPaths = cfg.wasmPrefix || '/ort/';
  }

  // 2) import the ORT entry (in the real app this module is bundled into the worker chunk)
  const tImport = performance.now();
  const ort = await import(entryUrl);
  out.timings.importMs = performance.now() - tImport;
  out.ort = { version: ort.env && ort.env.versions ? ort.env.versions.common : null, hasInferenceSession: typeof ort.InferenceSession === 'function', hasTensor: typeof ort.Tensor === 'function' };
  ort.env.logLevel = cfg.logLevel || 'warning';
  let requestedThreads;
  if (cfg.numThreads === 'ort-default' || cfg.numThreads === undefined) requestedThreads = undefined;
  else if (cfg.numThreads === 'auto') requestedThreads = self.crossOriginIsolated ? Math.min(self.navigator.hardwareConcurrency || 2, 4) : 1;
  else requestedThreads = Number(cfg.numThreads);
  if (requestedThreads !== undefined) ort.env.wasm.numThreads = requestedThreads;
  out.requestedThreads = requestedThreads === undefined ? 'ort-default' : requestedThreads;
  if (wasmPaths !== undefined) ort.env.wasm.wasmPaths = wasmPaths;
  out.appliedWasmPaths = typeof wasmPaths === 'string' ? wasmPaths : wasmPaths;

  // 3) model bytes (cacheable; 98,451,949 bytes)
  const modelCfg = cfg.cacheModel === false ? { ...cfg, cacheName: null, cacheMode: 'network' } : cfg;
  const model = await loadBytes(modelCfg, 'model', sources.model, log);
  out.files.push(fileSummary(model));

  // 4) create session: try WebGPU, fall back to WASM
  let session = null, backend = null, createError = null;
  const webgpuRequested = cfg.ep !== 'wasm';
  const tCreate = performance.now();
  if (webgpuRequested) {
    try {
      session = await ort.InferenceSession.create(model.buf, { executionProviders: ['webgpu'] });
      backend = 'webgpu';
    } catch (e) { createError = serErr(e); log('webgpu-session-error', createError); }
  }
  if (!session) {
    if (cfg.ep === 'webgpu-only') {
      out.createError = createError;
      throw new Error('WebGPU session creation failed: ' + (createError ? createError.message : 'unknown'));
    }
    session = await ort.InferenceSession.create(model.buf, { executionProviders: ['wasm'], graphOptimizationLevel: cfg.wasmGraphOptimizationLevel || 'disabled' });
    backend = cfg.ep === 'wasm' ? 'wasm' : 'wasm-fallback';
  }
  out.timings.sessionCreateMs = performance.now() - tCreate;
  const webgpuDeviceSet = !!(ort.env && ort.env.webgpu && ort.env.webgpu.device);
  if (backend === 'webgpu' && !webgpuDeviceSet) backend = 'wasm-silent-fallback';
  out.backend = backend;
  out.createError = out.createError || createError;
  const deviceInfo = ort.env && ort.env.webgpu && ort.env.webgpu.adapter ? adapterInfoOf(ort.env.webgpu.adapter) : null;
  out.session = {
    backend, webgpuRequested,
    createError,
    webgpuDeviceSet, webgpuAdapterSet: !!(ort.env && ort.env.webgpu && ort.env.webgpu.adapter),
    adapter: deviceInfo,
    wasmThreadsEffective: ort.env && ort.env.wasm ? ort.env.wasm.numThreads : null,
    wasmProxy: ort.env && ort.env.wasm ? ort.env.wasm.proxy : null,
  };
  out.gpuStats = gpuStats;
  out.workerStats = workerStats;
  out.timings.modelAndCreateToNowMs = performance.now() - tAll;

  // 5) inference
  let logits = null, logitsForCompare = null, inputTensor = null, feeds = null, outputName = null;
  const size = cfg.size || 512;
  if (cfg.runInference !== false) {
    const tInput = performance.now();
    const built = await buildInput(cfg.imageUrl || '/og.png', size);
    out.timings.inputMs = performance.now() - tInput;
    out.input = { imageUrl: cfg.imageUrl || '/og.png', sourceWidth: built.width, sourceHeight: built.height, tensorSize: built.input.length };
    inputTensor = new ort.Tensor('float32', built.input, [1, 3, size, size]);
    feeds = { [cfg.inputName || 'input_image']: inputTensor };
    const tRun = performance.now();
    let outputs = null;
    try { outputs = await session.run(feeds); } catch (e) { out.runError = serErr(e); log('inference-error', out.runError); }
    out.timings.runMs = performance.now() - tRun;
    if (out.runError) { out.timings.totalMs = performance.now() - tAll; await session.release(); return out; }
    outputName = cfg.outputName || 'output_image';
    const outTensor = outputs[outputName] || outputs[Object.keys(outputs)[0]];
    out.output = {
      names: Object.keys(outputs),
      name: outputs[outputName] ? outputName : Object.keys(outputs)[0],
      type: outTensor.type, dims: outTensor.dims,
      dataCtor: outTensor.data && outTensor.data.constructor ? outTensor.data.constructor.name : typeof outTensor.data,
      length: outTensor.data ? outTensor.data.length : null,
      isFloat32Array: outTensor.data instanceof Float32Array,
      isExpectedLength: !!(outTensor.data && outTensor.data.length === size * size),
      stats: statsOf(tensorNumbers(outTensor)),
    };
    logitsForCompare = tensorNumbers(outTensor);
    logits = outTensor.data;
  }

  // 6) optional WASM reference run in the same worker (releases GPU session first)
  if (cfg.compareWasm && backend === 'webgpu' && logitsForCompare) {
    await session.release();
    const tC = performance.now();
    const wasmSession = await ort.InferenceSession.create(model.buf, { executionProviders: ['wasm'], graphOptimizationLevel: cfg.wasmGraphOptimizationLevel || 'disabled' });
    out.timings.wasmSessionCreateMs = performance.now() - tC;
    const tR = performance.now();
    let wasmOutputs = null;
    try { wasmOutputs = await wasmSession.run(feeds); } catch (e) { out.compareError = serErr(e); }
    out.timings.wasmRunMs = performance.now() - tR;
    if (wasmOutputs) {
      const out2 = wasmOutputs[outputName] || wasmOutputs[Object.keys(wasmOutputs)[0]];
      const arr2 = tensorNumbers(out2);
      let maxAbs = 0, sumAbs = 0, n = 0, over001 = 0, over01 = 0;
      const len = Math.min(arr2.length, logitsForCompare.length);
      for (let i = 0; i < len; i++) {
        const d = Math.abs(arr2[i] - logitsForCompare[i]);
        if (Number.isFinite(d)) { n++; sumAbs += d; if (d > maxAbs) maxAbs = d; if (d > 1e-3) over001++; if (d > 1e-1) over01++; }
      }
      out.compare = { wasm: { type: out2.type, dims: out2.dims, stats: statsOf(arr2) }, lengthCompared: len, maxAbsDiff: maxAbs, meanAbsDiff: n ? sumAbs / n : null, countOver1e_3: over001, countOver0_1: over01 };
    }
    await wasmSession.release();
    session = null;
  } else if (session) {
    await session.release();
  }
  if (out.blobUrls) {
    for (const u of Object.values(out.blobUrls)) { try { URL.revokeObjectURL(u); } catch {} }
  }
  out.timings.totalMs = performance.now() - tAll;
  return out;
}

self.onmessage = async (event) => {
  const cfg = event.data || {};
  let result;
  try {
    if (cfg.mode === 'env') {
      result = { ok: true, mode: 'env', env: await probeEnv(), webgpu: await probeWebGpu(cfg.withDevice !== false, null) };
    } else if (cfg.mode === 'cache') {
      result = await runCache(cfg, (stage, data) => postMessage({ type: 'log', stage, data }));
      result.ok = true;
    } else if (cfg.mode === 'quota') {
      result = await runQuota(cfg, (stage, data) => postMessage({ type: 'log', stage, data }));
      result.ok = true;
    } else {
      result = await runOrt(cfg, (stage, data) => postMessage({ type: 'log', stage, data }));
      result.ok = result.ok !== false;
    }
  } catch (e) {
    result = { ok: false, mode: cfg.mode || 'ort', error: serErr(e), partial: result };
  }
  result.console = consoleBuffer;
  result.consoleStats = consoleStats;
  result.finishedAt = new Date().toISOString();
  postMessage({ type: 'result', result });
};
