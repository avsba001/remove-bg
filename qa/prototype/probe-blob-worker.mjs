import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
const r = await page.evaluate(async () => {
  const code2 = "let r; try { r = { meta: import.meta.url, resolved: new URL('y.wasm', import.meta.url).href }; } catch (e) { r = { meta: import.meta.url, err: String(e) }; } postMessage(r);";
  const outerCode = [
    "let inner; try { inner = new URL('x.wasm', import.meta.url).href; } catch (e) { inner = 'THROW ' + e.name + ': ' + e.message; }",
    "const code2 = " + JSON.stringify(code2) + ";",
    "const nested = await new Promise((resolve) => { const w2 = new Worker(URL.createObjectURL(new Blob([code2], { type: 'text/javascript' })), { type: 'module', name: 'nested-test' }); w2.onmessage = (e) => resolve(e.data); w2.onerror = (e) => resolve({ workerError: e.message || 'error' }); });",
    "postMessage({ meta: import.meta.url, selfName: self.name, resolved: inner, nested });"
  ].join('\n');
  return await new Promise((resolve) => {
    const w = new Worker(URL.createObjectURL(new Blob([outerCode], { type: 'text/javascript' })), { type: 'module', name: 'outer-test' });
    w.onmessage = (e) => resolve(e.data);
    w.onerror = (e) => resolve({ workerError: e.message || 'error', filename: e.filename });
  });
});
console.log(JSON.stringify(r, null, 2));
await ctx.close();
process.exit(0);
