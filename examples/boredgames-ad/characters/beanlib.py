"""The Beans family: one drawing recipe, one part tree, many characters.

Every bean has the same part names, so one pose table (../anim/bean.js)
plays on all of them:

  rig
    legL legR                      (pivot at the hip; leg + foot)
    body                           (pivot at the hip; squash, lean)
      torso  [extra body art]
      armL > foreL                 (shoulder, elbow; forearm + hand)
      armR > foreR
      head                         (pivot at the neck)
        back   (spikes, hair behind)
        skull
        blush
        eyeL > pupilL, eyeMaskL(mask), lidL(clipped), rimL
        eyeR > ...
        browL browR
        mouth > mFlat mTiny mSmile mGrin mGrit mScream mO mForced
        hair   (tuft, follow-through)
        gear   (headset, cap)
        twitch sweat steamL steamR vein
"""
import math, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'python'))
from shapely.geometry import Point, Polygon  # noqa: E402
from shapely import affinity  # noqa: E402
from rigkit import Character, Part, Mask  # noqa: E402
from rigkit.vec import poly_d, sample, capsule, capsule_open  # noqa: E402

INK = '#2B2233'
LINE = 9            # outline width in stage px (stage drawings are ~2x the concept sheet)
WHITE = '#FFFDF6'
MOUTH = '#5B2035'
TONGUE = '#E8737A'
SCALE = 0.2         # rig units per stage px, the same for every character and prop
STAGE = (700, 1000)
FEET = (350, 950)

MOUTHS = ['mFlat', 'mTiny', 'mSmile', 'mGrin', 'mGrit', 'mScream', 'mO', 'mForced', 'mShy']


# ---------------------------------------------------------------- drawing helpers
def _noise(seed):
    r = random.Random(seed)
    waves = [(r.randint(2, 5), r.uniform(0, 6.3), r.uniform(.4, 1)) for _ in range(3)]
    return lambda t: sum(a * math.sin(k * t + p) for k, p, a in waves) / 2.2


def smooth_d(pts, closed=True):
    n = len(pts)
    get = (lambda i: pts[i % n]) if closed else (lambda i: pts[max(0, min(n - 1, i))])
    d = f'M{pts[0][0]:.1f} {pts[0][1]:.1f}'
    for i in range(n if closed else n - 1):
        p0, p1, p2, p3 = get(i - 1), get(i), get(i + 1), get(i + 2)
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f' C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f}'
    return d + (' Z' if closed else '')


def wobble(poly, seed, amt=4.0, n=40):
    """A hand-drawn version of a shapely polygon: closed cubic path data."""
    ring = poly.exterior
    pts = [ring.interpolate(i / n, normalized=True).coords[0] for i in range(n)]
    cx, cy = poly.centroid.x, poly.centroid.y
    nz = _noise(seed)
    out = []
    for i, (x, y) in enumerate(pts):
        a = math.atan2(y - cy, x - cx)
        k = nz(i / n * 2 * math.pi) * amt
        out.append((x + math.cos(a) * k, y + math.sin(a) * k))
    return smooth_d(out)


