import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const CDP = process.env.CDP || 'http://127.0.0.1:9334';
const BASE = 'http://127.0.0.1:3100';
const resultsDir = path.resolve('qa/results');
fs.mkdirSync(resultsDir, { recursive: true });
const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
let failModelOnce = true;
let delayModel = false;
let delayedAborted = 0;
await context.route('**/models/birefnet-lite-512-fp16/**', async (route) => {
  const url = route.request().url();
  if (failModelOnce && url.includes('model_fp16.part-000.bin')) {
    failModelOnce = false;
    return route.abort('failed').catch(() => {});
  }
  if (delayModel) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return route.continue().catch(() => { delayedAborted++; });
  }
  return route.continue().catch(() => {});
});
await context.route('**/onnx/model_fp16.onnx', (route) => route.abort('failed').catch(() => {}));
const page = await context.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('onnxruntime')) consoleErrors.push(m.text().slice(0, 300)); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bodyText = () => page.locator('body').innerText();
const loader = () => page.locator('p[aria-live="polite"]');
async function waitHydrated() {
  await page.waitForTimeout(1500);
  const button = page.getByRole('button', { name: 'BiRefNet Lite FP16' });
  for (let i = 0; i < 30; i++) {
    await button.click().catch(() => {});
    try {
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-pressed') === 'true' && b.innerText.includes('BiRefNet')), { timeout: 1000 });
      return;
    } catch {}
  }
  throw new Error('page did not hydrate');
}
async function chooseFile(file) {
  const input = page.locator('input[type=file]');
  await input.waitFor({ state: 'attached', timeout: 30000 });
  await input.setInputFiles(path.resolve('qa/fixtures', file));
}
async function waitOutcome(timeout = 180000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await page.getByRole('button', { name: '下载结果' }).isVisible().catch(() => false)) return 'success';
    if (await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false)) return 'failure';
    await sleep(120);
  }
  throw new Error('timeout waiting for outcome');
}
async function waitStage(label, timeout = 90000) {
  await page.waitForFunction((wanted) => document.querySelector('p[aria-live="polite"]')?.textContent?.includes(wanted), label, { timeout, polling: 50 });
}
async function diagnostics() {
  const details = page.locator('details');
  if (!(await details.count())) return '';
  if ((await details.first().getAttribute('open')) === null) await details.first().locator('summary').click();
  return (await details.first().innerText()).replace(/\s+/g, ' ');
}
async function resetImage() {
  await page.getByRole('button', { name: '选择其他图片' }).click();
  await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
}
async function download(tag) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: '下载结果' }).click()]);
  const out = path.join(resultsDir, tag + '.png');
  await dl.saveAs(out);
  return out;
}
async function cacheSummary() {
  return page.evaluate(async () => {
    const out = {};
    for (const name of await caches.keys()) {
      const c = await caches.open(name);
      out[name] = (await c.keys()).map((k) => k.url.split('/__remove-bg-assets/')[1]);
    }
    return out;
  });
}
const report = { steps: [] };
function step(name, data) { report.steps.push({ name, ...data }); console.log('STEP', name, JSON.stringify(data)); }

await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await waitHydrated();
console.log('loaded');

// 1. First run fails on a model chunk, then succeeds after Retry.
await chooseFile('sample-a.png');
const firstOutcome = await waitOutcome();
const failureBody = await bodyText();
const failureDiagnostics = await diagnostics();
const failureVisible = await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false);
await page.screenshot({ path: path.join(resultsDir, 'p1-flows-failure.png'), fullPage: false });
step('download-failure', {
  outcome: firstOutcome,
  hasFailureTitle: failureVisible,
  hasDownloadStage: failureBody.includes('失败阶段：下载模型与运行库'),
  hasRetry: failureBody.includes('重试'),
  hasDiagnostics: failureDiagnostics.includes('失败阶段'),
  diagnostics: failureDiagnostics.slice(0, 500),
});
if (firstOutcome !== 'failure' || !failureVisible || !failureBody.includes('失败阶段：下载模型与运行库') || !failureBody.includes('重试')) throw new Error('failure UI incomplete');
if (!failureDiagnostics.includes('失败阶段')) throw new Error('failure diagnostics missing');

