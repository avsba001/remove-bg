
import fs from 'node:fs';
const META = 'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/meta';
for (const f of ['dis_general_use.py', 'birefnet_general_lite.py']) {
  const u = 'https://cdn.jsdelivr.net/gh/danielgatis/rembg@main/rembg/sessions/' + f;
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const t = await r.text();
    fs.writeFileSync(META + '/rembg-' + f, t);
    console.log('=== rembg/' + f + ' ===\n' + t.slice(0, 3200));
  } catch (e) { console.log('FAIL', f, e.message); }
}
