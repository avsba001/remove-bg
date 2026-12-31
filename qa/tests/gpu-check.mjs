import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:3100', { waitUntil: 'domcontentloaded' });
const info = await page.evaluate(async () => {
  const out = { ua: navigator.userAgent, coi: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, gpu: 'gpu' in navigator, hc: navigator.hardwareConcurrency };
  if (navigator.gpu) { try { const a = await navigator.gpu.requestAdapter(); out.adapter = !!a; out.adapterInfo = a ? { vendor: a.info?.vendor, architecture: a.info?.architecture, device: a.info?.device, description: a.info?.description } : null; } catch (e) { out.adapterError = String(e); } }
  return out;
});
console.log(JSON.stringify(info, null, 2));
await ctx.close();
await browser.close();