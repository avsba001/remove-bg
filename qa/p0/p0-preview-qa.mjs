import { createRequire } from 'node:module';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('D:/Users/cc/Downloads/github/.tools/node_modules/playwright-core');

const OUT = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(OUT, 'screenshots');
const DOWNLOADS = path.join(OUT, 'downloads');
const IMG = path.resolve(OUT, '..', '..', 'public', 'og.png');
const PREVIEW = process.env.P0_URL || 'https://ade8b7d0.remove-bg-5my.pages.dev/';
const PREVIEW_HOST = new URL(PREVIEW).host;
const CDP = process.env.P0_CDP || 'http://127.0.0.1:9333';
const MODEL_URL = 'https://huggingface.co/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx';
const MIRROR_URL = 'https://hf-mirror.com/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx';
const WASM_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/ort-wasm-simd-threaded.jsep.wasm';
const T0 = Date.now();
const ISO0 = new Date(T0).toISOString();
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(DOWNLOADS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = () => new Date().toISOString();
const nowMs = () => Date.now() - T0;
const writeJson = (name, obj) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 2));
const timeline = [];
function mark(type, data = {}) { const rec = { ts: iso(), ms: nowMs(), type, ...data }; timeline.push(rec); console.log('[' + String(rec.ms).padStart(6) + 'ms] ' + type + (data.note ? ' - ' + data.note : '')); return rec; }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function parsePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return { valid: false };
  return { valid: true, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], colorTypeName: { 0: 'gray', 2: 'rgb', 3: 'palette', 4: 'gray+alpha', 6: 'rgba' }[buf[25]] || String(buf[25]), interlace: buf[28] };
}
const ogBuf = fs.readFileSync(IMG);
const ogPng = parsePng(ogBuf);
mark('meta', { scriptStart: ISO0, preview: PREVIEW, cdp: CDP, image: IMG, imageBytes: ogBuf.length, imagePng: ogPng, imageSha256: sha256(ogBuf), node: process.version, platform: process.platform });

// ---------- connect (never launches/kills Chrome) ----------
let browser;
for (let i = 0; i < 10; i++) { try { browser = await chromium.connectOverCDP(CDP); break; } catch (e) { if (i === 9) throw e; await sleep(1000); } }
const browserVersion = browser.version();
mark('connect:done', { browserVersion });
let context; let contextMode;
try { context = await browser.newContext({ viewport: { width: 1440, height: 900 }, screen: { width: 1920, height: 1080 }, locale: 'zh-CN', acceptDownloads: true }); contextMode = 'newContext'; }
catch (e) { mark('newContext:failed', { error: String(e) }); context = browser.contexts()[0]; contextMode = 'defaultContext'; }
const page = await context.newPage();
mark('page:created', { contextMode, pagesInContext: context.pages().length });
let movedWindow = null;
try {
  const pcdp0 = await context.newCDPSession(page);
  const ti = await pcdp0.send('Target.getTargetInfo');
  const bs = await browser.newBrowserCDPSession();
  const w = await bs.send('Browser.getWindowForTarget', { targetId: ti.targetInfo.targetId });
  await bs.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { left: -3000, top: 20, width: 1460, height: 1000, windowState: 'normal' } });
  const after = await bs.send('Browser.getWindowBounds', { windowId: w.windowId });
  movedWindow = { windowId: w.windowId, before: w.bounds, after: after.bounds };
  mark('window:moved-offscreen', movedWindow);
  await pcdp0.detach().catch(() => {});
  await bs.detach().catch(() => {});
} catch (e) { mark('window:move-failed', { error: String(e).slice(0, 300) }); }

