const cdp = process.env.CDP || 'http://127.0.0.1:9336';
const targets = await (await fetch(cdp + '/json/list')).json();
const t = targets.find(x => x.url.startsWith('http://127.0.0.1:3100'));
if (!t) { console.log('no 3100 tab'); process.exit(0); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const msg = JSON.parse(ev.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params={}) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({id:n, method, params})); });
const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({ text: document.body.innerText.slice(0, 1200), inputs: document.querySelectorAll("input[type=file]").length, buttons: [...document.querySelectorAll("button")].map(b=>b.innerText), ready: document.readyState })', returnByValue: true });
console.log(r.result?.result?.value);
ws.close();
process.exit(0);