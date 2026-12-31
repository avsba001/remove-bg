import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9339');
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const t0 = Date.now(); const mark = (n) => console.log('MARK', n, Date.now() - t0);
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 }); await page.waitForTimeout(1800);
const local = page.getByRole('button', { name: '本地 AI', exact: true }); for (let i=0;i<30;i++){ await local.click().catch(()=>{}); if ((await local.getAttribute('aria-pressed').catch(()=>null))==='true') break; await page.waitForTimeout(200); }
await page.getByLabel('本地模型').selectOption('birefnet-lite-2k'); mark('model-selected');
await page.locator('input[type=file]').setInputFiles('qa/model-research/images/general-16x9-3200.jpg'); mark('file-set');
await page.waitForFunction(() => document.body.innerText.includes('下载结果') || document.body.innerText.includes('处理失败'), null, { timeout: 180000, polling: 250 }); mark('result');
await page.waitForTimeout(8000); mark('idle-8s');
await context.close(); process.exit(0);