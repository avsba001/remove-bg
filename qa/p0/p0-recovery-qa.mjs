import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('D:/Users/cc/Downloads/github/.tools/node_modules/playwright-core');
const OUT = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(OUT, 'screenshots');
const DOWNLOADS = path.join(OUT, 'downloads');
const IMG = path.resolve(OUT, '..', '..', 'public', 'og.png');
const PREVIEW = 'https://ade8b7d0.remove-bg-5my.pages.dev/';
const CDP = 'http://127.0.0.1:9333';
const T0 = Date.now(); const ISO0 = new Date(T0).toISOString();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const nowMs = () => Date.now() - T0;
const iso = () => new Date().toISOString();
const writeJson = (n, o) => fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2));
const timeline = []; const mark = (type, data = {}) => { const r = { ts: iso(), ms: nowMs(), type, ...data }; timeline.push(r); console.log('[' + String(r.ms).padStart(6) + 'ms] ' + type + (data.note ? ' - ' + data.note : '')); };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const parsePng = (b) => ({ valid: b.length > 33 && b.readUInt32BE(0) === 0x89504e47, width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] });

let browser; for (let i = 0; i < 10; i++) { try { browser = await chromium.connectOverCDP(CDP); break; } catch { await sleep(1000); } }
const version = browser.version();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, screen: { width: 1920, height: 1080 }, locale: 'zh-CN', acceptDownloads: true });
const page = await context.newPage();
try {
  const p0 = await context.newCDPSession(page); const ti = await p0.send('Target.getTargetInfo'); const bs = await browser.newBrowserCDPSession(); const w = await bs.send('Browser.getWindowForTarget', { targetId: ti.targetInfo.targetId });
  await bs.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { left: -3000, top: 20, width: 1460, height: 1000, windowState: 'normal' } });
  mark('window:offscreen', { windowId: w.windowId, bounds: (await bs.send('Browser.getWindowBounds', { windowId: w.windowId })).bounds }); await p0.detach().catch(()=>{}); await bs.detach().catch(()=>{});
} catch (e) { mark('window:move-failed', { error: String(e).slice(0, 200) }); }

const requests = []; const cdpNet = []; const consoleMsgs = []; const pageErrors = [];
page.on('request', r => { requests.push({ ts: iso(), ms: nowMs(), url: r.url(), resourceType: r.resourceType() }); });
page.on('requestfailed', r => { const rec = requests.filter(x => x.url === r.url() && x.failure === undefined).pop(); if (rec) { rec.failedMs = nowMs(); rec.failure = r.failure()?.errorText || null; } });
page.on('console', m => { if (m.type() === 'error') consoleMsgs.push({ ts: iso(), ms: nowMs(), type: m.type(), text: m.text().slice(0, 800), location: m.location() }); });
page.on('pageerror', e => pageErrors.push({ ts: iso(), ms: nowMs(), message: String(e).slice(0, 800) }));
let cdp = null; try { cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); cdp.on('Network.loadingFailed', p => { const rec = cdpNet.filter(x => x.requestId === p.requestId && x.errorText === undefined).pop(); if (rec) { rec.errorText = p.errorText; rec.blockedReason = p.blockedReason; rec.canceled = p.canceled; rec.failedMs = nowMs(); } }); cdp.on('Network.requestWillBeSent', p => { cdpNet.push({ ms: nowMs(), requestId: p.requestId, url: p.request.url, resourceType: p.type }); }); cdp.on('Network.responseReceived', p => { const rec = cdpNet.filter(x => x.requestId === p.requestId && x.status === undefined).pop(); if (rec) { rec.status = p.response.status; rec.mimeType = p.response.mimeType; } }); } catch (e) { mark('cdp:failed', { error: String(e) }); }

