import fs from 'node:fs';
const files = ['qa/p0/deploy/page-b406ba26998e30d2.js','qa/p0/deploy/webpack-f82bad7562196fdb.js','qa/p0/deploy/worker-672.js'];
for (const f of files) {
  const txt = fs.readFileSync(f,'utf8');
  console.log('===', f, txt.length);
  for (const needle of ['new Worker','birefnet','672','worker','static/media']) {
    let i = txt.indexOf(needle); let c = 0;
    while (i !== -1 && c < 3) { console.log('[' + needle + ']', txt.slice(Math.max(0,i-220), i+260).replace(/\s+/g,' ')); i = txt.indexOf(needle, i + needle.length); c++; }
  }
}