"""The Angry One: smallest, egg head with a crest, fists.  python3 draw.py [--preview]"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from beanlib import bean, face_spec, P  # noqa: E402


def spikes(S, x, cy, w, h):
    y = cy - h / 2 + 16
    d = (f'M{x - 52:.1f} {y + 8:.1f} L{x - 36:.1f} {y - 52:.1f} L{x - 8:.1f} {y - 4:.1f} L{x + 8:.1f} {y - 68:.1f} '
         f'L{x + 28:.1f} {y - 4:.1f} L{x + 52:.1f} {y - 44:.1f} L{x + 56:.1f} {y + 12:.1f} Z')
    return [P(d, S['head_colour'])]


S = dict(name='ang', here=os.path.dirname(os.path.abspath(__file__)), seed=3,
         head='egg', head_w=248, head_h=228, body='ellipse', body_w=140, body_h=104, neck=0, neck_r=12, leg=56,
         limb_r=10, arm=100, shoulder_x=50, shoulder_dy=10, hand=24, foot=48, hip_sep=24, neck_in=22, head_sink=26,
         head_colour='#F2604B', body_colour='#F2604B', limb_colour='#F2604B', hand_colour='#F2604B', foot_colour='#2B2233',
         back=spikes, fists=True, face=face_spec(eye_sep=48, eye_rx=30, eye_ry=34, pupil=.55, mouth_y=68, mouth_w=80, brow_w=60,
                                                 brow_thick=20, brow_gap=12, lid_colour='#D84C39'))
bean(S).run()
