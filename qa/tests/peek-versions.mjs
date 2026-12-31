import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync('qa/prototype/results/ort-versions.json','utf8'));
for (const v of j.versions) {
  console.log('===', v.version);
  console.log('files', v.files.map(f => `${f.name} ${f.bytes} ${f.sha256}`).join('\n'));
}