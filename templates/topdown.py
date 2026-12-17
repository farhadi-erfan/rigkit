# __NAME__: a top-down starter character made by `rigkit init --topdown`.
# Seen from above at a slant, in three views: down (facing the camera), up
# (its back) and side (facing right; mirrored for left). Replace the shapes
# with your own; keep the art and joint names (rigkit.topdown lists them).
#
#   python3 draw.py              write __NAME__.rig.json (then: rigkit build, rigkit check)
#                                (rigkit build writes the animated SVG; --rive also
#                                exports the optional Rive fallback .riv)
#   python3 draw.py --preview    also preview-down.png / -up.png / -side.png
#   python3 draw.py --parts      also parts/ for the editor (rigkit editor)
#
# Stage: 600 x 600 pixels, y down. The shadow's centre (300, 520) is where the
# character stands; it lands a little below the box's centre.
import os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '__KIT_PYTHON__'))  # rigkit, if not pip-installed
from rigkit import Character, topdown  # noqa: E402
from rigkit.eyes import Eye  # noqa: E402
from rigkit.vec import capsule, ellipse, fill, line, set_style  # noqa: E402

SKIN = '#F5C9A0'
SHIRT = '#3FA7A0'
SHIRT_DARK = '#2F8580'
HAT = '#E0573B'
HAT_DARK = '#B8432C'
HAIR = '#6B4A34'
BOOT = '#5A4034'
BOOT_DARK = '#46322A'
INK = '#2B2420'
CHEEK = '#F29C8C'
set_style(ink=INK, line=6)
CX = 300


def mx(x):
    return 2 * CX - x


def shadow(rx):
    return f'<path d="{ellipse(CX, 520, rx, 34)}" fill="#1E1A16" opacity="0.22"/>'


def arm(sh, hand, color):
    return [fill(capsule(*sh, *hand, 28, 24), color)]


def hand(at):
    # Its own art (hand-l, ...), so the up view can hide it when the arm reaches away.
    return [fill(ellipse(at[0], at[1] + 12, 24, 22), SKIN)]


def ear(cx, cy, color, inner=True):
    # Centred on the skull's edge: half the ear is inside the head, which is
    # drawn over it, so only the outer half shows - never a whole disc.
    return [fill(ellipse(cx, cy, 26, 34), color)] + ([fill(ellipse(cx - 4 if cx < CX else cx + 4, cy, 13, 20), CHEEK, False)] if inner else [])


# One eye design for every view (solid ink eyes), so the side view's eye
# matches the front's: same size, same shape.
EYE = Eye(17, 25, white=None)

CAP_TOP = 'M150 236 C150 120 226 74 300 74 C374 74 450 120 450 236 C400 206 200 206 150 236 Z'

# ---- down: facing the camera ----------------------------------------------------
P = {
    'shadow': [shadow(120)],
    'foot-l': [fill(ellipse(255, 500, 40, 28), BOOT)],
    'foot-r': [fill(ellipse(mx(255), 500, 40, 28), BOOT)],
    'body': [fill(ellipse(CX, 412, 96, 92), SHIRT), line('M240 452 Q300 470 360 452', 5)],
    'arm-l': arm((214, 372), (194, 448), SHIRT),
    'arm-r': arm((mx(214), 372), (mx(194), 448), SHIRT),
    'hand-l': hand((194, 448)),
    'hand-r': hand((mx(194), 448)),
    'ear-l': ear(156, 270, SKIN),
    'ear-r': ear(mx(156), 270, SKIN),
    'head': [fill(ellipse(CX, 236, 150, 140), SKIN)],
    'eyes': [Eye.art(EYE.at(250, 262)), Eye.art(EYE.at(mx(250), 262))],
    'face': [fill(ellipse(222, 310, 22, 12), CHEEK, False), fill(ellipse(mx(222), 310, 22, 12), CHEEK, False),
             line('M278 318 Q300 334 322 318', 5)],
    'hat': [fill(CAP_TOP, HAT), fill('M180 214 C240 196 360 196 420 214 C400 232 200 232 180 214 Z', HAT_DARK)],
}
JOINTS = {
    'rig': (CX, 520), 'footL': (255, 500), 'footR': (mx(255), 500), 'body': (CX, 500),
    'armL': (214, 372), 'armR': (mx(214), 372), 'head': (CX, 350), 'eyes': (CX, 262),
    'handL': (194, 448), 'handR': (mx(194), 448), 'earL': (156, 270), 'earR': (mx(156), 270),
}

