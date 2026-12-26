// Scenarios: sequences of the project's characters on one stage, like a
// video editor's sequences. Each is scenarios/<name>.json beside
// rigkit.config.js (its pictures and sounds in scenarios/<name>/), played
// by js/runtime/scenario.js. The studio's Scenarios tab, `rigkit scenario`
// and the MCP tool rigkit_scenario all edit the same files through the
// operations here, and export them as a standalone page (HTML) or a video
// (MP4: headless Chromium for the frames, ffmpeg for the encode and sound).
'use strict';
const fs = require('fs');
const path = require('path');

const FORMAT = 1;
const NAME = /^[a-z][a-z0-9-]*$/;
const PROPS = ['x', 'y', 'scale', 'rot', 'opacity', 'z', 'flip']; // flip: true faces the other way (steps, never eases)
const CAMERA = ['x', 'y', 'zoom', 'rot', 'shake'];
// Overlays (effects): pictures, text and boxes. These can be keyed; NUMERIC ease.
const OVERLAY = ['x', 'y', 'width', 'height', 'scale', 'rot', 'opacity', 'z', 'text', 'size', 'color', 'fill', 'line', 'lineWidth', 'radius'];
const OVERLAY_NUM = ['x', 'y', 'width', 'height', 'scale', 'rot', 'opacity', 'z', 'size', 'lineWidth'];
const EASES = ['linear', 'in', 'out', 'inout', 'back', 'hold'];
const KIT = path.join(__dirname, '..', '..');

const dirOf = (cfgFile) => path.join(path.dirname(cfgFile), 'scenarios');
const fileOf = (cfgFile, name) => path.join(dirOf(cfgFile), name + '.json');
const assetsOf = (cfgFile, name) => path.join(dirOf(cfgFile), name);
const ML = () => require('./medialib'); // the pictures and sounds every scenario can use
const r3 = (v) => Math.round(v * 1000) / 1000;

function blank(name, o = {}) {
  return {
    'rigkit-scenario': FORMAT, name, title: o.title || name,
    width: +o.width || 1920, height: +o.height || 1080, fps: +o.fps || 24, duration: +o.duration || 10,
    background: o.background || '#ffffff', backdrop: null,
    actors: [], overlays: [], camera: { keys: {} }, markers: [], captions: [], audio: [], nests: [],
  };
}

