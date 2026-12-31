// Playwright driver for the model-research harness. Attaches to an existing Chrome via CDP
// (never launches/closes the browser); each run uses its own browser context and closes only that.
// Usage: node qa/model-research/run-tests.mjs --cdp http://127.0.0.1:9334 --plan primary-webgpu
import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS = path.join(HERE, 'results');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(n);
const cdp = arg('--cdp', 'http://127.0.0.1:9334');
const plan = arg('--plan', 'primary-webgpu');
const base = arg('--base', 'http://127.0.0.1:4190');
const port = new URL(cdp).port;
const outName = arg('--out', plan + '-' + port + '.json');
const only = arg('--only', '').split(',').filter(Boolean);
const outFile = path.join(RESULTS, outName);
fs.mkdirSync(RESULTS, { recursive: true });

const MODELS = {
  'birefnet-lite-2k': {
    modelUrl: '/models/birefnet-lite-2k/model_fp16.onnx',
    prep: { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225], scale: 1 / 255 },
    post: 'sigmoid', alsoPost: ['sigmoid-minmax'],
  },
  'isnet-general-use': {
    modelUrl: '/models/isnet-general-use/model_fp16.onnx',
    prep: { mean: [0.5, 0.5, 0.5], std: [1.0, 1.0, 1.0], scale: 1 / 255 },
    post: 'isnet-minmax', alsoPost: ['isnet-raw'],
  },
  modnet: {
    modelUrl: '/models/modnet/model_fp16.onnx',
    prep: { mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 },
    post: 'modnet-auto', alsoPost: [],
  },
};
const IMGS = {
  general: '/img/general-pexels-1108099-w1024.jpg',   // 1024x768
  portrait: '/img/portrait-pexels-5965592-w1024.jpg', // 1024x683
  sweep: '/img/general-16x9-3200.jpg',                // 3200x1800
};

function bucket(w, h, longSide, multiple = 64) {
  let W, H;
  if (w >= h) { W = longSide; H = Math.round((longSide * h / w) / multiple) * multiple; }
  else { H = longSide; W = Math.round((longSide * w / h) / multiple) * multiple; }
  return { width: W, height: H };
}
function modnetTarget(w, h, mode = 'tjs') {
  const shortest = 512;
  const f = Math.max(shortest / w, shortest / h);
  const nw = w * f, nh = h * f;
  if (mode === 'tjs') {
    let fw = Math.floor(Number(nw.toFixed(2)));
    let fh = Math.floor(Number(nh.toFixed(2)));
    fw = Math.max(Math.floor(fw / 32), 1) * 32;
    fh = Math.max(Math.floor(fh / 32), 1) * 32;
    return { width: fw, height: fh };
  }
  return { width: Math.max(32, Math.round(nw / 32) * 32), height: Math.max(32, Math.round(nh / 32) * 32) };
}

const cases = [];
function add(planName, c) { c._plan = planName; cases.push(c); }
function mk(id, modelId, image, target, ep, opts = {}) {
  const m = MODELS[modelId];
  return {
    id, modelId, modelUrl: m.modelUrl, ep, image, target,
    prep: m.prep, post: opts.post || m.post, alsoPost: opts.alsoPost || m.alsoPost,
    repeat: opts.repeat || 1, numThreads: opts.numThreads === undefined ? 4 : opts.numThreads,
    timeoutMs: opts.timeoutMs || 300000,
    compare: opts.compare || null,
    save: opts.save || null,
    previewsAt: opts.previewsAt || null,
    logLevel: 'warning',
  };
}

