"""Phase 1 character concepts for the Bored Games ad.

Three design directions for the same cast (the Bored Guy, the Professional,
the Angry One, the Intern), each drawn from one parametric figure so every
character can be posed into the same expression sheet.

    python3 concepts.py            -> sheets/*.png
"""
import math, os, sys, random
from shapely.geometry import Polygon, Point
from shapely import affinity

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'python'))
from rigkit.vec import set_style, poly_d  # noqa: E402
from rigkit.preview import render  # noqa: E402

INK = '#2B2233'
LINE = 5
set_style(ink=INK, line=LINE)
MOUTH = '#5B2035'
TONGUE = '#E8737A'
WHITE = '#FFFDF6'


# ---------------------------------------------------------------- geometry
def _noise(seed):
    r = random.Random(seed)
    waves = [(r.uniform(1.5, 4.5), r.uniform(0, 6.3), r.uniform(.4, 1)) for _ in range(3)]
    return lambda t: sum(a * math.sin(k * t + p) for k, p, a in waves) / 2.2


def smooth_d(pts, closed=True):
    """Catmull-Rom through points -> cubic path data."""
    n = len(pts)
    get = (lambda i: pts[i % n]) if closed else (lambda i: pts[max(0, min(n - 1, i))])
    d = f'M{pts[0][0]:.1f} {pts[0][1]:.1f}'
    for i in range(n if closed else n - 1):
        p0, p1, p2, p3 = get(i - 1), get(i), get(i + 1), get(i + 2)
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f' C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f}'
    return d + (' Z' if closed else '')


def resample(poly, n):
    ring = poly.exterior
    return [ring.interpolate(i / n, normalized=True).coords[0] for i in range(n)]


def wobble(poly, seed, amt=2.2, n=36):
    """Slightly imperfect hand-drawn version of a shapely polygon."""
    pts = resample(poly, n)
    cx, cy = poly.centroid.x, poly.centroid.y
    nz = _noise(seed)
    out = []
    for i, (x, y) in enumerate(pts):
        a = math.atan2(y - cy, x - cx)
        k = nz(i / n * 2 * math.pi) * amt
        out.append((x + math.cos(a) * k, y + math.sin(a) * k))
    return smooth_d(out)


