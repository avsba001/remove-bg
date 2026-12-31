const out = { at: new Date().toISOString(), notes: 'Direct Node fetch; headers as served by CDN/dev server. Browser error for chunk 672 was net::ERR_BLOCKED_BY_RESPONSE with blockedReason coep-frame-resource-needs-coep-header.' };
const pick = (r) => { const h = r.headers; return { status: r.status, url: r.url, 'content-type': h.get('content-type'), 'content-length': h.get('content-length'), 'cross-origin-embedder-policy': h.get('cross-origin-embedder-policy'), 'cross-origin-opener-policy': h.get('cross-origin-opener-policy'), 'cross-origin-resource-policy': h.get('cross-origin-resource-policy'), 'access-control-allow-origin': h.get('access-control-allow-origin'), 'cache-control': h.get('cache-control'), server: h.get('server'), 'cf-ray': h.get('cf-ray') }; };
const urls = {
  preview_html: 'https://ade8b7d0.remove-bg-5my.pages.dev/',
  preview_worker_chunk_672: 'https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js',
  preview_ort_bundle_654: 'https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/9eb58d66.44efb8a92e708dea.js',
  preview_page_chunk: 'https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/app/page-b406ba26998e30d2.js',
  local_next_html: 'http://127.0.0.1:3100/',
  local_next_static_js: 'http://127.0.0.1:3100/_next/static/chunks/webpack.js?v=1798691304982'
};
out.responses = {};
for (const [k, u] of Object.entries(urls)) { try { const r = await fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(20000) }); const body = k.includes('html') ? (await r.text()).slice(0, 200) : undefined; out.responses[k] = { ...pick(r), bodyPrefix: body }; } catch (e) { out.responses[k] = { error: e.name + ': ' + e.message }; } }
const local = await fetch('http://127.0.0.1:3100/', { cache: 'no-store' }).then(r => r.text()).catch(() => '');
out.local_static_js_note = 'local chunk URL taken from previous run HTML';
console.log(JSON.stringify(out, null, 2));
