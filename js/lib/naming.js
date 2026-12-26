// Keys and labels (docs/design/keys-and-labels.md). Every thing in a project has
// a key, which files, references and the runtime use and which never changes
// on a rename, and a label, which is what people see and type: any text.
// Renaming sets the label; nothing that refers to the thing changes.
//
// Where labels live:
//   part, state, expression, option, shape, character
//       <character folder>/edits/labels.json: parts at the top as before
//       ({"armL": "Left arm"}), the rest under "_":
//       {"_": {"character": "Pip", "states": {"walk": "Stroll"},
//              "expressions": {"mouth": "Mouth"}, "options": {"mouth": {"smile": "Grin"}},
//              "shapes": {"blink": "Blink"}}}
//   scenario     its title;  actor, effect, nest: their "label"
//   node         a behavior node's "label"
//   input, action, event, var   rigkit.project.json "labels": {"actions": {...}}
//
// Until a label is set, the label is made from the key ("walkTired" -> "Walk tired").
'use strict';
const fs = require('fs');
const path = require('path');

const MAX = 40;
const KINDS = ['character', 'part', 'state', 'expression', 'option', 'shape', 'scenario', 'actor', 'node', 'input', 'action', 'event', 'var'];
const PROJECT_KINDS = { input: 'inputs', action: 'actions', event: 'events', var: 'vars' };
const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim();
const made = (key) => { const w = words(key).split(' ').map((x, i) => (i && !/^([A-Z0-9]{2,}|[A-Z])$/.test(x) ? x.toLowerCase() : x)).join(' '); return w.charAt(0).toUpperCase() + w.slice(1); };
const clean = (t) => { const s = String(t == null ? '' : t).trim(); if (s.length > MAX) throw new Error(`a label is at most ${MAX} characters`); return s; };

// A key for something new, from the name it's given: lowercase-hyphen words, -2 if taken.
function keyFor(name, taken = []) {
  const base = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'n$1') || 'item';
  const has = new Set(taken);
  if (!has.has(base)) return base;
  for (let i = 2; ; i++) if (!has.has(`${base}-${i}`)) return `${base}-${i}`;
}

// The thing a person named: its key, or the one thing whose label it is. list: [{key, label}]
function resolve(text, list, what = 'thing') {
  const t = String(text || '').trim();
  if (!t) throw new Error(`which ${what}? (${list.map((x) => x.key).join(', ') || 'none'})`);
  const byKey = list.find((x) => x.key === t);
  if (byKey) return byKey.key;
  const low = t.toLowerCase();
  const hits = list.filter((x) => String(x.label).toLowerCase() === low);
  if (hits.length === 1) return hits[0].key;
  if (hits.length > 1) throw new Error(`"${t}" is the label of several: ${hits.map((x) => x.key).join(', ')}; use the key`);
  throw new Error(`no ${what} "${t}" (${list.map((x) => (x.label !== x.key ? `${x.key} "${x.label}"` : x.key)).join(', ') || 'none'})`);
}

// ---- where each kind's things and labels are --------------------------------------------
const E = () => require('./edits');
function charLabels(ch) { return E().read(ch, 'labels'); }
function more(ch) { const s = charLabels(ch); return s._ && typeof s._ === 'object' ? s._ : {}; }
function setMore(ch, fn) {
  const saved = charLabels(ch), m = JSON.parse(JSON.stringify(saved._ || {}));
  fn(m);
  for (const k of Object.keys(m)) if (m[k] && typeof m[k] === 'object' && !Object.keys(m[k]).length) delete m[k];
  if (Object.keys(m).length) saved._ = m; else delete saved._;
  E().write(ch, 'labels', saved);
}
const section = (m, k) => (m[k] = m[k] || {});

function statesOf(cfg, ch) {
  const st = require('./config').setupFor(cfg, ch);
  const names = new Set(Object.keys(st.states || {}));
  for (const k of Object.keys(E().read(ch, 'poses'))) names.add(k);
  return [...names];
}
function expressionsOf(cfg, ch) {
  const out = {};
  let sw = {}; try { const st = require('./config').setupFor(cfg, ch); sw = typeof st.switches === 'function' ? st.switches(ch.options || {}) : st.switches || {}; } catch (e) { /* not drawn */ }
  for (const src of [sw, E().read(ch, 'expressions')]) for (const [g, d] of Object.entries(src)) for (const o of Object.keys((d && d.options) || {})) (out[g] = out[g] || []).includes(o) || out[g].push(o);
  try { for (const v of require('./ops').variantList(cfg, ch)) (out[v.group] = out[v.group] || []).includes(v.option) || out[v.group].push(v.option); } catch (e) { /* no part edits */ }
  return out;
}

