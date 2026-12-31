import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs'; import path from 'node:path';
const browser = await chromium.connectOverCDP(process.env.CDP || 'http://127.0.0.1:9339');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
page.on('console', m => { const t = m.text(); if (t.includes('[local-model-debug]')) console.log('DEBUG', t.slice(0, 900)); });
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1800);
const local = page.getByRole('button', { name: '本地 AI', exact: true });
for (let i=0;i<30;i++){ await local.click().catch(()=>{}); if ((await local.getAttribute('aria-pressed').catch(()=>null))==='true') break; await page.waitForTimeout(200); }
await page.getByLabel('本地模型').selectOption('birefnet-lite-2k');
const image = path.resolve('qa/model-research/images/general-16x9-3200.jpg');
async function run(tag) {
  await page.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 });
  const t0 = Date.now(); await page.locator('input[type=file]').setInputFiles(image);
  await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), null, { timeout: 300000, polling: 250 });
  const body = await page.locator('body').innerText(); if (body.includes('处理失败')) throw new Error('failed run ' + tag + ': ' + body.slice(0,500));
  await page.locator('details summary').click(); console.log('RUN', tag, 'elapsed', Date.now()-t0, (await page.locator('details').first().innerText()).replace(/\s+/g,' '));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载结果' }).click()]);
  await dl.saveAs('qa/results/p2-2k-run' + tag + '.png');
}
await run('1');
await page.getByRole('button', { name: '选择其他图片' }).click();
await page.waitForTimeout(500);
await run('2');
await context.close(); process.exit(0);