from PIL import Image
import glob, os, numpy as np
for f in sorted(glob.glob('qa/results/p2-*.png')):
    if f.endswith('.screen.png'): continue
    im = Image.open(f)
    if im.mode != 'RGBA':
        print(os.path.basename(f), im.size, im.mode); continue
    a = np.asarray(im.getchannel('A')).astype(float)
    print(os.path.basename(f), im.size, 'alpha mean=%.1f min=%d max=%d gt0.5=%.3f soft=%.3f bytes=%d' % (a.mean(), a.min(), a.max(), (a>127).mean(), ((a>5)&(a<250)).mean(), os.path.getsize(f)))