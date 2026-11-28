# Renders drawing previews (needs `pip install pymupdf pillow`).
import os


def render(svg_body, size):
    """SVG elements in stage pixels -> a PIL RGBA image of `size`."""
    import pymupdf
    from PIL import Image
    w, h = size
    doc = pymupdf.open('svg', (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
                               f'viewBox="0 0 {w} {h}">{svg_body}</svg>').encode())
    pix = doc[0].get_pixmap(alpha=True)
    return Image.frombytes('RGBA', (pix.width, pix.height), pix.samples).resize((w, h))


def side_by_side(svg_body, out_png, reference=None, size=None):
    """The reference image (if any) on the left, the drawing on the right.
    size: the stage size; defaults to the reference's size, else 700 x 1000."""
    from PIL import Image
    ref = Image.open(reference).convert('RGBA') if reference and os.path.exists(reference) else None
    size = size or (ref.size if ref else (700, 1000))
    art = render(svg_body, size)
    if ref is None:
        out = Image.new('RGBA', size, 'white')
        out.alpha_composite(art)
    else:
        out = Image.new('RGBA', (size[0] * 2, size[1]), 'white')
        out.paste(ref.resize(size), (0, 0))
        out.alpha_composite(art, (size[0], 0))
    out.convert('RGB').save(out_png)
