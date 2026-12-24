"""Traces a logo picture (transparent background) into polygon outlines for scripts/build-voxel-suicart.mjs, which
extrudes them into a 3D badge that stays sharp at any distance.
Owner-supplied Sui logo (2026-11-24): art-source/karts/sui-logo.png -> art-source/karts/sui-logo.json.
Output: {"aspect": width/height, "loops": [[[x, y], ...], ...]} in a box of height 1 centred on the origin, y up.
The first loop is the outline, the rest are its holes (counter-clockwise outline, clockwise holes).
Usage: python3 scripts/trace-logo.py <logo.png> <out.json> [tolerance_px=0.8]
"""
import json, sys
import numpy as np
from PIL import Image
from skimage import measure

src, out = sys.argv[1], sys.argv[2]
tol = float(sys.argv[3]) if len(sys.argv) > 3 else 0.8
alpha = np.asarray(Image.open(src).convert('RGBA'))[:, :, 3].astype(float) / 255
alpha = np.pad(alpha, 2)  # closed contours even where the logo touches the edge
loops = [measure.approximate_polygon(c, tol) for c in measure.find_contours(alpha, 0.5)]
loops = [l for l in loops if len(l) >= 4]

def area(l):  # shoelace on (x, y) with y up
    x, y = l[:, 1], -l[:, 0]
    return 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)

loops.sort(key=lambda l: -abs(area(l)))
pts = np.vstack(loops)
xmin, xmax, ymin, ymax = pts[:, 1].min(), pts[:, 1].max(), -pts[:, 0].max(), -pts[:, 0].min()
h = ymax - ymin
res = []
for n, l in enumerate(loops):
    a = area(l)
    if (n == 0) != (a > 0):  # outline counter-clockwise, holes clockwise
        l = l[::-1]
    res.append([[round((p[1] - (xmin + xmax) / 2) / h, 5), round((-p[0] - (ymin + ymax) / 2) / h, 5)] for p in l[:-1]])
json.dump({'source': src.split('/')[-1], 'aspect': round((xmax - xmin) / h, 5), 'loops': res}, open(out, 'w'))
print(out, 'loops', [len(l) for l in res], 'aspect', round((xmax - xmin) / h, 3))
