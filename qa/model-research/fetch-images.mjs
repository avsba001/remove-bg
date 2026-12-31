
import fs from 'node:fs';
import path from 'node:path';
const dir = 'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/images';
fs.mkdirSync(dir, { recursive: true });
const items = [
  { name: 'portrait-pexels-5965592-w1024.jpg', url: 'https://images.pexels.com/photos/5965592/pexels-photo-5965592.jpeg?auto=compress&cs=tinysrgb&w=1024', desc: 'Pexels photo 5965592 (portrait), free Pexels License' },
  { name: 'general-pexels-1108099-w1024.jpg', url: 'https://images.pexels.com/photos/1108099/pexels-photo-1108099.jpeg?auto=compress&cs=tinysrgb&w=1024', desc: 'Pexels photo 1108099 (dogs in a field), free Pexels License' },
  { name: 'general-pexels-1108099-w3200.jpg', url: 'https://images.pexels.com/photos/1108099/pexels-photo-1108099.jpeg?auto=compress&cs=tinysrgb&w=3200', desc: 'Pexels photo 1108099 at 3200px for 2K sweep, free Pexels License' },
  { name: 'portrait-pexels-5965592-w1600.jpg', url: 'https://images.pexels.com/photos/5965592/pexels-photo-5965592.jpeg?auto=compress&cs=tinysrgb&w=1600', desc: 'Pexels photo 5965592 at 1600px, free Pexels License' },
];
const out = [];
for (const it of items) {
  try {
    const r = await fetch(it.url, { headers: { 'user-agent': 'Mozilla/5.0 remove-bg-model-research', accept: 'image/jpeg,image/*' }, signal: AbortSignal.timeout(120000), redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(path.join(dir, it.name), buf);
    out.push({ ...it, bytes: buf.length, contentType: r.headers.get('content-type') });
    console.log('OK', it.name, buf.length, r.headers.get('content-type'));
  } catch (e) { console.log('FAIL', it.name, e.message); out.push({ ...it, error: e.message }); }
}
fs.writeFileSync(path.join(dir, 'sources.json'), JSON.stringify(out, null, 2));
