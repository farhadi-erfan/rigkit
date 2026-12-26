// The studio's editing features on the command line: rigkit parts / anim /
// behavior / ask / draw / previews. Every edit goes through the same code the
// studio's server uses (ops.js, partedits.js, names.js, edits.js, behavior.js),
// so a CLI edit and a studio edit write the same files, the same way.
'use strict';
const fs = require('fs');
const path = require('path');
const { load, readRig, setupFor } = require('./config');
const E = require('./edits');
const PE = require('./partedits');
const N = require('./names');
const OPS = require('./ops');
const BH = require('./behavior');
const B = require('../runtime/behavior');

// ---- arguments -------------------------------------------------------------------
// argv -> {pos: [...], opt: {name: value | true}}. --x=1 and --x 1 both work; a
// flag in BOOL takes no value.
const BOOL = new Set(['drop', 'json', 'apply', 'no-face', 'no-body', 'no-reach', 'no-plant', 'yes', 'front', 'back', 'loop', 'no-loop', 'mermaid', 'exit', 'no-wait', 'default', 'parts', 'preview', 'turn', 'quiet', 'mirror', 'clear', 'autokey', 'all', 'keys', 'cycle']);
function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) opt[k] = v;
      else if (BOOL.has(k) || i + 1 >= argv.length || (argv[i + 1].startsWith('--') && !/^--?\d/.test(argv[i + 1]))) opt[k] = true;
      else opt[k] = argv[++i];
    } else pos.push(a);
  }
  return { pos, opt };
}
// Flags a command reads: every opt.name / opt['name'] in its code (and in the helpers
// it hands opt to), so the list can't fall behind the code. An unknown flag is an
// error, not silently ignored: `--like walk` used to do nothing at all.
const ALIASES = { like: 'from', base: 'from', copy: 'from', start: 'from', end: 'to', duration: 'frames', length: 'frames', fps: 'frames', name: 'state', anim: 'state', character: '(the character is the first word)' };
const GLOBAL = ['config', 'json', 'env', 'chat-provider', 'chat-model', 'help'];
function knownFlags(...fns) {
  const k = new Set(GLOBAL);
  for (const f of fns) for (const m of String(f).matchAll(/\bopt\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*['"]([^'"]+)['"]\s*\])/g)) k.add(m[1] || m[2]);
  return k;
}
function lev(a, b) { // edit distance; swapping two neighbouring letters is one edit
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
function checkFlags(opt, known, cmd) {
  const bad = Object.keys(opt).filter((k) => !known.has(k));
  if (!bad.length) return;
  const hint = (k) => {
    if (ALIASES[k]) return ALIASES[k].startsWith('(') ? ` ${ALIASES[k]}` : known.has(ALIASES[k]) ? ` (did you mean --${ALIASES[k]}?)` : '';
    const near = [...known].filter((x) => !GLOBAL.includes(x)).map((x) => [x, lev(k, x)]).filter(([x, d]) => d <= Math.max(1, Math.floor(x.length / 3))).sort((a, b) => a[1] - b[1]);
    const best = near.filter(([, d]) => d === (near[0] || [])[1]).map(([x]) => '--' + x);
    return best.length ? ` (did you mean ${best.join(' or ')}?)` : '';
  };
  throw new Error(`${cmd}: unknown flag${bad.length > 1 ? 's' : ''} ${bad.map((k) => `--${k}${hint(k)}`).join(', ')}. Nothing was changed. Known: ${[...known].filter((x) => !GLOBAL.includes(x)).sort().map((x) => '--' + x).join(' ')}`);
}
let KNOWN = null; // filled in below, once every command is defined
const known = (name) => (KNOWN = KNOWN || {
  parts: knownFlags(partsCmd, parentCmd),
  anim: (() => { const k = knownFlags(animCmd); for (const c of Object.keys(CH)) k.add(c); return k; })(),
  rig: knownFlags(rigCmd),
  behavior: knownFlags(behaviorCmd, runBehavior, parseStep),
  ask: knownFlags(askCmd),
  draw: knownFlags(drawCmd),
  mocap: knownFlags(mocapCmd),
})[name];

const num = (v, name) => { const n = Number(v); if (v === undefined || v === true || !Number.isFinite(n)) throw new Error(`--${name} needs a number`); return n; };
const out = (o, json, text) => { if (json) console.log(JSON.stringify(o, null, 2)); else console.log(typeof text === 'function' ? text(o) : text); };

function project(opt) {
  const cfg = load(opt.config);
  return cfg;
}
function charOf(cfg, name) {
  if (!name) throw new Error(`which character? (${cfg.characters.map((c) => c.name).join(', ')})`);
  const ch = cfg.characters.find((c) => c.name === name);
  if (!ch) throw new Error(`no character "${name}" in rigkit.config.js (${cfg.characters.map((c) => c.name).join(', ')})`);
  return ch;
}
const rel = (f) => path.relative(process.cwd(), f) || '.';

// ---- parts ---------------------------------------------------------------------------
// A part by its name (after renames) or by one of its files (head-2): {node, files, view}
function findPart(cfg, ch, name) {
  const L = OPS.layers(cfg, ch);
  let hit = null;
  for (const [view, root] of Object.entries(L.views)) {
    const walk = (n, parent) => { if (!hit && (n.name === name || n.files.includes(name))) hit = { node: n, parent, view, byFile: n.name !== name }; n.children.forEach((c) => walk(c, n)); };
    walk(root, null);
  }
  if (!hit) throw new Error(`${ch.name} has no part "${name}" (rigkit parts ${ch.name} list)`);
  return { ...hit, files: hit.byFile ? [name] : hit.node.files, L };
}
const fileName = (e) => e[0].split('|').pop();

function partsCmd(argv) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('parts'), 'parts');
  const cfg = project(opt);
  const ch = charOf(cfg, pos[0]);
  const charDir = path.dirname(ch.rig);
  const sub = pos[1] || 'list';
  const say = (m) => { if (!opt.quiet) console.log(m); };
  // parts/ is usually git-ignored, so a fresh clone or worktree has none:
  // draw them first (as the studio does on start), on stderr to keep --json clean.
  if (!fs.existsSync(path.join(charDir, 'parts', 'layout.json')) && fs.existsSync(path.join(charDir, 'draw.py'))) {
    require('./gitsync').drawParts(cfg.root, (m) => console.error(m), { only: charDir });
  }
  if (sub === 'list') {
    const L = OPS.layers(cfg, ch);
    const { layout } = OPS.layoutOf(charDir);
    const order = new Map(layout.map((e, i) => [fileName(e), i]));
    const views = opt.view ? { [opt.view]: L.views[opt.view] } : L.views;
    if (opt.view && !L.views[opt.view]) throw new Error(`no view "${opt.view}" (${Object.keys(L.views).join(', ')})`);
    if (opt.json) return out({ character: ch.name, views, renamed: L.renamed, layout: layout.map((e, i) => ({ order: i, name: e[0], left: e[1], top: e[2], scale: e[3], rotate: e[4], group: e[5] || null })) }, true);
    for (const [v, root] of Object.entries(views)) {
      console.log(`${v} (front at the top)`);
      const walk = (n, depth) => {
        const tags = [];
        if (n.orig !== n.name) tags.push(`draw.py: ${n.orig}`);
        if (n.files.length > 1) tags.push(`runs: ${n.files.join(', ')}`);
        if (n.studio) tags.push('made in the studio');
        if (n.expr) tags.push(`${n.expr.group}: ${n.expr.options.join(', ')}${n.expr.options.includes(n.expr.def) ? ' (default)' : ''}`);
        if (n.files.length) tags.push(`layer ${n.files.map((f) => order.get(f)).filter((x) => x != null).join(',')}`);
        console.log(`${'  '.repeat(depth + 1)}${n.name}${tags.length ? '  [' + tags.join('; ') + ']' : ''}`);
        [...n.children].reverse().forEach((c) => walk(c, depth + 1));
      };
      walk(root, 0);
    }
    return;
  }
  if (sub === 'paths') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    const svg = OPS.svgText(charDir, p.files[0]);
    const list = OPS.pathList(svg);
    return out({ part: p.files[0], paths: list }, opt.json, () => `${p.files[0]}: ${list.length} path${list.length === 1 ? '' : 's'}, back to front\n` + list.map((x) => `  ${x.i}  ${x.paint.padEnd(32)} box ${x.box.map((v) => Math.round(v)).join(' ')}${x.d.length <= 60 ? '  ' + x.d : ''}`).join('\n'));
  }
  if (sub === 'rename') {
    const r = N.rename(cfg, ch, pos[2], pos[3]);
    return out(r, opt.json, () => `renamed ${r.from} to ${r.to}${r.changed.length ? ` (updated ${r.changed.join(', ')})` : ''}${r.warnings.map((w) => `\nnote: ${w}`).join('')}`);
  }
  if (sub === 'split') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    if (!opt.paths || !opt.name) throw new Error('give --paths 1,3 and --name <new part> (rigkit parts <char> paths <part> lists them)');
    const r = OPS.splitPart(charDir, p.files[0], String(opt.paths).split(',').map(Number), opt.name);
    return out(r, opt.json, () => `split ${r.name} out of ${r.part} (path${r.paths.length > 1 ? 's' : ''} ${r.paths.join(', ')}): a child of ${p.node.name}, turning about its own middle`);
  }
  if (sub === 'parent') return parentCmd(cfg, ch, charDir, pos, opt, say);
  // Appearance (edits/paint.json, paint.js): per-path paint and palette swaps.
  // Colour slots: colours a game changes per copy (NPC variants).
  //   slots | slot <name> --colors "#a,#b" | slot <name> option <opt> "#c,#d" | slot <name> --clear | slot <name> option <opt> --clear
  if (sub === 'slots' || sub === 'slot') {
    const P = require('./paint');
    const saved = E.read(ch, 'paint'), slots = { ...(saved.slots || {}) };
    if (sub === 'slots' || !pos[2]) return out(slots, opt.json, () => Object.keys(slots).length ? Object.entries(slots).map(([k, v]) => `${k}: ${v.colors.join(', ')}\n${Object.entries(v.options).map(([o, l]) => `  ${o}: ${l.join(', ')}`).join('\n') || '  (no options yet)'}`).join('\n') : `${ch.name} has no colour slots (rigkit parts ${ch.name} slot hair --colors "#4a3020,#2f1d12")`);
    const name = pos[2], list = (v) => String(v).split(',').map((s) => P.color(s.trim()));
    let said;
    if (pos[3] === 'option') {
      const o = pos[4];
      if (!slots[name]) throw new Error(`no slot "${name}" yet: rigkit parts ${ch.name} slot ${name} --colors "#a,#b"`);
      if (!o) throw new Error('slot <name> option <option> "#c,#d" (or --clear)');
      const sl = { ...slots[name], options: { ...slots[name].options } };
      if (opt.clear) { delete sl.options[o]; said = `${name}: removed ${o}`; } else { if (!pos[5]) throw new Error(`the option's colours, one per colour ${name} covers (${sl.colors.join(', ')})`); sl.options[o] = list(pos[5]); said = `${name}: ${o} = ${sl.options[o].join(', ')}`; }
      slots[name] = sl;
    } else if (opt.clear) { delete slots[name]; said = `removed the ${name} slot`; }
    else {
      if (!opt.colors) throw new Error('slot <name> --colors "#a,#b": the drawn colours it covers (rigkit parts <char> paints --json lists them)');
      const colors = list(opt.colors);
      const drawn = new Set(Object.values(P.list(readRig(ch))).flat().flatMap((p) => [p.fill, p.stroke]).filter(Boolean).map((c) => { try { return P.color(c); } catch (e) { return null; } }));
      const absent = colors.filter((c) => !drawn.has(c));
      if (absent.length) throw new Error(`${ch.name} has no ${absent.join(', ')} (rigkit parts ${ch.name} paints --json lists its colours)`);
      slots[name] = { colors, options: { ...(slots[name] ? slots[name].options : {}), ...(slots[name] ? {} : { drawn: colors }) } };
      said = `${name} covers ${colors.join(', ')}`;
    }
    const next = { ...saved, slots };
    if (!Object.keys(slots).length) delete next.slots;
    const f = E.write(ch, 'paint', next);
    return say(`${said}; saved to ${rel(f)}. rigkit build puts it in the app, where setColors({${name}: '<option>'}) or randomColors() picks one per copy.`);
  }
  if (sub === 'paint' || sub === 'palette' || sub === 'paints') {
    const P = require('./paint');
    const drawn = P.list(readRig(ch, { paint: false }));
    const saved = E.read(ch, 'paint');
    if (sub === 'paints') {
      const now = P.list(readRig(ch));
      return out({ palette: saved.palette || {}, paths: saved.paths || {}, now }, opt.json, () => {
        const lines = Object.entries(saved.palette || {}).map(([f, t]) => `palette ${f} -> ${t}`);
        for (const [file, byI] of Object.entries(saved.paths || {})) for (const [i, e] of Object.entries(byI)) lines.push(`${file} path ${i}: ${['fill', 'stroke', 'width'].filter((k) => e[k] !== undefined).map((k) => `${k} ${e[k]}`).join(', ')}`);
        return lines.length ? lines.join('\n') : `${ch.name} has no paint edits (rigkit parts ${ch.name} paths <part> lists a part's paths)`;
      });
    }
    let said;
    if (sub === 'palette') {
      const pal = { ...(saved.palette || {}) };
      if (opt.clear) {
        const from = P.color(pos[2] || '');
        if (!pal[from]) return say(`${from} isn't swapped`);
        delete pal[from]; said = `${from} is back to itself`;
      } else {
        if (!pos[2] || !pos[3]) throw new Error('palette <from> <to> (e.g. palette "#7c7993" "#c9813f"), or palette <from> --clear');
        const from = P.color(pos[2]), to = P.color(pos[3]);
        const uses = Object.values(drawn).flat().filter((p) => p.fill === from || p.stroke === from).length;
        if (!uses) throw new Error(`${ch.name} has no ${from} (rigkit parts ${ch.name} paints --json lists the paths)`);
        pal[from] = to; said = `${from} -> ${to} on ${uses} path${uses > 1 ? 's' : ''}`;
      }
      saved.palette = pal;
    } else {
      const file = pos[2], i = pos[3];
      if (!file || !drawn[file]) throw new Error(`paint <part> <path number> --fill #hex --stroke #hex|none --width N (or --clear): "${file}" isn't a part run here (${Object.keys(drawn).slice(0, 8).join(', ')}, ...)`);
      const p = drawn[file][+i];
      if (i === undefined || !/^\d+$/.test(i) || !p) throw new Error(`${file} has paths 0 to ${drawn[file].length - 1} (rigkit parts ${ch.name} paths ${file})`);
      const paths = { ...(saved.paths || {}) };
      const mine = { ...(paths[file] || {}) };
      if (opt.clear) { delete mine[i]; said = `${file} path ${i} is back as drawn`; } else {
        const e = { ...(mine[i] || {}) };
        if (opt.fill !== undefined) e.fill = P.color(opt.fill);
        if (opt.stroke !== undefined) e.stroke = P.color(opt.stroke);
        if (opt.width !== undefined) e.width = num(opt.width, 'width');
        if (!['fill', 'stroke', 'width'].some((k) => e[k] !== undefined)) throw new Error('paint: --fill, --stroke or --width (or --clear)');
        e.was = { fill: p.fill, stroke: p.stroke, width: p.stroke ? p.width : 0 };
        mine[i] = e;
        said = `${file} path ${i}: ${['fill', 'stroke', 'width'].filter((k) => e[k] !== undefined).map((k) => `${k} ${e[k]}`).join(', ')} (drawn: fill ${p.fill || 'none'}, outline ${p.stroke || 'none'}${p.stroke ? ' ' + p.width : ''})`;
      }
      if (Object.keys(mine).length) paths[file] = mine; else delete paths[file];
      saved.paths = paths;
    }
    if (saved.palette && !Object.keys(saved.palette).length) delete saved.palette;
    if (saved.paths && !Object.keys(saved.paths).length) delete saved.paths;
    const f = E.write(ch, 'paint', saved);
    return say(`${said}; ${f && Object.keys(saved).length ? `saved to ${rel(f)}` : 'no paint edits left'}. rigkit build puts it in the app.`);
  }
  // Parts linked to the drawing code (redraw.js): draw again; keep a part the drawing renamed.
  if (sub === 'redraw') {
    const RD = require('./redraw'), r = RD.redraw(ch, { cfg });
    if (!r.ok) throw new Error(r.error);
    return say([`redrew ${ch.name} from its drawing code (parts edited by hand keep their edits)`, ...r.renamed.map((x) => `the drawing's "${x.to}" looks like its old "${x.from}" (${x.uses.join(', ')}): rigkit parts ${ch.name} relink ${x.from} ${x.to} keeps them`)].join('\n'));
  }
  // Two-sided hands (hands.js): a back and a palm per arm, the side following the forearm.
  if (sub === 'hands') {
    const H = require('./hands');
    if (pos[2] === 'remove') { const r = H.remove(cfg, ch); return out(r, opt.json, () => `took out ${r.removed.join(', ')}`); }
    if (pos[2] && pos[2] !== true) throw new Error('hands [--size 1.2] [--color "#f6f1e6"], or hands remove');
    const color = opt.color && opt.color !== true ? String(opt.color) : null;
    if (color && !/^#[0-9a-f]{3,8}$/i.test(color)) throw new Error('--color: a hex colour like "#f6f1e6"');
    const size = opt.size !== undefined ? num(opt.size, 'size') : 1;
    if (!(size >= 0.3 && size <= 3)) throw new Error('--size: 0.3 to 3 times the usual');
    const r = H.add(cfg, ch, { size, color });
    return out(r, opt.json, () => `drew ${r.added.join(', ')}\nEach hand is an expression (${Object.keys(r.groups).join(', ')}: back, palm). It turns with the forearm by itself; an animation can pick a side: poses "switches", or the Animate tab.\nRedraw or recolour them like any part. rigkit build puts them in the app.`);
  }
  if (sub === 'relink') {
    const r = require('./redraw').relink(ch, pos[2], pos[3]);
    return say(`the drawing's "${r.to}" is the part "${r.key}" now: its animation, pivots, labels and edits stay${r.changed.length ? ` (${r.changed.join(', ')})` : ''}. rigkit build puts it in the app.`);
  }
  if (sub === 'label' || sub === 'labels') {
    const L = require('./labels');
    const rig = readRig(ch);
    const saved = E.read(ch, 'labels');
    const all = L.all(rig, saved);
    if (sub === 'labels') return out(all, opt.json, () => Object.entries(all).map(([k, v]) => `${k.padEnd(16)} ${v.label}${v.auto ? '' : '  (edited)'}  [${v.view}]`).join('\n'));
    const part = pos[2];
    if (!part || !all[part]) throw new Error(`${ch.name} has no part "${part}" (rigkit parts ${ch.name} labels)`);
    const made = all[part].auto ? all[part].label : all[part].made;
    if (opt.clear) delete saved[part];
    else {
      const text = pos.slice(3).join(' ').trim();
      if (!text) throw new Error(`label <part> <text>, or label <part> --clear (back to "${made}")`);
      if (text === made) delete saved[part]; else saved[part] = text;
    }
    const f = E.write(ch, 'labels', saved);
    const now = L.all(rig, saved)[part];
    return say(`${part} is shown as "${now.label}"${now.auto ? ' (its own label)' : ''} in the studio; its id doesn't change${f ? `; saved to ${rel(f)}` : ''}`);
  }
  if (sub === 'hide' || sub === 'show') {
    throw new Error(`${sub} is the studio's look-behind toggle and isn't saved, so there's nothing to do from the command line. To hide a part in the app, animate its opacity: rigkit anim ${ch.name} key <state> <part> --at 0 --opacity 0`);
  }
  // Layout edits: the parts editor's moves, saved the way its Save layout saves them.
  if (['move', 'scale', 'rotate', 'mirror', 'order'].includes(sub)) {
    let p = findPart(cfg, ch, pos[2]);
    let rule = null; // order: a draw rule, for a part outside the group
    let { layout } = OPS.layoutOf(charDir);
    const mine = layout.filter((e) => p.files.includes(fileName(e)));
    if (!mine.length) throw new Error(`${pos[2]} has no layout entry (no art of its own)`);
    const scl = (e) => (Array.isArray(e[3]) ? e[3] : [e[3] ?? 1, e[3] ?? 1]);
    if (sub === 'move') { const dx = opt.dx ? num(opt.dx, 'dx') : 0, dy = opt.dy ? num(opt.dy, 'dy') : 0; for (const e of mine) { e[1] += dx; e[2] += dy; } }
    else if (sub === 'scale') for (const e of mine) { const [sx, sy] = scl(e); const k = opt.to !== undefined ? num(opt.to, 'to') / Math.abs(sx) : num(opt.by, 'by'); e[3] = [+(sx * k).toFixed(4), +(sy * k).toFixed(4)]; }
    else if (sub === 'rotate') for (const e of mine) e[4] = +(opt.to !== undefined ? num(opt.to, 'to') : (e[4] || 0) + num(opt.by, 'by')).toFixed(2);
    else if (sub === 'mirror') for (const e of mine) { const [sx, sy] = scl(e); e[3] = [-sx, sy]; }
    else {
      // Restack among siblings (the Layers panel's drag): --front, --back, --before p (behind p), --after p (in front of p).
      // A part outside the group (--before/--after only): a draw rule (partedits.js, like Rive's
      // Draw Order rules), so it's drawn there and still moves with its own group. Any other
      // restack drops an earlier rule.
      const target = opt.before || opt.after || opt.behind || opt['in-front-of'];
      const pe0 = PE.read(charDir);
      // A part moved under another part (parent) keeps its old slot by a draw rule the
      // build makes; restacking it puts it inside its new parent ("inside"), unless the
      // target is outside the group, which makes a rule of its own below.
      const reparented = !!(pe0.parents && (pe0.parents[p.node.name] || pe0.parents[p.node.orig]));
      if ((pe0.drawRules && pe0.drawRules[p.node.name]) || reparented) {
        pe0.drawRules = { ...(pe0.drawRules || {}) };
        delete pe0.drawRules[p.node.name];
        if (reparented) pe0.drawRules[p.node.name] = { inside: true };
        PE.write(charDir, pe0);
        p = findPart(cfg, ch, pos[2]);
        layout = OPS.layoutOf(charDir).layout;
      }
      let sibs = p.parent ? p.parent.children : [];
      if (target && !sibs.some((n) => n.name === target)) {
        const t = findPart(cfg, ch, target);
        if (t.view !== p.view) throw new Error(`${target} is in the ${t.view} view and ${p.node.name} in the ${p.view} view`);
        const holds = (a, b) => { const w = (n) => n.name === b.name || n.children.some(w); return w(a); };
        if (holds(p.node, t.node) || holds(t.node, p.node)) throw new Error(`one of ${p.node.name} and ${target} holds the other`);
        rule = { [opt.after || opt['in-front-of'] ? 'above' : 'below']: t.node.name };
        sibs = [p.node, t.node]; // the editor's flat order: right next to it
      }
      const subtree = (n) => [...n.files, ...n.children.flatMap(subtree)];
      const af = subtree(p.node);
      const moving = layout.filter((e) => af.includes(fileName(e)));
      const rest = layout.filter((e) => !af.includes(fileName(e)));
      let at;
      if (target) {
        const t = sibs.find((n) => n.name === target);
        const idx = rest.map((e, i) => (subtree(t).includes(fileName(e)) ? i : -1)).filter((i) => i >= 0);
        at = opt.after || opt['in-front-of'] ? idx[idx.length - 1] + 1 : idx[0];
      } else if (opt.front || opt.back) {
        const all = sibs.flatMap(subtree).filter((f) => !af.includes(f));
        const idx = rest.map((e, i) => (all.includes(fileName(e)) ? i : -1)).filter((i) => i >= 0);
        if (!idx.length) return say(`${p.node.name} has no siblings to restack against`);
        at = opt.front ? idx[idx.length - 1] + 1 : idx[0];
      } else throw new Error('order needs --front, --back, --before <part> (behind it) or --after <part> (in front of it)');
      rest.splice(at, 0, ...moving);
      layout = rest;
    }
    let f = OPS.saveLayout(charDir, layout.map((e) => [e[0], +(+e[1]).toFixed(1), +(+e[2]).toFixed(1), e[3], e[4], e[5], ...(e[6] ? [e[6]] : [])]));
    if (sub === 'order' && rule) {
      const pe = PE.read(charDir);
      pe.drawRules = { ...(pe.drawRules || {}), [p.node.name]: rule };
      f = PE.write(charDir, pe);
      return say(`draw rule: ${p.node.name} ${rule.above ? 'above' : 'below'} ${rule.above || rule.below} (outside its group: it still moves with ${p.parent ? p.parent.name : 'its group'}); saved to ${rel(f)}. rigkit build puts it in the app.`);
    }
    return say(`${sub === 'order' ? 'restacked' : sub === 'move' ? 'moved' : sub === 'scale' ? 'scaled' : sub === 'mirror' ? 'mirrored' : 'rotated'} ${p.node.name}${p.files.length > 1 ? ` (${p.files.length} runs)` : ''}; saved to ${f ? rel(f) : 'edits (no change from draw.py)'}. rigkit build puts it in the app.`);
  }
  // Path editing (the shape editor's Edit points): one path's data; and the
  // drawing an edit was made on (edited, revert, keep).
  if (sub === 'path') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    const file = p.files[0], i = pos[3];
    if (i === undefined || !/^\d+$/.test(i)) throw new Error(`path <part> <path number> --d "M..." (rigkit parts ${ch.name} paths ${file} lists them, with their data)`);
    if (opt.d === undefined || opt.d === true) throw new Error('path: --d "M... " (SVG path data, the part\'s stage pixels)');
    // --expression <name>: edit the part's look for some states only (a shape
    // variant, made from its art if new); --state shows it in that state.
    if (opt.expression !== undefined) {
      if (opt.expression === true) throw new Error('--expression <name>: the look\'s name (pounce)');
      const v = OPS.makeVariant(cfg, ch, file, String(opt.expression), { state: opt.state && opt.state !== true ? String(opt.state) : null });
      const f = OPS.setPathD(charDir, v.name, +i, String(opt.d));
      return say(`${file} path ${i} in the "${v.option}" look only${v.created ? ' (new: a copy of the part to start from)' : ''}; saved to ${rel(f)}.${v.state ? ` ${v.state} shows it.` : ` No state shows it yet (rigkit parts ${ch.name} variant ${file} ${v.option} --state <state>).`} rigkit build puts it in the app.`);
    }
    // --key <name>: move the points of a key shape (a dynamic layer's), made from the part if new.
    if (opt.key !== undefined) {
      if (opt.key === true) throw new Error('--key <name>: the key shape\'s name (open)');
      const k = OPS.makeKey(cfg, ch, file, String(opt.key));
      const f = OPS.setPathD(charDir, k.name, +i, String(opt.d));
      return say(`${file} path ${i} in its "${k.key}" key shape${k.created ? ' (new: a copy of the part to start from)' : ''}; saved to ${rel(f)}. Keep the same points (move them, don't add or remove); key how much shows with rigkit anim ${ch.name} key <state> <part> --at <t> --shape ${k.key}:1`);
    }
    if (opt.state !== undefined) throw new Error('--state goes with --expression <name> (the look that state shows)');
    const f = OPS.setPathD(charDir, file, +i, String(opt.d));
    return say(`${file} path ${i}: new outline in every state; saved to ${rel(f)}. Its shapes are now this edit, not draw.py's (rigkit parts ${ch.name} revert ${file} goes back). rigkit build puts it in the app.`);
  }
  // Key shapes: a dynamic layer's shapes, blended by amounts the states key.
  if (sub === 'keys') {
    const list = OPS.keyList(cfg, ch);
    return out(list, opt.json, () => list.length ? list.map((k) => `${k.file}: ${k.key} (${k.name})  ${k.works ? `reshapes ${k.part}; ${k.states.length ? `keyed in ${k.states.join(', ')}` : 'no state keys it yet'}` : 'NOT USED: it doesn\'t match the drawing (rigkit build says why)'}`).join('\n') : `${ch.name} has no key shapes (rigkit parts ${ch.name} key <part> <name> makes one)`);
  }
  if (sub === 'key') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    const file = p.files[0], name = pos[3];
    if (!name) throw new Error('key <part> <name> [--drop]: a key shape of the part (a dynamic layer: open, smile...), a copy of its drawing whose points you move');
    if (opt.drop) { const n = OPS.dropKey(cfg, ch, file, name); return say(`dropped ${n} and its keys`); }
    const k = OPS.makeKey(cfg, ch, file, name);
    return say(`${file}: key shape ${k.key}${k.created ? ` made (${rel(require('./partedits').svgOf(charDir, k.name))}, a copy of ${file}: move its points, keep their number)` : ' exists'}. Edit it: rigkit parts ${ch.name} path ${pos[2]} <i> --d "M..." --key ${k.key}; show it: rigkit anim ${ch.name} key <state> <part> --at <t> --shape ${k.key}:1`);
  }
  // Shape variants: a part's look for some states only.
  if (sub === 'variants') {
    const list = OPS.variantList(cfg, ch);
    return out(list, opt.json, () => list.length ? list.map((v) => `${v.group}: ${v.option} (${v.name})  ${v.states.length ? `shown in ${v.states.join(', ')}` : 'no state shows it'}`).join('\n') : `${ch.name} has no shape variants (rigkit parts ${ch.name} variant <part> <name> --state <state> makes one)`);
  }
  if (sub === 'variant') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    const file = p.files[0], name = pos[3];
    if (!name) throw new Error(`variant <part> <name> [--state <state>] [--drop]; <name> drawn with --state shows the drawing in that state`);
    if (opt.drop) { const n = OPS.dropVariant(cfg, ch, file, name); return say(`dropped ${n}; the states that showed it show ${file} as drawn`); }
    const state = opt.state && opt.state !== true ? String(opt.state) : null;
    if (name === 'drawn') { if (!state) throw new Error('variant <part> drawn --state <state>'); OPS.pickVariant(cfg, ch, file, 'drawn', state); return say(`${state} shows ${file} as drawn`); }
    const v = OPS.makeVariant(cfg, ch, file, name, { state });
    return say(`${v.group}: ${v.option}${v.created ? ` made (${rel(require('./partedits').svgOf(charDir, v.name))}, a copy of ${file} to edit)` : ' exists'}${state ? `; ${state} shows it` : ''}. Edit it: rigkit parts ${ch.name} path ${pos[2]} <i> --d "M..." --expression ${v.option}, or in the studio.`);
  }
  if (sub === 'edited') {
    const PE = require('./partedits');
    const d = PE.drawing(charDir);
    return out(d, opt.json, () => {
      const rows = Object.entries(d).map(([f, x]) => `${f}  ${x.made ? 'made in the studio' : x.changed ? 'DRAWING CHANGED since the edit (revert or keep)' : x.changed === false ? 'edited; drawing unchanged' : 'edited (whether the drawing changed is unknown: run draw.py --parts, or keep to start tracking)'}`);
      return rows.length ? rows.join('\n') : `${ch.name} has no edited shapes: every part is as drawn`;
    });
  }
  if (sub === 'revert' || sub === 'keep') {
    if (!pos[2]) throw new Error(`${sub} <part> (rigkit parts ${ch.name} edited lists the edited ones)`);
    const p = findPart(cfg, ch, pos[2]);
    const files = p.files.length === 1 ? p.files : p.files.filter((f) => f === pos[2]);
    if (files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    if (sub === 'revert') { OPS.revertShapes(charDir, files[0]); return say(`${files[0]} is back to its drawing (draw.py's shapes; its move, if any, stays). rigkit build puts it in the app.`); }
    OPS.keepShapes(charDir, files[0]);
    return say(`${files[0]}: your edited shapes stay, now counted as made on today's drawing`);
  }
  // Edit shapes: move / scale / rotate paths inside one part's SVG.
  if (sub === 'shapes') {
    const p = findPart(cfg, ch, pos[2]);
    if (p.files.length !== 1) throw new Error(`${pos[2]} is drawn in ${p.files.length} runs (${p.files.join(', ')}): name one`);
    const file = p.files[0];
    const op = pos[3];
    if (!op || op === 'list') return partsCmd([pos[0], 'paths', file, ...(opt.json ? ['--json'] : [])]);
    const idx = String(pos[4] ?? '').split(',').filter((x) => x !== '').map(Number);
    if (!idx.length) throw new Error(`which paths? (rigkit parts ${ch.name} paths ${file})`);
    const svg = OPS.svgText(charDir, file);
    let next;
    if (op === 'move') next = OPS.transformPaths(svg, idx, { dx: opt.dx ? num(opt.dx, 'dx') : 0, dy: opt.dy ? num(opt.dy, 'dy') : 0 });
    else if (op === 'scale') next = OPS.transformPaths(svg, idx, { scale: num(opt.by, 'by') });
    else if (op === 'rotate') next = OPS.transformPaths(svg, idx, { rotate: num(opt.by, 'by') });
    else throw new Error('shapes: move, scale or rotate');
    const f = OPS.saveSvg(charDir, file, next);
    return say(`${op === 'move' ? 'moved' : op === 'scale' ? 'scaled' : 'rotated'} path${idx.length > 1 ? 's' : ''} ${idx.join(', ')} of ${file}; saved to ${rel(f)}`);
  }
  if (sub === 'expressions') {
    const op = pos[2] || 'list';
    const setup = setupFor(cfg, ch);
    if (op === 'list') {
      const sw = setup.switches || {};
      return out(sw, opt.json, () => Object.entries(sw).map(([g, d]) => `${g} (default ${d.default})\n` + Object.entries(d.options).map(([o, ps]) => `  ${o}${o === d.default ? ' *' : ''}: ${ps.join(', ') || '(nothing)'}`).join('\n')).join('\n') || 'no expression groups');
    }
    const ex = E.read(ch, 'expressions');
    if (op === 'add') {
      const [group, option, ...parts] = pos.slice(3);
      if (!group || !option) throw new Error('expressions add <group> <option> <part>... [--default]');
      const known = new Set(Object.keys(require('./states').partsOf(readRig(ch))));
      for (const p of parts) if (!known.has(p)) throw new Error(`${ch.name} has no part "${p}"`);
      const g = (ex[group] = ex[group] || { options: {} });
      g.options = { ...(g.options || {}), [option]: parts };
      if (opt.default || !(setup.switches || {})[group] && !g.default) g.default = option;
      E.write(ch, 'expressions', ex);
      return say(`${group}: ${option} = ${parts.join(', ') || '(nothing)'}; saved to ${rel(path.join(E.dirOf(ch), 'expressions.json'))}`);
    }
    if (op === 'set-default') {
      const [group, option] = pos.slice(3);
      const sw = (setup.switches || {})[group];
      if (!sw || !sw.options[option]) throw new Error(`no expression ${group}: ${option}`);
      ex[group] = { ...(ex[group] || {}), options: (ex[group] && ex[group].options) || {}, default: option };
      E.write(ch, 'expressions', ex);
      return say(`${group} defaults to ${option}`);
    }
    throw new Error('expressions: list, add or set-default');
  }
  throw new Error(`parts: unknown command "${sub}" (list, hands, redraw, relink, labels, label, paint, palette, paints, paths, path, key, keys, variant, variants, edited, revert, keep, rename, split, parent, move, scale, rotate, mirror, order, shapes, expressions)`);
}

