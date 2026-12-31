from PIL import Image
import numpy as np
a = np.asarray(Image.open('qa/results/p1-webgpu-a.png').convert('RGBA')).astype(int)
b = np.asarray(Image.open('qa/results/p1-wasm-a.png').convert('RGBA')).astype(int)
aa, ba = a[:,:,3], b[:,:,3]
for th in (32, 128, 200):
    m1, m2 = aa >= th, ba >= th
    inter = int((m1 & m2).sum()); union = int((m1 | m2).sum())
    print('threshold', th, 'IoU', round(inter/union,4) if union else 'n/a', 'pixels webgpu/wasm', int(m1.sum()), int(m2.sum()))
d = np.abs(aa-ba)
print('alpha diff mean', round(float(d.mean()),3), 'median', float(np.median(d)), 'p95', float(np.percentile(d,95)), 'max', int(d.max()))
print('pixels with diff > 10:', int((d>10).sum()), '> 50:', int((d>50).sum()), 'of', d.size)