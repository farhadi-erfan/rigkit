// SVG path data -> the rig's cubic form, as rigkit.vec.to_cubics makes it:
// [{closed, start: [x, y], segs: [{c1, c2, p} (cubic) | {p} (line)]}].
// Reads every command (M L H V C S Q T A Z, absolute and relative), so the
// parts editor's shapes (and anything else) can go back into a rig.
'use strict';

function parse(d) {
  const toks = String(d).match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const subs = [];
  let i = 0, cmd = '', cur = null, x = 0, y = 0, lastC = null, lastQ = null;
  const num = () => parseFloat(toks[i++]);
  const more = () => i < toks.length && !/[a-zA-Z]/.test(toks[i]);
  const line = (nx, ny) => { cur.segs.push({ p: [nx, ny] }); x = nx; y = ny; };
  const cubic = (c1, c2, p) => { cur.segs.push({ c1, c2, p }); x = p[0]; y = p[1]; };
  const ensure = () => { if (!cur) { cur = { closed: false, start: [x, y], segs: [] }; subs.push(cur); } };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') {
      if (cur) { cur.closed = true; x = cur.start[0]; y = cur.start[1]; }
      cur = null; lastC = lastQ = null;
      continue;
    }
    if (!more()) { i++; continue; } // a command with no numbers: skip
    if (C === 'M') {
      x = num() + ox; y = num() + oy;
      cur = { closed: false, start: [x, y], segs: [] }; subs.push(cur);
      cmd = rel ? 'l' : 'L'; lastC = lastQ = null;
      continue;
    }
    ensure();
    if (C === 'L') { line(num() + ox, num() + oy); lastC = lastQ = null; }
    else if (C === 'H') { line(num() + ox, y); lastC = lastQ = null; }
    else if (C === 'V') { line(x, num() + oy); lastC = lastQ = null; }
    else if (C === 'C' || C === 'S') {
      let c1;
      if (C === 'C') c1 = [num() + ox, num() + oy];
      else c1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
      const c2 = [num() + ox, num() + oy], p = [num() + ox, num() + oy];
      cubic(c1, c2, p); lastC = c2; lastQ = null;
    } else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? [num() + ox, num() + oy] : lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
      const p = [num() + ox, num() + oy];
      cubic([x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y)], [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])], p);
      lastQ = q; lastC = null;
    } else if (C === 'A') {
      const rx0 = num(), ry0 = num(), rot = num(), large = num(), sweep = num(), ex = num() + ox, ey = num() + oy;
      for (const s of arc(x, y, rx0, ry0, rot, large, sweep, ex, ey)) cur.segs.push(s);
      x = ex; y = ey; lastC = lastQ = null;
    } else i++;
  }
  return subs;
}

// An elliptical arc as cubic segments (at most a quarter turn each).
function arc(x1, y1, rx, ry, phiDeg, large, sweep, x2, y2) {
  if (!rx || !ry) return [{ p: [x2, y2] }];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (phiDeg * Math.PI) / 180, cs = Math.cos(phi), sn = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cs * dx + sn * dy, y1p = -sn * dx + cs * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const co = Math.sqrt(Math.max(0, num) / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)) * (large === sweep ? -1 : 1);
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cs * cxp - sn * cyp + (x1 + x2) / 2, cy = sn * cxp + cs * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), h = dt / n, k = (4 / 3) * Math.tan(h / 4);
  const pt = (a) => [cx + rx * Math.cos(a) * cs - ry * Math.sin(a) * sn, cy + rx * Math.cos(a) * sn + ry * Math.sin(a) * cs];
  const dpt = (a) => [-rx * Math.sin(a) * cs - ry * Math.cos(a) * sn, -rx * Math.sin(a) * sn + ry * Math.cos(a) * cs];
  const out = [];
  for (let j = 0; j < n; j++) {
    const a0 = t1 + h * j, a1 = a0 + h, p0 = pt(a0), p1 = pt(a1), d0 = dpt(a0), d1 = dpt(a1);
    out.push({ c1: [p0[0] + k * d0[0], p0[1] + k * d0[1]], c2: [p1[0] - k * d1[0], p1[1] - k * d1[1]], p: j === n - 1 ? [x2, y2] : p1 });
  }
  return out;
}

// <path> elements of an SVG document as rig shapes, mapped by R (a point
// function, stage -> rig) and widths multiplied by `widthScale`.
function shapesOf(svgText, R, widthScale) {
  const out = [];
  for (const tag of svgText.match(/<path\b[^>]*>/g) || []) {
    const at = {};
    for (const m of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) at[m[1]] = m[2];
    if (!at.d) continue;
    const r = (p) => R(p);
    const paths = parse(at.d).map((s) => ({ closed: s.closed, start: r(s.start), segs: s.segs.map((g) => (g.c1 ? { c1: r(g.c1), c2: r(g.c2), p: r(g.p) } : { p: r(g.p) })) }));
    const fill = at.fill && at.fill !== 'none' ? at.fill : null;
    const stroke = at.stroke && at.stroke !== 'none' ? at.stroke : null;
    const paint = { fill, stroke, width: stroke ? +(parseFloat(at['stroke-width'] || 1) * widthScale).toFixed(3) : 0 };
    if (at.opacity != null && +at.opacity !== 1) paint.alpha = +at.opacity;
    const shape = { kind: 'svg', paths, paint };
    if (at['data-name']) shape.name = at['data-name']; // the path's name in the shape editor
    out.push(shape);
  }
  return out;
}

module.exports = { parse, arc, shapesOf };
