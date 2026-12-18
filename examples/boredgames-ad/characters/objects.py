"""The everyday-object cast, drawn on the Beans' rig (same part names, so the
same acting plays on them): a beach ball, a folding ruler, a matchstick and a
bendy straw. Each characters/<name>/draw.py calls build('<name>')."""
import math, os
from shapely.geometry import Polygon, Point
# Bored Games' palette (boredgame.cc): lime, pink and green, with the plum ink.
LIME, LIME_D, PINK, PINK_D, GREEN, GREEN_D = '#DBFF7E', '#B5D957', '#F2A7C8', '#E2739F', '#2E7D5B', '#1F5C4A'
from beanlib import bean, face_spec, P, stroke, blob, wobble, shape, poly_d, INK, WHITE

GLOVE = WHITE
COMMON = dict(limb_r=7, limb_colour=INK, hand=24, hand_colour=GLOVE, foot=62, foot_colour=INK, hip_sep=26, neck_r=8, wob=3)


def clip(poly, other):
    g = poly.intersection(other)
    return poly_d(g) if not g.is_empty else ''


# ---------------------------------------------------------------- the beach ball
def ball_skull(S, x, y, w, h):
    body = shape('ellipse', x, y, w, h)
    d_body = wobble(body, 51, 16, 48)              # lumpy: it's half deflated
    from rigkit.vec import sample
    lumpy = Polygon(sample(d_body, 3)[0]).buffer(0)
    cx, cy = x + 40, y - h * .5                    # the valve; panels fan out from it
    out = [P(d_body, WHITE, None)]
    for a0, a1, c in ((-40, 30, GREEN), (30, 62, WHITE), (62, 98, PINK_D), (98, 132, LIME), (132, 175, WHITE), (175, 225, PINK)):
        pts = [(cx, cy)] + [(cx + math.cos(math.radians(a)) * 900, cy + math.sin(math.radians(a)) * 900) for a in range(a0, a1 + 1, 5)]
        d = clip(Polygon(pts), lumpy)
        if d:
            out.append(P(d, c, None))
    # creases where it sags
    out += [stroke(f'M{x - w * .32:.1f} {y + h * .05:.1f} Q{x - w * .22:.1f} {y + h * .18:.1f} {x - w * .1:.1f} {y + h * .22:.1f}', 6),
            stroke(f'M{x + w * .18:.1f} {y + h * .3:.1f} Q{x + w * .28:.1f} {y + h * .22:.1f} {x + w * .36:.1f} {y + h * .26:.1f}', 6),
            P(d_body)]
    return out


def ball_valve(S, x, y, w, h):
    vx, vy = x + 40, y - h * .5 + 8
    return [blob('rect', vx, vy - 14, 34, 36, '#F2EBDD', 60, .8), blob('ellipse', vx, vy - 34, 46, 18, '#F2EBDD', 61, .6),
            blob('ellipse', vx, vy - 36, 16, 8, INK, 62, .3, outline=False)]


# ---------------------------------------------------------------- the folding ruler
YELLOW = LIME


def ticks(x0, x1, y0, y1, step=18):
    out = []
    y = y0 + 10
    i = 0
    while y < y1 - 6:
        L = 22 if i % 5 == 0 else 12
        out.append(stroke(f'M{x0:.1f} {y:.1f} L{x0 + L:.1f} {y:.1f}', 4))
        out.append(stroke(f'M{x1:.1f} {y:.1f} L{x1 - L:.1f} {y:.1f}', 4))
        y += step
        i += 1
    return out


def ruler_torso(S, x, cy, w, h):
    r = shape('rect', x, cy, w, h)
    return [P(wobble(r, 70, 1.5, 40), YELLOW)] + ticks(x - w / 2 + 4, x + w / 2 - 4, cy - h / 2, cy + h / 2) + [P(wobble(r, 70, 1.5, 40))]


