# Example prop: a treasure chest, seen from above at a slant. Props don't
# need a preset's part names: build the tree with Part yourself and give the
# prop its own states and poses (anim.js, wired in ../../rigkit.config.js).
#
#   python3 draw.py [--preview] [--parts]
import os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'python'))  # rigkit, without installing
from rigkit import Character, Part  # noqa: E402
from rigkit.vec import ellipse, fill, line, set_style  # noqa: E402

WOOD = '#B9733E'
WOOD_DARK = '#8E5530'
BAND = '#E8B84A'
BAND_DARK = '#B88A2A'
GLOW = '#FFE58A'
INK = '#2E2018'
set_style(ink=INK, line=6)

def rrect(x0, y0, x1, y1, r):
    return (f'M{x0 + r} {y0} L{x1 - r} {y0} Q{x1} {y0} {x1} {y0 + r} L{x1} {y1 - r} Q{x1} {y1} {x1 - r} {y1} '
            f'L{x0 + r} {y1} Q{x0} {y1} {x0} {y1 - r} L{x0} {y0 + r} Q{x0} {y0} {x0 + r} {y0} Z')

shadow = f'<path d="{ellipse(200, 338, 140, 30)}" fill="#1E1A16" opacity="0.22"/>'
glow = [f'<path d="{ellipse(200, 196, 104, 40)}" fill="{GLOW}" opacity="0.9"/>',
        line('M200 150 L200 92', 8, GLOW), line('M150 160 L118 112', 8, GLOW), line('M250 160 L282 112', 8, GLOW)]
inside = [fill(rrect(96, 176, 304, 226, 14), WOOD_DARK)]
base = [fill(rrect(90, 196, 310, 330, 18), WOOD),
        fill(rrect(118, 196, 142, 330, 4), BAND), fill(rrect(258, 196, 282, 330, 4), BAND),
        line('M96 262 L304 262', 4, WOOD_DARK)]
lock = [fill(rrect(184, 214, 216, 254, 6), BAND), fill(ellipse(200, 232, 5, 7), INK, False)]
lid = [fill('M86 210 L86 168 C86 130 140 118 200 118 C260 118 314 130 314 168 L314 210 Z', WOOD),
       fill('M114 208 L114 166 C114 140 126 126 142 122 L142 208 Z', BAND, False),
       fill('M258 208 L258 122 C274 126 286 140 286 166 L286 208 Z', BAND, False),
       line('M86 210 L86 168 C86 130 140 118 200 118 C260 118 314 130 314 168 L314 210 Z')]

chest = Character('chest', box=(48, 48), scale=44 / (370 - 110), feet=(24, 24 + (338 - 240) * 44 / 260), stroke_scale=1.6, stage=(400, 400))
chest.view('front', Part('rig', (200, 338), [
    shadow,
    Part('body', (200, 330), [
        inside,
        Part('glow', (200, 196), glow, opacity=0),
        base,
        Part('lock', (200, 214), lock),
        Part('lid', (200, 124), lid),   # hinged along its far edge: opening flips it up and back
    ]),
]), feet=(200, 338), reference='reference.png')
chest.run()
