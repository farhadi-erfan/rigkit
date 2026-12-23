# The standard two-legged character: a front view for acting and a side view
# (facing right) for travel, with the part names the biped preset's poses
# animate (js/presets/biped). Hand it your art and joints; parts you don't
# draw come out empty, so a character without a tail or brows still works.
#
#   front(P, J)  P: {art name: [elements]}, J: {joint name: stage point}
#   side(S, J)   the same for the side view
#
# Art names (front):  tail, ear-l, ear-r, tuft, head, blush, eye-white-l/-r,
#   pupil-l/-r, brow-l/-r, whiskers, mouth-smile/-flat/-wavy/-o/-pant, nose,
#   sweat, torso, scarf, upper-arm-l/-r, forearm-l/-r, thigh-l/-r, shin-l/-r,
#   foot-l/-r (optional: a foot of its own, turning at the ankle)
# Joints (front): rig (the feet), tail, torso, head, earL/R, blush, eyes,
#   pupils, browL/R, mouth, sweat, armL/R (shoulders), foreL/R (elbows),
#   legL/R (hips), shinL/R (knees), footL/R (ankles, with foot-l/-r)
# Art names (side):   s-tail, s-thigh-n/-f, s-shin-n/-f, s-torso, s-ear-f,
#   s-tuft, s-head, s-ear-n, s-eye, s-pupil, s-brow, s-whiskers,
#   s-mouth-smile/-flat/-open, s-nose, s-scarf, s-arm-n/-f, s-fore-n/-f,
#   s-foot-n/-f (optional)
#   (n = near limb, f = far limb)
# Joints (side): sRig, sTail, sTorso, sHead, sEyes, sPupil, sMouth,
#   sArmN/F, sForeN/F, sLegN/F, sShinN/F, sFootN/F (with s-foot-n/-f)
#
# Stacking, back to front: tail, torso (head, then the arms over it so a
# raised paw stays in sight), legs in front of the torso so the hips turn
# cleanly. Draw each child limb with a round cap on its pivot (see the skill).
from .character import Part

MOUTHS = ['smile', 'flat', 'wavy', 'o', 'pant']


def front(P, J, mouths=None, prefix=''):
    """The front view's tree. mouths: which mouth art each mouth part uses;
    by default mouth-<shape>, with 'wavy' falling back to 'flat'.
    prefix: for another front-like view of the same character (a three-quarter
    or back view): every part is named prefix + its front name
    ("quarter_armL", the root "quarter_rig"), so names stay unique and the
    preset's poses reach it (rigkit's viewkinds.js maps the names)."""
    a = lambda n: P.get(n, [])
    mouth = lambda n: a(f'mouth-{n}') or a('mouth-flat')
    mouths = mouths or {'mSmile': mouth('smile'), 'mFlat': mouth('flat'), 'mWavy': mouth('wavy'),
                        'mOpen': a('mouth-o') or a('mouth-open'), 'mPant': mouth('pant')}
    pt = lambda name: J[name]
    arm = lambda s, l: Part(f'arm{s}', pt(f'arm{s}'), [a(f'upper-arm-{l}'), Part(f'fore{s}', pt(f'fore{s}'), a(f'forearm-{l}'))])
    # A foot of its own (foot-l and the joint footL) turns at the ankle; it sits
    # behind the shin, so the leg reads as going into the shoe.
    foot = lambda s, l: [Part(f'foot{s}', pt(f'foot{s}'), a(f'foot-{l}'))] if P.get(f'foot-{l}') and f'foot{s}' in J else []
    leg = lambda s, l: Part(f'leg{s}', pt(f'leg{s}'), [a(f'thigh-{l}'), Part(f'shin{s}', pt(f'shin{s}'), foot(s, l) + [a(f'shin-{l}')])])
    head = Part('head', pt('head'), [
        Part('earL', pt('earL'), a('ear-l')),
        Part('earR', pt('earR'), a('ear-r')),
        a('tuft'), a('head'),
        Part('blush', pt('blush'), a('blush'), opacity=0),
        Part('eyes', pt('eyes'), [a('eye-white-l'), a('eye-white-r'), Part('pupils', pt('pupils'), [a('pupil-l'), a('pupil-r')])]),
        Part('browL', pt('browL'), a('brow-l')),
        Part('browR', pt('browR'), a('brow-r')),
        a('whiskers'),
        [Part(name, pt('mouth'), art, opacity=1 if name == 'mSmile' else 0) for name, art in mouths.items()],
        a('nose'),
        Part('sweat', pt('sweat'), a('sweat'), opacity=0),
    ])
    root = Part('rig', pt('rig'), [
        Part('tail', pt('tail'), a('tail')),
        Part('torso', pt('torso'), [a('torso'), head, a('scarf'), arm('L', 'l'), arm('R', 'r')]),
        leg('L', 'l'),
        leg('R', 'r'),
    ])
    if prefix:
        for part in root.parts():
            part.name = prefix + part.name
    return root