await page.goto(PREVIEW, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForLoadState('load', { timeout: 60000 }).catch(() => {});
await page.evaluate(() => {
  if (window.__p0) return;
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  window.__p0 = { events: [], autoCancel: false, autoCancelDone: null };
  const snap = () => { const btns = [...document.querySelectorAll('button')].map(b => norm(b.innerText)); const toasts = [...document.querySelectorAll('[data-sonner-toast]')].map(e => norm(e.innerText)).filter(Boolean); return { buttons: btns, pressed: norm(document.querySelector('button[aria-pressed="true"]')?.innerText), toasts, failureHeading: [...document.querySelectorAll('h3')].some(h => norm(h.innerText) === '处理失败'), spinner: norm(document.body.innerText).includes('移除背景中...'), uploader: !!document.querySelector('input[type=file]'), download: btns.includes('下载结果'), cancel: btns.includes('取消处理') }; };
  window.__p0.snap = snap;
  let lastKey = '';
  const record = (why) => { const s = snap(); const key = JSON.stringify(s); if (key === lastKey) return; lastKey = key; window.__p0.events.push({ wall: Date.now(), why, ...s }); };
  const obs = new MutationObserver(() => { record('mut'); if (window.__p0.autoCancel && !window.__p0.autoCancelDone) { const b = [...document.querySelectorAll('button')].find(x => norm(x.innerText) === '取消处理'); if (b) { window.__p0.autoCancelDone = { wall: Date.now() }; b.click(); } } });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed', 'disabled'] });
  document.addEventListener('click', (e) => { const b = e.target && e.target.closest ? e.target.closest('button') : null; if (b) window.__p0.events.push({ wall: Date.now(), why: 'click', clicked: norm(b.innerText) }); }, true);
  window.__p0.record = record; record('init');
});
const state = () => page.evaluate(() => { const norm = (s) => (s || '').replace(/\s+/g, ' ').trim(); const snap = window.__p0.snap(); return { ...snap, bodyText: norm(document.body.innerText).slice(0, 1500), labels: [...document.querySelectorAll('p')].map(p => norm(p.innerText)).filter(t => /下载|MB|左侧|处理失败/.test(t)), imgs: [...document.querySelectorAll('img')].map(i => ({ alt: i.alt, nw: i.naturalWidth, nh: i.naturalHeight, complete: i.complete })) }; });
const shot = async (name) => { await page.screenshot({ path: path.join(SHOTS, name), animations: 'disabled', timeout: 20000 }).catch(() => {}); mark('screenshot', { name }); };
const waitOutcome = async (engine, timeoutMs, graceMs = 0) => { const started = Date.now(); let st = null; while (Date.now() - started < timeoutMs) { st = await state().catch(() => null); if (st) { const loading = st.cancel || st.spinner; const labelOk = engine === 'imgly' ? st.labels.some(t => t.includes('右侧及下载 IMG.LY')) : st.labels.some(t => t.includes('右侧及下载 BiRefNet Lite FP16')); if (st.download && !loading && labelOk) return { kind: 'success', elapsedMs: Date.now() - started, state: st }; if (Date.now() - started >= graceMs && (st.toasts.length > 0 || st.failureHeading)) return { kind: 'failure', elapsedMs: Date.now() - started, state: st }; } await sleep(80); } return { kind: 'timeout', elapsedMs: Date.now() - started, state: st }; };
const waitToastsGone = async (timeoutMs = 15000) => { const started = Date.now(); while (Date.now() - started < timeoutMs) { const st = await state().catch(() => null); if (st && st.toasts.length === 0) return true; await sleep(200); } return false; };
const selectImg = async () => { const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.getByRole('button', { name: '选择图片', exact: true }).click()]); await fc.setFiles(IMG); mark('file:chosen'); };
const readDisplayed = () => page.evaluate(async () => { const img = document.querySelector('img[alt="处理后图片"]'); if (!img) return null; const r = await fetch(img.currentSrc || img.src); const b = await r.arrayBuffer(); const h = await crypto.subtle.digest('SHA-256', b); return { nw: img.naturalWidth, nh: img.naturalHeight, bytes: b.byteLength, sha: [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('') }; });
const downloadVerify = async (tag) => { const before = await readDisplayed(); let suggested = null, saved = null, err = null; try { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: '下载结果', exact: true }).click()]); suggested = dl.suggestedFilename(); saved = path.join(DOWNLOADS, tag + '-' + suggested.replace(/[^A-Za-z0-9._-]/g, '_')); await dl.saveAs(saved); err = await dl.failure(); } catch (e) { err = String(e); } const rec = { tag, suggested, saved: saved ? path.relative(OUT, saved) : null, error: err || null, displayed: before }; if (saved && fs.existsSync(saved)) { const b = fs.readFileSync(saved); rec.fileBytes = b.length; rec.fileSha = sha(b); rec.png = parsePng(b); rec.hashMatch = !!before && before.sha === rec.fileSha; rec.bytesMatch = !!before && before.bytes === rec.fileBytes; rec.dimsMatch = !!before && before.nw === rec.png.width && before.nh === rec.png.height; } return rec; };
const since = (ms) => requests.filter(r => r.ms >= ms);