def shape(kind, cx, cy, w, h):
    if kind == 'ellipse':
        return affinity.scale(Point(cx, cy).buffer(1, 64), w / 2, h / 2)
    pts = []
    for i in range(96):
        t = i / 96 * 2 * math.pi
        c, s = math.cos(t), math.sin(t)
        if kind == 'squircle':
            pts.append((cx + w / 2 * math.copysign(abs(c) ** .45, c), cy + h / 2 * math.copysign(abs(s) ** .45, s)))
        elif kind == 'pear':
            pts.append((cx + w / 2 * c * (.72 + .28 * (s + 1) / 2), cy + h / 2 * s))
        elif kind == 'egg':
            pts.append((cx + w / 2 * c * (1 - .2 * (s + 1) / 2), cy + h / 2 * s))
        elif kind == 'bean':
            pts.append((cx + w / 2 * c * (1 - .08 * math.cos(2 * t)), cy + h / 2 * s))
    if kind == 'rect':
        r = min(w, h) * .22
        return Polygon([(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]).buffer(-r).buffer(r, 32)
    return Polygon(pts)


def P(d, fill='none', stroke=INK, w=LINE, opacity=None):
    s = f' stroke="{stroke}" stroke-width="{w}"' if stroke else ''
    o = f' opacity="{opacity}"' if opacity is not None else ''
    return f'<path d="{d}" fill="{fill}"{s}{o}/>'


def stroke(d, w=LINE, colour=INK):
    return P(d, 'none', colour, w)


def blob(kind, cx, cy, w, h, colour, seed, amt=4.0, outline=True):
    return P(wobble(shape(kind, cx, cy, w, h), seed, amt), colour, INK if outline else None)


def limb(a, b, r1, r2, colour, joint=True):
    """A limb segment; with joint=True its start is an unoutlined round cap
    (drawn over its parent so the elbow or knee shows no seam)."""
    if joint:
        return [P(capsule(*a, *b, r1, r2), colour, None), stroke(capsule_open(*a, *b, r1, r2))]
    return [P(capsule(*a, *b, r1, r2), colour)]


def _pts(d):
    return sample(d, 2)[0]


# ---------------------------------------------------------------- mouths
def mouths(x, y, w):
    h = w / 2
    m = {}
    m['mFlat'] = [stroke(f'M{x - h * .6:.1f} {y:.1f} L{x + h * .6:.1f} {y + 2:.1f}')]
    m['mTiny'] = [stroke(f'M{x - h * .22:.1f} {y:.1f} L{x + h * .22:.1f} {y:.1f}')]
    m['mSmile'] = [stroke(f'M{x - h * .7:.1f} {y - 8:.1f} Q{x:.1f} {y + h * .6:.1f} {x + h * .7:.1f} {y - 8:.1f}')]
    m['mShy'] = [stroke(f'M{x - h * .35:.1f} {y:.1f} Q{x + h * .05:.1f} {y + 14:.1f} {x + h * .42:.1f} {y - 10:.1f}')]
    d = (f'M{x - h:.1f} {y - 12:.1f} Q{x:.1f} {y - 4:.1f} {x + h:.1f} {y - 12:.1f} Q{x + h * .8:.1f} {y + h * 1.1:.1f} {x:.1f} {y + h * 1.1:.1f} '
         f'Q{x - h * .8:.1f} {y + h * 1.1:.1f} {x - h:.1f} {y - 12:.1f} Z')
    tongue = Point(x + h * .15, y + h * 1.05).buffer(h * .45, 24).intersection(Polygon(_pts(d)))
    m['mGrin'] = [P(d, MOUTH), P(poly_d(tongue), TONGUE, None), P(d)]
    hw, hh = h * .8, h * .34
    d = f'M{x - hw:.1f} {y - hh:.1f} L{x + hw:.1f} {y - hh * 1.3:.1f} L{x + hw * .95:.1f} {y + hh:.1f} L{x - hw * .9:.1f} {y + hh * 1.2:.1f} Z'
    m['mGrit'] = [P(d, WHITE)] + [stroke(f'M{x - hw + hw * 2 * k / 5:.1f} {y - hh * 1.25:.1f} L{x - hw + hw * 2 * k / 5:.1f} {y + hh * 1.2:.1f}', 5) for k in range(1, 5)] + \
                 [stroke(f'M{x - hw:.1f} {y:.1f} L{x + hw:.1f} {y - 3:.1f}', 5), P(d)]
    sw = h * 1.15
    d = (f'M{x - sw:.1f} {y - 20:.1f} Q{x:.1f} {y - 46:.1f} {x + sw:.1f} {y - 26:.1f} Q{x + sw * .9:.1f} {y + sw * 1.4:.1f} {x:.1f} {y + sw * 1.45:.1f} '
         f'Q{x - sw * .95:.1f} {y + sw * 1.3:.1f} {x - sw:.1f} {y - 20:.1f} Z')
    g = Polygon(_pts(d))
    top = g.intersection(Polygon([(x - 600, y - 80), (x + 600, y - 80), (x + 600, y + 4), (x - 600, y + 4)]))
    tongue = Point(x, y + sw * 1.5).buffer(sw * .6, 24).intersection(g)
    m['mScream'] = [P(d, MOUTH), P(poly_d(top), WHITE, None), P(poly_d(tongue), TONGUE, None), P(d)]
    m['mO'] = [blob('ellipse', x, y + 8, w * .3, w * .38, MOUTH, 5, 1.2)]
    hw = h * .95
    d = f'M{x - hw:.1f} {y - 14:.1f} Q{x:.1f} {y + 8:.1f} {x + hw:.1f} {y - 14:.1f} Q{x:.1f} {y + 40:.1f} {x - hw:.1f} {y - 14:.1f} Z'
    m['mForced'] = [P(d, WHITE), stroke(f'M{x - hw * .72:.1f} {y - 1:.1f} L{x + hw * .72:.1f} {y - 1:.1f}', 5), P(d),
                    stroke(f'M{x - hw - 6:.1f} {y - 24:.1f} L{x - hw - 12:.1f} {y - 10:.1f}', 5), stroke(f'M{x + hw + 6:.1f} {y - 24:.1f} L{x + hw + 12:.1f} {y - 10:.1f}', 5)]
    return m


# ---------------------------------------------------------------- the bean
def bean(S):
    """S: the character's spec (stage px). Returns (Character, root Part)."""
    hip_y = FEET[1] - S['leg']
    cx = FEET[0]
    col, lim = S['body_colour'], S['limb_colour']

    # legs
    legs = []
    for side, nm in ((-1, 'legL'), (1, 'legR')):
        hx = cx + side * S['hip_sep']
        foot = (hx + side * 4, FEET[1] - S['foot'] * .3)
        art = limb((hx, hip_y), foot, S['limb_r'], S['limb_r'] * .9, lim, joint=False)
        fw = S['foot']
        art.append(blob('ellipse', foot[0] + side * fw * .32, FEET[1] - fw * .22, fw * 1.3, fw * .56, S['foot_colour'], 30 + side, 1.5))
        legs.append(Part(nm, (hx, hip_y), art))

    # torso
    bw, bh = S['body_w'], S['body_h']
    body_cy = hip_y - bh / 2 + S.get('hip_in', bh * .14)
    torso = [blob(S['body'], cx, body_cy, bw, bh, col, S['seed'] * 3, S.get('wob', 4))] if bw > 1 else []
    if S.get('torso_art'):
        torso = S['torso_art'](S, cx, body_cy, bw, bh)
    torso += S.get('body_extra', lambda *a: [])(S, cx, body_cy, bw, bh)
    neck_y = body_cy - bh / 2 + S.get('neck_in', 14)

    # head
    hw, hh = S['head_w'], S['head_h']
    hcy = neck_y - S['neck'] - hh / 2 + S.get('head_sink', 14)
    hcx = cx
    head_kids = []
    head_kids.append(Part('back', (hcx, hcy - hh / 2), S.get('back', lambda *a: [])(S, hcx, hcy, hw, hh)))
    neck_art = limb((cx, neck_y + 10), (cx, hcy + hh * .3), S['neck_r'], S['neck_r'], lim, joint=False) if S['neck'] > 0 else []
    if S.get('neck_art'):
        neck_art = S['neck_art'](S, cx, neck_y, hcy, hh)
    skull = S['skull_art'](S, hcx, hcy, hw, hh) if S.get('skull_art') else [blob(S['head'], hcx, hcy, hw, hh, S['head_colour'], S['seed'] * 5 + 1, S.get('wob', 4))]
    head_kids.append(Part('skull', (hcx, hcy), skull))
    f = S['face']
    ey = hcy + f['eye_y']
    blush = []
    for side in (-1, 1):
        blush.append(P(wobble(shape('ellipse', hcx + side * (f['eye_sep'] + f['eye_rx'] * .6), ey + f['eye_ry'] + 20, 70, 28), 3 + side, 1.5), '#F29A9A', None, opacity=.8))
    head_kids.append(Part('blush', (hcx, ey + f['eye_ry'] + 20), blush, opacity=0))
    for side, s in ((-1, 'L'), (1, 'R')):
        ex = hcx + side * f['eye_sep']
        rx, ry = f['eye_rx'], f['eye_ry']
        eye = shape('ellipse', ex, ey, 2 * rx, 2 * ry)
        white = P(wobble(eye, 11 + side, 1.5, 32), WHITE, None)
        pr = min(rx, ry) * f['pupil']
        pupil = [P(wobble(shape('ellipse', ex, ey + ry * .08, 2 * pr, 2 * pr), 20 + side, .8, 20), INK, None),
                 P(wobble(shape('ellipse', ex - pr * .35, ey - pr * .35, pr * .56, pr * .56), 22 + side, .4, 16), WHITE, None)]
        top = ey - ry
        big = 2 * ry + 30
        lid = [P(f'M{ex - rx - 30:.1f} {top - big:.1f} L{ex + rx + 30:.1f} {top - big:.1f} L{ex + rx + 30:.1f} {top:.1f} L{ex - rx - 30:.1f} {top:.1f} Z', f['lid_colour'], None),
               stroke(f'M{ex - rx - 30:.1f} {top:.1f} L{ex + rx + 30:.1f} {top:.1f}', LINE + 1)]
        mask_pts = [tuple(p) for p in list(eye.buffer(-1).exterior.coords)[:-1:3]]
        rim = P(wobble(eye, 11 + side, 1.5, 32), 'none')
        head_kids.append(Part(f'eye{s}', (ex, ey), [
            white,
            Part(f'pupil{s}', (ex, ey), pupil),
            Part(f'eyeMask{s}', (ex, ey), [Mask(f'm{s}', mask_pts)]),
            Part(f'lid{s}', (ex, top), lid, clip_by=f'm{s}'),
            rim,
        ]))
        by = ey - ry - f['brow_gap']
        bw2 = f['brow_w'] / 2
        head_kids.append(Part(f'brow{s}', (ex, by), [stroke(f'M{ex - bw2:.1f} {by + 3:.1f} Q{ex:.1f} {by - 9:.1f} {ex + bw2:.1f} {by + 3:.1f}', f['brow_thick'])]))
    my = hcy + f['mouth_y']
    ms = mouths(hcx, my, f['mouth_w'])
    head_kids.append(Part('mouth', (hcx, my), [Part(k, (hcx, my), ms[k], opacity=1 if k == 'mFlat' else 0) for k in MOUTHS]))
    head_kids.append(Part('hair', (hcx, hcy - hh / 2 + 4), S.get('hair', lambda *a: [])(S, hcx, hcy, hw, hh)))
    head_kids.append(Part('gear', (hcx, hcy), S.get('gear', lambda *a: [])(S, hcx, hcy, hw, hh)))
    # effects that ride on the head (hidden at rest)
    tx, ty = hcx + f['eye_sep'], ey
    tw = [stroke(f'M{tx + math.cos(math.radians(a)) * (f["eye_rx"] + 18):.1f} {ty + math.sin(math.radians(a)) * (f["eye_ry"] + 14):.1f} '
                 f'L{tx + math.cos(math.radians(a)) * (f["eye_rx"] + 46):.1f} {ty + math.sin(math.radians(a)) * (f["eye_ry"] + 38):.1f}', 7) for a in (-70, -30, 10)]
    head_kids.append(Part('twitch', (tx, ty), tw, opacity=0))
    sx, sy = hcx + hw * .5, hcy - hh * .15
    head_kids.append(Part('sweat', (sx, sy), [P(f'M{sx:.1f} {sy - 30:.1f} Q{sx + 22:.1f} {sy + 8:.1f} {sx:.1f} {sy + 16:.1f} Q{sx - 22:.1f} {sy + 8:.1f} {sx:.1f} {sy - 30:.1f} Z', '#8FD3FF', INK, 6)], opacity=0))
    for side, s in ((-1, 'L'), (1, 'R')):
        x, y = hcx + side * hw * .42, hcy - hh / 2 - 20
        art = S['steam_art'](S, side, hcx, hcy, hw, hh) if S.get('steam_art') else [blob('ellipse', x + side * 30, y - 36, 70, 52, WHITE, 80 + side, 3),
                                                                                 blob('ellipse', x + side * 62, y - 88, 48, 40, WHITE, 82 + side, 2)]
        head_kids.append(Part(f'steam{s}', (x, y), art, opacity=0))
    vx, vy = hcx - hw * .3, hcy - hh * .36
    vein = [stroke(f'M{vx + math.cos(math.radians(a)) * 8:.1f} {vy + math.sin(math.radians(a)) * 8:.1f} Q{vx + math.cos(math.radians(a) + .5) * 24:.1f} {vy + math.sin(math.radians(a) + .5) * 24:.1f} '
                   f'{vx + math.cos(math.radians(a)) * 30:.1f} {vy + math.sin(math.radians(a)) * 30:.1f}', 8, '#D7263D') for a in (45, 135, 225, 315)]
    head_kids.append(Part('vein', (vx, vy), vein, opacity=0))

    neck = Part('neck', (cx, neck_y), neck_art)

    # arms
    arms = {}
    sh_y = neck_y + S['shoulder_dy']
    for side, s in ((-1, 'L'), (1, 'R')):
        sh = (cx + side * S['shoulder_x'], sh_y)
        el = (sh[0] + side * S['arm'] * .18, sh_y + S['arm'] * .5)
        hd = (el[0] + side * S['arm'] * .04, el[1] + S['arm'] * .5)
        upper = limb(sh, el, S['limb_r'], S['limb_r'] * .95, lim, joint=False)
        fore = limb(el, hd, S['limb_r'] * .93, S['limb_r'] * .9, lim) + [blob('ellipse', *hd, S['hand'] * 2, S['hand'] * 2, S['hand_colour'], 40 + side, 1.2)]
        if S.get('fists'):
            fore.append(stroke(f'M{hd[0] - S["hand"] * .55:.1f} {hd[1] - S["hand"] * .1:.1f} L{hd[0] + S["hand"] * .55:.1f} {hd[1] - S["hand"] * .1:.1f}', 5))
        hand = Part(f'hand{s}', hd, [])  # an empty part where held props hang
        if s == 'R':  # a smartphone in the right hand, hidden unless a state shows it
            px, py = hd[0] - 6, hd[1] - 34
            fore.insert(len(fore) - 1, Part('phone', (px, py), [
                blob('rect', px, py, 56, 96, '#3A3F58', 77, 1), blob('rect', px, py - 4, 40, 66, '#9EE6F0', 78, .6, outline=False),
                stroke(f'M{px - 12:.1f} {py - 20:.1f} L{px + 12:.1f} {py - 20:.1f} M{px - 12:.1f} {py - 4:.1f} L{px + 8:.1f} {py - 4:.1f} M{px - 12:.1f} {py + 12:.1f} L{px + 12:.1f} {py + 12:.1f}', 4, '#5FB8C6')], opacity=0))
        arms[s] = Part(f'arm{s}', sh, upper + [Part(f'fore{s}', el, fore + [hand])])

    body = Part('body', (cx, hip_y), [Part('torso', (cx, body_cy), torso), neck, Part('head', (cx, neck_y), head_kids), arms['L'], arms['R']])
    shadow = P(wobble(shape('ellipse', cx, FEET[1] + 4, max(bw, hw) * .95, 30), 2, 1), '#000', None, opacity=.13)
    root = Part('rig', FEET, [Part('shadow', FEET, [shadow]), *legs, body])
    ch = Character(S['name'], box=(STAGE[0] * SCALE, STAGE[1] * SCALE), scale=SCALE,
                   feet=(FEET[0] * SCALE, FEET[1] * SCALE), stroke_scale=1, stage=STAGE, here=S['here'])
    ch.view('front', root, feet=FEET, reference=S.get('reference'))
    ch.group('mouth', {k[1:].lower(): [k] for k in MOUTHS})
    return ch


def face_spec(**k):
    base = dict(eye_sep=56, eye_rx=36, eye_ry=48, eye_y=-8, pupil=.48, brow_gap=20, brow_w=60, brow_thick=14,
                mouth_y=88, mouth_w=92, lid_colour='#E9D9B8')
    base.update(k)
    return base
