import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const CDP = process.env.CDP || 'http://127.0.0.1:9334';
const BASE = 'http://127.0.0.1:3100';
const resultsDir = path.resolve('qa/results');
const browser = await chromium.connectOverCDP(CDP);
const cdp = await browser.newBrowserCDPSession();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('onnxruntime')) consoleErrors.push(m.text().slice(0, 300)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loader = () => page.locator('p[aria-live="polite"]');
async function waitHydrated() {
  await page.waitForTimeout(1500);
  const b = page.getByRole('button', { name: 'BiRefNet Lite FP16' });
  for (let i = 0; i < 30; i++) {
    await b.click().catch(() => {});
    try { await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.getAttribute('aria-pressed') === 'true' && x.innerText.includes('BiRefNet')), { timeout: 1000 }); return; } catch {}
  }
  throw new Error('no hydration');
}
async function chooseFile(file) {
  const input = page.locator('input[type=file]');
  await input.waitFor({ state: 'attached', timeout: 30000 });
  await input.setInputFiles(path.resolve('qa/fixtures', file));
}
async function waitOutcome(timeout = 240000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    if (await page.getByRole('button', { name: '下载结果' }).isVisible().catch(() => false)) return 'success';
    if (await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false)) return 'failure';
    await sleep(100);
  }
  throw new Error('timeout waiting for outcome');
}
async function waitStage(label, timeout = 120000) {
  await page.waitForFunction((wanted) => document.querySelector('p[aria-live="polite"]')?.textContent?.includes(wanted), label, { timeout, polling: 50 });
}
async function readDiagnostics() {
  const d = page.locator('details').first();
  if ((await d.getAttribute('open')) === null) await d.locator('summary').click();
  return (await d.innerText()).replace(/\s+/g, ' ');
}
async function resetImage() {
  await page.getByRole('button', { name: '选择其他图片' }).click();
  await page.getByRole('button', { name: '选择图片' }).waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
}
async function download(tag) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: '下载结果' }).click()]);
  const out = path.join(resultsDir, tag + '.png');
  await dl.saveAs(out);
  return out;
}
async function workerTargets() {
  const { targetInfos } = await cdp.send('Target.getTargets');
  return targetInfos.filter((t) => t.type === 'worker').map((t) => ({ title: t.title, url: t.url.slice(0, 140), attached: t.attached }));
}
const report = { steps: [], cancels: [], workers: {}, consoleErrors: [] };
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await waitHydrated();
console.log('loaded, initial workers', JSON.stringify(await workerTargets()));

const cancelSteps = new Set([2, 5, 8]);
for (let i = 0; i < 10; i++) {
  const file = `stress-${String(i).padStart(2, '0')}.png`;
  const expectedWidth = 600 + i * 10;
  if (i > 0) await resetImage();
  if (cancelSteps.has(i)) {
    await chooseFile(file);
    await waitStage('推理');
    await page.getByRole('button', { name: '取消处理' }).click();
    await page.getByRole('button', { name: '选择图片' }).waitFor({ state: 'visible', timeout: 30000 });
    await sleep(300);
    const cancelError = await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false);
    const cancelResult = await page.getByRole('button', { name: '下载结果' }).isVisible().catch(() => false);
    report.cancels.push({ index: i, errorVisible: cancelError, resultVisible: cancelResult });
    console.log('cancel', i, JSON.stringify({ errorVisible: cancelError, resultVisible: cancelResult }));
    if (cancelError || cancelResult) throw new Error('cancel left stale UI at ' + i);
    await chooseFile(file);
  } else {
    await chooseFile(file);
  }
  const outcome = await waitOutcome();
  if (outcome !== 'success') throw new Error('run ' + i + ' failed');
  const diag = await readDiagnostics();
  const inputMatch = diag.includes(`输入尺寸 ${expectedWidth}×480`);
  const out = await download(`stress-${String(i).padStart(2, '0')}`);
  const workerReuse = diag.includes('Worker 复用');
  const sessionReuse = diag.includes('会话 复用');
  const expectedReuse = ![0, 2, 5, 8].includes(i);
  const workersNow = await workerTargets();
  const rec = { index: i, expectedWidth, inputMatch, out, workerReuse, sessionReuse, expectedReuse, workersNow, diag: diag.slice(0, 420) };
  report.steps.push(rec);
  console.log('step', i, JSON.stringify({ inputMatch, workerReuse, sessionReuse, expectedReuse, workers: workersNow.length, out: path.basename(out) }));
  if (!inputMatch) throw new Error('wrong input size at ' + i);
  if (workerReuse !== expectedReuse || sessionReuse !== expectedReuse) throw new Error('unexpected reuse at ' + i);
}
report.workers.afterRun = await workerTargets();
console.log('workers after run:', JSON.stringify(report.workers.afterRun));
console.log('waiting 65s for idle worker release...');
await sleep(65000);
report.workers.afterIdle = await workerTargets();
console.log('workers after idle:', JSON.stringify(report.workers.afterIdle));
report.consoleErrors = consoleErrors;
fs.writeFileSync(path.join(resultsDir, 'p1-stress-result.json'), JSON.stringify(report, null, 2));
await page.screenshot({ path: path.join(resultsDir, 'p1-stress-final.png'), fullPage: false });
console.log('STRESS_OK', JSON.stringify({ steps: report.steps.length, cancels: report.cancels.length, workersAfterRun: report.workers.afterRun.length, workersAfterIdle: report.workers.afterIdle.length, consoleErrors: consoleErrors.length }));
await context.close();
process.exit(0);