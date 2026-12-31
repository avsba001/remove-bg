import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const browser = await chromium.connectOverCDP(process.env.CDP || 'http://127.0.0.1:9334');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const birefnetRequests = [];
page.on('request', (req) => { const u = req.url(); if (/\/models\/|\/ort\/birefnet|huggingface\.co|hf-mirror|onnxruntime-web@1\.31\.1|\/onnx\/model_fp16/.test(u)) birefnetRequests.push(u); });
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 });
const imglyButton = page.getByRole('button', { name: 'IMG.LY', exact: true });
const biButton = page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true });
await page.waitForTimeout(1500);
for (let i = 0; i < 30; i++) {
  await biButton.click().catch(() => {});
  const biOn = await biButton.getAttribute('aria-pressed').catch(() => null);
  if (biOn !== 'true') { await sleep(200); continue; }
  await imglyButton.click().catch(() => {});
  await sleep(150);
  if ((await imglyButton.getAttribute('aria-pressed').catch(() => null)) === 'true') break;
  await sleep(200);
}
console.log('default engine pressed:', await imglyButton.getAttribute('aria-pressed'), 'bi pressed:', await biButton.getAttribute('aria-pressed'));
if ((await imglyButton.getAttribute('aria-pressed')) !== 'true') throw new Error('IMG.LY is not the default engine');
const input = page.locator('input[type=file]');
await input.waitFor({ state: 'attached', timeout: 30000 });
const t0 = Date.now();
await input.setInputFiles(path.resolve('qa/fixtures/sample-a.png'));
console.log('IMG.LY started');
await page.waitForFunction(() => { const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('下载结果')); const heading = [...document.querySelectorAll('h3')].find((h) => h.innerText.includes('处理失败')); return !!(btn || heading); }, null, { timeout: 240000, polling: 200 });
const imglyMs = Date.now() - t0;
const body = await page.locator('body').innerText();
console.log('IMG.LY outcome', JSON.stringify({ ms: imglyMs, failed: body.includes('处理失败'), birefnetRequestsBefore: birefnetRequests.length, consoleErrors: consoleErrors.length }));
if (body.includes('处理失败')) { console.log(body.slice(0, 600)); throw new Error('IMG.LY failed'); }
const [[dl], cacheBefore] = await Promise.all([
  Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]),
  page.evaluate(async () => await caches.keys()),
]);
const imglyOut = path.resolve('qa/results/p1-imgly.png');
await dl.saveAs(imglyOut);
console.log('IMG.LY downloaded', fs.statSync(imglyOut).size, 'bytes; caches before BiRefNet:', JSON.stringify(cacheBefore), '; birefnetRequests:', JSON.stringify(birefnetRequests));
if (birefnetRequests.length !== 0) throw new Error('BiRefNet assets were requested during IMG.LY-only run');
if (cacheBefore.length !== 0) throw new Error('BiRefNet cache exists before switching');

const t1 = Date.now();
await biButton.click();
await page.locator('p[aria-live="polite"]').waitFor({ state: 'visible', timeout: 10000 });
await page.waitForFunction(() => { const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('下载结果')); const heading = [...document.querySelectorAll('h3')].find((h) => h.innerText.includes('处理失败')); return !!(btn || heading); }, null, { timeout: 240000, polling: 200 });
const switchMs = Date.now() - t1;
const body2 = await page.locator('body').innerText();
if (body2.includes('处理失败')) { console.log(body2.slice(0, 800)); throw new Error('BiRefNet failed after switch'); }
const compareVisible = await page.getByRole('checkbox').isVisible().catch(() => false);
const diag = await page.locator('details').first().innerText();
const cacheAfter = await page.evaluate(async () => { const all = {}; for (const n of await caches.keys()) { const c = await caches.open(n); all[n] = (await c.keys()).map((k) => k.url.split('/__remove-bg-assets/')[1]); } return all; });
const state = { imglyMs, switchBiRefNetMs: switchMs, compareVisible, birefnetRequests: birefnetRequests.length, cachesAfter: cacheAfter, diag: diag.replace(/\s+/g, ' ').slice(0, 500) };
console.log('SWITCH_RESULT', JSON.stringify(state));
fs.writeFileSync('qa/results/p1-imgly-switch-result.json', JSON.stringify(state, null, 2));
await page.screenshot({ path: 'qa/results/p1-imgly-switch-final.png', fullPage: false });
if (!compareVisible) throw new Error('compare checkbox missing after both engines');
await context.close();
process.exit(0);