// parent <part> <new parent> | parent <part> --clear: the part (and its
// subtree) under another part of its view (edits/parts.json "parents"). Its
// rest placement and pivot stay; it now moves with its new parent, and is
// drawn where it was (the build makes a draw rule for that).
function parentCmd(cfg, ch, charDir, pos, opt, say) {
  const [name, to] = [pos[2], pos[3]];
  if (!name || (!to && !opt.clear)) throw new Error(`parent <part> <new parent>, or parent <part> --clear (rigkit parts ${ch.name} list shows the tree)`);
  const p = findPart(cfg, ch, name);
  if (p.node.follows) throw new Error(`${name} is a draw rule's follow group (it plays ${p.node.follows}'s motion), not a part`);
  const key = p.node.name;
  const pe = PE.read(charDir);
  pe.parents = { ...(pe.parents || {}) };
  const was = Object.keys(pe.parents).find((k) => k === key || k === p.node.orig);
  if (was) delete pe.parents[was];
  // Where it is without this setting (draw.py's tree, with the other edits).
  const map = N.read(charDir);
  const raw = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
  const base = PE.apply(raw, charDir, () => {}, { ...pe, parts: pe.parts || {}, drawRules: Object.fromEntries(Object.entries(pe.drawRules || {}).filter(([k]) => k !== key)) });
  let home = null;
  for (const root of Object.values(base.views)) {
    const walk = (n, parent) => { if (n.kind !== 'part') return; if (n.name === p.node.orig) home = home || parent; n.children.forEach((c) => walk(c, n)); };
    walk(root, null);
  }
  // Up past any follow groups to the part it really sits in.
  const realOf = (n) => (n && n.follows ? n.follows : n && n.name);
  const homeName = home ? map[realOf(home)] || realOf(home) : null;
  const dropInside = () => { if (pe.drawRules && pe.drawRules[key] && pe.drawRules[key].inside) { pe.drawRules = { ...pe.drawRules }; delete pe.drawRules[key]; } };
  const back = () => {
    dropInside();
    const f = PE.write(charDir, pe);
    return say(`${key} is back under ${homeName || 'its draw.py parent'}${f ? `; saved to ${rel(f)}` : ' (no parts edits left)'}. rigkit build puts it in the app.`);
  };
  if (opt.clear) {
    if (!was) return say(`${key} wasn't moved (it's under ${homeName || 'nothing'}, as draw.py has it)`);
    return back();
  }
  const q = findPart(cfg, ch, to);
  if (q.node.follows) throw new Error(`${to} is a draw rule's follow group (it plays ${q.node.follows}'s motion): name ${q.node.follows} instead`);
  if (q.view !== p.view) throw new Error(`${to} is in the ${q.view} view and ${key} in the ${p.view} view: a part can only move within its view`);
  if (q.node.name === key) throw new Error(`${key} can't go under itself`);
  const holds = (a, b) => a.name === b.name || a.children.some((c) => holds(c, b));
  if (holds(p.node, q.node)) throw new Error(`${to} is inside ${key}: a part can't go under one of its own children`);
  if (!home) throw new Error(`${key} is the ${p.view} view's root`);
  if (q.node.name === homeName) { if (!was) return say(`${key} is already under ${to}`); return back(); }
  pe.parents[key] = q.node.name;
  dropInside();
  const f = PE.write(charDir, pe);
  const now = findPart(cfg, ch, key);
  const slot = now.parent && now.parent.follows ? `; drawn where it was (outside ${to}, in ${now.parent.name}, which plays ${to}'s motion)` : '';
  return say(`${key} is now a child of ${q.node.name} (was ${homeName}): its rest pose stays, and it moves with ${q.node.name}${slot}; saved to ${rel(f)}. rigkit build puts it in the app.`);
}