// Every thing of a kind, with its label. -> [{key, label, set (a label was given)}]
function list(ctx, kind, of = {}) {
  const { cfg, cfgFile } = ctx;
  const ch = of.character ? charOf(cfg, of.character) : null;
  const need = () => { if (!ch) throw new Error(`${kind}: name the character`); return ch; };
  const row = (key, given) => ({ key, label: given || made(key), set: !!given });
  if (kind === 'character') return cfg.characters.map((c) => row(c.name, more(c).character));
  if (kind === 'part') {
    const c = need(), saved = charLabels(c);
    return Object.entries(require('./labels').all(require('./config').readRig(c), saved)).map(([k, v]) => ({ key: k, label: v.label, set: !v.auto }));
  }
  if (kind === 'state') { const c = need(), l = more(c).states || {}; return statesOf(cfg, c).map((k) => row(k, l[k])); }
  if (kind === 'expression') { const c = need(), l = more(c).expressions || {}; return Object.keys(expressionsOf(cfg, c)).map((k) => row(k, l[k])); }
  if (kind === 'option') {
    const c = need(); if (!of.expression) throw new Error('option: name the expression too');
    const ex = expressionsOf(cfg, c), g = resolve(of.expression, list(ctx, 'expression', of), 'expression');
    const l = ((more(c).options || {})[g]) || {};
    return (ex[g] || []).map((k) => row(k, l[k]));
  }
  if (kind === 'shape') { const c = need(), l = more(c).shapes || {}; return require('./ops').keyList(cfg, c).map((k) => row(k.name, l[k.name])); }
  if (kind === 'scenario') { const SC = require('./scenario'); return SC.list(cfgFile).map((x) => { const s = SC.read(cfgFile, x.name); return { key: x.name, label: s.title || x.name, set: !!s.title && s.title !== x.name }; }); }
  if (kind === 'actor') {
    if (!of.scenario) throw new Error('actor: name the scenario');
    const SC = require('./scenario'), s = SC.read(cfgFile, resolve(of.scenario, list(ctx, 'scenario'), 'scenario'));
    return [...s.actors, ...s.overlays, ...(s.nests || [])].map((a) => row(a.id, a.label));
  }
  if (kind === 'node') { const e = behaviorOf(cfg, of.behavior); const doc = require('./behavior').read(e); return Object.entries(doc.nodes || {}).map(([k, n]) => row(k, n && n.label)); }
  if (PROJECT_KINDS[kind]) {
    const l = (projectLabels(cfgFile)[PROJECT_KINDS[kind]]) || {};
    let keys = [];
    if (kind === 'input') { const s = new Set(); for (const c of cfg.characters) { try { const st = require('./config').setupFor(cfg, c); const ins = typeof st.inputs === 'function' ? st.inputs(c.options || {}) : st.inputs || {}; Object.keys(ins).forEach((k) => s.add(k)); } catch (e) { /* not drawn */ } Object.keys(E().read(c, 'inputs')).forEach((k) => s.add(k)); } keys = [...s]; }
    else { const sp = require('./behavior').spec(cfg), v = sp[PROJECT_KINDS[kind]]; keys = Array.isArray(v) ? v : Object.keys(v || {}); }
    return keys.map((k) => row(k, l[k]));
  }
  throw new Error(`a kind is one of ${KINDS.join(', ')}`);
}

function charOf(cfg, name) {
  const key = resolve(name, cfg.characters.map((c) => ({ key: c.name, label: more(c).character || made(c.name) })), 'character');
  return cfg.characters.find((c) => c.name === key);
}
function behaviorOf(cfg, id) {
  const files = require('./behavior').files(cfg);
  if (!id && files.length === 1) return files[0];
  const e = files.find((f) => f.id === id) || files.find((f) => f.id === `project:${id}`);
  if (!e) throw new Error(`node: name the behavior (${files.map((f) => f.id).join(', ') || 'none'})`);
  return e;
}
function projectLabels(cfgFile) { try { return (require('./project').read(cfgFile) || {}).labels || {}; } catch (e) { return {}; } }

