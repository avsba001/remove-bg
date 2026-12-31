
from PIL import Image
import os
src = r'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/images/general-pexels-1108099-w3200.jpg'
dst = r'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/images/general-16x9-3200.jpg'
im = Image.open(src)
print('src', im.size)
w, h = im.size
ch = int(w * 9 / 16)  # 1800
top = (h - ch) // 2
crop = im.crop((0, top, w, top + ch))
crop.save(dst, quality=95)
print('saved', dst, crop.size, os.path.getsize(dst))
