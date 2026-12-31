import fs from 'node:fs';
const ev = JSON.parse(fs.readFileSync('qa/p0/p0-evidence.json','utf8'));
console.log('meta', JSON.stringify(ev.meta).slice(0,800));
for (const k of Object.keys(ev)) {
  if (['meta','notes'].includes(k)) continue;
  const v = ev[k];
  const s = JSON.stringify(v);
  console.log('==', k, 'len', s.length);
  if (k.startsWith('step') || k==='final') { console.log(s.slice(0,1500)); }
}
console.log('failures', JSON.stringify(ev.failures || [], null, 2).slice(0,2000));