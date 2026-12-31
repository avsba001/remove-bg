import { createHash } from 'node:crypto';
async function get(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(90000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return { r, buf: Buffer.from(await r.arrayBuffer()) }; } catch (e) { console.log('retry', i, url.slice(0, 90), e.message); await new Promise(r => setTimeout(r, 1500)); }
  }
  throw new Error('failed ' + url);
}
const base = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
for (const name of ['ort-wasm-simd-threaded.asyncify.mjs','ort-wasm-simd-threaded.asyncify.wasm']) {
  const { r, buf } = await get(base + name);
  console.log(name, buf.length, createHash('sha256').update(buf).digest('hex'), 'enc', r.headers.get('content-encoding'), 'acao', r.headers.get('access-control-allow-origin'));
}
const pkgRes = await fetch('https://registry.npmjs.org/onnxruntime-web/1.31.1', { signal: AbortSignal.timeout(30000) });
const pkg = await pkgRes.json();
console.log('exports', JSON.stringify(pkg.exports, null, 2).slice(0, 1800));
console.log('deps', JSON.stringify(pkg.dependencies));