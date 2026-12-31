from PIL import Image
import numpy as np, os
a = Image.open('qa/results/p1-webgpu-a.png').convert('RGBA')
b = Image.open('qa/results/p1-local-a.png').convert('RGBA')
x = np.asarray(a).astype(int)
y = np.asarray(b).astype(int)
print('shapes', x.shape, y.shape)
print('alpha mean webgpu/wasm', round(float(x[:,:,3].mean()),2), round(float(y[:,:,3].mean()),2))
d = np.abs(x[:,:,3] - y[:,:,3])
print('alpha mean abs diff', round(float(d.mean()),2), 'max', int(d.max()))
mask = (x[:,:,3] > 10) & (y[:,:,3] > 10)
print('rgb mean abs diff on opaque pixels', round(float(np.abs(x[:,:,:3][mask] - y[:,:,:3][mask]).mean()),2) if mask.any() else 'n/a')
print('nonzero alpha webgpu/wasm', round(float((x[:,:,3]>0).mean()),3), round(float((y[:,:,3]>0).mean()),3))