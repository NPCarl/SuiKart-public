# Cuts the DRIFT and BOOST touch buttons out of their originals and writes the WebP files the game loads.
#   python3 art-source/ui/cut-buttons.py        (needs Pillow)
# Each button is a circle in its original. The centre and radius were measured from the picture: the radius stops
# a few pixels inside the outer chamfer, so none of the original's soft backdrop comes along.
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(HERE, '..', '..', 'public', 'ui')
SIZE = 288  # px: the biggest button (size L, 96 CSS px) on a 3x screen

BUTTONS = [
    # original, centre x, centre y, radius, output
    ('drift-button-source.jpg', 608, 620, 574, 'drift-button.webp'),
    ('boost-button-source.jpg', 608, 624, 577, 'boost-button.webp'),
]

def cut(src, cx, cy, r, dst):
    im = Image.open(src).convert('RGB')
    w, h = im.size
    # The mask is drawn four times too big and shrunk, so the edge is smooth.
    s = 4
    mask = Image.new('L', (w * s, h * s), 0)
    ImageDraw.Draw(mask).ellipse([(cx - r) * s, (cy - r) * s, (cx + r) * s, (cy + r) * s], fill=255)
    mask = mask.resize((w, h), Image.LANCZOS).filter(ImageFilter.GaussianBlur(.6))
    im.putalpha(mask)
    im.crop((cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2)).resize((SIZE, SIZE), Image.LANCZOS).save(dst, 'WEBP', quality=88, method=6)

for src, cx, cy, r, dst in BUTTONS:
    out = os.path.join(PUBLIC, dst)
    cut(os.path.join(HERE, src), cx, cy, r, out)
    print(dst, os.path.getsize(out), 'bytes')
