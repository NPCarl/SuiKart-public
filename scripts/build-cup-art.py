# game's WebPs, and makes the silver and bronze from the gold. Only the gold metal is recoloured (by hue), so the
# flames, the diamond, the green candles and the coloured band on the base keep their colours in every metal.
# Every picture lands on the same 640x800 canvas, standing on the same line, so the five line up side by side.
# Needs: python3 with numpy and pillow (pip install numpy pillow).
# usage: python3 scripts/build-cup-art.py hodl=hands.png bull=bull.png moon=moon.png margin=fire.png pump=rocket.png
# writes public/ui/cups/<cup>-cup.webp, <cup>-cup-silver.webp and <cup>-cup-bronze.webp
import os
import sys

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'ui', 'cups')
CUPS = ('hodl', 'bull', 'moon', 'margin', 'pump')
W, H, PAD = 480, 600, 15
# Gold sits around 30 to 58 degrees of hue; red and orange flames sit below it, the green candles far above.
GOLD_HUE = (28.0, 60.0)
GOLD_SOFT = 6.0
# The coloured band on the base can be gold-coloured itself (the Pump Cup's yellow, the Moon Cup's orange). It is in
# the bottom part of every trophy, below the gold foot, so that part is never recoloured.
BASE_FROM = 0.82


def fit(path):
    """Crops to the trophy and scales it onto the shared canvas, centred, standing PAD above the bottom."""
    im = Image.open(path).convert('RGBA')
    alpha = im.getchannel('A').point(lambda v: 255 if v > 24 else 0)
    im = im.crop(alpha.getbbox())
    scale = min((W - 2 * PAD) / im.width, (H - 2 * PAD) / im.height)
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    out = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    out.paste(im, ((W - im.width) // 2, H - PAD - im.height), im)
    return out


def hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn
    h = np.zeros_like(mx)
    nz = d > 1e-6
    rm = nz & (mx == r)
    gm = nz & (mx == g) & ~rm
    bm = nz & ~rm & ~gm
    h[rm] = ((g - b)[rm] / d[rm]) % 6
    h[gm] = (b - r)[gm] / d[gm] + 2
    h[bm] = (r - g)[bm] / d[bm] + 4
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h * 60, s, mx


def gold_weight(rgb):
    """How much a pixel is gold metal (0 to 1), soft at the edges of the hue band so the recolour has no seams."""
    h, s, v = hsv(rgb)
    lo, hi = GOLD_HUE
    w = np.clip((h - (lo - GOLD_SOFT)) / GOLD_SOFT, 0, 1) * np.clip(((hi + GOLD_SOFT) - h) / GOLD_SOFT, 0, 1)
    w *= np.clip((s - 0.18) / 0.15, 0, 1)
    return w[..., None]


def silver(rgb):
    lum = rgb @ np.array([0.3, 0.55, 0.15])
    lum = np.clip(lum * 1.06 + 0.04, 0, 1)[..., None]
    # A faint cool tint, so it reads as polished metal rather than grey plastic.
    return np.clip(lum * np.array([0.96, 0.99, 1.04]), 0, 1)


def bronze(rgb):
    lum = (rgb @ np.array([0.3, 0.55, 0.15]))[..., None]
    shade = np.array([0.86, 0.5, 0.26])
    lit = np.array([1.0, 0.82, 0.62])
    # Dark to mid tones in copper-brown, highlights towards a pale peach, like the gold's own highlights.
    t = np.clip((lum - 0.55) / 0.45, 0, 1)
    return np.clip(lum * 1.05 * shade * (1 - t) + lit * t, 0, 1)


def recolour(im, metal):
    a = np.asarray(im).astype(np.float32) / 255
    rgb, alpha = a[..., :3], a[..., 3:]
    w = gold_weight(rgb)
    rows = np.nonzero(alpha[..., 0].max(1) > 0.1)[0]
    top, bottom = rows[0], rows[-1]
    base = top + BASE_FROM * (bottom - top)
    w *= np.clip((base - np.arange(alpha.shape[0])) / 8, 0, 1)[:, None, None]
    out = rgb * (1 - w) + metal(rgb) * w
    return Image.fromarray((np.concatenate([out, alpha], -1) * 255 + 0.5).astype(np.uint8), 'RGBA')


def save(im, name):
    path = os.path.join(OUT, name)
    im.save(path, 'WEBP', quality=76, method=6)
    print(name, os.path.getsize(path) // 1024, 'KB')


def main(args):
    pairs = dict(a.split('=', 1) for a in args)
    unknown = set(pairs) - set(CUPS)
    if not pairs or unknown:
        sys.exit('usage: build-cup-art.py ' + ' '.join(c + '=gold.png' for c in CUPS))
    os.makedirs(OUT, exist_ok=True)
    for cup, path in pairs.items():
        gold = fit(path)
        save(gold, cup + '-cup.webp')
        save(recolour(gold, silver), cup + '-cup-silver.webp')
        save(recolour(gold, bronze), cup + '-cup-bronze.webp')


if __name__ == '__main__':
    main(sys.argv[1:])