// ---------- capture helpers ----------
const requests = []; const pwByReq = new Map(); const cdpNet = [];
const consoleMsgs = []; const pageErrors = []; const dialogs = [];
page.on('request', (r) => { const rec = { ts: iso(), ms: nowMs(), url: r.url(), method: r.method(), resourceType: r.resourceType(), isNavigation: r.isNavigationRequest() }; requests.push(rec); pwByReq.set(r, rec); });
page.on('response', (r) => { const rec = pwByReq.get(r.request()); if (!rec) return; rec.status = r.status(); rec.statusText = r.statusText(); rec.responseMs = nowMs(); const h = r.headers(); rec.contentType = h['content-type']; rec.contentLength = h['content-length'] || null; rec.cacheControl = h['cache-control'] || null; rec.fromServiceWorker = r.fromServiceWorker(); });
page.on('requestfinished', (r) => { const rec = pwByReq.get(r); if (rec) rec.finishedMs = nowMs(); });
page.on('requestfailed', (r) => { const rec = pwByReq.get(r); if (rec) { rec.failedMs = nowMs(); rec.failure = r.failure()?.errorText || null; } });
page.on('console', (m) => { consoleMsgs.push({ ts: iso(), ms: nowMs(), type: m.type(), text: m.text().slice(0, 2000), location: m.location() }); });
page.on('pageerror', (e) => { pageErrors.push({ ts: iso(), ms: nowMs(), message: String(e).slice(0, 2000), stack: e.stack?.slice(0, 2000) }); });
page.on('dialog', async (d) => { dialogs.push({ ts: iso(), ms: nowMs(), type: d.type(), message: d.message() }); await d.dismiss().catch(() => {}); });
let cdp = null;
try {
  cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 });
  const cdpCur = new Map();
  cdp.on('Network.requestWillBeSent', (p) => {
    const prev = cdpCur.get(p.requestId);
    if (p.redirectResponse && prev) { prev.redirect = { status: p.redirectResponse.status, statusText: p.redirectResponse.statusText, to: p.request.url, atMs: nowMs(), headers: p.redirectResponse.headers }; }
    if (p.redirectResponse) cdpNet.push({ ts: iso(), ms: nowMs(), requestId: p.requestId + '#redirect', url: p.redirectResponse.url, resourceType: p.type, status: p.redirectResponse.status, statusText: p.redirectResponse.statusText, redirectedTo: p.request.url, responseMs: nowMs(), headers: p.redirectResponse.headers });
    const rec = { ts: iso(), ms: nowMs(), requestId: p.requestId, url: p.request.url, method: p.request.method, resourceType: p.type, initiator: p.initiator?.type };
    cdpNet.push(rec); cdpCur.set(p.requestId, rec);
  });
  cdp.on('Network.responseReceived', (p) => { const rec = cdpCur.get(p.requestId); if (rec) { rec.status = p.response.status; rec.statusText = p.response.statusText; rec.mimeType = p.response.mimeType; rec.protocol = p.response.protocol; rec.fromDiskCache = p.response.fromDiskCache; rec.fromServiceWorker = p.response.fromServiceWorker; rec.remoteIPAddress = p.response.remoteIPAddress; rec.remotePort = p.response.remotePort; rec.responseMs = nowMs(); rec.headers = p.response.headers; } });
  cdp.on('Network.loadingFinished', (p) => { const rec = cdpCur.get(p.requestId); if (rec) { rec.encodedDataLength = p.encodedDataLength; rec.finishedMs = nowMs(); } });
  cdp.on('Network.loadingFailed', (p) => { const rec = cdpCur.get(p.requestId); if (rec) { rec.errorText = p.errorText; rec.canceled = p.canceled; rec.blockedReason = p.blockedReason; rec.corsErrorStatus = p.corsErrorStatus; rec.failedMs = nowMs(); } });
} catch (e) { mark('pagecdp:failed', { error: String(e) }); }

const shot = async (name, opts = {}) => { try { await page.screenshot({ path: path.join(SHOTS, name), fullPage: !!opts.fullPage, animations: 'disabled', timeout: 20000 }); mark('screenshot', { name }); } catch (e) { mark('screenshot:failed', { name, error: String(e) }); } };

async function getState() {
  return await page.evaluate(() => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const buttons = [...document.querySelectorAll('button')].map((b) => ({ text: norm(b.innerText), disabled: !!b.disabled, pressed: b.getAttribute('aria-pressed') }));
    const imgs = [...document.querySelectorAll('img')].map((i) => ({ alt: i.alt, src: (i.currentSrc || i.src || '').slice(0, 260), nw: i.naturalWidth, nh: i.naturalHeight, complete: i.complete }));
    const ps = [...document.querySelectorAll('p')].map((p) => norm(p.innerText)).filter(Boolean);
    return {
      url: location.href, title: document.title, bodyText: norm(document.body.innerText).slice(0, 5000),
      buttons, imgs, toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((e) => norm(e.innerText)).filter(Boolean),
      headings: [...document.querySelectorAll('h1,h2,h3')].map((e) => norm(e.innerText)).filter(Boolean),
      labels: ps.filter((t) => /下载|MB|对比|左侧|处理失败/.test(t)),
      compareChecked: !!document.querySelector('input[type=checkbox]')?.checked,
      hasUploader: !!document.querySelector('input[type=file]'),
      downloadButtonVisible: buttons.some((b) => b.text === '下载结果' && !b.disabled),
      cancelButtonVisible: buttons.some((b) => b.text.includes('取消处理')),
      spinnerText: norm(document.body.innerText).includes('移除背景中...'),
    };
  });
}
function summarizeState(st) { if (!st) return null; return { url: st.url, toasts: st.toasts, headings: st.headings, labels: st.labels, buttons: st.buttons.map((b) => b.text + (b.disabled ? ' [disabled]' : '') + (b.pressed === 'true' ? ' [pressed]' : '')), imgs: st.imgs.map((i) => ({ alt: i.alt, nw: i.nw, nh: i.nh, complete: i.complete, srcPrefix: (i.src || '').slice(0, 60) })), downloadButtonVisible: st.downloadButtonVisible, cancelButtonVisible: st.cancelButtonVisible, spinnerText: st.spinnerText, hasUploader: st.hasUploader, compareChecked: st.compareChecked }; }