def shape(kind, cx, cy, w, h):
    """A base silhouette as a shapely polygon, centre (cx, cy), size w x h."""
    if kind == 'ellipse':
        return affinity.scale(Point(cx, cy).buffer(1, 64), w / 2, h / 2)
    if kind == 'squircle':
        pts = []
        for i in range(80):
            t = i / 80 * 2 * math.pi
            c, s = math.cos(t), math.sin(t)
            pts.append((cx + w / 2 * math.copysign(abs(c) ** .45, c), cy + h / 2 * math.copysign(abs(s) ** .45, s)))
        return Polygon(pts)
    if kind == 'pear':  # narrow top, wide bottom
        pts = []
        for i in range(80):
            t = i / 80 * 2 * math.pi
            c, s = math.cos(t), math.sin(t)
            k = .72 + .28 * (s + 1) / 2
            pts.append((cx + w / 2 * c * k, cy + h / 2 * s))
        return Polygon(pts)
    if kind == 'egg':  # wide top, narrow bottom
        pts = []
        for i in range(80):
            t = i / 80 * 2 * math.pi
            c, s = math.cos(t), math.sin(t)
            k = 1 - .2 * (s + 1) / 2
            pts.append((cx + w / 2 * c * k, cy + h / 2 * s))
        return Polygon(pts)
    if kind == 'bean':
        pts = []
        for i in range(80):
            t = i / 80 * 2 * math.pi
            c, s = math.cos(t), math.sin(t)
            pts.append((cx + w / 2 * c * (1 - .08 * math.cos(2 * t)), cy + h / 2 * s))
        return Polygon(pts)
    if kind == 'tri':  # rounded triangle pointing up
        r = min(w, h) * .18
        tri = Polygon([(cx, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)])
        return tri.buffer(-r).buffer(r, 32)
    if kind == 'vtri':  # rounded triangle pointing down
        r = min(w, h) * .2
        tri = Polygon([(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx, cy + h / 2)])
        return tri.buffer(-r).buffer(r, 32)
    if kind == 'rect':
        r = min(w, h) * .22
        return Polygon([(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]).buffer(-r).buffer(r, 32)
    raise ValueError(kind)


def path(d, fillc='none', stroke=INK, w=LINE, extra=''):
    s = f' stroke="{stroke}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round"' if stroke else ''
    return f'<path d="{d}" fill="{fillc}"{s}{extra}/>'


def noodle(a, b, bend, width, colour, ink_w=LINE):
    """A rubber-hose limb from a to b, bowed sideways by `bend` px."""
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    L = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
    nx, ny = -(b[1] - a[1]) / L, (b[0] - a[0]) / L
    c = (mx + nx * bend * 2, my + ny * bend * 2)
    d = f'M{a[0]:.1f} {a[1]:.1f} Q{c[0]:.1f} {c[1]:.1f} {b[0]:.1f} {b[1]:.1f}'
    if colour is None:  # a pure ink line limb
        return path(d, w=width)
    return path(d, w=width + 2 * ink_w) + path(d, stroke=colour, w=width)


def dot(x, y, r, c, outline=True):
    return path(wobble(shape('ellipse', x, y, 2 * r, 2 * r), int(x * 7 + y), .6, 20), c, INK if outline else None)


# ---------------------------------------------------------------- the face
def face(f, s, e, hx, hy, scale=1.0):
    """Eyes, lids, brows and mouth on a head centred at (hx, hy).
    f: the character's face spec, e: the expression."""
    out = []
    gx, gy = e.get('gaze', (0, 0))
    fx = hx + gx * f['look'] * .5
    fy = hy + f['eye_y'] + gy * f['look'] * .3
    sep = f['eye_sep'] * scale
    rx, ry = f['eye_rx'] * scale, f['eye_ry'] * scale * e.get('eye_open', 1)
    if e.get('blush'):
        for side in (-1, 1):
            out.append(path(wobble(shape('ellipse', fx + side * (sep + rx * .5), fy + ry + 10, 34, 14), 3 + side, .8, 20), '#F29A9A', None, extra=' opacity=".75"'))
    for i, side in enumerate((-1, 1)):
        ex = fx + side * sep
        wob = e.get('wobble_eyes', 0)
        erx, ery = rx * (1 + wob * (.25 if side < 0 else -.15)), ry * (1 + wob * (-.2 if side < 0 else .3))
        eye = shape('ellipse', ex, fy, 2 * erx, 2 * ery)
        if f['eye_style'] == 'dot':
            pr = erx * .62 * e.get('pupil', 1)
            out.append(dot(ex + gx * erx * .25, fy + gy * ery * .2, pr, INK, False))
        else:
            out.append(path(wobble(eye, 11 + i, .8, 28), WHITE))
            pr = min(erx, ery) * f['pupil'] * e.get('pupil', 1)
            px, py = ex + gx * (erx - pr) * .8, fy + gy * (ery - pr) * .8
            pup = Point(px, py).buffer(pr, 32).intersection(eye.buffer(-2))
            if not pup.is_empty:
                out.append(path(poly_d(pup), INK, None))
                out.append(path(poly_d(Point(px - pr * .35, py - pr * .4).buffer(pr * .28, 16)), WHITE, None))
        # upper lid: the part of the eye above a tilted line
        lid = e.get('lid', 0) if not isinstance(e.get('lid'), tuple) else e['lid'][i]
        tilt = e.get('lid_tilt', 0) * -side  # +: inner corners down (angry)
        if lid > 0 and f['eye_style'] != 'dot':
            y0 = fy - ery + 2 * ery * lid
            big = 400
            a = math.radians(tilt)
            hp = Polygon([(ex - big, y0 - big * math.tan(a) - 999), (ex + big, y0 + big * math.tan(a) - 999),
                          (ex + big, y0 + big * math.tan(a)), (ex - big, y0 - big * math.tan(a))])
            cut = eye.intersection(hp)
            if not cut.is_empty and cut.area > 4:
                out.append(path(poly_d(cut.buffer(1.5)), f['lid_colour'], None))
                ys = y0
                out.append(path(f'M{ex - erx * 1.05:.1f} {ys - erx * math.tan(a):.1f} L{ex + erx * 1.05:.1f} {ys + erx * math.tan(a):.1f}', w=LINE + 1))
            out.append(path(wobble(eye, 11 + i, .8, 28), 'none'))
        low = e.get('low_lid', 0)
        if low > 0 and f['eye_style'] != 'dot':
            y0 = fy + ery - 2 * ery * low
            cut = eye.intersection(Polygon([(ex - 200, y0), (ex + 200, y0), (ex + 200, y0 + 400), (ex - 200, y0 + 400)]))
            if not cut.is_empty:
                out.append(path(poly_d(cut.buffer(1.5)), f['lid_colour'], None))
                out.append(path(f'M{ex - erx:.1f} {y0 + 3:.1f} Q{ex:.1f} {y0 - 6:.1f} {ex + erx:.1f} {y0 + 3:.1f}', w=LINE))
            out.append(path(wobble(eye, 11 + i, .8, 28), 'none'))
        # brow
        b = e.get('brow', (0, 0))
        bh = b[i] if isinstance(b, tuple) else b  # raise in px
        ba = e.get('brow_tilt', 0)
        ba = (ba[i] if isinstance(ba, tuple) else ba) * -side
        by = fy - ry - f['brow_gap'] * scale - bh
        bw = f['brow_w'] * scale
        a = math.radians(ba)
        x1, y1 = ex - bw / 2 * math.cos(a), by - bw / 2 * math.sin(a)
        x2, y2 = ex + bw / 2 * math.cos(a), by + bw / 2 * math.sin(a)
        arch = e.get('brow_arch', 4)
        out.append(path(f'M{x1:.1f} {y1:.1f} Q{ex:.1f} {by - arch:.1f} {x2:.1f} {y2:.1f}', w=f['brow_thick'] * scale))
    if e.get('twitch'):
        ex = fx + sep
        for k in range(3):
            a = math.radians(-60 + k * 35)
            r1, r2 = rx + 14, rx + 28
            out.append(path(f'M{ex + math.cos(a) * r1:.1f} {fy + math.sin(a) * r1:.1f} L{ex + math.cos(a) * r2:.1f} {fy + math.sin(a) * r2:.1f}', w=4))
    out.append(mouth(e.get('mouth', 'flat'), fx + e.get('mouth_dx', 0), fy + f['mouth_y'] * scale, f['mouth_w'] * scale * e.get('mouth_w', 1), e))
    return out


def mouth(kind, x, y, w, e):
    h = w / 2
    if kind == 'flat':
        return path(f'M{x - h * .6:.1f} {y:.1f} L{x + h * .6:.1f} {y + 1:.1f}', w=LINE)
    if kind == 'tiny':
        return path(f'M{x - h * .25:.1f} {y:.1f} L{x + h * .25:.1f} {y:.1f}', w=LINE)
    if kind == 'smile':
        return path(f'M{x - h * .7:.1f} {y - 4:.1f} Q{x:.1f} {y + h * .55:.1f} {x + h * .7:.1f} {y - 4:.1f}', w=LINE)
    if kind == 'shy':  # tiny embarrassed one-sided smile
        return path(f'M{x - h * .35:.1f} {y:.1f} Q{x + h * .05:.1f} {y + 7:.1f} {x + h * .4:.1f} {y - 5:.1f}', w=LINE)
    if kind == 'frown':
        return path(f'M{x - h * .55:.1f} {y + 6:.1f} Q{x:.1f} {y - h * .35:.1f} {x + h * .55:.1f} {y + 6:.1f}', w=LINE)
    if kind == 'wavy':
        return path(f'M{x - h * .6:.1f} {y:.1f} q{h * .2:.1f} -7 {h * .4:.1f} 0 t{h * .4:.1f} 0 t{h * .4:.1f} 0', w=LINE)
    if kind == 'grin':  # huge open smile
        d = f'M{x - h:.1f} {y - 6:.1f} Q{x:.1f} {y - 2:.1f} {x + h:.1f} {y - 6:.1f} Q{x + h * .8:.1f} {y + h * 1.1:.1f} {x:.1f} {y + h * 1.1:.1f} Q{x - h * .8:.1f} {y + h * 1.1:.1f} {x - h:.1f} {y - 6:.1f} Z'
        g = Polygon(_pts(d))
        tongue = Point(x + h * .15, y + h * 1.05).buffer(h * .45, 24).intersection(g)
        return path(d, MOUTH) + path(poly_d(tongue), TONGUE, None) + path(d, 'none')
    if kind == 'o':
        return path(wobble(shape('ellipse', x, y + 4, w * .32, w * .4), 5, .6, 20), MOUTH)
    if kind == 'grit':
        hw, hh = h * .8, h * .32
        d = f'M{x - hw:.1f} {y - hh:.1f} L{x + hw:.1f} {y - hh * 1.3:.1f} L{x + hw * .95:.1f} {y + hh:.1f} L{x - hw * .9:.1f} {y + hh * 1.2:.1f} Z'
        teeth = ''.join(path(f'M{x - hw + hw * 2 * k / 5:.1f} {y - hh * 1.2:.1f} L{x - hw + hw * 2 * k / 5:.1f} {y + hh * 1.2:.1f}', w=3) for k in range(1, 5))
        return path(d, WHITE) + teeth + path(f'M{x - hw:.1f} {y:.1f} L{x + hw:.1f} {y - 2:.1f}', w=3) + path(d, 'none')
    if kind == 'scream':
        sw = h * 1.1
        d = f'M{x - sw:.1f} {y - 10:.1f} Q{x:.1f} {y - 24:.1f} {x + sw:.1f} {y - 14:.1f} Q{x + sw * .9:.1f} {y + sw * 1.4:.1f} {x:.1f} {y + sw * 1.45:.1f} Q{x - sw * .95:.1f} {y + sw * 1.3:.1f} {x - sw:.1f} {y - 10:.1f} Z'
        g = Polygon(_pts(d))
        top = g.intersection(Polygon([(x - 300, y - 40), (x + 300, y - 40), (x + 300, y + 2), (x - 300, y + 2)]))
        tongue = Point(x, y + sw * 1.5).buffer(sw * .6, 24).intersection(g)
        return path(d, MOUTH) + path(poly_d(top), WHITE, None) + path(poly_d(tongue), TONGUE, None) + path(d, 'none')
    if kind == 'forced':  # wide tight smile, teeth showing, corners strained
        hw = h * .95
        d = f'M{x - hw:.1f} {y - 8:.1f} Q{x:.1f} {y + 4:.1f} {x + hw:.1f} {y - 8:.1f} Q{x:.1f} {y + 22:.1f} {x - hw:.1f} {y - 8:.1f} Z'
        return path(d, WHITE) + path(f'M{x - hw * .7:.1f} {y - 1:.1f} L{x + hw * .7:.1f} {y - 1:.1f}', w=3) + path(d, 'none')
    raise ValueError(kind)


def _pts(d):
    from rigkit.vec import sample
    return sample(d, 2)[0]


# ---------------------------------------------------------------- the figure
def figure(spec, pose, e, seed=1):
    """One character in one pose, feet centre at (0, 0), y up is negative."""
    S = spec
    out_back, out = [], []
    lift = pose.get('lift', 0)
    sit = pose.get('sit', False)
    hip_y = -(S['leg'] if not sit else S['body_h'] * .15) - lift
    bw, bh = S['body_w'], S['body_h']
    body_cy = hip_y - bh / 2 + S.get('hip_in', bh * .12)
    lean = pose.get('lean', 0)
    sq = pose.get('squash', 1)
    lw, col = S['limb_w'], S['limb_colour']

    # legs (drawn first, behind the body)
    legs = []
    for side in (-1, 1):
        hx = side * S['hip_sep']
        if sit:
            foot = (side * S['hip_sep'] * 1.6 + S['leg'] * .55 * (1 if side > 0 else -.1), hip_y + 6)
            foot = (side * (S['hip_sep'] + S['leg'] * .55), -8 - lift)
            legs.append((noodle((hx, hip_y), foot, side * -S['leg'] * .1, lw, col), foot))
        else:
            spread = pose.get('stance', 1)
            foot = (side * S['hip_sep'] * spread * 1.25, -lift - (pose.get('tuck', 0) * S['leg'] * .4 if side > 0 else pose.get('tuck', 0) * S['leg'] * .2))
            legs.append((noodle((hx, hip_y), foot, side * pose.get('knee', 0) * S['leg'] * .1, lw, col), foot))
    for g, foot in legs:
        out_back.append(g)
    for (g, foot), side in zip(legs, (-1, 1)):
        fw = S['foot']
        out_back.append(path(wobble(shape('ellipse', foot[0] + side * fw * .3, foot[1] - fw * .22, fw * 1.25, fw * .55), 30 + side, .7, 22), S['foot_colour']))

    # body
    torso = [] if S['body'] in ('line', 'none') else [path(wobble(shape(S['body'], 0, body_cy, bw, bh), seed * 3, S['wob'], 40), S['body_colour'])]
    if S['body'] == 'line':
        torso = [path(f'M0 {hip_y:.1f} Q{bw * .3:.1f} {body_cy:.1f} 0 {hip_y - bh:.1f}', w=lw + 2)]
    if S.get('belly'):
        torso.append(path(wobble(shape('ellipse', 0, body_cy + bh * .12, bw * .55, bh * .5), 4, .6, 24), S['belly'], None))
    if S.get('accessory_body'):
        torso += S['accessory_body'](S, body_cy, bw, bh)

    # head
    neck_y = hip_y - bh + S.get('neck_in', 0)
    neck = S['neck'] * pose.get('neck', 1)
    hw, hh = S['head_w'], S['head_h']
    nod = pose.get('nod', 0)  # px the head dips
    hsx, hsy = pose.get('head_sx', 1), pose.get('head_sy', 1)
    hcy = neck_y - neck - hh / 2 + nod
    hcx = pose.get('head_dx', 0)
    head = shape(S['head'], hcx, hcy, hw * hsx, hh * hsy)
    neck_g = []
    if S['neck'] > 0:
        neck_g.append(noodle((0, neck_y + 6), (hcx * .7, hcy + hh * hsy * .3), 0, S['neck_w'], col))
    head_g = [path(wobble(head, seed * 5 + 1, S['wob'], 44), S['head_colour'])]
    if S.get('accessory_head_back'):
        head_g = S['accessory_head_back'](S, hcx, hcy, hw * hsx, hh * hsy, e) + head_g
    head_g += face(S['face'], S, e, hcx, hcy, scale=min(hsx, 1.1))
    if S.get('accessory_head'):
        head_g += S['accessory_head'](S, hcx, hcy, hw * hsx, hh * hsy, e)
    tilt = pose.get('tilt', 0)
    head_g = [f'<g transform="rotate({tilt} {hcx:.1f} {hcy + hh * .4:.1f})">' + ''.join(head_g) + '</g>']

    # arms
    arms = []
    sh_y = neck_y + S['shoulder_dy']
    for i, side in enumerate((-1, 1)):
        sx = side * S['shoulder_x']
        hx, hy, bend = pose.get('arms', ((-.3, 1, .2), (.3, 1, -.2)))[i]
        hand = (sx + hx * S['arm'], sh_y + hy * S['arm'])
        arms.append(noodle((sx, sh_y), hand, bend * S['arm'] * .25, lw, col))
        hs = S['hand']
        kind = pose.get('hands', ('mitt', 'mitt'))[i]
        if kind == 'fist':
            arms.append(path(wobble(shape('squircle', *hand, hs * 2.2, hs * 2), 40 + i, .5, 24), S['hand_colour']))
            arms.append(path(f'M{hand[0] - hs * .6:.1f} {hand[1] - hs * .2:.1f} L{hand[0] + hs * .6:.1f} {hand[1] - hs * .2:.1f}', w=3))
        else:
            arms.append(path(wobble(shape('ellipse', *hand, hs * 2, hs * 2), 40 + i, .5, 20), S['hand_colour']))
        if pose.get('phone') == i:
            arms.append(phone(hand[0] - side * 4, hand[1] - hs * 1.4, pose.get('phone_tilt', -10)))

    fx = []
    for kind in pose.get('fx', []):
        fx += effect(kind, S, hcx, hcy, hw, hh, sh_y, body_cy)

    stack = out_back + torso + neck_g + (arms if pose.get('arms_back') else []) + head_g + ([] if pose.get('arms_back') else arms) + fx
    g = ''.join(stack)
    if sq != 1:
        g = f'<g transform="translate(0 {-lift}) scale({1 / sq ** .5:.3f} {sq:.3f}) translate(0 {lift})">{g}</g>'
    if lean:
        g = f'<g transform="rotate({lean} 0 {hip_y:.1f})">{g}</g>'
    shadow = path(wobble(shape('ellipse', 0, 2, max(bw, hw) * .95 * (1 - min(lift, 80) / 160), 16), 2, .5, 20), '#000', None, extra=' opacity=".12"')
    return shadow + g


def phone(x, y, rot):
    d = wobble(shape('rect', x, y, 30, 50), 9, .4, 24)
    return (f'<g transform="rotate({rot} {x:.1f} {y:.1f})">' + path(d, '#3A3F58') +
            path(wobble(shape('rect', x, y - 2, 20, 34), 10, .3, 20), '#9EE6F0', None) + '</g>')


def effect(kind, S, hcx, hcy, hw, hh, sh_y, body_cy):
    o = []
    if kind == 'smear':  # ghost heads for the violent nod
        for k, dy in enumerate((-70, -38)):
            g = shape(S['head'], hcx, hcy + dy, hw * .9, hh * .75)
            o.append(path(wobble(g, 70 + k, 2, 30), S['head_colour'], INK, extra=f' opacity="{.25 + k * .15}"'))
        for k in (-1, 0, 1):
            x = hcx + k * hw * .55
            o.append(path(f'M{x:.1f} {hcy - hh * .9:.1f} L{x:.1f} {hcy - hh * .55:.1f}', w=4))
    if kind == 'boing':
        for side in (-1, 1):
            x = hcx + side * (hw / 2 + 22)
            o.append(path(f'M{x:.1f} {hcy - 30:.1f} q{side * 14} 10 0 20 q{-side * 14} 10 0 20 q{side * 14} 10 0 20', w=4))
    if kind == 'steam':
        for side in (-1, 1):
            x = hcx + side * hw * .45
            y = hcy - hh / 2 - 10
            o.append(path(wobble(shape('ellipse', x + side * 14, y - 18, 34, 26), 80 + side, 1.2, 20), WHITE))
            o.append(path(wobble(shape('ellipse', x + side * 30, y - 44, 24, 20), 82 + side, 1, 20), WHITE))
    if kind == 'sparkle':
        for (dx, dy, r) in ((-hw * .75, -hh * .5, 14), (hw * .8, -hh * .7, 18), (hw * .7, hh * .1, 10)):
            x, y = hcx + dx, hcy + dy
            o.append(path(f'M{x:.1f} {y - r:.1f} Q{x:.1f} {y:.1f} {x + r:.1f} {y:.1f} Q{x:.1f} {y:.1f} {x:.1f} {y + r:.1f} Q{x:.1f} {y:.1f} {x - r:.1f} {y:.1f} Q{x:.1f} {y:.1f} {x:.1f} {y - r:.1f} Z', '#FFD23F', INK, 3))
    if kind == 'sweat':
        x, y = hcx + hw * .48, hcy - hh * .2
        o.append(path(f'M{x:.1f} {y - 16:.1f} Q{x + 12:.1f} {y + 4:.1f} {x:.1f} {y + 8:.1f} Q{x - 12:.1f} {y + 4:.1f} {x:.1f} {y - 16:.1f} Z', '#8FD3FF', INK, 3))
    if kind == 'zz':
        x, y = hcx + hw * .55, hcy - hh * .55
        o.append(path(f'M{x:.1f} {y:.1f} l14 0 l-14 14 l14 0', w=3.5))
        o.append(path(f'M{x + 20:.1f} {y - 26:.1f} l10 0 l-10 10 l10 0', w=3))
    if kind == 'anger':  # cross-popping vein
        x, y = hcx - hw * .32, hcy - hh * .38
        for a in (45, 135, 225, 315):
            r = math.radians(a)
            o.append(path(f'M{x + math.cos(r) * 4:.1f} {y + math.sin(r) * 4:.1f} Q{x + math.cos(r + .5) * 12:.1f} {y + math.sin(r + .5) * 12:.1f} {x + math.cos(r) * 15:.1f} {y + math.sin(r) * 15:.1f}', stroke='#D7263D', w=4.5))
    return o


# ---------------------------------------------------------------- the cast
def face_spec(**k):
    base = dict(eye_style='big', eye_sep=28, eye_rx=18, eye_ry=24, eye_y=-4, pupil=.5, look=10, brow_gap=10,
                brow_w=30, brow_thick=7, mouth_y=44, mouth_w=46, lid_colour='#E9D9B8')
    base.update(k)
    return base


def headset(S, hx, hy, w, h, e):
    return [path(f'M{hx - w * .5:.1f} {hy:.1f} Q{hx:.1f} {hy - h * .95:.1f} {hx + w * .5:.1f} {hy:.1f}', w=7),
            path(wobble(shape('rect', hx - w * .5, hy + 4, 18, 30), 90, .4, 16), '#3A3F58'),
            path(wobble(shape('rect', hx + w * .5, hy + 4, 18, 30), 91, .4, 16), '#3A3F58'),
            path(f'M{hx - w * .5:.1f} {hy + 14:.1f} Q{hx - w * .45:.1f} {hy + h * .4:.1f} {hx - w * .12:.1f} {hy + h * .38:.1f}', w=4),
            dot(hx - w * .1, hy + h * .38, 6, '#3A3F58')]


def lanyard(S, cy, w, h):
    return [path(f'M{-w * .28:.1f} {cy - h * .5:.1f} L0 {cy + h * .02:.1f} L{w * .28:.1f} {cy - h * .5:.1f}', stroke='#E04F5F', w=4),
            path(wobble(shape('rect', 0, cy + h * .12, 26, 30), 92, .3, 16), WHITE, INK, 3),
            path(f'M-6 {cy + h * .1:.1f} L6 {cy + h * .1:.1f}', w=2.5)]


def cap(S, hx, hy, w, h, e):  # backwards cap for the intern
    top = hy - h * .38
    return [path(wobble(shape('ellipse', hx, top, w * .92, h * .5), 93, .8, 28), '#F2B134'),
            path(f'M{hx + w * .32:.1f} {top + 8:.1f} q{w * .3:.1f} -4 {w * .34:.1f} 10', w=10, stroke=INK),
            path(f'M{hx + w * .32:.1f} {top + 8:.1f} q{w * .3:.1f} -4 {w * .34:.1f} 10', w=4, stroke='#F2B134')]


def tuft(S, hx, hy, w, h, e):  # the bored guy's three hairs
    y = hy - h / 2 + 2
    return [path(f'M{hx - 6:.1f} {y:.1f} q-10 -22 4 -34', w=5), path(f'M{hx + 2:.1f} {y:.1f} q2 -26 16 -30', w=5),
            path(f'M{hx + 9:.1f} {y + 1:.1f} q14 -14 26 -10', w=5)]


def spikes(S, hx, hy, w, h, e):  # angry one: a crest of three spikes
    y = hy - h / 2 + 8
    d = f'M{hx - 26:.1f} {y + 4:.1f} L{hx - 18:.1f} {y - 26:.1f} L{hx - 4:.1f} {y - 2:.1f} L{hx + 4:.1f} {y - 34:.1f} L{hx + 14:.1f} {y - 2:.1f} L{hx + 26:.1f} {y - 22:.1f} L{hx + 28:.1f} {y + 6:.1f} Z'
    return [path(d, S['head_colour'])]


def glasses(S, hx, hy, w, h, e):
    f = S['face']
    y = hy + f['eye_y']
    o = []
    for side in (-1, 1):
        x = hx + side * f['eye_sep']
        o.append(path(wobble(shape('rect', x, y, f['eye_rx'] * 2 + 16, f['eye_ry'] * 2 + 10), 94 + side, .4, 24), 'none', INK, 4.5))
    o.append(path(f'M{hx - f["eye_sep"] + f["eye_rx"] + 8:.1f} {y:.1f} L{hx + f["eye_sep"] - f["eye_rx"] - 8:.1f} {y:.1f}', w=4.5))
    return o


def cast(direction):
    """direction: 'beans' | 'shapes' | 'lines'"""
    common = dict(hip_sep=14, foot=30, hand=11, wob=2.2, shoulder_dy=18, neck_w=16)
    if direction == 'beans':
        lim = '#2B2233'
        return [
            dict(common, name='Bored Guy', head='ellipse', head_w=176, head_h=160, body='pear', body_w=86, body_h=96,
                 neck=4, leg=56, limb_w=12, arm=78, shoulder_x=34, head_colour='#F7C948', body_colour='#58B4E0',
                 limb_colour='#F7C948', hand_colour='#F7C948', foot_colour='#3A3F58', accessory_head=tuft,
                 face=face_spec(eye_sep=34, eye_rx=24, eye_ry=30, pupil=.42, mouth_y=48, brow_w=34, lid_colour='#E5B53A')),
            dict(common, name='The Professional', head='squircle', head_w=104, head_h=110, body='rect', body_w=96, body_h=170,
                 neck=10, leg=78, limb_w=11, arm=96, shoulder_x=40, head_colour='#7FD1B9', body_colour='#3E6A8A',
                 limb_colour='#7FD1B9', hand_colour='#7FD1B9', foot_colour='#2B2233', accessory_head=headset,
                 face=face_spec(eye_sep=22, eye_rx=14, eye_ry=17, pupil=.5, mouth_y=34, mouth_w=36, brow_w=26, brow_gap=8, brow_thick=8, lid_colour='#63B59E')),
            dict(common, name='The Angry One', head='egg', head_w=124, head_h=114, body='ellipse', body_w=70, body_h=52,
                 neck=0, leg=28, limb_w=10, arm=50, shoulder_x=26, shoulder_dy=4, hip_sep=12, foot=24, hand=12,
                 head_colour='#F2604B', body_colour='#F2604B', limb_colour='#F2604B', hand_colour='#F2604B',
                 foot_colour='#2B2233', accessory_head_back=spikes, neck_in=10,
                 face=face_spec(eye_sep=24, eye_rx=15, eye_ry=17, pupil=.55, mouth_y=34, mouth_w=40, brow_w=30, brow_thick=10, brow_gap=6, lid_colour='#D84C39')),
            dict(common, name='The Intern', head='ellipse', head_w=84, head_h=96, body='bean', body_w=60, body_h=118,
                 neck=40, leg=92, limb_w=9, arm=92, shoulder_x=24, head_colour='#C3A6F0', body_colour='#F6F0E4',
                 limb_colour='#C3A6F0', hand_colour='#C3A6F0', foot_colour='#3A3F58', accessory_head=cap, accessory_body=lanyard,
                 face=face_spec(eye_sep=18, eye_rx=12, eye_ry=15, pupil=.55, mouth_y=30, mouth_w=32, brow_w=20, brow_thick=6, brow_gap=7, look=6, lid_colour='#A98CD8')),
        ]
    if direction == 'shapes':
        return [
            dict(common, name='Bored Guy', head='ellipse', head_w=190, head_h=184, body='rect', body_w=60, body_h=78,
                 neck=0, leg=50, limb_w=8, arm=74, shoulder_x=24, head_colour='#FFE08A', body_colour='#2F7DD1',
                 limb_colour=None, hand_colour='#FFE08A', foot_colour='#2B2233', accessory_head=tuft,
                 face=face_spec(eye_sep=36, eye_rx=27, eye_ry=34, pupil=.36, mouth_y=54, brow_w=34, lid_colour='#E8C66A')),
            dict(common, name='The Professional', head='rect', head_w=118, head_h=280, body='none', body_w=1, body_h=1,
                 neck=0, leg=70, limb_w=8, arm=100, shoulder_x=58, shoulder_dy=-110, head_colour='#2FA69A', body_colour='#2FA69A',
                 limb_colour=None, hand_colour='#2FA69A', foot_colour='#2B2233', accessory_head=glasses,
                 face=face_spec(eye_sep=26, eye_rx=13, eye_ry=13, eye_y=-80, pupil=.55, mouth_y=36, mouth_w=34, brow_w=26, brow_thick=8, lid_colour='#258C82')),
            dict(common, name='The Angry One', head='tri', head_w=150, head_h=140, body='none', body_w=1, body_h=1,
                 neck=0, leg=30, limb_w=8, arm=54, shoulder_x=46, shoulder_dy=-36, hand=12, foot=24,
                 head_colour='#EF4B3F', body_colour='#EF4B3F', limb_colour=None, hand_colour='#EF4B3F', foot_colour='#2B2233',
                 face=face_spec(eye_sep=20, eye_rx=13, eye_ry=15, eye_y=18, pupil=.55, mouth_y=34, mouth_w=34, brow_w=26, brow_thick=10, brow_gap=5, lid_colour='#C93A30')),
            dict(common, name='The Intern', head='vtri', head_w=118, head_h=132, body='none', body_w=1, body_h=1,
                 neck=0, leg=96, limb_w=7, arm=90, shoulder_x=40, shoulder_dy=-80,
                 head_colour='#B48EF0', body_colour='#B48EF0', limb_colour=None, hand_colour='#B48EF0', foot_colour='#2B2233', accessory_head=cap,
                 face=face_spec(eye_sep=20, eye_rx=12, eye_ry=14, eye_y=-26, pupil=.55, mouth_y=30, mouth_w=30, brow_w=20, brow_thick=6, look=6, lid_colour='#9A72D8')),
        ]
    if direction == 'lines':
        return [
            dict(common, name='Bored Guy', head='ellipse', head_w=170, head_h=150, body='line', body_w=30, body_h=90,
                 neck=6, leg=62, limb_w=6, arm=74, shoulder_x=2, head_colour='#FFFFFF', body_colour=INK, wob=3,
                 limb_colour=None, hand_colour=INK, foot_colour=INK, hand=8, foot=22, accessory_head=tuft, neck_w=6,
                 face=face_spec(eye_style='big', eye_sep=30, eye_rx=22, eye_ry=28, pupil=.45, brow_w=32, lid_colour='#E4E1DA')),
            dict(common, name='The Professional', head='squircle', head_w=110, head_h=120, body='line', body_w=10, body_h=150,
                 neck=10, leg=90, limb_w=6, arm=100, shoulder_x=2, head_colour='#FFFFFF', body_colour=INK, wob=3,
                 limb_colour=None, hand_colour=INK, foot_colour=INK, hand=8, foot=22, accessory_head=headset, neck_w=6,
                 face=face_spec(eye_sep=24, eye_rx=13, eye_ry=13, pupil=.55, mouth_y=36, mouth_w=34, brow_w=26, brow_thick=8, lid_colour='#E4E1DA')),
            dict(common, name='The Angry One', head='egg', head_w=120, head_h=110, body='line', body_w=20, body_h=40,
                 neck=0, leg=32, limb_w=6, arm=50, shoulder_x=2, shoulder_dy=6, head_colour='#FF5A4E', body_colour=INK, wob=3,
                 limb_colour=None, hand_colour=INK, foot_colour=INK, hand=9, foot=20, accessory_head_back=spikes, neck_w=6,
                 face=face_spec(eye_sep=24, eye_rx=15, eye_ry=17, pupil=.55, mouth_y=34, mouth_w=40, brow_w=30, brow_thick=10, brow_gap=6, lid_colour='#E04A3F')),
            dict(common, name='The Intern', head='ellipse', head_w=80, head_h=92, body='line', body_w=-30, body_h=120,
                 neck=36, leg=100, limb_w=6, arm=92, shoulder_x=2, head_colour='#FFFFFF', body_colour=INK, wob=3,
                 limb_colour=None, hand_colour=INK, foot_colour=INK, hand=8, foot=22, accessory_head=cap, neck_w=6,
                 face=face_spec(eye_sep=18, eye_rx=12, eye_ry=15, pupil=.55, mouth_y=30, mouth_w=32, brow_w=20, brow_thick=6, look=6, lid_colour='#E4E1DA')),
        ]


# ---------------------------------------------------------------- the sheet poses
POSES = {
    'neutral': (dict(arms=((-.25, 1, .2), (.25, 1, -.2))),
                dict(mouth='flat', gaze=(0, 0))),
    'bored': (dict(sit=True, lean=8, neck=.5, tilt=10, nod=10, phone=1, arms=((.25, .55, -.5), (-.15, .5, .6)), fx=['zz']),
              dict(mouth='flat', mouth_w=.8, lid=.55, low_lid=.05, gaze=(.2, .8), brow=(-2, -2), brow_tilt=-6, brow_arch=0)),
    'excited': (dict(lift=26, squash=1.08, stance=.8, tuck=.6, arms=((-.9, -.7, .3), (.9, -.75, -.3)), hands=('mitt', 'mitt'), fx=['sparkle']),
                dict(mouth='grin', mouth_w=1.15, pupil=1.25, brow=(14, 14), brow_arch=8)),
    'poker face': (dict(arms=((-.18, 1, .05), (.18, 1, -.05))),
                   dict(mouth='tiny', lid=.42, gaze=(0, 0), pupil=.75, brow=(-4, -4), brow_arch=0)),
    'angry': (dict(stance=1.6, knee=1, squash=.94, lean=-4, arms=((-.55, .55, -.8), (.55, .55, .8)), hands=('fist', 'fist'), fx=['steam', 'anger']),
              dict(mouth='grit', lid=.38, lid_tilt=26, pupil=.6, brow=(-6, -6), brow_tilt=24, brow_arch=-2)),
    'extreme nod': (dict(lift=34, squash=1.12, nod=26, neck=1.8, head_sx=.9, head_sy=1.18, tilt=-6, stance=.7, tuck=1,
                         arms=((-.85, -.2, .9), (.8, -.45, -.9)), fx=['smear', 'boing']),
                    dict(mouth='grin', mouth_w=1.25, pupil=1.1, wobble_eyes=1, gaze=(.3, -.2), brow=(18, 8), brow_tilt=(-10, 6), brow_arch=10)),
}

BG = {'beans': '#F4EAD5', 'shapes': '#FBE7D3', 'lines': '#EFEDE6'}
TITLE = {'beans': 'A  ·  Beans (soft bodies, hose limbs)', 'shapes': 'B  ·  Shapes (one bold silhouette each)',
         'lines': 'C  ·  Ink line bodies, flat heads'}


def svg_cell(body, w, h, bg, ox, oy):
    return f'<rect x="0" y="0" width="{w}" height="{h}" fill="{bg}"/><g transform="translate({ox} {oy})">{body}</g>'


def font(size):
    from PIL import ImageFont
    for p in ('/System/Library/Fonts/SFNSRounded.ttf', '/System/Library/Fonts/Helvetica.ttc'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except OSError:
                pass
    return ImageFont.load_default()


def sheet(direction, out):
    from PIL import Image, ImageDraw
    CW, CH, TOP, LEFT = 340, 470, 140, 200
    chars = cast(direction)
    W, H = LEFT + CW * len(POSES), TOP + CH * len(chars)
    img = Image.new('RGB', (W, H), BG[direction])
    dr = ImageDraw.Draw(img)
    dr.text((24, 26), TITLE[direction], fill=INK, font=font(38))
    for j, name in enumerate(POSES):
        dr.text((LEFT + j * CW + 20, TOP - 40), name, fill='#6B6070', font=font(24))
    for i, spec in enumerate(chars):
        dr.text((20, TOP + i * CH + CH // 2 - 14), spec['name'], fill=INK, font=font(24))
        for j, (pname, (pose, expr)) in enumerate(POSES.items()):
            body = figure(spec, pose, expr, seed=i + 1)
            cell = render(svg_cell(f'<g transform="scale(.8)">{body}</g>', CW, CH, BG[direction], CW // 2, CH - 30), (CW, CH))
            img.paste(cell.convert('RGB'), (LEFT + j * CW, TOP + i * CH))
    img.save(out)
    return out


def lineup(out):
    from PIL import Image, ImageDraw
    dirs = ['beans', 'shapes', 'lines']
    CW, CH = 760, 470
    img = Image.new('RGB', (CW * 3, CH + 80), '#FFFFFF')
    dr = ImageDraw.Draw(img)
    for k, dname in enumerate(dirs):
        body = ''
        xs = (-270, -95, 75, 240)
        for i, spec in enumerate(cast(dname)):
            body += f'<g transform="translate({xs[i]} 0)">' + figure(spec, *POSES['neutral'], seed=i + 1) + '</g>'
        cell = render(svg_cell(body, CW, CH, BG[dname], CW // 2, CH - 30), (CW, CH))
        img.paste(cell.convert('RGB'), (k * CW, 80))
        dr.text((k * CW + 24, 22), TITLE[dname], fill=INK, font=font(30))
    img.save(out)


if __name__ == '__main__':
    os.makedirs(os.path.join(HERE, 'sheets'), exist_ok=True)
    lineup(os.path.join(HERE, 'sheets', '0-lineup.png'))
    for d, n in (('beans', 1), ('shapes', 2), ('lines', 3)):
        print(sheet(d, os.path.join(HERE, 'sheets', f'{n}-{d}.png')))
