// The Parts tab's assistant, server side: what it is shown (the view's parts
// as the parts editor has them: boxes, paints, small parts' paths, the
// reference image), and how its checked answer becomes parts edits
// (edits/parts.json, edits/parts/<part>.svg, edits/expressions.json). Nothing
// is written until the user applies the proposal.
'use strict';
const fs = require('fs');
const path = require('path');
const PE = require('./partedits');

const fileName = (n) => n.split('|').pop();
const scl = (s) => (Array.isArray(s) ? s : [s == null ? 1 : s, s == null ? 1 : s]);

function svgText(charDir, file) {
  const e = PE.svgOf(charDir, file);
  const p = path.join(charDir, 'parts', file + '.svg');
  return fs.existsSync(e) ? fs.readFileSync(e, 'utf8') : fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}
const boxOf = (svg) => ((svg || '').match(/viewBox="([^"]+)"/) || [, '0 0 0 0'])[1].split(/[\s,]+/).map(Number);
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

// The view's entries in the editor's layout, with what the assistant needs.
// rig: the character's rig (with edits), for parents. -> {ctx (for the prompt), state (for building the proposal)}
function context(charDir, ch, rig, view, setup) {
  const partsDir = path.join(charDir, 'parts');
  if (!fs.existsSync(path.join(partsDir, 'layout.json'))) throw new Error('this character has no parts yet: press From drawing (draw.py --parts) first');
  const fresh = JSON.parse(fs.readFileSync(path.join(partsDir, 'layout.json'), 'utf8'));
  const pe = PE.read(charDir);
  const merged = PE.merge(fresh, pe).layout;
  const views = Object.keys(rig.views);
  // A view copied from a drawn one has no parts of its own: work on the parts
  // it copies, over its own reference.
  let copyOf = null;
  try { const c = require('./views').read(require('./edits'), ch)[view]; if (c && c.from && !fresh.some((e) => e[6] === view || (e[5] === 'view' && e[0].split('|')[0] === view))) copyOf = c.from; } catch (e) { /* no copies */ }
  const asked = copyOf ? view : null;
  if (copyOf) view = copyOf;
  view = views.includes(view) ? view : views[0];
  const kind = require('./viewkinds').kindOf(asked || view, (setup && setup.viewKinds) || {});
  const inView = (e) => (views.length < 2 ? true : e[5] === 'view' ? e[0].split('|')[0] === view : e[6] ? e[6] === view : true);
  // Parents: each run's part, and that part's parent part.
  const runs = PE.runsOf(rig);
  const parentOf = {};
  for (const [file, r] of runs) parentOf[file] = { part: r.node.name, parent: r.parent ? r.parent.name : null };
  const allParts = [];
  const walk = (n) => { if (n.kind !== 'part') return; allParts.push(n.name); n.children.forEach(walk); };
  Object.values(rig.views).forEach(walk);
  // The groups: rig.groups (draw.py) + the setup's switches.
  const groups = Object.entries(setup.switches || {}).map(([name, d]) => ({ name, options: Object.keys(d.options), def: d.default, parts: d.options }));
  const optionOf = {};
  for (const g of groups) for (const [o, ps] of Object.entries(g.parts)) for (const p of ps) optionOf[p] = { group: g.name, option: o, shown: o === g.def };
  const parts = [];
  const strokes = {}, widths = {}, fills = {};
  for (const e of merged) {
    if (!inView(e)) continue;
    const file = fileName(e[0]);
    const svg = svgText(charDir, file);
    if (!svg) continue;
    const [x0, y0, w, h] = boxOf(svg);
    const [sx, sy] = scl(e[3]);
    const tags = svg.match(/<path\b[^>]*>/g) || [];
    const paint = new Set();
    let d = '';
    for (const t of tags) {
      const a = attrs(t);
      if (a.fill && a.fill !== 'none') { paint.add(`fill ${a.fill}`); fills[a.fill] = (fills[a.fill] || 0) + 1; }
      if (a.stroke && a.stroke !== 'none') { paint.add(`outline ${a.stroke} ${a['stroke-width'] || 1}px`); strokes[a.stroke] = (strokes[a.stroke] || 0) + 1; widths[a['stroke-width'] || 1] = (widths[a['stroke-width'] || 1] || 0) + 1; }
      d += (d ? ' | ' : '') + (a.d || '');
    }
    // Each path, for splitting: its paint, its box, and its data when short.
    const pathList = tags.map((t, i) => {
      const a = attrs(t), b = PE.boxOfPaths([t]) || [0, 0, 0, 0];
      const pt = [a.fill && a.fill !== 'none' ? `fill ${a.fill}` : '', a.stroke && a.stroke !== 'none' ? `outline ${a.stroke} ${a['stroke-width'] || 1}px` : ''].filter(Boolean).join(' ') || 'no paint';
      return { i, paint: pt, box: b.map(fmtN), d: (a.d || '').length <= 240 ? a.d || '' : '' };
    });
    const o = optionOf[parentOf[file] ? parentOf[file].part : file] || optionOf[file];
    parts.push({
      name: file, of: parentOf[file] && parentOf[file].part !== file ? parentOf[file].part : '', box: [e[1], e[2], w * Math.abs(sx), h * Math.abs(sy)], parent: parentOf[file] ? parentOf[file].parent || '' : '',
      paints: [...paint].join(', ') || 'no paint', d: d.length <= 700 ? d : '', paths: pathList.length <= 60 ? pathList : [], group: o ? o.group : '', option: o ? o.option : '', shown: o ? o.shown : false,
      entry: e, svgBox: [x0, y0, w, h],
    });
  }
  const top = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const stage = (rig.views_meta && rig.views_meta[view] && rig.views_meta[view].stage) || [700, 1000];
  // The reference image the parts editor shows (if any), for the assistant to look at.
  let image = null;
  try {
    const ref = JSON.parse(fs.readFileSync(path.join(partsDir, 'reference.json'), 'utf8'));
    // This view's own reference, else (older parts) the first view's.
    const want = asked || view;
    const own = (ref.views || {})[want] || (fs.existsSync(path.join(charDir, `reference-${want}.png`)) ? `../reference-${want}.png` : null);
    const img = own || (ref.views && Object.keys(ref.views).length ? null : ref.image);
    const f = img && path.resolve(partsDir, img);
    if (f && fs.existsSync(f) && fs.statSync(f).size < 4e6) image = { mime: /\.jpe?g$/i.test(f) ? 'image/jpeg' : /\.webp$/i.test(f) ? 'image/webp' : 'image/png', data: fs.readFileSync(f).toString('base64') };
  } catch (e) { /* no reference */ }
  const ctx = {
    name: ch.name, view: asked || view, kind, copyOf, stage, parts: parts.map(({ entry, svgBox, ...p }) => p), allParts: [...new Set([...allParts, ...merged.map((e) => fileName(e[0]))])],
    groups: groups.map((g) => ({ name: g.name, options: g.options })),
    keys: Object.fromEntries(Object.entries(require('./shapekeys').keysOf(pe)).map(([f, ks]) => [f, ks.map((k) => k.key)])), palette: top(fills).slice(0, 16), ink: top(strokes)[0] || '#3B2A20', line: +(top(widths)[0] || 5), hasImage: !!image,
  };
  return { ctx, image, state: { fresh, merged, pe, parts, groups, view, views, inView, runs, parentOf } };
}

