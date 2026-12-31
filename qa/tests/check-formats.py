from PIL import Image
import numpy as np, os
ori = Image.open('qa/results/p1-orientation.png')
print('orientation output', ori.size, ori.mode, 'bytes', os.path.getsize('qa/results/p1-orientation.png'))
assert ori.size == (420, 640), 'EXIF orientation not applied to output'
src_ori = Image.open('qa/fixtures/orientation.jpg')
print('source raw size', src_ori.size, 'exif orientation', src_ori.getexif().get(0x0112))
out = np.asarray(Image.open('qa/results/p1-transparent.png').convert('RGBA')).astype(int)
src = np.asarray(Image.open('qa/fixtures/transparent.png').convert('RGBA')).astype(int)
assert out.shape == src.shape == (480, 640, 4)
sa, oa = src[:, :, 3], out[:, :, 3]
print('source alpha 0 pixels', int((sa == 0).sum()), '-> output alpha max', int(oa[sa == 0].max()))
print('source alpha 128 pixels', int((sa == 128).sum()), '-> output alpha max', int(oa[sa == 128].max()))
print('output alpha <= source alpha everywhere:', bool((oa <= sa).all()), 'max violation', int((oa - sa).max()))
opaque = oa >= 250
diff = np.abs(out[:, :, :3][opaque] - src[:, :, :3][opaque])
print('output alpha>=250 pixels', int(opaque.sum()), 'RGB exact:', bool((diff == 0).all()))
partial = (oa > 0) & (oa < 250)
if partial.any():
    pdiff = np.abs(out[:, :, :3][partial] - src[:, :, :3][partial])
    print('partial-alpha pixels', int(partial.sum()), 'RGB mean abs diff', round(float(pdiff.mean()), 3), 'max', int(pdiff.max()), '(premultiplied-alpha rounding)')
print('output nonzero alpha fraction', round(float((oa > 0).mean()), 3), 'alpha mean', round(float(oa.mean()), 2))
assert (oa[sa == 0] == 0).all(), 'existing transparent pixels became opaque'
assert (oa <= sa).all(), 'output alpha exceeds original alpha'
assert (diff == 0).all(), 'opaque RGB changed'
print('FORMAT_CHECKS_OK')