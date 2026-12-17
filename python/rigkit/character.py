# A character: one or more views (front, side, ...), each a tree of pivoted
# parts holding vector art. Draw in stage pixels (any canvas size; the
# examples use 700 x 1000, the size of their reference images), then export to
# <name>.rig.json for the Node builder (rigkit build), which makes the
# animated SVG (and, only if asked, the optional Rive fallback file).
#
#   from rigkit import Character, Part, Mask
#   from rigkit.vec import fill, ellipse
#
#   head = Part('head', (350, 400), [fill(ellipse(350, 300, 120, 110), '#FCB656')])
#   cat = Character('cat', box=(120, 140), scale=124 / 818, stroke_scale=2.2)
#   cat.view('front', Part('rig', (352, 852), [Part('torso', (350, 690), [..., head])]),
#            feet=(352, 852), reference='reference-front.png')
#   cat.run()        # handles --export, --preview, --parts (see run())
#
# Coordinates: the exported rig is in "box units": `box` is the character's
# size as the app will place it, with the feet at (box_w / 2, box_h - margin).
# Each view maps its stage `feet` point onto that point and scales by `scale`.
import json, os, re, sys

from .vec import to_cubics, bbox


class Part:
    """A named pivot. `children` are art (SVG <path> element strings, as made
    by rigkit.vec) and other Parts, listed back to front. Nested lists are
    flattened, and None entries are skipped, so optional pieces are easy.

    opacity: resting opacity (0 for parts that states switch on, like an
             alternative mouth or a blush).
    clip_by: the name of a Mask; the part only shows inside it.
    """

    def __init__(self, name, pivot, children=(), opacity=1, clip_by=None):
        self.name = name
        self.pivot = tuple(pivot)
        self.children = list(_flatten(children))
        self.opacity = opacity
        self.clip_by = clip_by

    def parts(self):
        """This part and every part below it, depth first."""
        yield self
        for c in self.children:
            if isinstance(c, Part):
                yield from c.parts()

    def art(self):
        """This part's own art, not its children's."""
        return [c for c in self.children if isinstance(c, str)]


class Mask:
    """An unpainted polygon (stage coordinates) that parts can be clipped to
    with Part(..., clip_by=name). Put it in its own Part, a sibling of the part
    it clips; poses move it by moving that holder part.

    park: (dx, dy) in rig units added at rest. A mask that should only clip in
    some states is parked: it rests moved by park, and those states' poses
    move the holder back (park=(1000, 0), then x: -1000 in those states).
    The polygon is stretched by the park distance on the side away from the
    park, so parked it still covers everything it covered at home and hides
    nothing, while its edge on the park side clips as drawn. Park it far
    enough that this covers the whole character (1000 does for a stage-sized
    one)."""

    def __init__(self, name, points, park=(0, 0)):
        self.name = name
        self.points = [tuple(p) for p in points]
        self.park = tuple(park)


def _stretch(points, park):
    """A parked mask's polygon, stretched by the park distance away from the
    park direction: the points on its back half (along the park) move by
    -park. Home, its edge on the park side stays where it was; parked, it
    reaches back over where it used to be, so it covers what it clipped and
    hides nothing, in the SVG (and in the optional Rive export's RML, which
    has no way to switch a clip off). For convex outlines, which masks usually are."""
    dx, dy = park
    if not (dx or dy):
        return points
    proj = [x * dx + y * dy for x, y in points]
    mid = (min(proj) + max(proj)) / 2
    return [[x - dx, y - dy] if p <= mid else [x, y] for (x, y), p in zip(points, proj)]


def _flatten(items):
    for i in items:
        if i is None:
            continue
        if isinstance(i, (list, tuple)):
            yield from _flatten(i)
        else:
            yield i


