from PIL import Image
import glob, os, hashlib, json
out = {'at': '2026-12-31', 'downloads': []}
for p in sorted(glob.glob('remove-bg/qa/p0/downloads/*.png')):
    b = open(p,'rb').read(); im = Image.open(p)
    rec = {'path': p.replace('\\','/'), 'bytes': len(b), 'sha256': hashlib.sha256(b).hexdigest(), 'format': im.format, 'size': list(im.size), 'mode': im.mode}
    if 'A' in im.getbands():
        a = im.getchannel('A'); h = a.histogram(); total = im.size[0]*im.size[1]
        alpha_vals = a.getdata(); gt128 = sum(1 for v in alpha_vals if v > 128)
        rec['alpha'] = {'min': a.getextrema()[0], 'max': a.getextrema()[1], 'zero': h[0], 'full255': h[255], 'semi': total - h[0] - h[255], 'gt128': gt128, 'total': total, 'zeroPct': round(h[0]/total*100,2), 'semiPct': round((total-h[0]-h[255])/total*100,2), 'gt128Pct': round(gt128/total*100,2), 'bbox': list(a.getbbox())}
    out['downloads'].append(rec)
im = Image.open('remove-bg/public/og.png'); out['source'] = {'path': 'remove-bg/public/og.png', 'size': list(im.size), 'mode': im.mode}
out['unique_sha256'] = sorted(set(d['sha256'] for d in out['downloads']))
json.dump(out, open('remove-bg/qa/p0/png-analysis.json','w'), indent=2, ensure_ascii=False)
print(json.dumps({'count': len(out['downloads']), 'unique_sha256': out['unique_sha256'], 'first': out['downloads'][0], 'source': out['source']}, indent=2, ensure_ascii=False))
