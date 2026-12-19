// Builds a character's animated SVG: the rig tree as nested <g> groups (one
// per part, class p-<name>) and CSS that plays the same resolved poses the
// Rive file plays (keyframes per state, sampled from the same keys and
// easings). The runtime (runtime/rigkit.js) sets attributes on the <svg>:
// data-state, data-<toggle>="on", and --rk-<blend> (0..1), and eases each
// change over meta.blendMs. This is rigkit's main output; Rive is an export.
'use strict';
const { resolve, treeOf } = require('./states');

const n = (v) => String(Math.round(v * 1000) / 1000);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const FPS = 60;

// ---- shapes -----------------------------------------------------------------

function paintAttrs(paint = {}) {
  let a = ` fill="${paint.fill || 'none'}"`;
  if (paint.stroke) a += ` stroke="${paint.stroke}" stroke-width="${n(paint.width || 1)}" stroke-linecap="round" stroke-linejoin="round"`;
  if (paint.alpha != null && paint.alpha !== 1) a += ` opacity="${n(paint.alpha)}"`;
  return a;
}
const pt = (p) => `${n(p[0])} ${n(p[1])}`;

function shapeSvg(s) {
  if (s.kind === 'svg') {
    const d = s.paths
      .map((p) => 'M' + pt(p.start) + p.segs.map((g) => (g.c1 ? `C${pt(g.c1)} ${pt(g.c2)} ${pt(g.p)}` : `L${pt(g.p)}`)).join('') + (p.closed ? 'Z' : ''))
      .join('');
    return `<path d="${d}"${paintAttrs(s.paint)}/>`;
  }
  if (s.kind === 'ellipse') return `<ellipse cx="${n(s.cx)}" cy="${n(s.cy)}" rx="${n(s.rx)}" ry="${n(s.ry)}"${paintAttrs(s.paint)}/>`;
  if (s.kind === 'rect') return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}" rx="${n(s.r)}"${paintAttrs(s.paint)}/>`;
  if (s.kind === 'poly') return `<polygon points="${s.points.map(pt).join(' ')}"${paintAttrs(s.paint)}/>`;
  if (s.kind === 'strokes') {
    const d = s.paths
      .map(([start, ...segs]) => 'M' + pt(start) + segs.map((g) => (g.c1 ? `C${pt(g.c1)} ${pt(g.c2)} ${pt(g.p)}` : g.q ? `Q${pt(g.q)} ${pt(g.p)}` : `L${pt(g.p)}`)).join(''))
      .join('');
    return `<path d="${d}"${paintAttrs(s.paint)}/>`;
  }
  throw new Error('unknown shape ' + s.kind);
}

// ---- the tree ---------------------------------------------------------------

// Masks become <clipPath>s; the polygon carries its holding part's class, so
// poses that move that part move the mask. A clipped part is wrapped in an
// untransformed group carrying the clip, so the clip stays in its parent's
// space (put the mask in a sibling of the part it clips).
function markup(rig, prefix, blendParts) {
  const defs = [];
  const node = (p) => {
    if (p.kind !== 'part') {
      if (p.maskName) return '';
      return shapeSvg(p);
    }
    const masks = p.children.filter((c) => c.maskName);
    for (const m of masks) defs.push(`<clipPath id="${prefix}-${m.maskName}" clipPathUnits="userSpaceOnUse"><polygon class="p-${p.name}" points="${m.points.map(pt).join(' ')}"/></clipPath>`);
    // A dynamic layer's shapes carry data-rk-s="<part>:<i>" for the runtime to reshape.
    let k = 0;
    let inner = p.children.map((c) => (c.kind !== 'part' && !c.maskName && c.keys ? shapeSvg(c).replace(/^<(\w+)/, `<$1 data-rk-s="${p.name}:${k++}"`) : node(c))).join('');
    if (blendParts.has(p.name)) inner = `<g class="b-${p.name}">${inner}</g>`;
    let g = `<g class="p-${p.name}">${inner}</g>`;
    if (p.clipBy) g = `<g clip-path="url(#${prefix}-${p.clipBy})">${g}</g>`;
    return g;
  };
  const body = treeOf(rig).map(node).join('');
  return { body, defs: defs.join('') };
}

