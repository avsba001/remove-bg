
import fs from 'node:fs';
const META = 'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/meta';
async function get(u) { const r = await fetch(u, { headers: { 'user-agent': 'x' }, signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
const base = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/src/';
for (const [name, file] of [['bg-removal.js','pipelines/background-removal.js'], ['image_processors_utils.js','image_processors_utils.js']]) {
  try {
    const t = await get(base + file);
    fs.writeFileSync(META + '/transformers-' + name, t);
    if (name === 'bg-removal.js') console.log('=== ' + name + ' ===\n' + t.slice(0, 5000));
    else {
      const lines = t.split('\n');
      console.log('=== image_processors_utils.js selected ===');
      console.log(lines.slice(44, 70).join('\n'));
      console.log('--- 805-900 ---');
      console.log(lines.slice(804, 900).join('\n'));
    }
  } catch (e) { console.log('FAIL', name, e.message); }
}
try {
  const list = JSON.parse(await get('https://data.jsdelivr.com/v1/package/npm/@huggingface/transformers@4.4.0/flat')).files.map(f => f.name);
  const m = list.filter(n => /modnet/i.test(n));
  console.log('MODNET FILES', m.join('\n'));
  for (const f of m.filter(n => n.endsWith('.js') && !n.startsWith('/types'))) {
    const t = await get('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0' + f);
    fs.writeFileSync(META + '/transformers-' + f.split('/').pop(), t);
    console.log('=== ' + f + ' ===\n' + t.slice(0, 3500));
  }
} catch (e) { console.log('FAIL modnet list', e.message); }
