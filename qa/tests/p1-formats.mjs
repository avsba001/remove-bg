import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const browser = await chromium.connectOverCDP(process.env.CDP || 'http://127.0.0.1:9334');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const resultsDir = path.resolve('qa/results');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitOutcome(timeout = 120000) { const t = Date.now(); while (Date.now() - t < timeout) { if (await page.getByRole('button', { name: '下载结果' }).isVisible().catch(() => false)) return 'success'; if (await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false)) return 'failure'; await sleep(120); } throw new Error('timeout'); }
async function waitHydrated() { await page.waitForTimeout(1500); const b = page.getByRole('button', { name: 'BiRefNet Lite FP16' }); for (let i = 0; i < 30; i++) { await b.click().catch(() => {}); try { await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.getAttribute('aria-pressed') === 'true' && x.innerText.includes('BiRefNet')), { timeout: 1000 }); return; } catch {} } throw new Error('no hydration'); }
async function readDiagnostics() { const d = page.locator('details').first(); if ((await d.getAttribute('open')) === null) await d.locator('summary').click(); return (await d.innerText()).replace(/\s+/g, ' '); }
async function runFixture(file, tag) {
  await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
  await page.locator('input[type=file]').setInputFiles(path.resolve('qa/fixtures', file));
  const outcome = await waitOutcome();
  if (outcome !== 'success') { console.log(tag, 'FAILED', (await page.locator('body').innerText()).slice(0, 600)); throw new Error(tag + ' failed'); }
  const diag = await readDiagnostics();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]);
  const out = path.join(resultsDir, tag + '.png');
  await dl.saveAs(out);
  console.log(tag, JSON.stringify({ out, diag: diag.slice(0, 450) }));
  return { out, diag };
}
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 });
await waitHydrated();
const orientation = await runFixture('orientation.jpg', 'p1-orientation');
await page.getByRole('button', { name: '选择其他图片' }).click();
const transparent = await runFixture('transparent.png', 'p1-transparent');
const report = { orientation: { input420x640: orientation.diag.includes('420×640'), diag: orientation.diag }, transparent: { input640x480: transparent.diag.includes('640×480'), diag: transparent.diag } };
fs.writeFileSync(path.join(resultsDir, 'p1-formats-result.json'), JSON.stringify(report, null, 2));
console.log('FORMATS_DONE', JSON.stringify(report.orientation.input420x640), JSON.stringify(report.transparent.input640x480));
await page.screenshot({ path: path.join(resultsDir, 'p1-formats-transparent.png'), fullPage: false });
await context.close();
process.exit(0);