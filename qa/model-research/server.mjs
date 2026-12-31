// Static server for the model-research harness. Serves the harness page, ORT 1.31.1 dist,
// downloaded ONNX models (from .cache/models) and test images; accepts PNG result uploads.
// Usage: node qa/model-research/server.mjs   (PORT env, default 4190)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const REPO = path.resolve(HERE, '../..');
const DIST = path.join(REPO, 'node_modules/onnxruntime-web-birefnet/dist');
const CACHE = path.join(ROOT, '.cache/models');
const FIXTURES = path.join(REPO, 'qa/fixtures');
const RESULTS = path.join(HERE, 'results');
const PORT = Number(process.env.PORT || 4190);

const ALLOWED_ORT = new Set([
  'ort.webgpu.bundle.min.mjs',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
]);
const ALLOWED_SUBS = new Set(['', 'birefnet-lite-2k', 'isnet-general-use', 'modnet', 'sweep', 'wasm']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.onnx': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
};
const SEC = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

function safeJoin(base, rel, allow = /^[A-Za-z0-9_.\-/]+$/) {
  if (!allow.test(rel) || rel.includes('..')) return null;
  const p = path.resolve(base, rel);
  if (!p.startsWith(path.resolve(base) + path.sep)) return null;
  return p;
}

function sendFile(req, res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { ...SEC, 'Content-Type': 'text/plain' }); res.end('not found: ' + req.url); return; }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { ...SEC, 'Content-Type': type, 'Content-Length': st.size, ...extraHeaders });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => { try { res.destroy(); } catch {} });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = decodeURIComponent(url.pathname);
  try {
    if (req.method === 'POST' && p.startsWith('/save/')) {
      const parts = p.slice('/save/'.length).split('/');
      let sub = '', name = '';
      if (parts.length === 2) { [sub, name] = parts; } else if (parts.length === 1) { [name] = parts; } else { res.writeHead(400, SEC); res.end('bad path'); return; }
      if (!ALLOWED_SUBS.has(sub) || !/^[A-Za-z0-9_.-]+\.png$/.test(name)) { res.writeHead(400, SEC); res.end('bad name'); return; }
      const dir = path.join(RESULTS, sub);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, name);
      const chunks = [];
      let size = 0;
      req.on('data', (c) => { chunks.push(c); size += c.length; if (size > 300 * 1024 * 1024) req.destroy(); });
      req.on('end', () => { fs.writeFileSync(file, Buffer.concat(chunks)); res.writeHead(200, { ...SEC, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, path: path.relative(ROOT, file), bytes: size })); });
      return;
    }
    if (p === '/health') { res.writeHead(200, { ...SEC, 'Content-Type': 'text/plain' }); res.end('ok'); return; }
    if (p === '/' || p === '/index.html') { sendFile(req, res, path.join(HERE, 'index.html')); return; }
    if (p === '/harness.js' || p === '/worker.mjs') { sendFile(req, res, path.join(HERE, p.slice(1))); return; }
    if (p.startsWith('/ort/')) {
      const name = p.slice('/ort/'.length);
      if (!ALLOWED_ORT.has(name)) { res.writeHead(404, SEC); res.end('ort file not allowed'); return; }
      sendFile(req, res, path.join(DIST, name)); return;
    }
    if (p.startsWith('/models/')) {
      const m = /^\/models\/([a-z0-9-]+)\/model_fp16\.onnx$/.exec(p);
      if (!m) { res.writeHead(404, SEC); res.end('bad model path'); return; }
      sendFile(req, res, path.join(CACHE, m[1], 'model_fp16.onnx')); return;
    }
    if (p.startsWith('/img/')) {
      const f = safeJoin(path.join(HERE, 'images'), p.slice('/img/'.length));
      if (!f) { res.writeHead(400, SEC); res.end('bad image path'); return; }
      sendFile(req, res, f); return;
    }
    if (p.startsWith('/fixtures/')) {
      const f = safeJoin(FIXTURES, p.slice('/fixtures/'.length));
      if (!f) { res.writeHead(400, SEC); res.end('bad fixture path'); return; }
      sendFile(req, res, f); return;
    }
    res.writeHead(404, { ...SEC, 'Content-Type': 'text/plain' }); res.end('not found');
  } catch (e) {
    res.writeHead(500, SEC); res.end('server error: ' + e.message);
  }
});
server.listen(PORT, '127.0.0.1', () => console.log('model-research server listening on http://127.0.0.1:' + PORT));
