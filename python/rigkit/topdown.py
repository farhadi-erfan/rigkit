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
# Art names, down view: shadow, foot-l, foot-r, body, arm-l, arm-r, head,
#   eyes (blinks), face (mouth, cheeks: drawn over the eyes), hat
# Joints, down view: rig (the shadow's centre: the character's place on the
#   ground), footL, footR, body (its base: squashes about it), armL, armR
#   (shoulders), head (the neck), eyes
# Up view: the same with a u- prefix on art (u-body, u-head, ...) and u on
#   joints (uRig, uFootL, uBody, uArmL, uHead, ...); no eyes or face.
# Side view: s-shadow, s-foot-n/-f, s-arm-n/-f, s-body, s-head, s-eyes,
#   s-face, s-hat; joints sRig, sFootN/F, sBody, sArmN/F, sHead, sEyes.
#
# Stacking: the shadow stays on the ground under everything; feet, then the
# body with the head and arms on it, so a bob or squash of the body carries
# the arms and head but leaves the feet planted. In the down and up views the
# arms are drawn over the head, so a raised arm stays in sight beside it.
from .character import Part


def down(P, J):
    a = lambda n: P.get(n, [])
    return Part('rig', J['rig'], [
        a('shadow'),
        Part('footL', J['footL'], a('foot-l')),
        Part('footR', J['footR'], a('foot-r')),
        Part('body', J['body'], [
            a('body'),
            Part('head', J['head'], [a('head'), Part('eyes', J['eyes'], a('eyes')), a('face'), a('hat')]),
            Part('armL', J['armL'], a('arm-l')),
            Part('armR', J['armR'], a('arm-r')),
        ]),
    ])


def up(U, J):
    a = lambda n: U.get('u-' + n, [])
    return Part('uRig', J['uRig'], [
        a('shadow'),
        Part('uFootL', J['uFootL'], a('foot-l')),
        Part('uFootR', J['uFootR'], a('foot-r')),
        Part('uBody', J['uBody'], [
            a('body'),
            Part('uHead', J['uHead'], [a('head'), a('hat')]),
            Part('uArmL', J['uArmL'], a('arm-l')),
            Part('uArmR', J['uArmR'], a('arm-r')),
        ]),
    ])


def side(S, J):
    a = lambda n: S.get('s-' + n, [])
    return Part('sRig', J['sRig'], [
        a('shadow'),
        Part('sFootF', J['sFootF'], a('foot-f')),
        Part('sBody', J['sBody'], [
            Part('sArmF', J['sArmF'], a('arm-f')),
            a('body'),
            Part('sHead', J['sHead'], [a('head'), Part('sEyes', J['sEyes'], a('eyes')), a('face'), a('hat')]),
            Part('sArmN', J['sArmN'], a('arm-n')),
        ]),
        Part('sFootN', J['sFootN'], a('foot-n')),
    ])
