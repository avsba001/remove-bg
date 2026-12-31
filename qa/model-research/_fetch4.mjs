
const UA = { 'user-agent': 'x' };
async function get(url) { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
const flat = JSON.parse(await get('https://data.jsdelivr.com/v1/package/npm/@huggingface/transformers@4.4.0/flat'));
const list = flat.files.map(f => f.name);
console.log(list.filter(n => /modnet|matting|background|pipelines|image_processors_utils|image_utils|utils\/image/.test(n)).join('\n'));
for (const [name, u] of [
  ['models.js', 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/src/models.js'],
  ['pipelines.js', 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/src/pipelines.js'],
  ['image_processors_utils.js', 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/src/image_processors_utils.js'],
  ['image_utils.js', 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/src/utils/image.js'],
]) {
  try { const t = await get(u); console.log('===', name, t.length); 
    const lines = t.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/MODNet|Modnet|modnet|background-removal|BackgroundRemoval|size_divisibility|shortest_edge|do_pad|ImageMatting/.test(lines[i])) console.log((i+1) + ': ' + lines[i].slice(0, 200));
    }
  } catch (e) { console.log('FAIL', name, e.message); }
}