// ---- anim --------------------------------------------------------------------------------
const CH = { rot: 'rot', rotate: 'rot', x: 'x', y: 'y', sx: 'sx', sy: 'sy', opacity: 'opacity' };
const EASES = ['inout', 'in', 'out', 'linear', 'hold'];
const call = (v, o) => (typeof v === 'function' ? v(o) : v);
function stateTable(cfg, ch) {
  const setup = setupFor(cfg, ch);
  return { setup, table: call(setup.poses, ch.options) || {} };
}
// --at: a frame (30), a time (500ms, 0.5s) or a fraction (0.5t) -> t in 0..1
function tOf(v, frames) {
  const s = String(v);
  let t;
  if (/ms$/.test(s)) t = (parseFloat(s) / 1000) * 60 / frames;
  else if (/s$/.test(s)) t = parseFloat(s) * 60 / frames;
  else if (/t$/.test(s)) t = parseFloat(s);
  else t = parseFloat(s) / frames;
  if (!(t >= 0 && t <= 1)) throw new Error(`--at ${v} is outside the state (0..${frames} frames)`);
  return +t.toFixed(4);
}
const keysText = (v, frames) => (typeof v === 'number' ? `${+v.toFixed(3)} (held)` : v.map((k) => `${Math.round(k.t * frames)}f:${+k.v.toFixed(3)}${k.ease && k.ease !== 'inout' ? ` ${k.ease}` : ''}`).join('  '));

// Body parts by role ('forearm|L', 'head|'), per character, over all its views,
// with its saved limbs (edits/limbs.json): {name -> key} and {key -> [names]}.
function rolesOf(ch) {
  const M = require('./mocap'), rig = readRig(ch), byName = {}, byKey = {};
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(path.join(path.dirname(ch.rig), 'edits', 'limbs.json'), 'utf8')) || {}; } catch (e) { /* none */ }
  for (const [view, root] of Object.entries(rig.views || {})) {
    const list = [];
    const walk = (n, parent) => { if (n.kind === 'part') { list.push({ name: n.name, parent, pivot: n.pivot }); for (const c of n.children || []) walk(c, n.name); } };
    walk(root, null);
    const m = M.mapParts(list, { map: saved[view] || {} });
    for (const [name, r] of Object.entries(m)) {
      if (!r || !r.role) continue;
      const key = `${r.role}|${r.side || ''}`;
      byName[name] = { key, view };
      (byKey[key] = byKey[key] || []).push({ name, view });
    }
  }
  return { byName, byKey };
}

// One state of ch onto another character: parts with the same name first, then
// parts with the same role (its forearm onto their forearm, whatever each calls
// it). -> {character, state, parts, missing, replaced, version, byRole} or {character, skipped}.
// The shared animation file's format (.ezati): a newer one is refused with a note to update.
const EZATI_FORMAT = 1;
// The shared limb mapping's format (.ayish).
const AYISH_FORMAT = 1;
// The shared behavior's format (.modiri).
const MODIRI_FORMAT = 1;
const say0 = (opt, m) => { if (!opt.quiet) console.log(m); };
function carryState(cfg, ch, st, n, opts = {}) {
  const { setup, table } = stateTable(cfg, ch);
  const src = table[st];
  if (!src) return { character: n, skipped: `${ch.name} has no "${st}" state` };
  let R = null;
  const kindsOf = (c) => { try { const k = setupFor(cfg, c).viewKinds || {}; const VKc = require('./viewkinds'); return [...new Set(Object.keys(JSON.parse(fs.readFileSync(c.rig, 'utf8')).views || {}).map((v) => VKc.kindOf(v, k)))].sort().join(', '); } catch (e) { return ''; } };
  return placeState(cfg, n, { from: ch.name, state: st, src, view: (setup.states[st] || {}).view, kinds: kindsOf(ch), roleOf: (p) => { R = R || rolesOf(ch); return R.byName[p] || null; } }, { as: st, ...opts });
}

// A state onto character n, from another character or a shared animation
// file: from {from (who it came from), state, src {frames, loop, parts},
// view, kinds (the views it was made in, by kind), roleOf(part) -> {key, view}}.
function placeState(cfg, n, from, { as = from.state, only = null, scale = 1, replace = false } = {}) {
  const V = require('./versions'), root = cfg.root, src = from.src;
  const t = charOf(cfg, n);
  try {
    const tParts = new Set(Object.keys(require('./states').partsOf(readRig(t))));
    const tSetup = stateTable(cfg, t).setup, tEdits = E.read(t, 'poses');
    const exists = !!tSetup.states[as];
    if (exists && !replace) return { character: n, skipped: `has a "${as}" state already (--replace to overwrite its keys, or --as another name)` };
    let Rt = null; // the target's roles, worked out only when a name doesn't match
    const parts = {}, missing = [], byRole = {};
    for (const [p, chs] of Object.entries(src.parts || {})) {
      if (only && !only.has(p)) continue;
      let to = tParts.has(p) ? p : null;
      if (!to) {
        const mine = from.roleOf(p);
        Rt = Rt || rolesOf(t);
        const theirs = mine && (Rt.byKey[mine.key] || []).filter((x) => tParts.has(x.name) && !parts[x.name]);
        if (theirs && theirs.length) { to = (theirs.find((x) => x.view === mine.view) || theirs[0]).name; byRole[p] = to; }
      }
      if (!to) { missing.push(p); continue; }
      parts[to] = {};
      // A channel is a list of keys or one value held through the state.
      const sc = (v) => (typeof v === 'number' ? +(v * scale).toFixed(3) : v);
      for (const [c, keys] of Object.entries(chs)) parts[to][c] = (c === 'x' || c === 'y') && scale !== 1 ? (Array.isArray(keys) ? keys.map((k) => (k && typeof k === 'object' ? { ...k, v: sc(k.v) } : sc(k))) : sc(keys)) : keys;
    }
    if (!Object.keys(parts).length) return { character: n, skipped: `shares no parts with ${from.from}'s ${from.state}${missing.length ? ` (it has none of ${missing.join(', ')})` : ''}` };
    const before = V.save(root, t, { note: `before copying ${from.from}'s ${from.state}`, by: 'rigkit', auto: true });
    const poses = JSON.parse(JSON.stringify(tEdits));
    const view = from.view;
    poses[as] = { ...(poses[as] || {}), frames: src.frames, loop: !!src.loop, ...(view && !exists ? { view } : {}), parts: { ...((exists && poses[as] && poses[as].parts) || {}), ...parts } };
    E.write(t, 'poses', poses);
    // The views each is drawn in, by kind: a difference means only parts with the same names or roles moved.
    const VKc = require('./viewkinds');
    const tKinds = (() => { try { const k = setupFor(cfg, t).viewKinds || {}; return [...new Set(Object.keys(JSON.parse(fs.readFileSync(t.rig, 'utf8')).views || {}).map((v) => VKc.kindOf(v, k)))].sort().join(', '); } catch (e) { return ''; } })();
    const note = from.kinds != null && tKinds !== from.kinds ? `${n} is drawn in ${tKinds || 'other'} views and ${from.from} in ${from.kinds || 'other'}: only matching parts moved; check it in each view` : null;
    return { character: n, state: as, parts: Object.keys(parts), missing, replaced: exists, version: before && before.id, ...(Object.keys(byRole).length ? { byRole } : {}), ...(note ? { note } : {}) };
  } catch (e) { return { character: n, skipped: e.message }; }
}

// A character's animations as a shared file (.ezati): each state with every
// part's body role, so it goes on any character with the same body parts.
// names: a list of states, or 'all' (every state that moves). -> {names, data}
function ezatiPack(cfg, ch, names) {
  const { setup, table } = stateTable(cfg, ch);
  if (names === 'all') names = Object.keys(table).filter((n) => table[n] && Object.keys(table[n].parts || {}).length);
  for (const n of names) if (!table[n]) throw new Error(`no state "${n}" (rigkit anim ${ch.name} states)`);
  const R = rolesOf(ch), VKc = require('./viewkinds');
  let kinds = ''; try { const k = setupFor(cfg, ch).viewKinds || {}; kinds = [...new Set(Object.keys(readRig(ch).views || {}).map((v) => VKc.kindOf(v, k)))].sort().join(', '); } catch (e) { /* unknown */ }
  const files = [{ name: 'ezati.json', data: JSON.stringify({ ezati: EZATI_FORMAT, from: ch.name, kinds, states: names }, null, 2) + '\n' }];
  for (const n of names) {
    const src = table[n], roles = {};
    for (const pn of Object.keys(src.parts || {})) if (R.byName[pn]) roles[pn] = R.byName[pn];
    files.push({ name: `states/${n}.json`, data: JSON.stringify({ frames: src.frames, loop: !!src.loop, view: (setup.states[n] || {}).view || null, parts: src.parts || {}, roles }, null, 2) + '\n' });
  }
  return { names, data: require('./golzar').pack(files, { kind: 'ezati', name: `${ch.name} animations` }) };
}
// Puts a .ezati's animations on a character (by part name, then body role). -> [result per state]
function ezatiApply(cfg, chName, buf, { states = null, as = null, only = null, scale = 1, replace = false } = {}) {
  const pk = require('./golzar').entries(buf);
  if (pk.kind !== 'ezati') throw new Error(`this is a ${pk.kind === 'project' ? 'whole project (.barare)' : `.${pk.kind}`} file, not animations (.ezati)`);
  const get = (n) => { const f = pk.files.find((x) => x.name === n); return f ? JSON.parse(f.data.toString('utf8')) : null; };
  const man = get('ezati.json') || {};
  if (!man.ezati || man.ezati > EZATI_FORMAT) throw new Error(`animations from a newer rigkit (format ${man.ezati}): update rigkit`);
  const pick = states || man.states || [];
  if (as && pick.length !== 1) throw new Error('--as names one animation: pick it with --state');
  const results = [];
  for (const n of pick) {
    const st = get(`states/${n}.json`);
    if (!st) { results.push({ character: chName, skipped: `the file has no "${n}" (it has ${(man.states || []).join(', ')})` }); continue; }
    const to = as || n;
    if (!/^[\w-]+$/.test(to)) throw new Error('--as: letters, digits, - and _');
    results.push(placeState(cfg, chName, { from: man.from || 'the file', state: n, src: st, view: st.view, kinds: man.kinds != null ? man.kinds : null, roleOf: (pn) => (st.roles || {})[pn] || null }, { as: to, only, scale, replace }));
  }
  return results;
}

