#!/usr/bin/env python3
"""A Pivot Animator file (.piv) as stick motion for stickfile.mjs.

  python3 -I pivfile.py <file.piv>

prints JSON {name, fps, notes, figures: [{label, nodes, frames}]}: each figure
(one object across the keyframes) with its segments as nodes (id, parentId,
kind, thickness, is_static, z) and, per output frame, the end point of every
segment (screen, y down; the figure's root as node 0). Keyframes are eased
linearly into the next over their duration (Pivot's in-betweens).

Reads the file with the vendored StykAnimate codec (GPL-3.0: see
../vendor/pivot/README.md).
"""
import json, math, os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'vendor', 'pivot'))
import piv_codec  # noqa: E402


def lerp_angle(a, b, t):
    d = (b - a + math.pi) % (2 * math.pi) - math.pi
    return a + d * t


def main():
    path = sys.argv[1]
    try:
        doc = piv_codec.decode_piv_file(path)
    except Exception as e:  # the codec's own message
        sys.stderr.write(f'pivfile: {os.path.basename(path)}: {e}\n')
        sys.exit(2)
    types = {t['figure_type_id']: t for t in doc['figure_types']}
    keys = [k for k in doc['keyframes'] if k['duration_raw'] > 0] or doc['keyframes'][:1]
    notes = []
    # One figure per object identity (its unique id, else its slot) of a type with segments.
    def oid(o):
        return o['unique_id'] if o['unique_id'] != 4294967295 else f"slot{o['object_slot']}"
    figs = {}
    for k in keys:
        for o in k['objects']:
            figs.setdefault((oid(o), o['figure_type_id']), o['figure_type_id'])
    out = []
    for (ident, _), tid in figs.items():
        t = types[tid]
        segs = t['segments']
        byid = {s['segment_id']: s for s in segs}
        # Pivot draws circles from their joint: one that turns back on its parent is a head
        # drawn over the line it ends; it's shape, not a joint (static, so not a limb).
        nodes = [dict(id=0, parentId=None, kind='root', thickness=0, is_static=False, z=-1)]
        for s in segs:
            kind = s['segment_kind']
            static = bool(s['is_static']) or s['segment_type'] in ('image', 'text')
            nodes.append(dict(id=s['segment_id'], parentId=s['parent_id'],
                              kind={'circle': 'circle', 'circleFill': 'filled-circle', 'circleClear': 'circle'}.get(kind, 'segment'),
                              thickness=s['thickness'] if s.get('visible', True) else 0,
                              is_static=static, z=s.get('z_order', s['segment_id'])))
        poses = []  # per keyframe: (root, angles, lengths, scale) or None
        for k in keys:
            o = next((o for o in k['objects'] if oid(o) == ident and o['figure_type_id'] == tid), None)
            poses.append(None if o is None else dict(root=(o['root_x'], o['root_y']), angles=o['angles'],
                                                     lengths=o['lengths'] or [s['length'] for s in segs], scale=o['scale'] or 1.0))
        # In-betweens: each keyframe eases into the next over its duration.
        frames = []
        for i, k in enumerate(keys):
            a = poses[i]
            if a is None:
                continue
            b = poses[i + 1] if i + 1 < len(poses) and poses[i + 1] is not None else a
            n = k['duration_raw'] if i + 1 < len(keys) and k['duration_raw'] < 1000 else 1
            for j in range(n):
                tt = j / n
                root = (a['root'][0] + (b['root'][0] - a['root'][0]) * tt, a['root'][1] + (b['root'][1] - a['root'][1]) * tt)
                sc = a['scale'] + (b['scale'] - a['scale']) * tt
                ang = [lerp_angle(x, y, tt) for x, y in zip(a['angles'], b['angles'])]
                ln = [x + (y - x) * tt for x, y in zip(a['lengths'], b['lengths'])]
                pts = {0: root}
                def end(sid, depth=0):
                    if sid in pts:
                        return pts[sid]
                    s = byid[sid]
                    i2 = segs.index(s)
                    p = end(s['parent_id'], depth + 1) if s['parent_id'] in byid or s['parent_id'] == 0 else root
                    q = (p[0] + math.cos(ang[i2]) * ln[i2] * sc, p[1] + math.sin(ang[i2]) * ln[i2] * sc)
                    pts[sid] = q
                    return q
                for s in segs:
                    end(s['segment_id'])
                frames.append({str(kk): [round(v[0], 3), round(v[1], 3)] for kk, v in pts.items()})
        # Heads drawn back over their line: mark as decoration.
        f0 = frames[0] if frames else {}
        for nd in nodes[1:]:
            par = byid.get(nd['parentId'])
            if nd['kind'] != 'segment' and par and str(par['parent_id']) in f0:
                p0, p1, p2 = f0[str(par['parent_id'])], f0[str(nd['parentId'])], f0[str(nd['id'])]
                u = (p1[0] - p0[0], p1[1] - p0[1]); v = (p2[0] - p1[0], p2[1] - p1[1])
                if u[0] * v[0] + u[1] * v[1] < -0.5 * math.hypot(*u) * math.hypot(*v):
                    nd['is_static'] = True
        if frames:
            out.append(dict(label=f"{t['name']} #{ident}", nodes=nodes, frames=frames))
    if any(k.get('objects') and any(o.get('join') for o in k['objects']) for k in keys):
        notes.append('some figures are joined to others in the file: each is read on its own')
    json.dump(dict(name=os.path.splitext(os.path.basename(path))[0], fps=doc.get('fps') or 15,
                   notes=notes, figures=out), sys.stdout)


main()
