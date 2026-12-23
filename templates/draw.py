# __NAME__: a starter character made by `rigkit init`. Replace the shapes with
# your own drawing; keep the part and joint names (rigkit.biped lists them)
# and every pose in the biped preset works.
#
#   python3 draw.py              write __NAME__.rig.json (then: rigkit build, rigkit check)
#                                (rigkit build writes the animated SVG; --rive also
#                                exports the optional Rive fallback .riv)
#   python3 draw.py --preview    also preview-<view>.png for each view
#   python3 draw.py --parts      also parts/ for the editor (rigkit editor)
#
# Coordinates are stage pixels on a 700 x 1000 canvas, y down, feet on y 950.
# Put a reference image per view beside this file (reference-<view>.png,
# 700 x 1000; Generate makes them) to see it next to the drawing in previews.
import os, sys

# The views this character is drawn in, in order (the project's views:
# rigkit.project.json "views.drawn"): (name, kind), kind one of front,
# quarter, back (drawn with the front's parts) or side (the side's parts).
# The first front-like view has the plain part names; another one starts as a
# copy of the front drawing with its name as a prefix: redraw it from its
# reference (reference-<name>.png).
VIEWS = __VIEWS__

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '__KIT_PYTHON__'))  # rigkit, if not pip-installed
from rigkit import Character, biped  # noqa: E402
from rigkit.vec import capsule, capsule_open, ellipse, fill, line, set_style  # noqa: E402

COAT = '#8FC1E3'
FAR = '#76A8CC'        # far limbs in the side view, a shade darker
CREAM = '#F6F1E6'
SHOE = '#E9E1D0'       # the far shoe in the side view, a shade darker than CREAM
PINK = '#F59AA6'
INK = '#28323C'
MOUTH = '#5A2430'
WHITE = '#FFFFFF'
set_style(ink=INK, line=5)
CX = 350


def mx(x):
    return 2 * CX - x


def shoe_front(ax, out):
    """A shoe seen from the front: a flat sole on the ground (y 957), the toe
    turned out a little (out: -1 left, 1 right), the ankle at (ax, 905)."""
    x = ax + 8 * out
    return [fill(f'M{x - 46} 955 Q{x - 54} 922 {x - 18} 912 L{x + 18} 912 Q{x + 54} 922 {x + 46} 955 Z', CREAM)]


def shoe_side(ax, color):
    """A shoe seen from the side, toe forward (right): the heel under the
    ankle (ax, 905), a flat sole on the ground (y 957)."""
    return [fill(f'M{ax - 26} 914 Q{ax - 34} 956 {ax - 12} 956 L{ax + 62} 956 Q{ax + 86} 954 {ax + 80} 934 Q{ax + 72} 914 {ax + 34} 912 Z', color)]


def limb(a, b, r1, r2, color, child=True):
    """A limb segment. A child segment (forearm, shin) gets no outline on its
    start cap, so it sits cleanly over its parent's end when bent."""
    if child:
        return [fill(capsule(*a, *b, r1, r2), color, False), line(capsule_open(*a, *b, r1, r2))]
    return [fill(capsule(*a, *b, r1, r2), color)]