function animCmd(argv) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('anim'), 'anim');
  const cfg = project(opt);
  const ch = charOf(cfg, pos[0]);
  const sub = pos[1] || 'states';
  const say = (m) => { if (!opt.quiet) console.log(m); };
  const { setup, table } = stateTable(cfg, ch);
  const edits = E.read(ch, 'poses');
  const project0 = setupFor(cfg, ch, { edits: false }).states || {};
  if (sub === 'states') {
    let played = {}; try { played = Object.fromEntries(require('./states').resolve(readRig(ch), setup, ch.options || {}).states.map((s) => [s.name, s.view])); } catch (e) { /* listed as asked */ }
    const list = Object.keys(setup.states).map((n) => ({ name: n, frames: (table[n] || {}).frames, loop: !!(table[n] || {}).loop, view: played[n] || (setup.states[n] || {}).view || null, asks: played[n] && (setup.states[n] || {}).view && played[n] !== setup.states[n].view ? setup.states[n].view : undefined, edited: !!edits[n], new: !(n in project0) }));
    return out(list, opt.json, () => list.map((s) => `${s.name.padEnd(14)} ${String(s.frames).padStart(4)}f${s.loop ? ' loop' : '     '}${s.view ? ` ${s.view}` : ''}${s.new ? '  (new, from edits)' : s.edited ? '  (edited)' : ''}`).join('\n'));
  }
  const parts = new Set(Object.keys(require('./states').partsOf(readRig(ch))));
  if (sub === 'show') {
    const st = pos[2], e = table[st];
    if (!e) throw new Error(`no state "${st}" (rigkit anim ${ch.name} states)`);
    const mine = (edits[st] && edits[st].parts) || {};
    const o = { state: st, frames: e.frames, loop: !!e.loop, parts: e.parts };
    return out(o, opt.json, () => `${st}: ${e.frames} frames${e.loop ? ', loops' : ''}\n` + Object.entries(e.parts || {}).map(([p, chs]) => `  ${p}\n` + Object.entries(chs).map(([c, v]) => `    ${c.padEnd(8)}${keysText(v, e.frames)}${mine[p] && mine[p][c] !== undefined ? '   (edited)' : ''}`).join('\n')).join('\n'));
  }
  if (sub === 'key' || sub === 'unkey') {
    const [st, part] = pos.slice(2);
    const e = table[st];
    if (!e) throw new Error(`no state "${st}"`);
    if (!parts.has(part)) throw new Error(`${ch.name} has no part "${part}"`);
    const at = opt.at ?? opt.t;
    if (at === undefined || at === true) throw new Error('--at <frame | 500ms | 0.5s | 0.5t>');
    const t = tOf(at, e.frames);
    const poses = JSON.parse(JSON.stringify(edits));
    const pe = (poses[st] = poses[st] || {});
    pe.parts = pe.parts || {};
    const pp = (pe.parts[part] = pe.parts[part] || {});
    const keysOf = (c) => {
      const cur = pp[c] !== undefined ? pp[c] : ((e.parts || {})[part] || {})[c];
      if (cur === undefined) return [];
      return typeof cur === 'number' ? [{ t: 0, v: cur }, { t: 1, v: cur }] : cur.map((k) => ({ ...k }));
    };
    const vals = {};
    for (const [flag, c] of Object.entries(CH)) if (opt[flag] !== undefined) vals[c] = num(opt[flag], flag);
    if (opt.scale !== undefined) { vals.sx = num(opt.scale, 'scale'); vals.sy = vals.sx; }
    // A dynamic layer's key shapes: --shape open:0.8,smile:0.3 (how much of each shows, 0..1).
    if (opt.shape !== undefined) {
      for (const pair of String(opt.shape).split(',')) {
        const [k, v] = pair.split(/[:=]/);
        if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(k || '') || v === undefined) throw new Error('--shape <key>:<0..1>[,<key>:<0..1>] (rigkit parts <char> keys lists the key shapes)');
        const x = num(v, 'shape');
        if (x < 0 || x > 1) throw new Error(`--shape ${k}: 0 (the drawing) to 1 (all of the key shape)`);
        vals[`k:${k}`] = x;
      }
    }
    const near = (k) => Math.abs(k.t - t) < 0.5 / e.frames;
    if (sub === 'key') {
      if (!Object.keys(vals).length) throw new Error('key: give values (--rot, --x, --y, --sx, --sy, --scale, --opacity, --shape key:0..1)');
      if (opt.ease && !EASES.includes(opt.ease)) throw new Error(`--ease is one of ${EASES.join(', ')}`);
      for (const [c, v] of Object.entries(vals)) {
        const ks = keysOf(c).filter((k) => !near(k));
        ks.push({ t, v, ...(opt.ease && opt.ease !== 'inout' ? { ease: opt.ease } : {}) });
        ks.sort((a, b) => a.t - b.t);
        // A channel needs two keys to move: a lone key later than 0 moves from the
        // rest value at 0; a lone key at 0 holds to the end (later keys then
        // animate away from it), never a second key at 0.
        if (ks.length === 1) {
          if (ks[0].t < 0.5 / e.frames) ks.push({ t: 1, v });
          else ks.unshift({ t: 0, v: c === 'sx' || c === 'sy' || c === 'opacity' ? 1 : 0 }); // k:<key> rests at 0 (the drawing)
        }
        pp[c] = ks.length === 1 ? ks[0].v : ks;
      }
    } else {
      const chans = opt.channel ? String(opt.channel).split(',').map((c) => CH[c] || c) : Object.keys(pp).length ? Object.keys(pp) : Object.keys(((e.parts || {})[part]) || {});
      let n = 0;
      for (const c of chans) {
        const ks = keysOf(c), keep = ks.filter((k) => !near(k));
        n += ks.length - keep.length;
        // One key left of a channel the project doesn't animate: drop the channel (the part rests).
        const inProject = ((e.parts || {})[part] || {})[c] !== undefined;
        if (ks.length !== keep.length) pp[c] = keep.length > 1 ? keep : keep.length && inProject ? keep[0].v : undefined;
        if (pp[c] === undefined) delete pp[c];
      }
      if (!n) return say(`no key at ${at} on ${part} in ${st}`);
      if (!Object.keys(pp).length) delete pe.parts[part];
      if (!Object.keys(pe.parts).length) delete pe.parts;
      if (!Object.keys(pe).length) delete poses[st];
    }
    E.write(ch, 'poses', poses);
    return say(`${sub === 'key' ? 'keyed' : 'removed the key of'} ${part} in ${st} at ${Math.round(t * e.frames)}f${sub === 'key' ? ` (${Object.entries(vals).map(([c, v]) => `${c} ${v}`).join(', ')})` : ''}; saved to ${rel(path.join(E.dirOf(ch), 'poses.json'))}`);
  }
  // The studio's Properties panel (editor/props.js, the same rules): set a value
  // (a key at --at if the channel is keyed, else held; --autokey keys a held one),
  // the stopwatch (on: one key at --at; off: hold the value at --at), and reset
  // (drop the edits, back to the project's pose).
  if (sub === 'set' || sub === 'stopwatch' || sub === 'reset' || sub === 'ease') {
    const PR = require('../../editor/props');
    const [st, part] = pos.slice(2);
    const e = table[st];
    if (!e) throw new Error(`no state "${st}" (rigkit anim ${ch.name} states)`);
    if (!parts.has(part)) throw new Error(`${ch.name} has no part "${part}"`);
    const at = opt.at ?? opt.t;
    const t = at === undefined || at === true ? null : tOf(at, e.frames);
    const poses = JSON.parse(JSON.stringify(edits));
    const pe = (poses[st] = poses[st] || {});
    pe.parts = pe.parts || {};
    const pp = (pe.parts[part] = pe.parts[part] || {});
    const curOf = (c) => (pp[c] !== undefined ? pp[c] : ((e.parts || {})[part] || {})[c]);
    const chansOf = (spec) => String(spec).split(',').flatMap((x) => { const p = PR.PROPS.find((q) => q.id === x.toLowerCase()); const c = CH[x] || x; if (p) return p.chans; if (PR.CHANNELS.includes(c)) return [c]; throw new Error(`"${x}": a property (position, scale, rotation, opacity) or a channel (rot, x, y, sx, sy, opacity)`); });
    const tidy = () => { if (!Object.keys(pp).length) delete pe.parts[part]; if (pe.parts && !Object.keys(pe.parts).length) delete pe.parts; if (!Object.keys(pe).length) delete poses[st]; };
    const where = rel(path.join(E.dirOf(ch), 'poses.json'));
    const fr = (x) => `${Math.round(x * e.frames)}f`;
    if (sub === 'set') {
      const vals = {};
      for (const [flag, c] of Object.entries(CH)) if (opt[flag] !== undefined) vals[c] = num(opt[flag], flag);
      if (opt.scale !== undefined) { vals.sx = num(opt.scale, 'scale'); vals.sy = vals.sx; }
      if (!Object.keys(vals).length) throw new Error('set: give values (--rot, --x, --y, --sx, --sy, --scale, --opacity)');
      if (opt.autokey && t === null) throw new Error('--autokey keys at --at <frame>');
      const said = [];
      for (const [c, v] of Object.entries(vals)) {
        const cur = curOf(c);
        // No --at on an animated channel: one held value in place of the track
        // (the keys it had are listed, to put back with anim key).
        if (PR.keyed(cur) && t === null) {
          pp[c] = v;
          said.push(`${c} ${v} (held; replaced ${cur.length} key${cur.length > 1 ? 's' : ''}: ${cur.map((k) => `${fr(k.t)} ${k.v}`).join(', ')})`);
          continue;
        }
        pp[c] = PR.setValue(cur, { t: t ?? 0, v, frames: e.frames, autokey: !!opt.autokey });
        said.push(PR.keyed(pp[c]) ? `${c} ${v} keyed at ${fr(t)}` : `${c} ${v} (held)`);
      }
      E.write(ch, 'poses', poses);
      return say(`${part} in ${st}: ${said.join(', ')}; saved to ${where}`);
    }
    // ease <state> <part> <prop|chan> <easy|easeIn|easeOut|linear|hold> --at T | --all:
    // After Effects' keyframe assistants on the keys there (editor/props.js easeKeys).
    if (sub === 'ease') {
      const which = pos[4], mode = { 'easy-ease': 'easy', 'ease-in': 'easeIn', 'ease-out': 'easeOut', easein: 'easeIn', easeout: 'easeOut' }[String(pos[5]).toLowerCase()] || pos[5];
      if (!which || !PR.ASSISTS.includes(mode)) throw new Error('ease <state> <part> <position|scale|rotation|opacity|channel> <easy|easeIn|easeOut|linear|hold> (--at T | --all)');
      if (t === null && !opt.all) throw new Error('ease: which keys? --at <frame> (the key there) or --all');
      const said = [];
      for (const c of chansOf(which)) {
        const cur = curOf(c);
        if (!PR.keyed(cur)) { said.push(`${c} isn't animated`); continue; }
        const idx = cur.map((k, i) => i).filter((i) => opt.all || Math.abs(cur[i].t - t) < 0.5 / e.frames);
        if (!idx.length) { said.push(`${c} has no key at ${fr(t)}`); continue; }
        pp[c] = PR.easeKeys(cur, idx, mode);
        said.push(`${c}: ${pp[c].map((k, i) => `${fr(k.t)}${i < pp[c].length - 1 ? ` ${k.ease || 'inout'}` : ''}`).join(' → ')}`);
      }
      if (!said.some((x) => x.includes(': '))) throw new Error(`${part} in ${st}: ${said.join(', ')}`);
      E.write(ch, 'poses', poses);
      return say(`${part} in ${st}, ${mode}: ${said.join('; ')}; saved to ${where}`);
    }
    if (sub === 'stopwatch') {
      const which = pos[4], mode = pos[5];
      if (!which || !['on', 'off'].includes(mode)) throw new Error('stopwatch <state> <part> <position|scale|rotation|opacity|channel> on|off [--at T] [--yes]');
      const said = [];
      for (const c of chansOf(which)) {
        const cur = curOf(c);
        if (mode === 'off' && !PR.keyed(cur)) { said.push(`${c} wasn't animated`); continue; }
        if (mode === 'on' && PR.keyed(cur)) { said.push(`${c} is animated already`); continue; }
        const r = PR.stopwatch(cur, mode === 'on', { t: t ?? 0, frames: e.frames, chan: c });
        if (r.removed > 1 && !opt.yes) throw new Error(`${part} ${c} has ${r.removed} keys: turning its stopwatch off deletes them (holding ${r.value}${t === null ? ' from frame 0' : ` from ${fr(t)}`}); add --yes`);
        pp[c] = r.value;
        said.push(mode === 'on' ? `${c} keyed at ${fr(t ?? 0)} (${r.value[0].v})` : `${c} held at ${r.value} (${r.removed} key${r.removed > 1 ? 's' : ''} removed)`);
      }
      tidy();
      E.write(ch, 'poses', poses);
      return say(`${part} in ${st}: ${said.join(', ')}; saved to ${where}`);
    }
    const spec = opt.channel || opt.property || pos[4];
    const chans = spec ? chansOf(spec) : Object.keys(pp);
    const gone = chans.filter((c) => pp[c] !== undefined);
    for (const c of gone) delete pp[c];
    tidy();
    if (!gone.length) return say(`${part} in ${st} has no edits${spec ? ' there' : ''}`);
    E.write(ch, 'poses', poses);
    return say(`${part} in ${st}: ${gone.join(', ')} back to the project's pose; saved to ${where}`);
  }
  // The timing table (part, channel, segment, start, duration, from, to, easing), read and edited.
  if (sub === 'timing' || sub === 'timing-set') {
    const T = require('./timing');
    const st = pos[2], e = table[st];
    if (!e) throw new Error(`no state "${st}" (rigkit anim ${ch.name} states)`);
    if (sub === 'timing') {
      let rows = T.table(e);
      if (opt.part) rows = rows.filter((r) => r.part === opt.part);
      const mine = (edits[st] && edits[st].parts) || {};
      rows = rows.map((r) => ({ ...r, edited: !!(mine[r.part] && mine[r.part][r.channel] !== undefined) }));
      return out({ state: st, frames: e.frames, loop: !!e.loop, rows }, opt.json, () => `${st}: ${e.frames} frames (60 fps)${e.loop ? ', loops' : ''}\n` + ['part', 'channel', 'seg', 'start', 'dur', 'from', 'to', 'easing'].map((h, i) => h.padEnd([12, 8, 4, 6, 6, 9, 9, 8][i])).join('') + '\n' + rows.map((r) => [r.part, r.channel, String(r.segment), String(r.start), String(r.duration), String(r.from), String(r.to), r.easing + (r.edited ? ' *' : '')].map((x, i) => x.padEnd([12, 8, 4, 6, 6, 9, 9, 8][i])).join('')).join('\n') + '\n(* edited; segments count from 1; rigkit anim <char> timing-set changes one)');
    }
    const [part, channel, seg] = pos.slice(3);
    const c = CH[channel] || channel;
    if (!parts.has(part)) throw new Error(`${ch.name} has no part "${part}"`);
    const cur = ((e.parts || {})[part] || {})[c];
    if (cur === undefined) throw new Error(`${part} has no ${c} channel in ${st} (key it first: rigkit anim ${ch.name} key ${st} ${part} --at 0 --${c} <value>)`);
    const change = {};
    if (opt.start !== undefined) change.start = T.frames(opt.start);
    if (opt.duration !== undefined) change.duration = T.frames(opt.duration);
    if (opt.ease !== undefined || opt.easing !== undefined) change.easing = opt.ease || opt.easing;
    if (opt.from !== undefined) change.from = num(opt.from, 'from');
    if (opt.to !== undefined) change.to = num(opt.to, 'to');
    if (!Object.keys(change).length) throw new Error('timing-set: give --start, --duration (frames, 500ms, 0.5s), --ease, --from or --to');
    const keys = T.edit(cur, typeof cur === 'number' ? 1 : num(seg, 'segment'), change, e.frames);
    const poses = JSON.parse(JSON.stringify(edits));
    const pe = (poses[st] = poses[st] || {});
    pe.parts = pe.parts || {};
    (pe.parts[part] = pe.parts[part] || {})[c] = keys;
    E.write(ch, 'poses', poses);
    return say(`${part} ${c} segment ${typeof cur === 'number' ? 1 : seg} in ${st}: ${Object.entries(change).map(([k, v]) => `${k} ${typeof v === 'number' ? +v.toFixed(2) : v}`).join(', ')}; saved to ${rel(path.join(E.dirOf(ch), 'poses.json'))}`);
  }
  // Timing from a reference clip: track a point, split its motion into moves, fit easings.
  if (sub === 'from-clip') {
    const C = require('./clip');
    const file = pos[2];
    if (!file || file === true || !fs.existsSync(file)) throw new Error('from-clip <video> --point x,y [--pivot x,y] (the video file to read)');
    if (!opt.point || opt.point === true) throw new Error('--point x,y: the spot to follow, in the video\'s pixels (or fractions: 0.5,0.4)');
    const want = opt.channel && opt.channel !== true ? CH[opt.channel] || opt.channel : 'auto';
    if (!['auto', 'rot', 'x', 'y'].includes(want)) throw new Error('--channel rot, x or y');
    if (want === 'rot' && (!opt.pivot || opt.pivot === true)) throw new Error('--channel rot needs --pivot x,y (the joint the point turns about)');
    const fps = opt.fps !== undefined ? num(opt.fps, 'fps') : 30;
    const ex = C.extract(file, { fps, width: opt.width !== undefined ? num(opt.width, 'width') : 320, from: opt.from !== undefined ? num(opt.from, 'from') : undefined, to: opt.to !== undefined ? num(opt.to, 'to') : undefined });
    const pt = C.point(opt.point, ex.info.width, ex.info.height);
    const pivot = opt.pivot && opt.pivot !== true ? C.point(opt.pivot, ex.info.width, ex.info.height, 'pivot') : null;
    const a = C.analyse(ex, { point: pt, pivot, channel: want });
    const scale = opt.scale !== undefined ? num(opt.scale, 'scale') : 1;
    const part = opt.part && opt.part !== true ? opt.part : '';
    let base = opt.base !== undefined ? num(opt.base, 'base') : null;
    const res = { clip: { file: path.basename(file), fps, frames: ex.frames.length, seconds: +(ex.frames.length / fps).toFixed(2), width: ex.info.width, height: ex.info.height }, channel: a.channel, tracking: a.quality, moves: a.segs.length };
    const lost = a.quality.worstError > 25;
    if (opt.apply) {
      const st = opt.state;
      const e = table[st];
      if (!e) throw new Error(`--apply needs --state <state> (rigkit anim ${ch.name} states)`);
      if (!parts.has(part)) throw new Error(`--apply needs --part <part> (${ch.name} has no part "${part}")`);
      if (lost && !opt.force) throw new Error(`the tracking looks lost (worst match error ${a.quality.worstError} at clip frame ${a.quality.worstFrame}): pick a sharper --point, or --force`);
      const cur = ((e.parts || {})[part] || {})[a.channel];
      if (base === null) base = typeof cur === 'number' ? cur : Array.isArray(cur) && cur.length ? cur[0].v : 0;
      const keys = C.keysOf(a.segs, fps, a.values, e.frames, { scale, base });
      const poses = JSON.parse(JSON.stringify(edits));
      const pe = (poses[st] = poses[st] || {});
      pe.parts = pe.parts || {};
      (pe.parts[part] = pe.parts[part] || {})[a.channel] = keys;
      E.write(ch, 'poses', poses);
      res.applied = { state: st, part, channel: a.channel, keys };
      const clip60 = Math.round((ex.frames.length / fps) * 60);
      if (clip60 > e.frames) res.note = `the clip is ${clip60} frames at 60 fps and ${st} is ${e.frames}: the motion after frame ${e.frames} was cut (--from/--to pick a part of the clip)`;
    }
    res.rows = C.rows(a.segs, fps, a.values, { scale, base: base || 0, part, channel: a.channel });
    if (lost) res.warning = `the tracking may have lost the point around clip frame ${a.quality.worstFrame} (match error ${a.quality.worstError}): check with a sharper --point`;
    return out(res, opt.json, () => [
      `${res.clip.file}: ${res.clip.frames} frames at ${fps} fps (${res.clip.seconds}s), ${a.channel}${pivot ? ' about the pivot (degrees)' : scale !== 1 ? ` x${scale}` : ' (video pixels)'}; ${a.segs.length} move${a.segs.length === 1 ? '' : 's'}`,
      ...res.rows.map((r) => `  ${r.segment}. frames ${r.start}-${r.start + r.duration} (60 fps): ${r.from} -> ${r.to}, ${r.easing}${r.overshoot ? `, overshoots ${Math.round(r.overshoot * 100)}% at ${r.peak.frame}` : ''}${r.spring ? `, springs (${r.spring.oscillations} swings, damping ${r.spring.damping})` : ''}  [fit ${r.fitError}]`),
      ...(res.warning ? [`warning: ${res.warning}`] : []),
      ...(res.applied ? [`keyed ${part} ${a.channel} in ${res.applied.state} (${res.applied.keys.length} keys); saved to ${rel(path.join(E.dirOf(ch), 'poses.json'))}`] : ['(--apply --state S --part P writes these as keys)']),
      ...(res.note ? [`note: ${res.note}`] : []),
    ].join('\n'));
  }
  // Motion capture (BVH; FBX, glTF or DAE through the user's Blender) onto a side
  // view, or a front view (--view front: sideways moves like a wave show).
  // Which body part of a person (or a clip's skeleton) moves each part, per
  // view: worked out from the parts' names, changed here, kept for every later
  // capture and clip (edits/limbs.json).
  if (sub === 'limbs') {
    const M = require('./mocap');
    const rig = readRig(ch);
    const vnames = Object.keys(rig.views);
    const view = opt.view && opt.view !== true ? opt.view : vnames.find((v) => /front/i.test(v)) || vnames[0];
    if (!rig.views[view]) throw new Error(`${ch.name} has no view "${view}" (${vnames.join(', ')})`);
    const file = path.join(path.dirname(ch.rig), 'edits', 'limbs.json');
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const list = [];
    const walk = (n, parent) => { if (n.kind === 'part') { list.push({ name: n.name, parent, pivot: n.pivot }); for (const c of n.children || []) walk(c, n.name); } };
    walk(rig.views[view], null);
    const name = (r) => (r ? `${r.role}${r.side ? ` ${r.side}` : ''}` : '');
    // A limb mapping as a shared file (.ayish): the choices made here, by view,
    // for a character built the same way (same part names, same kinds of view).
    const VKl = require('./viewkinds');
    const kindOfView = (c, v) => { try { return VKl.kindOf(v, setupFor(cfg, c).viewKinds || {}); } catch (e) { return v; } };
    if (pos[2] === 'export') {
      const views = opt.view && opt.view !== true ? [view] : Object.keys(saved).filter((v) => rig.views[v]);
      if (!views.length) throw new Error(`${ch.name} has no limb choices saved: the automatic mapping needs no file (set some with rigkit anim ${ch.name} limbs <part> <limb>)`);
      const body = { ayish: AYISH_FORMAT, from: ch.name, views: {} };
      for (const v of views) {
        const l = []; const w = (n, parent) => { if (n.kind === 'part') { l.push({ name: n.name, parent, pivot: n.pivot }); for (const c of n.children || []) w(c, n.name); } }; w(rig.views[v], null);
        const eff = M.mapParts(l, { map: saved[v] || {} });
        body.views[v] = { kind: kindOfView(ch, v), saved: saved[v] || {}, follows: Object.fromEntries(l.map((p) => [p.name, name(eff[p.name])]).filter(([, r]) => r)) };
      }
      const outFile = path.resolve(String(opt.out || `${ch.name}-limbs.ayish`));
      fs.writeFileSync(outFile, require('./golzar').pack([{ name: 'ayish.json', data: JSON.stringify(body, null, 2) + '\n' }], { kind: 'ayish', name: `${ch.name} limbs` }));
      return say(`${ch.name}'s limb choices (${views.join(', ')}) saved to ${rel(outFile)}; rigkit anim <character> limbs import ${path.basename(outFile)} uses them on another character`);
    }
    if (pos[2] === 'import') {
      const f = pos[3];
      if (!f || f === true || !fs.existsSync(f)) throw new Error('limbs import <file.ayish> [--replace]');
      const pk = require('./golzar').entries(fs.readFileSync(f));
      if (pk.kind !== 'ayish') throw new Error(`this is a ${pk.kind === 'project' ? 'whole project (.barare)' : `.${pk.kind}`} file, not a limb mapping (.ayish)`);
      const e0 = pk.files.find((x) => x.name === 'ayish.json'), body = e0 ? JSON.parse(e0.data.toString('utf8')) : {};
      if (!body.ayish || body.ayish > AYISH_FORMAT) throw new Error(`a limb mapping from a newer rigkit (format ${body.ayish}): update rigkit`);
      const res = [];
      for (const [v0, m] of Object.entries(body.views || {})) {
        // The same view by name, else one of the same kind (front, side…).
        const v = rig.views[v0] ? v0 : vnames.find((x) => kindOfView(ch, x) === m.kind);
        if (!v) { res.push({ from: v0, skipped: `${ch.name} has no ${m.kind || v0} view` }); continue; }
        const l = []; const w = (n, parent) => { if (n.kind === 'part') { l.push(n.name); for (const c of n.children || []) w(c, n.name); } }; w(rig.views[v], null);
        const have = new Set(l), set = {}, unknown = [];
        for (const [part, role] of Object.entries(m.saved || {})) (have.has(part) ? (set[part] = role) : unknown.push(part));
        saved[v] = { ...(opt.replace ? {} : saved[v] || {}), ...set };
        if (!Object.keys(saved[v]).length) delete saved[v];
        res.push({ from: v0, view: v, set: Object.keys(set), unknown });
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(saved, null, 2) + '\n');
      return out({ from: body.from, views: res }, opt.json, () => res.map((r) => (r.skipped ? `${r.from}: skipped, ${r.skipped}` : `${r.view}${r.view !== r.from ? ` (from ${r.from})` : ''}: ${r.set.length} part${r.set.length === 1 ? '' : 's'} set${r.unknown.length ? `; ${ch.name} has no ${r.unknown.join(', ')}` : ''}`)).join('\n'));
    }
    const keep = () => { if (saved[view] && !Object.keys(saved[view]).length) delete saved[view]; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(saved, null, 2) + '\n'); };
    if (pos[2] === 'setup') { // the whole view at once
      if (!pos[3] || pos[3] === true) throw new Error(`limbs setup <${M.SETUPS.join('|')}> [--view v]`);
      saved[view] = M.setupLimbs(list, String(pos[3]), saved[view] || {});
      keep();
    } else if (pos[2] && pos[2] !== true && /^whole /.test(String(pos[3] || ''))) { // a limb, from its top part down
      if (!list.some((p) => p.name === pos[2])) throw new Error(`${view} has no part "${pos[2]}" (rigkit anim ${ch.name} limbs --view ${view} lists them)`);
      saved[view] = { ...(saved[view] || {}), ...M.wholeLimb(list, pos[2], String(pos[3])) };
      keep();
    } else if (pos[2] && pos[2] !== true) {
      const part = pos[2], to = pos[3] === undefined || pos[3] === true ? null : String(pos[3]);
      if (!list.some((p) => p.name === part)) throw new Error(`${view} has no part "${part}" (rigkit anim ${ch.name} limbs --view ${view} lists them)`);
      if (to === null) throw new Error(`limbs ${part} <${M.LIMBS.concat(M.WHOLE).join('|')}|none|auto>`);
      const v = (saved[view] = saved[view] || {});
      if (to === 'auto') delete v[part];
      else if (to === 'none') v[part] = '';
      else if (M.roleOf(to)) v[part] = name(M.roleOf(to));
      else throw new Error(`"${to}": one of ${M.LIMBS.join(', ')}, none or auto`);
      keep();
    }
    const auto = M.mapParts(list, {});
    const mine = M.mapParts(list, { map: saved[view] || {} });
    const rows = list.map((p) => ({ part: p.name, auto: name(auto[p.name]), saved: (saved[view] || {})[p.name], follows: name(mine[p.name]), parent: p.parent, chain: M.chainOf(list, p.name) }));
    return out({ view, views: vnames, limbs: M.LIMBS, whole: M.WHOLE, setups: M.SETUPS, rows }, opt.json, () => `${ch.name} ${view}: which part of a person moves each part (captures and clips)\n` + rows.map((r) => `  ${r.part.padEnd(14)}${(r.follows || '- (keeps its own motion)').padEnd(26)}${r.saved !== undefined ? '(set; auto: ' + (r.auto || 'none') + ')' : ''}`).join('\n') + `\nchange: rigkit anim ${ch.name} limbs <part> <${M.LIMBS.slice(0, 4).join('|')}|...|none|auto> --view ${view}`);
  }
  if (sub === 'from-mocap') {
    const M = require('./mocap');
    if (!pos[2] || pos[2] === true) throw new Error('from-mocap <clip> [--state S] [--view side|front|auto] [--drawn side|front] [--from s --to s | --cycle] [--facing right|left] [--map \'{"part":"Joint"}\'] [--no-face] [--no-body] [--no-reach] [--apply]; clip: a .bvh/.fbx file, a video of a person (tracked first, as rigkit capture: --crop x,y,w,h), a take captured in the studio or by rigkit capture (.pose.json: body and face), a Stick Nodes .nodemc/.stknds/.nodes, a library clip (rigkit mocap list) or a CMU id (rigkit mocap search <words>)');
    const { file, clip: libClip } = require('./mocaplib').resolve(pos[2], cfg.root, { say: (m) => console.error(m) });
    const rig = readRig(ch);
    const st = opt.state && opt.state !== true ? opt.state : null;
    const e = st ? table[st] : null;
    if (st && !e) throw new Error(`no state "${st}" (rigkit anim ${ch.name} states; new-state makes one)`);
    // Views by what they show: a clip goes on a profile (side kind) or a
    // face-on view (front, three-quarter, back); --view takes a view or a kind.
    const VK = require('./viewkinds');
    const vnames = Object.keys(rig.views);
    const kindOf = (v) => VK.kindOf(v, setup.viewKinds || {});
    const ofKind = (...ks) => { for (const k of ks) { const v = vnames.find((x) => kindOf(x) === k); if (v) return v; } return null; };
    const played = (() => { if (!st) return null; try { const s = require('./states').resolve(rig, setup, ch.options || {}).states.find((x) => x.name === st); return s && s.view; } catch (err) { return null; } })();
    let view = opt.view && opt.view !== true ? opt.view : played || (st && (setup.states[st] || {}).view) || ofKind('side', 'quarter', 'front') || vnames[0];
    const auto = view === 'auto';
    if (!auto && !rig.views[view] && VK.KINDS.includes(view)) view = ofKind(view) || view;
    if (!auto && !rig.views[view]) throw new Error(`${ch.name} has no view "${view}" (${vnames.join(', ')}, or auto)`);
    let map = {};
    if (opt.map && opt.map !== true) { const src = fs.existsSync(opt.map) ? fs.readFileSync(opt.map, 'utf8') : opt.map; try { map = JSON.parse(src); } catch (err) { throw new Error('--map: JSON like {"sLegN":"LeftUpLeg"} (or a file with it); "" leaves a part alone'); } }
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'rigkit-mocap-'));
    let bvh;
    // Stick Nodes: --drawn front for a figure drawn face on (default side); --clip, --figure pick one.
    const stickOpts = { drawn: opt.drawn === 'front' ? 'front' : 'side', clip: opt.clip !== undefined && opt.clip !== true ? +opt.clip : null, figure: opt.figure !== undefined && opt.figure !== true ? +opt.figure : null };
    try {
      // A video: tracked first (rigkit capture), the take then read like any clip.
      if (require('./videotrack').VIDEO.test(file)) {
        const takeFile = path.join(tmp, 'video.pose.json');
        const cap = ['capture', file, '--out', takeFile, ...(opt.crop && opt.crop !== true ? ['--crop', String(opt.crop)] : []), ...(opt['no-face'] ? ['--no-face'] : [])];
        const rc = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'bin', 'rigkit.js'), ...cap], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
        if (rc.status !== 0) throw new Error((rc.stderr || '').trim().split('\n').pop().replace(/^rigkit: /, '') || 'capture failed');
        bvh = M.load(takeFile, tmp, stickOpts);
      } else bvh = M.load(file, tmp, stickOpts);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    // --view auto: side for motion forward and back, front for motion sideways.
    let detected = null;
    // A take with no body in it (a face close up): only the face is keyed, on the view played.
    const faceOnly = bvh.take && !bvh.take.body;
    if (faceOnly && auto) view = played || (st && (setup.states[st] || {}).view) || ofKind('front', 'quarter', 'side') || vnames[0];
    if (auto && !faceOnly) {
      detected = M.detectView(bvh, { from: opt.from !== undefined ? num(opt.from, 'from') : null, to: opt.to !== undefined ? num(opt.to, 'to') : null });
      view = (detected.view === 'front' ? ofKind('front', 'quarter', 'back', 'side') : ofKind('side', 'quarter', 'front')) || vnames[0];
    }
    const list = [];
    const walk = (n, parent) => { if (n.kind === 'part') { list.push({ name: n.name, parent, pivot: n.pivot }); for (const c of n.children || []) walk(c, n.name); } };
    walk(rig.views[view], null);
    // The limbs set for this view (rigkit anim <char> limbs) come under --map.
    { const lf = path.join(path.dirname(ch.rig), 'edits', 'limbs.json'); if (fs.existsSync(lf)) { const saved = (JSON.parse(fs.readFileSync(lf, 'utf8')) || {})[view] || {}; map = { ...saved, ...map }; } }
    // A looping Stick Nodes clip plays its last frame into its first: close the loop.
    // Loops: the state's setting, else the library clip's (a kick plays once), else yes.
    // A captured take is a performance, played once (forcing it to loop bends every frame toward its first); --loop makes it loop.
    const loops = opt['no-loop'] ? false : opt.loop ? true : bvh.take ? false : e ? !!e.loop : libClip && libClip.loop !== undefined ? !!libClip.loop : true;
    if (bvh.stick && loops && !opt.cycle && bvh.frames > 2) { bvh.positions.push(bvh.positions[0]); bvh.frames++; }
    const r = faceOnly ? (() => {
      const secs = bvh.take.seconds;
      const f0 = opt.from !== undefined ? Math.max(0, num(opt.from, 'from')) : 0, f1 = opt.to !== undefined ? Math.min(secs, num(opt.to, 'to')) : secs;
      if (f1 <= f0) throw new Error('--from/--to: an empty span');
      return { map: {}, keys: {}, frames: Math.max(2, Math.round((f1 - f0) * 60)), seconds: +(f1 - f0).toFixed(3), span: [f0, f1], travel: null, scale: null, notes: [] };
    })() : M.retarget(bvh, list, {
      facing: opt.facing === 'left' ? 'left' : 'right', map,
      from: opt.from !== undefined ? num(opt.from, 'from') : null, to: opt.to !== undefined ? num(opt.to, 'to') : null,
      cycle: !!opt.cycle, frames: opt.frames !== undefined ? Math.round(num(opt.frames, 'frames')) : null,
      loop: loops,
      front: kindOf(view) !== 'side', // face-on and three-quarter views take the front projection
    });
    const res = { clip: { file: libClip ? `${libClip.id} (${libClip.source})` : path.basename(file), joints: bvh.joints.filter((j) => !j.end).length, frames: bvh.frames, fps: Math.round(1 / bvh.frameTime), seconds: +(bvh.frames * bvh.frameTime).toFixed(2) }, view, span: r.span, frames: r.frames, map: r.map, travel: r.travel, scale: r.scale, notes: r.notes };
    if (detected) { res.detected = detected; r.notes.unshift(`the ${view} view, picked because ${detected.why}`); }
    res.loop = loops;
    const facing = opt.facing === 'left' ? 'left' : 'right', sideView = kindOf(view) === 'side';
    // A captured take: a foot the person stood on stays put.
    if (bvh.take && bvh.take.body && !faceOnly && !opt['no-plant']) {
      const jr = M.bvhRoles(bvh), legs = {};
      for (const s of ['L', 'R']) { const a = jr['shin' + s] === undefined ? null : M.tipOf(bvh, jr, jr['shin' + s], 'shin', s); if (jr['thigh' + s] !== undefined && a != null) legs[s] = [jr['thigh' + s], jr['shin' + s], a]; }
      const pr = require('./plant').plant(r.keys, { positions: bvh.positions, fps: bvh.take.fps, legs, span: r.span, frames: r.frames, roles: M.mapParts(list, { facing, map }), root: rig.views[view], loop: loops, travel: r.travel || 0, dir: facing === 'left' ? -1 : 1 });
      r.notes.push(...pr.notes);
      if (Object.keys(pr.planted).length) res.planted = pr.planted;
    }
    // Where the person touched their head or body or brought their hands
    // together, the character's hands go there too.
    if (bvh.take && bvh.take.body && !faceOnly && !opt['no-reach']) {
      const rr = require('./reach').reach(r.keys, { take: bvh.take, span: r.span, frames: r.frames, roles: M.mapParts(list, { facing, map }), root: rig.views[view], side: sideView, facing });
      r.notes.push(...rr.notes);
      if (Object.keys(rr.contacts).length) res.touches = rr.contacts;
    }
    // A captured take's face: the character's expressions over the same span.
    if (bvh.take && !opt['no-face']) {
      const fk = require('./posetake').faceKeys(bvh.take, setup.switches || {}, r.span);
      if (Object.keys(fk.keys).length) res.switches = fk.keys;
      res.face = fk.used;
      // Dynamic layers whose key shapes a face can show (open, smile...): smoothly.
      const sk = require('./posetake').shapeKeys(bvh.take, require('./ops').keyList(cfg, ch).filter((k) => k.works).map((k) => ({ part: k.part, key: k.key })), r.span);
      for (const [part, chans] of Object.entries(sk.keys)) r.keys[part] = { ...(r.keys[part] || {}), ...chans };
      if (Object.keys(sk.used).length) res.shapes = sk.used;
      // A dynamic layer that is one option of an expression group (a mouth that
      // lip syncs among other mouths): the group shows it throughout, as the
      // key shapes do the moving.
      for (const part of Object.keys(sk.used)) {
        for (const [group, g] of Object.entries(setup.switches || {})) {
          const opt = Object.entries((g && g.options) || {}).find(([, ps]) => ps.includes(part));
          if (!opt) continue;
          res.switches = { ...(res.switches || {}), [group]: [{ t: 0, v: opt[0] }] };
          res.face = { ...(res.face || {}), [group]: { [opt[0]]: 'held: its key shapes move' } };
        }
      }
      // --no-body (lip sync): only the face: key shapes and expressions.
      if (opt['no-body']) {
        for (const [part, chans] of Object.entries(r.keys)) { for (const c of Object.keys(chans)) if (!c.startsWith('k:')) delete chans[c]; if (!Object.keys(chans).length) delete r.keys[part]; }
        delete r.travel;
        for (let i = r.notes.length - 1; i >= 0; i--) if (!/face|expression|key shape/.test(r.notes[i])) r.notes.splice(i, 1);
        r.notes.push('only the face is used (--no-body): the body keeps its own motion');
      }
      // What the camera didn't see is said once (not as joints the rig lacks).
      if (bvh.take.missing && bvh.take.missing.length) for (let i = r.notes.length - 1; i >= 0; i--) if (/^no joint for|^no thigh with/.test(r.notes[i])) r.notes.splice(i, 1);
      r.notes.push(...bvh.take.notes, ...fk.notes);
    }
    if (opt.keys) res.keys = r.keys; // the keys themselves (the studio previews them before saving)
    if (bvh.stick) { res.stick = bvh.stick; r.notes.unshift(...bvh.stick.notes, `${bvh.stick.format || 'Stick Nodes'} ${bvh.stick.drawn}-drawn figure facing ${bvh.stick.facing}; body nodes: spine ${bvh.stick.body.spine.join(',')}, head ${bvh.stick.body.head.join(',') || '(none)'}, legs ${bvh.stick.body.legL.join(',')} / ${bvh.stick.body.legR.join(',')}, arms ${bvh.stick.body.armL.join(',')} / ${bvh.stick.body.armR.join(',')}`); }
    if (opt.apply) {
      if (!st) throw new Error('--apply needs --state <state>');
      const poses = JSON.parse(JSON.stringify(edits));
      const pe = (poses[st] = poses[st] || {});
      pe.frames = r.frames;
      pe.parts = pe.parts || {};
      for (const [part, chans] of Object.entries(r.keys)) pe.parts[part] = { ...(pe.parts[part] || {}), ...chans };
      if (r.travel != null) pe.ground = r.travel;
      if (res.switches) pe.switches = { ...(pe.switches || {}), ...res.switches };
      // The parts keyed belong to this view: a state without one plays in it.
      if (!pe.view && !(setup.states[st] || {}).view) pe.view = view;
      E.write(ch, 'poses', poses);
      res.applied = { state: st, parts: Object.keys(r.keys), expressions: Object.keys(res.switches || {}) };
    }
    return out(res, opt.json, () => [
      `${res.clip.file}: ${res.clip.joints} joints, ${res.clip.frames} frames at ${res.clip.fps} fps (${res.clip.seconds}s); using ${r.span[0]}s-${r.span[1]}s as ${r.frames} frames at 60 fps, seen from the ${view} view`,
      ...Object.entries(r.map).map(([p, j]) => `  ${p.padEnd(12)} <- ${j}`),
      ...(r.travel != null ? [`the actor travels ${r.travel} rig units over the span (in place here): move the character that far per loop so the feet don't skate${res.applied ? '; saved as the state\'s ground for rigkit gait' : ''}`] : []),
      ...Object.entries(res.shapes || {}).flatMap(([p, ks]) => Object.entries(ks).map(([k, a]) => `  ${p}'s key shape ${k} <- ${a}, every frame`)),
      ...r.notes.map((n) => `note: ${n}`),
      res.applied ? `keyed ${res.applied.parts.length} parts in ${st}; saved to ${rel(path.join(E.dirOf(ch), 'poses.json'))} (rigkit gait ${ch.name} checks the feet; undo with rigkit anim ${ch.name} reset ${st} <part>)` : '(--apply --state S writes these as keys)',
    ].join('\n'));
  }
  // Animations as a shared file (.ezati): its states with each part's body role,
  // so they go on any character with the same body parts (by name, then by role).
  // One animation as BVH, for 3D tools (bvhout.js): the parts as joints of one view.
  if (sub === 'export' && opt.bvh) {
    const st = String(pos[2] || '');
    if (!st || st.includes(',') || st === 'all') throw new Error('export <state> --bvh out.bvh [--view v]: one animation per file');
    const r = require('./bvhout').exportBvh(cfg, ch, st, { view: opt.view && opt.view !== true ? String(opt.view) : null });
    const outFile = path.resolve(opt.bvh === true ? `${ch.name}-${st}.bvh` : String(opt.bvh));
    fs.writeFileSync(outFile, r.text);
    const lost = [...new Set(r.dropped.map((d) => d.channel))];
    return out({ file: outFile, view: r.view, frames: r.frames, joints: r.joints, dropped: r.dropped }, opt.json, () => [
      `${st} (${r.view} view, ${r.frames} frames at 60 fps, ${r.joints.length} joints) saved to ${rel(outFile)}`,
      ...(lost.length ? [`note: BVH can't hold ${lost.map((c) => ({ sx: 'stretch across', sy: 'stretch up and down', opacity: 'fades and swaps' }[c] || c)).join(', ')}; ${[...new Set(r.dropped.map((d) => d.part))].join(', ')} play without them`] : []),
    ].join('\n'));
  }
  if (sub === 'export') {
    const want = String(pos[2] || '');
    if (!want) throw new Error('export <state,state|all> [--out file.ezati]');
    const { names, data } = ezatiPack(cfg, ch, want === 'all' ? 'all' : want.split(',').map((x) => x.trim()).filter(Boolean));
    const outFile = path.resolve(String(opt.out || `${ch.name}-${names.length === 1 ? names[0] : 'animations'}.ezati`));
    fs.writeFileSync(outFile, data);
    return say(`${names.length} animation${names.length > 1 ? 's' : ''} (${names.join(', ')}) saved to ${rel(outFile)}; rigkit anim <character> import ${path.basename(outFile)} puts them on another character`);
  }
  if (sub === 'import') {
    const file = pos[2];
    if (!file || !fs.existsSync(file)) throw new Error('import <file.ezati> [--state a,b] [--as name] [--parts a,b] [--scale 0.8] [--replace]');
    const results = ezatiApply(cfg, ch.name, fs.readFileSync(file), { states: opt.state ? String(opt.state).split(',').map((x) => x.trim()) : null, as: opt.as || null, only: opt.parts ? new Set(String(opt.parts).split(',').map((x) => x.trim())) : null, scale: opt.scale != null ? num(opt.scale, 'scale') : 1, replace: !!opt.replace });
    return out(results, opt.json, () => results.map((r) => (r.skipped ? `${r.character}: skipped, ${r.skipped}` : `${r.state}: ${r.parts.length} parts on ${r.character}${r.byRole ? ` (by body role: ${Object.entries(r.byRole).map(([a, b]) => `${a} -> ${b}`).join(', ')})` : ''}${r.missing.length ? `; ${r.character} has nothing for ${r.missing.join(', ')}` : ''}${r.replaced ? ' (replaced its keys)' : ''}${r.note ? `\nnote: ${r.note}` : ''}`)).join('\n'));
  }
  // One state's motion onto other characters: the keys of every part they share
  // (by name). Rotations carry over as they are; moves (x, y) scale by --scale
  // (default 1). Each target is saved as a version first.
  if (sub === 'copy') {
    const st = pos[2], src = table[st];
    if (!src) throw new Error(`no state "${st}" (rigkit anim ${ch.name} states)`);
    if (!opt.to) throw new Error('copy <state> --to <char,char|all> [--as name] [--parts a,b] [--scale 0.8] [--replace]');
    const as = opt.as || st;
    if (!/^[\w-]+$/.test(as)) throw new Error('--as: letters, digits, - and _');
    const names = String(opt.to) === 'all' ? cfg.characters.map((c) => c.name).filter((n) => n !== ch.name) : String(opt.to).split(',').map((s) => s.trim()).filter(Boolean);
    const only = opt.parts ? new Set(String(opt.parts).split(',').map((s) => s.trim())) : null;
    const scale = opt.scale != null ? num(opt.scale, 'scale') : 1;
    const V = require('./versions'), root = cfg.root;
    const results = [];
    for (const n of names) results.push(carryState(cfg, ch, st, n, { as, only, scale, replace: !!opt.replace }));
    return out({ from: ch.name, state: st, as, results }, opt.json, () => [
      `${ch.name}'s ${st}${as !== st ? ` as ${as}` : ''}${scale !== 1 ? ` (moves x${scale})` : ''}:`,
      ...results.map((r) => r.skipped ? `  ${r.character}: skipped: ${r.skipped}` : `  ${r.character}: ${r.replaced ? 'replaced the keys of' : 'new state'} ${r.state} (${r.parts.length} parts${r.missing.length ? `; it has no ${r.missing.join(', ')}` : ''})${r.version ? `; its previous version is ${r.version}` : ''}${r.note ? `\n    note: ${r.note}` : ''}`),
      results.some((r) => !r.skipped) ? 'Rebuild each to see it (rigkit build); if their sizes differ a lot, check the moves (--scale) and the feet (rigkit gait).' : '',
    ].filter(Boolean).join('\n'));
  }
  if (sub === 'new-state') {
    const name = pos[2];
    if (!/^[\w-]+$/.test(name || '')) throw new Error('new-state <name> (letters, digits, - and _)');
    if (setup.states[name]) throw new Error(`"${name}" exists already`);
    const from = opt.from ? table[opt.from] : null;
    if (opt.from && !from) throw new Error(`no state "${opt.from}"`);
    const poses = JSON.parse(JSON.stringify(edits));
    poses[name] = { frames: opt.frames ? Math.round(num(opt.frames, 'frames')) : (from ? from.frames : 60), loop: opt['no-loop'] ? false : opt.loop ? true : from ? !!from.loop : true, ...(opt.view ? { view: opt.view } : from && (setup.states[opt.from] || {}).view ? { view: setup.states[opt.from].view } : {}), parts: from ? JSON.parse(JSON.stringify(from.parts || {})) : {} };
    E.write(ch, 'poses', poses);
    return say(`new state ${name}${opt.from ? ` (a copy of ${opt.from})` : ''}; saved to ${rel(path.join(E.dirOf(ch), 'poses.json'))}`);
  }
  if (sub === 'inputs') {
    const op = pos[2] || 'list';
    const ins = E.read(ch, 'inputs');
    if (op === 'list') {
      const all = call(setup.inputs || {}, ch.options) || {};
      return out(all, opt.json, () => Object.entries(all).map(([n, d]) => `${n.padEnd(12)} ${d.views ? 'views' : d.blend ? `blend ${d.blend.from}..${d.blend.to}` : d.toggle ? `toggle ${d.toggle.when.join(' ')}` : d.type || ''}${ins[n] ? '  (from edits)' : ''}`).join('\n'));
    }
    if (op === 'add') {
      const name = pos[3];
      if (!/^\w+$/.test(name || '')) throw new Error('inputs add <name> --blend 0,100 --a \'{"tail":{"rot":0}}\' --b \'{"tail":{"rot":30}}\'  |  --toggle "equal,true" --on \'{...}\'');
      const J = (s, w) => { try { return JSON.parse(s); } catch (e) { throw new Error(`--${w}: not JSON`); } };
      let d;
      if (opt.blend) { const [a, b] = String(opt.blend).split(',').map(Number); d = { type: 'number', default: opt.default !== undefined && opt.default !== true ? Number(opt.default) : a, blend: { from: a, to: b, poses: [J(opt.a || '{}', 'a'), J(opt.b || '{}', 'b')] } }; }
      else if (opt.toggle) { const [op2, v] = String(opt.toggle).split(','); d = { type: v === 'true' || v === 'false' ? 'boolean' : 'number', default: v === 'true' || v === 'false' ? false : 0, toggle: { when: [op2, v === 'true' ? true : v === 'false' ? false : Number(v)], on: J(opt.on || '{}', 'on') } }; }
      else throw new Error('inputs add: --blend from,to or --toggle op,value');
      for (const p of [...(d.blend ? d.blend.poses : [d.toggle.on])].flatMap((x) => Object.keys(x))) if (!parts.has(p)) throw new Error(`${ch.name} has no part "${p}"`);
      E.write(ch, 'inputs', { ...ins, [name]: d });
      return say(`input ${name} added; saved to ${rel(path.join(E.dirOf(ch), 'inputs.json'))}`);
    }
    if (op === 'blend') {
      // An input's own transition, apart from state changes: 0 snaps (a facing flip).
      const name = pos[3], ms = Number(pos[4]);
      const all = call(setup.inputs || {}, ch.options) || {};
      if (!all[name]) throw new Error(`${ch.name} has no input "${name}" (inputs list)`);
      if (!(ms >= 0 && ms <= 5000)) throw new Error('inputs blend <name> <ms>: 0 (snap) to 5000');
      const was = ins[name];
      E.write(ch, 'inputs', { ...ins, [name]: was && (was.blend || was.toggle) ? { ...was, blendMs: ms } : { blendMs: ms } });
      return say(`${name} changes over ${ms} ms${ms === 0 ? ' (a snap)' : ''}, apart from state changes; rigkit build puts it in the app`);
    }
    if (op === 'remove') {
      const name = pos[3];
      if (!ins[name]) throw new Error(`"${name}" isn't an input added in the studio (edits/inputs.json); the project's own inputs live in rigkit.config.js`);
      delete ins[name];
      E.write(ch, 'inputs', ins);
      return say(`input ${name} removed`);
    }
    throw new Error('inputs: list, add, remove or blend <name> <ms>');
  }
  throw new Error(`anim: unknown command "${sub}" (states, show, set, stopwatch, reset, ease, timing, timing-set, from-clip, from-mocap, key, unkey, new-state, inputs, copy, export, import)`);
}

