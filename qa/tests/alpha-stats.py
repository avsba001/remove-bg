from PIL import Image
import glob, os
for f in sorted(glob.glob('qa/results/p1-local-*.png')) + ['qa/fixtures/sample-a.png','qa/fixtures/sample-b.png']:
    im = Image.open(f)
    if im.mode == 'RGBA':
        a = im.getchannel('A')
        hist = a.histogram()
        n = im.width * im.height
        mean = sum(i*c for i,c in enumerate(hist))/n
        nonzero = sum(hist[1:])/n
        print(os.path.basename(f), im.size, 'alpha mean=%.1f nonzero=%.2f png_bytes=%d' % (mean, nonzero, os.path.getsize(f)))
    else:
        print(os.path.basename(f), im.size, im.mode)