def ruler_skull(S, x, y, w, h):
    r = shape('rect', x, y, w, h)
    hinge = [blob('rect', x, y + h / 2 - 6, w * .9, 34, LIME_D, 71, 1), blob('ellipse', x, y + h / 2 - 6, 18, 18, '#B0B6C8', 72, .5)]
    return [P(wobble(r, 73, 1.5, 40), YELLOW)] + ticks(x - w / 2 + 4, x + w / 2 - 4, y - h / 2 + 140, y + h / 2 - 20) + [P(wobble(r, 73, 1.5, 40))] + hinge


def ruler_headset(S, x, y, w, h):
    top = y - h / 2
    ey = top + 70
    return [stroke(f'M{x - w * .75:.1f} {ey:.1f} Q{x:.1f} {top - 90:.1f} {x + w * .75:.1f} {ey:.1f}', 14),
            blob('rect', x - w * .75, ey + 6, 46, 72, '#6A6F86', 90, 1), blob('rect', x + w * .75, ey + 6, 46, 72, '#6A6F86', 91, 1),
            stroke(f'M{x + w * .75:.1f} {ey + 30:.1f} Q{x + w * .7:.1f} {ey + 96:.1f} {x + w * .2:.1f} {ey + 104:.1f}', 7),
            blob('ellipse', x + w * .18, ey + 104, 26, 22, '#3A3F58', 92, .8)]


# ---------------------------------------------------------------- the matchstick
WOOD = '#EBC48A'


def match_torso(S, x, cy, w, h):
    r = shape('rect', x, cy, w, h)
    grain = [stroke(f'M{x - 8:.1f} {cy - h * .3:.1f} L{x - 6:.1f} {cy + h * .2:.1f}', 3, '#C79A5C'),
             stroke(f'M{x + 10:.1f} {cy - h * .1:.1f} L{x + 9:.1f} {cy + h * .35:.1f}', 3, '#C79A5C')]
    return [P(wobble(r, 80, 1, 30), WOOD)] + grain + [P(wobble(r, 80, 1, 30))]


def match_skull(S, x, y, w, h):
    head = shape('egg', x, y, w, h)
    hi = shape('ellipse', x - w * .22, y - h * .26, w * .18, h * .16)
    return [P(wobble(head, 81, 3, 44), PINK_D), P(wobble(hi, 82, .8, 16), '#F7C2DA', None)]


def match_flame(S, side, x, y, w, h):
    top = y - h / 2 + 18
    if side < 0:   # the big outer flame
        d = (f'M{x - w * .48:.1f} {top + 40:.1f} Q{x - w * .7:.1f} {top - 120:.1f} {x - 10:.1f} {top - 230:.1f} '
             f'Q{x + 10:.1f} {top - 150:.1f} {x + 40:.1f} {top - 190:.1f} Q{x + w * .8:.1f} {top - 80:.1f} {x + w * .48:.1f} {top + 40:.1f} Z')
        return [P(d, '#FF8A1F', INK, 7)]
    d = (f'M{x - w * .28:.1f} {top + 30:.1f} Q{x - w * .38:.1f} {top - 70:.1f} {x:.1f} {top - 140:.1f} '
         f'Q{x + w * .42:.1f} {top - 60:.1f} {x + w * .28:.1f} {top + 30:.1f} Z')
    return [P(d, '#FFD23F', INK, 6)]


# ---------------------------------------------------------------- the bendy straw
def stripes(x, cy, w, h, seed):
    tube = shape('rect', x, cy, w, h).buffer(0)
    out = [P(wobble(tube, seed, 1, 40), WHITE)]
    for k in range(-6, 14):
        y0 = cy - h / 2 + k * 46
        band = Polygon([(x - w, y0), (x + w, y0 - w * .9), (x + w, y0 - w * .9 + 18), (x - w, y0 + 18)])
        d = clip(band, tube)
        if d:
            out.append(P(d, GREEN, None))
    out.append(P(wobble(tube, seed, 1, 40)))
    return out


def straw_torso(S, x, cy, w, h):
    return stripes(x, cy, w, h, 90)


def straw_skull(S, x, y, w, h):
    return stripes(x, y, w, h, 91)