// ---------- primary-webgpu (9334): semantic checks, WebGPU, WebGPU-vs-WASM compare ----------
add('primary-webgpu', mk('birefnet-2k__general-1024x768__webgpu', 'birefnet-lite-2k', IMGS.general, { width: 1024, height: 768 }, 'webgpu', {
  repeat: 2, compare: { ep: 'wasm', timeoutMs: 420000 },
  save: { sub: 'birefnet-lite-2k', prefix: 'birefnet-2k__general-1024x768__webgpu', extraPngs: false },
}));
add('primary-webgpu', mk('birefnet-2k__portrait-1024x704__webgpu', 'birefnet-lite-2k', IMGS.portrait, { width: 1024, height: 704 }, 'webgpu', {
  repeat: 2, save: { sub: 'birefnet-lite-2k', prefix: 'birefnet-2k__portrait-1024x704__webgpu', extraPngs: false },
}));
add('primary-webgpu', mk('isnet__general-1024x1024__webgpu', 'isnet-general-use', IMGS.general, { width: 1024, height: 1024 }, 'webgpu', {
  repeat: 2, compare: { ep: 'wasm', timeoutMs: 300000 },
  save: { sub: 'isnet-general-use', prefix: 'isnet__general-1024x1024__webgpu', extraPngs: true },
}));
add('primary-webgpu', mk('isnet__portrait-1024x1024__webgpu', 'isnet-general-use', IMGS.portrait, { width: 1024, height: 1024 }, 'webgpu', {
  repeat: 2, save: { sub: 'isnet-general-use', prefix: 'isnet__portrait-1024x1024__webgpu', extraPngs: true },
}));
add('primary-webgpu', mk('modnet__portrait-tjs-736x512__webgpu', 'modnet', IMGS.portrait, modnetTarget(1024, 683, 'tjs'), 'webgpu', {
  repeat: 2, compare: { ep: 'wasm', timeoutMs: 120000 },
  save: { sub: 'modnet', prefix: 'modnet__portrait-tjs-736x512__webgpu' },
}));
add('primary-webgpu', mk('modnet__portrait-round-768x512__webgpu', 'modnet', IMGS.portrait, modnetTarget(1024, 683, 'round'), 'webgpu', {
  repeat: 2, save: { sub: 'modnet', prefix: 'modnet__portrait-round-768x512__webgpu' },
}));
add('primary-webgpu', mk('modnet__portrait-square-512x512__webgpu', 'modnet', IMGS.portrait, { width: 512, height: 512 }, 'webgpu', {
  repeat: 2, save: { sub: 'modnet', prefix: 'modnet__portrait-square-512x512__webgpu' },
}));
add('primary-webgpu', mk('modnet__general-tjs-672x512__webgpu', 'modnet', IMGS.general, modnetTarget(1024, 768, 'tjs'), 'webgpu', {
  repeat: 2, save: { sub: 'modnet', prefix: 'modnet__general-tjs-672x512__webgpu' },
}));
add('primary-webgpu', mk('modnet__portrait-nonmultiple-760x512__webgpu', 'modnet', IMGS.portrait, { width: 760, height: 512 }, 'webgpu', {
  repeat: 1, timeoutMs: 120000, save: null,
}));

// ---------- primary-wasm (9337, WebGPU disabled at launch): WASM timings + webgpu attempt ----------
add('primary-wasm', mk('birefnet-2k__general-1024x768__wasm', 'birefnet-lite-2k', IMGS.general, { width: 1024, height: 768 }, 'wasm', {
  repeat: 1, timeoutMs: 420000, save: { sub: 'wasm', prefix: 'wasm__birefnet-2k__general-1024x768', extraPngs: false },
}));
add('primary-wasm', mk('birefnet-2k__webgpu-attempt', 'birefnet-lite-2k', IMGS.general, { width: 1024, height: 768 }, 'webgpu', {
  repeat: 1, timeoutMs: 90000, save: null,
}));
add('primary-wasm', mk('isnet__general-1024x1024__wasm', 'isnet-general-use', IMGS.general, { width: 1024, height: 1024 }, 'wasm', {
  repeat: 1, timeoutMs: 180000, save: { sub: 'wasm', prefix: 'wasm__isnet__general-1024x1024', extraPngs: false },
}));
add('primary-wasm', mk('isnet__webgpu-attempt', 'isnet-general-use', IMGS.general, { width: 1024, height: 1024 }, 'webgpu', {
  repeat: 1, timeoutMs: 90000, save: null,
}));
add('primary-wasm', mk('modnet__portrait-tjs-736x512__wasm', 'modnet', IMGS.portrait, modnetTarget(1024, 683, 'tjs'), 'wasm', {
  repeat: 1, timeoutMs: 120000, save: { sub: 'wasm', prefix: 'wasm__modnet__portrait-tjs-736x512' },
}));
add('primary-wasm', mk('modnet__webgpu-attempt', 'modnet', IMGS.portrait, modnetTarget(1024, 683, 'tjs'), 'webgpu', {
  repeat: 1, timeoutMs: 90000, save: null,
}));

// ---------- sweep-webgpu (9334): BiRefNet 2K, 16:9 3200x1800 source, long side buckets ----------
for (const L of [1024, 1536, 2048, 2560]) {
  const t = bucket(3200, 1800, L);
  add('sweep-webgpu', mk('birefnet-2k__sweep-L' + L + '-' + t.width + 'x' + t.height + '__webgpu', 'birefnet-lite-2k', IMGS.sweep, t, 'webgpu', {
    repeat: 2, timeoutMs: 360000,
    save: { sub: 'sweep', prefix: 'sweep__birefnet-2k__L' + L + '__' + t.width + 'x' + t.height + '__webgpu', extraPngs: false },
    previewsAt: [1280, Math.round(1280 * t.height / t.width)],
  }));
}

// ---------- sweep-wasm (9337): same buckets through WASM; driver stops on slow buckets ----------
for (const L of [1024, 1536, 2048, 2560]) {
  const t = bucket(3200, 1800, L);
  add('sweep-wasm', mk('birefnet-2k__sweep-L' + L + '-' + t.width + 'x' + t.height + '__wasm', 'birefnet-lite-2k', IMGS.sweep, t, 'wasm', {
    repeat: 1, timeoutMs: 300000,
    save: L <= 1536 ? { sub: 'sweep', prefix: 'sweep__birefnet-2k__L' + L + '__' + t.width + 'x' + t.height + '__wasm', extraPngs: false } : null,
    previewsAt: L <= 1536 ? [1280, Math.round(1280 * t.height / t.width)] : null,
  }));
}