// ---- motion -------------------------------------------------------------------

const EASES = { inout: [0.42, 0, 0.58, 1], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1] };

// y of a CSS cubic-bezier at x (Newton, then bisection).
function bezier([x1, y1, x2, y2], x) {
  const f = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 30; i++) {
    const v = f(t, x1, x2) - x;
    if (Math.abs(v) < 1e-5) break;
    if (v > 0) hi = t;
    else lo = t;
    t = (lo + hi) / 2;
  }
  return f(t, y1, y2);
}

// A channel's value at time t (0..1); keys as rml.js plays them, rounded to frames.
function valueAt(value, t, frames) {
  if (typeof value === 'number') return value;
  const ks = [];
  for (const k of value) {
    const f = Math.round(k.t * frames) / frames;
    if (ks.length && Math.abs(ks[ks.length - 1].t - f) < 1e-9) continue;
    ks.push({ ...k, t: f });
  }
  if (t <= ks[0].t) return ks[0].v;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i];
    const b = ks[i + 1];
    if (t > b.t) continue;
    if (a.ease === 'hold') return t < b.t ? a.v : b.v;
    const u = (t - a.t) / (b.t - a.t || 1);
    const e = a.ease === 'linear' ? u : bezier(EASES[a.ease] || EASES.inout, u);
    return a.v + (b.v - a.v) * e;
  }
  return ks[ks.length - 1].v;
}

const transformOf = (c) => {
  const parts = [];
  if (c.x || c.y) parts.push(`translate(${n(c.x || 0)}px,${n(c.y || 0)}px)`);
  if (c.rot) parts.push(`rotate(${n(c.rot)}deg)`);
  const sx = c.sx == null ? 1 : c.sx;
  const sy = c.sy == null ? 1 : c.sy;
  if (sx !== 1 || sy !== 1) parts.push(`scale(${n(sx)},${n(sy)})`);
  return parts.join(' ') || 'none';
};
// Poses use the separate translate / rotate / scale properties (applied in
// that order, like transformOf): they interpolate as plain numbers, so a
// state change can ease any rotation smoothly (a matrix of a turn past 90°
// decomposes with a flip and would jump).
const declOf = (c) => {
  let s = '';
  if (['x', 'y', 'rot', 'sx', 'sy'].some((k) => k in c)) {
    s += `translate:${n(c.x || 0)}px ${n(c.y || 0)}px;rotate:${n(c.rot || 0)}deg;scale:${n(c.sx == null ? 1 : c.sx)} ${n(c.sy == null ? 1 : c.sy)};`;
  }
  if ('opacity' in c) s += `opacity:${n(c.opacity)};`;
  // A dynamic layer's key shape amounts (k:<key>): read by the runtime.
  for (const [ch, v] of Object.entries(c)) if (ch.startsWith('k:')) s += `--rk-k-${ch.slice(2)}:${n(v)};`;
  return s;
};

// Times worth a keyframe: every key, plus samples inside eased segments.
function sampleTimes(channels, frames) {
  const ts = new Set([0, 1]);
  for (const v of Object.values(channels)) {
    if (typeof v === 'number') continue;
    const ks = v.map((k) => ({ ...k, t: Math.round(k.t * frames) / frames }));
    for (let i = 0; i < ks.length; i++) {
      ts.add(ks[i].t);
      const next = ks[i + 1];
      if (!next) continue;
      if (ks[i].ease === 'hold') ts.add(Math.max(ks[i].t, next.t - 1e-4));
      else if (ks[i].ease !== 'linear') {
        const steps = Math.max(2, Math.min(8, Math.round((next.t - ks[i].t) * frames / 3)));
        for (let j = 1; j < steps; j++) ts.add(ks[i].t + ((next.t - ks[i].t) * j) / steps);
      }
    }
  }
  return [...ts].filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b);
}