mark('step:baseline');
const baselineStart = nowMs(); await selectImg(); const base = await waitOutcome('imgly', 300000); await sleep(300); const baseState = await state(); await shot('recovery-01-imgly-baseline.png'); const baseDl = base.kind === 'success' ? await downloadVerify('recovery-baseline') : null;
mark('baseline:done', { kind: base.kind, elapsedMs: base.elapsedMs, dlHash: baseDl?.hashMatch });

// failure #1
mark('failure1:start'); let f1Start = nowMs(); await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click(); const f1 = await waitOutcome('birefnet', 15000); await sleep(150); const f1State = await state(); await shot('recovery-02-birefnet-failure.png'); const toastedGone1 = await waitToastsGone(12000); mark('failure1:done', { kind: f1.kind, elapsedMs: f1.elapsedMs, toastsGone: toastedGone1, chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= f1Start).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason })) });

// switch back to IMG.LY -> cached result
mark('switchback:start'); const swStart = nowMs(); const reqIdx = requests.length; await page.getByRole('button', { name: 'IMG.LY', exact: true }).click(); const sw = await waitOutcome('imgly', 20000, 500); await sleep(300); const swState = await state(); await shot('recovery-03-switchback.png'); const swDl = sw.kind === 'success' ? await downloadVerify('recovery-switchback') : null; mark('switchback:done', { kind: sw.kind, elapsedMs: sw.elapsedMs, labels: swState.labels, requests: since(swStart).map(r => ({ url: r.url.slice(0, 90), status: r.status, failure: r.failure })), dlHash: swDl?.hashMatch });

// retry BiRefNet -> failure #2, wait toasts gone
mark('failure2:start'); f1Start = nowMs(); await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click(); const f2 = await waitOutcome('birefnet', 15000); await sleep(150); await shot('recovery-04-retry-failure.png'); const gone2 = await waitToastsGone(12000); mark('failure2:done', { kind: f2.kind, elapsedMs: f2.elapsedMs, toastsGone: gone2, chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= f1Start).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason })) });

// reset + reselect under BiRefNet -> failure #3
mark('reselect:start'); const rsStart = nowMs(); await page.getByRole('button', { name: '选择其他图片', exact: true }).click(); await sleep(500); const upState = await state(); await shot('recovery-05-uploader.png'); await selectImg(); const rs = await waitOutcome('birefnet', 15000); await sleep(150); const rsState = await state(); await shot('recovery-06-reselect-failure.png'); const gone3 = await waitToastsGone(12000); mark('reselect:done', { kind: rs.kind, elapsedMs: rs.elapsedMs, uploader: upState.uploader, toastsGone: gone3, chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= rsStart).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason })) });

// click IMG.LY from failure state -> should process current image and succeed
mark('recover2:start'); const reStart = nowMs(); await page.getByRole('button', { name: 'IMG.LY', exact: true }).click(); const re = await waitOutcome('imgly', 300000, 500); await sleep(400); const reState = await state(); await shot('recovery-07-imgly-success.png'); const reDl = re.kind === 'success' ? await downloadVerify('recovery-imgly-again') : null; mark('recover2:done', { kind: re.kind, elapsedMs: re.elapsedMs, labels: reState.labels, toasts: reState.toasts, requestsSince: since(reStart).filter(r => /staticimgly|672|huggingface|jsdelivr/.test(r.url)).map(r => ({ ms: r.ms, url: r.url.slice(0, 90), status: r.status, failure: r.failure })), dlHash: reDl?.hashMatch });

