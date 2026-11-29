# The standard top-down character: seen from above at a slant, the way most
# 2D games show their characters, with three views - down (facing the
# camera), up (back to the camera) and side (facing right; the builder mirrors
# it for left). The topdown preset's `facing` input picks the view, whatever
# the state, so every state plays in every direction.
#
#   down(P, J)   P: {art name: [elements]}, J: {joint name: stage point}
#   up(U, J)     the back view
#   side(S, J)   the side view
#
# Art names, down view: shadow, foot-l, foot-r, body, arm-l, arm-r, hand-l,
#   hand-r, head, ear-l, ear-r, eyes (blinks), face (mouth, cheeks: drawn over
#   the eyes), hat
# Joints, down view: rig (the shadow's centre: the character's place on the
#   ground), footL, footR, body (its base: squashes about it), armL, armR
#   (shoulders), head (the neck), eyes; optional handL/R (wrists), earL/R
#   (ear roots); a missing one falls back to the shoulder / the neck
# Up view: the same with a u- prefix on art (u-body, u-head, ...) and u on
#   joints (uRig, uFootL, uBody, uArmL, uHead, ...); no eyes or face. Extra:
#   u-coat, a rear coat or cloak layer drawn over the arms and the body.
# Side view: s-shadow, s-foot-n/-f, s-arm-n/-f, s-hand-n/-f, s-body, s-ear-f
#   (behind the head), s-head, s-ear-n (on it), s-eyes, s-face, s-hat; joints
#   sRig, sFootN/F, sBody, sArmN/F, sHandN/F, sHead, sEarN/F, sEyes.
#
# Stacking: the shadow stays on the ground under everything; feet, then the
# body with the head and arms on it, so a bob or squash of the body carries
# the arms and head but leaves the feet planted.
# - Down view: the arms are drawn over the body and head, so a raised arm stays
#   in sight beside it.
# - Up view (back to the camera): the arms go behind the body by default, so a
#   swinging or forward-reaching arm (reins, a tool) is hidden by the back
#   instead of hanging over it; u-coat goes over both. arms='front' keeps the
#   arms over the body. hands=False hides the up view's hands at rest (poses
#   can still show them with opacity on uHandL/R).
# - Ears sit in the head part behind the skull, so only the part that sticks
#   out shows (draw each ear's root well inside the head, outlined or not, and
#   it never reads as a disc stuck on top); the hat and scarf go over them.
#   In the side view the far ear is behind the head and the near ear on it.
#   Ears are optional: leave the art out and the parts come out empty.
from .character import Part


def _limb(name, pivot, art, hand_name, hand_pivot, hand_art, hand_opacity=1):
    """An arm with its hand as a child part, so poses and the editor can show
    or hide the hand on its own. No hand art: just the arm."""
    if not hand_art:
        return Part(name, pivot, art)
    return Part(name, pivot, [art, Part(hand_name, hand_pivot or pivot, hand_art, opacity=hand_opacity)])


def down(P, J):
    a = lambda n: P.get(n, [])
    return Part('rig', J['rig'], [
        a('shadow'),
        Part('footL', J['footL'], a('foot-l')),
        Part('footR', J['footR'], a('foot-r')),
        Part('body', J['body'], [
            a('body'),
            Part('head', J['head'], [
                Part('earL', J.get('earL', J['head']), a('ear-l')),
                Part('earR', J.get('earR', J['head']), a('ear-r')),
                a('head'), Part('eyes', J['eyes'], a('eyes')), a('face'), a('hat'),
            ]),
            a('scarf'),
            _limb('armL', J['armL'], a('arm-l'), 'handL', J.get('handL'), a('hand-l')),
            _limb('armR', J['armR'], a('arm-r'), 'handR', J.get('handR'), a('hand-r')),
        ]),
    ])


def up(U, J, arms='behind', hands=True):
    """The back view. arms: 'behind' (default) draws the arms behind the body,
    'front' over it (and over the head, like the down view). hands: False
    hides the hands (u-hand-l/-r) at rest."""
    if arms not in ('behind', 'front'):
        raise ValueError("arms must be 'behind' or 'front'")
    a = lambda n: U.get('u-' + n, [])
    op = 1 if hands else 0
    arm_parts = [
        _limb('uArmL', J['uArmL'], a('arm-l'), 'uHandL', J.get('uHandL'), a('hand-l'), op),
        _limb('uArmR', J['uArmR'], a('arm-r'), 'uHandR', J.get('uHandR'), a('hand-r'), op),
    ]
    head = Part('uHead', J['uHead'], [
        Part('uEarL', J.get('uEarL', J['uHead']), a('ear-l')),
        Part('uEarR', J.get('uEarR', J['uHead']), a('ear-r')),
        a('head'), a('hat'),
    ])
    if arms == 'behind':
        body = arm_parts + [a('body'), a('coat'), a('scarf'), head]
    else:
        body = [a('body'), a('coat'), a('scarf'), head] + arm_parts
    return Part('uRig', J['uRig'], [
        a('shadow'),
        Part('uFootL', J['uFootL'], a('foot-l')),
        Part('uFootR', J['uFootR'], a('foot-r')),
        Part('uBody', J['uBody'], body),
    ])


def side(S, J):
    a = lambda n: S.get('s-' + n, [])
    return Part('sRig', J['sRig'], [
        a('shadow'),
        Part('sFootF', J['sFootF'], a('foot-f')),
        Part('sBody', J['sBody'], [
            _limb('sArmF', J['sArmF'], a('arm-f'), 'sHandF', J.get('sHandF'), a('hand-f')),
            a('body'),
            Part('sHead', J['sHead'], [
                Part('sEarF', J.get('sEarF', J['sHead']), a('ear-f')),
                a('head'),
                Part('sEarN', J.get('sEarN', J['sHead']), a('ear-n')),
                Part('sEyes', J['sEyes'], a('eyes')), a('face'), a('hat'),
            ]),
            a('scarf'),
            _limb('sArmN', J['sArmN'], a('arm-n'), 'sHandN', J.get('sHandN'), a('hand-n')),
        ]),
        Part('sFootN', J['sFootN'], a('foot-n')),
    ])
