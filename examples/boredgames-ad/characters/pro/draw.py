"""The Professional: tall slab body, square head, headset.  python3 draw.py [--preview]"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from beanlib import bean, face_spec, stroke, blob  # noqa: E402


def headset(S, x, cy, w, h):
    return [stroke(f'M{x - w * .5:.1f} {cy:.1f} Q{x:.1f} {cy - h * .98:.1f} {x + w * .5:.1f} {cy:.1f}', 14),
            blob('rect', x - w * .5, cy + 8, 36, 60, '#3A3F58', 90, 1),
            blob('rect', x + w * .5, cy + 8, 36, 60, '#3A3F58', 91, 1),
            stroke(f'M{x - w * .5:.1f} {cy + 28:.1f} Q{x - w * .46:.1f} {cy + h * .42:.1f} {x - w * .14:.1f} {cy + h * .4:.1f}', 8),
            blob('ellipse', x - w * .12, cy + h * .4, 22, 22, '#3A3F58', 92, .8)]


S = dict(name='pro', here=os.path.dirname(os.path.abspath(__file__)), seed=2,
         head='squircle', head_w=208, head_h=220, body='rect', body_w=192, body_h=340, neck=20, neck_r=14, leg=156,
         limb_r=11, arm=192, shoulder_x=78, shoulder_dy=40, hand=22, foot=60, hip_sep=30, neck_in=20,
         head_colour='#7FD1B9', body_colour='#3E6A8A', limb_colour='#7FD1B9', hand_colour='#7FD1B9', foot_colour='#2B2233',
         gear=headset, face=face_spec(eye_sep=44, eye_rx=28, eye_ry=34, pupil=.5, mouth_y=68, mouth_w=72, brow_w=52,
                                     brow_gap=16, brow_thick=16, lid_colour='#63B59E'))
bean(S).run()
