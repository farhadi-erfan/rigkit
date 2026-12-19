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
const EASES = ['linear', 'in', 'out', 'inout', 'back', 'hold'];
const KIT = path.join(__dirname, '..', '..');

const dirOf = (cfgFile) => path.join(path.dirname(cfgFile), 'scenarios');
const fileOf = (cfgFile, name) => path.join(dirOf(cfgFile), name + '.json');
const assetsOf = (cfgFile, name) => path.join(dirOf(cfgFile), name);
const r3 = (v) => Math.round(v * 1000) / 1000;

function blank(name, o = {}) {
  return {
    'rigkit-scenario': FORMAT, name, title: o.title || name,
    width: +o.width || 1920, height: +o.height || 1080, fps: +o.fps || 24, duration: +o.duration || 10,
    background: o.background || '#ffffff', backdrop: null,
    actors: [], camera: { keys: {} }, markers: [], captions: [], audio: [],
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
  for (const k of ['markers', 'captions', 'audio', 'actors']) out[k] = Array.isArray(s[k]) ? s[k] : [];
  const sortKeys = (o) => { for (const k of Object.keys(o)) o[k] = (o[k] || []).filter((x) => Array.isArray(x) && x.length >= 2).sort((a, b) => a[0] - b[0]); return o; };
  sortKeys(out.camera.keys);
  out.actors = out.actors.map((a) => ({ ...a, clips: (a.clips || []).slice().sort((x, y) => x.t - y.t), keys: sortKeys({ ...(a.keys || {}) }), inputs: sortKeys({ ...(a.inputs || {}) }) }));
  for (const k of ['markers', 'captions', 'audio']) out[k].sort((a, b) => a.t - b.t);
  return out;
}

// Problems a scenario has against the project: [{problem}] (warnings, not errors).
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
  for (const x of s.audio) if (x.file && !/^(https?:|data:)/.test(x.file) && !fs.existsSync(path.join(assetsOf(cfgFile, s.name), x.file))) out.push(`the sound ${x.file} isn't in the scenario's folder`);
  if (s.backdrop && !/^(https?:|data:)/.test(s.backdrop) && !fs.existsSync(path.join(assetsOf(cfgFile, s.name), s.backdrop))) out.push(`the backdrop ${s.backdrop} isn't in the scenario's folder`);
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
    fs.copyFileSync(f, path.join(keep, `${n.name}.${Date.now()}.json`));
    const old = fs.readdirSync(keep).filter((x) => x.startsWith(n.name + '.') && /^\d+$/.test(x.slice(n.name.length + 1, -5))).sort();
    for (const x of old.slice(0, Math.max(0, old.length - 20))) fs.rmSync(path.join(keep, x), { force: true });
  }
  fs.writeFileSync(f, JSON.stringify(n, null, 2) + '\n');
  try { require('./actions').record(path.dirname(cfgFile), { type: 'scenario', scenario: n.name }); } catch (e) { /* the log is optional */ }
  return n;
}

