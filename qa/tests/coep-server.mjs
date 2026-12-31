import http from 'node:http';
const html = `<!doctype html><meta charset=utf-8><title>COEP worker test</title>
<body><pre id=out>running...</pre><script>
const variants = ['plain','coep','corp','coep-corp'];
window.__results = [];
(async () => {
  for (const v of variants) {
    const result = await new Promise((resolve) => {
      const w = new Worker('/worker-' + v + '.js');
      const timer = setTimeout(() => { w.terminate(); resolve({v, ok:false, err:'timeout'}); }, 4000);
      w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve({v, ok:true, msg:e.data}); };
      w.onerror = (e) => { clearTimeout(timer); resolve({v, ok:false, err:String(e.message || e.type)}); };
    });
    window.__results.push(result);
    document.getElementById('out').textContent = JSON.stringify(window.__results);
  }
})();
</script>`;
const worker = `self.postMessage('worker-ok');`;
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cache-control': 'no-store' });
    res.end(html);
    return;
  }
  if (req.url?.startsWith('/worker-') && req.url.endsWith('.js')) {
    const variant = req.url.slice('/worker-'.length, -'.js'.length);
    const headers = { 'content-type': 'application/javascript', 'cache-control': 'no-store' };
    if (variant.includes('coep')) headers['cross-origin-embedder-policy'] = 'require-corp';
    if (variant.includes('corp')) headers['cross-origin-resource-policy'] = 'same-origin';
    res.writeHead(200, headers);
    res.end(worker);
    return;
  }
  res.writeHead(404); res.end('not found');
});
server.listen(4180, '127.0.0.1', () => console.log('coep test server on 4180'));