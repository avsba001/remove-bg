const repos = ['onnx-community/BiRefNet_lite-ONNX','onnx-community/BiRefNet-ONNX','onnx-community/BiRefNet-portrait-ONNX','Xenova/modnet','x-Liola-x/isnet-general-use-onnx','Ko033/isnet-general-use-onnx','briaai/RMBG-2.0'];
async function get(url) { for (let i = 0; i < 3; i++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'remove-bg-model-scan' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 700)); } } }
for (const repo of repos) {
  console.log('=====', repo);
  try {
    const files = await get(`https://hf-mirror.com/api/models/${repo}/tree/main?recursive=true`);
    const onnx = files.filter((f) => f.type === 'file' && /onnx|safetensors|pytorch_model|bin$/.test(f.path));
    for (const f of onnx) console.log(' ', f.path, Number(f.size || 0).toLocaleString('en-US'));
  } catch (e) { console.log(' tree ERR', e.message); }
  for (const p of ['README.md', 'config.json', 'preprocessor_config.json']) {
    try { const r = await fetch(`https://hf-mirror.com/${repo}/raw/main/${p}`, { signal: AbortSignal.timeout(25000) }); if (!r.ok) { console.log(' ', p, 'HTTP', r.status); continue; } const t = await r.text(); if (p === 'README.md') { const ls = t.split('\n').filter((l) => /license|License|input|resolution|output|alpha|matte|1024|512|onnx|transformers|RMBG|commercial/i.test(l)).slice(0, 18); console.log(' README:', ls.join(' | ').slice(0, 1600)); } else console.log(' ', p, t.replace(/\s+/g,' ').slice(0, 500)); } catch (e) { console.log(' ', p, 'ERR', e.message); }
  }
}