# ---- front view (back to front within each part) ----------------------------
HIP_L, KNEE_L, SH_L, EL_L = (310, 760), (305, 850), (250, 560), (225, 650)
HIP_R, KNEE_R, SH_R, EL_R = (mx(310), 760), (mx(305), 850), (mx(250), 560), (mx(225), 650)
P = {
    'tail': [fill(capsule(400, 770, 540, 700, 20, 11), COAT)],
    'torso': [fill(ellipse(CX, 640, 125, 150), COAT), fill(ellipse(CX, 680, 72, 98), CREAM, False)],
    'thigh-l': limb(HIP_L, KNEE_L, 34, 30, COAT, child=False),
    'thigh-r': limb(HIP_R, KNEE_R, 34, 30, COAT, child=False),
    'shin-l': limb(KNEE_L, (300, 910), 30, 28, COAT),
    'shin-r': limb(KNEE_R, (mx(300), 910), 30, 28, COAT),
    'foot-l': shoe_front(300, -1),
    'foot-r': shoe_front(mx(300), 1),
    'upper-arm-l': limb(SH_L, EL_L, 30, 27, COAT, child=False),
    'upper-arm-r': limb(SH_R, EL_R, 30, 27, COAT, child=False),
    'forearm-l': limb(EL_L, (215, 725), 27, 25, COAT) + [fill(ellipse(214, 742, 32, 30), CREAM)],
    'forearm-r': limb(EL_R, (mx(215), 725), 27, 25, COAT) + [fill(ellipse(mx(214), 742, 32, 30), CREAM)],
    'ear-l': [fill(ellipse(225, 195, 62, 78), COAT), fill(ellipse(225, 205, 36, 48), PINK, False)],
    'ear-r': [fill(ellipse(mx(225), 195, 62, 78), COAT), fill(ellipse(mx(225), 205, 36, 48), PINK, False)],
    'head': [fill(ellipse(CX, 330, 175, 155), COAT), fill(ellipse(CX, 400, 95, 62), CREAM, False)],
    'blush': [fill(ellipse(240, 395, 28, 14), PINK, False), fill(ellipse(mx(240), 395, 28, 14), PINK, False)],
    'eye-white-l': [fill(ellipse(295, 318, 38, 48), WHITE, width=4)],
    'eye-white-r': [fill(ellipse(mx(295), 318, 38, 48), WHITE, width=4)],
    'pupil-l': [fill(ellipse(300, 328, 16, 22), INK, False)],
    'pupil-r': [fill(ellipse(mx(300), 328, 16, 22), INK, False)],
    'brow-l': [line('M262 252 Q295 234 328 248', 6)],
    'brow-r': [line(f'M{mx(262)} 252 Q{mx(295)} 234 {mx(328)} 248', 6)],
    'nose': [fill(ellipse(CX, 382, 18, 13), PINK, width=4)],
    'mouth-smile': [line('M312 410 Q350 446 388 410')],
    'mouth-flat': [line('M322 426 L378 426')],
    'mouth-o': [fill(ellipse(CX, 428, 17, 21), MOUTH, width=4)],
    'mouth-pant': [fill('M318 408 Q350 404 382 408 Q376 444 350 448 Q324 444 318 408 Z', MOUTH, width=4),
                   fill('M336 432 Q350 428 364 432 L362 466 Q350 476 338 466 Z', PINK, width=3)],
    'sweat': [fill('M520 170 Q536 200 532 214 Q520 228 508 214 Q504 200 520 170 Z', '#7CC7FF', width=4)],
}
JOINTS = {
    'rig': (CX, 950), 'tail': (400, 770), 'torso': (CX, 780), 'head': (CX, 470),
    'earL': (240, 245), 'earR': (mx(240), 245), 'blush': (CX, 395), 'eyes': (CX, 318), 'pupils': (CX, 328),
    'browL': (295, 248), 'browR': (mx(295), 248), 'mouth': (CX, 420), 'sweat': (520, 200),
    'armL': SH_L, 'foreL': EL_L, 'armR': SH_R, 'foreR': EL_R,
    'legL': HIP_L, 'shinL': KNEE_L, 'legR': HIP_R, 'shinR': KNEE_R,
    'footL': (300, 910), 'footR': (mx(300), 910),
}

# ---- side view, facing right ------------------------------------------------
S_HIP, S_KNEE, S_SH, S_EL = (340, 760), (340, 850), (350, 560), (345, 650)
FAR_DX = 22
far = lambda p: (p[0] + FAR_DX, p[1])


