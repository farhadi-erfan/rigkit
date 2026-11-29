# One eye design shared by every view, so a character still looks like itself
# when it turns: the same proportions, pupil size, line weight and fills in the
# front, three-quarter and side drawings. Opt-in: characters whose profile is
# meant to look different just keep drawing their eyes by hand.
#
#   from rigkit.eyes import Eye
#   EYE = Eye(rx=30, ry=46, pupil=(0.35, 0.4), pupil_at=(0.15, 0.25))
#
#   l, r = EYE.at(322, 226), EYE.at(398, 226)               # front: both, the same design
#   P['eye-white-l'], P['pupil-l'] = l['white'], l['pupil']
#   n = EYE.at(405, 228)                                     # side / 3/4: the near eye, unchanged
#   f = EYE.far(352, 222, foreshorten=0.55, occlude=[NOSE])  # 3/4: the far eye, narrower, behind the nose
#
# Each call returns {'white': [elements], 'pupil': [elements]}, ready for the
# biped's eye-white / pupil parts (or one list with .art(...)). Sizes are in
# stage pixels; the outline width stays the same however much an eye is
# foreshortened, so line weights match across views.
from .vec import STYLE, WHITE, ellipse, fill


class Eye:
    """rx, ry:    the eye's radii (the white, or the whole eye if white=None)
    pupil:     the pupil's radii as fractions of (rx, ry), or one number for both
    pupil_at:  where the pupil sits, as fractions of (rx, ry) from the centre
               (+x towards the nose side the character faces, +y down)
    white:     the white's fill; None for a solid eye (just the pupil, at full size)
    pupil_color, shine (a highlight's radius as a fraction of the pupil's; 0 for none)
    line:      outline width (default: the shared style); 0 for no outline
    ink:       outline colour (default: the shared style)"""

    def __init__(self, rx, ry, pupil=0.4, pupil_at=(0, 0), white=WHITE, pupil_color=None,
                 shine=0.0, line=None, ink=None):
        self.rx, self.ry = rx, ry
        self.pupil = pupil if isinstance(pupil, (tuple, list)) else (pupil, pupil)
        self.pupil_at = tuple(pupil_at)
        self.white = white
        self.pupil_color = pupil_color
        self.shine = shine
        self.line = line
        self.ink = ink

    def _draw(self, cx, cy, sx, mirror, occlude):
        """The eye at (cx, cy), squashed to sx of its width."""
        line = STYLE['line'] if self.line is None else self.line
        ink = self.ink or STYLE['ink']
        pc = self.pupil_color or ink
        rx, ry = self.rx * sx, self.ry
        d = -1 if mirror else 1
        out = {'white': [], 'pupil': []}
        if self.white is None:  # a solid eye: the pupil is the eye
            out['pupil'].append(self._clip(ellipse(cx, cy, rx, ry), pc, False, 0, ink, occlude))
        else:
            out['white'].append(self._clip(ellipse(cx, cy, rx, ry), self.white, line > 0, line, ink, occlude))
            px, py = cx + d * self.pupil_at[0] * rx, cy + self.pupil_at[1] * ry
            out['pupil'].append(self._clip(ellipse(px, py, self.pupil[0] * rx, self.pupil[1] * ry), pc, False, 0, ink, occlude))
        if self.shine:
            src = (cx, cy, rx, ry) if self.white is None else (px, py, self.pupil[0] * rx, self.pupil[1] * ry)
            r = self.shine * min(src[2], src[3])
            out['pupil'].append(self._clip(ellipse(src[0] - d * src[2] * 0.35, src[1] - src[3] * 0.4, r, r), WHITE, False, 0, ink, occlude))
        out['white'] = [e for e in out['white'] if e]
        out['pupil'] = [e for e in out['pupil'] if e]
        return out

    @staticmethod
    def _clip(d, color, outline, width, ink, occlude):
        """A filled shape, minus the occluding shapes (path data, stage px)."""
        if not occlude:
            return fill(d, color, outline, width, ink)
        from shapely.geometry import Polygon
        from shapely.ops import unary_union
        from .vec import poly_d, sample
        poly = lambda pd: unary_union([Polygon(s) for s in sample(pd) if len(s) > 2]).buffer(0)
        shape = poly(d).difference(unary_union([poly(o) for o in occlude]))
        if shape.is_empty:
            return None
        return fill(poly_d(shape), color, outline, width, ink)

    def at(self, cx, cy, mirror=False):
        """The eye as designed: front-view eyes and the near eye of a turned
        head. mirror: for a view facing left, the pupil offset flips."""
        return self._draw(cx, cy, 1.0, mirror, None)

    def far(self, cx, cy, foreshorten=0.6, occlude=(), mirror=False):
        """The far eye of a turned (three-quarter) head: the same design,
        narrowed to `foreshorten` of its width, with whatever covers it (a
        nose, a hat brim: path data) cut away - so tune where it sits and how
        much shows, not how it looks."""
        return self._draw(cx, cy, foreshorten, mirror, list(occlude))

    @staticmethod
    def art(eye):
        """One list of elements: the white, then the pupil."""
        return eye['white'] + eye['pupil']
