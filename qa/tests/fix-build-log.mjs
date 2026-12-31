import fs from 'node:fs';
const b = fs.readFileSync('qa/logs/build.log');
let s = b.toString('utf8');
if (s.includes('\u0000')) s = s.replace(/\u0000/g, '');
s = s.replace(/^\uFEFF/, '');
fs.writeFileSync('qa/p1-evidence/build.log', s, 'utf8');
console.log(s.split('\n').slice(0, 8).join('\n'));
console.log('...');
console.log(s.split('\n').slice(-6).join('\n'));