// ---- operations (one change each; the studio, CLI and MCP share them) ----
const num = (v, what) => { const x = +v; if (!Number.isFinite(x)) throw new Error(`${what} is a number`); return x; };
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
      if (s.actors.some((a) => a.id === id)) throw new Error(`there's an actor called ${id} already`);
      s.actors.push({ id, character: op.character, x: op.x != null ? num(op.x, 'x') : Math.round(s.width / 2), y: op.y != null ? num(op.y, 'y') : Math.round(s.height * 0.85), width: op.width != null ? num(op.width, 'width') : Math.round(s.height * 0.35), scale: 1, z: s.actors.length, clips: op.state ? [{ t: 0, state: op.state }] : [], keys: {}, inputs: {} });
      return s;
    }
    case 'actor-set': {
      const a = actorOf(s, op.id);
      for (const [k, v] of Object.entries(op.values || {})) {
        if (!['character', 'x', 'y', 'width', 'scale', 'rot', 'opacity', 'z', 'flip', 'blendMs', 'id'].includes(k)) throw new Error(`${k} isn't an actor setting`);
        if (k === 'id') { if (!NAME.test(v) || s.actors.some((x) => x.id === v)) throw new Error(`can't rename ${a.id} to ${v}`); a.id = v; continue; }
        a[k] = k === 'character' ? v : k === 'flip' ? v === true || v === 'true' : num(v, k);
      }
      return s;
    }
    case 'actor-rm': { actorOf(s, op.id); s.actors = s.actors.filter((a) => a.id !== op.id); return s; }
    case 'actor-move': { const a = actorOf(s, op.id); const i = s.actors.indexOf(a); const j = Math.max(0, Math.min(s.actors.length - 1, i + (op.by || 0))); s.actors.splice(i, 1); s.actors.splice(j, 0, a); return s; }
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
      const a = cam ? null : actorOf(s, op.target);
      const input = !cam && !PROPS.includes(op.prop);
      if (cam && !CAMERA.includes(op.prop)) throw new Error(`the camera has ${CAMERA.join(', ')}`);
      if (op.ease && !EASES.includes(op.ease)) throw new Error(`ease is one of ${EASES.join(', ')}`);
      const into = cam ? s.camera.keys : input ? a.inputs : a.keys;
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
      keys(s.camera.keys);
      for (const k of ['markers', 'captions', 'audio']) for (const x of s[k]) x.t = mv(x.t);
      if (by > 0) s.duration = r3(s.duration + by);
      return s;
    }
    default: throw new Error(`no operation "${op.do}"`);
  }
}

// ---- export ----------------------------------------------------------------
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' };
const dataUri = (f) => `data:${MIME[path.extname(f).toLowerCase()] || 'application/octet-stream'};base64,${fs.readFileSync(f).toString('base64')}`;

