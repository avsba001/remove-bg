import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9336');
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on('console', m => console.log('console', m.type(), m.text().slice(0,400)));
await page.goto('http://127.0.0.1:3100', { waitUntil: 'domcontentloaded' });
const tests = await page.evaluate(async () => {
  const base = 'https://hf-mirror.com/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx';
  const out = [];
  for (const [label, url, opts] of [
    ['range', base, { headers: { Range: 'bytes=0-1023' } }],
    ['plain', base, {}],
    ['download', base + '?download=true', { headers: { Range: 'bytes=0-1023' } }],
    ['mirror-direct-cas', 'https://cas-bridge.xethub.hf.co/xet-bridge-us/6ada3af1050b13239f343ab1/5570d990f701e61ddd86c0cbe2afd8d77152819858d9c569cce8e7e15d89f95e', { headers: { Range: 'bytes=0-1023' } }],
  ]) {
    try {
      const r = await fetch(url, { mode: 'cors', cache: 'no-store', ...opts, signal: AbortSignal.timeout(25000) });
      const text = await r.text();
      out.push({ label, ok: r.ok, status: r.status, type: r.type, url: r.url, len: text.length, sample: text.slice(0, 40) });
    } catch (e) { out.push({ label, error: String(e) }); }
  }
  return out;
});
console.log(JSON.stringify(tests, null, 2));
await ctx.close();
process.exit(0);