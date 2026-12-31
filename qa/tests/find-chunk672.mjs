import fs from 'node:fs';
import path from 'node:path';
const dir = 'qa/p0/deploy';
function walk(d){let out=[];for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())out=out.concat(walk(p));else out.push(p)}return out}
const files = fs.existsSync(dir)?walk(dir):[];
console.log('files', files.length);
for (const f of files) {
  const s = fs.statSync(f);
  if (!/\.(js|html)$/.test(f)) continue;
  const txt = fs.readFileSync(f,'utf8');
  if (txt.includes('672.')) {
    console.log('---', f, s.size);
    let i = 0; let c = 0;
    while ((i = txt.indexOf('672.', i)) !== -1 && c < 6) { console.log(txt.slice(Math.max(0,i-280), i+160).replace(/\s+/g,' ')); i += 4; c++; }
  }
}