import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs'; import path from 'node:path';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9339');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/constant_folding|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1800);
console.log('default', await page.getByRole('button', { name: 'IMG.LY', exact: true }).getAttribute('aria-pressed'), await page.getByRole('button', { name: '本地 AI', exact: true }).getAttribute('aria-pressed'));
const local = page.getByRole('button', { name: '本地 AI', exact: true });
for (let i = 0; i < 30; i++) { await local.click().catch(() => {}); if ((await local.getAttribute('aria-pressed').catch(() => null)) === 'true') break; await page.waitForTimeout(200); }
console.log('local pressed', await local.getAttribute('aria-pressed'));
const select = page.getByLabel('本地模型');
console.log('options', await select.locator('option').allTextContents());
await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
await page.locator('input[type=file]').setInputFiles(path.resolve('qa/fixtures/sample-a.png'));
const t0 = Date.now();
await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), null, { timeout: 240000, polling: 200 });
const body = await page.locator('body').innerText();
console.log('done ms', Date.now() - t0, 'failed', body.includes('处理失败'));
if (body.includes('处理失败')) { console.log(body.slice(0, 1000)); } else { const d = page.locator('details'); await d.first().locator('summary').click(); console.log((await d.first().innerText()).replace(/\s+/g, ' ')); const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]); await dl.saveAs('qa/results/p2-512.png'); console.log('saved', fs.statSync('qa/results/p2-512.png').size); }
console.log('cache', await page.evaluate(async () => { const out = {}; for (const n of await caches.keys()) { const c = await caches.open(n); out[n] = (await c.keys()).map(k => k.url.split('/__remove-bg-assets/')[1]); } return out; }));
console.log('errors', errors.slice(0, 5));
await page.screenshot({ path: 'qa/results/p2-512.png.screen.png', fullPage: false });
await context.close(); process.exit(0);