def side_leg(dx, color):
    hip, knee = (S_HIP[0] + dx, S_HIP[1]), (S_KNEE[0] + dx, S_KNEE[1])
    return limb(hip, knee, 34, 30, color, child=False), limb(knee, (knee[0] + 2, 910), 30, 28, color)


def side_arm(dx, color):
    sh, el = (S_SH[0] + dx, S_SH[1]), (S_EL[0] + dx, S_EL[1])
    return limb(sh, el, 28, 26, color, child=False), limb(el, (el[0], 725), 26, 24, color) + [fill(ellipse(el[0] + 4, 742, 30, 28), CREAM)]


S = {'s-tail': [fill(capsule(250, 770, 130, 700, 20, 11), COAT)]}
S['s-thigh-f'], S['s-shin-f'] = side_leg(FAR_DX, FAR)
S['s-foot-f'] = shoe_side(S_KNEE[0] + FAR_DX + 2, SHOE)
S['s-arm-f'], S['s-fore-f'] = side_arm(FAR_DX, FAR)
S['s-torso'] = [fill(ellipse(340, 640, 110, 150), COAT), fill(ellipse(395, 675, 46, 92), CREAM, False)]
S['s-thigh-n'], S['s-shin-n'] = side_leg(0, COAT)
S['s-foot-n'] = shoe_side(S_KNEE[0] + 2, CREAM)
S['s-arm-n'], S['s-fore-n'] = side_arm(0, COAT)
S['s-ear-f'] = [fill(ellipse(330, 190, 55, 72), FAR)]
S['s-head'] = [fill(ellipse(365, 330, 165, 150), COAT), fill(ellipse(470, 395, 70, 50), CREAM, False)]
S['s-ear-n'] = [fill(ellipse(255, 205, 58, 75), COAT), fill(ellipse(255, 213, 33, 46), PINK, False)]
S['s-eye'] = [fill(ellipse(450, 312, 32, 46), WHITE, width=4)]
S['s-pupil'] = [fill(ellipse(463, 322, 14, 20), INK, False)]
S['s-brow'] = [line('M420 250 Q450 236 480 252', 6)]
S['s-nose'] = [fill(ellipse(528, 368, 17, 13), PINK, width=4)]
S['s-mouth-smile'] = [line('M466 410 Q496 432 524 404')]
S['s-mouth-flat'] = [line('M478 420 L520 418')]
S['s-mouth-open'] = [fill(ellipse(498, 418, 16, 18), MOUTH, width=4)]
SIDE_JOINTS = {
    'sRig': (CX, 950), 'sTail': (250, 770), 'sTorso': (340, 780), 'sHead': (360, 470),
    'sEyes': (450, 312), 'sPupil': (463, 322), 'sMouth': (498, 415),
    'sArmN': S_SH, 'sForeN': S_EL, 'sArmF': far(S_SH), 'sForeF': far(S_EL),
    'sLegN': S_HIP, 'sShinN': S_KNEE, 'sLegF': far(S_HIP), 'sShinF': far(S_KNEE),
    'sFootN': (S_KNEE[0] + 2, 910), 'sFootF': far((S_KNEE[0] + 2, 910)),
}

# ---- the rig --------------------------------------------------------------------
# A 100 x 120 box with the feet at (50, 116); ear tip to sole (y 117 to 957)
# becomes 112 rig units. Outlines are doubled so they still read when small.
ch = Character('__NAME__', box=(100, 120), scale=112 / (957 - 117), feet=(50, 116), stroke_scale=2)
prefixes, plain = [], False
for name, kind in VIEWS:
    if kind == 'side':
        root = biped.side(S, SIDE_JOINTS)
    else:
        prefix = '' if not plain else f'{name}_'
        plain = True
        if prefix:
            prefixes.append(prefix)
        root = biped.front(P, JOINTS, prefix=prefix)
    ch.view(name, root, feet=(CX, 950), reference=f'reference-{name}.png')
ch.group('mouth', biped.groups(prefixes)['mouth'])
ch.run()