// Sets (or, with an empty text, clears) a label. -> {kind, key, label}
function setLabel(ctx, kind, key, text, of = {}) {
  const { cfg, cfgFile } = ctx;
  text = clean(text);
  const k = resolve(key, list(ctx, kind, of), kind);
  const put = (obj, name) => { if (text && text !== made(name)) obj[name] = text; else delete obj[name]; };
  if (kind === 'character') setMore(cfg.characters.find((c) => c.name === k), (m) => { if (text && text !== made(k)) m.character = text; else delete m.character; });
  else if (kind === 'part') {
    const c = charOf(cfg, of.character), saved = charLabels(c);
    const auto = require('./labels').all(require('./config').readRig(c), {})[k];
    if (text && (!auto || text !== auto.label)) saved[k] = text; else delete saved[k];
    E().write(c, 'labels', saved);
  } else if (kind === 'state') setMore(charOf(cfg, of.character), (m) => put(section(m, 'states'), k));
  else if (kind === 'expression') setMore(charOf(cfg, of.character), (m) => put(section(m, 'expressions'), k));
  else if (kind === 'option') { const g = resolve(of.expression, list(ctx, 'expression', of), 'expression'); setMore(charOf(cfg, of.character), (m) => { const o = section(m, 'options'); put(o[g] = o[g] || {}, k); if (!Object.keys(o[g]).length) delete o[g]; }); }
  else if (kind === 'shape') setMore(charOf(cfg, of.character), (m) => put(section(m, 'shapes'), k));
  else if (kind === 'scenario') { const SC = require('./scenario'); SC.write(cfgFile, { ...SC.read(cfgFile, k), title: text || k }); }
  else if (kind === 'actor') {
    const SC = require('./scenario'), name = resolve(of.scenario, list(ctx, 'scenario'), 'scenario'), s = SC.read(cfgFile, name);
    for (const a of [...s.actors, ...s.overlays, ...(s.nests || [])]) if (a.id === k) { if (text && text !== made(k)) a.label = text; else delete a.label; }
    SC.write(cfgFile, s);
  } else if (kind === 'node') {
    const BH = require('./behavior'), e = behaviorOf(cfg, of.behavior), doc = BH.read(e);
    if (text && text !== made(k)) doc.nodes[k].label = text; else delete doc.nodes[k].label;
    require('./ops').saveBehavior(e, doc);
  } else if (PROJECT_KINDS[kind]) {
    const P = require('./project'), p = P.read(cfgFile) || {}, labels = { ...(p.labels || {}) }, sec = { ...(labels[PROJECT_KINDS[kind]] || {}) };
    put(sec, k);
    if (Object.keys(sec).length) labels[PROJECT_KINDS[kind]] = sec; else delete labels[PROJECT_KINDS[kind]];
    P.write(cfgFile, { ...p, labels });
  }
  const now = list(ctx, kind, of).find((x) => x.key === k);
  return { kind, key: k, label: now ? now.label : text };
}

// Every label in a character (or the project's own kinds and characters). -> {kind: [{key, label, set}]}
function all(ctx, character) {
  const out = {};
  if (character) {
    for (const kind of ['part', 'state', 'expression', 'shape']) { try { out[kind] = list(ctx, kind, { character }); } catch (e) { out[kind] = []; } }
    const ex = (() => { try { return expressionsOf(ctx.cfg, charOf(ctx.cfg, character)); } catch (e) { return {}; } })();
    out.option = Object.keys(ex).flatMap((g) => list(ctx, 'option', { character, expression: g }).map((x) => ({ ...x, expression: g })));
    return out;
  }
  for (const kind of ['character', 'scenario', 'input', 'action', 'event', 'var']) { try { out[kind] = list(ctx, kind); } catch (e) { out[kind] = []; } }
  return out;
}

// ---- changing a key: deliberate and rare; every reference is rewritten -----------------
const KEY_RE = /^[A-Za-z][\w-]{0,40}$/;
const REKEYABLE = ['character', 'part', 'state', 'expression', 'option', 'scenario', 'actor', 'node'];
const swapKey = (o, a, b) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k === a ? b : k, v]));
// What a step's actor is in a behavior file: the character it moves.
function eachStateStep(cfg, ch, fn) {
  const BH = require('./behavior'), OPS = require('./ops'), out = [];
  for (const e of BH.files(cfg)) {
    if (!e.exists) continue;
    const doc = BH.read(e); let hit = false;
    const own = e.id === ch.name;
    for (const n of Object.values(doc.nodes || {})) for (const st of (n.steps || [])) if (st.do === 'state' && ((own && (!st.actor || st.actor === ch.name)) || st.actor === ch.name) && fn(st)) hit = true;
    if (hit) { OPS.saveBehavior(e, doc); out.push(`behavior ${e.name || e.id}`); }
  }
  return out;
}
function eachActorOf(cfgFile, character, fn) {
  const SC = require('./scenario'), out = [];
  for (const x of SC.list(cfgFile)) {
    const s = SC.read(cfgFile, x.name); let hit = false;
    for (const a of s.actors) if (a.character === character && fn(a, s)) hit = true;
    if (hit) { SC.write(cfgFile, s); out.push(`scenario ${x.name}`); }
  }
  return out;
}

