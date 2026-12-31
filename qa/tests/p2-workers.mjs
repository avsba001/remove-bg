import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const CDP = 'http://127.0.0.1:9339';
async function workers() { const ts = await (await fetch(CDP + '/json/list')).json(); return ts.filter(t => t.type === 'worker').map(t => t.url.slice(0, 130)); }
const browser = await chromium.connectOverCDP(CDP);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
await page.goto('http://127.0.0.1:3100', { waitUntil: 'load', timeout: 60000 }); await page.waitForTimeout(1800);
const local = page.getByRole('button', { name: '本地 AI', exact: true }); for (let i=0;i<30;i++){ await local.click().catch(()=>{}); if ((await local.getAttribute('aria-pressed').catch(()=>null))==='true') break; await page.waitForTimeout(200); }
const sel = page.getByLabel('本地模型');
await sel.selectOption('modnet-portrait'); await page.locator('input[type=file]').setInputFiles('qa/model-research/images/portrait-pexels-5965592-w1600.jpg');
await page.waitForFunction(() => document.body.innerText.includes('下载结果'), null, { timeout: 120000, polling: 200 });
await page.waitForTimeout(500); console.log('AFTER_MODNET', JSON.stringify(await workers()));
await sel.selectOption('isnet-general'); await page.waitForFunction(() => document.body.innerText.includes('下载结果') && !document.body.innerText.includes('取消处理'), null, { timeout: 120000, polling: 200 }); await page.waitForTimeout(1200); console.log('AFTER_ISNET', JSON.stringify(await workers()));
await sel.selectOption('modnet-portrait'); await page.waitForTimeout(300); console.log('BACK_MODNET_0.3s', JSON.stringify(await workers())); await page.waitForTimeout(1200); console.log('BACK_MODNET_1.5s', JSON.stringify(await workers())); await page.waitForTimeout(3000); console.log('BACK_MODNET_4.5s', JSON.stringify(await workers()));
await page.getByRole('button', { name: '清除本地模型缓存' }).click(); await page.waitForTimeout(300); console.log('CLEAR_0.3s', JSON.stringify(await workers())); await page.waitForTimeout(1500); console.log('CLEAR_1.8s', JSON.stringify(await workers())); await page.waitForTimeout(4000); console.log('CLEAR_5.8s', JSON.stringify(await workers()));
console.log('PAGES', JSON.stringify((await (await fetch(CDP + '/json/list')).json()).filter(t => t.type === 'page').map(t => t.url)));
await page.waitForTimeout(62000); console.log('AFTER_68s', JSON.stringify(await workers()));
await context.close(); process.exit(0);