// Part A: fetch ORT webgpu runtime files from jsDelivr, hash them, compare with local dist.
// Run: node qa/prototype/fetch-runtime.mjs
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../..');
const dist = path.join(projectRoot, 'node_modules/onnxruntime-web/dist');
const pkgPath = path.join(projectRoot, 'node_modules/onnxruntime-web/package.json');
const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
const version = pkg.version;
const BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
const entries = [
  { name: 'ort.webgpu.bundle.min.mjs', role: 'actual default import target of onnxruntime-web/webgpu (exports[./webgpu].import.default); bundled into app worker by Next.js' },
  { name: 'ort.webgpu.mjs', role: 'unbundled entry (listed for comparison; not selected by default import condition)' },
  { name: 'ort-wasm-simd-threaded.jsep.mjs', role: 'runtime JS loader imported by ort.webgpu.mjs (wasmModuleFilename)' },
  { name: 'ort-wasm-simd-threaded.jsep.wasm', role: 'runtime WASM binary (jsep build)' },
  // The non-jsep pair (ort-wasm-simd-threaded.mjs/.wasm) is NOT requested by the webgpu build.
  // It is omitted from the default manifest fetch because the 11.8 MB wasm is slow from jsDelivr here.
];
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const result = { generatedAt: new Date().toISOString(), version, base: BASE, exports: pkg.exports, files: [], notes: [] };

result.exportsWebgpu = pkg.exports['./webgpu'];
console.log('exports[./webgpu] =', JSON.stringify(result.exportsWebgpu));

for (const e of entries) {
  const url = BASE + e.name;
  const row = { name: e.name, url, role: e.role };
  try {
    const res = await fetch(url, { redirect: 'follow' });
    row.status = res.status;
    row.finalUrl = res.url;
    row.headers = {
      'content-type': res.headers.get('content-type'),
      'content-length': res.headers.get('content-length'),
      'cache-control': res.headers.get('cache-control'),
      'access-control-allow-origin': res.headers.get('access-control-allow-origin'),
      'cross-origin-resource-policy': res.headers.get('cross-origin-resource-policy'),
      'etag': res.headers.get('etag'),
    };
    const remote = Buffer.from(await res.arrayBuffer());
    row.remoteBytes = remote.length;
    row.sha256 = sha256(remote);
    let local;
    try { local = await readFile(path.join(dist, e.name)); } catch { /* optional file */ }
    if (local) {
      row.localBytes = local.length;
      row.localSha256 = sha256(local);
      row.matchesLocal = row.localSha256 === row.sha256;
    }
    console.log(`${row.status} ${e.name} remote=${row.remoteBytes} sha256=${row.sha256} localMatch=${row.matchesLocal}`);
  } catch (err) {
    row.error = String(err && err.stack || err);
    console.log(`ERR ${e.name}: ${row.error}`);
  }
  result.files.push(row);
}

// Scan the jsep loader for dynamic imports / worker creation / wasm filename / locateFile use.
const loader = await readFile(path.join(dist, 'ort-wasm-simd-threaded.jsep.mjs'), 'utf8');
const scan = (re) => { const out = []; let m; while ((m = re.exec(loader))) out.push(m[0]); return out; };
result.loaderScan = {
  bytes: Buffer.byteLength(loader, 'utf8'),
  lines: loader.split(/\r?\n/).length,
  dynamicImport: scan(/import\s*\([^)]*\)/g),
  staticImportFrom: scan(/from\s*[\"'][^\"']+[\"']/g),
  newWorker: scan(/new Worker\([^)]*\)/g),
  wasmFilenames: [...new Set(scan(/ort-wasm-simd-threaded(?:\.[a-z]+)*\.(?:mjs|wasm)/g))],
  importMetaUrlCount: (loader.match(/import\.meta\.url/g) || []).length,
};
console.log('loaderScan =', JSON.stringify(result.loaderScan, null, 2));

// Scan bundled entry for worker creation, wasm references and thread env defaults.
const entry = await readFile(path.join(dist, 'ort.webgpu.mjs'), 'utf8');
const entryLines = entry.split(/\r?\n/);
const excerpt = (n, before = 0, after = 0) => entryLines.slice(Math.max(0, n - 1 - before), n + after).map((l, i) => `${n - before + i}: ${l}`).join('\n');
const findLine = (needle, start = 0) => { for (let i = start; i < entryLines.length; i++) if (entryLines[i].includes(needle)) return i + 1; return -1; };
result.entryLineNumbers = {
  wasmModuleFilename: findLine('wasmModuleFilename = true ?'),
  importWasmModule: findLine('importWasmModule = async'),
  initializeWebAssembly: findLine('initializeWebAssembly = async'),
  wasmPaths: findLine('const wasmPaths = flags.wasmPaths'),
  pthreadWorker: findLine('new Worker(new URL(import.meta.url)'),
};
console.log('entryLineNumbers =', JSON.stringify(result.entryLineNumbers));

await mkdir(path.join(here, 'results'), { recursive: true });
await writeFile(path.join(here, 'results/runtime-manifest.json'), JSON.stringify(result, null, 2));
console.log('wrote results/runtime-manifest.json');