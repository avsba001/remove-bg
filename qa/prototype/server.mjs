// Minimal local static server for the P1 runtime prototype.
// Usage: node qa/prototype/server.mjs --port 4173 [--isolated] [--log results/server-4173.log]
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, readFile, appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../..');
const distDir = path.join(projectRoot, 'node_modules/onnxruntime-web/dist');
const publicDir = path.join(projectRoot, 'public');
const modelPath = path.resolve(projectRoot, '../.cache/model_fp16.onnx');
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const port = Number(arg('--port', '4173'));
const host = arg('--host', '127.0.0.1');
const isolated = args.includes('--isolated');
const denyUnhashedWasm = args.includes('--deny-unhashed-wasm');
const logFile = path.resolve(here, arg('--log', `results/server-${port}.log`));
const ORT_RE = /^\/ort\/([A-Za-z0-9._-]+)$/;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
await mkdir(path.dirname(logFile), { recursive: true });
const log = async (line) => { const rec = `${new Date().toISOString()} ${line}`; console.log(rec); try { await appendFile(logFile, rec + '\n'); } catch {} };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || host + ':' + port}`);
  const pathname = decodeURIComponent(url.pathname);
  const baseHeaders = { 'Cache-Control': 'no-store' };
  if (isolated) { baseHeaders['Cross-Origin-Opener-Policy'] = 'same-origin'; baseHeaders['Cross-Origin-Embedder-Policy'] = 'require-corp'; baseHeaders['Cross-Origin-Resource-Policy'] = 'same-origin'; }
  const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS', 'Access-Control-Allow-Headers': 'Range,Content-Type', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  let filePath = null; let headers = { ...baseHeaders }; let cors = false;
  if (pathname === '/__health') { res.writeHead(200, { ...baseHeaders, 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (pathname === '/' || pathname === '/index.html') { filePath = path.join(here, 'index.html'); }
  else if (pathname === '/og.png') { filePath = path.join(publicDir, 'og.png'); cors = true; }
  else if (pathname === '/icon.png') { filePath = path.join(publicDir, 'icon.png'); cors = true; }
  else if (pathname === '/model/model_fp16.onnx') { filePath = modelPath; cors = true; }
  else if (pathname.startsWith('/vendor/')) {
    const rel = pathname.slice('/vendor/'.length);
    if (/^[A-Za-z0-9._/-]+$/.test(rel) && !rel.includes('..')) { filePath = path.join(here, 'vendor', rel); cors = true; }
  }
  else if (ORT_RE.test(pathname)) {
    const ortName = ORT_RE.exec(pathname)[1];
    // Emulate the deployed Next build: the hashed wasm is served, the unhashed name the pthread worker asks for is 404.
    if (denyUnhashedWasm && ortName === 'ort-wasm-simd-threaded.jsep.wasm') { await log(`404 ${req.method} ${pathname} (simulated preview: unhashed wasm missing)`); res.writeHead(404, { ...baseHeaders, 'Content-Type': 'text/plain' }); res.end('not found (simulated preview 404)'); return; }
    filePath = path.join(distDir, denyUnhashedWasm && ortName === 'ort-wasm-simd-threaded.jsep.7aa09142.wasm' ? 'ort-wasm-simd-threaded.jsep.wasm' : ortName);
    cors = true;
  }
  else if (/^\/[A-Za-z0-9._-]+\.(?:m?js|html|css|json)$/.test(pathname)) { filePath = path.join(here, pathname.slice(1)); cors = true; }
  if (!filePath) { await log(`404 ${req.method} ${pathname}`); res.writeHead(404, { ...baseHeaders, 'Content-Type': 'text/plain' }); res.end('not found'); return; }
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...baseHeaders, ...(cors ? corsHeaders : {}) }); res.end(); return; }
  let st; try { st = await stat(filePath); } catch { await log(`404 ${req.method} ${pathname} -> missing ${filePath}`); res.writeHead(404, { ...baseHeaders, 'Content-Type': 'text/plain' }); res.end('not found'); return; }
  if (cors) headers = { ...headers, ...corsHeaders };
  const ext = path.extname(filePath);
  headers['Content-Type'] = MIME[ext] || 'application/octet-stream';
  if (cors) { headers['Access-Control-Expose-Headers'] = 'Content-Length,Content-Range,ETag'; }
  let start = 0; let end = st.size - 1; let status = 200;
  if (req.headers.range && /^bytes=(\d*)-(\d*)$/.test(req.headers.range)) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range); start = m[1] ? Number(m[1]) : 0; end = m[2] ? Number(m[2]) : st.size - 1; if (start > end || start >= st.size) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` }); res.end(); return; } status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`; }
  headers['Content-Length'] = String(end - start + 1); headers['Accept-Ranges'] = 'bytes';
  if (req.method === 'HEAD') { res.writeHead(status, headers); res.end(); await log(`${status} HEAD ${pathname} len=${end - start + 1}`); return; }
  await log(`${status} ${req.method} ${pathname} len=${end - start + 1}${isolated ? ' isolated' : ''}`);
  res.writeHead(status, headers);
  const stream = createReadStream(filePath, { start, end });
  stream.on('error', () => { try { res.destroy(); } catch {} });
  stream.pipe(res);
});
server.listen(port, host, () => { console.log(`P1 prototype server on http://${host}:${port} isolated=${isolated} log=${logFile}`); });
const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
