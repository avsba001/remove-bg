import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import path from 'node:path';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
let fail = true;
await context.route('**/models/birefnet-lite-512-fp16/**', async (route) => {
  const url = route.request().url();
  if (fail && url.includes('part-000')) { fail = false; console.log('ROUTE abort', url.split('/').pop()); return route.abort('failed').catch(() => {}); }
  console.log('ROUTE continue', url.split('/').pop());
  try { await route.continue(); console.log('ROUTE continued', url.split('/').pop()); } catch (e) { console.log('ROUTE continue err', e.message); }
});
await context.route('**/onnx/model_fp16.onnx', (route) => { console.log('ROUTE abort HF'); return route.abort('failed').catch(() => {}); });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('onnxruntime')) console.log('CONSOLE', m.text().slice(0, 300)); });
page.on('requestfailed', (r) => { if (r.url().includes('/models/') || r.url().includes('onnx')) console.log('REQFAILED', r.url().split('/').pop(), r.failure()?.errorText); });
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load' });
await page.waitForTimeout(1500);
const btn = page.getByRole('button', { name: 'BiRefNet Lite FP16' });
for (let i = 0; i < 20; i++) { await btn.click().catch(() => {}); try { await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.getAttribute('aria-pressed') === 'true' && b.innerText.includes('BiRefNet')), { timeout: 1000 }); break; } catch {} }
const input = page.locator('input[type=file]');
await input.waitFor({ state: 'attached' });
await input.setInputFiles(path.resolve('qa/fixtures/stress-00.png'));
await page.waitForFunction(() => document.body.innerText.includes('处理失败') || document.body.innerText.includes('下载结果'), null, { timeout: 60000 });
console.log('AFTER FIRST:', (await page.locator('body').innerText()).slice(0, 500).replace(/\n/g, ' | '));
console.log('DETAILS before retry:', (await page.locator('details').allInnerTexts()).map(t => t.slice(0,300)));
await page.getByRole('button', { name: '重试', exact: true }).click();
console.log('clicked retry, loader count', await page.locator('p[aria-live="polite"]').count());
await page.waitForFunction(() => document.body.innerText.includes('处理失败') || document.body.innerText.includes('下载结果'), null, { timeout: 60000 });
await page.waitForTimeout(1000);
console.log('AFTER RETRY:', (await page.locator('body').innerText()).slice(0, 1200).replace(/\n/g, ' | '));
console.log('DETAILS after retry:', (await page.locator('details').allInnerTexts()).map(t => t.replace(/\s+/g,' ').slice(0,600)));
await context.close();
process.exit(0);