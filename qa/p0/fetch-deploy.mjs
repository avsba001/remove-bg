const base='https://ade8b7d0.remove-bg-5my.pages.dev';
const html=await (await fetch(base+'/')).text();
const urls=[...new Set([...html.matchAll(/(?:src|href)="([^"]+\.js[^"]*)"/g)].map(m=>m[1]))];
const chunks={};
for(const u of urls){ try{ const r=await fetch(base+u); const t=await r.text(); chunks[u]=t; }catch(e){ console.log('ERR',u,e.message); } }
for(const [u,t] of Object.entries(chunks)){
  const hits=['huggingface','jsdelivr','cas-bridge','birefnet','BiRefNet','hf-mirror','staticimgly','onnxruntime','serviceWorker'].filter(k=>t.includes(k));
  if(hits.length) console.log('HIT', u, t.length, hits.join(','));
}
const pageUrl=Object.keys(chunks).find(u=>u.includes('app/page-'));
const pt=chunks[pageUrl]||'';
for(const re of [/huggingface[^"']*/g,/jsdelivr[^"']*/g,/cas-bridge[^"']*/g,/worker[^"']{0,80}/gi]){ const m=pt.match(re); if(m) console.log('PAGE',re, m.slice(0,10)); }
import fs from 'node:fs';
fs.mkdirSync('D:/Users/cc/Downloads/github/remove-bg/qa/p0/deploy',{recursive:true});
for(const [u,t] of Object.entries(chunks)){ fs.writeFileSync('D:/Users/cc/Downloads/github/remove-bg/qa/p0/deploy/'+u.split('/').pop(), t); }
console.log('chunks', urls.length);