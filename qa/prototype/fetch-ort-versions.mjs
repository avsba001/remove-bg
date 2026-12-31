// Download and extract alternative onnxruntime-web versions for the WebGPU WGSL regression check.
// Pure Node (no npm install): fetches the npm tarball from npmmirror (falls back to registry.npmjs.org),
// unpacks only package.json + dist/ort.webgpu.bundle.min.mjs + the asyncify/jsep runtime pair into
// qa/prototype/vendor/ort-<version>/ and records bytes/sha256 in qa/prototype/results/ort-versions.json.
// Run: node qa/prototype/fetch-ort-versions.mjs 1.31.1 1.30.0
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const versions = process.argv.slice(2);
if (!versions.length) { console.error('usage: node fetch-ort-versions.mjs <version> [version...]'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchBuf(url, tries = 5) {
  let last; for (let i = 0; i < tries; i++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(90000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); } catch (e) { last = e; await sleep(800 * (i + 1)); } } throw last;
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
// Minimal ustar reader: returns Map<entryName, Buffer> for the selected names.
function untar(buf, wanted) {
  const out = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const hdr = buf.subarray(off, off + 512);
    if (hdr.every((b) => b === 0)) break;
    const name = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const full = prefix ? prefix + '/' + name : name;
    const size = parseInt(hdr.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim() || '0', 8);
    const type = String.fromCharCode(hdr[156] || 48);
    const dataStart = off + 512;
    if (wanted.has(full) && (type === '0' || type === '\0')) out.set(full, Buffer.from(buf.subarray(dataStart, dataStart + size)));
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}
const result = { generatedAt: new Date().toISOString(), npmLatest: null, versions: [] };
try { const j = JSON.parse((await fetchBuf('https://registry.npmmirror.com/onnxruntime-web/latest')).toString('utf8')); result.npmLatest = { version: j.version, tarball: j.dist && j.dist.tarball }; } catch (e) { result.npmLatestError = String(e); }
console.log('npm latest:', result.npmLatest && result.npmLatest.version);
for (const version of versions) {
  const urls = [`https://registry.npmmirror.com/onnxruntime-web/-/onnxruntime-web-${version}.tgz`, `https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-${version}.tgz`];
  let tgz = null, tgzUrl = null, lastErr = null;
  for (const u of urls) { try { tgz = await fetchBuf(u); tgzUrl = u; break; } catch (e) { lastErr = e; } }
  if (!tgz) throw new Error('tarball download failed for ' + version + ': ' + lastErr);
  const outDir = path.join(here, 'vendor', 'ort-' + version);
  await rm(outDir, { recursive: true, force: true }); await mkdir(outDir, { recursive: true });
  // First pass: package.json + entry bundle (needed to discover runtime file names).
  const first = untar(gunzipSync(tgz), new Set(['package/package.json', 'package/dist/ort.webgpu.bundle.min.mjs']));
  const pkgBuf = first.get('package/package.json'); const bundleBuf = first.get('package/dist/ort.webgpu.bundle.min.mjs');
  if (!pkgBuf || !bundleBuf) throw new Error('unexpected tarball layout for ' + version);
  const pkg = JSON.parse(pkgBuf.toString('utf8'));
  const bundleText = bundleBuf.toString('utf8');
  const refs = [...new Set(bundleText.match(/ort-wasm-simd-threaded[\w.-]*\.(?:mjs|wasm)/g) || [])];
  const runtime = refs.filter((n) => n.endsWith('.mjs') || n.endsWith('.wasm'));
  if (runtime.length < 2) throw new Error('could not infer runtime files from bundle: ' + refs.join(','));
  const wanted = new Set(['package/package.json', 'package/dist/ort.webgpu.bundle.min.mjs', ...runtime.map((n) => 'package/dist/' + n)]);
  const entries = untar(gunzipSync(tgz), wanted);
  const rec = { version, pkgVersion: pkg.version, tarball: { urls, usedUrl: tgzUrl, bytes: tgz.length, sha256: sha256(tgz) }, exportsWebgpu: pkg.exports && pkg.exports['./webgpu'], files: [], bundleScan: { bytes: bundleBuf.length, sha256: sha256(bundleBuf), refs, hasWasmPaths: bundleText.includes('wasmPaths'), hasEmPthread: bundleText.includes('em-pthread'), hasNewWorker: bundleText.includes('new Worker(') } };
  for (const [full, buf] of entries) {
    const name = full.replace(/^package\//, ''); const dest = path.join(outDir, path.basename(name));
    await mkdir(path.dirname(dest), { recursive: true }); await writeFile(dest, buf);
    rec.files.push({ name: path.basename(name), bytes: buf.length, sha256: sha256(buf), localPath: 'vendor/ort-' + version + '/' + path.basename(name) });
  }
  rec.runtime = { mjs: rec.files.find((f) => f.name.endsWith('.mjs')) || null, wasm: rec.files.find((f) => f.name.endsWith('.wasm')) || null };
  console.log('\n===', version, 'tarball', tgz.length, rec.tarball.sha256);
  for (const f of rec.files) console.log(' ', f.name, f.bytes, f.sha256);
  console.log('  refs:', refs.join(','), 'exports:', JSON.stringify(rec.exportsWebgpu));
  result.versions.push(rec);
}
await mkdir(path.join(here, 'results'), { recursive: true });
await writeFile(path.join(here, 'results/ort-versions.json'), JSON.stringify(result, null, 2));
console.log('\nwrote results/ort-versions.json');
