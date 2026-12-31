// Browser-side harness: runs one worker scenario and resolves with its result.
// Exposed on window for Playwright: window.runInWorker(config, timeoutMs).
export async function runInWorker(config, timeoutMs = 300000) {
  return new Promise((resolve) => {
    const logs = [];
    let settled = false;
    const worker = new Worker('/worker.mjs', { type: 'module', name: 'qa-ort-worker' });
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { worker.terminate(); } catch {}
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, error: { name: 'TimeoutError', message: 'scenario exceeded ' + timeoutMs + 'ms' }, logs }), timeoutMs);
    worker.onmessage = (e) => {
      const m = e.data;
      if (m && m.type === 'log') { logs.push({ t: Math.round(performance.now()), stage: m.stage, data: m.data }); }
      else if (m && m.type === 'result') { finish({ ...m.result, logs }); }
    };
    worker.onerror = (e) => {
      finish({ ok: false, error: { name: 'WorkerError', message: e.message || 'worker failed to load', filename: e.filename, lineno: e.lineno }, logs });
    };
    worker.onmessageerror = () => finish({ ok: false, error: { name: 'MessageError', message: 'worker message could not be deserialized' }, logs });
    worker.postMessage(config);
  });
}

export async function runFromPage(config, timeoutMs = 300000) {
  const r = await runInWorker(config, timeoutMs);
  const el = document.getElementById('out');
  if (el) el.textContent = JSON.stringify(r, null, 2);
  return r;
}

window.runInWorker = runInWorker;
window.runFromPage = runFromPage;

if (document.getElementById('run-default')) {
  document.getElementById('run-default').addEventListener('click', () => {
    runFromPage({ name: 'default', wasmPathsMode: 'blob', cacheName: 'qa-birefnet-v1', cacheMode: 'cache-first', ep: 'auto', numThreads: 'auto', runInference: true });
  });
}
