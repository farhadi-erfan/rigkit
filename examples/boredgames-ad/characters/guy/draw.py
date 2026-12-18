"""The Bored Guy: big head, small pear body, three hairs.  python3 draw.py [--preview]"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from beanlib import bean, face_spec, stroke  # noqa: E402


def tuft(S, x, cy, w, h):
    y = cy - h / 2 + 6
    return [stroke(f'M{x - 12:.1f} {y:.1f} Q{x - 32:.1f} {y - 44:.1f} {x - 4:.1f} {y - 68:.1f}', 10),
            stroke(f'M{x + 4:.1f} {y:.1f} Q{x + 8:.1f} {y - 52:.1f} {x + 36:.1f} {y - 60:.1f}', 10),
            stroke(f'M{x + 18:.1f} {y + 2:.1f} Q{x + 46:.1f} {y - 26:.1f} {x + 70:.1f} {y - 18:.1f}', 10)]


S = dict(name='guy', here=os.path.dirname(os.path.abspath(__file__)), seed=1,
         head='ellipse', head_w=352, head_h=320, body='pear', body_w=172, body_h=192, neck=8, neck_r=14, leg=112,
         limb_r=12, arm=156, shoulder_x=64, shoulder_dy=34, hand=22, foot=60, hip_sep=28,
         head_colour='#F7C948', body_colour='#58B4E0', limb_colour='#F7C948', hand_colour='#F7C948', foot_colour='#3A3F58',
         hair=tuft, face=face_spec(eye_sep=68, eye_rx=48, eye_ry=60, pupil=.42, mouth_y=96, mouth_w=92, brow_w=68, lid_colour='#E5B53A'))
bean(S).run()
