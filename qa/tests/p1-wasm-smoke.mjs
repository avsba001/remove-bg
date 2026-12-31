import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const CDP = process.env.CDP || 'http://127.0.0.1:9336';
const BASE = 'http://127.0.0.1:3100';
const mode = process.env.MODE || 'wasm';
const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
if (mode === 'wasm') {
  await context.addInitScript(() => { try { delete Navigator.prototype.gpu; } catch {} });
} else if (mode === 'fallback') {
  await context.addInitScript(() => { try { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }); } catch {} });
}
const modelPath = path.resolve('../.cache/model_fp16.onnx');
const hits = { model: 0, runtime: 0 };
await context.route('**/onnx/model_fp16.onnx', async (route) => { hits.model++; await route.fulfill({ path: modelPath, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } }); });
await context.route(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/, async (route) => {
  const name = new URL(route.request().url()).pathname.split('/').pop();
  const file = path.resolve('node_modules/onnxruntime-web-birefnet/dist', name);
  hits.runtime++;
  await route.fulfill({ path: file, contentType: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
});
const page = await context.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 300)); });
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
console.log('loaded');
await page.waitForTimeout(1500);
const button = page.getByRole('button', { name: 'BiRefNet Lite FP16' });
for (let i = 0; i < 30; i++) { await button.click().catch(() => {}); try { await page.waitForFunction(() => document.body.innerText.includes('首次约下载'), { timeout: 1000 }); break; } catch {} }
console.log('engine chosen');
const input = page.locator('input[type=file]');
await input.waitFor({ state: 'attached', timeout: 30000 });
console.log('input attached, count', await input.count());
await input.setInputFiles(path.resolve('qa/fixtures/sample-a.png'));
console.log('file set');
const t0 = Date.now();
await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), { timeout: 240000 });
const elapsed = Date.now() - t0;
const body = await page.locator('body').innerText();
console.log('mode', mode, 'done', elapsed, 'ms', 'failed', body.includes('处理失败'));
if (body.includes('处理失败')) { console.log(body.slice(0, 1000)); console.log(errors); await context.close(); process.exit(1); }
const details = page.locator('details');
await details.first().locator('summary').click();
console.log((await details.first().innerText()).replace(/\s+/g, ' '));
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]);
const out = path.resolve(`qa/results/p1-${mode}-a.png`);
await download.saveAs(out);
console.log('saved', out, fs.statSync(out).size);
console.log('asset hits', JSON.stringify(hits));
console.log('errors', JSON.stringify(errors.slice(0, 6), null, 2));
await page.screenshot({ path: path.resolve(`qa/results/p1-${mode}.png`), fullPage: false });
await context.close();
process.exit(0);
