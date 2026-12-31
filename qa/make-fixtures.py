from PIL import Image, ImageDraw, ImageOps
import os
os.makedirs('qa/fixtures', exist_ok=True)

# Transparent PNG: opaque subject on left, fully transparent right half, semi-transparent band
im = Image.new('RGBA', (640, 480), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.ellipse((70, 90, 310, 390), fill=(220, 40, 40, 255))
d.rectangle((0, 0, 640, 479), fill=(0, 0, 0, 0))
d.ellipse((70, 90, 310, 390), fill=(220, 40, 40, 255))
d.rectangle((340, 0, 399, 479), fill=(20, 120, 240, 128))
d.rectangle((480, 100, 600, 380), fill=(20, 200, 80, 255))
im.save('qa/fixtures/transparent.png')

# JPEG with EXIF orientation 6: raw 640x420 should display as 420x640
raw = Image.new('RGB', (640, 420), (245, 245, 245))
dr = ImageDraw.Draw(raw)
dr.rectangle((0, 0, 319, 209), fill=(20, 120, 220))
dr.rectangle((320, 0, 639, 209), fill=(240, 200, 30))
dr.rectangle((0, 210, 319, 419), fill=(30, 170, 90))
dr.rectangle((320, 210, 639, 419), fill=(200, 40, 60))
dr.ellipse((200, 80, 440, 340), fill=(250, 250, 250))
exif = raw.getexif()
exif[0x0112] = 6
raw.save('qa/fixtures/orientation.jpg', quality=92, exif=exif)
check = ImageOps.exif_transpose(Image.open('qa/fixtures/orientation.jpg'))
print('orientation display size', check.size)

# Ten stress images with unique widths, alternating two sources
a = Image.open('qa/fixtures/sample-a.png').convert('RGB')
b = Image.open('qa/fixtures/sample-b.png').convert('RGB')
for i in range(10):
    w = 600 + i * 10
    h = 480
    src = a if i % 2 == 0 else b
    img = src.resize((w, h), Image.LANCZOS)
    img.save(f'qa/fixtures/stress-{i:02d}.png')
print('stress fixtures 600..690 wide saved')