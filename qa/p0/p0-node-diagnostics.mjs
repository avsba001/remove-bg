import dns from 'node:dns/promises';
import fs from 'node:fs';
const out = { at: new Date().toISOString(), steps: {} };
const time = async (name, fn) => { const t = Date.now(); try { const v = await fn(); out.steps[name] = { elapsedMs: Date.now() - t, ...v }; } catch (e) { out.steps[name] = { elapsedMs: Date.now() - t, error: e.name + ': ' + e.message, cause: e.cause ? { code: e.cause.code, message: e.cause.message } : undefined }; } console.log(name, JSON.stringify(out.steps[name]).slice(0, 500)); };
await time('dns_huggingface', async () => ({ addresses: await dns.lookup('huggingface.co', { all: true }) }));
await time('dns_hf_mirror', async () => ({ addresses: await dns.lookup('hf-mirror.com', { all: true }) }));
await time('dns_jsdelivr', async () => ({ addresses: await dns.lookup('cdn.jsdelivr.net', { all: true }) }));
const modelHf = 'https://huggingface.co/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx';
const modelMirror = 'https://hf-mirror.com/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx';
const wasmUrl = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/ort-wasm-simd-threaded.jsep.wasm';
await time('node_fetch_hf_model', async () => { const r = await fetch(modelHf, { signal: AbortSignal.timeout(30000), redirect: 'manual' }); return { status: r.status, type: r.type, location: r.headers.get('location'), headers: { 'content-type': r.headers.get('content-type'), 'content-length': r.headers.get('content-length') }, bodyPrefix: (await r.text()).slice(0, 80) }; });
await time('node_fetch_hf_mirror_range', async () => { const r = await fetch(modelMirror, { signal: AbortSignal.timeout(30000), headers: { Range: 'bytes=0-1023' } }); const b = new Uint8Array(await r.arrayBuffer()); return { status: r.status, type: r.type, url: r.url, headers: { 'content-type': r.headers.get('content-type'), 'content-range': r.headers.get('content-range'), 'content-length': r.headers.get('content-length') }, bytes: b.length, magicHex: [...b.slice(0, 8)].map(x => x.toString(16).padStart(2, '0')).join(' ') }; });
await time('node_fetch_jsdelivr_wasm_range', async () => { const r = await fetch(wasmUrl, { signal: AbortSignal.timeout(30000), headers: { Range: 'bytes=0-1023' } }); const b = new Uint8Array(await r.arrayBuffer()); return { status: r.status, type: r.type, url: r.url, headers: { 'content-type': r.headers.get('content-type'), 'content-range': r.headers.get('content-range'), 'content-length': r.headers.get('content-length') }, bytes: b.length, magicHex: [...b.slice(0, 8)].map(x => x.toString(16).padStart(2, '0')).join(' ') }; });
const headerPick = (r) => { const h = r.headers; return { status: r.status, 'content-type': h.get('content-type'), 'cross-origin-embedder-policy': h.get('cross-origin-embedder-policy'), 'cross-origin-opener-policy': h.get('cross-origin-opener-policy'), 'cross-origin-resource-policy': h.get('cross-origin-resource-policy'), server: h.get('server'), 'cache-control': h.get('cache-control') }; };
await time('preview_html_headers', async () => headerPick(await fetch('https://ade8b7d0.remove-bg-5my.pages.dev/', { signal: AbortSignal.timeout(30000), cache: 'no-store' })));
await time('preview_worker_chunk_headers', async () => headerPick(await fetch('https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js', { signal: AbortSignal.timeout(30000), cache: 'no-store' })));
await time('local_next_root', async () => { const r = await fetch('http://127.0.0.1:3100/', { signal: AbortSignal.timeout(15000) }); const html = await r.text(); const chunks = [...new Set([...html.matchAll(/(?:src|href)="([^"]+\.js[^"]*)"/g)].map(m => m[1]))]; return { ...headerPick(r), htmlLen: html.length, jsChunks: chunks.slice(0, 12) }; });
if (out.steps.local_next_root && out.steps.local_next_root.jsChunks) {
  const u = out.steps.local_next_root.jsChunks[0];
  const url = u.startsWith('http') ? u : 'http://127.0.0.1:3100' + u;
  await time('local_next_js_headers', async () => { const r = await fetch(url, { signal: AbortSignal.timeout(15000), cache: 'no-store' }); return { url, ...headerPick(r) }; });
}
fs.writeFileSync('D:/Users/cc/Downloads/github/remove-bg/qa/p0/node-diagnostics.json', JSON.stringify(out, null, 2));
console.log('saved');