const fmtN = (v) => +(+v).toFixed(1);
const svgDoc = (box, paths) => `<svg xmlns="http://www.w3.org/2000/svg" width="${fmtN(box[2])}" height="${fmtN(box[3])}" viewBox="${box.map(fmtN).join(' ')}">` +
  paths.map((p) => `<path d="${p.d}" fill="${p.fill}"${p.stroke !== 'none' ? ` stroke="${p.stroke}" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round"` : ''}/>`).join('') + '</svg>';
function bboxOf(paths) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, pad = 0;
  for (const p of paths) {
    const n = p.d.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g).map(Number);
    for (let i = 0; i < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]); }
    pad = Math.max(pad, p.width / 2 + 1);
  }
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
}

// A checked answer -> {set: {parts, svgs, expressions} (the edits after
// applying it), preview: {entries, svgs, sizes}, summary: [lines]}.
function propose(norm, charDir, st, setup) {
  const pe = JSON.parse(JSON.stringify(st.pe));
  const svgs = {};
  const expressions = JSON.parse(JSON.stringify(readExpressions(charDir)));
  const summary = [];
  const byFile = new Map(st.parts.map((p) => [p.name, p]));
  const freshOf = (file) => st.fresh.find((e) => fileName(e[0]) === file);
  // Moves: the editor's layout entry, changed; recorded against draw.py's place.
  for (const t of norm.transforms) {
    const p = byFile.get(t.part), e = p.entry, [sx, sy] = scl(e[3]);
    const cur = (pe.parts[t.part] = pe.parts[t.part] || {});
    const fr = freshOf(t.part);
    const newMerged = [e[1] + t.dx, e[2] + t.dy, [+(sx * t.sx).toFixed(4), +(sy * t.sy).toFixed(4)], +((e[4] || 0) + t.rot).toFixed(2)];
    if (fr) {
      const base = cur.base || [fr[1], fr[2], p.svgBox[2], p.svgBox[3]];
      cur.base = base;
      cur.layout = [+(base[0] + newMerged[0] - fr[1]).toFixed(1), +(base[1] + newMerged[1] - fr[2]).toFixed(1), newMerged[2], newMerged[3]];
    } else cur.layout = [fmtN(newMerged[0]), fmtN(newMerged[1]), newMerged[2], newMerged[3]];
    summary.push(`move ${t.part}${t.dx || t.dy ? ` by ${fmtN(t.dx)}, ${fmtN(t.dy)}` : ''}${t.sx !== 1 || t.sy !== 1 ? ` scale ${t.sx}×${t.sy}` : ''}${t.rot ? ` turn ${t.rot}°` : ''}`);
  }
  // Recolour / outline width: the part's current SVG, edited.
  for (const r of norm.restyles) {
    let svg = svgs[r.part] || svgText(charDir, r.part);
    if (r.to) {
      const from = r.from ? r.from.toLowerCase() : null;
      svg = svg.replace(/(fill|stroke)="(#[0-9a-fA-F]{3,6})"/g, (m, k, c) => (k === 'fill' && (!from || c.toLowerCase() === from)) || (from && c.toLowerCase() === from) ? `${k}="${r.to}"` : m);
    }
    if (r.width) svg = svg.replace(/stroke-width="[^"]*"/g, `stroke-width="${r.width}"`);
    svgs[r.part] = svg;
    (pe.parts[r.part] = pe.parts[r.part] || {}).shapes = true;
    summary.push(`restyle ${r.part}${r.to ? ` ${r.from || 'fill'} → ${r.to}` : ''}${r.width ? ` outline ${r.width}px` : ''}`);
  }
  // Redrawn and new parts.
  for (const s of norm.shapes) {
    if (!s.new) {
      const p = byFile.get(s.part);
      svgs[s.part] = svgDoc(p.svgBox, s.paths); // keeps its box, so it stays where the editor places it
      (pe.parts[s.part] = pe.parts[s.part] || {}).shapes = true;
      summary.push(`redraw ${s.part} (${s.paths.length} path${s.paths.length > 1 ? 's' : ''})`);
      continue;
    }
    const box = bboxOf(s.paths);
    svgs[s.part] = svgDoc(box, s.paths);
    const group = s.group;
    const sib = group ? st.parts.find((p) => p.group === group) : null; // where the group's options sit
    pe.parts[s.part] = {
      add: { parent: s.parent, ...(sib ? { after: sib.name } : {}), pivot: [fmtN(box[0] + box[2] / 2), fmtN(box[1] + box[3] / 2)], ...(group ? { opacity: 0 } : {}) },
      ...(group ? { group, option: s.option || s.part } : {}), view: st.view, base: box.map(fmtN), shapes: true,
    };
    if (group) {
      const g = st.groups.find((x) => x.name === group);
      if (g) {
        // Other views keep their default look when a state picks this option.
        const others = (g.parts[g.def] || []).filter((n) => !st.parts.some((p) => p.name === n));
        expressions[group] = { ...(expressions[group] || {}), options: { ...((expressions[group] || {}).options || {}), [s.option || s.part]: [s.part, ...others] } };
      } else {
        expressions[group] = { default: s.baseOption, options: { ...((expressions[group] || {}).options || {}), [s.baseOption]: [s.basePart], [s.option || s.part]: [s.part] } };
      }
    }
    summary.push(`new part ${s.part} on ${s.parent}${group ? ` (${group}: ${s.option || s.part})` : ''}`);
  }
  // Key shapes (dynamic layers): the part's paths with points moved, in the
  // part's own frame (its box), kept only if they blend with its drawing.
  const SK = require('./shapekeys');
  const pathsOf = (svg) => (String(svg || '').match(/<path\b[^>]*>/g) || []);
  for (const k of norm.keyShapes || []) {
    const name = SK.keyName(k.part, k.key);
    const base = svgs[k.part] || svgText(charDir, k.part);
    const own = byFile.get(k.part);
    const newOne = norm.shapes.find((x) => x.new && x.part === k.part);
    const box = own ? own.svgBox : newOne ? bboxOf(newOne.paths) : null;
    if (!base || !box) { norm.notes.push(`${k.part}'s key shape ${k.key}: no drawing to start from; skipped`); continue; }
    const doc = svgDoc(box, k.paths);
    const a = pathsOf(base), b = pathsOf(doc);
    const why = a.length !== b.length ? `${b.length} paths where the drawing has ${a.length}` : a.map((t, i) => SK.mismatch(SK.geometry(t), SK.geometry(b[i]))).find(Boolean);
    if (why) { norm.notes.push(`${k.part}'s key shape ${k.key} doesn't match its drawing (${why}); skipped`); continue; }
    if ((pe.parts[name] && !pe.parts[name].keyOf) || Object.values(pe.parts).some((x) => x && x.variant === k.part)) { norm.notes.push(`${k.part}: has expression looks, so no key shapes; ${k.key} skipped`); continue; }
    svgs[name] = doc;
    pe.parts[name] = { keyOf: k.part, key: k.key, shapes: true };
    summary.push(`key shape ${k.key} for ${k.part}`);
  }
  // Splits: paths moved, exactly as drawn, from a part into a new child part.
  for (const sp of norm.splits || []) {
    const src = svgs[sp.part] || svgText(charDir, sp.part);
    const { piece, rest } = PE.splitSvg(src, sp.paths);
    svgs[sp.part] = rest;
    svgs[sp.name] = piece;
    (pe.parts[sp.part] = pe.parts[sp.part] || {}).shapes = true;
    const fr = freshOf(sp.part), p = byFile.get(sp.part);
    pe.parts[sp.name] = { split: sp.part, pivot: PE.pivotOfPaths(PE.pathTags(piece)), ...(fr ? { base: [fr[1], fr[2], p.svgBox[2], p.svgBox[3]] } : {}), shapes: true };
    summary.push(`split ${sp.name} out of ${sp.part} (path${sp.paths.length > 1 ? 's' : ''} ${sp.paths.join(', ')})`);
  }
  // The preview: the view as the editor would show it, with the new option shown.
  const shownOpt = {};
  const hide = new Set(); // a new group's default look, while its new option is shown
  for (const s of norm.shapes) if (s.new && s.group) { shownOpt[s.group] = s.option || s.part; if (s.basePart) hide.add(s.basePart); }
  const merged = PE.merge(st.fresh, pe).layout.filter(st.inView);
  const ownShown = (e) => {
    if (hide.has(fileName(e[0]))) return false;
    const p = st.parts.find((x) => x.entry[0] === e[0]);
    const g = (p && p.group) || (pe.parts[fileName(e[0])] && pe.parts[fileName(e[0])].group);
    if (!g) return true;
    const opt = p ? p.option : pe.parts[fileName(e[0])].option;
    return shownOpt[g] ? opt === shownOpt[g] : p ? p.shown : false;
  };
  // A hidden option hides what hangs on it too (the pupils go with the eyes),
  // as in the built art, where children are drawn inside their parent.
  const rigPart = (f) => (st.parentOf && st.parentOf[f] ? st.parentOf[f].part : f);
  const parentPart = {};
  for (const r of Object.values(st.parentOf || {})) if (r.parent) parentPart[r.part] = r.parent;
  for (const [f, x] of Object.entries(pe.parts)) if (x.add && x.add.parent) parentPart[f] = x.add.parent;
  const hiddenPart = new Set(merged.filter((e) => !ownShown(e)).map((e) => rigPart(fileName(e[0]))));
  const underHidden = (part) => { for (let p = parentPart[part], n = 0; p && n < 64; p = parentPart[p], n++) if (hiddenPart.has(p)) return true; return false; };
  const entries = merged.filter((e) => ownShown(e) && !underHidden(rigPart(fileName(e[0]))));
  const sizes = {};
  for (const e of entries) { const f = fileName(e[0]); const b = boxOf(svgs[f] || svgText(charDir, f)); sizes[f] = [b[2], b[3]]; }
  const set = { parts: pe, svgs, expressions };
  return { set, preview: { entries, svgs, sizes }, summary };
}