// ---- the stylesheet -------------------------------------------------------------

function css(rig, R, prefix, blendParts, blendMs = 110) {
  const root = `.${prefix}`;
  const out = [];
  out.push(`${root} { overflow: visible; }`, `${root} g, ${root} polygon { transform-box: view-box; }`);
  // Key shape amounts are numbers, so their keyframes ease (not jump halfway).
  const keyNames = new Set();
  for (const s of R.states) for (const chs of Object.values(s.full)) for (const ch of Object.keys(chs)) if (ch.startsWith('k:')) keyNames.add(ch.slice(2));
  for (const k of keyNames) out.push(`@property --rk-k-${k} { syntax: '<number>'; inherits: false; initial-value: 0; }`);
  for (const [name, p] of Object.entries(R.parts)) {
    out.push(`${root} .p-${name}${blendParts.has(name) ? `, ${root} .b-${name}` : ''} { transform-origin: ${n(p.pivot[0])}px ${n(p.pivot[1])}px; }`);
  }
  // Resting opacity (alternative mouths, views, blush...).
  for (const [name, p] of Object.entries(R.parts)) if (p.opacity !== 1) out.push(`${root} .p-${name} { opacity: ${n(p.opacity)}; }`);

  for (const s of R.states) {
    const sel = `${root}[data-state="${s.name}"]`;
    const { frames, loop } = s.entry;
    const dur = frames / FPS;
    for (const [part, channels] of Object.entries(s.full)) {
      const animated = Object.values(channels).some((v) => typeof v !== 'number');
      if (!animated) {
        out.push(`${sel} .p-${part} { ${declOf(channels)} }`);
        continue;
      }
      const kf = `${prefix}-${s.name}-${part}`;
      const steps = sampleTimes(channels, frames).map((t) => {
        const c = {};
        for (const [ch, v] of Object.entries(channels)) c[ch] = valueAt(v, t, frames);
        return `${n(t * 100)}% { ${declOf(c)} }`;
      });
      out.push(`@keyframes ${kf} { ${steps.join(' ')} }`);
      out.push(`${sel} .p-${part} { animation: ${kf} ${n(dur)}s linear ${loop ? 'infinite' : '1 forwards'}; }`);
    }
  }

  // Inputs. A toggle replaces its parts' transforms while on; a blend moves
  // the part's inner group by its share of the way between the two poses.
  const blends = {};
  for (const [name, def] of Object.entries(R.inputs)) {
    if (def.views) {
      // data-<name>="<index>": that choice's view shown, mirrored if asked.
      const views = Object.keys(rig.views);
      def.views.forEach((choice, i) => {
        const sel = `${root}[data-${name}="${i}"]`;
        for (const v of views) out.push(`${sel} .p-${v} { opacity: ${v === choice.view ? 1 : 0}; }`);
        if (choice.mirror) out.push(`${sel} .p-${choice.view}Flip { transform: scale(-1, 1); }`);
      });
    } else if (def.toggle) {
      for (const [part, ch] of Object.entries(def.toggle.on)) {
        if (!R.parts[part]) continue;
        out.push(`${root}[data-${name}="on"] .p-${part} { animation: none; ${declOf(ch)} }`);
      }
    } else if (def.blend) {
      const [a, b] = def.blend.poses;
      for (const part of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!R.parts[part]) continue;
        for (const ch of new Set([...Object.keys(a[part] || {}), ...Object.keys(b[part] || {})])) {
          const rest = ch === 'sx' || ch === 'sy' ? 1 : 0;
          const va = a[part] && a[part][ch] != null ? a[part][ch] : rest;
          const vb = b[part] && b[part][ch] != null ? b[part][ch] : rest;
          ((blends[part] = blends[part] || {})[ch] = blends[part][ch] || []).push({ name, va, vb, def });
        }
      }
    }
  }
  for (const [part, chs] of Object.entries(blends)) {
    const expr = (ch, unit) => {
      const terms = (chs[ch] || []).map(({ name, va, vb, def }) => {
        const t0 = (def.default - def.blend.from) / (def.blend.to - def.blend.from);
        return `${n(va)}${unit} + ${n(vb - va)}${unit} * var(--rk-${name}, ${n(t0)})`;
      });
      return terms.length ? `calc(${terms.join(' + ')})` : null;
    };
    const t = [];
    const x = expr('x', 'px');
    const y = expr('y', 'px');
    if (x || y) t.push(`translate(${x || '0px'}, ${y || '0px'})`);
    const r = expr('rot', 'deg');
    if (r) t.push(`rotate(${r})`);
    const sx = expr('sx', '');
    const sy = expr('sy', '');
    if (sx || sy) t.push(`scale(${sx || 1}, ${sy || 1})`);
    out.push(`${root} .b-${part} { transform: ${t.join(' ')}; transition: transform ${blendMs}ms ease-out; }`);
  }
  return out.join('\n');
}