// UI mutation observer + click timestamps (read-only observations; autoCancel only used in the dedicated cancel test)
async function installUiObserver() {
  await page.evaluate(() => {
    if (window.__p0) return;
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const ev = [];
    window.__p0 = { events: ev, autoCancel: false, autoCancelDone: null };
    const snap = () => {
      const btns = [...document.querySelectorAll('button')].map((b) => norm(b.innerText));
      const toasts = [...document.querySelectorAll('[data-sonner-toast]')].map((e) => norm(e.innerText)).filter(Boolean);
      return { buttons: btns, pressed: norm(document.querySelector('button[aria-pressed="true"]')?.innerText), toasts, failureHeading: [...document.querySelectorAll('h3')].some((h) => norm(h.innerText) === '处理失败'), spinner: norm(document.body.innerText).includes('移除背景中...'), uploader: !!document.querySelector('input[type=file]'), download: btns.includes('下载结果'), cancel: btns.includes('取消处理'), compare: !!document.querySelector('input[type=checkbox]') };
    };
    let lastKey = '';
    const record = (why) => {
      const s = snap(); const key = JSON.stringify(s); if (key === lastKey) return; lastKey = key;
      ev.push({ wall: Date.now(), mono: Math.round(performance.now()), why, ...s });
      if (ev.length > 4000) ev.splice(0, 1000);
    };
    window.__p0.record = record;
    const tryAutoCancel = () => {
      if (!window.__p0.autoCancel || window.__p0.autoCancelDone) return;
      const b = [...document.querySelectorAll('button')].find((x) => norm(x.innerText) === '取消处理');
      if (b) { window.__p0.autoCancelDone = { wall: Date.now(), mono: Math.round(performance.now()) }; b.click(); }
    };
    const obs = new MutationObserver(() => { record('mut'); tryAutoCancel(); });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed', 'disabled'] });
    document.addEventListener('click', (e) => { const b = e.target && e.target.closest ? e.target.closest('button') : null; if (b) ev.push({ wall: Date.now(), mono: Math.round(performance.now()), why: 'click', clicked: norm(b.innerText) }); }, true);
    window.__p0.obs = obs; record('init');
  });
}
async function resetUiEvents() { await page.evaluate(() => { if (window.__p0) { window.__p0.events.length = 0; window.__p0.record('reset'); } }); }
async function readUiEvents() { return await page.evaluate(() => window.__p0 ? window.__p0.events.slice() : []); }
function uiTimeline(events, clickWall) {
  const after = events.filter((e) => e.wall >= clickWall - 2);
  const first = (pred) => { const e = after.find(pred); return e ? { offsetMs: e.wall - clickWall, ...e } : null; };
  return {
    click: first((e) => e.why === 'click' && /BiRefNet/.test(e.clicked || '')),
    loadingCancelVisible: first((e) => e.cancel || e.spinner),
    failureHeading: first((e) => e.failureHeading),
    toast: first((e) => e.toasts && e.toasts.length > 0),
    downloadVisible: first((e) => e.download),
    uploaderVisible: first((e) => e.uploader),
    pressedBirefnet: first((e) => /BiRefNet/.test(e.pressed || '')),
  };
}

async function waitOutcome(engine, timeoutMs) {
  const started = Date.now(); let st = null;
  while (Date.now() - started < timeoutMs) {
    st = await getState().catch(() => null);
    if (st) {
      const loading = st.cancelButtonVisible || st.spinnerText;
      const labelOk = engine === 'imgly' ? st.labels.some((t) => t.includes('右侧及下载 IMG.LY')) : st.labels.some((t) => t.includes('右侧及下载 BiRefNet Lite FP16'));
      if (st.toasts.length > 0 || st.headings.includes('处理失败')) return { kind: 'failure', elapsedMs: Date.now() - started, state: st, at: iso() };
      if (st.downloadButtonVisible && !loading && labelOk) return { kind: 'success', elapsedMs: Date.now() - started, state: st, at: iso() };
    }
    await sleep(80);
  }
  return { kind: 'timeout', elapsedMs: Date.now() - started, state: st, at: iso() };
}

