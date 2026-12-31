import { chromium } from '../../../.tools/node_modules/playwright-core/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const cdp = await browser.newBrowserCDPSession();
const { targetInfos } = await cdp.send('Target.getTargets');
for (const t of targetInfos.filter((x) => x.type === 'worker' || x.type === 'page')) console.log(t.type, '|', t.title, '|', t.url.slice(0, 140));
process.exit(0);