// One frame of a state as a still SVG, posed by rigkit itself (no CSS, no
// runtime): each part's channels at the frame from the same keys and easings
// the animated SVG plays, as transform / opacity attributes. Inputs stay at
// rest (toggles off, blends at their first pose). For renderers without CSS
// animation (render.js's resvg fallback).
function poseFrame(rig, setup, ch, state, frame) {
  const R = resolve(rig, setup, ch.options);
  const s = R.states.find((x) => x.name === state);
  if (!s) throw new Error(`${rig.name} has no state "${state}"`);
  const t = s.entry.frames > 0 ? Math.min(1, frame / s.entry.frames) : 0;
  const attrs = {};
  for (const [name, p] of Object.entries(R.parts)) {
    const c = {};
    for (const [chn, v] of Object.entries((s.full && s.full[name]) || {})) c[chn] = valueAt(v, t, s.entry.frames);
    const x = c.x || 0, y = c.y || 0, rot = c.rot || 0, sx = c.sx == null ? 1 : c.sx, sy = c.sy == null ? 1 : c.sy;
    const [px, py] = p.pivot;
    // CSS: origin, then translate, rotate, scale (as the animated SVG's separate properties).
    const tr = x || y || rot || sx !== 1 || sy !== 1 ? ` transform="translate(${n(px + x)} ${n(py + y)}) rotate(${n(rot)}) scale(${n(sx)} ${n(sy)}) translate(${n(-px)} ${n(-py)})"` : '';
    const op = c.opacity != null ? c.opacity : p.opacity;
    attrs[name] = tr + (op !== 1 ? ` opacity="${n(op)}"` : '');
  }
  const defs = [];
  const prefix = `rk-${rig.name}`;
  const SK = require('./shapekeys');
  const weightsOf = (part) => {
    const w = {};
    for (const [chn, v] of Object.entries((s.full && s.full[part]) || {})) if (chn.startsWith('k:')) w[chn.slice(2)] = valueAt(v, t, s.entry.frames);
    return w;
  };
  const shapeAt = (c, part) => {
    if (!c.keys) return shapeSvg(c);
    const m = shapeSvg(c);
    const keys = Object.fromEntries(Object.entries(c.keys).map(([k, ks]) => [k, SK.geometry(shapeSvg(ks))]));
    return SK.withAttrs(m, SK.blend(SK.geometry(m), keys, weightsOf(part)));
  };
  const node = (p, part) => {
    if (p.kind !== 'part') return p.maskName ? '' : shapeAt(p, part);
    for (const m of p.children.filter((c) => c.maskName)) defs.push(`<clipPath id="${prefix}-${m.maskName}" clipPathUnits="userSpaceOnUse"><polygon points="${m.points.map(pt).join(' ')}"${(attrs[p.name] || '').replace(/ opacity="[^"]*"/, '')}/></clipPath>`);
    let g = `<g${attrs[p.name] || ''}>${p.children.map((c) => node(c, p.name)).join('')}</g>`;
    if (p.clipBy) g = `<g clip-path="url(#${prefix}-${p.clipBy})">${g}</g>`;
    return g;
  };
  const body = treeOf(rig).map(node).join('');
  const [w, h] = rig.box;
  return `<svg viewBox="0 0 ${n(w)} ${n(h)}" xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>`;
}