async function selectImageViaChooser() {
  const button = page.getByRole('button', { name: '选择图片', exact: true });
  try {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), button.click()]);
    await chooser.setFiles(IMG); mark('file:chosen', { via: 'filechooser' });
  } catch (e) {
    mark('file:filechooser-failed', { error: String(e).slice(0, 200) });
    await page.locator('input[type=file]').setInputFiles(IMG); mark('file:chosen', { via: 'setInputFiles' });
  }
}
async function readDisplayedProcessed() {
  return await page.evaluate(async () => {
    const img = document.querySelector('img[alt="处理后图片"]'); if (!img) return null;
    const src = img.currentSrc || img.src; let fetched = null;
    try { const r = await fetch(src); const b = await r.arrayBuffer(); const h = await crypto.subtle.digest('SHA-256', b); fetched = { ok: r.ok, byteLength: b.byteLength, sha256: [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join(''), contentType: r.headers.get('content-type') }; }
    catch (e) { fetched = { error: String(e) }; }
    return { alt: img.alt, src, srcKind: src.startsWith('blob:') ? 'blob' : src.slice(0, 40), complete: img.complete, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, fetched };
  });
}
async function downloadAndVerify(tag) {
  const displayedBefore = await readDisplayedProcessed();
  let download = null; let err = null; let saved = null; let suggested = null;
  try {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: '下载结果', exact: true }).click()]);
    download = dl; suggested = dl.suggestedFilename(); saved = path.join(DOWNLOADS, tag + '-' + suggested.replace(/[^A-Za-z0-9._-]/g, '_')); await dl.saveAs(saved); err = await dl.failure();
  } catch (e) { err = String(e); }
  const record = { tag, at: iso(), suggested, saved: saved ? path.relative(OUT, saved) : null, downloadError: err || null, displayedBefore };
  if (saved && fs.existsSync(saved)) {
    const buf = await fsp.readFile(saved); const png = parsePng(buf);
    record.fileBytes = buf.length; record.fileSha256 = sha256(buf); record.png = png;
    record.hashMatchWithDisplayed = !!displayedBefore?.fetched?.sha256 && displayedBefore.fetched.sha256 === record.fileSha256;
    record.bytesMatchWithDisplayed = !!displayedBefore?.fetched?.byteLength && displayedBefore.fetched.byteLength === record.fileBytes;
    record.dimsMatchWithDisplayed = !!displayedBefore && displayedBefore.naturalWidth === png.width && displayedBefore.naturalHeight === png.height;
  }
  return record;
}
function countNet(list) {
  const counts = { huggingface: 0, jsdelivr: 0, casBridge: 0, hfMirror: 0, staticimgly: 0, workerChunk672: 0, ortChunk654: 0, otherExternal: 0 };
  for (const r of list) { const u = r.url || '';
    if (/huggingface\.co|xethub|cdn-lfs/i.test(u)) counts.huggingface++;
    if (/jsdelivr\.net/i.test(u)) counts.jsdelivr++;
    if (/cas-bridge/i.test(u)) counts.casBridge++;
    if (/hf-mirror\.com/i.test(u)) counts.hfMirror++;
    if (/staticimgly\.com/i.test(u)) counts.staticimgly++;
    if (/\/672\.[0-9a-f]+\.js/i.test(u)) counts.workerChunk672++;
    if (/9eb58d66\.[0-9a-f]+\.js/i.test(u)) counts.ortChunk654++;
    try { const h = new URL(u).hostname; if (h !== PREVIEW_HOST && !/staticimgly\.com|huggingface\.co|jsdelivr\.net|xethub|hf-mirror\.com/i.test(h)) counts.otherExternal++; } catch {}
  }
  return counts;
}
function reqSlim(list) { return list.map((r) => ({ ms: r.ms, url: r.url, resourceType: r.resourceType, status: r.status, failure: r.failure, contentType: r.contentType, contentLength: r.contentLength, responseMs: r.responseMs, failedMs: r.failedMs })); }

// ================= STEP 1: cold load =================
mark('step1:goto:start');
let nav = { status: null, error: null };
try {
  const resp = await page.goto(PREVIEW, { waitUntil: 'domcontentloaded', timeout: 90000 });
  nav.status = resp?.status() || null; mark('step1:domcontentloaded', { status: nav.status });
  await installUiObserver(); mark('ui-observer:installed');
  await page.waitForLoadState('load', { timeout: 60000 }).catch(() => {});
  mark('step1:load');
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => mark('step1:networkidle-timeout'));
} catch (e) { nav.error = String(e); mark('step1:goto:failed', { error: String(e).slice(0, 500) }); }
await page.waitForTimeout(8000);
mark('step1:idle-observed', { waitedMs: 8000 });
const coldState = await getState().catch((e) => ({ error: String(e) }));
const step1EndMs = nowMs();
const coldReqs = requests.slice();
const coldNet = countNet(coldReqs);
await shot('01-home-cold.png', { fullPage: true });
mark('step1:done', { nav, coldNet, requestCount: coldReqs.length, consoleCount: consoleMsgs.length, pageErrorCount: pageErrors.length });

let device = null;
try {
  device = await page.evaluate(async () => {
    const out = { collectedAt: new Date().toISOString(), userAgent: navigator.userAgent, userAgentData: navigator.userAgentData ? { brands: navigator.userAgentData.brands, mobile: navigator.userAgentData.mobile, platform: navigator.userAgentData.platform } : null, platform: navigator.platform, language: navigator.language, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory ?? null, maxTouchPoints: navigator.maxTouchPoints, screen: { width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight, colorDepth: screen.colorDepth, pixelDepth: screen.pixelDepth }, window: { innerWidth, innerHeight, outerWidth, outerHeight, devicePixelRatio }, crossOriginIsolated, isSecureContext, hasGpuProperty: 'gpu' in navigator, gpuType: typeof navigator.gpu, webgpu: null, webgl2: null, caches: 'caches' in window };
    if (navigator.gpu) {
      const gpu = {};
      try { const a = await navigator.gpu.requestAdapter(); gpu.defaultAdapter = !!a; if (a) { gpu.adapterInfo = a.info ? { vendor: a.info.vendor, architecture: a.info.architecture, device: a.info.device, description: a.info.description } : null; gpu.features = [...(a.features || [])]; gpu.limits = a.limits ? { maxTextureDimension2D: a.limits.maxTextureDimension2D, maxBufferSize: a.limits.maxBufferSize, maxComputeWorkgroupsPerDimension: a.limits.maxComputeWorkgroupsPerDimension } : null; } } catch (e) { gpu.defaultAdapterError = String(e); }
      try { gpu.preferredCanvasFormat = navigator.gpu.getPreferredCanvasFormat(); } catch (e) { gpu.preferredCanvasFormatError = String(e); }
      out.webgpu = gpu;
    }
    try { const c = document.createElement('canvas'); const gl = c.getContext('webgl2') || c.getContext('webgl'); if (gl) { const ext = gl.getExtension('WEBGL_debug_renderer_info'); out.webgl2 = { version: gl.getParameter(gl.VERSION), vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR), renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) }; } else out.webgl2 = { error: 'no webgl context' }; } catch (e) { out.webgl2 = { error: String(e) }; }
    return out;
  });
  mark('device:collected', { ua: device.userAgent, hc: device.hardwareConcurrency, hasGpu: device.hasGpuProperty, adapter: device.webgpu?.defaultAdapter });
} catch (e) { mark('device:failed', { error: String(e) }); }
writeJson('device.json', device || { error: 'not collected' });

