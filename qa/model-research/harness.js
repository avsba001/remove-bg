// Page-side harness. Runs one case: decode image -> preprocess -> ORT worker (session create + inference)
// -> postprocess -> stats -> save PNGs (mask / RGBA cutout / checker preview) -> return metadata.
// Invoked from Playwright via page.evaluate((cfg) => window.runCase(cfg), cfg).
const loaded = new Map();

async function loadImage(url) {
  if (loaded.has(url)) return loaded.get(url);
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error('image fetch HTTP ' + r.status + ' for ' + url);
  const blob = await r.blob();
  const bitmap = await createImageBitmap(blob);
  const rec = { bitmap, width: bitmap.width, height: bitmap.height, type: blob.type, bytes: blob.size };
  loaded.set(url, rec);
  return rec;
}

function drawResize(bitmap, w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

// RGBA Uint8ClampedArray -> float32 NCHW with (pixel*scale - mean)/std
function toCHW(rgba, w, h, prep) {
  const n = w * h;
  const out = new Float32Array(3 * n);
  const mean = prep.mean || [0, 0, 0];
  const std = prep.std || [1, 1, 1];
  const scale = prep.scale === undefined ? 1 / 255 : prep.scale;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[i] = (rgba[o] * scale - mean[0]) / std[0];
    out[n + i] = (rgba[o + 1] * scale - mean[1]) / std[1];
    out[2 * n + i] = (rgba[o + 2] * scale - mean[2]) / std[2];
  }
  return out;
}

function errInfo(e) {
  return { name: e && e.name ? e.name : 'Error', message: String((e && e.message) || e).slice(0, 3000), detail: e && e.detail ? e.detail : undefined };
}

// Runs init -> create -> runs in a fresh worker; resolves { ok, env, session, runs, logs }.
function runWorker(cfg, runs, timeoutMs) {
  return new Promise((resolve) => {
    const worker = new Worker('/worker.mjs', { type: 'module', name: 'model-research-worker' });
    const logs = [];
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { worker.terminate(); } catch {}
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, error: { name: 'TimeoutError', message: 'case exceeded ' + timeoutMs + 'ms' }, logs }), timeoutMs);
    let seq = 0;
    const pending = new Map();
    const call = (op, payload) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ id, op, ...payload }); });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'log') { logs.push({ t: m.t, stage: m.stage, data: m.data }); return; }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.res(m.result);
      else { const err = new Error((m.error && m.error.message) || 'worker error'); err.detail = m.error; p.rej(err); }
    };
    worker.onerror = (e) => finish({ ok: false, error: { name: 'WorkerError', message: e.message || 'worker failed to load', filename: e.filename, lineno: e.lineno }, logs });
    worker.onmessageerror = () => finish({ ok: false, error: { name: 'MessageError', message: 'worker message deserialization failed' }, logs });
    (async () => {
      const out = { ok: true, logs };
      try {
        const tInit = performance.now();
        out.env = await call('init', { numThreads: cfg.numThreads === undefined ? 4 : cfg.numThreads, logLevel: cfg.logLevel || 'warning' });
        out.initMs = performance.now() - tInit;
        try {
          const tCreate = performance.now();
          out.session = await call('create', { modelUrl: cfg.modelUrl, ep: cfg.ep });
          out.createWallMs = performance.now() - tCreate;
        } catch (e) {
          out.session = { ok: false, error: errInfo(e), detail: e.detail };
          out.createWallMs = null;
        }
        out.runs = [];
        if (out.session && out.session.ok) {
          for (const run of runs) {
            try {
              const tRun = performance.now();
              const r = await call('run', { inputName: cfg.inputName, data: run.data, dims: run.dims });
              r.wallMs = performance.now() - tRun;
              out.runs.push(r);
            } catch (e) {
              out.runs.push({ ok: false, error: errInfo(e) });
              break;
            }
          }
        }
        finish(out);
      } catch (e) {
        out.ok = false;
        out.error = errInfo(e);
        finish(out);
      }
    })();
  });
}

