"""The end card on the billboard, as a vector prop, so a rigkit scenario can show it
(the hand-written scene uses an HTML card with the site's own game icons instead).
Text is shaped with HarfBuzz (Vazirmatn) and drawn as outlines; the QR code is the
Telegram bot's, one square per module (qr.txt: make it with the qrcode package).
python3 draw.py [--preview]     needs: pip install uharfbuzz fonttools"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import propslib  # noqa: E402
from propslib import P, Part, character  # noqa: E402
import uharfbuzz as hb  # noqa: E402
from fontTools.ttLib import TTFont  # noqa: E402
from fontTools.pens.svgPathPen import SVGPathPen  # noqa: E402
from fontTools.pens.transformPen import TransformPen  # noqa: E402

W, H = 842, 468            # twice the card's size on the billboard
F = (W / 2, H)
GREEN_D, LIME, PINK, CREAM = '#081B16', '#DBFF7E', '#F2A7C8', '#F4F1E8'
FONTS = os.path.expanduser('~/Library/Fonts')


class Font:
    def __init__(self, file):
        path = os.path.join(FONTS, file)
        self.tt = TTFont(path)
        self.face = hb.Face(open(path, 'rb').read())
        self.hb = hb.Font(self.face)
        self.upem = self.face.upem
        self.gs = self.tt.getGlyphSet()
        self.order = self.tt.getGlyphOrder()

    def run(self, text, rtl):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        if rtl:
            buf.direction, buf.script, buf.language = 'rtl', 'Arab', 'fa'
        hb.shape(self.hb, buf, {})
        return buf.glyph_infos, buf.glyph_positions

    def width(self, text, size, rtl=False):
        _, pos = self.run(text, rtl)
        return sum(p.x_advance for p in pos) * size / self.upem

    def path(self, text, size, x, base, rtl=False):
        """SVG path data for the text, its left edge at x and baseline at base."""
        infos, pos = self.run(text, rtl)
        k = size / self.upem
        pen = SVGPathPen(self.gs)
        pen_x = 0
        for i, p in zip(infos, pos):
            g = self.order[i.codepoint]
            tp = TransformPen(pen, (k, 0, 0, -k, x + (pen_x + p.x_offset) * k, base - p.y_offset * k))
            self.gs[g].draw(tp)
            pen_x += p.x_advance
        return clean(pen.getCommands())


def clean(d):
    """Absolute M/L/Q/C/Z only, spaced out (rigkit's path reader wants that): H and V become L."""
    import re
    toks = re.findall(r'[MLQCZHVmlqczhv]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?', d)
    out, i, cmd, cx, cy = [], 0, None, 0.0, 0.0
    while i < len(toks):
        t = toks[i]
        if t.isalpha():
            cmd = t; i += 1
            if cmd in 'Zz':
                out.append('Z')
            continue
        n = {'M': 2, 'L': 2, 'Q': 4, 'C': 6, 'H': 1, 'V': 1}[cmd]
        v = [float(x) for x in toks[i:i + n]]; i += n
        if cmd == 'H':
            cx = v[0]; out.append(f'L {cx:.2f} {cy:.2f}')
        elif cmd == 'V':
            cy = v[0]; out.append(f'L {cx:.2f} {cy:.2f}')
        else:
            out.append(cmd + ' ' + ' '.join(f'{x:.2f}' for x in v)); cx, cy = v[-2], v[-1]
            if cmd == 'M':
                cmd = 'L'
    return ' '.join(out)


def text(font, s, size, cx, base, colour, rtl=False):
    w = font.width(s, size, rtl)
    return P(font.path(s, size, cx - w / 2, base, rtl), colour, None), w


def rect(x, y, w, h, colour, r=0):
    if not r:
        return P(clean(f'M{x} {y} H{x + w} V{y + h} H{x} Z'), colour, None)
    return P(clean(f'M{x + r} {y} H{x + w - r} Q{x + w} {y} {x + w} {y + r} V{y + h - r} Q{x + w} {y + h} {x + w - r} {y + h} '
             f'H{x + r} Q{x} {y + h} {x} {y + h - r} V{y + r} Q{x} {y} {x + r} {y} Z'), colour, None)


def card():
    bold, semi, reg = Font('Vazirmatn-Bold.ttf'), Font('Vazirmatn-SemiBold.ttf'), Font('Vazirmatn-Regular.ttf')
    art = [rect(0, 0, W, H, GREEN_D, 30)]
    # wordmark: a dice and "Bored Games."
    wm, w = text(bold, 'Bored Games', 54, W / 2 + 30, 92, CREAM)
    x0 = W / 2 + 30 - w / 2
    art += [wm, rect(x0 + w + 4, 80, 12, 12, LIME, 3)]
    art += [rect(x0 - 66, 46, 50, 50, LIME, 10)] + [rect(x0 - 66 + dx - 5, 46 + dy - 5, 10, 10, GREEN_D, 5)
                                                     for dx, dy in ((14, 14), (36, 14), (14, 36), (36, 36), (25, 25))]
    # the headline, in two colours (right to left: the lime half is on the right)
    a, b = 'حوصله‌ات سر رفته؟ ', 'بازی کن!'
    wa, wb = bold.width(a, 66, True), bold.width(b, 66, True)
    left = W / 2 - (wa + wb) / 2
    art += [P(bold.path(b, 66, left, 186, True), PINK, None), P(bold.path(a, 66, left + wb, 186, True), LIME, None)]
    art.append(text(reg, 'در مرورگر یا مستقیماً در تلگرام و بله، با دوستات بازی کن', 28, W / 2, 238, CREAM, True)[0])
    # QR code for the Telegram bot, then the link and the site
    rows = open(os.path.join(HERE, 'qr.txt')).read().split()
    n, cell, qx, qy = len(rows), 7, 214, 272
    art.append(rect(qx - 14, qy - 14, n * cell + 28, n * cell + 28, '#FFFFFF', 12))
    sq = lambda X, Y: f'M {X} {Y} L {X + cell} {Y} L {X + cell} {Y + cell} L {X} {Y + cell} Z '
    d = ''.join(sq(qx + x * cell, qy + y * cell) for y, r in enumerate(rows) for x, c in enumerate(r) if c == '1')
    art.append(P(d.strip(), GREEN_D, None))
    lx = qx + n * cell + 40
    pill, pw = text(bold, 't.me/Boredgbot', 40, 0, 0, GREEN_D)
    art += [rect(lx, 300, pw + 44, 64, PINK, 20), P(bold.path('t.me/Boredgbot', 40, lx + 22, 345), GREEN_D, None),
            P(semi.path('boredgame.cc', 36, lx + 6, 418), LIME, None)]
    return Part('rig', F, [Part('card', F, art)])


propslib_character = character('card', (W, H), F, card(), HERE)
propslib_character.run()
