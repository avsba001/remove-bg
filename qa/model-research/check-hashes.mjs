import fs from 'node:fs'; import crypto from 'node:crypto';
const m = JSON.parse(fs.readFileSync('src/lib/local-models.manifest.json','utf8'));
for (const id of ['birefnet-lite-2k','isnet-general','modnet-portrait']) {
  const e = m.models[id]; const p = id==='isnet-general' ? '../.cache/models/isnet-general-use/model_fp16.onnx' : id==='modnet-portrait' ? '../.cache/models/modnet/model_fp16.onnx' : '../.cache/models/birefnet-lite-2k/model_fp16.onnx';
  const b = fs.readFileSync(p); console.log(id, 'manifest', e.bytes, e.sha256.slice(0,16), 'file', b.length, crypto.createHash('sha256').update(b).digest('hex').slice(0,16));
}
console.log('meta files', fs.readdirSync('qa/model-research/meta'));
for (const f of fs.readdirSync('qa/model-research/meta')) { const t = fs.readFileSync('qa/model-research/meta/'+f,'utf8'); console.log('---', f, t.slice(0,400).replace(/\s+/g,' ')); }