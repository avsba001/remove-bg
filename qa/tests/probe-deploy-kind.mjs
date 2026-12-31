for (const p of ['/api/definitely-missing-remove-bg', '/']) {
  for (let i=0;i<3;i++) { try {
    const headers = p === '/' ? { RSC: '1' } : {};
    const r = await fetch('https://ade8b7d0.remove-bg-5my.pages.dev' + p, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    console.log('===', p, 'RSC' + (p==='/'?'1':''), r.status, r.headers.get('content-type'));
    for (const k of ['server','cf-ray','x-powered-by','x-nextjs-cache','x-nextjs-prerender','x-opennext','x-vercel-id','cache-control','access-control-allow-origin','cross-origin-embedder-policy']) { const v=r.headers.get(k); if (v) console.log(' ', k+':', v); }
    const t = await r.text(); console.log('  body', t.slice(0,200).replace(/\s+/g,' ')); break;
  } catch(e) { console.log('ERR try', i, p, e.message); await new Promise(r=>setTimeout(r,1000)); } }
}