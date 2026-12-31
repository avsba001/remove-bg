// P1 browser test runner. Attaches to an already-running Chrome via CDP (the DSH sandbox blocks
// child_process.spawn, so Playwright cannot launch Chrome itself).
// Usage:
//   node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite core
//   node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite cache
//   node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite ort
//   node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite quota
import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const cdpUrl = arg('--cdp', 'http://127.0.0.1:9333');
const suite = arg('--suite', 'core');
const only = arg('--only', '');
const outName = arg('--out', '');
const plainBase = arg('--plain', 'http://127.0.0.1:4173/');
const isolatedBase = arg('--isolated', 'http://127.0.0.1:4174/');
const prodlikeBase = arg('--prodlike', 'http://127.0.0.1:4175/');
const CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/';
const SRC = { mjs: CDN + 'ort-wasm-simd-threaded.jsep.mjs', wasm: CDN + 'ort-wasm-simd-threaded.jsep.wasm', model: '/model/model_fp16.onnx' };
const bases = { plain: plainBase, isolated: isolatedBase, prodlike: prodlikeBase };

const scenarios = [];
const add = (s) => scenarios.push(s);

// ---------- GPU / worker environment ----------
add({ suite: 'core', id: 'probe-plain', base: 'plain', config: { mode: 'env', withDevice: true }, timeoutMs: 60000 });
add({ suite: 'core', id: 'probe-isolated', base: 'isolated', config: { mode: 'env', withDevice: true }, timeoutMs: 60000 });

// ---------- Cache Storage (dedicated worker) ----------
const cacheName = 'qa-p1-cache-v1';
add({ suite: 'cache', id: 'cache-populate', base: 'plain', config: { mode: 'cache', cacheName, cacheMode: 'cache-first', sources: SRC, roles: ['mjs', 'wasm', 'model'] }, timeoutMs: 180000 });
add({ suite: 'cache', id: 'cache-hit-new-worker', base: 'plain', config: { mode: 'cache', cacheName, cacheMode: 'cache-only', sources: SRC, roles: ['mjs', 'wasm', 'model'] }, timeoutMs: 120000 });
add({ suite: 'cache', id: 'cache-hit-after-reload', base: 'plain', reload: true, config: { mode: 'cache', cacheName, cacheMode: 'cache-only', sources: SRC, roles: ['mjs', 'wasm', 'model'] }, timeoutMs: 120000 });
add({ suite: 'cache', id: 'cache-integrity-tamper', base: 'plain', config: { mode: 'cache', cacheName, cacheMode: 'cache-only', sources: SRC, roles: ['mjs'] }, timeoutMs: 60000, tamper: { cacheName, src: SRC.mjs, bytes: 'corrupted!' } });
add({ suite: 'cache', id: 'cache-integrity-repair', base: 'plain', config: { mode: 'cache', cacheName, cacheMode: 'cache-first', sources: SRC, roles: ['mjs'] }, timeoutMs: 60000 });
add({ suite: 'cache', id: 'cache-miss-expected', base: 'plain', config: { mode: 'cache', cacheName: 'qa-p1-empty-cache', cacheMode: 'cache-only', sources: SRC, roles: ['mjs'] }, timeoutMs: 30000 });