// ================= interference check (abort early if external input switched engine) =================
const coldUiEvents = await readUiEvents();
const coldClicks = coldUiEvents.filter((e) => e.why === 'click');
const coldEngineOk = coldState?.buttons?.some((b) => b.text === 'IMG.LY' && b.pressed === 'true');
if (coldClicks.length > 0 || !coldEngineOk) {
  mark('ABORT:interference', { coldEngineOk, coldClicks, coldStateButtons: coldState?.buttons });
  writeJson('interference.json', { at: iso(), movedWindow, coldEngineOk, coldClicks, coldUiEvents, coldState: summarizeState(coldState) });
  await page.close().catch(() => {});
  if (contextMode === 'newContext') await context.close().catch(() => {});
  process.exit(3);
}
mark('interference:clear', { coldEngineOk, coldClicks: 0 });

// ================= STEP 2: IMG.LY =================
mark('step2:start');
const imglyStartMs = nowMs(); let imglyOutcome = null;
try {
  await selectImageViaChooser();
  const selMs = nowMs();
  imglyOutcome = await waitOutcome('imgly', 300000);
  imglyOutcome.sinceSelectMs = nowMs() - selMs;
  mark('step2:outcome', { kind: imglyOutcome.kind, elapsedMs: imglyOutcome.elapsedMs, sinceSelectMs: imglyOutcome.sinceSelectMs, labels: imglyOutcome.state?.labels, toasts: imglyOutcome.state?.toasts });
} catch (e) { mark('step2:error', { error: String(e).slice(0, 800) }); }
const imglyDoneMs = nowMs();
let imglyDisplay = null; let imglyDownload = null; let imglyResultState = null;
if (imglyOutcome?.kind === 'success') {
  await page.waitForTimeout(600);
  imglyResultState = await getState();
  imglyDisplay = await readDisplayedProcessed();
  await shot('02-imgly-result.png');
  imglyDownload = await downloadAndVerify('imgly');
  mark('step2:download', { hashMatch: imglyDownload.hashMatchWithDisplayed, bytesMatch: imglyDownload.bytesMatchWithDisplayed, dimsMatch: imglyDownload.dimsMatchWithDisplayed, png: imglyDownload.png, fileBytes: imglyDownload.fileBytes, suggested: imglyDownload.suggested, downloadError: imglyDownload.downloadError });
  await page.waitForTimeout(800);
} else if (imglyOutcome) { await shot('02-imgly-failure.png'); imglyResultState = imglyOutcome.state; }
const imglyReqs = requests.filter((r) => r.ms >= imglyStartMs && r.ms <= imglyDoneMs);
const imglyNet = countNet(imglyReqs);
const imglyTotalCL = imglyReqs.filter((r) => /staticimgly/.test(r.url)).reduce((a, r) => a + (Number(r.contentLength) || 0), 0);

// ================= STEP 3: BiRefNet =================
mark('step3:start');
await resetUiEvents();
const bReqFrom = requests.length;
const bClickWall = Date.now();
const bClickMs = nowMs();
let birefnetOutcome = null;
try {
  await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click();
  await shot('03-after-click-birefnet.png');
  birefnetOutcome = await waitOutcome('birefnet', 30000);
  mark('step3:outcome', { kind: birefnetOutcome.kind, elapsedMs: birefnetOutcome.elapsedMs, toasts: birefnetOutcome.state?.toasts, labels: birefnetOutcome.state?.labels });
} catch (e) { mark('step3:error', { error: String(e).slice(0, 800) }); }
const birefnetOutcomeWall = Date.now();
await sleep(120);
const bStateOutcome = await getState().catch((e) => ({ error: String(e) }));
await shot('04-birefnet-failure.png');
const bUiEvents = await readUiEvents();
const bUiTimeline = uiTimeline(bUiEvents, bClickWall);
await sleep(1600);
const bStateSettled = await getState().catch((e) => ({ error: String(e) }));
await shot('04b-birefnet-failure-settled.png');
const bReqs = requests.slice(bReqFrom);
const bNet = countNet(bReqs);
const bCdpChunk = cdpNet.filter((r) => /\/672\./.test(r.url) && r.ms >= bClickMs - 50);
const bConsole = consoleMsgs.filter((m) => m.ms >= bClickMs - 50 && m.ms <= birefnetOutcomeWall + 500);
mark('step3:evidence', { net: bNet, chunkFailures: bCdpChunk.map((r) => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason })), uiTimeline: bUiTimeline, console: bConsole.map((m) => ({ type: m.type, text: m.text.slice(0, 300) })) });

