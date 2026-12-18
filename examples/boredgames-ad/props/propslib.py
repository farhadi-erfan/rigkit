"""The ad's props, in the Beans' hand-drawn style, at the Beans' scale."""
import math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'characters'))
from beanlib import P, stroke, blob, wobble, shape, SCALE, INK, WHITE  # noqa: E402
from rigkit import Character, Part  # noqa: E402

# Bored Games' palette (boredgame.cc): lime, pink and green.
GOLD = '#DBFF7E'
RED = '#2E7D5B'
RED_DARK = '#1F5C4A'
METAL = '#3A3F58'
METAL_LIGHT = '#6A7192'


def wheel(name, x, y, r, seed):
    spokes = [stroke(f'M{x + math.cos(a) * r * .25:.1f} {y + math.sin(a) * r * .25:.1f} L{x + math.cos(a) * r * .8:.1f} {y + math.sin(a) * r * .8:.1f}', 7)
              for a in (0, 2.1, 4.2)]
    return Part(name, (x, y), [blob('ellipse', x, y, 2 * r, 2 * r, METAL, seed, 1.5), *spokes,
                               blob('ellipse', x, y, r * .5, r * .5, GOLD, seed + 1, .5)])


def character(name, stage, feet, root, here):
    ch = Character(name, box=(stage[0] * SCALE, stage[1] * SCALE), scale=SCALE,
                   feet=(feet[0] * SCALE, feet[1] * SCALE), stroke_scale=1, stage=stage, here=here)
    ch.view('front', root, feet=feet)
    return ch


def billboard(here):
    W, H = 1200, 1200
    F = (600, 1150)
    shadow = P(wobble(shape('ellipse', 600, 1150, 820, 40), 2, 1), '#000', None, opacity=.13)
    base = [blob('rect', 600, 1075, 700, 44, METAL, 5, 2),
            blob('rect', 390, 950, 34, 250, METAL_LIGHT, 6, 1.5), blob('rect', 810, 950, 34, 250, METAL_LIGHT, 7, 1.5)]
    board = [blob('rect', 600, 585, 800, 530, '#F2A7C8', 8, 3),
             blob('rect', 600, 585, 720, 452, '#FFFDF6', 9, 2)]
    bulbs = [blob('ellipse', 240 + i * 60, 322, 26, 26, '#FFF3B0', 20 + i, .6) for i in range(13)]
    # The curtain hangs from the valance and gathers upward when pulled (sy about its top).
    folds = []
    for i in range(7):
        x = 250 + i * 116
        folds.append(stroke(f'M{x:.1f} 380 Q{x + 20:.1f} 560 {x - 6:.1f} 720 Q{x - 18:.1f} 800 {x + 8:.1f} 858', 6, RED_DARK))
    drape = (f'M200 360 L1000 360 L1004 860 Q950 880 900 860 Q850 880 800 860 Q750 880 700 860 Q650 880 600 860 '
             f'Q550 880 500 860 Q450 880 400 860 Q350 880 300 860 Q250 880 196 860 Z')
    fringe = ''.join(f'L{204 + i * 25:.1f} {878 if i % 2 else 866:.1f} ' for i in range(33))
    curtain = [P(drape, RED), *folds, P(f'M196 856 {fringe} L1004 856 Z', GOLD), P(drape)]
    valance = [P('M180 320 L1020 320 L1020 380 Q960 420 900 380 Q840 420 780 380 Q720 420 660 380 Q600 420 540 380 '
                 'Q480 420 420 380 Q360 420 300 380 Q240 420 180 380 Z', RED_DARK)]
    rope = [stroke('M1012 380 Q1030 560 1040 760', 9, GOLD), stroke('M1012 380 Q1030 560 1040 760', 3, '#8FB23E'),
            blob('ellipse', 1040, 790, 36, 60, GOLD, 30, 1.5), stroke('M1028 808 L1024 840 M1040 812 L1040 846 M1052 808 L1056 840', 5, '#8FB23E')]
    root = Part('rig', F, [
        Part('shadow', F, [shadow]),
        Part('frame', (600, 1060), [
            *base,
            Part('board', (600, 820), board + [Part('bulbs', (600, 322), bulbs)]),
            Part('curtain', (600, 360), curtain),
            Part('valance', (600, 350), valance),
            Part('rope', (1012, 380), rope),
        ]),
        wheel('wheelL', 380, 1110, 40, 40), wheel('wheelR', 820, 1110, 40, 42),
    ])
    return character('billboard', (W, H), F, root, here)


