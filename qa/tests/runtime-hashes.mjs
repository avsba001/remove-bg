import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const base = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/';
for (const name of ['ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm']) {
  const local = await readFile('node_modules/onnxruntime-web/dist/' + name);
  const res = await fetch(base + name);
  const remote = Buffer.from(await res.arrayBuffer());
  const h = (b) => createHash('sha256').update(b).digest('hex');
  console.log(name, 'local', local.length, h(local), 'remote', remote.length, h(remote), 'same', local.equals(remote), 'encoding', res.headers.get('content-encoding'));
}