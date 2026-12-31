import fs from 'node:fs';
for (const f of ['qa/prototype/results/browser-ort-new-1.31.1.json','qa/prototype/results/browser-ort-new-1.30.0.json']) {
  const j = JSON.parse(fs.readFileSync(f,'utf8'));
  console.log('=====', f);
  for (const s of j.scenarios) {
    const r = s.result;
    for (const k of ['gpuStats','workerStats','output','compare','consoleStats']) console.log(k, JSON.stringify(r[k], null, 2).slice(0, 2000));
    console.log('session', JSON.stringify(r.session).slice(0, 500));
    console.log('timings', JSON.stringify(r.timings));
    const errs = (s.console || []).filter(c => /error|WGSL|validation/i.test(JSON.stringify(c)));
    console.log('console error count', errs.length, JSON.stringify(errs.slice(0,3)).slice(0,1000));
  }
}