// ---- rig (the Rig tab: joints) ---------------------------------------------------------------
function rigCmd(argv) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('rig'), 'rig');
  const cfg = project(opt);
  const ch = charOf(cfg, pos[0]);
  const sub = pos[1] || 'show';
  const { partsOf } = require('./states');
  const now = partsOf(readRig(ch)), drawn = partsOf(readRig(ch, { edits: false }));
  const piv = E.read(ch, 'pivots');
  // Views cloned for more facing directions (views.js).
  if (sub === 'view') {
    const V = require('./views');
    const op = pos[2] || 'list';
    const entries = V.read(E, ch);
    const rig = readRig(ch);
    const setup = setupFor(cfg, ch);
    const where = rel(path.join(E.dirOf(ch), 'views.json'));
    if (op === 'list') {
      const defs = (typeof setup.inputs === 'function' ? setup.inputs(ch.options) : setup.inputs) || {};
      const picks = Object.entries(defs).filter(([, d]) => d.views).map(([k, d]) => ({ input: k, views: d.views.map((v, i) => ({ value: i, view: v.view, mirror: !!v.mirror })) }));
      const res = { views: Object.keys(rig.views).map((v) => ({ name: v, ...(entries[v] ? { cloned: entries[v] } : {}) })), inputs: picks };
      return out(res, opt.json, () => [...res.views.map((v) => `${v.name}${v.cloned ? `  (clone of ${v.cloned.from}, parts ${v.cloned.prefix}*, tracks ${v.cloned.tracks}${v.cloned.input ? `, ${v.cloned.input} ${v.cloned.at}${v.cloned.mirrorAt != null ? ` / mirrored ${v.cloned.mirrorAt}` : ''}` : ''})` : ''}`), ...picks.map((p) => `${p.input}: ${p.views.map((v) => `${v.value} ${v.view}${v.mirror ? ' mirrored' : ''}`).join(', ')}`)].join('\n'));
    }
    if (op === 'add') {
      const name = pos[3];
      const n = (v, k) => (v !== undefined && v !== true ? Math.round(num(v, k)) : undefined);
      const e = V.plan(rig, setup, entries, name, { from: opt.from, prefix: opt.prefix && opt.prefix !== true ? opt.prefix : undefined, input: opt.input && opt.input !== true ? opt.input : undefined, at: n(opt.at, 'at'), mirror: !!opt.mirror, mirrorAt: n(opt['mirror-at'], 'mirror-at'), tracks: opt.tracks && opt.tracks !== true ? opt.tracks : 'reuse', options: ch.options });
      E.write(ch, 'views', { ...entries, [name]: e });
      let copied = 0;
      if (e.tracks === 'copy') {
        // The states' keys for the source view's parts, onto the clone's parts.
        const inView = new Set();
        const walk = (x) => { if (x.kind === 'part') { inView.add(x.name); (x.children || []).forEach(walk); } };
        walk(rig.views[e.from]);
        const table = call(setup.poses, ch.options);
        const poses = JSON.parse(JSON.stringify(E.read(ch, 'poses')));
        for (const [st, entry] of Object.entries(table)) {
          for (const [part, chans] of Object.entries((entry && entry.parts) || {})) {
            if (!inView.has(part)) continue;
            const pe = (poses[st] = poses[st] || {});
            pe.parts = pe.parts || {};
            pe.parts[e.prefix + part] = JSON.parse(JSON.stringify(chans));
            copied++;
          }
        }
        if (copied) E.write(ch, 'poses', poses);
      }
      return console.log(`view ${name}: a clone of ${e.from} (parts ${e.prefix}*)${e.input ? `, ${e.input} ${e.at}${e.mirrorAt != null ? ` (mirrored ${e.mirrorAt})` : ''}` : ''}; ${e.tracks === 'reuse' ? `it moves with ${e.from} (edit ${e.from}'s keys; --tracks copy keys it on its own)` : `${copied} tracks copied to edit on their own`}; saved to ${where}. Rebuild (rigkit build ${ch.name}) to use it; then re-pose the clone for its direction (rigkit parts / rigkit anim)`);
    }
    if (op === 'rm') {
      const name = pos[3];
      const e = entries[name];
      if (!e) throw new Error(`"${name}" isn't a cloned view (${Object.keys(entries).join(', ') || 'none'}); views from the drawing are the draw script's`);
      delete entries[name];
      E.write(ch, 'views', entries);
      const poses = E.read(ch, 'poses');
      let gone = 0;
      for (const pe of Object.values(poses)) for (const k of Object.keys((pe && pe.parts) || {})) if (k.startsWith(e.prefix)) { delete pe.parts[k]; gone++; }
      if (gone) E.write(ch, 'poses', poses);
      return console.log(`view ${name} removed${gone ? ` with ${gone} copied tracks` : ''}${e.input ? `; ${e.input} ${e.at}${e.mirrorAt != null ? ` and ${e.mirrorAt}` : ''} no longer pick a view` : ''}`);
    }
    throw new Error('view list | add <name> --from <view> [--prefix p] [--input facing [--at N] [--mirror [--mirror-at M]]] [--tracks reuse|copy] | rm <name>');
  }
  if (sub === 'show') {
    const rig = readRig(ch);
    const views = {};
    for (const [v, root] of Object.entries(rig.views)) {
      const walk = (n, depth) => { if (n.kind !== 'part') return; (views[v] = views[v] || []).push({ name: n.name, depth, pivot: n.pivot.map((x) => +x.toFixed(2)), edited: !!piv[n.name], drawn: drawn[n.name] ? drawn[n.name].pivot.map((x) => +x.toFixed(2)) : null }); n.children.forEach((c) => walk(c, depth + 1)); };
      walk(root, 0);
    }
    return out({ character: ch.name, box: rig.box, views }, opt.json, () => `${ch.name}: box ${rig.box.join(' x ')} (rig units)\n` + Object.entries(views).map(([v, l]) => `${v}\n` + l.map((n) => `${'  '.repeat(n.depth + 1)}${n.name}  pivot ${n.pivot.join(', ')}${n.edited ? `  (edited; drawn ${n.drawn ? n.drawn.join(', ') : '?'})` : ''}`).join('\n')).join('\n'));
  }
  if (sub === 'pivot') {
    const [part, x, y] = pos.slice(2);
    if (!now[part]) throw new Error(`${ch.name} has no part "${part}"`);
    const v = [num(x, 'x'), num(y, 'y')];
    E.write(ch, 'pivots', { ...piv, [part]: v });
    return console.log(`${part} turns about ${v.join(', ')} (rig units); saved to ${rel(require('./partdoc').fileOf(path.dirname(ch.rig)))}`);
  }
  if (sub === 'reset') {
    const part = pos[2];
    if (!piv[part]) return console.log(`${part} has no pivot edit`);
    delete piv[part];
    E.write(ch, 'pivots', piv);
    return console.log(`${part} turns about its drawn pivot again`);
  }
  throw new Error('rig: show, pivot <part> <x> <y>, reset <part>');
}

// ---- behavior ------------------------------------------------------------------------------
function behaviorEntry(cfg, target) {
  const all = BH.files(cfg);
  const e = all.find((x) => x.id === target || x.name === target || x.id === `project:${target}`) ||
    (target && all.find((x) => path.resolve(x.file) === path.resolve(target)));
  if (!e) throw new Error(`no behavior "${target}" (${all.map((x) => (x.project ? x.name : `${x.name} (its own)`)).join(', ')})`);
  return e;
}
const trig = (e) => {
  const ms = (v) => (Array.isArray(v) ? `${v[0]}-${v[1]}ms` : `${v}ms`);
  let t = e.on === 'event' ? `event ${e.event}` : e.on === 'timer' ? `timer ${ms(e.ms)}` : e.on === 'idle' ? `idle ${ms(e.ms)}` : 'done';
  if (e.when && e.when.length) t += ` if ${e.when.map((c) => `${c.var}${c.op || '=='}${JSON.stringify(c.value)}`).join(' & ')}`;
  if (e.chance != null && e.chance < 1) t += ` ${Math.round(e.chance * 100)}%`;
  if (e.weight != null && e.weight !== 1) t += ` x${e.weight}`;
  return t;
};
const stepText = (s) => s.do === 'state' ? `state ${s.actor} ${s.state}` : s.do === 'wait' ? `wait ${Array.isArray(s.ms) ? s.ms.join('-') : s.ms}ms` : s.do === 'action' ? `action ${s.actor ? s.actor + '.' : ''}${s.action}${s.args ? ' ' + Object.entries(s.args).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ') : ''}${s.wait === false ? ' (runs on)' : ''}${s.as ? ` -> ${s.as}` : ''}` : s.do === 'set' ? `set ${s.var} ${s.add != null ? '+= ' + s.add : '= ' + JSON.stringify(s.value)}` : s.do === 'together' ? `together:\n${(s.branches || []).map((b, i) => `      branch ${i + 1}: ${b.map(stepText).join('; ')}`).join('\n')}` : s.do;
function showText(doc, file) {
  const lines = [`${file}: actors ${(doc.actors || []).join(', ')}; start ${doc.start || Object.keys(doc.nodes)[0]}${Object.keys(doc.vars || {}).length ? `; vars ${JSON.stringify(doc.vars)}` : ''}`];
  for (const [n, nd] of Object.entries(doc.nodes || {})) {
    lines.push(`\n${n}${nd.priority ? `  (priority ${nd.priority})` : ''}${nd.group ? `  [${nd.group}]` : ''}`);
    (nd.steps || []).forEach((s, i) => lines.push(`  ${i + 1}. ${stepText(s)}`));
    if (!(nd.steps || []).length) lines.push('  (waits)');
    (nd.exit || []).forEach((s, i) => lines.push(`  exit ${i + 1}. ${stepText(s)}`));
    doc.edges.forEach((e, i) => { if (e.from === n) lines.push(`  -> ${e.to === '<back>' ? '<back> (to what was interrupted)' : e.to}  on ${trig(e)}  (edge ${i + 1})`); });
  }
  const any = doc.edges.map((e, i) => [e, i]).filter(([e]) => e.from === '*');
  if (any.length) { lines.push('\nfrom any node (only into a higher priority):'); for (const [e, i] of any) lines.push(`  -> ${e.to}  on ${trig(e)}  (edge ${i + 1})`); }
  return lines.join('\n');
}
function mermaid(doc) {
  const id = (n) => (n === '*' ? 'ANY' : 'n_' + n.replace(/[^\w]/g, '_'));
  const esc = (s) => String(s).replace(/"/g, "'");
  const lines = ['flowchart LR'];
  const start = doc.start || Object.keys(doc.nodes)[0];
  const groups = {};
  for (const [n, nd] of Object.entries(doc.nodes)) {
    const label = `${n}${nd.priority ? ` p${nd.priority}` : ''}<br/><small>${(nd.steps || []).length} step${(nd.steps || []).length === 1 ? '' : 's'}</small>`;
    const line = `  ${id(n)}${n === start ? `(["${esc(label)}"])` : `["${esc(label)}"]`}`;
    if (nd.group) (groups[nd.group] = groups[nd.group] || []).push(line); else lines.push(line);
  }
  for (const [g, ls] of Object.entries(groups)) lines.push(`  subgraph ${id('g_' + g)}["${esc(g)}"]`, ...ls.map((l) => '  ' + l), '  end');
  if (doc.edges.some((e) => e.from === '*')) lines.push('  ANY(("any"))');
  for (const e of doc.edges) {
    // An edge back: to a small "back" marker of its own beside the source node.
    const to = e.to === '<back>' ? `BACK_${id(e.from)}` : id(e.to);
    if (e.to === '<back>') lines.push(`  ${to}{{"↩ back"}}`);
    lines.push(`  ${id(e.from)} ${e.from === '*' ? '-.->' : '-->'}|"${esc(trig(e))}"| ${to}`);
  }
  return lines.join('\n');
}
// Seeded random numbers (mulberry32), for repeatable runs.
const seeded = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
// A simulated clock: timers run in time order, instantly.
function simClock() {
  let now = 0, id = 0;
  const q = new Map();
  return {
    setTimeout: (f, ms) => { const k = ++id; q.set(k, { at: now + Math.max(0, ms || 0), f, k }); return k; },
    clearTimeout: (k) => q.delete(k),
    now: () => now,
    // Run timers until `until` (ms); await between them so promises settle.
    async run(until) {
      const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
      await settle();
      for (;;) {
        let next = null;
        for (const t of q.values()) if (!next || t.at < next.at || (t.at === next.at && t.k < next.k)) next = t;
        if (!next || next.at > until) break;
        q.delete(next.k); now = next.at; next.f();
        await settle();
      }
      now = Math.max(now, until);
    },
  };
}
async function runBehavior(cfg, entry, doc, opt) {
  const events = String(opt.events || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [n, at] = s.split(/[@＠]/); return { name: n, at: +at || 0 }; });
  const vars = {};
  for (const kv of String(opt.vars || '').split(',').map((s) => s.trim()).filter(Boolean)) { const [k, v] = kv.split('='); try { vars[k] = JSON.parse(v); } catch (e) { vars[k] = v; } }
  const stubMs = opt['stub-ms'] !== undefined ? num(opt['stub-ms'], 'stub-ms') : 200;
  const ret = opt['stub-return'] === undefined ? true : (() => { try { return JSON.parse(opt['stub-return']); } catch (e) { return opt['stub-return']; } })();
  const until = opt.for !== undefined ? num(opt.for, 'for') : Math.max(0, ...events.map((e) => e.at)) + 10000;
  const clock = simClock();
  const trace = [];
  const log = (kind, text, extra = {}) => trace.push({ at: Math.round(clock.now()), kind, text, ...extra });
  const actors = Object.fromEntries((doc.actors || []).map((a) => [a, { setState: (s) => log('state', `${a} ▸ ${s}`, { actor: a, state: s }) }]));
  const used = new Set();
  const walk = (l) => (l || []).forEach((s) => { if (s.do === 'action') used.add(s.action); if (s.do === 'together') (s.branches || []).forEach(walk); });
  for (const n of Object.values(doc.nodes || {})) { walk(n.steps); walk(n.exit); }
  const actions = {};
  for (const name of new Set([...Object.keys(BH.spec(cfg).actions), ...used])) {
    actions[name] = (args, ctx) => new Promise((ok) => {
      log('action', `${ctx.actorName ? ctx.actorName + '.' : ''}${name}(${Object.keys(args).length ? JSON.stringify(args) : ''})`, { action: name, actor: ctx.actorName || null, args });
      const t = clock.setTimeout(() => ok(ret), stubMs);
      if (ctx.signal && ctx.signal.addEventListener) ctx.signal.addEventListener('abort', () => { clock.clearTimeout(t); ok(false); });
    });
  }
  const b = B(JSON.parse(JSON.stringify(doc)), { actors, actions, vars, clock, random: seeded(opt.seed !== undefined ? num(opt.seed, 'seed') : 1) });
  b.on('node', (n, from, via) => log('node', `-> ${n}${via ? `  (${trig(via)}${via.to === '<back>' ? ', back to what was interrupted' : ''})` : ''}`, { node: n, from, back: !!(via && via.to === '<back>') }));
  b.on('error', (e) => log('error', String(e.message || e)));
  for (const ev of events) clock.setTimeout(() => { const took = b.event(ev.name); log('event', `event ${ev.name}${took ? '' : ' (nothing takes it here)'}`, { event: ev.name, took }); }, ev.at);
  b.start();
  await clock.run(until);
  const end = b.node;
  b.stop();
  return { trace, end, until };
}
function parseStep(tokens, opt) {
  if (opt.json) return JSON.parse(opt.json);
  const [kind, ...rest] = tokens;
  if (kind === 'state') return { do: 'state', actor: rest[0], state: rest[1] };
  if (kind === 'wait') { const [a, b] = String(rest[0]).split('-').map(Number); return { do: 'wait', ms: b != null && !isNaN(b) ? [a, b] : a }; }
  if (kind === 'join') return { do: 'join' };
  if (kind === 'set') { const v = rest[1]; return /^[+]/.test(v || '') ? { do: 'set', var: rest[0], add: Number(v.slice(1)) } : { do: 'set', var: rest[0], value: (() => { try { return JSON.parse(v); } catch (e) { return v; } })() }; }
  if (kind === 'action') {
    const [who, ...kvs] = rest;
    const [actor, action] = who.includes('.') ? who.split('.') : [null, who];
    const args = {};
    for (const kv of kvs) { const [k, v] = kv.split(/=(.*)/s); try { args[k] = JSON.parse(v); } catch (e) { args[k] = v; } }
    return { do: 'action', action, ...(actor ? { actor } : {}), ...(Object.keys(args).length ? { args } : {}), ...(opt['no-wait'] ? { wait: false } : {}), ...(opt.as ? { as: opt.as } : {}) };
  }
  throw new Error('a step: state <actor> <state> | wait <ms | min-max> | action [actor.]<action> k=v... [--no-wait] [--as var] | set <var> <value | +n> | join | --json \'{...}\'');
}
async function behaviorCmd(argv) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('behavior'), 'behavior');
  const cfg = project(opt);
  const entry = behaviorEntry(cfg, pos[0]);
  const sub = pos[1] || 'show';
  const ctx = BH.context(cfg);
  const doc = entry.exists ? BH.read(entry) : BH.blank(entry);
  const where = rel(entry.file);
  if (sub === 'show') return out(doc, opt.json, () => (entry.exists ? '' : `(${where} doesn't exist yet: an empty behavior)\n`) + showText(doc, where));
  if (sub === 'graph') return console.log(opt.json ? JSON.stringify({ mermaid: mermaid(doc) }) : mermaid(doc));
  if (sub === 'validate') {
    const r = BH.validate(doc, ctx);
    out(r, opt.json, () => [...r.errors.map((m) => `error: ${m}`), ...r.warnings.map((m) => `warning: ${m}`)].join('\n') || `${where}: no problems`);
    if (r.errors.length) process.exitCode = 1;
    return;
  }
  if (sub === 'run') {
    const r = await runBehavior(cfg, entry, doc, opt);
    return out(r, opt.json, () => r.trace.map((x) => `${String(x.at).padStart(7)}ms  ${x.kind === 'node' ? x.text : '  ' + x.text}`).join('\n') + `\n(ran ${r.until}ms of simulated time, actions stubbed; ended in ${r.end})`);
  }
  // A behavior as a shared file (.modiri): its nodes, edges, vars and steps.
  if (sub === 'export') {
    if (!entry.exists) throw new Error(`${entry.name} has no behavior yet: nothing to share`);
    const outFile = path.resolve(String(opt.out || `${entry.name}.modiri`));
    fs.writeFileSync(outFile, require('./golzar').pack([{ name: 'modiri.json', data: JSON.stringify({ modiri: MODIRI_FORMAT, from: entry.name, project: !!entry.project, doc }, null, 1) + '\n' }], { kind: 'modiri', name: `${entry.name} behavior` }));
    return say0(opt, `${entry.name}'s behavior saved to ${rel(outFile)}; rigkit behavior <character> import ${path.basename(outFile)} gives it to another`);
  }
  if (sub === 'import') {
    const f = pos[2];
    if (!f || f === true || !fs.existsSync(f)) throw new Error('import <file.modiri> [--map old=new,...] [--replace]');
    const pk = require('./golzar').entries(fs.readFileSync(f));
    if (pk.kind !== 'modiri') throw new Error(`this is a ${pk.kind === 'project' ? 'whole project (.barare)' : `.${pk.kind}`} file, not a behavior (.modiri)`);
    const e0 = pk.files.find((x) => x.name === 'modiri.json'), body = e0 ? JSON.parse(e0.data.toString('utf8')) : {};
    if (!body.modiri || body.modiri > MODIRI_FORMAT) throw new Error(`a behavior from a newer rigkit (format ${body.modiri}): update rigkit`);
    if (entry.exists && Object.keys(doc.nodes || {}).length && !opt.replace) throw new Error(`${entry.name} has a behavior already: --replace to put this one in its place (the old one is kept as a version)`);
    const next = JSON.parse(JSON.stringify(body.doc || {}));
    // Actors: a behavior made for one character plays this one; --map renames others.
    const map = {};
    for (const pair of opt.map && opt.map !== true ? String(opt.map).split(',') : []) { const [x, y] = pair.split('=').map((t) => t.trim()); if (!x || !y) throw new Error('--map old=new,old2=new2'); map[x] = y; }
    if (!entry.project && (next.actors || []).length === 1 && !map[next.actors[0]]) map[next.actors[0]] = entry.name;
    const ren = (n) => (n && map[n] ? map[n] : n);
    next.actors = (next.actors || entry.actors).map(ren);
    for (const n of Object.values(next.nodes || {})) for (const st of n.steps || []) if (st.actor) st.actor = ren(st.actor);
    try { const ch0 = cfg.characters.find((c) => c.name === entry.name); if (ch0 && entry.exists) require('./versions').save(cfg.root, ch0, { note: `before using ${body.from || 'a shared'} behavior`, by: 'rigkit', auto: true }); } catch (e) { /* versions are a convenience */ }
    OPS.saveBehavior(entry, next);
    const r = BH.validate(next, ctx);
    const res = { from: body.from, renamed: map, errors: r.errors, warnings: r.warnings };
    return out(res, opt.json, () => [`${body.from || 'The file'}'s behavior is ${entry.name}'s now${Object.keys(map).length ? ` (${Object.entries(map).map(([x, y]) => `${x} plays as ${y}`).join(', ')})` : ''}; saved to ${where}`, ...r.errors.map((m) => `  error: ${m}`), ...r.warnings.map((m) => `  warning: ${m}`)].join('\n'));
  }
  // Edits: change the doc, then save it the way the Behavior tab's Save does.
  const save = (what) => {
    OPS.saveBehavior(entry, doc);
    const r = BH.validate(doc, ctx);
    console.log(`${what}; saved to ${where}`);
    for (const m of r.errors) console.log(`  error: ${m}`);
  };
  const need = (n) => { if (!doc.nodes[n]) throw new Error(`no node "${n}" (${Object.keys(doc.nodes).join(', ')})`); return doc.nodes[n]; };
  if (sub === 'node') {
    const [op, a, b] = pos.slice(2);
    if (op === 'add') {
      if (!/^[\w-]{1,40}$/.test(a || '')) throw new Error('node add <name> [--priority p] [--group g]');
      if (doc.nodes[a]) throw new Error(`there is a node "${a}" already`);
      doc.nodes[a] = { priority: opt.priority !== undefined ? num(opt.priority, 'priority') : 0, steps: [], ...(opt.group ? { group: opt.group } : {}) };
      if (!doc.start) doc.start = a;
      return save(`added node ${a}`);
    }
    if (op === 'rm') { need(a); delete doc.nodes[a]; doc.edges = doc.edges.filter((e) => e.from !== a && e.to !== a); if (doc.start === a) doc.start = Object.keys(doc.nodes)[0] || ''; return save(`removed node ${a} and its edges`); }
    if (op === 'rename') {
      need(a);
      if (!/^[\w-]{1,40}$/.test(b || '') || doc.nodes[b]) throw new Error(`"${b}" is taken or not a valid name`);
      doc.nodes = Object.fromEntries(Object.entries(doc.nodes).map(([k, v]) => [k === a ? b : k, v]));
      for (const e of doc.edges) { if (e.from === a) e.from = b; if (e.to === a) e.to = b; }
      if (doc.start === a) doc.start = b;
      return save(`renamed node ${a} to ${b}`);
    }
    if (op === 'set') { const n = need(a); if (opt.priority !== undefined) n.priority = num(opt.priority, 'priority'); if (opt.group !== undefined) { if (opt.group === true || opt.group === '') delete n.group; else n.group = opt.group; } return save(`updated node ${a}`); }
    if (op === 'start') { need(a); doc.start = a; return save(`the behavior starts at ${a}`); }
    throw new Error('node: add, rm, rename, set or start');
  }
  if (sub === 'edge') {
    const [op, a, b] = pos.slice(2);
    if (op === 'add') {
      if (a !== '*') need(a); if (b !== '<back>') need(b); // <back>: to what an interruption interrupted
      const on = opt.on || 'done';
      const e = { from: a, to: b, on };
      if (on === 'event') { if (!opt.event) throw new Error('--event <name>'); e.event = opt.event; }
      if (on === 'timer' || on === 'idle') { if (!opt.ms) throw new Error('--ms 500 or --ms 2000-5000'); const [x, y] = String(opt.ms).split('-').map(Number); e.ms = y != null && !isNaN(y) ? [x, y] : x; }
      if (opt.when) e.when = String(opt.when).split(/\s*(?:&|,)\s*/).map((c) => { const m = /^(\w+)\s*(==|!=|<=|>=|<|>)\s*(.+)$/.exec(c); if (!m) throw new Error(`--when "${c}": var op value`); let v; try { v = JSON.parse(m[3]); } catch (er) { v = m[3]; } return { var: m[1], op: m[2], value: v }; });
      if (opt.weight !== undefined) e.weight = num(opt.weight, 'weight');
      if (opt.chance !== undefined) e.chance = num(opt.chance, 'chance');
      doc.edges.push(e);
      return save(`added edge ${doc.edges.length}: ${a} -> ${b} on ${trig(e)}`);
    }
    if (op === 'rm') {
      let i = /^\d+$/.test(a || '') ? +a - 1 : doc.edges.findIndex((e) => e.from === a && e.to === b);
      if (!doc.edges[i]) throw new Error('edge rm <index> | edge rm <from> <to> (rigkit behavior ... show lists the edges)');
      const [e] = doc.edges.splice(i, 1);
      return save(`removed edge ${e.from} -> ${e.to} (${trig(e)})`);
    }
    throw new Error('edge: add or rm');
  }
  if (sub === 'step') {
    const [op, n, ...rest] = pos.slice(2);
    const nd = need(n);
    const key = opt.exit ? 'exit' : 'steps';
    const list = (nd[key] = nd[key] || []);
    // Steps are numbered from 1, as show and the validator count them.
    if (op === 'add') { const s = parseStep(rest, opt); const at = opt.at !== undefined ? Math.min(list.length, Math.max(0, num(opt.at, 'at') - 1)) : list.length; list.splice(at, 0, s); return save(`added step ${at + 1} to ${n}${opt.exit ? ' (exit)' : ''}: ${stepText(s)}`); }
    if (op === 'rm') { const i = num(rest[0], 'step') - 1; if (!list[i]) throw new Error(`${n} has no step ${i + 1}`); const [s] = list.splice(i, 1); if (!list.length && key === 'exit') delete nd.exit; return save(`removed step ${i + 1} of ${n}: ${stepText(s)}`); }
    if (op === 'move') { const i = num(rest[0], 'from') - 1, j = num(rest[1], 'to') - 1; if (!list[i] || j < 0 || j >= list.length) throw new Error('step move <node> <from> <to> (numbered from 1)'); const [s] = list.splice(i, 1); list.splice(j, 0, s); return save(`moved step ${i + 1} of ${n} to ${j + 1}`); }
    throw new Error('step: add, rm or move');
  }
  throw new Error(`behavior: unknown command "${sub}" (show, graph, validate, run, node, edge, step)`);
}