function list(cfgFile) {
  const d = dirOf(cfgFile);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => {
    const name = f.slice(0, -5);
    try { const s = read(cfgFile, name); return { name, title: s.title || name, duration: s.duration, width: s.width, height: s.height, fps: s.fps, actors: s.actors.map((a) => a.character) }; } catch (e) { return { name, error: e.message }; }
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function read(cfgFile, name) {
  const f = fileOf(cfgFile, name);
  if (!NAME.test(name || '') || !fs.existsSync(f)) throw new Error(`there's no scenario called ${name}${list0(cfgFile)}`);
  return normalize(JSON.parse(fs.readFileSync(f, 'utf8')), name);
}
function list0(cfgFile) { const l = fs.existsSync(dirOf(cfgFile)) ? fs.readdirSync(dirOf(cfgFile)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []; return l.length ? ` (there are: ${l.join(', ')})` : ' (there are none yet)'; }

// Fills in what's missing and sorts keys and clips by time.
function normalize(s, name) {
  const b = blank(name || s.name);
  const out = { ...b, ...s, 'rigkit-scenario': FORMAT, name: name || s.name };
  out.camera = { keys: { ...((s.camera || {}).keys || {}) } };
  for (const k of ['markers', 'captions', 'audio', 'actors', 'overlays', 'nests']) out[k] = Array.isArray(s[k]) ? s[k] : [];
  delete out.nested; // filled in for playing, never saved
  const sortKeys = (o) => { for (const k of Object.keys(o)) o[k] = (o[k] || []).filter((x) => Array.isArray(x) && x.length >= 2).sort((a, b) => a[0] - b[0]); return o; };
  sortKeys(out.camera.keys);
  out.actors = out.actors.map((a) => ({ ...a, clips: (a.clips || []).slice().sort((x, y) => x.t - y.t), keys: sortKeys({ ...(a.keys || {}) }), inputs: sortKeys({ ...(a.inputs || {}) }) }));
  out.overlays = out.overlays.map((o) => ({ ...o, keys: sortKeys({ ...(o.keys || {}) }) }));
  for (const k of ['markers', 'captions', 'audio']) out[k].sort((a, b) => a.t - b.t);
  return out;
}

// Problems a scenario has against the project: [{problem}] (warnings, not errors).
const missing = (f) => (ML().fileIn(f) ? `${ML().fileIn(f)} isn't in the project's library` : `${f} isn't in the scenario's folder`);
function check(cfgFile, s) {
  const out = [];
  let cfg = null;
  try { cfg = require('./config').load(cfgFile); } catch (e) { return [`the project's settings didn't load: ${e.message}`]; }
  const ids = new Set();
  for (const a of s.actors) {
    if (ids.has(a.id)) out.push(`two actors are called ${a.id}`);
    ids.add(a.id);
    const ch = cfg.characters.find((c) => c.name === a.character);
    if (!ch) { out.push(`${a.id}: there's no character called ${a.character}`); continue; }
    if (!fs.existsSync(path.join(cfg.out, ch.name + '.rigkit.js'))) out.push(`${a.character} isn't built yet: build it to see it here`);
    let states = null;
    try { states = Object.keys(require('./config').setupFor(cfg, ch).states); } catch (e) { /* not drawn */ }
    if (states) for (const c of a.clips) if (!states.includes(c.state)) out.push(`${a.id} at ${c.t}s: ${a.character} has no animation called ${c.state}`);
  }
  for (const x of s.audio) if (x.file && !/^(https?:|data:)/.test(x.file) && !fs.existsSync(path.join(assetsOf(cfgFile, s.name), x.file))) out.push(`the sound ${missing(x.file)}`);
  for (const o of s.overlays) if (o.file && !/^(https?:|data:)/.test(o.file) && !fs.existsSync(path.join(assetsOf(cfgFile, s.name), o.file))) out.push(`${o.id}: the picture ${missing(o.file)}`);
  for (const o of s.overlays) if (ids.has(o.id)) out.push(`${o.id} names an actor and an effect`);
  for (const n of s.nests || []) {
    if (ids.has(n.id)) out.push(`${n.id} names an actor or effect and a placed scenario`);
    if (!fs.existsSync(fileOf(cfgFile, n.scenario))) { out.push(`${n.id}: there's no scenario called ${n.scenario}`); continue; }
    if (loops(cfgFile, s.name, n.scenario)) { out.push(`${n.id}: ${n.scenario} holds ${s.name} again, a loop; it isn't played`); continue; }
    if (n.out != null && n.in != null && n.out <= n.in) out.push(`${n.id}: it ends before it starts`);
    try { for (const w of check(cfgFile, read(cfgFile, n.scenario))) out.push(`in ${n.scenario}: ${w}`); } catch (e) { /* read failed above */ }
  }
  if (s.backdrop && !/^(https?:|data:)/.test(s.backdrop) && !fs.existsSync(path.join(assetsOf(cfgFile, s.name), s.backdrop))) out.push(`the backdrop ${missing(s.backdrop)}`);
  return out;
}

// A character's animation names, idle first (none when it isn't there or not drawn).
function statesOf(cfgFile, character) {
  try {
    const C = require('./config'), cfg = C.load(cfgFile);
    const ch = cfg.characters.find((c) => c.name === character);
    const names = ch ? Object.keys(C.setupFor(cfg, ch).states) : [];
    return names.includes('idle') ? ['idle', ...names.filter((n) => n !== 'idle')] : names;
  } catch (e) { return []; }
}

// Saves it (the old one is kept in .rigkit/scenarios: the last 20 per scenario).
function write(cfgFile, s) {
  const n = normalize(s, s.name);
  if (!NAME.test(n.name)) throw new Error('name a scenario with lowercase letters, digits and -, starting with a letter');
  const f = fileOf(cfgFile, n.name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f)) {
    const keep = path.join(path.dirname(cfgFile), '.rigkit', 'scenarios');
    fs.mkdirSync(keep, { recursive: true });
    // Named by time; two saves in the same millisecond get the next number, not the same file.
    let at = Date.now();
    while (fs.existsSync(path.join(keep, `${n.name}.${at}.json`))) at++;
    fs.copyFileSync(f, path.join(keep, `${n.name}.${at}.json`));
    const old = fs.readdirSync(keep).filter((x) => x.startsWith(n.name + '.') && /^\d+$/.test(x.slice(n.name.length + 1, -5))).sort();
    for (const x of old.slice(0, Math.max(0, old.length - 20))) fs.rmSync(path.join(keep, x), { force: true });
  }
  fs.writeFileSync(f, JSON.stringify(n, null, 2) + '\n');
  try { require('./actions').record(path.dirname(cfgFile), { type: 'scenario', scenario: n.name }); } catch (e) { /* the log is optional */ }
  return n;
}

// ---- operations (one change each; the studio, CLI and MCP share them) ----
const num = (v, what) => { const x = +v; if (!Number.isFinite(x)) throw new Error(`${what} is a number`); return x; };
const overlayOf = (s, id) => { const o = s.overlays.find((x) => x.id === id); if (!o) throw new Error(`there's no effect ${id} (${s.overlays.map((x) => x.id).join(', ') || 'none yet'})`); return o; };
const taken = (s, id) => s.actors.some((a) => a.id === id) || s.overlays.some((o) => o.id === id) || (s.nests || []).some((n) => n.id === id);
const nestOf = (s, id) => { const n = (s.nests || []).find((x) => x.id === id); if (!n) throw new Error(`there's no scenario placed as ${id} (${(s.nests || []).map((x) => x.id).join(', ') || 'none yet'})`); return n; };
const NEST = ['t', 'in', 'out', 'x', 'y', 'scale', 'z'];

// The scenarios a scenario places (and those they place), by name, ready for
// the player: their pictures and sounds point into their own folders, or are
// put inside when embed. Missing ones and loops are left out (check says so).
function nestedOf(cfgFile, s, { embed = false } = {}) {
  const out = {};
  const walk = (x, seen) => {
    for (const n of x.nests || []) {
      if (out[n.scenario] || seen.has(n.scenario)) continue;
      let inner; try { inner = read(cfgFile, n.scenario); } catch (e) { continue; }
      const dir = assetsOf(cfgFile, inner.name);
      const fix = (f) => (!f || /^(https?:|data:|\/)/.test(f) ? f : embed ? (fs.existsSync(path.join(dir, f)) ? dataUri(path.join(dir, f)) : f) : `../${inner.name}/${f}`);
      for (const a of inner.audio) a.file = fix(a.file);
      for (const o of inner.overlays) if (o.file) o.file = fix(o.file);
      out[n.scenario] = inner;
      walk(inner, new Set([...seen, n.scenario]));
    }
  };
  walk(s, new Set([s.name]));
  return out;
}
// Does placing `inner` in `outer` make a loop (outer inside itself)?
function loops(cfgFile, outer, inner) {
  const seen = new Set();
  const go = (name) => { if (name === outer) return true; if (seen.has(name)) return false; seen.add(name); let x; try { x = read(cfgFile, name); } catch (e) { return false; } return (x.nests || []).some((n) => go(n.scenario)); };
  return go(inner);
}
// An overlay setting's value: numbers for sizes and places, text as given.
function oval(k, v) {
  if (!OVERLAY.includes(k)) throw new Error(`${k} isn't an effect setting (${OVERLAY.join(', ')}, file, screen)`);
  if (OVERLAY_NUM.includes(k)) return num(v, k);
  if (k === 'radius') { const n = +v; return v !== '' && Number.isFinite(n) ? n : String(v); }
  return v == null ? '' : String(v);
}
const actorOf = (s, id) => { const a = s.actors.find((x) => x.id === id); if (!a) throw new Error(`there's no actor ${id} (${s.actors.map((x) => x.id).join(', ') || 'none yet'})`); return a; };
function setKey(keys, t, v, ease) {
  const i = keys.findIndex((k) => Math.abs(k[0] - t) < 1e-6);
  const k = ease && ease !== 'inout' ? [t, v, ease] : [t, v];
  if (i >= 0) keys[i] = k; else keys.push(k);
  keys.sort((a, b) => a[0] - b[0]);
}
// Where the backdrop picture goes on the stage: {x, y, width, height} (from an
// object or "x, y, width, height"); empty or null fills the frame.
function box(v) {
  if (v == null || v === '') return null;
  const a = typeof v === 'string' ? v.split(/[\s,]+/).filter(Boolean) : [v.x, v.y, v.width, v.height];
  if (a.length !== 4) throw new Error('backdropBox is x, y, width, height (stage pixels), or empty to fill the frame');
  const [x, y, width, height] = a.map((n, i) => num(n, ['x', 'y', 'width', 'height'][i]));
  if (width <= 0 || height <= 0) throw new Error("the backdrop's width and height are more than 0");
  return { x, y, width, height };
}
const flipOf = (v) => v === true || v === 'true' || v === 1 || v === '1' || v === -1 || v === '-1';
function value(v) { if (v === 'true') return true; if (v === 'false') return false; const n = +v; return v !== '' && Number.isFinite(n) ? n : v; }

// op: {do, ...} -> the changed scenario (not saved).
function apply(s, op) {
  s = JSON.parse(JSON.stringify(s));
  const t = op.t != null ? r3(num(op.t, 'the time')) : null;
  switch (op.do) {
    case 'batch': { for (const o of op.ops || []) s = apply(s, o); return s; }
    case 'set': {
      for (const [k, v] of Object.entries(op.values || {})) {
        if (!['title', 'width', 'height', 'fps', 'duration', 'background', 'backdrop', 'backdropBox'].includes(k)) throw new Error(`${k} isn't a scenario setting (title, width, height, fps, duration, background, backdrop, backdropBox)`);
        s[k] = k === 'backdropBox' ? box(v) : ['width', 'height', 'fps', 'duration'].includes(k) ? num(v, k) : v === '' ? null : v;
      }
      return s;
    }
    case 'actor-add': {
      const id = op.id || op.character;
      if (!NAME.test(id || '')) throw new Error('name an actor with lowercase letters, digits and -');
      if (taken(s, id)) throw new Error(`there's an actor or effect called ${id} already`);
      s.actors.push({ id, character: op.character, x: op.x != null ? num(op.x, 'x') : Math.round(s.width / 2), y: op.y != null ? num(op.y, 'y') : Math.round(s.height * 0.85), width: op.width != null ? num(op.width, 'width') : Math.round(s.height * 0.35), scale: 1, z: s.actors.length, clips: op.state ? [{ t: 0, state: op.state }] : [], keys: {}, inputs: {} });
      return s;
    }
    case 'actor-set': {
      const a = actorOf(s, op.id);
      for (const [k, v] of Object.entries(op.values || {})) {
        if (!['character', 'x', 'y', 'width', 'scale', 'rot', 'opacity', 'z', 'flip', 'blendMs', 'id'].includes(k)) throw new Error(`${k} isn't an actor setting`);
        if (k === 'id') { if (!NAME.test(v) || taken(s, v)) throw new Error(`can't rename ${a.id} to ${v}`); a.id = v; continue; }
        // The characters this slot has had stay listed, so it can switch back.
        if (k === 'character' && v !== a.character) a.cast = [...new Set([...(a.cast || []), a.character, v])];
        a[k] = k === 'character' ? v : k === 'flip' ? v === true || v === 'true' : num(v, k);
      }
      return s;
    }
    case 'actor-dup': {
      // Another slot with the same motion (to play two characters side by side).
      const a = actorOf(s, op.id), id = op.as || `${a.id}-2`;
      if (!NAME.test(id) || taken(s, id)) throw new Error(`can't make a copy called ${id}`);
      const b = JSON.parse(JSON.stringify(a));
      b.id = id; if (op.character) { b.cast = [...new Set([...(b.cast || []), b.character, op.character])]; b.character = op.character; }
      if (op.dx != null) b.x = r3(b.x + num(op.dx, 'dx'));
      s.actors.splice(s.actors.indexOf(a) + 1, 0, b);
      return s;
    }
    case 'actor-rm': { actorOf(s, op.id); s.actors = s.actors.filter((a) => a.id !== op.id); return s; }
    case 'actor-move': { const a = actorOf(s, op.id); const i = s.actors.indexOf(a); const j = Math.max(0, Math.min(s.actors.length - 1, i + (op.by || 0))); s.actors.splice(i, 1); s.actors.splice(j, 0, a); return s; }
    // Effects: a picture (file), text, or a box (fill, line, radius), centred on (x, y).
    case 'overlay-add': {
      const id = op.id;
      if (!NAME.test(id || '')) throw new Error('name an effect with lowercase letters, digits and -');
      if (taken(s, id)) throw new Error(`there's an actor or effect called ${id} already`);
      const o = { id, x: Math.round(s.width / 2), y: Math.round(s.height / 2), z: 100 };
      if (op.file) o.file = String(op.file);
      for (const [k, v] of Object.entries(op.values || {})) if (v != null && v !== '') o[k] = oval(k, v);
      if (op.screen) { o.screen = true; o.z = op.values && op.values.z != null ? o.z : 0; }
      if (!o.file && o.text == null && o.fill == null) o.fill = '#000000';
      if (o.fill != null && !o.file && o.text == null && o.width == null) { o.width = s.width; o.height = s.height; }
      o.keys = {};
      s.overlays.push(o);
      return s;
    }
    case 'overlay-set': {
      const o = overlayOf(s, op.id);
      for (const [k, v] of Object.entries(op.values || {})) {
        if (k === 'id') { if (!NAME.test(v) || taken(s, v)) throw new Error(`can't rename ${o.id} to ${v}`); o.id = v; continue; }
        if (k === 'screen') { o.screen = v === true || v === 'true'; continue; }
        if (k === 'file') { o.file = String(v); delete o.text; continue; }
        if (v == null || v === '') { delete o[k]; continue; }
        o[k] = oval(k, v);
      }
      return s;
    }
    case 'nest-add': {
      // Another scenario placed in this one: {scenario, id?, t?, in?, out?, x?, y?, scale?, z?}.
      if (!NAME.test(op.scenario || '')) throw new Error('which scenario to place (its name)');
      if (op.scenario === s.name) throw new Error('a scenario can\u2019t be placed in itself');
      const id = op.id || op.scenario;
      if (!NAME.test(id)) throw new Error('name it with lowercase letters, digits and -');
      if (taken(s, id)) throw new Error(`there's an actor, effect or placed scenario called ${id} already`);
      const n = { id, scenario: op.scenario, t: t != null ? t : 0 };
      for (const k of NEST.slice(1)) if (op[k] != null && op[k] !== '') n[k] = num(op[k], k);
      s.nests.push(n);
      return s;
    }
    case 'nest-set': {
      const n = nestOf(s, op.id);
      for (const [k, v] of Object.entries(op.values || {})) {
        if (k === 'scenario') { if (!NAME.test(v) || v === s.name) throw new Error('another scenario\u2019s name'); n.scenario = v; continue; }
        if (!NEST.includes(k)) throw new Error(`${k} isn't a setting of a placed scenario (${NEST.join(', ')})`);
        if (v === '' || v == null) { if (k === 't') n.t = 0; else delete n[k]; } else n[k] = r3(num(v, k));
      }
      return s;
    }
    case 'nest-rm': { nestOf(s, op.id); s.nests = s.nests.filter((n) => n.id !== op.id); return s; }
    case 'overlay-rm': { overlayOf(s, op.id); s.overlays = s.overlays.filter((o) => o.id !== op.id); return s; }
    case 'clip': {
      const a = actorOf(s, op.actor);
      a.clips = a.clips.filter((c) => Math.abs(c.t - t) > 1e-6);
      if (op.state) a.clips.push({ t, state: op.state });
      a.clips.sort((x, y) => x.t - y.t);
      return s;
    }
    case 'clip-move': {
      const a = actorOf(s, op.actor);
      const c = a.clips.find((x) => Math.abs(x.t - r3(num(op.from, 'from'))) < 1e-6);
      if (!c) throw new Error(`${a.id} has no clip at ${op.from}s`);
      a.clips = a.clips.filter((x) => x === c || Math.abs(x.t - t) > 1e-6);
      c.t = Math.max(0, t);
      a.clips.sort((x, y) => x.t - y.t);
      return s;
    }
    case 'key': case 'unkey': {
      const cam = op.target === 'camera';
      const ov = !cam && !s.actors.some((x) => x.id === op.target) && s.overlays.find((x) => x.id === op.target);
      const a = cam || ov ? null : actorOf(s, op.target);
      const input = !cam && !ov && !PROPS.includes(op.prop);
      if (cam && !CAMERA.includes(op.prop)) throw new Error(`the camera has ${CAMERA.join(', ')}`);
      if (ov && !OVERLAY.includes(op.prop)) throw new Error(`an effect has ${OVERLAY.join(', ')}`);
      if (op.ease && !EASES.includes(op.ease)) throw new Error(`ease is one of ${EASES.join(', ')}`);
      const into = cam ? s.camera.keys : ov ? ov.keys : input ? a.inputs : a.keys;
      if (ov && op.do === 'key') {
        // The first key on a setting keeps its value until then (a key at 0 holding it).
        if (!(into[op.prop] || []).length && t > 0 && ov[op.prop] != null) into[op.prop] = [[0, ov[op.prop], OVERLAY_NUM.includes(op.prop) ? 'inout' : 'hold']].map((k) => (k[2] === 'inout' ? [k[0], k[1]] : k));
        into[op.prop] = into[op.prop] || [];
        setKey(into[op.prop], t, oval(op.prop, op.value), op.ease);
        return s;
      }
      into[op.prop] = into[op.prop] || [];
      if (op.do === 'unkey') { into[op.prop] = into[op.prop].filter((k) => Math.abs(k[0] - t) > 1e-6); if (!into[op.prop].length) delete into[op.prop]; return s; }
      const v = op.prop === 'flip' && !input ? flipOf(op.value) : input ? value(String(op.value)) : num(op.value, op.prop);
      setKey(into[op.prop], t, v, op.prop === 'flip' && !input ? null : op.ease);
      return s;
    }
    case 'marker': { s.markers = s.markers.filter((m) => Math.abs(m.t - t) > 1e-6); if (op.name) s.markers.push({ t, name: op.name }); return s; }
    case 'caption': { s.captions = s.captions.filter((m) => Math.abs(m.t - t) > 1e-6); if (op.text) s.captions.push({ t, dur: op.dur != null ? num(op.dur, 'dur') : 2, text: op.text }); return s; }
    case 'audio': { s.audio = s.audio.filter((m) => !(m.file === op.file && (op.t == null || Math.abs(m.t - t) < 1e-6))); if (!op.remove) s.audio.push({ t: t || 0, file: op.file, gain: op.gain != null ? num(op.gain, 'gain') : 1 }); return s; }
    case 'shift': {
      // Everything at or after `t` moves by `by` seconds (making room, or closing a gap).
      const by = num(op.by, 'by'), mv = (x) => (x >= t ? r3(Math.max(0, x + by)) : x);
      const keys = (o) => { for (const k of Object.values(o)) for (const x of k) x[0] = mv(x[0]); };
      for (const a of s.actors) { for (const c of a.clips) c.t = mv(c.t); keys(a.keys); keys(a.inputs); }
      for (const o of s.overlays) keys(o.keys);
      keys(s.camera.keys);
      for (const k of ['markers', 'captions', 'audio', 'nests']) for (const x of s[k]) x.t = mv(x.t);
      if (by > 0) s.duration = r3(s.duration + by);
      return s;
    }
    default: throw new Error(`no operation "${op.do}"`);
  }
}

// ---- replacing a slot's character --------------------------------------------
// The animations a slot plays, put on another character: the ones it already
// has stay its own; the rest are copied from the slot's character by body
// part (same name, else same role). -> {states: [{state, how, parts?, missing?}], problems}
function carryTo(cfgFile, s, id, character) {
  const C = require('./cli'), cfg = require('./config').load(cfgFile);
  const a = actorOf(s, id);
  if (!cfg.characters.some((c) => c.name === character)) throw new Error(`there's no character called ${character}`);
  if (a.character === character) return { states: [], problems: [] };
  const from = cfg.characters.find((c) => c.name === a.character);
  const states = [...new Set(a.clips.map((c) => c.state))];
  const out = { states: [], problems: [] };
  for (const st of states) {
    if (!from) { out.problems.push(`${a.character} isn't in the project any more, so ${st} can't be copied`); continue; }
    const r = C.carryState(cfg, from, st, character, {});
    if (r.skipped && /has a "/.test(r.skipped)) out.states.push({ state: st, how: 'its own' });
    else if (r.skipped) { out.states.push({ state: st, how: 'not carried' }); out.problems.push(`${st}: ${r.skipped}`); }
    else {
      out.states.push({ state: st, how: 'copied', parts: r.parts.length, missing: r.missing, byRole: r.byRole });
      if (r.missing.length) out.problems.push(`${st}: ${character} has nothing matching ${r.missing.join(', ')}, so those stay still`);
      if (r.note) out.problems.push(r.note);
    }
  }
  // Its built art plays what it now has (and a character just imported has none yet).
  if (out.states.some((x) => x.how === 'copied') || !fs.existsSync(path.join(cfg.out, character + '.rigkit.js'))) {
    try { require('child_process').execFileSync(process.execPath, [path.join(KIT, 'bin', 'rigkit.js'), 'build', character, '--config', cfgFile], { stdio: 'pipe' }); } catch (e) { out.problems.push(`${character} didn't build: ${String(e.stderr || e.message).trim().split('\n').pop()}`); }
  }
  return out;
}

// ---- export ----------------------------------------------------------------
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' };
const dataUri = (f) => `data:${MIME[path.extname(f).toLowerCase()] || 'application/octet-stream'};base64,${fs.readFileSync(f).toString('base64')}`;

// The characters' built art modules: {character: file}.
function artFiles(cfgFile, s) {
  const cfg = require('./config').load(cfgFile);
  const out = {};
  const nested = Object.values(nestedOf(cfgFile, s));
  for (const a of [...s.actors, ...nested.flatMap((x) => x.actors)]) {
    if (out[a.character]) continue;
    const f = path.join(cfg.out, a.character + '.rigkit.js');
    if (!fs.existsSync(f)) throw new Error(`${a.character} isn't built yet: run rigkit build (or Build in the studio) first`);
    out[a.character] = f;
  }
  return out;
}

// One HTML file with everything in it: the runtime, the characters, the
// scenario, its pictures and sounds. Space or a click plays; R starts over;
// the controls and cursor hide while it plays (for screen recording).
// ?t=2.5 shows that moment; ?fit=0 shows it at its own size; ?captions=0.
function html(cfgFile, s, { embed = true } = {}) {
  const arts = artFiles(cfgFile, s);
  const spec = JSON.parse(JSON.stringify(s));
  if (embed) {
    const dir = assetsOf(cfgFile, s.name);
    const inline = (f) => (f && !/^(https?:|data:)/.test(f) && fs.existsSync(path.join(dir, f)) ? dataUri(path.join(dir, f)) : f);
    spec.backdrop = inline(spec.backdrop);
    for (const a of spec.audio) a.file = inline(a.file);
    for (const o of spec.overlays) if (o.file) o.file = inline(o.file);
  }
  spec.nested = nestedOf(cfgFile, s, { embed });
  const js = (f) => fs.readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script');
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(s.title || s.name)}</title>
<style>
  html, body { margin: 0; height: 100%; background: #111; overflow: hidden; }
  #wrap { position: absolute; inset: 0; }
  #stage { position: absolute; transform-origin: 0 0; }
  #bar { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; gap: 10px; align-items: center; padding: 8px 14px; border-radius: 999px; background: rgba(0,0,0,.7); color: #fff; font: 14px system-ui, sans-serif; }
  #bar button { font: inherit; color: inherit; background: rgba(255,255,255,.15); border: 0; border-radius: 999px; padding: 5px 14px; cursor: pointer; }
  #bar input { width: min(50vw, 480px); }
  body.playing #bar { display: none; } body.playing { cursor: none; }
</style></head>
<body><div id="wrap"><div id="stage"></div></div>
<div id="bar"><button id="play" type="button">▶ Play</button><input id="scrub" type="range" min="0" step="0.001" aria-label="Time"><span id="time"></span><span style="opacity:.7">Space plays · R restarts</span></div>
<script>${js(path.join(KIT, 'js', 'runtime', 'rigkit.js'))}</script>
${Object.values(arts).map((f) => `<script>${js(f)}</script>`).join('\n')}
<script>${js(path.join(KIT, 'js', 'runtime', 'scenario.js'))}</script>
<script>
(function () {
  var q = new URLSearchParams(location.search);
  var spec = ${JSON.stringify(spec).replace(/</g, '\\u003c')};
  var stage = document.getElementById('stage');
  stage.style.position = 'absolute';
  var sc = rigkit.scenario(stage, spec, { captions: q.get('captions') !== '0' });
  var fit = function () { var k = q.get('fit') === '0' ? 1 : Math.min(innerWidth / spec.width, innerHeight / spec.height); stage.style.left = Math.max(0, (innerWidth - spec.width * k) / 2) + 'px'; stage.style.top = Math.max(0, (innerHeight - spec.height * k) / 2) + 'px'; stage.style.transform = 'scale(' + k + ')'; };
  addEventListener('resize', fit); fit();
  var scrub = document.getElementById('scrub'), time = document.getElementById('time'), btn = document.getElementById('play');
  scrub.max = sc.duration;
  var shown = function (t) { scrub.value = t; time.textContent = t.toFixed(2) + ' / ' + sc.duration.toFixed(2) + 's'; };
  sc.onTime = shown;
  sc.onEnd = function () { document.body.classList.remove('playing'); btn.textContent = '▶ Play'; };
  var toggle = function () { if (sc.playing) { sc.pause(); document.body.classList.remove('playing'); btn.textContent = '▶ Play'; } else { document.body.classList.add('playing'); btn.textContent = '❚❚ Pause'; sc.play(); } };
  btn.onclick = toggle;
  scrub.oninput = function () { sc.pause(); document.body.classList.remove('playing'); shown(sc.seek(+scrub.value)); };
  addEventListener('keydown', function (e) { if (e.key === ' ') { e.preventDefault(); toggle(); } if (e.key === 'r' || e.key === 'R') { sc.pause(); shown(sc.seek(0)); document.body.classList.add('playing'); sc.play(); } });
  stage.addEventListener('click', toggle);
  window.scenario = sc;
  window.show = function (t) { return sc.seek(t); };
  shown(sc.seek(+(q.get('t') || 0)));
  window.ready = true;
})();
</script></body></html>
`;
}

// The video: every frame shown on the scenario's clock in headless Chromium,
// piped to ffmpeg; the sounds mixed in at their times. -> out
async function mp4(cfgFile, s, out, { log = () => {}, fps, from = 0, to = null, captions = true } = {}) {
  const R = require('./render');
  const { spawn, spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).error) throw new Error('making a video needs ffmpeg on the PATH (https://ffmpeg.org; e.g. brew install ffmpeg)');
  const root = path.dirname(cfgFile);
  const pw = R.find('playwright-core', root);
  if (!pw) throw new Error(`making a video needs headless Chromium: ${R.SETUP_HINT}`);
  const page0 = html(cfgFile, s);
  const { chromium } = require(pw);
  const { browser } = await R.launch(chromium);
  const W = s.width, H = s.height;
  fps = +fps || s.fps || 24;
  try {
    const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent(page0.replace('<body>', '<body class="playing">'), { waitUntil: 'load' });
    await page.evaluate(`var st=document.getElementById('stage');st.style.transform='none';st.style.left='0';st.style.top='0';document.getElementById('bar').remove();${captions ? '' : "document.querySelector('.rk-caption').hidden=true;"}`);
    await page.waitForFunction('window.ready === true');
    const dur = await page.evaluate('scenario.duration');
    const end = to != null ? Math.min(+to, dur) : dur;
    const n = Math.max(1, Math.round((end - from) * fps));
    const dir = assetsOf(cfgFile, s.name);
    const sounds = (s.audio || []).filter((a) => a.file && !/^(https?:|data:)/.test(a.file) && fs.existsSync(path.join(dir, a.file)) && a.t + 0.001 < end);
    const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-'];
    for (const a of sounds) args.push('-i', path.join(dir, a.file));
    if (sounds.length) {
      const parts = sounds.map((a, i) => `[${i + 1}:a]atrim=start=${Math.max(0, from - a.t)},asetpts=PTS-STARTPTS,adelay=${Math.round(Math.max(0, a.t - from) * 1000)}:all=1,volume=${a.gain != null ? a.gain : 1}[a${i}]`);
      args.push('-filter_complex', `${parts.join(';')};${sounds.map((_, i) => `[a${i}]`).join('')}amix=inputs=${sounds.length}:normalize=0[aout]`, '-map', '0:v', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
    }
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-t', String(r3(end - from)), '-movflags', '+faststart', path.resolve(out));
    const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d; });
    const done = new Promise((ok, no) => { ff.on('error', no); ff.on('close', (c) => (c ? no(new Error(`ffmpeg failed: ${ffErr.slice(-400)}`)) : ok())); });
    const stage = page.locator('#stage');
    for (let i = 0; i < n; i++) {
      await page.evaluate((t) => window.show(t), from + i / fps);
      const png = await stage.screenshot({ type: 'png' });
      if (!ff.stdin.write(png)) await new Promise((ok) => ff.stdin.once('drain', ok));
      if (i % fps === 0) log(`frame ${i + 1} of ${n}`);
    }
    ff.stdin.end();
    await done;
    if (errors.length) log(`the page reported: ${errors.slice(0, 3).join('; ')}`);
    return { out: path.resolve(out), frames: n, seconds: r3(end - from), fps };
  } finally { await browser.close(); }
}

// One frame as a PNG (Buffer): what the studio's agent looks at.
async function frame(cfgFile, s, t) {
  const R = require('./render');
  const pw = R.find('playwright-core', path.dirname(cfgFile));
  if (!pw) throw new Error(`a frame needs headless Chromium: ${R.SETUP_HINT}`);
  const { chromium } = require(pw);
  const { browser } = await R.launch(chromium);
  try {
    const page = await (await browser.newContext({ viewport: { width: s.width, height: s.height } })).newPage();
    await page.setContent(html(cfgFile, s).replace('<body>', '<body class="playing">'), { waitUntil: 'load' });
    await page.evaluate("var st=document.getElementById('stage');st.style.transform='none';st.style.left='0';st.style.top='0';document.getElementById('bar').remove()");
    await page.waitForFunction('window.ready === true');
    await page.evaluate((x) => window.show(x), +t || 0);
    return await page.locator('#stage').screenshot({ type: 'png' });
  } finally { await browser.close(); }
}

// ---- rigkit scenario ... ---------------------------------------------------
const USAGE = `rigkit scenario list
rigkit scenario new <name> [--title t] [--width 1920] [--height 1080] [--fps 24] [--duration 10] [--background "#fff"]
rigkit scenario show <name> [--json]
rigkit scenario export <name> --hatami f.hatami [--no-characters]   the scenario as a file to share: with what's inside it and its characters
rigkit scenario import <f.hatami> [--id new-name]
rigkit scenario nest <name> add <other> [--id i] [--at s] [--from s] [--to s] [--x px] [--y px] [--scale k] [--z n]
                                another scenario placed in this one, from its --from to --to (default all), starting at --at
rigkit scenario nest <name> set <id> [same flags] | rm <id>
rigkit scenario set <name> --title t | --width w | --height h | --fps n | --duration s | --background c | --backdrop file
                 | --backdrop-box "x,y,width,height" (where the picture goes, stage px; "" fills the frame)
rigkit scenario actor <name> add <character> [--id id] [--x px] [--y px] [--width px] [--state s]
rigkit scenario actor <name> set <id> [--x] [--y] [--width] [--scale] [--rot] [--opacity] [--z] [--flip true|false] [--character c] [--rename id]
rigkit scenario actor <name> replace <id> <character> [--keep] [--id copy-id]
                 (another character plays this actor's part: its timing stays, and the animations
                  it uses are put on the new character by body part, same name or same role; ones
                  the new character already has stay its own. --keep leaves this actor and adds a
                  copy beside it playing the new character. The actor remembers who played it.)
rigkit scenario actor <name> dup <id> [--id copy-id] [--character c]
rigkit scenario actor <name> rm <id>
rigkit scenario effect <name> add <id> --picture file | --text "…" | --box   [--x px] [--y px] [--width px] [--height px]
                 [--size px] [--color c] [--fill c] [--line c] [--line-width px] [--radius px|50%] [--z n] [--screen]
                 (a picture, text or box centred on x, y; --screen keeps it still above everything, for flashes and fades)
rigkit scenario effect <name> set <id> [same settings] [--rename id] [--world]
rigkit scenario effect <name> rm <id>
rigkit scenario clip <name> <actor> <t> <state>          (the state from t until the next clip; state - removes it)
rigkit scenario clip <name> <actor> --move <t> --to <t>
rigkit scenario key <name> <actor|effect|camera> <prop> <t> <value> [--ease linear|in|out|inout|back|hold]
                 (actor props: x y scale rot opacity z flip, or any input of its character; camera: x y zoom rot shake;
                  flip is true or false and switches at its key, so an actor can turn round;
                  effect: x y width height scale rot opacity z text size color fill line lineWidth radius)
rigkit scenario unkey <name> <actor|effect|camera> <prop> <t>
rigkit scenario marker <name> <t> <label>            (label - removes it)
rigkit scenario caption <name> <t> <text> [--dur s]  (text - removes it)
rigkit scenario audio <name> add <file> [--at t] [--gain 1] | rm <file>   (the file is copied into scenarios/<name>/)
rigkit scenario library [list] | add <file>… | share <scenario> <file> | replace <file> <new file> | rm <file>
                 (pictures and sounds kept once for every scenario: use one as library:<file> wherever a
                  picture, backdrop or sound is asked for; replace changes it in every scenario using it)
rigkit scenario shift <name> <t> <by>               (everything from t on moves by "by" seconds)
rigkit scenario check <name>
rigkit scenario rm <name>
rigkit scenario export <name> [--html out.html] [--mp4 out.mp4] [--fps n] [--from t] [--to t] [--no-captions]
rigkit scenario frame <name> <t> --out frame.png`;

async function cmd(argv, { config } = {}) {
  const C = require('./cli');
  const { pos, opt } = C.parseArgs(argv);
  C.checkFlags(opt, new Set(['keep', 'keep-stand-in', 'config', 'json', 'title', 'width', 'height', 'fps', 'duration', 'background', 'backdrop', 'backdrop-box', 'id', 'x', 'y', 'state', 'scale', 'rot', 'opacity', 'z', 'flip', 'character', 'rename', 'move', 'to', 'ease', 'dur', 'at', 'gain', 'html', 'mp4', 'from', 'no-captions', 'out', 'help', 'picture', 'text', 'box', 'size', 'color', 'fill', 'line', 'line-width', 'radius', 'screen', 'world', 'hatami', 'no-characters']), 'rigkit scenario');
  const cfgFile = path.resolve(opt.config || config || 'rigkit.config.js');
  const [sub, name, ...rest] = pos;
  const say = (text, data) => (opt.json ? console.log(JSON.stringify(data !== undefined ? data : { ok: true, text }, null, 2)) : console.log(text));
  const save = (s, text) => { const n = write(cfgFile, s); const warn = check(cfgFile, n); say(text + (warn.length ? `\nnote: ${warn.join('\nnote: ')}` : ''), { ok: true, text, warnings: warn, scenario: n }); return n; };
  if (!sub || opt.help) return console.log(USAGE);
  if (sub === 'list') { const l = list(cfgFile); return say(l.length ? l.map((x) => (x.error ? `${x.name}: ${x.error}` : `${x.name.padEnd(16)} ${x.duration}s ${x.width}x${x.height} @${x.fps}  ${x.actors.join(', ') || '(no actors)'}`)).join('\n') : 'no scenarios yet (rigkit scenario new <name>)', l); }
  if (sub === 'library') {
    const L = ML(), [a, b] = rest, bytes = (f) => { if (!f || !fs.existsSync(path.resolve(f))) throw new Error(`there's no file ${f || '(name one)'}`); return fs.readFileSync(path.resolve(f)); };
    if (!name || name === 'list') {
      const l = L.list(cfgFile), kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;
      return say([...(l.shared.length ? l.shared.map((x) => `${x.file}  ${x.kind}, ${kb(x.size)}  ${x.used.length ? `used in ${x.used.join(', ')}` : 'not used'}`) : ['nothing in the library yet: rigkit scenario library add <file>']),
        ...(l.own.length ? ['', 'In one scenario only (rigkit scenario library share <scenario> <file>):', ...l.own.map((x) => `  ${x.scenario}: ${x.file}`)] : [])].join('\n'), l);
    }
    if (name === 'add') { const files = rest.map((f) => L.put(cfgFile, f, bytes(f))); if (!files.length) throw new Error('rigkit scenario library add <file>…'); return say(`in the library: ${files.join(', ')}. Use one as library:${files[0]}`, { ok: true, files }); }
    if (name === 'rm') return say(`removed ${L.remove(cfgFile, a)} from the library (kept in .rigkit/trash)`);
    if (name === 'replace') { const x = L.replace(cfgFile, a, bytes(b), b); return say(`replaced ${x.file}${x.used.length ? `: ${x.used.join(', ')} show${x.used.length > 1 ? '' : 's'} the new one` : ''}`, { ok: true, ...x }); }
    if (name === 'share') { const f = L.share(cfgFile, a, b); return say(`${f} is in the library now; ${a} uses it from there`, { ok: true, file: f }); }
    throw new Error('rigkit scenario library [list] | add <file>… | share <scenario> <file> | replace <file> <new file> | rm <file>');
  }
  if (!name) throw new Error(USAGE);
  if (sub === 'new') {
    if (!NAME.test(name)) throw new Error('name a scenario with lowercase letters, digits and -, starting with a letter');
    if (fs.existsSync(fileOf(cfgFile, name))) throw new Error(`there's a scenario called ${name} already`);
    return save(blank(name, opt), `made the scenario ${name} (${path.relative(process.cwd(), fileOf(cfgFile, name))})`);
  }
  if (sub === 'import') {
    // name is the file here.
    if (!fs.existsSync(name)) throw new Error('rigkit scenario import <file.hatami> [--id new-name]');
    const r = importHatami(cfgFile, fs.readFileSync(name), { as: opt.id && opt.id !== true ? String(opt.id) : undefined });
    const warn = check(cfgFile, read(cfgFile, r.main));
    return say([`imported the scenario ${r.main}${r.scenarios.length > 1 ? ` (with ${r.scenarios.slice(1).join(', ')} inside)` : ''}`,
      ...Object.entries(r.renamed).map(([a, b]) => `  ${a} is called ${b} here (the name was taken)`),
      ...r.characters.map((c) => `  ${c.name}: ${c.how === 'yours' ? 'this project\u2019s own' : c.how === 'stand-in' ? `a stand-in playing ${c.states.join(', ') || 'nothing yet'}${c.skipped.length ? ` (not carried: ${c.skipped.join('; ')})` : ''}` : 'came in from the file'}`),
      ...r.notes.map((n) => `note: ${n}`), ...warn.map((w) => `note: ${w}`)].join('\n'), { ok: true, ...r, warnings: warn });
  }
  if (sub === 'rm') {
    const f = fileOf(cfgFile, name);
    if (!fs.existsSync(f)) throw new Error(`there's no scenario called ${name}`);
    const trash = path.join(path.dirname(cfgFile), '.rigkit', 'trash', `scenario-${name}-${Date.now()}`);
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(f, path.join(trash, name + '.json'));
    if (fs.existsSync(assetsOf(cfgFile, name))) fs.renameSync(assetsOf(cfgFile, name), path.join(trash, name));
    return say(`removed ${name} (kept in .rigkit/trash)`);
  }
  let s = read(cfgFile, name);
  if (sub === 'show') {
    if (opt.json) return console.log(JSON.stringify({ scenario: s, warnings: check(cfgFile, s) }, null, 2));
    const lines = [`${s.name}: "${s.title}", ${s.width}x${s.height}, ${s.fps} fps, ${s.duration}s, background ${s.background}${s.backdrop ? `, backdrop ${s.backdrop}` : ''}`];
    for (const a of s.actors) {
      lines.push(`  ${a.id} (${a.character}) at ${a.x},${a.y} width ${a.width}${a.scale !== 1 ? ` scale ${a.scale}` : ''}${a.flip ? ' flipped' : ''}`);
      lines.push(`    clips: ${a.clips.map((c) => `${c.t}s ${c.state}`).join(', ') || 'none'}`);
      for (const [k, v] of Object.entries({ ...a.keys, ...a.inputs })) lines.push(`    ${k}: ${v.map((x) => `${x[0]}s=${x[1]}${x[2] ? ` (${x[2]})` : ''}`).join(', ')}`);
    }
    for (const [k, v] of Object.entries(s.camera.keys)) lines.push(`  camera ${k}: ${v.map((x) => `${x[0]}s=${x[1]}${x[2] ? ` (${x[2]})` : ''}`).join(', ')}`);
    for (const n of s.nests) lines.push(`  ${n.id}: the scenario ${n.scenario} at ${n.t}s${n.in != null || n.out != null ? `, its ${n.in || 0}s to ${n.out != null ? n.out + 's' : 'end'}` : ''}${n.x != null || n.y != null ? `, centred on ${n.x != null ? n.x : s.width / 2},${n.y != null ? n.y : s.height / 2}` : ''}${n.scale != null && n.scale !== 1 ? ` scale ${n.scale}` : ''}`);
    if (s.markers.length) lines.push(`  markers: ${s.markers.map((m) => `${m.t}s ${m.name}`).join(', ')}`);
    if (s.captions.length) lines.push(`  captions: ${s.captions.map((m) => `${m.t}s "${m.text}"`).join(', ')}`);
    for (const o of s.overlays) {
      const what = o.file ? `picture ${o.file}` : o.text != null ? `text "${o.text}"` : `box ${o.fill || ''}`;
      lines.push(`  effect ${o.id}: ${what} at ${o.x},${o.y}${o.width ? ` ${o.width}x${o.height || 'auto'}` : ''}${o.screen ? ' on the screen' : ` z ${o.z}`}`);
      for (const [k, v] of Object.entries(o.keys)) lines.push(`    ${k}: ${v.map((x) => `${x[0]}s=${x[1]}${x[2] ? ` (${x[2]})` : ''}`).join(', ')}`);
    }
    if (s.audio.length) lines.push(`  sound: ${s.audio.map((m) => `${m.t}s ${m.file}${m.gain !== 1 ? ` x${m.gain}` : ''}`).join(', ')}`);
    for (const w of check(cfgFile, s)) lines.push(`  note: ${w}`);
    return console.log(lines.join('\n'));
  }
  if (sub === 'check') { const w = check(cfgFile, s); return say(w.length ? w.join('\n') : `${name}: fine`, { warnings: w }); }
  if (sub === 'set') {
    const values = {};
    for (const k of ['title', 'width', 'height', 'fps', 'duration', 'background', 'backdrop']) if (opt[k] != null) values[k] = opt[k];
    if (opt['backdrop-box'] != null) values.backdropBox = opt['backdrop-box'] === true ? '' : opt['backdrop-box'];
    const lib = opt.backdrop && opt.backdrop !== true ? ML().pick(cfgFile, opt.backdrop) : null;
    if (lib) values.backdrop = lib;
    else if (opt.backdrop && opt.backdrop !== true && fs.existsSync(path.resolve(opt.backdrop)) && path.dirname(path.resolve(opt.backdrop)) !== assetsOf(cfgFile, name)) {
      fs.mkdirSync(assetsOf(cfgFile, name), { recursive: true });
      fs.copyFileSync(path.resolve(opt.backdrop), path.join(assetsOf(cfgFile, name), path.basename(opt.backdrop)));
      values.backdrop = path.basename(opt.backdrop);
    }
    return save(apply(s, { do: 'set', values }), `${name}: set ${Object.keys(values).join(', ') || 'nothing'}`);
  }
  if (sub === 'actor') {
    const [what, who] = rest;
    if (what === 'add') return save(apply(s, { do: 'actor-add', character: who, id: opt.id, x: opt.x, y: opt.y, width: opt.width, state: opt.state || statesOf(cfgFile, who)[0] }), `${name}: added ${opt.id || who}`);
    if (what === 'rm') return save(apply(s, { do: 'actor-rm', id: who }), `${name}: removed ${who}`);
    if (what === 'replace') {
      const to = rest[2];
      if (!who || !to) throw new Error('rigkit scenario actor <name> replace <actor> <character> [--keep] [--keep-stand-in]');
      const was = (s.actors.find((a) => a.id === who) || {}).character;
      const r = carryTo(cfgFile, s, who, to);
      const n = opt.keep ? apply(s, { do: 'actor-dup', id: who, character: to, as: opt.id || `${who}-${to}`.slice(0, 40), dx: Math.round(s.width / 6) }) : apply(s, { do: 'actor-set', id: who, values: { character: to } });
      const lines = r.states.map((x) => `  ${x.state}: ${x.how === 'its own' ? `${to}'s own` : x.how === 'copied' ? `copied (${x.parts} parts${x.byRole ? `, ${Object.keys(x.byRole).length} by role` : ''})` : 'not carried'}`);
      const saved = write(cfgFile, n);
      // A stand-in nothing plays any more goes (to the project's trash), unless it was drawn on.
      const spare = !opt.keep && !opt['keep-stand-in'] && was && was !== to ? spareStandIn(cfgFile, was) : null;
      if (spare && spare.edited) lines.push(`${was} was a stand-in and nothing plays it now, but it has been drawn on, so it's still in the project`);
      else if (spare) { try { const g = require('./project').removeCharacter(cfgFile, was); lines.push(`${was} was a stand-in and nothing plays it now: taken out of the project (${g.moved || 'its folder is shared, so it stays'}; --keep-stand-in leaves it)`); r.removed = was; } catch (e) { lines.push(`note: ${was}, a stand-in nothing plays now, is still in the project: ${e.message}`); } }
      return say([`${name}: ${opt.keep ? `a copy of ${who} plays ${to}` : `${who} now plays ${to}`}`, ...lines, ...r.problems.map((p) => `note: ${p}`)].join('\n'), { ok: true, ...r, scenario: saved });
    }
    if (what === 'dup') return save(apply(s, { do: 'actor-dup', id: who, as: opt.id, character: opt.character }), `${name}: copied ${who}`);
    if (what === 'set') {
      const values = {};
      for (const k of ['x', 'y', 'width', 'scale', 'rot', 'opacity', 'z', 'flip', 'character']) if (opt[k] != null) values[k] = opt[k];
      if (opt.rename) values.id = opt.rename;
      return save(apply(s, { do: 'actor-set', id: who, values }), `${name}: ${who} set ${Object.keys(values).join(', ')}`);
    }
    throw new Error('rigkit scenario actor <name> add|set|replace|dup|rm …');
  }
  if (sub === 'nest') {
    const [what, who] = rest;
    const vals = {}; for (const [f, k] of [['at', 't'], ['from', 'in'], ['to', 'out'], ['x', 'x'], ['y', 'y'], ['scale', 'scale'], ['z', 'z']]) if (opt[f] != null && opt[f] !== true) vals[k] = opt[f];
    if (what === 'add') {
      if (!who) throw new Error('rigkit scenario nest <name> add <other scenario> [--at s] …');
      if (!fs.existsSync(fileOf(cfgFile, who))) throw new Error(`there's no scenario called ${who}${list0(cfgFile)}`);
      if (loops(cfgFile, name, who)) throw new Error(`${who} holds ${name} already: placing it here would make a loop`);
      return save(apply(s, { do: 'nest-add', scenario: who, id: opt.id, ...vals }), `${name}: placed ${who}${opt.id ? ` as ${opt.id}` : ''} at ${vals.t || 0}s`);
    }
    if (what === 'set') return save(apply(s, { do: 'nest-set', id: who, values: vals }), `${name}: ${who} set ${Object.keys(vals).join(', ') || 'nothing'}`);
    if (what === 'rm') return save(apply(s, { do: 'nest-rm', id: who }), `${name}: removed ${who}`);
    throw new Error('rigkit scenario nest <name> add|set|rm …');
  }
  if (sub === 'effect' || sub === 'overlay') {
    const [what, id] = rest;
    const values = {};
    const flag = { x: 'x', y: 'y', width: 'width', height: 'height', scale: 'scale', rot: 'rot', opacity: 'opacity', z: 'z', text: 'text', size: 'size', color: 'color', fill: 'fill', line: 'line', 'line-width': 'lineWidth', radius: 'radius' };
    for (const [f, k] of Object.entries(flag)) if (opt[f] != null && opt[f] !== true) values[k] = opt[f];
    // A picture is copied into the scenario's folder.
    let file = opt.picture && opt.picture !== true ? String(opt.picture) : null;
    const lib = file && ML().pick(cfgFile, file);
    if (lib) file = lib;
    else if (file && fs.existsSync(path.resolve(file)) && path.dirname(path.resolve(file)) !== assetsOf(cfgFile, name)) {
      fs.mkdirSync(assetsOf(cfgFile, name), { recursive: true });
      fs.copyFileSync(path.resolve(file), path.join(assetsOf(cfgFile, name), path.basename(file)));
      file = path.basename(file);
    }
    if (what === 'add') {
      if (opt.box && values.fill == null) values.fill = '#000000';
      return save(apply(s, { do: 'overlay-add', id, file, screen: !!opt.screen, values }), `${name}: added the effect ${id}`);
    }
    if (what === 'set') {
      if (file) values.file = file;
      if (opt.screen) values.screen = true;
      if (opt.world) values.screen = false;
      if (opt.rename) values.id = opt.rename;
      return save(apply(s, { do: 'overlay-set', id, values }), `${name}: ${id} set ${Object.keys(values).join(', ') || 'nothing'}`);
    }
    if (what === 'rm') return save(apply(s, { do: 'overlay-rm', id }), `${name}: removed the effect ${id}`);
    throw new Error('rigkit scenario effect <name> add|set|rm <id> …');
  }
  if (sub === 'clip') {
    const [actor, t, state] = rest;
    if (opt.move != null) return save(apply(s, { do: 'clip-move', actor, from: opt.move, t: opt.to }), `${name}: ${actor}'s clip at ${opt.move}s moved to ${opt.to}s`);
    return save(apply(s, { do: 'clip', actor, t, state: state === '-' ? null : state }), state === '-' ? `${name}: removed ${actor}'s clip at ${t}s` : `${name}: ${actor} plays ${state} from ${t}s`);
  }
  if (sub === 'key') { const [target, prop, t, v] = rest; return save(apply(s, { do: 'key', target, prop, t, value: v, ease: opt.ease }), `${name}: ${target} ${prop} = ${v} at ${t}s`); }
  if (sub === 'unkey') { const [target, prop, t] = rest; return save(apply(s, { do: 'unkey', target, prop, t }), `${name}: removed ${target}'s ${prop} key at ${t}s`); }
  if (sub === 'marker') { const [t, ...label] = rest; const l = label.join(' '); return save(apply(s, { do: 'marker', t, name: l === '-' ? null : l }), `${name}: marker at ${t}s`); }
  if (sub === 'caption') { const [t, ...text] = rest; const l = text.join(' '); return save(apply(s, { do: 'caption', t, text: l === '-' ? null : l, dur: opt.dur }), `${name}: caption at ${t}s`); }
  if (sub === 'shift') { const [t, by] = rest; return save(apply(s, { do: 'shift', t, by }), `${name}: everything from ${t}s moved by ${by}s`); }
  if (sub === 'audio') {
    const [what, file] = rest;
    if (what === 'rm') return save(apply(s, { do: 'audio', file: s.audio.some((a) => a.file === file) ? file : ML().refOf(file.replace(/^library:/, '')), remove: true }), `${name}: removed ${file}`);
    if (what !== 'add' || !file) throw new Error('rigkit scenario audio <name> add <file> [--at t] [--gain g] | rm <file>');
    let f = ML().pick(cfgFile, file) || file;
    if (f === file && fs.existsSync(path.resolve(file))) { fs.mkdirSync(assetsOf(cfgFile, name), { recursive: true }); const to = path.join(assetsOf(cfgFile, name), path.basename(file)); if (path.resolve(file) !== to) fs.copyFileSync(path.resolve(file), to); f = path.basename(file); }
    return save(apply(s, { do: 'audio', file: f, t: opt.at || 0, gain: opt.gain }), `${name}: sound ${f} at ${opt.at || 0}s`);
  }
  if (sub === 'export') {
    if (!opt.html && !opt.mp4 && !opt.hatami) throw new Error('rigkit scenario export <name> --html out.html and/or --mp4 out.mp4 and/or --hatami out.hatami [--no-characters]');
    if (opt.hatami) {
      const r = exportHatami(cfgFile, name, { characters: !opt['no-characters'] });
      const f = path.resolve(opt.hatami === true ? r.file : opt.hatami);
      fs.writeFileSync(f, r.data);
      say(`wrote ${path.relative(process.cwd(), f)}: ${name}${r.manifest.scenarios.length > 1 ? `, ${r.manifest.scenarios.slice(1).join(', ')} inside` : ''}${r.manifest.carried.length ? `, with ${r.manifest.carried.join(', ')}` : `, without its characters${r.manifest.standIns.length ? ` (stand-ins play their animations: ${r.manifest.standIns.join(', ')})` : ''}`}; rigkit scenario import ${path.basename(f)} brings it into another project`, { ok: true, file: f, ...r.manifest });
    }
    if (opt.html) { const f = path.resolve(opt.html === true ? `${name}.html` : opt.html); fs.writeFileSync(f, html(cfgFile, s)); say(`wrote ${path.relative(process.cwd(), f)}: open it in a browser (Space plays, R restarts)`); }
    if (opt.mp4) { const r = await mp4(cfgFile, s, opt.mp4 === true ? `${name}.mp4` : opt.mp4, { log: (m) => !opt.json && process.stderr.write(m + '\n'), fps: opt.fps, from: +opt.from || 0, to: opt.to != null ? +opt.to : null, captions: !opt['no-captions'] }); say(`wrote ${path.relative(process.cwd(), r.out)}: ${r.seconds}s, ${r.frames} frames at ${r.fps} fps`, r); }
    return;
  }
  if (sub === 'frame') {
    const [t] = rest;
    if (!opt.out) throw new Error('rigkit scenario frame <name> <t> --out frame.png');
    fs.writeFileSync(path.resolve(opt.out), await frame(cfgFile, s, t));
    return say(`wrote ${opt.out}`);
  }
  throw new Error(USAGE);
}

// ---- sharing a scenario: .hatami ------------------------------------------------
// One scenario, the scenarios placed in it (all the way down), their pictures
// and sounds, and (unless characters: false) each character it uses, packed as
// its own .golzar inside. Entries: hatami.json, scenarios/<n>.json,
// scenarios/<n>/<file>, library/<file> (the shared pictures and sounds they
// use), characters/<c>.golzar. Without its characters, each
// one's animations the scenarios play come as stand-ins/<c>.ezati, so the
// importing project gets a plain stand-in character that already plays them.
const HATAMI_FORMAT = 1;
function exportHatami(cfgFile, name, { characters = true } = {}) {
  const G = require('./golzar');
  const s = read(cfgFile, name), nested = nestedOf(cfgFile, s);
  const names = [s.name, ...Object.keys(nested)];
  const files = [];
  const chars = new Set(), played = {};
  for (const n of names) {
    const x = n === s.name ? s : read(cfgFile, n);
    files.push({ name: `scenarios/${n}.json`, data: Buffer.from(JSON.stringify(x, null, 2)) });
    for (const a of x.actors) { chars.add(a.character); for (const c of a.clips || []) (played[a.character] = played[a.character] || new Set()).add(c.state); }
    const dir = assetsOf(cfgFile, n);
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) files.push({ name: `scenarios/${n}/${f}`, data: fs.readFileSync(path.join(dir, f)) });
  }
  // The library's files these scenarios use.
  const shared = [...new Set(names.flatMap((n) => ML().refs(n === s.name ? s : read(cfgFile, n)).map((x) => ML().fileIn(x.ref)).filter(Boolean)))];
  for (const f of shared) if (fs.existsSync(path.join(ML().dirOf(cfgFile), f))) files.push({ name: `library/${f}`, data: fs.readFileSync(path.join(ML().dirOf(cfgFile), f)) });
  const carried = [], standIns = [];
  const cfg = require('./config').load(cfgFile);
  for (const c of chars) {
    const ch = cfg.characters.find((x) => x.name === c);
    if (!ch) continue;
    if (characters) { files.push({ name: `characters/${c}.golzar`, data: G.exportChar(cfg, ch, { history: false }).data }); carried.push(c); continue; }
    const states = [...(played[c] || [])];
    if (!states.length) continue;
    try { files.push({ name: `stand-ins/${c}.ezati`, data: require('./cli').ezatiPack(cfg, ch, states).data }); standIns.push(c); } catch (e) { /* its animations can't be read: the slot stays empty */ }
  }
  const manifest = { hatami: HATAMI_FORMAT, main: s.name, title: s.title, scenarios: names, characters: [...chars], carried, standIns, made: new Date().toISOString() };
  files.unshift({ name: 'hatami.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) });
  return { file: `${s.name}.hatami`, data: G.pack(files, { kind: 'hatami', name: s.title || s.name }), manifest };
}
// Brings one in: scenarios whose names are taken here get a new name (and the
// scenarios placing them follow); characters this project has are used as
// they are, the others come in from the file. -> {main, scenarios, renamed, characters, missing, notes}
function importHatami(cfgFile, buf, { as } = {}) {
  const G = require('./golzar');
  const pk = G.entries(buf);
  if (pk.kind !== 'hatami') throw new Error(`this is a ${pk.kind === 'project' ? 'whole project (.barare)' : `.${pk.kind}`} file, not a scenario (.hatami)`);
  const get = (n) => { const e = pk.files.find((f) => f.name === n); return e ? e.data : null; };
  const m = JSON.parse((get('hatami.json') || '{}').toString('utf8'));
  if (!m.hatami || m.hatami > HATAMI_FORMAT) throw new Error(`a scenario from a newer rigkit (format ${m.hatami}): update rigkit`);
  if (as && !NAME.test(as)) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
  const taken = (n) => fs.existsSync(fileOf(cfgFile, n));
  const ren = {};
  for (const n of m.scenarios) {
    let to = n === m.main && as ? as : n, i = 2;
    if (n === m.main && as && taken(as)) throw new Error(`there's a scenario called ${as} already`);
    while (taken(to) || Object.values(ren).includes(to)) to = `${n}-${i++}`;
    ren[n] = to;
  }
  // Characters first, so the scenarios check against them.
  const cfg = require('./config').load(cfgFile);
  const have = new Set(cfg.characters.map((c) => c.name));
  const out = { main: ren[m.main], scenarios: m.scenarios.map((n) => ren[n]), renamed: Object.fromEntries(Object.entries(ren).filter(([a, b]) => a !== b)), characters: [], missing: [], notes: [] };
  for (const c of m.characters || []) {
    if (have.has(c)) { out.characters.push({ name: c, how: 'yours' }); continue; }
    const g = get(`characters/${c}.golzar`);
    const ez = !g && get(`stand-ins/${c}.ezati`);
    if (ez) { // a plain stand-in under its key, already playing its animations
      try {
        out.characters.push({ name: c, how: 'stand-in', ...standIn(cfgFile, c, ez) });
        continue;
      } catch (e) { out.notes.push(`no stand-in for ${c}: ${e.message}`); }
    }
    if (!g) { out.missing.push(c); continue; }
    const r = G.importPackage(cfgFile, g, { name: c });
    out.characters.push({ name: c, how: 'imported' });
    out.notes.push(...(r.notes || []));
  }
  // The library's: one of the same name but another picture here gets a new name.
  const lib = {};
  for (const f of pk.files.filter((e) => e.name.startsWith('library/'))) { const b = path.basename(f.name); try { lib[ML().refOf(b)] = ML().refOf(ML().put(cfgFile, b, f.data)); } catch (e) { out.notes.push(`${b} wasn't brought in: ${e.message}`); } }
  for (const n of m.scenarios) {
    const x = JSON.parse(get(`scenarios/${n}.json`).toString('utf8'));
    x.name = ren[n];
    for (const f of ML().refs(x)) if (lib[f.ref]) f.set(lib[f.ref]);
    for (const k of x.nests || []) if (ren[k.scenario]) k.scenario = ren[k.scenario];
    const dir = assetsOf(cfgFile, ren[n]);
    for (const f of pk.files.filter((e) => e.name.startsWith(`scenarios/${n}/`))) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, path.basename(f.name)), f.data); }
    write(cfgFile, normalize(x, ren[n]));
  }
  if (out.missing.length) out.notes.push(`the file didn't carry ${out.missing.join(', ')}: put one of your characters in each of those slots (Scenarios, drop a character on it)`);
  const si = out.characters.filter((c) => c.how === 'stand-in').map((c) => c.name);
  if (si.length) out.notes.push(`${si.join(', ')} ${si.length > 1 ? 'are stand-ins' : 'is a stand-in'} playing the file's animations: drop one of your characters on ${si.length > 1 ? 'their slots' : 'its slot'} in Scenarios to take over the motion`);
  return out;
}

// A stand-in: rigkit's plain starter figure under the left-out character's
// key, with the animations the file played, labelled and marked as a stand-in.
function standIn(cfgFile, key, ezati) {
  require('./newchar').create(cfgFile, { name: key });
  const cfg = require('./config').load(cfgFile);
  const res = require('./cli').ezatiApply(cfg, key, ezati, { replace: true });
  const P = require('./project'), p = P.read(cfgFile) || {};
  p.characters = p.characters || {}; p.characters[key] = { ...(p.characters[key] || {}), standIn: true, standInDrawing: drawingOf(cfg, key) };
  P.write(cfgFile, p);
  try { require('./naming').setLabel({ cfg, cfgFile }, 'character', key, `${require('./naming').made(key)} (stand-in)`); } catch (e) { /* label is a nicety */ }
  return { states: res.filter((r) => !r.skipped).map((r) => r.state), skipped: res.filter((r) => r.skipped).map((r) => r.skipped) };
}

// A stand-in's drawing code as it was made, to tell one that was since drawn into a character of its own.
function drawingOf(cfg, name) {
  const ch = cfg.characters.find((c) => c.name === name);
  try { return require('crypto').createHash('sha1').update(fs.readFileSync(path.join(path.dirname(ch.rig), 'draw.py'))).digest('hex'); } catch (e) { return null; }
}

// Is this character a stand-in nothing plays any more (no scenario, no behavior)?
// -> null, or {name, edited}: edited when it was drawn on since, so it may be worth keeping.
function spareStandIn(cfgFile, name) {
  const s = ((require('./project').read(cfgFile) || {}).characters || {})[name];
  if (!s || !s.standIn) return null;
  const cfg = require('./config').load(cfgFile), ch = cfg.characters.find((c) => c.name === name);
  if (!ch) return null;
  const all = list(cfgFile);
  if (all.some((x) => !x.actors || x.actors.includes(name))) return null; // (one that can't be read may use it)
  const word = JSON.stringify(name);
  for (const f of (cfg.behavior && cfg.behavior.files) || []) { try { if (fs.readFileSync(path.resolve(path.dirname(cfgFile), f), 'utf8').includes(word)) return null; } catch (e) { /* not there */ } }
  let shapes = {}; try { shapes = require('./partdoc').get(path.dirname(ch.rig), 'parts') || {}; } catch (e) { /* none */ }
  return { name, edited: Object.keys(shapes).length > 0 || (!!s.standInDrawing && s.standInDrawing !== drawingOf(cfg, name)) };
}

module.exports = { spareStandIn, HATAMI_FORMAT, exportHatami, importHatami, nestedOf, loops, carryTo, FORMAT, NAME, PROPS, CAMERA, OVERLAY, EASES, dirOf, fileOf, assetsOf, blank, list, read, write, normalize, check, apply, html, mp4, frame, cmd, USAGE };
