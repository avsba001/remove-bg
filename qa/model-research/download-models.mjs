
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = 'D:/Users/cc/Downloads/github';
const CACHE = path.join(ROOT, '.cache/models');
const META = path.join(ROOT, 'remove-bg/qa/model-research/meta');
fs.mkdirSync(META, { recursive: true });

const models = [
  { id: 'birefnet-lite-2k', repo: 'anudit/BiRefNet_lite-2K-ONNX', file: 'onnx/model_fp16.onnx', expect: 91435003 },
  { id: 'isnet-general-use', repo: 'Ko033/isnet-general-use-onnx', file: 'onnx/model_fp16.onnx', expect: 88141111 },
  { id: 'modnet', repo: 'Xenova/modnet', file: 'onnx/model_fp16.onnx', expect: 12984781 },
];

const UA = { 'user-agent': 'remove-bg-model-research/1.0' };
async function retry(fn, label, n = 4) {
  let last;
  for (let i = 0; i < n; i++) {
    try { return await fn(); } catch (e) { last = e; console.error(label, 'attempt', i + 1, 'failed:', e.message); await new Promise(r => setTimeout(r, 1000 * (i + 1))); }
  }
  throw last;
}
function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

const summary = [];
for (const m of models) {
  const dir = path.join(CACHE, m.id);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'model_fp16.onnx');
  const url = `https://hf-mirror.com/${m.repo}/resolve/main/${m.file}`;
  console.log('=== download', m.id, url);
  if (fs.existsSync(out) && fs.statSync(out).size === m.expect) {
    console.log('already present with expected size');
  } else {
    await retry(async () => {
      const r = await fetch(url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(600000) });
      if (!r.ok || !r.body) throw new Error('HTTP ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 200));
      const tmp = out + '.part';
      const h = crypto.createHash('sha256');
      let total = 0, lastLog = 0;
      const ws = fs.createWriteStream(tmp);
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        h.update(buf); total += buf.length;
        if (!ws.write(buf)) await new Promise(res => ws.once('drain', res));
        if (total - lastLog > 10 * 1024 * 1024) { lastLog = total; console.log(m.id, (total / 1048576).toFixed(1), 'MB'); }
      }
      await new Promise((res, rej) => ws.end(e => e ? rej(e) : res()));
      fs.renameSync(tmp, out);
      console.log(m.id, 'downloaded', total, 'bytes sha256', h.digest('hex'));
    }, m.id + ' download');
  }
  const st = fs.statSync(out);
  const sha = await sha256File(out);
  console.log('VERIFY', m.id, 'bytes', st.size, 'expected', m.expect, 'match', st.size === m.expect, 'sha256', sha);

  // metadata
  const meta = { id: m.id, repo: m.repo, file: m.file, bytes: st.size, expectedBytes: m.expect, sha256: sha };
  for (const [name, u] of [
    ['api', `https://hf-mirror.com/api/models/${m.repo}`],
    ['tree', `https://hf-mirror.com/api/models/${m.repo}/tree/main?recursive=true`],
    ['readme', `https://hf-mirror.com/${m.repo}/raw/main/README.md`],
  ]) {
    try {
      const t = await retry(async () => {
        const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await r.text();
      }, m.id + ' ' + name, 3);
      const ext = name === 'readme' ? 'md' : 'json';
      fs.writeFileSync(path.join(META, `${m.id}.${name}.${ext}`), t);
      if (name === 'api') {
        const j = JSON.parse(t);
        meta.commit = j.sha; meta.lastModified = j.lastModified; meta.private = j.private;
        meta.cardData = j.cardData ? { license: j.cardData.license, license_name: j.cardData.license_name, license_link: j.cardData.license_link, tags: j.cardData.tags, pipeline_tag: j.cardData.pipeline_tag, library_name: j.cardData.library_name, base_model: j.cardData.base_model } : null;
        meta.tags = j.tags;
      }
      if (name === 'tree') {
        const j = JSON.parse(t);
        meta.tree = j.map(f => ({ path: f.path, size: f.size, type: f.type, lfs: f.lfs ? { sha256: f.lfs.oid, size: f.lfs.size } : undefined }));
      }
      console.log(m.id, name, 'ok', t.length, 'chars');
    } catch (e) { console.error(m.id, name, 'FAILED', e.message); meta[name + 'Error'] = e.message; }
  }
  fs.writeFileSync(path.join(META, `${m.id}.download.json`), JSON.stringify(meta, null, 2));
  summary.push(meta);
}
fs.writeFileSync(path.join(META, 'download-summary.json'), JSON.stringify(summary, null, 2));
console.log('DONE', summary.map(s => s.id + ':' + s.bytes + ':' + s.sha256.slice(0, 12)).join(' '));
