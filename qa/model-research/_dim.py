
from PIL import Image
import glob, os
for p in glob.glob(r'D:/Users/cc/Downloads/github/remove-bg/qa/model-research/images/*.jpg'):
    im = Image.open(p)
    print(os.path.basename(p), im.size, im.mode, os.path.getsize(p))
