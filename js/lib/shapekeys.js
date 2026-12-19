// Dynamic layers: a part whose drawing changes shape smoothly, by key shapes
// (shape keys, blend shapes). A key shape is a copy of the part's own drawing
// with its points moved (a mouth open, a smile, a cheek puffed); a state keys
// how much of each key shape shows, 0 to 1, as the part's channel "k:<key>",
// and the drawing is the drawing plus that share of each key shape's moves.
// Unlike an expression (one drawing or another, switched), a dynamic layer
// moves through every shape in between, and several key shapes add up.
//
//   <character folder>/edits/parts.json   "mouth__open": { "keyOf": "mouth", "key": "open", "shapes": true }
//   <character folder>/edits/parts/mouth__open.svg   the key shape, drawn like mouth's
//
// The build checks each key shape has the drawing's points (the same paths and
// segments, in the same order: move points, don't add or remove them) and puts
// what the player needs in meta.dynamic. The animated SVG keys the amounts as
// CSS custom properties (--rk-k-<key> on the part, keyframed like any channel),
// and the runtime (runtime/rigkit.js) blends the points each frame from them,
// so state changes, seeking and the render clock stay the CSS animation's.
'use strict';

const keyName = (file, key) => `${file}__${key}`; // a valid part file name (the shape editor saves it like one)
const KEY_RE = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const CHANNEL_RE = /^k:[a-zA-Z][a-zA-Z0-9-]*$/;
const isKeyChannel = (ch) => CHANNEL_RE.test(ch);

// {file: [{name, key}]} from edits/parts.json.
function keysOf(pe) {
  const out = {};
  for (const [name, e] of Object.entries((pe && pe.parts) || {})) if (e.keyOf && e.key) (out[e.keyOf] = out[e.keyOf] || []).push({ name, key: e.key });
  return out;
}

// The attributes that carry a shape's geometry; their numbers blend.
const GEO = ['d', 'points', 'cx', 'cy', 'rx', 'ry', 'x', 'y', 'width', 'height'];
const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
// A shape element's markup -> {tag, attrs: {name: {tmpl, nums}}}: tmpl is the
// value with each number as '#'.
function geometry(markup) {
  const tag = (String(markup).match(/^<(\w+)/) || [])[1];
  const attrs = {};
  for (const m of String(markup).matchAll(/\s([\w-]+)="([^"]*)"/g)) {
    if (!GEO.includes(m[1])) continue;
    attrs[m[1]] = { tmpl: m[2].replace(NUM, '#'), nums: (m[2].match(NUM) || []).map(Number) };
  }
  return { tag, attrs };
}
// Why key shape b can't blend with drawing a, or null when it can.
function mismatch(a, b) {
  if (a.tag !== b.tag) return `a ${b.tag} where the drawing has a ${a.tag}`;
  for (const k of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) {
    if (!a.attrs[k] || !b.attrs[k]) return `its ${k} isn't the drawing's`;
    if (a.attrs[k].tmpl !== b.attrs[k].tmpl) return a.attrs[k].nums.length !== b.attrs[k].nums.length ? `${Math.abs(a.attrs[k].nums.length - b.attrs[k].nums.length) / 2} points ${a.attrs[k].nums.length < b.attrs[k].nums.length ? 'more' : 'fewer'} than the drawing` : 'its points are joined differently (a curve where the drawing has a line, or the other way)';
  }
  return null;
}

// The part's drawing with each key shape's share of moves: weights {key: 0..1}.
// base: geometry(); keys: {key: geometry()}. -> {attr: value}
function blend(base, keys, weights) {
  const out = {};
  for (const [a, g] of Object.entries(base.attrs)) {
    const nums = g.nums.slice();
    for (const [k, w] of Object.entries(weights || {})) {
      if (!w || !keys[k] || !keys[k].attrs[a]) continue;
      const kn = keys[k].attrs[a].nums;
      for (let i = 0; i < nums.length; i++) nums[i] += (kn[i] - g.nums[i]) * w;
    }
    let i = 0;
    out[a] = g.tmpl.replace(/#/g, () => String(Math.round(nums[i++] * 1000) / 1000));
  }
  return out;
}
// A shape's markup with its geometry attributes replaced.
function withAttrs(markup, values) {
  return String(markup).replace(/\s([\w-]+)="([^"]*)"/g, (all, k) => (values[k] != null ? ` ${k}="${values[k]}"` : all));
}

// Put key shapes on a run's shapes: shapes (the drawing, after edits), keyed:
// {key: shapes} (each key shape's, moved the same). Each drawn shape that a
// key shape moves gets .keys = {key: shape}; a key shape that can't blend is
// left out with a warning. shapeSvg: svg.js's (the markup compared).
function attach(part, shapes, keyed, shapeSvg, warn = () => {}) {
  const drawn = shapes.filter((s) => s && s.kind !== 'part' && !s.maskName);
  for (const [key, ks] of Object.entries(keyed)) {
    const kshapes = (ks || []).filter((s) => s && s.kind !== 'part' && !s.maskName);
    if (kshapes.length !== drawn.length) { warn(`${part}'s key shape "${key}" has ${kshapes.length} shapes where the drawing has ${drawn.length}: move points, don't add or remove shapes; skipped`); continue; }
    const bad = [];
    const geo = drawn.map((s, i) => {
      const a = geometry(shapeSvg(s)), b = geometry(shapeSvg(kshapes[i]));
      const why = mismatch(a, b);
      if (why) bad.push(`shape ${i + 1}: ${why}`);
      return why ? null : kshapes[i];
    });
    if (bad.length) { warn(`${part}'s key shape "${key}" doesn't match the drawing (${bad.join('; ')}): move the drawing's points, don't add or remove them; skipped`); continue; }
    drawn.forEach((s, i) => {
      // Only shapes the key moves need blending.
      if (shapeSvg(s) === shapeSvg(geo[i])) return;
      s.keys = { ...(s.keys || {}), [key]: geo[i] };
    });
  }
  return drawn.some((s) => s.keys);
}

module.exports = { keyName, KEY_RE, CHANNEL_RE, isKeyChannel, keysOf, geometry, mismatch, blend, withAttrs, attach, GEO };