class Character:
    """name:          used for file names (<name>.rig.json)
    box:           (width, height) of the character in rig units
    scale:         rig units per stage pixel
    feet:          default rig point the views' feet map to; (box_w / 2, box_h - 4)
    stroke_scale:  extra factor on outline widths in the rig (outlines that
                   look right on a big stage drawing are too thin when small)
    stage:         (width, height) of the drawing canvas in stage pixels, for
                   previews and the editor (default 700 x 1000)
    here:          folder for outputs; defaults to the calling script's folder
    """

    def __init__(self, name, box, scale, feet=None, stroke_scale=1.0, stage=(700, 1000), here=None):
        self.name = name
        self.box = tuple(box)
        self.scale = scale
        self.feet = tuple(feet) if feet else (box[0] / 2, box[1] - 4)
        self.stroke_scale = stroke_scale
        self.stage = tuple(stage)
        self.views = {}
        self.groups = {}
        if here is None:
            here = os.path.dirname(os.path.abspath(sys.modules['__main__'].__file__)) if hasattr(sys.modules['__main__'], '__file__') else os.getcwd()
        self.here = here

    def view(self, name, root, feet, reference=None, at=None):
        """Add a view. root: the top Part. feet: the stage point that lands on
        the rig's feet point (or on `at`, a rig point, for a view that should
        sit a little off centre). reference: an image (path relative to
        `here`) drawn beside the art by --preview and under it in the editor."""
        names = [p.name for v in self.views.values() for p in v['root'].parts()]
        for p in root.parts():
            if p.name in names:
                raise ValueError(f'part name "{p.name}" is used twice; every part needs its own name')
            names.append(p.name)
        self.views[name] = {'root': root, 'feet': tuple(feet), 'at': tuple(at) if at else self.feet, 'reference': reference}
        return self

    def group(self, name, options):
        """Alternatives shown one at a time, for the editor's "Showing" menu
        and --preview: {option: [part names]}. The first option is the default.
        (In the animation, states pick between them with opacity poses.)"""
        self.groups[name] = options
        return self

    # ---- coordinates -------------------------------------------------------

    def _to_rig(self, feet, at):
        k, (fx, fy), (rx, ry) = self.scale, feet, at
        return lambda p: [round((p[0] - fx) * k + rx, 3), round((p[1] - fy) * k + ry, 3)]

    def _shapes(self, elements, R):
        out = []
        for e in elements:
            for tag in re.findall(r'<path\b[^>]*/>', e):
                at = dict(re.findall(r'([\w-]+)="([^"]*)"', tag))
                if not at.get('d'):
                    continue
                subs = [{'closed': s['closed'], 'start': R(s['start']),
                         'segs': [{k: R(v) for k, v in seg.items()} for seg in s['segs']]}
                        for s in to_cubics(at['d'])]
                fill = at.get('fill') if at.get('fill', 'none') != 'none' else None
                stroke = at.get('stroke')
                width = round(float(at.get('stroke-width', 0)) * self.scale * self.stroke_scale, 3) if stroke else 0
                paint = {'fill': fill, 'stroke': stroke, 'width': width}
                if at.get('opacity'):
                    paint['alpha'] = float(at['opacity'])
                out.append({'kind': 'svg', 'paths': subs, 'paint': paint})
        return out

    def _node(self, n, R):
        if isinstance(n, Mask):
            return {'kind': 'poly', 'points': [[x + n.park[0], y + n.park[1]] for x, y in _stretch(list(map(R, n.points)), n.park)], 'paint': {}, 'maskName': n.name}
        if isinstance(n, str):
            return None
        node = {'kind': 'part', 'name': n.name, 'pivot': R(n.pivot), 'children': []}
        if n.opacity != 1:
            node['opacity'] = n.opacity
        if n.clip_by:
            node['clipBy'] = n.clip_by
        run = []  # consecutive art elements -> shapes, keeping the order

        def flush():
            node['children'].extend(self._shapes(run, R))
            run.clear()

        for c in n.children:
            if isinstance(c, str):
                run.append(c)
            else:
                flush()
                node['children'].append(self._node(c, R))
        flush()
        return node

    def rig(self):
        """The exported description (what <name>.rig.json holds)."""
        return {
            'rigkit': 1,
            'name': self.name,
            'box': list(self.box),
            'feet': list(self.feet),
            'views': {v: self._node(d['root'], self._to_rig(d['feet'], d['at'])) for v, d in self.views.items()},
            # How each view's stage pixels map to rig units: rig = (stage - feet) * scale + at,
            # outline widths * scale * stroke_scale. The studio's parts edits (drawn in
            # stage pixels) are merged into the rig with it.
            'views_meta': {v: {'feet': list(d['feet']), 'at': list(d['at']), 'scale': self.scale,
                               'stroke_scale': self.stroke_scale, 'stage': list(self.stage)} for v, d in self.views.items()},
            'groups': self.groups,
        }

    # ---- outputs -----------------------------------------------------------

    def export(self, path=None):
        path = path or os.path.join(self.here, f'{self.name}.rig.json')
        with open(path, 'w') as f:
            json.dump(self.rig(), f, separators=(',', ':'))
        print('wrote', os.path.relpath(path), os.path.getsize(path), 'bytes')
        return path

    def _visible(self, view, root):
        """Art of a view back to front, with only each group's first option."""
        first = {n for opts in self.groups.values() for n in list(opts.values())[0]}
        others = {n for opts in self.groups.values() for o in list(opts.values())[1:] for n in o}
        out = []

        def walk(p):
            # Skip other options, and parts hidden at rest (blush, sweat).
            if p.name in others or (p.opacity == 0 and p.name not in first):
                return
            for c in p.children:
                if isinstance(c, str):
                    out.append(c)
                elif isinstance(c, Part):
                    walk(c)

        walk(root)
        return out

    def _svg(self, root, blink=(), squash=0.1):
        """Like _visible, as one SVG string, with the parts named in `blink`
        squashed vertically about their pivots (a closed-eye frame)."""
        first = {n for opts in self.groups.values() for n in list(opts.values())[0]}
        others = {n for opts in self.groups.values() for o in list(opts.values())[1:] for n in o}

        def walk(p):
            if p.name in others or (p.opacity == 0 and p.name not in first):
                return ''
            body = ''.join(c if isinstance(c, str) else walk(c) for c in p.children if isinstance(c, (str, Part)))
            if p.name in blink and body:
                x, y = p.pivot
                body = f'<g transform="translate({x} {y}) scale(1 {squash}) translate({-x} {-y})">{body}</g>'
            return body

        return walk(root)

    def eye_cover(self, eyes=('eyes', 'sEyes'), warn=0.2):
        """How much of each eye part (and the parts in it) the art drawn over
        it hides, per view, at rest: {view: {part: fraction}}. Prints a warning
        for any eye more than `warn` hidden - a hat brim, a nose or a fringe
        that covers an otherwise correct eye. Needs shapely."""
        import re
        from shapely.geometry import Polygon
        from shapely.ops import unary_union
        from .vec import sample

        first = {n for opts in self.groups.values() for n in list(opts.values())[0]}
        others = {n for opts in self.groups.values() for o in list(opts.values())[1:] for n in o}

        def area(elements):
            polys = []
            for e in elements:
                for tag in re.findall(r'<path\b[^>]*/>', e):
                    at = dict(re.findall(r'([\w-]+)="([^"]*)"', tag))
                    if at.get('fill', 'none') == 'none' or float(at.get('opacity', 1)) < 0.6 or not at.get('d'):
                        continue
                    polys += [Polygon(s) for s in sample(at['d']) if len(s) > 2]
            return unary_union([p.buffer(0) for p in polys]) if polys else Polygon()

        result = {}
        for vname, d in self.views.items():
            order = []  # (part names it belongs to, art), drawing order, visible at rest

            def walk(p, chain):
                if p.name in others or (p.opacity == 0 and p.name not in first):
                    return
                chain = chain + (p.name,)
                for c in p.children:
                    if isinstance(c, str):
                        order.append((chain, c))
                    elif isinstance(c, Part):
                        walk(c, chain)

            walk(d['root'], ())
            for eye in eyes:
                idx = [i for i, (chain, _) in enumerate(order) if eye in chain]
                if not idx:
                    continue
                shape = area([order[i][1] for i in idx])
                over = area([art for i, (chain, art) in enumerate(order) if i > idx[-1] and eye not in chain])
                if shape.is_empty:
                    continue
                f = round(shape.intersection(over).area / shape.area, 3)
                result.setdefault(vname, {})[eye] = f
                if f > warn:
                    print(f'warning: {vname}: {int(f * 100)}% of {eye} is covered by the art drawn over it')
        return result

    def turnaround(self, out=None, views=None, blink=('eyes', 'sEyes'), zoom=4, background='#C9D3B8'):
        """preview-turn.png: every view side by side (the side views also
        mirrored), at the stage size and at the size the game shows them (one
        rig unit = one pixel), open and blinking - so ears, eyes and hands that
        change abruptly as the character turns are easy to spot before export.
        The game-size rows are also shown enlarged (zoom, pixelated).
        views: [(view, mirrored), ...]; default: every view, and every view
        with 'side' or 'quarter' in its name again mirrored."""
        from PIL import Image, ImageDraw
        from .preview import render
        views = views or [(v, False) for v in self.views] + [(v, True) for v in self.views if 'side' in v or 'quarter' in v]
        sw, sh = self.stage
        big = 220 / sh  # the stage row's scale
        game = (max(1, round(sw * self.scale)), max(1, round(sh * self.scale)))
        cw = max(round(sw * big), game[0] * zoom) + 16
        rows = [('stage', round(sh * big)), ('game, open', game[1]), ('game, blink', game[1]),
                (f'x{zoom}, open', game[1] * zoom), (f'x{zoom}, blink', game[1] * zoom)]
        top, lw = 22, 86
        sheet = Image.new('RGB', (lw + cw * len(views), top + sum(h + 12 for _, h in rows)), background)
        dr = ImageDraw.Draw(sheet)
        for i, (v, mirrored) in enumerate(views):
            d = self.views[v]
            x0 = lw + i * cw
            dr.text((x0 + 4, 4), v + (' (mirrored)' if mirrored else ''), fill='#222')
            imgs = {}
            for closed in (False, True):
                body = self._svg(d['root'], blink if closed else ())
                if mirrored:
                    body = f'<g transform="translate({2 * d["feet"][0]} 0) scale(-1 1)">{body}</g>'
                imgs[closed] = render(body, self.stage)
            y = top
            for label, h in rows:
                if i == 0:
                    dr.text((4, y + h // 2 - 6), label, fill='#222')
                closed = 'blink' in label
                if label == 'stage':
                    im = imgs[False].resize((round(sw * big), h), Image.LANCZOS)
                else:
                    im = imgs[closed].resize(game, Image.LANCZOS)
                    if label.startswith('x'):
                        im = im.resize((game[0] * zoom, game[1] * zoom), Image.NEAREST)
                sheet.paste(im, (x0 + (cw - im.width) // 2, y), im)
                y += h + 12
        out = out or os.path.join(self.here, 'preview-turn.png')
        sheet.save(out)
        print('wrote', os.path.relpath(out))
        return out

    def preview(self, size=None):
        """preview-<view>.png: the reference (if any) and the drawing side by
        side, at stage size. Needs `pip install pymupdf pillow`."""
        from .preview import side_by_side
        for name, d in self.views.items():
            out = os.path.join(self.here, f'preview-{name}.png')
            ref = os.path.join(self.here, d['reference']) if d['reference'] else None
            side_by_side(''.join(self._visible(name, d['root'])), out, ref, size or self.stage)
            print('wrote', os.path.relpath(out))

    @staticmethod
    def _runs(root):
        """(part, file name, art) in drawing order. A part whose art is split
        by child parts (art, then arms, then more art over them) gives one
        entry per run - <name>, <name>-2, ... - so the editor stacks them as
        the runtime draws them."""
        out = []

        def walk(p):
            run, k = [], 0

            def flush():
                nonlocal k
                if run:
                    k += 1
                    out.append((p, p.name if k == 1 else f'{p.name}-{k}', list(run)))
                    run.clear()

            for c in p.children:
                if isinstance(c, str):
                    run.append(c)
                elif isinstance(c, Part):
                    flush()
                    walk(c)
            flush()

        walk(root)
        return out

    def parts(self, folder=None):
        """One SVG per part plus layout.json, for the editor (rigkit editor).
        Entries: [name, left, top, scale, rotate, group] plus, for an option
        of a group other than the views in a character with several views,
        the view it belongs to.
        Each part's SVG has its stage box as viewBox, so the layout places it
        at its box corner, unscaled."""
        folder = folder or os.path.join(self.here, 'parts')
        os.makedirs(folder, exist_ok=True)
        option_of = {n: (g, o) for g, opts in self.groups.items() for o, ns in opts.items() for n in ns}
        layout = []
        for vname, d in self.views.items():
            for p, name, art in self._runs(d['root']):
                x0, y0, x1, y1 = bbox(art)
                w, h = x1 - x0, y1 - y0
                svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.1f}" height="{h:.1f}" '
                       f'viewBox="{x0:.1f} {y0:.1f} {w:.1f} {h:.1f}">' + ''.join(art) + '</svg>')
                with open(os.path.join(folder, name + '.svg'), 'w') as f:
                    f.write(svg)
                g, o = option_of.get(p.name, ('', None))
                entry = [None, round(x0, 1), round(y0, 1), 1, 0, g]
                if len(self.views) > 1:
                    if not g:
                        g, o = 'view', vname  # views are alternatives too
                        entry[5] = g
                    else:
                        entry.append(vname)  # an option of another group (a mouth): shown in its own view only
                entry[0] = f'{o}|{name}' if o else name
                layout.append(entry)
        with open(os.path.join(folder, 'layout.json'), 'w') as f:
            json.dump(layout, f, indent=0)
        refs = {v: os.path.relpath(os.path.join(self.here, d['reference']), folder) for v, d in self.views.items() if d['reference'] and os.path.exists(os.path.join(self.here, d['reference']))}
        ref = {'stage': list(self.stage)}
        if refs:  # the editor shows each view's reference under that view's parts (image: the first, for older editors)
            ref.update({'image': next(iter(refs.values())), 'views': refs, 'crop': None, 'scale': 1, 'offset': [0, 0]})
        with open(os.path.join(folder, 'reference.json'), 'w') as f:
            json.dump(ref, f)
        print('wrote', len(layout), 'parts to', os.path.relpath(folder))

    def run(self, argv=None):
        """Command line for a drawing script:
           (no flags)   write <name>.rig.json
           --preview    also preview-<view>.png beside each reference
           --parts      also parts/<part>.svg + layout.json for the editor
           --turn       also preview-turn.png: every view at stage and game size
           --out PATH   where to write the .rig.json
        """
        argv = sys.argv[1:] if argv is None else argv
        out = argv[argv.index('--out') + 1] if '--out' in argv else None
        self.export(out)
        if '--preview' in argv:
            self.preview()
        if '--parts' in argv:
            self.parts()
        if '--turn' in argv:
            self.turnaround()
            self.eye_cover()