def side(S, J, far_arm_clip=None):
    """The side view's tree, facing right (the builder mirrors it for
    heading left). far_arm_clip: an optional Mask the far arm is clipped to,
    held by a part named sEdge in the torso (e.g. so a paw reaching round a
    wall's edge goes behind it). The preset's climb pose moves sEdge by
    -maskPark, so give the mask park=(maskPark, 0): it clips in climb only,
    and every other state shows the far arm whole (see Mask)."""
    a = lambda n: S.get(n, [])
    pt = lambda name: J[name]
    foot = lambda s, l: [Part(f'sFoot{s}', pt(f'sFoot{s}'), a(f's-foot-{l}'))] if S.get(f's-foot-{l}') and f'sFoot{s}' in J else []
    leg = lambda s, l: Part(f'sLeg{s}', pt(f'sLeg{s}'), [a(f's-thigh-{l}'), Part(f'sShin{s}', pt(f'sShin{s}'), foot(s, l) + [a(f's-shin-{l}')])])
    arm = lambda s, l, clip=None: Part(f'sArm{s}', pt(f'sArm{s}'), [a(f's-arm-{l}'), Part(f'sFore{s}', pt(f'sFore{s}'), a(f's-fore-{l}'))], clip_by=clip)
    head = Part('sHead', pt('sHead'), [
        a('s-ear-f'), a('s-tuft'), a('s-head'), a('s-ear-n'),
        Part('sEyes', pt('sEyes'), [a('s-eye'), Part('sPupil', pt('sPupil'), a('s-pupil'))]),
        a('s-brow'), a('s-whiskers'),
        Part('smSmile', pt('sMouth'), a('s-mouth-smile')),
        Part('smFlat', pt('sMouth'), a('s-mouth-flat'), opacity=0),
        Part('smOpen', pt('sMouth'), a('s-mouth-open'), opacity=0),
        a('s-nose'),
    ])
    clip = None
    torso = [a('s-torso'), head, a('s-scarf'), arm('N', 'n')]
    if far_arm_clip is not None:
        clip = far_arm_clip.name
        torso = [Part('sEdge', pt('sTorso'), [far_arm_clip])] + [arm('F', 'f', clip)] + torso
    else:
        torso = [arm('F', 'f')] + torso
    return Part('sRig', pt('sRig'), [
        Part('sTail', pt('sTail'), a('s-tail')),
        leg('F', 'f'),
        Part('sTorso', pt('sTorso'), torso),
        leg('N', 'n'),
    ])


def groups(prefixes=()):
    """The biped's alternatives, for the editor and --preview. prefixes: those
    of extra front-like views (front(..., prefix=)), whose mouths join in."""
    g = _groups()
    for p in prefixes:
        for opts in g.values():
            for o, names in opts.items():
                opts[o] = names + [p + n for n in names if not n.startswith('sm')]
    return g


def _groups():
    return {'mouth': {'smile': ['mSmile', 'smSmile'], 'flat': ['mFlat', 'smFlat'], 'wavy': ['mWavy'],
                      'open': ['mOpen', 'smOpen'], 'pant': ['mPant']}}