// ================= STEP 4: recovery =================
mark('step4:start');
const recovery = {};
// R1: after failure -> click IMG.LY -> cached result should reappear with zero new requests
try {
  await resetUiEvents();
  const start = nowMs(); const reqFrom = requests.length;
  await page.getByRole('button', { name: 'IMG.LY', exact: true }).click();
  const r1Outcome = await waitOutcome('imgly', 300000);
  await sleep(400);
  const st = await getState();
  await shot('05-switchback-imgly.png');
  let dl = null;
  if (st.downloadButtonVisible) dl = await downloadAndVerify('imgly-switchback');
  recovery.r1_switchback_imgly = { startMs: start, outcome: r1Outcome.kind, elapsedMs: r1Outcome.elapsedMs, state: summarizeState(st), requestsSinceClick: reqSlim(requests.slice(reqFrom)), netSinceClick: countNet(requests.slice(reqFrom)), download: dl };
  mark('recovery:switchback', { outcome: r1Outcome.kind, elapsedMs: r1Outcome.elapsedMs, downloadVisible: st.downloadButtonVisible, labels: st.labels, netSince: recovery.r1_switchback_imgly.netSinceClick, downloadHashMatch: dl?.hashMatchWithDisplayed });
} catch (e) { recovery.r1_error = String(e); mark('recovery:r1-error', { error: String(e).slice(0, 500) }); }

// R2: retry BiRefNet (from IMG.LY result) -> fails again; then reset to test 换图 while engine still BiRefNet
try {
  await resetUiEvents();
  const start = nowMs(); const reqFrom = requests.length;
  await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click();
  const retry = await waitOutcome('birefnet', 30000);
  await sleep(150);
  const st = await getState();
  await shot('06-birefnet-retry-failure.png');
  recovery.r2_retry = { startMs: start, outcome: retry.kind, elapsedMs: retry.elapsedMs, state: summarizeState(st), net: countNet(requests.slice(reqFrom)), requests: reqSlim(requests.slice(reqFrom)), ui: uiTimeline(await readUiEvents(), Date.now() - retry.elapsedMs - 150) };
  mark('recovery:retry', { outcome: retry.kind, elapsedMs: retry.elapsedMs, net: recovery.r2_retry.net });
  await sleep(300);

  // R3a: after failure, click 选择其他图片 -> uploader; re-select og.png (engine still BiRefNet) -> fails again
  const r3aStart = nowMs(); const reqFrom3a = requests.length;
  await page.getByRole('button', { name: '选择其他图片', exact: true }).click();
  await sleep(600);
  const stUploader = await getState();
  await shot('07-uploader-after-failure.png');
  await selectImageViaChooser();
  const r3aOutcome = await waitOutcome('birefnet', 30000);
  await sleep(150);
  const st3a = await getState();
  await shot('08-reselect-birefnet-failure.png');
  recovery.r3a_reselect_under_birefnet = { startMs: r3aStart, uploaderState: summarizeState(stUploader), outcome: r3aOutcome.kind, elapsedMs: r3aOutcome.elapsedMs, state: summarizeState(st3a), net: countNet(requests.slice(reqFrom3a)), requests: reqSlim(requests.slice(reqFrom3a)) };
  mark('recovery:reselect-birefnet', { uploaderVisible: stUploader.hasUploader, outcome: r3aOutcome.kind, elapsedMs: r3aOutcome.elapsedMs, net: recovery.r3a_reselect_under_birefnet.net });

  // R3b: from that failure state click IMG.LY (same selected image, no imgly result) -> IMG.LY processes -> success
  await resetUiEvents();
  const r3bStart = nowMs(); const reqFrom3b = requests.length;
  await page.getByRole('button', { name: 'IMG.LY', exact: true }).click();
  const r3bOutcome = await waitOutcome('imgly', 300000);
  await sleep(500);
  const st3b = await getState();
  await shot('09-imgly-recovered.png');
  let dl3b = null;
  if (r3bOutcome.kind === 'success') dl3b = await downloadAndVerify('imgly-recovered');
  recovery.r3b_imgly_recovery = { startMs: r3bStart, outcome: r3bOutcome.kind, elapsedMs: r3bOutcome.elapsedMs, state: summarizeState(st3b), net: countNet(requests.slice(reqFrom3b)), requests: reqSlim(requests.slice(reqFrom3b)), download: dl3b, ui: uiTimeline(await readUiEvents(), Date.now() - r3bOutcome.elapsedMs - 500) };
  mark('recovery:imgly-recovery', { outcome: r3bOutcome.kind, elapsedMs: r3bOutcome.elapsedMs, net: recovery.r3b_imgly_recovery.net, downloadHashMatch: dl3b?.hashMatchWithDisplayed });
} catch (e) { recovery.r2_r3_error = String(e); mark('recovery:r2r3-error', { error: String(e).slice(0, 500) }); }

