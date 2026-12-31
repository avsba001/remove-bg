
import fs from 'node:fs';
const UA = { 'user-agent': 'remove-bg-model-research/1.0' };
async function get(url) { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(45000), redirect:'follow' }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
// find latest transformers.js version and source paths
try {
  const pkg = JSON.parse(await get('https://cdn.jsdelivr.net/npm/@huggingface/transformers/package.json'));
  console.log('transformers version', pkg.version);
  const files = await get('https://data.jsdelivr.com/v1/package/npm/@huggingface/transformers@' + pkg.version + '/flat');
  const list = JSON.parse(files).files.map(f => f.name);
  console.log('src candidates', list.filter(n => /src\/(pipelines|utils\/image|models|processors|image_processors|base)/.test(n)).slice(0, 30).join('\n'));
} catch (e) { console.log('ERR', e.message); }