function readExpressions(charDir) {
  const f = path.join(charDir, 'edits', 'expressions.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
}

// The whole parts-edit set (for undo), and writing one.
function snapshot(charDir) {
  const dir = path.join(charDir, 'edits', 'parts');
  const svgs = {};
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith('.svg')) svgs[f.slice(0, -4)] = fs.readFileSync(path.join(dir, f), 'utf8');
  return { parts: PE.read(charDir), svgs, expressions: readExpressions(charDir) };
}
function writeSet(charDir, set, { replaceSvgs = false } = {}) {
  const E = require('./edits');
  const dir = path.join(charDir, 'edits', 'parts');
  if (replaceSvgs && fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith('.svg') && !(f.slice(0, -4) in set.svgs)) fs.rmSync(path.join(dir, f));
  for (const [file, text] of Object.entries(set.svgs || {})) {
    if (!/^[\w-]+$/.test(file) || !/^<svg[\s>]/.test(text) || /<script|on\w+=/i.test(text)) throw new Error(`refusing to write the SVG for "${file}"`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file + '.svg'), text);
  }
  PE.write(charDir, set.parts || { parts: {} });
  E.validate('expressions', set.expressions || {});
  const ef = path.join(charDir, 'edits', 'expressions.json');
  if (Object.keys(set.expressions || {}).length) fs.writeFileSync(ef, JSON.stringify(set.expressions, null, 2) + '\n');
  else fs.rmSync(ef, { force: true });
}

module.exports = { context, propose, snapshot, writeSet };