// R4: cancel control test - auto-click 取消处理 the moment it appears
try {
  await resetUiEvents();
  await page.evaluate(() => { if (window.__p0) { window.__p0.autoCancel = true; window.__p0.autoCancelDone = null; } });
  const start = nowMs(); const reqFrom = requests.length;
  const clickWall = Date.now();
  await page.getByRole('button', { name: 'BiRefNet Lite FP16', exact: true }).click();
  await sleep(2500);
  const st = await getState();
  const uiEv = await readUiEvents();
  const auto = await page.evaluate(() => ({ autoCancel: window.__p0?.autoCancel, autoCancelDone: window.__p0?.autoCancelDone }));
  await shot('10-cancel-test.png');
  await page.evaluate(() => { if (window.__p0) { window.__p0.autoCancel = false; } });
  recovery.r4_cancel = { startMs: start, autoCancel: auto, state: summarizeState(st), uiTimeline: uiTimeline(uiEv, clickWall), uiEvents: uiEv.filter((e) => e.wall >= clickWall - 2), net: countNet(requests.slice(reqFrom)), requests: reqSlim(requests.slice(reqFrom)), chunk: cdpNet.filter((r) => /\/672\./.test(r.url) && r.ms >= start - 50).map((r) => ({ ms: r.ms, errorText: r.errorText, blockedReason: r.blockedReason, canceled: r.canceled })) };
  mark('recovery:cancel-test', { autoCancelDone: auto.autoCancelDone, stateLabels: st.labels, toasts: st.toasts, chunk: recovery.r4_cancel.chunk });
  await sleep(500);
  recovery.r4_settled = summarizeState(await getState());
} catch (e) { recovery.r4_error = String(e); mark('recovery:r4-error', { error: String(e).slice(0, 500) }); }