// -> {svg, css, meta}: what the runtime needs for one character.
function build(rig, setup, ch, frame, scene = null) {
  const R = resolve(rig, setup, ch.options);
  const prefix = `rk-${rig.name}`;
  const slots = require('./paint').slotsOf(ch);
  const blendParts = new Set();
  for (const def of Object.values(R.inputs)) if (def.blend) for (const p of def.blend.poses) for (const k of Object.keys(p)) if (R.parts[k]) blendParts.add(k);
  const { body, defs } = markup(rig, prefix, blendParts);
  const [w, h] = rig.box;
  const svg =
    `<svg class="rk ${prefix}" viewBox="0 0 ${n(w)} ${n(h)}" xmlns="http://www.w3.org/2000/svg" data-state="${esc(R.names[0])}" aria-hidden="true">` +
    (defs ? `<defs>${defs}</defs>` : '') + body + `</svg>`;
  const inputs = {};
  for (const [name, def] of Object.entries(R.inputs)) {
    inputs[name] = { type: def.type || 'number', default: def.default };
    if (def.blend) inputs[name].blend = { from: def.blend.from, to: def.blend.to };
    if (def.toggle) inputs[name].toggle = { when: def.toggle.when || ['equal', true] };
    if (def.views) inputs[name].views = def.views.map((v) => ({ view: v.view, mirror: !!v.mirror }));
    if (typeof def.blendMs === 'number' && def.blendMs >= 0) inputs[name].blendMs = def.blendMs; // its own transition (0: snap), apart from state changes
  }
  // Dynamic layers: for each part with key shapes, each reshaped shape's
  // geometry (the drawing's numbers and each key shape's) for the runtime.
  const SK = require('./shapekeys');
  const dynamic = {};
  const walkDyn = (p) => {
    if (p.kind !== 'part') return;
    let k = 0;
    for (const c of p.children) {
      if (c.kind === 'part') { walkDyn(c); continue; }
      if (c.maskName || !c.keys) continue;
      const d = (dynamic[p.name] = dynamic[p.name] || { keys: [], shapes: {} });
      const base = SK.geometry(shapeSvg(c));
      const keys = Object.fromEntries(Object.entries(c.keys).map(([kk, ks]) => [kk, SK.geometry(shapeSvg(ks))]));
      for (const kk of Object.keys(keys)) if (!d.keys.includes(kk)) d.keys.push(kk);
      d.shapes[k++] = Object.fromEntries(Object.entries(base.attrs).map(([a, g]) => [a, { tmpl: g.tmpl, base: g.nums, keys: Object.fromEntries(Object.entries(keys).map(([kk, kg]) => [kk, kg.attrs[a].nums])) }]));
    }
  };
  Object.values(rig.views).forEach(walkDyn);
  const meta = {
    name: rig.name,
    box: rig.box,
    feet: rig.feet,
    states: R.names,
    views: R.viewByInput ? null : Object.fromEntries(R.states.map((s) => [s.name, s.view])), // the view each state plays on
    anchor: setup.anchor || 'bottom',
    blendMs: setup.blendMs != null ? setup.blendMs : 110, // how long a state change eases
    scene, // the hash of the scene it was built from (rigkit check)
    inputs,
    ...(Object.keys(dynamic).length ? { dynamic } : {}),
    colors: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { colors: v.colors, options: v.options }])),
    rive: { artboard: ch.artboard, stateMachine: setup.stateMachine, viewModel: setup.viewModel || setup.stateMachine, frame, scene },
  };
  const P = require('./paint'), extra = P.slotCss(prefix, slots);
  return { svg, css: css(rig, R, prefix, blendParts, meta.blendMs) + (extra ? '\n' + extra : ''), meta };
}

module.exports = { build, valueAt, poseFrame, shapeSvg };
