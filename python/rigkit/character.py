# A character: one or more views (front, side, ...), each a tree of pivoted
# parts holding vector art. Draw in stage pixels (any canvas size; the
# examples use 700 x 1000, the size of their reference images), then export to
# <name>.rig.json for the Node builder (rigkit build), which makes the Rive
# file and the animated SVG.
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
    some states rests out of the way (e.g. park=(1000, 0)) and those states'
    poses move the holder back (x: -1000)."""

    def __init__(self, name, points, park=(0, 0)):
        self.name = name
        self.points = [tuple(p) for p in points]
        self.park = tuple(park)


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
            return {'kind': 'poly', 'points': [[x + n.park[0], y + n.park[1]] for x, y in map(R, n.points)], 'paint': {}, 'maskName': n.name}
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

    def preview(self, size=None):
        """preview-<view>.png: the reference (if any) and the drawing side by
        side, at stage size. Needs `pip install pymupdf pillow`."""
        from .preview import side_by_side
        for name, d in self.views.items():
            out = os.path.join(self.here, f'preview-{name}.png')
            ref = os.path.join(self.here, d['reference']) if d['reference'] else None
            side_by_side(''.join(self._visible(name, d['root'])), out, ref, size or self.stage)
            print('wrote', os.path.relpath(out))

    def parts(self, folder=None):
        """One SVG per part plus layout.json, for the editor (rigkit editor).
        Each part's SVG has its stage box as viewBox, so the layout places it
        at its box corner, unscaled."""
        folder = folder or os.path.join(self.here, 'parts')
        os.makedirs(folder, exist_ok=True)
        option_of = {n: (g, o) for g, opts in self.groups.items() for o, ns in opts.items() for n in ns}
        layout = []
        for vname, d in self.views.items():
            for p in d['root'].parts():
                art = p.art()
                if not art:
                    continue
                x0, y0, x1, y1 = bbox(art)
                w, h = x1 - x0, y1 - y0
                svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.1f}" height="{h:.1f}" '
                       f'viewBox="{x0:.1f} {y0:.1f} {w:.1f} {h:.1f}">' + ''.join(art) + '</svg>')
                with open(os.path.join(folder, p.name + '.svg'), 'w') as f:
                    f.write(svg)
                g, o = option_of.get(p.name, ('', None))
                if not g and len(self.views) > 1:
                    g, o = 'view', vname  # views are alternatives too
                layout.append([f'{o}|{p.name}' if o else p.name, round(x0, 1), round(y0, 1), 1, 0, g])
        with open(os.path.join(folder, 'layout.json'), 'w') as f:
            json.dump(layout, f, indent=0)
        refs = [d['reference'] for d in self.views.values() if d['reference'] and os.path.exists(os.path.join(self.here, d['reference']))]
        ref = {'stage': list(self.stage)}
        if refs:  # the editor shows the first view's reference under the parts
            ref.update({'image': os.path.relpath(os.path.join(self.here, refs[0]), folder), 'crop': None, 'scale': 1, 'offset': [0, 0]})
        with open(os.path.join(folder, 'reference.json'), 'w') as f:
            json.dump(ref, f)
        print('wrote', len(layout), 'parts to', os.path.relpath(folder))

    def run(self, argv=None):
        """Command line for a drawing script:
           (no flags)   write <name>.rig.json
           --preview    also preview-<view>.png beside each reference
           --parts      also parts/<part>.svg + layout.json for the editor
           --out PATH   where to write the .rig.json
        """
        argv = sys.argv[1:] if argv is None else argv
        out = argv[argv.index('--out') + 1] if '--out' in argv else None
        self.export(out)
        if '--preview' in argv:
            self.preview()
        if '--parts' in argv:
            self.parts()
