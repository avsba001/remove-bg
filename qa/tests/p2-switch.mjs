import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs'; import path from 'node:path';
const CDP = process.env.CDP || 'http://127.0.0.1:9339';
const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors = []; const localReqs = [];
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !/constant_folding|VerifyEachNode|CleanUnused|Failed to load resource/.test(t)) errors.push(t.slice(0,200)); });
page.on('request', r => { const u = r.url(); if (/\/models\/|\/ort\/|jsdelivr|unpkg\.com|huggingface\.co|hf-mirror/.test(u)) localReqs.push(u); });
async function workerTargets() { try { const ts = await (await fetch(CDP + '/json/list')).json(); return ts.filter(t => t.type === 'worker' && /_next\/static\/chunks/.test(t.url)).length; } catch { return -1; } }
async function diag() { const d = page.locator('details'); if (!(await d.count())) return '(none)'; if ((await d.first().getAttribute('open')) === null) await d.first().locator('summary').click(); return (await d.first().innerText()).replace(/\s+/g, ' '); }
async function waitDone(timeout=180000) { await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), null, { timeout, polling: 200 }); }
async function download(name) { const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]); const p = path.resolve('qa/results/' + name); await dl.saveAs(p); return fs.statSync(p).size; }
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1800);
console.log('DEFAULT', JSON.stringify({ imgly: await page.getByRole('button', { name: 'IMG.LY', exact: true }).getAttribute('aria-pressed'), local: await page.getByRole('button', { name: '本地 AI', exact: true }).getAttribute('aria-pressed'), select: await page.getByLabel('本地模型').count(), localRequests: localReqs.length }));
const localBtn = page.getByRole('button', { name: '本地 AI', exact: true });
for (let i=0;i<30;i++){ await localBtn.click().catch(()=>{}); if ((await localBtn.getAttribute('aria-pressed').catch(()=>null))==='true') break; await page.waitForTimeout(200); }
await page.waitForTimeout(1200);
console.log('LOCAL_NO_FILE', JSON.stringify({ localRequests: localReqs.length, workers: await workerTargets() }));
const select = page.getByLabel('本地模型');
await select.selectOption('birefnet-lite-512');
await page.locator('input[type=file]').setInputFiles('qa/fixtures/sample-a.png');
await waitDone(); console.log('RUN 512', await diag()); console.log('DL 512 bytes', await download('p2-switch-512.png'));
// Cancel a 2K task on the same image, then verify the previous 512 result returns.
await select.selectOption('birefnet-lite-2k');
await page.getByRole('button', { name: '取消处理' }).waitFor({ state: 'visible', timeout: 10000 });
await page.getByRole('button', { name: '取消处理' }).click();
await page.waitForTimeout(600);
const afterCancel = await page.locator('body').innerText();
console.log('CANCEL_RESTORE', JSON.stringify({ model: await select.inputValue(), hasResult: afterCancel.includes('下载结果'), hasLoader: afterCancel.includes('取消处理'), failure: afterCancel.includes('处理失败'), workers: await workerTargets() }));
console.log('CANCEL_DIAG', await diag());
// Now let 2K finish on the small image (expected bucket 1024x704).
await select.selectOption('birefnet-lite-2k');
await waitDone(); const d2k = await diag(); console.log('RUN 2K small', d2k); console.log('DL 2K bytes', await download('p2-switch-2k-small.png'));
await select.selectOption('birefnet-lite-512'); await page.waitForTimeout(900);
const backText = await page.locator('body').innerText();
console.log('BACK_512_INSTANT', JSON.stringify({ loading: backText.includes('取消处理'), hasResult: backText.includes('下载结果'), workers: await workerTargets() }));
// IS-Net on the same small image.
await select.selectOption('isnet-general'); await waitDone(); console.log('RUN ISNET', await diag()); console.log('DL ISNET bytes', await download('p2-switch-isnet.png'));
// MODNet on the same small image.
await select.selectOption('modnet-portrait'); await waitDone(); console.log('RUN MODNET', await diag()); console.log('DL MODNET bytes', await download('p2-switch-modnet.png'));
console.log('CACHE', JSON.stringify(await page.evaluate(async () => { const out = {}; for (const n of await caches.keys()) { const c = await caches.open(n); out[n] = (await c.keys()).map(k => k.url.split('/__remove-bg-assets/')[1]); } return out; })));
await page.getByRole('button', { name: '清除本地模型缓存' }).click(); await page.waitForTimeout(700);
console.log('AFTER_CLEAR', JSON.stringify({ caches: await page.evaluate(() => caches.keys()), resultStillVisible: (await page.locator('body').innerText()).includes('下载结果'), workers: await workerTargets() }));
console.log('REQUESTS', JSON.stringify({ count: localReqs.length, kinds: [...new Set(localReqs.map(u => u.includes('/models/') ? 'models' : u.includes('/ort/') ? 'ort' : new URL(u).host))], external: localReqs.filter(u => !u.includes('127.0.0.1:3100')) }));
console.log('ERRORS', errors.length, errors.slice(0, 6));
await page.screenshot({ path: 'qa/results/p2-switch-final.png', fullPage: false });
await context.close(); process.exit(0);