const selected = cases.filter((c) => c._plan === plan && (!only.length || only.some((o) => c.id.includes(o))));
if (flag('--list')) { for (const c of selected) console.log(c.id, JSON.stringify(c.target)); process.exit(0); }
if (!selected.length) { console.error('no cases for plan=' + plan + ' only=' + only.join(',')); process.exit(2); }

const INTERESTING = /(model_fp16|ort-wasm|ort\.webgpu|\/img\/|\/save\/|huggingface|hf-mirror)/;
console.log('CDP', cdp, 'plan', plan, 'cases', selected.length, 'out', outFile);
const browser = await chromium.connectOverCDP(cdp, { timeout: 30000 });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const consoleEvents = [];
const pageErrors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleEvents.push({ t: Date.now(), type: m.type(), text: m.text().slice(0, 1200) }); });
page.on('pageerror', (e) => pageErrors.push({ t: Date.now(), text: String(e && e.stack || e).slice(0, 1500) }));
page.on('requestfailed', (r) => { if (INTERESTING.test(r.url())) consoleEvents.push({ t: Date.now(), type: 'requestfailed', text: r.url().slice(0, 200) + ' ' + (r.failure() ? r.failure().errorText : '') }); });

async function gotoHarness() {
  await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, { timeout: 30000 });
}
await gotoHarness();
const browserVersion = await browser.version();
const run = { plan, cdp, base, startedAt: new Date().toISOString(), browserVersion, cases: [] };
let stop = false;
for (const c of selected) {
  if (stop) { run.cases.push({ id: c.id, modelId: c.modelId, ep: c.ep, skipped: true, reason: stop }); console.log('SKIP', c.id, '-', stop); continue; }
  const cfg = { ...c }; delete cfg._plan;
  console.log('RUN ', c.id, 'target', c.target.width + 'x' + c.target.height, 'ep', c.ep, 'repeat', c.repeat);
  const t0 = Date.now();
  let res;
  try {
    res = await page.evaluate((cfgIn) => window.runCase(cfgIn), cfg);
  } catch (e) {
    res = { id: c.id, modelId: c.modelId, ep: c.ep, target: c.target, ok: false, phase: 'evaluate', error: { name: e.name, message: String(e.message).slice(0, 1500) } };
    try { await page.reload({ waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, { timeout: 30000 }); } catch (e2) { console.error('reload failed', e2.message); }
  }
  res.wallTimeMs = Date.now() - t0;
  res.consoleEvents = consoleEvents.splice(0);
  res.pageErrors = pageErrors.splice(0);
  run.cases.push(res);
  fs.writeFileSync(outFile, JSON.stringify(run, null, 2));
  // concise log line
  if (res.ok) {
    const runMs = res.runs.map((r) => r.ok ? Math.round(r.ms) : 'ERR').join('/');
    const cmp = res.compareResult ? (res.compareResult.ok && res.compareResult.raw ? ' cmp(raw mean=' + res.compareResult.raw.meanAbsDiff.toFixed(4) + ', max=' + res.compareResult.raw.maxAbsDiff.toFixed(3) + '; alpha max=' + (res.compareResult.alpha ? res.compareResult.alpha.maxAbsDiff.toFixed(4) : 'n/a') + ')' : ' cmp(FAILED: ' + JSON.stringify(res.compareResult.error || res.compareResult.session || res.compareResult.runs) + ')') : '';
    const a = res.alphas && res.alphas[res.post] ? res.alphas[res.post].resizedStats : null;
    console.log('OK  ', c.id, 'create', Math.round(res.session.createMs) + 'ms', 'run', runMs + 'ms', 'raw[min,max,mean]=', [res.rawStats.min.toFixed(3), res.rawStats.max.toFixed(3), res.rawStats.mean.toFixed(3)].join(','), 'alpha mean=' + (a ? a.mean.toFixed(3) + ' cov=' + a.coverage_gt_0_5.toFixed(3) : 'n/a'), 'saved=' + (res.saved ? res.saved.length : 0), cmp, 'total=' + Math.round(res.wallTimeMs) + 'ms');
  } else {
    console.log('FAIL', c.id, 'phase=' + res.phase, JSON.stringify(res.error || res.session || (res.compareResult && res.compareResult.error) || {}).slice(0, 500), 'total=' + Math.round(res.wallTimeMs) + 'ms');
  }
  if (plan === 'sweep-wasm' && res.ok) {
    const infMs = res.runs && res.runs.length ? res.runs[res.runs.length - 1].ms : 0;
    if (infMs > 90000) stop = 'previous WASM bucket inference ' + Math.round(infMs) + 'ms (>90s)';
  }
}
await context.close();
console.log('DONE', run.cases.length, 'cases ->', outFile);
process.exit(0);
