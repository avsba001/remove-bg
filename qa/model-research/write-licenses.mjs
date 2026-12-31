import fs from 'node:fs'; import path from 'node:path';
const out = path.resolve('public/licenses'); fs.mkdirSync(out, { recursive: true });
for (const [repo, name] of [['ZHKKKe/MODNet','Apache-2.0.txt'], ['xuebinqin/DIS','Apache-2.0.txt'], ['ZhengPeng7/BiRefNet','MIT.txt']]) {
  const r = await fetch('https://api.github.com/repos/' + repo + '/license', { headers: { 'User-Agent': 'remove-bg-license' }, signal: AbortSignal.timeout(20000) }); const j = await r.json(); if (!j.content) throw new Error(repo + ': ' + JSON.stringify(j)); const text = Buffer.from(j.content, 'base64').toString('utf8'); fs.writeFileSync(path.join(out, name), text); console.log(repo, '->', name, text.length);
}