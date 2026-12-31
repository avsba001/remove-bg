import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs'; import path from 'node:path';
const CDP = process.env.CDP || 'http://127.0.0.1:9337';
const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors = []; const reqs = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && /WGSL|validation|Invalid Compute|Invalid Command|Failed to fetch/.test(t)) errors.push(t.slice(0,200)); });
page.on('request', r => { if (/\/models\/|\/ort\/|jsdelivr|unpkg|huggingface/.test(r.url())) reqs.push(r.url()); });
async function chooseLocal() { const b = page.getByRole('button', { name: '本地 AI', exact: true }); for (let i=0;i<30;i++){ await b.click().catch(()=>{}); if ((await b.getAttribute('aria-pressed').catch(()=>null))==='true') break; await page.waitForTimeout(200); } }
async function run(id, image, out) {
  await page.getByLabel('本地模型').selectOption(id);
  await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
  const t0 = Date.now(); await page.locator('input[type=file]').setInputFiles(image);
  await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), null, { timeout: 300000, polling: 250 });
  const body = await page.locator('body').innerText(); console.log('MODEL', id, 'elapsed', Date.now()-t0, 'failed', body.includes('处理失败')); if (body.includes('处理失败')) { console.log(body.slice(0,800)); return; }
  const d = page.locator('details'); if ((await d.first().getAttribute('open')) === null) await d.first().locator('summary').click(); console.log('DIAG', (await d.first().innerText()).replace(/\s+/g,' '));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]); await dl.saveAs('qa/results/' + out); console.log('SAVED', out, fs.statSync('qa/results/' + out).size);
}
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 }); await page.waitForTimeout(1800); await chooseLocal();
await run('modnet-portrait', 'qa/model-research/images/portrait-pexels-5965592-w1600.jpg', 'p2-wasm-modnet.png');
await page.getByRole('button', { name: '选择其他图片' }).click(); await page.waitForTimeout(400);
await run('birefnet-lite-2k', 'qa/fixtures/sample-a.png', 'p2-wasm-2k-small.png');
console.log('REQS', reqs.length, 'external', reqs.filter(u => !u.includes('127.0.0.1:3100'))); console.log('ERRORS', errors.length, errors.slice(0,4));
await context.close(); process.exit(0);