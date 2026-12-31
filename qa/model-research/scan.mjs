const base = 'https://hf-mirror.com/api/models';
async function get(url) {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'remove-bg-model-scan' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 800)); }
  }
}
const searches = ['BiRefNet_lite-ONNX', 'BiRefNet-ONNX', 'BiRefNet-portrait', 'RMBG-2.0', 'RMBG-1.4', 'MODNet', 'ISNet', 'isnet-general-use', 'BiRefNet'];
for (const q of searches) {
  try {
    const list = await get(`${base}?search=${encodeURIComponent(q)}&limit=8&full=true`);
    console.log('=== search', q);
    for (const m of list) {
      console.log(JSON.stringify({ id: m.id, license: m.cardData?.license ?? m.tags?.find((t) => t.startsWith('license:')), pipeline: m.pipeline_tag, downloads: m.downloads, likes: m.likes, gated: m.gated, tags: (m.tags || []).filter((t) => /onnx|license|base_model|transformers/.test(t)).slice(0, 6) }));
    }
  } catch (e) { console.log('ERR', q, e.message); }
}