// -> {kind, from, to, changed: [what was rewritten], warnings}
function rekey(ctx, kind, key, to, of = {}) {
  const { cfg, cfgFile } = ctx;
  if (!REKEYABLE.includes(kind)) throw new Error(`keys can be changed for ${REKEYABLE.join(', ')}; ${kind}s have keys set in the project's code: give it a label instead`);
  if (kind === 'character') { const r = require('./charkey').rekey(cfgFile, cfg, charOf(cfg, key), to); return { kind, from: r.from, to: r.to, changed: r.changed, warnings: r.notes }; }
  to = String(to || '').trim();
  if (!KEY_RE.test(to)) throw new Error(`"${to}" isn't a key: a letter, then letters, digits, - or _`);
  const from = resolve(key, list(ctx, kind, of), kind);
  if (from === to) return { kind, from, to, changed: [], warnings: [] };
  if (list(ctx, kind, of).some((x) => x.key === to)) throw new Error(`there's a ${kind} with the key "${to}" already`);
  const changed = [], warnings = [];
  if (kind === 'part') {
    const ch = charOf(cfg, of.character), r = require('./names').rename(cfg, ch, from, to);
    changed.push(...r.changed); warnings.push(...r.warnings);
  } else if (kind === 'state') {
    const ch = charOf(cfg, of.character), poses = E().read(ch, 'poses'), code = require('./config').setupFor(cfg, ch, { edits: false });
    const fromCode = Object.keys(typeof code.states === 'function' ? code.states(ch.options || {}) : code.states || {});
    if (fromCode.includes(from)) throw new Error(`the animation "${from}" comes from the project's code (its preset or rigkit.config.js): give it a label instead`);
    if (poses[from]) { const np = swapKey(poses, from, to); for (const e of Object.values(np)) if (e && e.after === from) e.after = to; E().write(ch, 'poses', np); changed.push('poses.json'); }
    setMore(ch, (m) => { if (m.states && m.states[from]) m.states = swapKey(m.states, from, to); });
    changed.push(...eachActorOf(cfgFile, ch.name, (a) => { let h = false; for (const c of a.clips || []) if (c.state === from) { c.state = to; h = true; } return h; }));
    changed.push(...eachStateStep(cfg, ch, (stp) => (stp.state === from ? ((stp.state = to), true) : false)));
    warnings.push(`code outside rigkit that plays it by its old key (setState('${from}')) won't follow`);
  } else if (kind === 'expression' || kind === 'option') {
    const ch = charOf(cfg, of.character), ex = E().read(ch, 'expressions');
    const g = kind === 'expression' ? from : resolve(of.expression, list(ctx, 'expression', of), 'expression');
    if (!ex[g]) throw new Error(`the expression "${g}" comes from the project's code or a shape variant: give it a label instead`);
    if (kind === 'expression') { E().write(ch, 'expressions', swapKey(ex, from, to)); }
    else { if (!(ex[g].options || {})[from]) throw new Error(`the option "${from}" comes from the project's code: give it a label instead`); ex[g].options = swapKey(ex[g].options, from, to); if (ex[g].default === from) ex[g].default = to; E().write(ch, 'expressions', ex); }
    changed.push('expressions.json');
    const poses = E().read(ch, 'poses'); let pc = false;
    const fix = (v) => (Array.isArray(v) ? v.map((k) => (k && k.v === from ? ((pc = true), { ...k, v: to }) : k)) : v === from ? ((pc = true), to) : v);
    for (const e of Object.values(poses)) {
      if (!e || !e.switches) continue;
      if (kind === 'expression' && e.switches[from] !== undefined) { e.switches = swapKey(e.switches, from, to); pc = true; }
      if (kind === 'option' && e.switches[g] !== undefined) e.switches[g] = fix(e.switches[g]);
    }
    if (pc) { E().write(ch, 'poses', poses); changed.push('poses.json'); }
    const PE = require('./partedits'), dir = path.dirname(ch.rig), pe = PE.read(dir); let tc = false;
    for (const x of Object.values(pe.parts || {})) if (x.add) {
      if (kind === 'expression' && x.add.group === from) { x.add.group = to; tc = true; }
      if (kind === 'option' && x.add.group === g && x.add.option === from) { x.add.option = to; tc = true; }
    }
    if (tc) { PE.write(dir, pe); changed.push('parts.json'); }
    setMore(ch, (m) => {
      if (kind === 'expression') { if (m.expressions) m.expressions = swapKey(m.expressions, from, to); if (m.options && m.options[from]) m.options = swapKey(m.options, from, to); }
      else if (m.options && m.options[g]) m.options[g] = swapKey(m.options[g], from, to);
    });
    changed.push(...eachActorOf(cfgFile, ch.name, (a) => {
      let h = false;
      if (kind === 'expression' && a.keys && a.keys[`switch:${from}`]) { a.keys = swapKey(a.keys, `switch:${from}`, `switch:${to}`); h = true; }
      if (kind === 'option' && a.keys && a.keys[`switch:${g}`]) a.keys[`switch:${g}`] = a.keys[`switch:${g}`].map((k) => (k[1] === from ? ((h = true), [k[0], to, ...k.slice(2)]) : k));
      return h;
    }));
  } else if (kind === 'scenario') {
    const SC = require('./scenario'), s = SC.read(cfgFile, from);
    SC.write(cfgFile, { ...s, name: to, title: s.title && s.title !== from ? s.title : s.title || from });
    fs.rmSync(SC.fileOf(cfgFile, from), { force: true });
    const A = SC.assetsOf(cfgFile, from), B = SC.assetsOf(cfgFile, to);
    if (fs.existsSync(A) && A !== B) fs.renameSync(A, B);
    changed.push(`scenarios/${to}.json`);
    for (const x of SC.list(cfgFile)) {
      const o = SC.read(cfgFile, x.name); let h = false;
      for (const n of o.nests || []) if (n.scenario === from) { n.scenario = to; h = true; }
      if (h) { SC.write(cfgFile, o); changed.push(`scenario ${x.name}`); }
    }
  } else if (kind === 'actor') {
    const SC = require('./scenario'), name = resolve(of.scenario, list(ctx, 'scenario'), 'scenario'), s = SC.read(cfgFile, name);
    for (const a of [...s.actors, ...s.overlays, ...(s.nests || [])]) if (a.id === from) { if (!a.label) a.label = made(from); a.id = to; }
    SC.write(cfgFile, s); changed.push(`scenario ${name}`);
  } else if (kind === 'node') {
    const BH = require('./behavior'), e = behaviorOf(cfg, of.behavior), doc = BH.read(e);
    doc.nodes = swapKey(doc.nodes, from, to);
    if (!doc.nodes[to].label) doc.nodes[to].label = made(from);
    for (const ed of doc.edges || []) { if (ed.from === from) ed.from = to; if (ed.to === from) ed.to = to; }
    if (doc.start === from) doc.start = to;
    require('./ops').saveBehavior(e, doc); changed.push(`behavior ${e.name || e.id}`);
  }
  return { kind, from, to, changed: [...new Set(changed)], warnings };
}