function quantile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}
function statsOf(data) {
  const n = data.length;
  let min = Infinity, max = -Infinity, sum = 0, sum2 = 0, nan = 0, lt0 = 0, gt1 = 0, ltEps = 0, gt1Eps = 0;
  const eps = 1e-5;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) { nan++; continue; }
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v; sum2 += v * v;
    if (v < 0) lt0++;
    if (v > 1) gt1++;
    if (v < -eps) ltEps++;
    if (v > 1 + eps) gt1Eps++;
  }
  const cnt = n - nan;
  const mean = cnt ? sum / cnt : null;
  const std = cnt ? Math.sqrt(Math.max(0, sum2 / cnt - mean * mean)) : null;
  const step = Math.max(1, Math.floor(n / 200000));
  const sample = [];
  for (let i = 0; i < n; i += step) { if (Number.isFinite(data[i])) sample.push(data[i]); }
  sample.sort((a, b) => a - b);
  return {
    n, min, max, mean, std, nan, lt0, gt1, ltNegEps: ltEps, gt1PlusEps: gt1Eps,
    essentially01: ltEps === 0 && gt1Eps === 0,
    quantiles: sample.length ? { p0001: quantile(sample, 0.0001), p001: quantile(sample, 0.001), p01: quantile(sample, 0.01), p05: quantile(sample, 0.05), p25: quantile(sample, 0.25), p50: quantile(sample, 0.5), p75: quantile(sample, 0.75), p95: quantile(sample, 0.95), p99: quantile(sample, 0.99), p999: quantile(sample, 0.999) } : null,
    sampleCount: sample.length,
  };
}

function applyPost(mode, data, rawStats) {
  const n = data.length;
  const out = new Float32Array(n);
  const useSigmoid = mode === 'sigmoid' || mode === 'sigmoid-minmax' || (mode === 'auto-prob' && !rawStats.essentially01);
  if (mode === 'isnet-minmax') {
    // rembg BaseSession.stretch_probabilities with the "no subject" guard
    const skip = rawStats.min >= 0 && rawStats.max < 0.1;
    if (skip || rawStats.max === rawStats.min) {
      for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, data[i]));
      return { alpha: out, applied: 'identity-clamp (no-subject guard: min>=0 && max<0.1 or constant)' };
    }
    const range = rawStats.max - rawStats.min;
    for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, (data[i] - rawStats.min) / range));
    return { alpha: out, applied: 'minmax(' + rawStats.min + ',' + rawStats.max + ')' };
  }
  if (mode === 'isnet-minmax-noguard') {
    const range = rawStats.max - rawStats.min;
    for (let i = 0; i < n; i++) out[i] = range > 0 ? Math.min(1, Math.max(0, (data[i] - rawStats.min) / range)) : Math.min(1, Math.max(0, data[i]));
    return { alpha: out, applied: 'minmax-noguard' };
  }
  if (mode === 'isnet-raw' || mode === 'identity-clamp') {
    for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, data[i]));
    return { alpha: out, applied: 'identity-clamp' };
  }
  if (mode === 'sigmoid' || mode === 'sigmoid-minmax' || mode === 'auto-prob') {
    for (let i = 0; i < n; i++) out[i] = 1 / (1 + Math.exp(-data[i]));
    if (mode === 'sigmoid-minmax') {
      let mi = Infinity, ma = -Infinity;
      for (let i = 0; i < n; i++) { if (out[i] < mi) mi = out[i]; if (out[i] > ma) ma = out[i]; }
      const range = ma - mi;
      for (let i = 0; i < n; i++) out[i] = range > 0 ? (out[i] - mi) / range : out[i];
      return { alpha: out, applied: 'sigmoid then minmax' };
    }
    return { alpha: out, applied: useSigmoid ? 'sigmoid' : 'identity (already in [0,1])' };
  }
  if (mode === 'modnet-auto') {
    // transformers.js image-segmentation pipeline: sigmoid only if output leaves [0,1] beyond epsilon
    if (!rawStats.essentially01) {
      for (let i = 0; i < n; i++) out[i] = 1 / (1 + Math.exp(-data[i]));
      return { alpha: out, applied: 'sigmoid (raw outside [0,1])' };
    }
    for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, data[i]));
    return { alpha: out, applied: 'identity-clamp (raw already probabilities)' };
  }
  throw new Error('unknown post mode ' + mode);
}