def straw_tip(S, x, y, w, h):
    """The bendy end: accordion rings, then the short tube pointing up and right."""
    top = y - h / 2
    out = []
    for i in range(5):
        yy = top - 8 - i * 14
        out.append(blob('rect', x + i * 3, yy, w * 1.05, 16, WHITE, 100 + i, .5))
    ax, ay = x + 16, top - 76
    a = math.radians(-40)
    bx, by = ax + math.cos(a) * 120, ay + math.sin(a) * 120
    tip = Polygon([(ax - 30, ay + 10), (ax + 30, ay - 14), (bx + 26, by - 30 + 10), (bx - 20, by + 20)]).buffer(6)
    out.append(P(poly_d(tip), WHITE))
    for k in range(3):
        t = .25 + k * .28
        px, py = ax + (bx - ax) * t, ay + (by - ay) * t
        out.append(stroke(f'M{px - 18:.1f} {py + 14:.1f} L{px + 18:.1f} {py - 14:.1f}', 12, GREEN))
    out.append(blob('ellipse', bx + 4, by - 6, 46, 26, PINK, 105, .6))
    return out


SPECS = {
    'ball': dict(COMMON, seed=11, head='ellipse', head_w=390, head_h=330, body='none', body_w=1, body_h=1, neck=0, leg=96,
                 arm=150, shoulder_x=150, shoulder_dy=-110, head_sink=6, head_colour=WHITE, body_colour=WHITE,
                 skull_art=ball_skull, hair=ball_valve, hip_sep=40,
                 face=face_spec(eye_sep=64, eye_rx=48, eye_ry=40, eye_y=-6, pupil=.48, mouth_y=74, mouth_w=78, brow_w=70, brow_gap=14,
                                brow_thick=13, lid_colour=PINK_D)),
    'ruler': dict(COMMON, seed=12, head='rect', head_w=112, head_h=370, body='rect', body_w=112, body_h=330, hip_in=0, neck=0, neck_in=0,
                  head_sink=0, leg=150, arm=200, shoulder_x=50, shoulder_dy=40, head_colour=YELLOW, body_colour=YELLOW,
                  torso_art=ruler_torso, skull_art=ruler_skull, gear=ruler_headset,
                  face=face_spec(eye_sep=30, eye_rx=26, eye_ry=29, eye_y=-104, pupil=.5, mouth_y=-38, mouth_w=44, brow_w=46, brow_gap=10,
                                 brow_thick=14, lid_colour=LIME_D)),
    'match': dict(COMMON, seed=13, head='egg', head_w=150, head_h=176, body='rect', body_w=62, body_h=128, hip_in=0, neck=0, neck_in=0,
                  head_sink=26, leg=50, arm=96, shoulder_x=30, shoulder_dy=22, hand=21, foot=52, hip_sep=18, fists=True,
                  head_colour=PINK_D, body_colour=WOOD, torso_art=match_torso, skull_art=match_skull, steam_art=match_flame,
                  face=face_spec(eye_sep=30, eye_rx=20, eye_ry=22, eye_y=-6, pupil=.55, mouth_y=42, mouth_w=56, brow_w=40, brow_gap=8,
                                 brow_thick=13, lid_colour='#C4558A')),
    'straw': dict(COMMON, seed=14, head='rect', head_w=70, head_h=300, body='rect', body_w=70, body_h=330, hip_in=0, neck=0, neck_in=0,
                  head_sink=0, leg=112, arm=172, shoulder_x=32, shoulder_dy=34, head_colour=WHITE, body_colour=WHITE,
                  torso_art=straw_torso, skull_art=straw_skull, hair=straw_tip,
                  face=face_spec(eye_sep=26, eye_rx=22, eye_ry=27, eye_y=-50, pupil=.5, mouth_y=12, mouth_w=40, brow_w=34, brow_gap=8,
                                 brow_thick=10, lid_colour='#DCEBE3')),
}


def build(name, here):
    S = dict(SPECS[name], name=name, here=here, reference='reference-front.png')
    return bean(S)
