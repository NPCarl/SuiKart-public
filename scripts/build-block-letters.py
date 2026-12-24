#!/usr/bin/env python3
"""Outlines of the display font's capitals, for 3D letters (src/tracks/shared/blockLetters.ts).
The Reef Record board's pop-out letters are extruded from Montserrat Black Italic, the font the
game's titles use (src/ui/fonts, SIL Open Font License). This writes the outline of each capital the signs use as
path commands, in thousandths of an em with y up, to src/tracks/shared/blockLetterGlyphs.ts. Only those letters ship (the game's
JavaScript has a size budget, scripts/check-weight.mjs): give a new sign's text to add its letters. Needs fontTools
and brotli (pip install fonttools brotli).
    python3 scripts/build-block-letters.py "REEF RECORD"
"""
import sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / 'src/ui/fonts/montserrat-latin-900-italic.woff2'
OUT = ROOT / 'src/tracks/shared/blockLetterGlyphs.ts'

font = TTFont(FONT)
upm = font['head'].unitsPerEm
cmap, glyphs, hmtx = font.getBestCmap(), font.getGlyphSet(), font['hmtx']


def num(v: float) -> str:
    # Whole thousandths of an em (3 mm on a 2 m letter): the shortest text for the size budget.
    return str(round(v * 1000 / upm))


lines = []
# The letters of every sign that uses them (the Reef Record board), and any given on the command line.
SIGNS = ['REEF RECORD', *sys.argv[1:]]
letters = sorted({ch for text in SIGNS for ch in text.upper() if 'A' <= ch <= 'Z'})
for ch in letters:
    name = cmap[ord(ch)]
    pen = SVGPathPen(glyphs, ntos=lambda v: num(v))
    glyphs[name].draw(pen)
    # In the repo's Prettier style (the outlines are longer than a line, so each letter opens out).
    lines.append(f"  {ch}: {{\n    adv: {num(hmtx[name][0])},\n    d: '{pen.getCommands()}',\n  }},")

OUT.write_text(
    '// Made by scripts/build-block-letters.py from Montserrat Black Italic (SIL Open Font License): do not edit.\n'
    '// The capitals the signs use: each with its advance and its outline as path commands (M, L, Q, Z), in thousandths of an em, y up.\n'
    'export const BLOCK_GLYPHS: Record<string, { adv: number; d: string }> = {\n' + '\n'.join(lines) + '\n};\n'
)
print(f'wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size} bytes)')