function validateLabels(labels) {
  if (labels == null) return;
  if (typeof labels !== 'object' || Array.isArray(labels)) throw new Error('labels: {inputs|actions|events|vars: {key: label}}');
  for (const [sec, m] of Object.entries(labels)) {
    if (!Object.values(PROJECT_KINDS).includes(sec)) throw new Error(`labels.${sec}: one of ${Object.values(PROJECT_KINDS).join(', ')}`);
    for (const [k, v] of Object.entries(m || {})) if (typeof v !== 'string' || !v.trim() || v.length > MAX) throw new Error(`labels.${sec}.${k}: a label of 1 to ${MAX} characters`);
  }
}

const USAGE = `rigkit label <kind> [where] <key or label> "<new label>"   rename: sets the label (the key, and everything using it, stay)
  kinds and where:  character <c> | part|state|expression|shape <character> <x> | option <character> <expression> <x>
                    scenario <s> | actor <scenario> <x> | node [behavior] <x> | input|action|event|var <x>
  an empty label ("") goes back to the one made from the key
rigkit labels [character] [--json]   every key and its label
rigkit rekey <kind> [where] <key or label> <new-key>   changes a key on purpose: every file that uses it is rewritten
  (parts, states, expressions, options, scenarios, actors, behavior nodes; the label stays what people saw)`;

module.exports = { KINDS, MAX, REKEYABLE, keyFor, resolve, made, list, setLabel, rekey, all, validateLabels, USAGE };