// ---- ask: the studio's assistants, headless -----------------------------------------------------
// A line diff of two texts (for showing what an apply would change).
function diff(a, b, name) {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : [];
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  // Walk the common subsequence: removals before additions, with 2 lines of context round each change.
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { ops.push([' ', x[i], i + 1, j + 1]); i++; j++; }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { ops.push(['-', x[i], i + 1, j + 1]); i++; }
    else { ops.push(['+', y[j], i + 1, j + 1]); j++; }
  }
  const keep = new Set();
  ops.forEach((o, k) => { if (o[0] !== ' ') for (let d = -2; d <= 2; d++) keep.add(k + d); });
  if (!keep.size) return '';
  const lines = [`--- ${name}${a == null ? ' (new)' : ''}`, `+++ ${name}`];
  let last = -2;
  ops.forEach((o, k) => {
    if (!keep.has(k)) return;
    if (k !== last + 1) lines.push(`@@ line ${o[3]} @@`);
    lines.push(o[0] + o[1]); last = k;
  });
  return lines.join('\n');
}
const fileText = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
async function askCmd(argv, envOpts) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('ask'), 'ask');
  const [kind, target, ...words] = pos;
  const message = words.join(' ');
  if (!['parts', 'animate', 'behavior'].includes(kind) || !target || !message) throw new Error('ask parts|animate|behavior <char | behavior file> "<request>" [--apply] [--yes]');
  require('./serve').projectEnv({ ...envOpts, root: process.cwd() });
  const cfg = project(opt);
  const A = require('./assistant');
  const set = A.settings(cfg.chat);
  if (set.kind === 'provider' && !set.ready) throw new Error(`${set.needs} isn't set: give rigkit your project's key (a .env beside rigkit.config.js, env: in the config, or --env <file>)`);
  if (set.kind === 'provider' && !opt.yes) {
    console.error(`This sends one paid request to ${set.label} on your ${set.provider === 'openai' ? 'OpenAI' : 'Gemini'} account. Run it again with --yes to go ahead (nothing is written without --apply).`);
    process.exitCode = 2;
    return;
  }
  console.error(`Asking ${set.label}…`);
  if (kind === 'behavior') {
    const entry = behaviorEntry(cfg, target);
    const r = await OPS.askBehavior(cfg, entry, null, message);
    if (opt.json && !opt.apply) return out(r, true);
    console.log(r.reply);
    if (!r.doc) return;
    for (const l of r.summary) console.log(`  ${l}`);
    for (const m of r.notes) console.log(`  note: ${m}`);
    for (const m of r.problems.errors) console.log(`  problem: ${m}`);
    const before = fileText(entry.file);
    const after = JSON.stringify(r.doc, null, 1) + '\n';
    const d = diff(before, after, rel(entry.file));
    if (d) console.log('\n' + d);
    if (opt.apply) { OPS.saveBehavior(entry, r.doc); console.log(`\napplied: ${rel(entry.file)}`); } else console.log('\n(nothing written: --apply writes it)');
    return;
  }
  const ch = charOf(cfg, target);
  if (kind === 'animate') {
    const r = await OPS.askAnim(cfg, ch, message, { state: opt.state });
    if (opt.json && !opt.apply) return out(r, true);
    console.log(r.reply);
    for (const m of r.notes || []) console.log(`  note: ${m}`);
    const files = ['poses', 'inputs'].map((k) => [k, path.join(E.dirOf(ch), `${k}.json`)]);
    const before = files.map(([, f]) => fileText(f));
    const m = OPS.mergeAnim({ poses: E.read(ch, 'poses'), inputs: E.read(ch, 'inputs') }, r);
    files.forEach(([k, f], i) => { const after = Object.keys(m[k]).length ? JSON.stringify(m[k], null, 2) + '\n' : null; const d = diff(before[i], after, rel(f)); if (d) console.log('\n' + d); });
    if (opt.apply) { OPS.applyAnim(ch, r); console.log('\napplied to edits/poses.json and edits/inputs.json'); } else console.log('\n(nothing written: --apply writes it)');
    return;
  }
  // parts
  const r = await OPS.askParts(cfg, ch, message, { view: opt.view });
  if (opt.json && !opt.apply) return out({ ...r, preview: undefined }, true);
  console.log(r.reply);
  for (const l of r.summary) console.log(`  ${l}`);
  for (const m of r.notes) console.log(`  note: ${m}`);
  const charDir = path.dirname(ch.rig);
  const PA = require('./partassist');
  const now = PA.snapshot(charDir);
  const show = (name, a, b) => { const d = diff(a, b, name); if (d) console.log('\n' + d); };
  show(rel(PE.fileOf(charDir)), Object.keys(now.parts.parts || {}).length ? JSON.stringify(now.parts, null, 2) : null, JSON.stringify({ 'rigkit-parts': 1, ...r.set.parts }, null, 2));
  for (const [f, svg] of Object.entries(r.set.svgs || {})) show(rel(PE.svgOf(charDir, f)), now.svgs[f] || null, svg);
  show(rel(path.join(charDir, 'edits', 'expressions.json')), Object.keys(now.expressions).length ? JSON.stringify(now.expressions, null, 2) : null, Object.keys(r.set.expressions || {}).length ? JSON.stringify(r.set.expressions, null, 2) : null);
  if (opt.apply) { PA.writeSet(charDir, r.set); console.log('\napplied to the parts edits'); } else console.log('\n(nothing written: --apply writes it)');
}