function alphaStats(a) {
  let min = Infinity, max = -Infinity, sum = 0, gt05 = 0, gt005 = 0, soft = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  const n = a.length;
  const step = Math.max(1, Math.floor(n / 200000));
  const sample = [];
  for (let i = 0; i < n; i++) {
    const v = a[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    if (v > 0.5) { gt05++; }
    if (v > 0.05) { gt005++; }
    if (v > 0.05 && v < 0.95) soft++;
    if (i % step === 0) sample.push(v);
  }
  sample.sort((x, y) => x - y);
  return { min, max, mean: sum / n, coverage_gt_0_5: gt05 / n, coverage_gt_0_05: gt005 / n, soft_fraction: soft / n, quantiles: { p01: quantile(sample, 0.01), p05: quantile(sample, 0.05), p50: quantile(sample, 0.5), p95: quantile(sample, 0.95), p99: quantile(sample, 0.99) } };
}

// alpha is at output resolution (ow x oh); resize to original size via canvas bilinear/high.
async function resizeAlpha(alpha, ow, oh, W, H) {
  const c = new OffscreenCanvas(ow, oh);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const id = new ImageData(ow, oh);
  const d = id.data;
  for (let i = 0; i < ow * oh; i++) {
    const v = Math.max(0, Math.min(255, Math.round(alpha[i] * 255)));
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  const c2 = new OffscreenCanvas(W, H);
  const ctx2 = c2.getContext('2d', { willReadFrequently: true });
  ctx2.imageSmoothingEnabled = true;
  ctx2.imageSmoothingQuality = 'high';
  ctx2.drawImage(c, 0, 0, W, H);
  const d2 = ctx2.getImageData(0, 0, W, H).data;
  const out = new Float32Array(W * H);
  const out8 = new Uint8ClampedArray(W * H);
  for (let i = 0; i < W * H; i++) { out8[i] = d2[i * 4]; out[i] = d2[i * 4] / 255; }
  return { alpha: out, alpha8: out8 };
}

async function uploadPng(sub, name, canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const r = await fetch('/save/' + (sub ? sub + '/' : '') + name, { method: 'POST', body: blob });
  if (!r.ok) throw new Error('save PNG failed HTTP ' + r.status + ' ' + name);
  return { name, bytes: blob.size, serverPath: (await r.json()).path };
}

async function saveAlphaPngs(cfg, bitmap, W, H, alphaResized, sub, prefix, suffix) {
  const a = alphaResized.alpha, a8 = alphaResized.alpha8;
  const orig = drawResize(bitmap, W, H).data;
  const saved = [];
  // mask (8-bit grayscale as RGB PNG)
  {
    const c = new OffscreenCanvas(W, H);
    const ctx = c.getContext('2d');
    const id = new ImageData(W, H);
    const d = id.data;
    for (let i = 0; i < W * H; i++) { const v = a8[i]; d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
    ctx.putImageData(id, 0, 0);
    saved.push(await uploadPng(sub, prefix + suffix + '__mask.png', c));
  }
  // RGBA cutout (transparent background)
  {
    const c = new OffscreenCanvas(W, H);
    const ctx = c.getContext('2d');
    const id = new ImageData(W, H);
    const d = id.data;
    for (let i = 0; i < W * H; i++) {
      d[i * 4] = orig[i * 4]; d[i * 4 + 1] = orig[i * 4 + 1]; d[i * 4 + 2] = orig[i * 4 + 2];
      d[i * 4 + 3] = a8[i];
    }
    ctx.putImageData(id, 0, 0);
    saved.push(await uploadPng(sub, prefix + suffix + '__cutout.png', c));
  }
  // checker preview (RGB): alpha over 16px checkerboard #cdcdcd / #8c8c8c
  {
    const c = new OffscreenCanvas(W, H);
    const ctx = c.getContext('2d');
    const id = new ImageData(W, H);
    const d = id.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const bg = (((x >> 4) + (y >> 4)) & 1) ? 205 : 140;
        const al = a[i];
        const o = i * 4;
        d[o] = Math.round(orig[o] * al + bg * (1 - al));
        d[o + 1] = Math.round(orig[o + 1] * al + bg * (1 - al));
        d[o + 2] = Math.round(orig[o + 2] * al + bg * (1 - al));
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(id, 0, 0);
    saved.push(await uploadPng(sub, prefix + suffix + '__preview.png', c));
  }
  return saved;
}

function outputLayout(dims) {
  if (dims.length === 4) return { n: dims[0], c: dims[1], h: dims[2], w: dims[3] };
  if (dims.length === 3) return { n: 1, c: dims[0], h: dims[1], w: dims[2] };
  if (dims.length === 2) return { n: 1, c: 1, h: dims[0], w: dims[1] };
  return { n: 1, c: 1, h: 0, w: 0 };
}

window.runCase = async function runCase(cfg) {
  const tStart = performance.now();
  const res = { id: cfg.id, modelId: cfg.modelId, ep: cfg.ep, image: cfg.image, target: cfg.target, prep: cfg.prep, post: cfg.post, compare: cfg.compare ? cfg.compare.ep : null, steps: {}, saved: [] };
  try {
    const img = await loadImage(cfg.image);
    res.imageInfo = { width: img.width, height: img.height, type: img.type, bytes: img.bytes };
    const W = img.width, H = img.height;
    if (!cfg.target) { res.target = { width: W, height: H }; }
    const tw = res.target.width, th = res.target.height;
    const tPrep = performance.now();
    const rgba = drawResize(img.bitmap, tw, th).data;
    const input = toCHW(rgba, tw, th, cfg.prep || {});
    let inputCheckSum = 0;
    for (let i = 0; i < input.length; i += 997) inputCheckSum += input[i] * (i + 1);
    res.inputCheck = { sum: inputCheckSum, first: Array.from(input.slice(0, 4)), pixels: tw * th, length: input.length };
    res.input = { dims: [1, 3, th, tw], mean: (cfg.prep && cfg.prep.mean) || null, std: (cfg.prep && cfg.prep.std) || null, scale: cfg.prep && cfg.prep.scale !== undefined ? cfg.prep.scale : 1 / 255, min: null, max: null };
    res.steps.prepMs = performance.now() - tPrep;

    const runs = [{ data: input, dims: [1, 3, th, tw] }];
    const repeat = cfg.repeat || 1;
    for (let i = 1; i < repeat; i++) runs.push({ again: true });
    const primary = await runWorker(cfg, runs, cfg.timeoutMs || 300000);
    res.logs = primary.logs || [];
    if (!primary.ok) {
      res.ok = false; res.phase = primary.phase || 'worker'; res.error = primary.error || { message: 'worker failed' };
      res.totalMs = performance.now() - tStart;
      return res;
    }
    res.env = primary.env;
    res.initMs = primary.initMs;
    res.session = primary.session;
    res.createWallMs = primary.createWallMs;
    res.runs = (primary.runs || []).map((r) => r.ok ? { ok: true, ms: r.ms, wallMs: r.wallMs, dims: r.outputs && r.outputs[0] ? r.outputs[0].dims : r.dims, inputName: r.inputName, inputDims: r.runDims } : { ok: false, error: r.error });
    if (!res.session || !res.session.ok) {
      res.ok = false; res.phase = 'session-create'; res.error = (res.session && (res.session.detail || res.session.error)) || { message: 'session create failed' };
      res.totalMs = performance.now() - tStart;
      return res;
    }
    const okRuns = (primary.runs || []).filter((r) => r.ok);
    if (!okRuns.length) {
      res.ok = false; res.phase = 'inference'; res.error = ((primary.runs || [])[0] && (primary.runs[0].error || primary.runs[0].detail)) || { message: 'inference failed' };
      res.totalMs = performance.now() - tStart;
      return res;
    }
    const lastRun = okRuns[okRuns.length - 1];
    if (!lastRun.outputs || !lastRun.outputs.length) throw new Error('worker returned no outputs');
    const firstOut = lastRun.outputs[0];
    res.outputsSeen = lastRun.outputs.map((o) => ({ name: o.name, dims: o.dims, type: o.type, length: o.length }));
    const dims = firstOut.dims;
    const lay = outputLayout(dims);
    res.outputLayout = lay;
    const raw = new Float32Array(lastRun.outputs[0].data);
    // If multiple channels, analyse channel 0 only (NCHW); record channel count.
    const nPix = lay.h * lay.w;
    let rawCh0 = raw;
    if (raw.length !== nPix) rawCh0 = raw.subarray(0, Math.min(nPix, raw.length));
    res.rawStats = statsOf(rawCh0);
    if (raw.length !== nPix) res.rawStats.allChannelsLength = raw.length;
    if (dims.length === 4 && dims[1] !== 1) res.rawStats.channels = dims[1];

    // compare with second EP (e.g. wasm vs webgpu)
    if (cfg.compare) {
      const cmpRuns = [{ data: input, dims: [1, 3, th, tw] }];
      for (let i = 1; i < (cfg.compare.repeat || 1); i++) cmpRuns.push({ again: true });
      const cmp = await runWorker({ ...cfg, ep: cfg.compare.ep, numThreads: cfg.compare.numThreads === undefined ? cfg.numThreads : cfg.compare.numThreads, logLevel: cfg.compare.logLevel || cfg.logLevel }, cmpRuns, cfg.compare.timeoutMs || cfg.timeoutMs || 300000);
      res.compareResult = { ep: cfg.compare.ep, ok: cmp.ok, env: cmp.env, initMs: cmp.initMs, createWallMs: cmp.createWallMs, session: cmp.session, runs: (cmp.runs || []).map((r) => r.ok ? { ok: true, ms: r.ms, wallMs: r.wallMs, dims: r.outputs && r.outputs[0] ? r.outputs[0].dims : r.dims } : { ok: false, error: r.error }), error: cmp.error || null, logs: cmp.logs || [] };
      const cOk = cmp.ok && cmp.session && cmp.session.ok && cmp.runs && cmp.runs.length && cmp.runs[cmp.runs.length - 1].ok;
      if (cOk) {
        const cOut = cmp.runs[cmp.runs.length - 1].outputs[0];
        const cRaw = new Float32Array(cOut.data);
        if (cRaw.length === raw.length) {
          let sum = 0, maxd = 0, sum2 = 0;
          for (let i = 0; i < raw.length; i++) { const d = raw[i] - cRaw[i]; const ad = Math.abs(d); if (ad > maxd) maxd = ad; sum += ad; sum2 += d * d; }
          res.compareResult.raw = { n: raw.length, meanAbsDiff: sum / raw.length, maxAbsDiff: maxd, rmse: Math.sqrt(sum2 / raw.length) };
          // alpha-level diff using the primary post mode
          try {
            const a1 = applyPost(cfg.post, raw, res.rawStats).alpha;
            const cStats = statsOf(cRaw);
            const a2 = applyPost(cfg.post, cRaw, cStats).alpha;
            let s = 0, m = 0;
            for (let i = 0; i < a1.length; i++) { const d = Math.abs(a1[i] - a2[i]); s += d; if (d > m) m = d; }
            res.compareResult.alpha = { meanAbsDiff: s / a1.length, maxAbsDiff: m, ep2RawStats: cStats };
          } catch (e) { res.compareResult.alphaError = errInfo(e); }
        } else {
          res.compareResult.raw = { lengthMismatch: true, a: raw.length, b: cRaw.length };
        }
      }
    }

    // postprocess primary + extras
    const modes = [cfg.post].concat(cfg.alsoPost || []);
    const sub = cfg.save && cfg.save.sub;
    const prefix = cfg.save && cfg.save.prefix;
    res.alphas = {};
    let primaryAlphaResized = null;
    for (let mi = 0; mi < modes.length; mi++) {
      const mode = modes[mi];
      const tPost = performance.now();
      const ap = applyPost(mode, rawCh0, res.rawStats);
      const aStats = alphaStats(ap.alpha);
      const ar = await resizeAlpha(ap.alpha, lay.w, lay.h, W, H);
      const aResStats = alphaStats(ar.alpha);
      const info = { mode, applied: ap.applied, outStats: aStats, resizedStats: aResStats, resizedDims: [W, H], postMs: performance.now() - tPost };
      if (sub && prefix && (mi === 0 || cfg.save.extraPngs !== false)) {
        const suffix = mi === 0 ? '' : '__' + mode;
        info.saved = await saveAlphaPngs(cfg, img.bitmap, W, H, ar, sub, prefix, suffix);
        res.saved.push(...info.saved);
      }
      res.alphas[mode] = info;
      if (mi === 0) primaryAlphaResized = ar;
    }
    if (cfg.previewsAt) {
      // optionally save downscaled preview for heavy 2K sweep results (extra preview at given width)
      const [pw, ph] = cfg.previewsAt;
      const c = new OffscreenCanvas(pw, ph);
      const ctx = c.getContext('2d');
      const tmp = new OffscreenCanvas(W, H);
      const tctx = tmp.getContext('2d');
      const id = new ImageData(W, H);
      const d = id.data;
      const a = primaryAlphaResized.alpha;
      const origForPreview = drawResize(img.bitmap, W, H).data;
      for (let i = 0; i < W * H; i++) {
        const al = a[i]; const o = i * 4;
        d[o] = origForPreview[o]; d[o + 1] = origForPreview[o + 1]; d[o + 2] = origForPreview[o + 2];
        d[o + 3] = Math.round(al * 255);
      }
      tctx.putImageData(id, 0, 0);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tmp, 0, 0, pw, ph);
      const saved = await uploadPng(sub, prefix + '__small.png', c);
      res.saved.push(saved);
    }
    res.ok = true;
    res.totalMs = performance.now() - tStart;
    return res;
  } catch (e) {
    res.ok = false; res.phase = res.phase || 'harness'; res.error = errInfo(e);
    res.totalMs = performance.now() - tStart;
    return res;
  }
};

window.__ready = true;
document.getElementById('status').textContent = 'harness ready';