// ================= STEP 5: browser-side network diagnostics (NOT app-triggered) =================
mark('step5:diagnostics:start');
let diag = null; let diagStartMs = nowMs(); let diagReqFrom = requests.length; let diagCdpFrom = cdpNet.length;
try {
  diag = await page.evaluate(async ({ MODEL_URL, MIRROR_URL, WASM_URL }) => {
    const timed = async (fn) => { const t = performance.now(); try { const v = await fn(); return { elapsedMs: Math.round(performance.now() - t), ...v }; } catch (e) { return { elapsedMs: Math.round(performance.now() - t), errorName: e.name, errorMessage: e.message }; } };
    const out = {};
    out.hfModelDirect = await timed(async () => {
      const c = new AbortController(); const timer = setTimeout(() => c.abort(), 45000);
      try { const r = await fetch(MODEL_URL, { signal: c.signal, cache: 'no-store' }); let bytes = 0; try { bytes = (await r.arrayBuffer()).byteLength; } catch (e) { bytes = -1; } return { resolved: true, status: r.status, type: r.type, finalUrl: r.url.slice(0, 160), bytes, contentType: r.headers.get('content-type'), abortedByTest: c.signal.aborted }; }
      catch (e) { return { resolved: false, errorName: e.name, errorMessage: e.message, abortedByTest: c.signal.aborted }; }
      finally { clearTimeout(timer); }
    });
    out.jsdelivrWasm = await timed(async () => { const r = await fetch(WASM_URL, { headers: { Range: 'bytes=0-1023' }, cache: 'no-store' }); const b = new Uint8Array(await r.arrayBuffer()); return { resolved: true, status: r.status, type: r.type, bytes: b.length, contentRange: r.headers.get('content-range'), contentType: r.headers.get('content-type'), magic: [...b.slice(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join(' ') }; });
    out.hfMirrorRange = await timed(async () => { const r = await fetch(MIRROR_URL, { headers: { Range: 'bytes=0-1023' }, cache: 'no-store' }); const b = new Uint8Array(await r.arrayBuffer()); return { resolved: true, status: r.status, type: r.type, finalUrl: r.url.slice(0, 160), bytes: b.length, contentRange: r.headers.get('content-range'), contentType: r.headers.get('content-type') }; });
    return out;
  }, { MODEL_URL, MIRROR_URL, WASM_URL });
  const diagReqs = requests.slice(diagReqFrom);
  const diagCdp = cdpNet.slice(diagCdpFrom).filter((r) => /huggingface\.co|hf-mirror\.com|jsdelivr\.net|cas-bridge|xethub/i.test(r.url));
  mark('step5:diagnostics:done', { hf: diag.hfModelDirect, jsdelivr: diag.jsdelivrWasm, mirror: diag.hfMirrorRange });
  diag = { at: iso(), note: 'Diagnostic fetches issued by QA script after the app flow, NOT by the application.', result: diag, requests: reqSlim(diagReqs), cdp: diagCdp.map((r) => ({ ms: r.ms, url: r.url.slice(0, 220), status: r.status, errorText: r.errorText, blockedReason: r.blockedReason, corsErrorStatus: r.corsErrorStatus, canceled: r.canceled, failedMs: r.failedMs, headers: r.headers ? { 'content-type': r.headers['content-type'], location: r.headers.location, 'content-range': r.headers['content-range'] } : undefined })) };
} catch (e) { diag = { error: String(e), at: iso() }; mark('step5:diagnostics:failed', { error: String(e).slice(0, 500) }); }

// ================= collect =================
await page.waitForTimeout(600);
const finalState = await getState().catch((e) => ({ error: String(e) }));
const finalUi = await readUiEvents();
const allUiEvents = finalUi;
mark('collect:done', { totalRequests: requests.length });

const cdpChunkFailures = cdpNet.filter((r) => r.errorText || r.blockedReason).map((r) => ({ ms: r.ms, url: r.url, resourceType: r.resourceType, errorText: r.errorText, blockedReason: r.blockedReason, canceled: r.canceled, failedMs: r.failedMs }));
const report = {
  meta: { scriptStart: ISO0, scriptEnd: iso(), durationMs: nowMs(), preview: PREVIEW, cdp: CDP, browserVersion, contextMode, movedWindow, node: process.version, platform: process.platform, image: { path: IMG, bytes: ogBuf.length, sha256: sha256(ogBuf), png: ogPng } },
  step1: { nav, net: coldNet, requestCount: coldReqs.length, consoleCount: consoleMsgs.filter((m) => m.ms < step1EndMs).length, consoleTotal: consoleMsgs.length, pageErrorCount: pageErrors.length, state: summarizeState(coldState) },
  device,
  step2_imgly: { outcome: imglyOutcome ? { kind: imglyOutcome.kind, elapsedMs: imglyOutcome.elapsedMs, sinceSelectMs: imglyOutcome.sinceSelectMs } : null, net: imglyNet, staticimglyRequestCount: imglyReqs.filter((r) => /staticimgly/.test(r.url)).length, staticimglyTotalContentLength: imglyTotalCL, display: imglyDisplay, download: imglyDownload, state: imglyResultState ? summarizeState(imglyResultState) : null, requests: reqSlim(imglyReqs) },
  step3_birefnet: { outcome: birefnetOutcome ? { kind: birefnetOutcome.kind, elapsedMs: birefnetOutcome.elapsedMs } : null, clickMs: bClickMs, stateAtOutcome: summarizeState(bStateOutcome), stateSettled: summarizeState(bStateSettled), net: bNet, requests: reqSlim(bReqs), chunkFailures: bCdpChunk.map((r) => ({ ms: r.ms, url: r.url, errorText: r.errorText, blockedReason: r.blockedReason, canceled: r.canceled, failedMs: r.failedMs })), uiTimeline: bUiTimeline, uiEvents: bUiEvents, console: bConsole },
  recovery,
  final: { state: summarizeState(finalState), totalNet: countNet(requests) },
  diagnostics_browser: diag,
  failures: cdpChunkFailures,
  notes: ['All app-flow requests counted from Playwright page-level events; CDP confirms blockedReason/errorText.', 'Catalog/diagnostic fetches in step5 are issued by the QA script, not the app.'],
};
writeJson('p0-evidence.json', report);
writeJson('network-requests.json', requests);
writeJson('network-cdp.json', cdpNet);
writeJson('console.json', consoleMsgs);
writeJson('page-errors.json', pageErrors);
writeJson('dialogs.json', dialogs);
writeJson('timeline.json', timeline);
writeJson('ui-events.json', allUiEvents);
writeJson('device.json', device || { error: 'not collected' });
writeJson('browser-diagnostics.json', diag || { error: 'not collected' });

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify({
  meta: report.meta,
  step1: report.step1,
  device: device ? { ua: device.userAgent, hc: device.hardwareConcurrency, memory: device.deviceMemory, screen: device.screen, window: device.window, webgpu: device.webgpu, webgl2: device.webgl2, crossOriginIsolated: device.crossOriginIsolated } : null,
  imgly: { outcome: report.step2_imgly.outcome, net: report.step2_imgly.net, staticimglyRequestCount: report.step2_imgly.staticimglyRequestCount, staticimglyTotalContentLength: report.step2_imgly.staticimglyTotalContentLength, download: imglyDownload ? { suggested: imglyDownload.suggested, bytes: imglyDownload.fileBytes, sha256: imglyDownload.fileSha256, png: imglyDownload.png, hashMatch: imglyDownload.hashMatchWithDisplayed, bytesMatch: imglyDownload.bytesMatchWithDisplayed, dimsMatch: imglyDownload.dimsMatchWithDisplayed, displayed: imglyDownload.displayedBefore, error: imglyDownload.downloadError } : null },
  birefnet: { outcome: report.step3_birefnet.outcome, net: report.step3_birefnet.net, chunkFailures: report.step3_birefnet.chunkFailures, uiTimeline: report.step3_birefnet.uiTimeline, stateSettled: report.step3_birefnet.stateSettled, toasts: report.step3_birefnet.stateAtOutcome?.toasts, console: report.step3_birefnet.console },
  recovery,
  final: report.final,
  diagnostics_browser: diag,
}, null, 2));

console.log('\nDONE');
try { await page.close(); } catch {}
try { if (contextMode === 'newContext') await context.close(); } catch {}
process.exit(0);
