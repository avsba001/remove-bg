const urls = [
  'https://ade8b7d0.remove-bg-5my.pages.dev/',
  'https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js',
  'https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/654.' + '',
  'http://127.0.0.1:3100/',
];
for (const u of urls) {
  if (u.endsWith('654.')) continue;
  try { const r = await fetch(u, { redirect: 'manual' });
    console.log('===', u, r.status);
    for (const k of ['content-type','content-length','cross-origin-opener-policy','cross-origin-embedder-policy','cross-origin-resource-policy','access-control-allow-origin','cache-control','server','cf-cache-status']) console.log(' ', k + ':', r.headers.get(k));
    if (u.endsWith('.js')) { const t = await r.text(); console.log('  bodyLen', t.length, 'start', t.slice(0, 120)); }
  } catch(e) { console.log('ERR', u, e.message); }
}