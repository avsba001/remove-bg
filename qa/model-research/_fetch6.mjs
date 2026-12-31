
import fs from 'node:fs';
const META = 'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/meta';
async function get(u) { const r = await fetch(u, { headers: { 'user-agent': 'x' }, signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
const base = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';
const t = await get(base + '/src/pipelines/image-segmentation.js');
fs.writeFileSync(META + '/transformers-image-segmentation.js', t);
console.log('=== image-segmentation.js ===\n' + t.slice(0, 8000));
const list = JSON.parse(await get('https://data.jsdelivr.com/v1/package/npm/@huggingface/transformers@4.4.0/flat')).files.map(f => f.name);
console.log('modnet-ish:', list.filter(n => /mod/i.test(n) && !n.startsWith('/types')).slice(0, 20).join('\n'));
