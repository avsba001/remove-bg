// Print a compact summary of one or more run-tests result JSON files.
import fs from 'node:fs';
const files = process.argv.slice(2);
for (const f of files) {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  console.log('##### ' + f + '  (cdp ' + j.cdp + ', plan ' + j.plan + ')');
  for (const c of j.cases) {
    console.log('=== ' + c.id + '  ep=' + c.ep + ' target=' + (c.target && (c.target.width + 'x' + c.target.height)));
    if (c.skipped) { console.log('  SKIPPED', c.reason); continue; }
    if (!c.ok) { console.log('  FAIL phase=' + c.phase, JSON.stringify(c.error || c.session || c.compareResult && c.compareResult.error || {}).slice(0, 900)); continue; }
    console.log('  env: ort=' + c.env.ortVersion + ' coi=' + c.env.crossOriginIsolated + ' threads=' + c.env.wasmThreadsEffective + ' gpu=' + (c.env.gpu && c.env.gpu.adapter ? c.env.gpu.adapter.vendor + '/' + c.env.gpu.adapter.architecture : 'none') + ' initMs=' + Math.round(c.initMs));
    console.log('  session[' + c.ep + ']: inputNames=' + JSON.stringify(c.session.inputNames) + ' outputNames=' + JSON.stringify(c.session.outputNames) + ' inputs=' + JSON.stringify((c.session.inputMetadata || []).map(x => [x.name, x.type, x.shape])) + ' outputs=' + JSON.stringify((c.session.outputMetadata || []).map(x => [x.name, x.type, x.shape])) + ' fetchMs=' + Math.round(c.session.fetchMs) + ' createMs=' + Math.round(c.session.createMs));
    console.log('  runs: ' + c.runs.map(r => r.ok ? Math.round(r.ms) + 'ms' + (r.dims ? ' ' + r.dims.join('x') : '') : 'ERR').join(' | ') + '   wallTotal=' + Math.round(c.totalMs || c.wallTimeMs) + 'ms');
    console.log('  raw: min=' + c.rawStats.min.toFixed(4) + ' max=' + c.rawStats.max.toFixed(4) + ' mean=' + c.rawStats.mean.toFixed(4) + ' std=' + c.rawStats.std.toFixed(4) + ' lt0=' + c.rawStats.lt0 + ' gt1=' + c.rawStats.gt1 + ' essentially01=' + c.rawStats.essentially01 + ' q=' + JSON.stringify(c.rawStats.quantiles));
    for (const [k, v] of Object.entries(c.alphas || {})) {
      console.log('  alpha[' + k + ']: ' + v.applied + '  outMean=' + v.outStats.mean.toFixed(4) + ' cov>0.5=' + v.outStats.coverage_gt_0_5.toFixed(4) + ' soft=' + v.outStats.soft_fraction.toFixed(4) + ' | resizedMean=' + v.resizedStats.mean.toFixed(4) + ' cov=' + v.resizedStats.coverage_gt_0_5.toFixed(4) + ' soft=' + v.resizedStats.soft_fraction.toFixed(4));
    }
    if (c.compareResult) {
      const cr = c.compareResult;
      if (cr.ok && cr.raw) {
        console.log('  compare[' + cr.ep + ']: createMs=' + Math.round(cr.session.createMs) + ' runs=' + cr.runs.map(r => r.ok ? Math.round(r.ms) + 'ms' : 'ERR').join('|') + ' raw meanAbs=' + cr.raw.meanAbsDiff.toFixed(5) + ' maxAbs=' + cr.raw.maxAbsDiff.toFixed(4) + (cr.alpha ? ' alpha meanAbs=' + cr.alpha.meanAbsDiff.toFixed(5) + ' maxAbs=' + cr.alpha.maxAbsDiff.toFixed(4) + ' ep2 raw min/max/mean=' + cr.alpha.ep2RawStats.min.toFixed(3) + '/' + cr.alpha.ep2RawStats.max.toFixed(3) + '/' + cr.alpha.ep2RawStats.mean.toFixed(3) : ''));
      } else {
        console.log('  compare[' + cr.ep + '] FAILED: ' + JSON.stringify(cr.error || cr.session || cr.runs || {}).slice(0, 800));
      }
    }
    console.log('  saved: ' + (c.saved || []).map(s => s.serverPath.replace(/^.*results\\/, '') + '(' + s.bytes + ')').join(', '));
    if (c.consoleEvents && c.consoleEvents.length) console.log('  console: ' + JSON.stringify(c.consoleEvents.slice(0, 6)).slice(0, 900));
    if (c.pageErrors && c.pageErrors.length) console.log('  pageErrors: ' + JSON.stringify(c.pageErrors.slice(0, 3)).slice(0, 600));
  }
}