await page.getByRole('button', { name: '重试', exact: true }).click();
await loader().waitFor({ state: 'visible', timeout: 10000 });
const retryOutcome = await waitOutcome();
const retryDiagnostics = await diagnostics();
const retryCache = await cacheSummary();
step('retry-success', {
  outcome: retryOutcome,
  cache: retryCache,
  hasRuntimeHit: retryDiagnostics.includes('运行库命中'),
  hasModelMiss: retryDiagnostics.includes('模型未命中'),
  diagnostics: retryDiagnostics.slice(0, 600),
});
if (retryOutcome !== 'success') throw new Error('retry did not succeed');
await download('p1-flows-retry');

// 2. Cancel during inference: resets to uploader, next run works.
await resetImage();
await chooseFile('stress-00.png');
await waitStage('推理');
await page.getByRole('button', { name: '取消处理' }).click();
await page.getByRole('button', { name: '选择图片' }).waitFor({ state: 'visible', timeout: 30000 });
await sleep(300);
const afterCancelInference = await bodyText();
const cancelInferenceError = await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false);
const cancelInferenceResult = await page.getByRole('button', { name: '下载结果' }).isVisible().catch(() => false);
step('cancel-inference', {
  uploaderVisible: afterCancelInference.includes('选择图片'),
  showsError: cancelInferenceError,
  showsResult: cancelInferenceResult,
});
if (cancelInferenceError || cancelInferenceResult) throw new Error('cancel inference left stale UI');
await chooseFile('stress-01.png');
const afterCancelOutcome = await waitOutcome();
const afterCancelDiagnostics = await diagnostics();
step('recover-after-cancel', { outcome: afterCancelOutcome, diagnostics: afterCancelDiagnostics.slice(0, 500) });
if (afterCancelOutcome !== 'success') throw new Error('recovery after cancel failed');
await download('p1-flows-after-cancel');

// 3. Clear cache, delay model chunks, cancel during download, then finish.
await page.getByRole('button', { name: '清除模型缓存' }).click();
await page.waitForFunction(async () => { for (const n of await caches.keys()) { if (n.startsWith('remove-bg-birefnet-')) return false; } return true; }, null, { timeout: 15000 });
const cacheAfterClear = await cacheSummary();
await resetImage();
delayModel = true;
await chooseFile('stress-02.png');
await page.waitForFunction(() => document.body.innerText.includes('BiRefNet 模型 · 站点静态资源'), null, { timeout: 60000, polling: 50 });
await page.getByRole('button', { name: '取消处理' }).click();
delayModel = false;
await page.getByRole('button', { name: '选择图片' }).waitFor({ state: 'visible', timeout: 30000 });
await sleep(600);
const cacheAfterCancelDownload = await cacheSummary();
const afterCancelDownloadBody = await bodyText();
const cancelDownloadError = await page.getByRole('heading', { name: '处理失败' }).isVisible().catch(() => false);
step('cancel-download', {
  cacheAfterClear,
  cacheAfterCancelDownload,
  uploaderVisible: afterCancelDownloadBody.includes('选择图片'),
  showsError: cancelDownloadError,
  delayedAborted,
});
if (JSON.stringify(cacheAfterCancelDownload).includes('model/')) throw new Error('partial model was cached after cancel');
if (cancelDownloadError) throw new Error('cancel download left error UI');
await chooseFile('stress-03.png');
const afterDownloadCancelOutcome = await waitOutcome();
const afterDownloadCancelDiagnostics = await diagnostics();
const cacheAfterRecovery = await cacheSummary();
step('recover-after-download-cancel', { outcome: afterDownloadCancelOutcome, cache: cacheAfterRecovery, diagnostics: afterDownloadCancelDiagnostics.slice(0, 600) });
if (afterDownloadCancelOutcome !== 'success') throw new Error('recovery after download cancel failed');
await download('p1-flows-after-download-cancel');

report.consoleErrors = consoleErrors;
fs.writeFileSync(path.join(resultsDir, 'p1-flows-result.json'), JSON.stringify(report, null, 2));
await page.screenshot({ path: path.join(resultsDir, 'p1-flows-final.png'), fullPage: false });
console.log('FLOWS_OK', JSON.stringify({ steps: report.steps.length, consoleErrors: consoleErrors.length }));
await context.close();
process.exit(0);