// The characters' built art modules: {character: file}.
function artFiles(cfgFile, s) {
  const cfg = require('./config').load(cfgFile);
  const out = {};
  for (const a of s.actors) {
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
  }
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
rigkit scenario set <name> --title t | --width w | --height h | --fps n | --duration s | --background c | --backdrop file
                 | --backdrop-box "x,y,width,height" (where the picture goes, stage px; "" fills the frame)
rigkit scenario actor <name> add <character> [--id id] [--x px] [--y px] [--width px] [--state s]
rigkit scenario actor <name> set <id> [--x] [--y] [--width] [--scale] [--rot] [--opacity] [--z] [--flip true|false] [--character c] [--rename id]
rigkit scenario actor <name> rm <id>
rigkit scenario clip <name> <actor> <t> <state>          (the state from t until the next clip; state - removes it)
rigkit scenario clip <name> <actor> --move <t> --to <t>
rigkit scenario key <name> <actor|camera> <prop> <t> <value> [--ease linear|in|out|inout|back|hold]
                 (actor props: x y scale rot opacity z flip, or any input of its character; camera: x y zoom rot shake;
                  flip is true or false and switches at its key, so an actor can turn round)
rigkit scenario unkey <name> <actor|camera> <prop> <t>
rigkit scenario marker <name> <t> <label>            (label - removes it)
rigkit scenario caption <name> <t> <text> [--dur s]  (text - removes it)
rigkit scenario audio <name> add <file> [--at t] [--gain 1] | rm <file>   (the file is copied into scenarios/<name>/)
rigkit scenario shift <name> <t> <by>               (everything from t on moves by "by" seconds)
rigkit scenario check <name>
rigkit scenario rm <name>
rigkit scenario export <name> [--html out.html] [--mp4 out.mp4] [--fps n] [--from t] [--to t] [--no-captions]
rigkit scenario frame <name> <t> --out frame.png`;

async function cmd(argv, { config } = {}) {
  const C = require('./cli');
  const { pos, opt } = C.parseArgs(argv);
  C.checkFlags(opt, new Set(['config', 'json', 'title', 'width', 'height', 'fps', 'duration', 'background', 'backdrop', 'backdrop-box', 'id', 'x', 'y', 'state', 'scale', 'rot', 'opacity', 'z', 'flip', 'character', 'rename', 'move', 'to', 'ease', 'dur', 'at', 'gain', 'html', 'mp4', 'from', 'no-captions', 'out', 'help']), 'rigkit scenario');
  const cfgFile = path.resolve(opt.config || config || 'rigkit.config.js');
  const [sub, name, ...rest] = pos;
  const say = (text, data) => (opt.json ? console.log(JSON.stringify(data !== undefined ? data : { ok: true, text }, null, 2)) : console.log(text));
  const save = (s, text) => { const n = write(cfgFile, s); const warn = check(cfgFile, n); say(text + (warn.length ? `\nnote: ${warn.join('\nnote: ')}` : ''), { ok: true, text, warnings: warn, scenario: n }); return n; };
  if (!sub || opt.help) return console.log(USAGE);
  if (sub === 'list') { const l = list(cfgFile); return say(l.length ? l.map((x) => (x.error ? `${x.name}: ${x.error}` : `${x.name.padEnd(16)} ${x.duration}s ${x.width}x${x.height} @${x.fps}  ${x.actors.join(', ') || '(no actors)'}`)).join('\n') : 'no scenarios yet (rigkit scenario new <name>)', l); }
  if (!name) throw new Error(USAGE);
  if (sub === 'new') {
    if (!NAME.test(name)) throw new Error('name a scenario with lowercase letters, digits and -, starting with a letter');
    if (fs.existsSync(fileOf(cfgFile, name))) throw new Error(`there's a scenario called ${name} already`);
    return save(blank(name, opt), `made the scenario ${name} (${path.relative(process.cwd(), fileOf(cfgFile, name))})`);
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
    if (s.markers.length) lines.push(`  markers: ${s.markers.map((m) => `${m.t}s ${m.name}`).join(', ')}`);
    if (s.captions.length) lines.push(`  captions: ${s.captions.map((m) => `${m.t}s "${m.text}"`).join(', ')}`);
    if (s.audio.length) lines.push(`  sound: ${s.audio.map((m) => `${m.t}s ${m.file}${m.gain !== 1 ? ` x${m.gain}` : ''}`).join(', ')}`);
    for (const w of check(cfgFile, s)) lines.push(`  note: ${w}`);
    return console.log(lines.join('\n'));
  }
  if (sub === 'check') { const w = check(cfgFile, s); return say(w.length ? w.join('\n') : `${name}: fine`, { warnings: w }); }
  if (sub === 'set') {
    const values = {};
    for (const k of ['title', 'width', 'height', 'fps', 'duration', 'background', 'backdrop']) if (opt[k] != null) values[k] = opt[k];
    if (opt['backdrop-box'] != null) values.backdropBox = opt['backdrop-box'] === true ? '' : opt['backdrop-box'];
    if (opt.backdrop && opt.backdrop !== true && fs.existsSync(path.resolve(opt.backdrop)) && path.dirname(path.resolve(opt.backdrop)) !== assetsOf(cfgFile, name)) {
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
    if (what === 'set') {
      const values = {};
      for (const k of ['x', 'y', 'width', 'scale', 'rot', 'opacity', 'z', 'flip', 'character']) if (opt[k] != null) values[k] = opt[k];
      if (opt.rename) values.id = opt.rename;
      return save(apply(s, { do: 'actor-set', id: who, values }), `${name}: ${who} set ${Object.keys(values).join(', ')}`);
    }
    throw new Error('rigkit scenario actor <name> add|set|rm …');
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
    if (what === 'rm') return save(apply(s, { do: 'audio', file, remove: true }), `${name}: removed ${file}`);
    if (what !== 'add' || !file) throw new Error('rigkit scenario audio <name> add <file> [--at t] [--gain g] | rm <file>');
    let f = file;
    if (fs.existsSync(path.resolve(file))) { fs.mkdirSync(assetsOf(cfgFile, name), { recursive: true }); const to = path.join(assetsOf(cfgFile, name), path.basename(file)); if (path.resolve(file) !== to) fs.copyFileSync(path.resolve(file), to); f = path.basename(file); }
    return save(apply(s, { do: 'audio', file: f, t: opt.at || 0, gain: opt.gain }), `${name}: sound ${f} at ${opt.at || 0}s`);
  }
  if (sub === 'export') {
    if (!opt.html && !opt.mp4) throw new Error('rigkit scenario export <name> --html out.html and/or --mp4 out.mp4');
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

module.exports = { FORMAT, NAME, PROPS, CAMERA, EASES, dirOf, fileOf, assetsOf, blank, list, read, write, normalize, check, apply, html, mp4, frame, cmd, USAGE };
