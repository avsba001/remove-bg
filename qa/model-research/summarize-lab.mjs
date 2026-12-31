import fs from 'node:fs';
for (const f of ['primary-webgpu-birefnet-isnet.json','primary-wasm-9337.json']) {
  const j = JSON.parse(fs.readFileSync('qa/model-research/results/'+f,'utf8'));
  console.log('====', f);
  for (const c of j.cases) { if (!c.id.includes('2k')) continue; console.log(c.id, 'target', JSON.stringify(c.target), 'ok', c.ok, 'raw', c.rawStats && {min:c.rawStats.min,max:c.rawStats.max,mean:c.rawStats.mean}, 'alpha', c.alphas && Object.values(c.alphas)[0]?.outStats?.mean, 'runs', c.runs?.map(r=>r.ms)); }
}