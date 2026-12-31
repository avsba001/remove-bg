
import fs from 'node:fs';
import path from 'node:path';
const META = 'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/meta';
const UA = { 'user-agent': 'remove-bg-model-research/1.0' };
async function get(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(45000), redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
  return await r.text();
}
const files = [
  ['Ko033/isnet-general-use-onnx', 'config.json'], ['Ko033/isnet-general-use-onnx', 'preprocessor_config.json'],
  ['Xenova/modnet', 'config.json'], ['Xenova/modnet', 'preprocessor_config.json'],
  ['ZhengPeng7/BiRefNet_lite-2K', 'README.md'], ['ZhengPeng7/BiRefNet_lite-2K', 'LICENSE'],
  ['anudit/BiRefNet_lite-2K-ONNX', 'LICENSE'],
];
for (const [repo, f] of files) {
  const out = path.join(META, repo.replace('/', '__') + '__' + f);
  try {
    const t = await get(`https://hf-mirror.com/${repo}/raw/main/${f}`);
    fs.writeFileSync(out, t);
    console.log('OK', repo, f, t.length, '->', out);
    if (f.endsWith('.json')) console.log(t.replace(/\s+/g, ' ').slice(0, 900));
  } catch (e) { console.log('FAIL', repo, f, e.message); }
}
for (const [name, url] of [
  ['rembg-isnet_general_use.py', 'https://cdn.jsdelivr.net/gh/danielgatis/rembg@main/rembg/sessions/isnet_general_use.py'],
  ['rembg-dis_generic.py', 'https://cdn.jsdelivr.net/gh/danielgatis/rembg@main/rembg/sessions/dis_generic.py'],
  ['rembg-base.py', 'https://cdn.jsdelivr.net/gh/danielgatis/rembg@main/rembg/sessions/base.py'],
  ['rembg-birefnet_general.py', 'https://cdn.jsdelivr.net/gh/danielgatis/rembg@main/rembg/sessions/birefnet_general.py'],
]) {
  try {
    const t = await get(url);
    fs.writeFileSync(path.join(META, name), t);
    console.log('===', name, t.length, '===');
    console.log(t.slice(0, 2600));
  } catch (e) { console.log('FAIL', name, e.message); }
}