// ---- draw, previews: the studio's From drawing and Previews ------------------------------------
function drawCmd(argv, which) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('draw'), which);
  const cfg = project(opt);
  const chars = pos[0] ? [charOf(cfg, pos[0])] : cfg.characters;
  const { spawnSync } = require('child_process');
  let bad = 0;
  for (const ch of chars) {
    const py = path.join(path.dirname(ch.rig), 'draw.py');
    if (!fs.existsSync(py)) { console.log(`${ch.name}: no draw.py next to its rig.json; skipped`); continue; }
    const flags = which === 'previews' ? ['--preview', '--turn'] : ['--parts'];
    console.log(`$ python3 ${rel(py)} ${flags.join(' ')}`);
    const r = spawnSync('python3', [py, ...flags], { cwd: cfg.root, stdio: 'inherit' });
    if (r.status !== 0) { bad++; continue; }
    if (which === 'previews') for (const p of OPS.previewsOf(ch)) console.log(`  ${rel(p.file)}`);
  }
  if (bad) process.exitCode = 1;
}

// The motion library: clips that ship with rigkit, CMU's catalog (fetched on
// first use) and folders of BVH files.
function mocapCmd(argv, root = process.cwd()) {
  const { pos, opt } = parseArgs(argv);
  checkFlags(opt, known('mocap'), 'mocap');
  const L = require('./mocaplib');
  const sub = pos[0] || 'list';
  const dirs = opt.folder && opt.folder !== true ? [path.resolve(opt.folder)] : [];
  const use = 'rigkit anim <character> from-mocap <clip> --state <state> --apply';
  const line = (c) => `  ${String(c.id).padEnd(20)} ${c.title}${c.loop ? ' (loop' + (c.seconds ? `, ${c.seconds}s` : '') + ')' : c.seconds ? ` (${c.seconds}s)` : ''}  ${c.source}${c.where && c.where !== 'embedded' ? `  [${c.where}]` : ''}`;
  if (sub === 'list' || sub === 'search') {
    const q = sub === 'search' ? pos.slice(1).join(' ') : '';
    if (sub === 'search' && !q) throw new Error('mocap search <words> (e.g. "drunk walk", "jump", "dance")');
    const r = L.search(q, { dirs, limit: opt.all ? 1e9 : opt.limit ? +opt.limit : sub === 'list' ? 1e9 : 40 });
    return out(r, opt.json, () => [
      ...r.clips.map(line),
      r.total > r.clips.length ? `  ... ${r.total - r.clips.length} more (--all)` : '',
      `${r.total} clip${r.total === 1 ? '' : 's'}${sub === 'list' ? ' ship with rigkit (search also looks through CMU’s 2,435 clips)' : ''}. Use one: ${use}`,
      'Credits: rigkit mocap credits',
    ].filter(Boolean).join('\n'));
  }
  if (sub === 'get') {
    const r = L.resolve(pos[1], root, { say: (m) => console.error(m) });
    return out({ file: r.file, clip: r.clip }, opt.json, () => r.file);
  }
  if (sub === 'credits') return out(L.credits(), opt.json, () => Object.entries(L.credits()).map(([k, v]) => `${k}: ${v}`).join('\n'));
  // For rigkit's own library: measure each shipped clip's side/front view into mocap/index.json.
  if (sub === 'measure') { const n = L.measure({ say: (m) => console.error(m) }); return out({ measured: n }, opt.json, () => `measured the view of ${n} clips into mocap/index.json`); }
  throw new Error(`mocap: unknown command "${sub}" (list, search <words>, get <clip>, credits, measure)`);
}

module.exports = { ezatiPack, ezatiApply, carryState, rolesOf, mocapCmd, parseArgs, checkFlags, knownFlags, partsCmd, animCmd, rigCmd, behaviorCmd, askCmd, drawCmd, runBehavior, mermaid, diff, tOf };
