import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP(process.env.CDP || 'http://127.0.0.1:9336');
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on('console', m => console.log('console', m.type(), m.text()));
await page.goto('http://127.0.0.1:4180/', { waitUntil: 'load' });
await page.waitForFunction(() => window.__results && window.__results.length === 4, { timeout: 30000 });
console.log(JSON.stringify(await page.evaluate(() => ({ coi: crossOriginIsolated, results: window.__results })), null, 2));
await ctx.close();