// cancel test
mark('cancel:start'); await page.evaluate(() => { if (window.__p0) { window.__p0.autoCancel = true; window.__p0.autoCancelDone = null; } }); const cStart = nowMs(); const beforeC = await page.evaluate(() => window.__p0.events.length); await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click(); await sleep(2500); const cAuto = await page.evaluate(() => ({ autoCancel: window.__p0.autoCancel, autoCancelDone: window.__p0.autoCancelDone, events: window.__p0.events.slice(0) })); const cState = await state(); await shot('recovery-08-cancel.png'); await page.evaluate(() => { window.__p0.autoCancel = false; }); const cEvents = cAuto.events.filter(e => e.wall >= (cAuto.autoCancelDone?.wall ?? Date.now()) - 100 || (e.why === 'click' && e.clicked === 'BiRefNet Lite FP16'));
mark('cancel:done', { autoCancelDone: cAuto.autoCancelDone, state: { labels: cState.labels, pressed: cState.pressed, toasts: cState.toasts, download: cState.download }, events: cAuto.events.slice(-8), chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= cStart).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason, canceled: r.canceled })) });

const finalState = await state();
const out = {
  meta: { scriptStart: ISO0, scriptEnd: iso(), durationMs: nowMs(), preview: PREVIEW, browserVersion: version, node: process.version, note: 'Focused recovery test (v3 main run kept in p0-evidence.json). Wait helper ignores stale toasts via explicit waitToastsGone + success-first + grace; each BiRefNet failure waited for toast dismissal before next action.' },
  baseline: { outcome: base.kind, elapsedMs: base.elapsedMs, state: { labels: baseState.labels, download: baseState.download }, download: baseDl },
  failure1: { outcome: f1.kind, elapsedMs: f1.elapsedMs, state: { labels: f1State.labels, toasts: f1State.toasts, buttons: f1State.buttons }, toastsGone: toastedGone1, chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= 0).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason })) },
  switchback: { outcome: sw.kind, elapsedMs: sw.elapsedMs, state: { labels: swState.labels, download: swState.download, toasts: swState.toasts }, requests: since(swStart), download: swDl },
  retry: { outcome: f2.kind, elapsedMs: f2.elapsedMs, toastsGone: gone2 },
  reselect: { outcome: rs.kind, elapsedMs: rs.elapsedMs, uploaderVisible: upState.uploader, labels: rsState.labels, toastsGone: gone3 },
  recover_imgly: { outcome: re.kind, elapsedMs: re.elapsedMs, state: { labels: reState.labels, download: reState.download, toasts: reState.toasts }, requests: since(reStart), download: reDl },
  cancel: { autoCancelDone: cAuto.autoCancelDone, state: { labels: cState.labels, pressed: cState.pressed, toasts: cState.toasts, download: cState.download }, lastEvents: cAuto.events.slice(-8), chunk: cdpNet.filter(r => /\/672\./.test(r.url) && r.ms >= cStart).map(r => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason, canceled: r.canceled })) },
  final: { labels: finalState.labels, pressed: finalState.pressed, download: finalState.download, toasts: finalState.toasts },
  consoleErrors: consoleMsgs, pageErrors, cdpNet: cdpNet.filter(r => /672|huggingface|jsdelivr|hf-mirror/.test(r.url)),
};
writeJson('recovery-evidence.json', out); writeJson('recovery-requests.json', requests); writeJson('recovery-timeline.json', timeline);
console.log('\n=== RECOVERY SUMMARY ==='); console.log(JSON.stringify(out, null, 2));
await page.close().catch(() => {}); await context.close().catch(() => {}); console.log('DONE'); process.exit(0);
