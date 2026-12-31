// Evidence for how the Next production build wires ORT (PR #1 preview deployment, recorded 2026-12-31).
// Run: node qa/prototype/check-preview-build.mjs [baseUrl]
// This is read-only: it fetches the deployed page's JS assets and records status/size/sha256 and relevant snippets.
import { createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] || 'https://ade8b7d0.remove-bg-5my.pages.dev').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(pathname, tries = 4) {
  let last; for (let i = 0; i < tries; i++) { try { const r = await fetch(base + pathname, { signal: AbortSignal.timeout(45000) }); const buf = Buffer.from(await r.arrayBuffer()); return { status: r.status, headers: { 'content-type': r.headers.get('content-type'), 'cache-control': r.headers.get('cache-control'), 'cross-origin-opener-policy': r.headers.get('cross-origin-opener-policy'), 'cross-origin-embedder-policy': r.headers.get('cross-origin-embedder-policy') }, buf }; } catch (e) { last = e; await sleep(800 * (i + 1)); } } return { error: String(last) };
}
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const out = { generatedAt: new Date().toISOString(), base, files: [], excerpts: {} };
const html = await get('/');
out.files.push({ path: '/', status: html.status, bytes: html.buf && html.buf.length, headers: html.headers });
const chunks = {};
for (const p of ['/_next/static/chunks/9eb58d66.44efb8a92e708dea.js', '/_next/static/media/ort.webgpu.bundle.min.824cc347.mjs', '/_next/static/media/ort-wasm-simd-threaded.jsep.7aa09142.wasm', '/_next/static/media/ort-wasm-simd-threaded.jsep.wasm']) {
  const r = await get(p);
  const row = { path: p, status: r.status, bytes: r.buf && r.buf.length, sha256: r.buf && sha256(r.buf), headers: r.headers, error: r.error };
  out.files.push(row);
  console.log(r.status || 'ERR', p, row.bytes, row.sha256 || row.error || '');
  if (r.buf && p.endsWith('.js') || (r.buf && p.endsWith('.mjs'))) chunks[p] = r.buf.toString('utf8');
}
const chunk = chunks['/_next/static/chunks/9eb58d66.44efb8a92e708dea.js'] || '';
const media = chunks['/_next/static/media/ort.webgpu.bundle.min.824cc347.mjs'] || '';
const show = (text, needle, before = 240, after = 320) => { const i = text.indexOf(needle); return i >= 0 ? text.slice(Math.max(0, i - before), i + needle.length + after) : null; };
out.excerpts.ortChunk = {
  bytes: chunk.length,
  workerSpawn: show(chunk, 'new Worker(', 280, 360),
  wasmFallback: show(chunk, 'new i.U(i(2567))', 220, 160),
  wasmAsset: show(chunk, 'ort-wasm-simd-threaded.jsep.7aa09142.wasm', 80, 80),
  mediaAsset: show(chunk, 'ort.webgpu.bundle.min.824cc347.mjs', 80, 80),
};
out.excerpts.mediaMjs = { bytes: media.length, workerSpawn: show(media, 'function eS()', 20, 360), wasmResolve: show(media, 'new URL("ort-wasm-simd-threaded.jsep.wasm",import.meta.url)', 180, 180) };
await mkdir(path.join(here, 'results'), { recursive: true });
await writeFile(path.join(here, 'results/preview-build-evidence.json'), JSON.stringify(out, null, 2));
console.log('\nortChunk workerSpawn:', out.excerpts.ortChunk.workerSpawn);
console.log('\nmediaMjs workerSpawn:', out.excerpts.mediaMjs.workerSpawn);
console.log('\nmediaMjs wasmResolve:', out.excerpts.mediaMjs.wasmResolve);
console.log('wrote results/preview-build-evidence.json');
