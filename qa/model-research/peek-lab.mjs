import fs from 'node:fs';
for (const f of ['qa/model-research/results/sweep-webgpu.json','qa/model-research/results/modnet-variants.json','qa/model-research/results/primary-webgpu-birefnet-isnet.json','qa/model-research/results/primary-wasm-9337.json']) {
  console.log('=====', f);
  try { const j = JSON.parse(fs.readFileSync(f,'utf8')); const arr = Array.isArray(j) ? j : (j.runs || j.results || [j]); console.log('type', Array.isArray(j)?'array':Object.keys(j)); for (const r of arr.slice(0,10)) console.log(JSON.stringify(r).slice(0,1400)); } catch(e) { console.log('ERR', e.message); }
}