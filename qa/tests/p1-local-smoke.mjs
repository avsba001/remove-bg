import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const localAssets = process.env.REAL_NETWORK !== '1';
const modelPath = path.resolve('../.cache/model_fp16.onnx');
const fixtureA = path.resolve('qa/fixtures/sample-a.png');
const fixtureB = path.resolve('qa/fixtures/sample-b.png');
const resultsDir = path.resolve('qa/results');
fs.mkdirSync(resultsDir, { recursive: true });

const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const hits = { model: 0, runtime: 0 };
if (localAssets) {
  await context.route('**/onnx/model_fp16.onnx', async (route) => {
    hits.model++;
    await route.fulfill({ path: modelPath, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
  });
  await context.route(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const file = path.resolve('node_modules/onnxruntime-web-birefnet/dist', name);
    hits.runtime++;
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'missing' });
    await route.fulfill({ path: file, contentType: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
  });
}
const page = await context.newPage();
const events = [];
const stages = [];
page.on('console', (m) => { if (['error','warning'].includes(m.type())) events.push(`console.${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => events.push('pageerror: ' + e.message));
page.on('requestfailed', (r) => events.push('requestfailed: ' + r.url() + ' ' + (r.failure()?.errorText || '')));
page.on('response', (r) => { if (r.status() >= 400) events.push(`http ${r.status()}: ${r.url()}`); });

const state = async (label) => {
  const text = await page.locator('body').innerText();
  const progress = await page.locator('[aria-live="polite"]').allInnerTexts().catch(() => []);
  const bar = await page.locator('[role=progressbar]').getAttribute('aria-valuenow').catch(() => null);
  stages.push({ label, progress: progress.join(' | '), bar });
  return text;
};
async function waitDone(timeout = 180000) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < timeout) {
    const text = await page.locator('body').innerText();
    const loader = await page.locator('[aria-live="polite"]').allInnerTexts().catch(() => []);
    const detail = await page.locator('.mt-2.w-full.max-w-sm').allInnerTexts().catch(() => []);
    const cur = (loader.join('|') + ' ' + detail.join('|')).replace(/\s+/g, ' ').trim();
    if (cur && cur !== last) { last = cur; console.log('  progress:', cur.slice(0, 160)); }
    if (text.includes('下载结果') || text.includes('处理失败')) return text;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('timeout waiting for result');
}
async function diagnosticsText() {
  const details = page.locator('details');
  if (!(await details.count())) return null;
  await details.first().locator('summary').click();
  return (await details.first().innerText()).replace(/\s+/g, ' ');
}
async function cacheState() {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const out = {};
    for (const name of names) {
      const c = await caches.open(name);
      const keys = await c.keys();
      out[name] = [];
      for (const k of keys) {
        const res = await c.match(k);
        out[name].push({ url: k.url, bytes: res ? (await res.arrayBuffer()).byteLength : 0 });
      }
    }
    return out;
  });
}
async function runFile(file, tag) {
  const input = page.locator('input[type=file]');
  await input.waitFor({ state: 'attached', timeout: 30000 });
  const t0 = Date.now();
  await input.setInputFiles(file);
  const body = await waitDone();
  const elapsed = Date.now() - t0;
  console.log(`[${tag}] done in ${elapsed}ms, failed=${body.includes('处理失败')}`);
  if (body.includes('处理失败')) {
    console.log(body.slice(0, 1200));
    return { ok: false, elapsed };
  }
  const diag = await diagnosticsText();
  console.log(`[${tag}] diagnostics: ${diag}`);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.getByRole('button', { name: '下载结果' }).click(),
  ]);
  const out = path.join(resultsDir, `${tag}.png`);
  await download.saveAs(out);
  console.log(`[${tag}] saved ${out} (${fs.statSync(out).size} bytes)`);
  return { ok: true, elapsed, diag, out };
}

async function chooseBiRefNet() {
  const button = page.getByRole('button', { name: 'BiRefNet Lite FP16' });
  for (let i = 0; i < 30; i++) {
    await button.click().catch(() => {});
    try {
      await page.waitForFunction(() => document.body.innerText.includes('首次约下载'), { timeout: 1000 });
      return;
    } catch {}
  }
  throw new Error('BiRefNet button did not become interactive');
}

await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.getByRole('button', { name: 'BiRefNet Lite FP16' }).waitFor({ timeout: 30000 });
await chooseBiRefNet();
console.log('loaded; asset hits before selection:', JSON.stringify(hits));
const first = await runFile(fixtureA, 'p1-local-a');
console.log('asset hits after first:', JSON.stringify(hits));
console.log('cache after first:', JSON.stringify(await cacheState()));
if (!first.ok) { console.log('EVENTS', events); await page.screenshot({ path: path.join(resultsDir, 'p1-local-fail.png'), fullPage: true }); await context.close(); process.exit(1); }

await page.getByRole('button', { name: '选择其他图片' }).click();
await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
const second = await runFile(fixtureB, 'p1-local-b');
console.log('asset hits after second:', JSON.stringify(hits));

await page.reload({ waitUntil: 'load', timeout: 60000 });
await chooseBiRefNet();
const third = await runFile(fixtureA, 'p1-local-reload-a');
console.log('asset hits after reload:', JSON.stringify(hits));

console.log('cache before clear:', JSON.stringify(await cacheState()));
await page.getByRole('button', { name: '清除模型缓存' }).click();
await page.waitForTimeout(500);
console.log('cache after clear:', JSON.stringify(await cacheState()));
console.log('events count:', events.length);
console.log('events sample:', JSON.stringify(events.slice(0, 8), null, 2));
await page.screenshot({ path: path.join(resultsDir, 'p1-local-final.png'), fullPage: true });
await context.close();
process.exit(0);