def spot(here):
    W, H = 600, 1100
    F = (300, 1050)
    shadow = P(wobble(shape('ellipse', 300, 1050, 300, 26), 2, 1), '#000', None, opacity=.13)
    legs = [stroke('M300 700 L170 1044', 12), stroke('M300 700 L430 1044', 12), stroke('M300 700 L300 1040', 12),
            blob('ellipse', 170, 1044, 34, 16, METAL, 3, .5), blob('ellipse', 430, 1044, 34, 16, METAL, 4, .5)]
    pole = [blob('rect', 300, 610, 26, 200, METAL_LIGHT, 5, 1)]
    yoke = [stroke('M240 470 Q300 600 360 470', 14), stroke('M240 470 Q300 600 360 470', 6, METAL_LIGHT)]
    # The lamp points down-left, toward centre stage.
    lamp_body = [blob('rect', 320, 470, 210, 140, METAL, 6, 2), blob('rect', 410, 470, 30, 110, METAL_LIGHT, 7, 1),
                 stroke('M270 412 L270 400 M310 412 L310 396 M350 412 L350 400', 7)]
    lens = blob('ellipse', 212, 470, 54, 138, '#FFF6C2', 8, 1.5)
    glow = [P(wobble(shape('ellipse', 200, 470, 120, 210), 9, 4), '#FFF3A0', None, opacity=.55),
            blob('ellipse', 212, 470, 54, 138, '#FFFFFF', 10, 1.5)]
    root = Part('rig', F, [Part('shadow', F, [shadow]), *legs, Part('pole', (300, 700), pole + yoke + [
        Part('lamp', (300, 470), lamp_body + [lens, Part('glow', (212, 470), glow, opacity=0)])])])
    return character('spot', (W, H), F, root, here)


def cannon(here):
    W, H = 600, 600
    F = (300, 560)
    shadow = P(wobble(shape('ellipse', 300, 560, 330, 26), 2, 1), '#000', None, opacity=.13)
    cart = [blob('rect', 300, 470, 260, 100, '#F2A7C8', 5, 2), stroke('M190 470 L410 470', 5, '#E2739F')]
    stars = [P('M260 480 L268 496 L286 498 L272 508 L276 526 L260 516 L244 526 L248 508 L234 498 L252 496 Z', GOLD, INK, 4)]
    barrel_d = 'M260 450 L430 270 L500 336 L330 500 Z'
    barrel = [P(barrel_d, '#2E7D5B'), stroke('M300 410 L380 486', 6, '#1F5C4A'), stroke('M360 350 L440 426', 6, '#1F5C4A'),
              P(barrel_d), blob('ellipse', 466, 302, 70, 110, '#2B2233', 3, 1)]
    barrel_g = f'<g>{"".join(barrel)}</g>'
    rim = [P('M418 256 L516 350', 'none', INK, 18), P('M418 256 L516 350', 'none', GOLD, 10)]
    puff = [blob('ellipse', 520, 250, 60, 50, WHITE, 11, 3), blob('ellipse', 556, 224, 36, 30, WHITE, 12, 2)]
    confetti = [P(f'M{530 + dx} {230 + dy} L{544 + dx} {234 + dy} L{541 + dx} {246 + dy} L{527 + dx} {242 + dy} Z', c, INK, 3) for dx, dy, c in ((0, 0, GOLD), (20, -20, '#F2A7C8'))]
    button = [blob('rect', 190, 412, 50, 30, METAL, 13, .5), blob('ellipse', 190, 392, 56, 34, RED, 14, 1)]
    root = Part('rig', F, [
        Part('shadow', F, [shadow]),
        Part('cart', (300, 540), [
            Part('barrel', (300, 470), [barrel_g] + rim + [Part('puff', (520, 250), puff + confetti, opacity=0)]),
            *cart, *stars,
            Part('button', (190, 420), button),
        ]),
        wheel('cwheelL', 220, 530, 32, 44), wheel('cwheelR', 380, 530, 32, 46),
    ])
    return character('cannon', (W, H), F, root, here)