# ---- up: back to the camera -------------------------------------------------------
U = {
    'u-shadow': [shadow(120)],
    'u-foot-l': [fill(ellipse(255, 494, 40, 26), BOOT_DARK)],
    'u-foot-r': [fill(ellipse(mx(255), 494, 40, 26), BOOT_DARK)],
    'u-arm-l': arm((214, 372), (194, 448), SHIRT_DARK),
    'u-arm-r': arm((mx(214), 372), (mx(194), 448), SHIRT_DARK),
    'u-hand-l': hand((194, 448)),
    'u-hand-r': hand((mx(194), 448)),
    # From behind, the ears' roots are hidden by the back of the head.
    'u-ear-l': ear(156, 270, SKIN, inner=False),
    'u-ear-r': ear(mx(156), 270, SKIN, inner=False),
    'u-body': [fill(ellipse(CX, 412, 96, 92), SHIRT)],
    'u-head': [fill(ellipse(CX, 236, 150, 140), HAIR)],
    'u-hat': [fill(CAP_TOP, HAT), fill('M236 300 L364 300 L352 330 L248 330 Z', HAT_DARK)],
}
JOINTS.update({
    'uRig': (CX, 520), 'uFootL': (255, 494), 'uFootR': (mx(255), 494), 'uBody': (CX, 500),
    'uArmL': (214, 372), 'uArmR': (mx(214), 372), 'uHead': (CX, 350),
    'uHandL': (194, 448), 'uHandR': (mx(194), 448), 'uEarL': (156, 270), 'uEarR': (mx(156), 270),
})

# ---- side: facing right ----------------------------------------------------------------
S = {
    's-shadow': [shadow(100)],
    's-foot-f': [fill(ellipse(282, 494, 44, 24), BOOT_DARK)],
    's-arm-f': arm((292, 372), (300, 448), SHIRT_DARK),
    's-hand-f': hand((300, 448)),
    's-body': [fill(ellipse(CX, 412, 82, 92), SHIRT)],
    's-head': [fill(ellipse(310, 236, 140, 136), SKIN), fill('M180 236 C180 300 200 330 236 350 C210 300 214 260 236 236 Z', HAIR, False)],
    # The near ear sits on the side of the head (the far one is hidden behind it).
    # Small, set back and drawn as a curl rather than a ring, so at game size
    # it doesn't read as a second eye.
    's-ear-n': [fill(ellipse(246, 284, 18, 25), SKIN), line('M252 270 Q238 284 252 298', 4)],
    's-eyes': [Eye.art(EYE.at(388, 258))],
    's-face': [fill(ellipse(400, 310, 20, 11), CHEEK, False), line('M396 330 Q414 338 430 326', 5)],
    's-hat': [fill('M170 236 C170 126 240 84 312 84 C384 84 450 130 450 236 C390 210 240 210 170 236 Z', HAT),
              fill('M400 214 C440 206 486 210 500 226 C470 238 430 236 400 230 Z', HAT_DARK)],
    's-arm-n': arm((300, 372), (308, 448), SHIRT),
    's-hand-n': hand((308, 448)),
    's-foot-n': [fill(ellipse(322, 502, 46, 26), BOOT)],
}
JOINTS.update({
    'sRig': (CX, 520), 'sFootN': (322, 502), 'sFootF': (282, 494), 'sBody': (CX, 500),
    'sArmN': (300, 372), 'sArmF': (292, 372), 'sHead': (CX, 350), 'sEyes': (388, 258),
    'sHandN': (308, 448), 'sHandF': (300, 448), 'sEarN': (246, 284),
})

# ---- the rig -------------------------------------------------------------------------------
# A 64 x 64 box: the art (hat top to boots, stage y 74 to 554) becomes 60 rig
# units, and the shadow's centre lands below the box's centre.
K = 60 / (554 - 74)
ch = Character('__NAME__', box=(64, 64), scale=K, feet=(32, 32 + (520 - 314) * K), stroke_scale=1.6, stage=(600, 600))
# The project's views (name, kind): each drawn view of kind down, up or side
# takes the project's name; down and up are drawn always (diagonal views are
# copied from them), side unless the project only has diagonals.
VIEWS = __VIEWS__
NAMES = {k: n for n, k in VIEWS}
named = lambda k: NAMES.get(k, k)
ch.view(named('down'), topdown.down(P, JOINTS), feet=(CX, 520), reference=f"reference-{named('down')}.png")
ch.view(named('up'), topdown.up(U, JOINTS), feet=(CX, 520), reference=f"reference-{named('up')}.png")
if 'side' in NAMES or not any(k in ('downQuarter', 'upQuarter') for _, k in VIEWS):
    ch.view(named('side'), topdown.side(S, JOINTS), feet=(CX, 520), reference=f"reference-{named('side')}.png")
ch.run()