// ---------- ORT end-to-end (runtime loading + WebGPU/WASM + real model) ----------
add({ suite: 'ort', id: 'ort-cache-populate', base: 'plain', config: { mode: 'cache', cacheName, cacheMode: 'cache-first', sources: SRC, roles: ['mjs', 'wasm', 'model'] }, timeoutMs: 180000 });
add({ suite: 'ort', id: 'ort-bundle-blob-webgpu-nonisolated', base: 'plain', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-nonbundle-blob-webgpu-nonisolated', base: 'plain', entryUrl: '/ort/ort.webgpu.mjs', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-nonbundle-cache-blob-webgpu-nonisolated', base: 'plain', entryUrl: '/ort/ort.webgpu.mjs', config: { wasmPathsMode: 'blob', cacheName, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-cache-blob-webgpu-nonisolated', base: 'plain', config: { wasmPathsMode: 'blob', cacheName, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-cache-blob-webgpu-compare', base: 'plain', config: { wasmPathsMode: 'blob', cacheName, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, compareWasm: true, sources: SRC }, timeoutMs: 600000 });
add({ suite: 'ort', id: 'ort-wasm-only-nonisolated', base: 'plain', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 1, runInference: true, sources: SRC }, timeoutMs: 600000 });
add({ suite: 'ort', id: 'ort-bundle-blob-webgpu-isolated-prodlike', base: 'prodlike', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 180000 });
add({ suite: 'ort', id: 'ort-nonbundle-blob-webgpu-isolated', base: 'isolated', entryUrl: '/ort/ort.webgpu.mjs', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 4, runInference: true, sources: SRC }, timeoutMs: 180000 });
add({ suite: 'ort', id: 'ort-nonbundle-cdn-string-isolated', base: 'isolated', entryUrl: '/ort/ort.webgpu.mjs', config: { wasmPathsMode: 'string', wasmPrefix: CDN, cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 4, runInference: true, sources: SRC }, timeoutMs: 180000 });
add({ suite: 'ort', id: 'ort-bundle-string-local-isolated', base: 'isolated', config: { wasmPathsMode: 'string', wasmPrefix: '/ort/', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 4, runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-bundle-blob-webgpu-isolated-normal', base: 'isolated', config: { wasmPathsMode: 'blob-wasm-only', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 4, runInference: true, sources: SRC }, timeoutMs: 300000 });
add({ suite: 'ort', id: 'ort-cache-blob-webgpu-isolated-1thread', base: 'isolated', config: { wasmPathsMode: 'blob', cacheName, cacheMode: 'cache-first', cacheModel: true, ep: 'auto', numThreads: 1, runInference: true, sources: SRC }, timeoutMs: 300000 });

// Current app's WASM fallback under COOP/COEP: string CDN prefix + numThreads=auto(4); ORT preloads cross-origin mjs to a blob URL and spawns pthread workers from it.
add({ suite: 'ort', id: 'ort-wasm-only-isolated-mt-cdn', base: 'isolated', config: { wasmPathsMode: 'string', wasmPrefix: CDN, cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 150000 });
// Control: same blob path but force numThreads=1.
add({ suite: 'ort', id: 'ort-wasm-only-isolated-1thread-blob', base: 'isolated', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 1, runInference: true, sources: SRC }, timeoutMs: 300000 });
// Proposed blob design under COOP/COEP with numThreads=auto(4) (pthread workers from blob mjs).
add({ suite: 'ort', id: 'ort-wasm-only-isolated-mt-blob', base: 'isolated', config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 150000 });
// Same-origin string prefix + threads (control: pthread workers resolve wasm relative to same-origin mjs).
add({ suite: 'ort', id: 'ort-wasm-only-isolated-mt-local', base: 'isolated', config: { wasmPathsMode: 'string', wasmPrefix: '/ort/', cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 'auto', runInference: true, sources: SRC }, timeoutMs: 300000 });

// ---------- Newer ORT versions (lead request): does WebGPU output still break on Chrome 159? ----------
const NEW_VERSIONS = {
  '1.31.1': { entry: '/vendor/ort-1.31.1/ort.webgpu.bundle.min.mjs', mjs: '/vendor/ort-1.31.1/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/vendor/ort-1.31.1/ort-wasm-simd-threaded.asyncify.wasm', mjsSha: '59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302', wasmSha: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec' },
  '1.30.0': { entry: '/vendor/ort-1.30.0/ort.webgpu.bundle.min.mjs', mjs: '/vendor/ort-1.30.0/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/vendor/ort-1.30.0/ort-wasm-simd-threaded.asyncify.wasm', mjsSha: '3d1c85995364bb643302fc6fd877a0c3ba5ae72401815e0f24828a53d9191e28', wasmSha: '39f9f0894d478800487ed9f7dbe92618498db320cf55c8e3d89adff8dce658da' },
};
for (const [ver, v] of Object.entries(NEW_VERSIONS)) {
  const sourcesNew = { mjs: v.mjs, wasm: v.wasm, model: '/model/model_fp16.onnx' };
  const expectedNew = { mjs: v.mjsSha, wasm: v.wasmSha, model: 'cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81' };
  add({ suite: 'new', id: 'ort-new-' + ver + '-webgpu-blob-compare', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'auto', numThreads: 'auto', runInference: true, compareWasm: true, sources: sourcesNew, expectedSha256: expectedNew, logLevel: 'warning' }, timeoutMs: 300000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-wasm-4thread-isolated', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheName: 'qa-p1-cache-' + ver, cacheMode: 'cache-first', cacheModel: true, ep: 'wasm', numThreads: 'auto', runInference: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 600000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-wasm-1thread-isolated', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheMode: 'network', cacheModel: false, ep: 'wasm', numThreads: 1, runInference: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 600000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-cache-populate', base: 'isolated', entryUrl: v.entry, config: { mode: 'cache', cacheName: 'qa-p1-cache-ort-' + ver, cacheMode: 'cache-first', sources: sourcesNew, expectedSha256: expectedNew, roles: ['mjs', 'wasm', 'model'] }, timeoutMs: 300000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-cache-blob-webgpu-cacheonly', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheName: 'qa-p1-cache-ort-' + ver, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 300000 });
  // Controlled cache-warm comparisons: same Chrome/page/profile, only ORT version changes.
  add({ suite: 'new', id: 'ort-new-' + ver + '-cache-webgpu-compare', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheName: 'qa-p1-cache-ort-' + ver, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, compareWasm: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 300000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-cache-webgpu-only', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheName: 'qa-p1-cache-ort-' + ver, cacheMode: 'cache-only', cacheModel: true, ep: 'auto', numThreads: 'auto', runInference: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 300000 });
  add({ suite: 'new', id: 'ort-new-' + ver + '-cache-wasm-only', base: 'isolated', entryUrl: v.entry, config: { wasmPathsMode: 'blob', cacheName: 'qa-p1-cache-ort-' + ver, cacheMode: 'cache-only', cacheModel: true, ep: 'wasm', numThreads: 'auto', runInference: true, sources: sourcesNew, expectedSha256: expectedNew }, timeoutMs: 300000 });
}

// ---------- Quota test ----------
add({ suite: 'quota', id: 'quota-98mb-small-quota', base: 'plain', config: { mode: 'quota', cacheName: 'qa-p1-quota-test', bytes: 98451949, smallKeyFirst: true }, timeoutMs: 120000, quotaOverride: 1024 * 1024 });
add({ suite: 'quota', id: 'quota-98mb-normal', base: 'plain', config: { mode: 'quota', cacheName: 'qa-p1-quota-normal', bytes: 98451949 }, timeoutMs: 120000 });

const onlyList = only.split(',').filter(Boolean);
const selected = scenarios.filter((s) => (suite === 'all' || s.suite === suite) && (!onlyList.length || onlyList.includes(s.id)));
if (!selected.length) { console.error('no scenarios for suite=' + suite + ' only=' + only); process.exit(2); }

const INTERESTING = /(cdn\.jsdelivr\.net|\/ort\/|\/vendor\/|\/model\/|\/og\.png|\/worker\.mjs|\/harness\.js|huggingface)/;
const browser = await chromium.connectOverCDP(cdpUrl, { timeout: 30000 });
// Use our own browser context (separate storage partition + window) so P0's tabs/cache are untouched.
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
let current = { requests: [], console: [], pageErrors: [] };
const t0 = Date.now();
const stamp = () => Date.now() - t0;
page.on('console', (m) => {
  const loc = m.location();
  current.console.push({ t: stamp(), type: m.type(), text: m.text().slice(0, 1000), url: loc.url ? loc.url.slice(0, 200) : '', line: loc.lineNumber });
});
page.on('pageerror', (e) => current.pageErrors.push({ t: stamp(), text: String(e && e.stack || e).slice(0, 1500) }));
page.on('request', (r) => {
  const u = r.url();
  if (!INTERESTING.test(u)) return;
  current.requests.push({ t: stamp(), kind: 'request', method: r.method(), url: u, resourceType: r.resourceType() });
});
page.on('response', (r) => {
  const u = r.url();
  if (!INTERESTING.test(u)) return;
  current.requests.push({ t: stamp(), kind: 'response', url: u, status: r.status(), resourceType: r.request().resourceType(), fromSW: r.fromServiceWorker() });
});
page.on('requestfailed', (r) => {
  const u = r.url();
  if (!INTERESTING.test(u)) return;
  current.requests.push({ t: stamp(), kind: 'requestfailed', url: u, resourceType: r.resourceType(), failure: r.failure() ? r.failure().errorText : '' });
});
page.on('worker', (w) => {
  current.workers = current.workers || [];
  current.workers.push({ t: stamp(), url: w.url() });
});

async function collectPageEnv() {
  return await page.evaluate(async () => {
    const env = { href: location.href, origin: location.origin, secureContext: isSecureContext, crossOriginIsolated, userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency, hasGpu: 'gpu' in navigator, deviceMemory: navigator.deviceMemory };
    if (env.hasGpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        env.adapter = adapter ? { info: { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, device: adapter.info?.device, description: adapter.info?.description }, isFallbackAdapter: adapter.isFallbackAdapter ?? null, features: [...adapter.features].slice(0, 10) } : null;
        if (adapter) { const device = await adapter.requestDevice(); env.device = { ok: !!device, label: device.label || '' }; device.destroy && device.destroy(); }
        const fb = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
        env.fallbackAdapter = fb ? { info: { vendor: fb.info?.vendor, architecture: fb.info?.architecture, device: fb.info?.device, description: fb.info?.description }, isFallbackAdapter: fb.isFallbackAdapter ?? null } : null;
      } catch (e) { env.gpuError = { name: e.name, message: String(e.message || e) }; }
    }
    return env;
  });
}

async function openBase(baseKey) {
  const base = bases[baseKey];
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof window.runInWorker === 'function', { timeout: 30000 });
  return base;
}

const report = { generatedAt: new Date().toISOString(), cdpUrl, browserVersion: browser.version(), suite, scenarios: [] };

for (const s of selected) {
  current = { requests: [], console: [], pageErrors: [] };
  const rec = { id: s.id, suite: s.suite, base: s.base };
  const started = Date.now();
  console.log('\n=== ' + s.id + ' (' + s.base + ') ===');
  try {
    await openBase(s.base);
    await page.waitForTimeout(300);
    rec.pageEnv = await collectPageEnv();
    if (s.reload) { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => typeof window.runInWorker === 'function', { timeout: 30000 }); }
    if (s.tamper) {
      rec.tamper = await page.evaluate(async ({ cacheName, src, bytes }) => {
        const cache = await caches.open(cacheName);
        const key = new URL('/__qa-cache/' + encodeURIComponent(src), location.origin).href;
        await cache.put(key, new Response(bytes, { headers: { 'content-type': 'application/javascript' } }));
        const hit = await cache.match(key);
        return { key, stored: hit ? await hit.text() : null };
      }, s.tamper);
    }
    if (s.quotaOverride) {
      try {
        const cdp = await context.newCDPSession(page);
        rec.quotaOverride = { quotaSize: s.quotaOverride };
        await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(bases[s.base]).origin, quotaSize: s.quotaOverride });
        rec.quotaOverride.applied = true;
        current.cdp = cdp;
      } catch (e) { rec.quotaOverride = { quotaSize: s.quotaOverride, applied: false, error: String(e && e.message || e) }; }
    }
    const config = { ...s.config, entryUrl: s.entryUrl || s.config.entryUrl };
    rec.config = config;
    const evalStart = Date.now();
    rec.result = await page.evaluate(async ({ config, timeoutMs }) => await window.runInWorker(config, timeoutMs), { config, timeoutMs: s.timeoutMs });
    rec.evaluateMs = Date.now() - evalStart;
    if (current.cdp) {
      try { await current.cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(bases[s.base]).origin }); rec.quotaOverrideReset = true; } catch (e) { rec.quotaOverrideReset = String(e && e.message || e); }
      try { await current.cdp.detach(); } catch {}
    }
    if (s.cleanupCache) { await page.evaluate(async (name) => { await caches.delete(name); }, s.cleanupCache); }
  } catch (e) {
    rec.error = String(e && e.stack || e).slice(0, 3000);
  }
  rec.elapsedMs = Date.now() - started;
  rec.requests = current.requests;
  rec.console = current.console;
  rec.pageErrors = current.pageErrors;
  if (current.workers) rec.workers = current.workers;
  report.scenarios.push(rec);
  console.log(JSON.stringify({ id: rec.id, ok: rec.result && rec.result.ok, error: rec.error || (rec.result && rec.result.error), backend: rec.result && rec.result.backend, timings: rec.result && rec.result.timings, runError: rec.result && rec.result.runError, requests: rec.requests.length, pageErrors: rec.pageErrors.length }, null, 2));
  if (rec.result && (!rec.result.ok || rec.result.error)) console.log('WORKER ERROR:', JSON.stringify(rec.result.error).slice(0, 1200));
}

try {
  await openBase('plain');
  report.pageEnvPlain = await collectPageEnv();
  report.cachesPlain = await page.evaluate(async () => {
    const names = await caches.keys();
    const out = [];
    for (const name of names) { const c = await caches.open(name); const keys = await c.keys(); out.push({ name, keys: keys.map((r) => r.url), estimate: await navigator.storage.estimate() }); }
    return out;
  });
  await openBase('isolated');
  report.pageEnvIsolated = await collectPageEnv();
} catch (e) { report.finalSnapshotError = String(e && e.stack || e); }

await context.close().catch(() => {});
const outPath = path.join(here, 'results', outName || ('browser-' + suite + '-' + Date.now() + '.json'));
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(report, null, 2));
console.log('\nwrote ' + outPath);
process.exit(0);
