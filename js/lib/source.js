// Source artwork for a character or prop: where its reference image comes
// from. One editable record, <dir>/source/source.json, written the same way by
// the command line (rigkit source ...) and the editor's Source page, so an
// artist can switch between them:
//
//   media        the imported still image or video (copied into source/media/)
//   frames       frames picked from the video (by index or time; each kept as
//                source/frames/frame-<index>.png, so a choice can be revisited)
//   generations  AI runs: prompt, optional reference (a picked frame, the
//                image, or any file), and the alternatives it produced
//                (source/gen/<id>/<n>.png); also images made elsewhere (a
//                chat app, a design tool) recorded with their prompts
//                (rigkit source record), and the user's notes and picks:
//                the Generate tab's gallery
//   base         the image chosen to draw from: the image, a frame, or one
//                generated alternative
//   uses         reference-<view>.png files made from a base, fitted onto
//                the stage, with the base they came from
//
// AI generation uses a built-in provider (generate.js: openai, gemini, with
// the user's own key from the environment or a git-ignored .env) or a command
// you choose. Pick one with --provider, or set `generate` in rigkit.config.js
// to a provider name or a command (RIGKIT_IMAGE_COMMAND overrides it). A
// command is run by the shell with these in its environment and must write
// PNG files into RIGKIT_OUT:
//   RIGKIT_PROMPT      the prompt
//   RIGKIT_COUNT       how many alternatives to make
//   RIGKIT_OUT         the folder to write them to
//   RIGKIT_REFERENCE   a reference image's path, or empty
// Video needs ffmpeg and ffprobe on the PATH; fitting needs python3 + pillow.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const IMAGE = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];
const VIDEO = ['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi', '.gif'];
const rel = (dir, p) => path.relative(dir, p).split(path.sep).join('/');

function file(dir) {
  return path.join(dir, 'source', 'source.json');
}

function read(dir) {
  const f = file(dir);
  const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { 'rigkit-source': 1, media: null, frames: [], generations: [], base: null, uses: {} };
  // References: every image imported into source/media (style references,
  // photos), each with where it came from when known. Older records list
  // only the latest import; the rest are found on disk.
  s.refs = Array.isArray(s.refs) ? s.refs : [];
  const md = path.join(dir, 'source', 'media');
  if (fs.existsSync(md)) for (const n of fs.readdirSync(md).sort()) {
    const fr = `source/media/${n}`;
    if (!IMAGE.includes(path.extname(n).toLowerCase()) || s.refs.some((r) => r.file === fr)) continue;
    const m = s.media && s.media.file === fr ? s.media : {};
    s.refs.push({ file: fr, ...(m.url ? { url: m.url } : {}), bytes: fs.statSync(path.join(md, n)).size, at: m.imported || fs.statSync(path.join(md, n)).mtime.toISOString() });
  }
  return s;
}
// A reference by name: "base" / "frame" (the chosen image), "g7:1" (a
// generation's image), "ref:poster.jpg" or "poster.jpg" (an imported
// reference), or a path inside the character's folder. -> a path relative to dir
function refFile(dir, s, r) {
  r = String(r);
  if (r === 'base' || r === 'frame' || r === 'chosen') { if (!s.base) throw new Error('nothing chosen to use as the reference yet'); return s.base.file; }
  const g = r.match(/^(g\d+):(\d+)$/);
  if (g) { const run = (s.generations || []).find((x) => x.id === g[1]); const f = run && run.files[+g[2] - 1]; if (!f) throw new Error(`no image ${r} in the gallery`); return f; }
  const n = r.replace(/^ref:/, '');
  const hit = (s.refs || []).find((x) => x.file === n || path.basename(x.file) === n);
  if (hit) return hit.file;
  const abs = path.resolve(dir, n);
  if (!abs.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(abs)) throw new Error(`no reference "${r}" (use "chosen", "g7:1" or an imported reference's name)`);
  return rel(dir, abs);
}
const refFiles = (dir, s, reference) => (reference == null || reference === false ? [] : [].concat(reference)).map((r) => refFile(dir, s, r)).filter((f, i, a) => a.indexOf(f) === i).slice(0, 8);

function write(dir, s) {
  fs.mkdirSync(path.join(dir, 'source'), { recursive: true });
  fs.writeFileSync(file(dir), JSON.stringify(s, null, 2) + '\n');
  return s;
}

function tool(name) {
  const r = spawnSync(name, ['-version'], { stdio: 'ignore' });
  if (r.error) throw new Error(`${name} is needed for video (install ffmpeg)`);
}

// Duration, frame rate and frame count of a video.
function probe(video) {
  tool('ffprobe');
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets',
    '-show_entries', 'stream=r_frame_rate,nb_read_packets,width,height:format=duration', '-of', 'json', video], { encoding: 'utf8' }));
  const st = out.streams[0] || {};
  const [a, b] = String(st.r_frame_rate || '0/1').split('/').map(Number);
  const fps = b ? a / b : 0;
  const duration = +out.format.duration || 0;
  return { fps: +fps.toFixed(3), duration, frames: +st.nb_read_packets || Math.round(duration * fps), width: st.width, height: st.height };
}

// Copy a still image or a video into source/media/. Returns the record.
function importMedia(dir, src, name, meta = {}) {
  const ext = path.extname(name || src).toLowerCase();
  const kind = VIDEO.includes(ext) && ext !== '.gif' ? 'video' : IMAGE.includes(ext) ? 'image' : null;
  if (!kind) throw new Error(`can't import ${ext || 'a file without an extension'}: use an image (${IMAGE.join(' ')}) or a video (${VIDEO.join(' ')})`);
  const s = read(dir);
  const media = path.join(dir, 'source', 'media');
  fs.mkdirSync(media, { recursive: true });
  const base = path.basename(name || src).replace(/[^\w.-]/g, '_');
  const dest = path.join(media, base);
  if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
  const fr = rel(dir, dest), at = new Date().toISOString();
  if (kind === 'image') {
    s.refs = (s.refs || []).filter((r) => r.file !== fr);
    s.refs.push({ file: fr, ...(meta.url ? { url: meta.url } : {}), ...(meta.note ? { note: String(meta.note).slice(0, 500) } : {}), ...(meta.licence ? { licence: String(meta.licence).slice(0, 200) } : {}), bytes: fs.statSync(dest).size, at });
  }
  // A style reference stays a reference: the imported image and the chosen one don't change.
  if (meta.asReference && kind === 'image') return write(dir, s);
  s.media = { kind, file: fr, imported: at };
  if (kind === 'video') Object.assign(s.media, probe(dest));
  if (kind === 'image') s.base = { from: 'image', file: s.media.file }; // a new image is the one to draw from
  return write(dir, s);
}

// Import from a link: an image or video URL, or a web page whose og:video /
// og:image points at one. The file is downloaded (http and https only, at
// most maxMB, and only if its type is an image or a video) and imported like
// a dropped file; nothing on the page is run. Records the link (media.url)
// and what was downloaded (media.downloaded). -> {record, note}
async function importUrl(dir, url, { maxMB = 200, note: why, licence, asReference = false } = {}) {
  let u;
  try { u = new URL(url); } catch (e) { throw new Error('not a link: ' + String(url).slice(0, 80)); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links can be imported');
  const get = async (href) => {
    const r = await fetch(href, { redirect: 'follow', headers: { 'User-Agent': 'rigkit (image import)', Accept: 'image/*,video/*,text/html;q=0.8' } });
    if (!r.ok) throw new Error(`${new URL(href).host} answered HTTP ${r.status}`);
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const size = +r.headers.get('content-length') || 0;
    if (size > maxMB * 1e6) throw new Error(`the file is ${(size / 1e6).toFixed(0)} MB; the limit is ${maxMB} MB`);
    return { r, type, final: r.url || href };
  };
  let { r, type, final } = await get(u.href);
  let note = '';
  if (type === 'text/html' || type === 'application/xhtml+xml') {
    // A page: use the media it declares for link previews.
    const html = (await r.text()).slice(0, 2e6);
    const meta = (prop) => {
      const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
      const tag = (html.match(re) || [])[0];
      return tag && (tag.match(/content=["']([^"']+)["']/i) || [])[1];
    };
    const media = meta('og:video:secure_url') || meta('og:video:url') || meta('og:video') || meta('og:image:secure_url') || meta('og:image') || meta('twitter:image');
    if (!media) throw new Error(`${u.host} sent a web page, not an image or video, and the page names no og:image or og:video to use instead`);
    const href = new URL(media.replace(/&amp;/g, '&'), final).href;
    if (!/^https?:/.test(href)) throw new Error('the page points at media that isn\'t an http(s) link');
    ({ r, type, final } = await get(href));
    note = `the page's ${/video/.test(type) ? 'og:video' : 'og:image'}`;
  }
  if (!/^(image|video)\//.test(type)) throw new Error(`${new URL(final).host} sent ${type || 'something without a type'}, not an image or a video`);
  // Read it with the cap enforced as it comes in (content-length can be missing).
  const chunks = [];
  let total = 0;
  for await (const c of r.body) {
    total += c.length;
    if (total > maxMB * 1e6) throw new Error(`the download passed ${maxMB} MB; stopped`);
    chunks.push(Buffer.from(c));
  }
  const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/bmp': '.bmp', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-m4v': '.m4v' }[type];
  if (!ext) throw new Error(`can't import ${type}: use an image (png, jpeg, webp, gif) or a video (mp4, webm, mov)`);
  const base = (path.basename(new URL(final).pathname).replace(/\.[^.]*$/, '') || 'download').replace(/[^\w-]/g, '_').slice(0, 60);
  const tmp = path.join(require('os').tmpdir(), `rigkit-url-${process.pid}-${Date.now()}${ext}`);
  fs.writeFileSync(tmp, Buffer.concat(chunks));
  try {
    const s = importMedia(dir, tmp, base + ext, { url: u.href, note: why, licence, asReference });
    if (!(asReference && /image/.test(type))) { s.media.url = u.href; s.media.downloaded = { from: final, type, bytes: total, ...(note ? { via: note } : {}) }; write(dir, s); }
    return { record: s, note: `Downloaded ${(total / 1024).toFixed(0)} KB ${type} from ${new URL(final).host}${note ? ` (${note})` : ''}` };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Pick a frame of the imported video by index or by time (seconds, or
// [hh:]mm:ss[.ms]); writes source/frames/frame-<index>.png and makes it the
// base. The same frame comes out whichever way it's named.
function pickFrame(dir, { index, time } = {}) {
  const s = read(dir);
  if (!s.media || s.media.kind !== 'video') throw new Error('import a video first');
  tool('ffmpeg');
  const fps = s.media.fps || probe(path.join(dir, s.media.file)).fps;
  if (index == null) {
    if (time == null) throw new Error('give a frame index or a time');
    index = Math.round(parseTime(time) * fps);
  }
  index = Math.max(0, Math.min((s.media.frames || Infinity) - 1, Math.round(+index)));
  const out = path.join(dir, 'source', 'frames', `frame-${index}.png`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, s.media.file), '-vf', `select=eq(n\\,${index})`, '-frames:v', '1', out]);
  if (!fs.existsSync(out)) throw new Error(`no frame ${index} in the video`);
  const frame = { index, time: +(index / fps).toFixed(3), file: rel(dir, out) };
  s.frames = (s.frames || []).filter((f) => f.index !== index).concat(frame).sort((a, b) => a.index - b.index);
  s.base = { from: 'frame', index, time: frame.time, file: frame.file };
  write(dir, s);
  return frame;
}

function parseTime(t) {
  if (typeof t === 'number') return t;
  const parts = String(t).split(':').map(Number);
  if (parts.some(isNaN)) throw new Error(`bad time "${t}" (use seconds or [hh:]mm:ss.ms)`);
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

// Run an image generator. reference: a path relative to dir, 'frame' / 'base'
// (the current base), or null. provider: a built-in ('openai', 'gemini',
// 'placeholder') or omitted for the configured one (see generator()).
// turnaround: 'biped' | 'topdown' wraps the prompt (a description) into the
// turnaround request rigkit draws from best. model: the provider's model, if
// not its default. Returns the generation record; keys are never part of it.
const styledOf = (prompt, refs) => refs.length > 1 || /\b(styles?|shad(ed|ing)|realistic|3d|painterly|watercolou?r|texture[ds]?|cut-?out|halftone)\b|سبک/i.test(prompt);
async function generate(dir, { prompt, count = 2, reference = null, provider, model, turnaround, quality, shape, command, cwd, agent = null } = {}) {
  const G = require('./generate');
  if (!prompt) throw new Error('give a prompt');
  const conf = generator(cwd || dir);
  // The project's settings (rigkit.project.json): images off, or only from the key.
  const ai = require('./project').aiOf(conf.root);
  if (ai.mode === 'none' || ai.images === 'none') throw Object.assign(new Error('image generation is off in this project\u2019s settings (\u24d8 in the studio, or rigkit project set): import images instead'), { setup: 'ai' });
  if (ai.images === 'provider') agent = null;
  if (!provider && ai.provider) provider = ai.provider;
  if (agent) {
    // An agent without an image model of its own hands the task back
    // (rigkit_agent_fail "use-provider"): the project's image provider makes them.
    try { return await generateWith(dir, { prompt, count, reference, turnaround }, async (o) => ({ provider: 'agent', ...(await require('./agent').images(agent, o)) })); }
    catch (e) {
      if (!e.useProvider) throw e;
      G.loadEnv(conf.root);
      const ready = G.available().filter((p) => p.ready);
      provider = provider || (conf.command && G.PROVIDERS[conf.command] ? conf.command : null) || ((ready.find((p) => p.paid) || ready[0]) || {}).name;
      if (!provider) throw Object.assign(new Error('your agent has no image model, and no image key is set yet: add one in the studio (\u24d8 \u2192 Image key) or set OPENAI_API_KEY or GEMINI_API_KEY in the project\u2019s .env'), { setup: 'key' });
    }
  }
  if (G.loadEnv(conf.root) && !G.envIgnored(conf.root)) console.warn('rigkit: WARNING: .env is not git-ignored; add .env to .gitignore so a key is never committed.');
  let use = provider ? { builtin: provider } : command ? { command, cwd } : conf;
  if (use.command && G.PROVIDERS[use.command]) use = { builtin: use.command };
  if (use.builtin && !G.PROVIDERS[use.builtin]) throw new Error(`unknown provider "${use.builtin}" (built in: ${Object.keys(G.PROVIDERS).join(', ')})`);
  if (!use.builtin && !use.command) {
    throw new Error(`no image generator: pass --provider (${Object.keys(G.PROVIDERS).join(', ')}), or set \`generate\` in rigkit.config.js to one of those or to a command (see README: Source artwork)`);
  }
  // "project": the project's views (rigkit.project.json), left to right.
  if (turnaround === 'project') turnaround = projectViews(dir);
  if (turnaround && !Array.isArray(turnaround) && !['biped', 'topdown'].includes(turnaround)) throw new Error('turnaround is project, biped or topdown');
  if (use.builtin && G.PROVIDERS[use.builtin].key) G.keyFor(use.builtin); // a missing key fails before anything is made
  const s = read(dir);
  const refs = refFiles(dir, s, reference), ref = refs[0] || null;
  const full = turnaround ? G.turnaround(prompt, turnaround, { styled: styledOf(prompt, refs) }) : prompt;
  const id = 'g' + ((s.generations || []).reduce((m, g) => Math.max(m, +g.id.slice(1) || 0), 0) + 1);
  const out = path.join(dir, 'source', 'gen', id);
  fs.mkdirSync(out, { recursive: true });
  let used;
  try {
    if (use.builtin) {
      const r = await G.RUN[use.builtin]({ prompt: full, count, reference: ref ? path.resolve(dir, ref) : null, references: refs.map((f) => path.resolve(dir, f)), out, shape: shape || (turnaround ? 'landscape' : 'square'), model, quality });
      used = { provider: use.builtin, model: r.model };
    } else {
      const r = spawnSync(use.command, {
        shell: true, cwd: use.cwd || dir, encoding: 'utf8', timeout: 10 * 60 * 1000,
        env: { ...process.env, RIGKIT_PROMPT: full, RIGKIT_COUNT: String(count), RIGKIT_OUT: out, RIGKIT_REFERENCE: ref ? path.resolve(dir, ref) : '', RIGKIT_REFERENCES: refs.map((f) => path.resolve(dir, f)).join('\n') },
      });
      if (r.status !== 0) throw new Error(`the generator failed (${r.status ?? r.signal}): ${(r.stderr || r.stdout || '').trim().slice(-400)}`);
      used = { provider: 'command' };
    }
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true });
    throw e;
  }
  const files = fs.readdirSync(out).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => rel(dir, path.join(out, f)));
  if (!files.length) {
    fs.rmSync(out, { recursive: true, force: true });
    throw new Error('the generator returned no images');
  }
  const g = { id, prompt: full, ...(turnaround ? { description: prompt, turnaround } : {}), ...used, count, reference: ref, ...(refs.length > 1 ? { references: refs } : {}), files, at: new Date().toISOString() };
  s.generations = (s.generations || []).concat(g);
  write(dir, s);
  return g;
}

const nextId = (s) => 'g' + ((s.generations || []).reduce((m, g) => Math.max(m, +g.id.slice(1) || 0), 0) + 1);
const IMG = /\.(png|jpe?g|webp)$/i;

// Images made elsewhere (a chat app, a design tool, by hand), kept as a
// generation with the prompt they were made from, so the gallery has the whole
// history to build on. Copied into source/gen/<id>/.
//   meta: {prompt, provider, model, at (a date), reference, notes, picked ([n] or true)}
function record(dir, files, { prompt, provider, model, at, reference, notes, picked } = {}) {
  if (!files || !files.length) throw new Error('give the image files');
  if (!prompt || !String(prompt).trim()) throw new Error('give the prompt the images were made from (--prompt)');
  for (const f of files) {
    if (!IMG.test(f)) throw new Error(`${path.basename(f)}: record png, jpg or webp images`);
    if (!fs.existsSync(f)) throw new Error(`no file ${f}`);
  }
  const when = at ? new Date(at) : new Date();
  if (isNaN(when)) throw new Error(`"${at}" isn't a date`);
  const s = read(dir);
  const id = nextId(s);
  const out = path.join(dir, 'source', 'gen', id);
  fs.mkdirSync(out, { recursive: true });
  const kept = files.map((f, i) => {
    const to = path.join(out, `${i + 1}${path.extname(f).toLowerCase().replace('.jpeg', '.jpg')}`);
    fs.copyFileSync(f, to);
    return rel(dir, to);
  });
  const g = {
    id, prompt: String(prompt).trim(), provider: provider || 'elsewhere', ...(model ? { model } : {}), count: kept.length,
    reference: reference || null, files: kept, at: when.toISOString(), recorded: new Date().toISOString(),
    ...(notes ? { notes: String(notes) } : {}), ...(picked ? { picked: picked === true ? kept.map((_, i) => i + 1) : [].concat(picked).map(Number) } : {}),
  };
  s.generations = (s.generations || []).concat(g);
  write(dir, s);
  return g;
}

// The gallery's notes and picks on a generation: {notes?, picked?: [n]}.
function mark(dir, id, { notes, picked } = {}) {
  const s = read(dir);
  const g = (s.generations || []).find((x) => x.id === id);
  if (!g) throw new Error(`no generation ${id}`);
  if (notes !== undefined) { if (String(notes).trim()) g.notes = String(notes).slice(0, 2000); else delete g.notes; }
  if (picked !== undefined) {
    const p = [].concat(picked || []).map(Number).filter((n) => n >= 1 && n <= g.files.length);
    if (p.length) g.picked = [...new Set(p)].sort((a, b) => a - b); else delete g.picked;
  }
  write(dir, s);
  return g;
}

// Generate through the connected agent (agent.js): the same record as a provider's.
// The views of the project a character folder is in (the nearest rigkit.config.js up).
function projectViews(dir) {
  let d = path.resolve(dir);
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(d, 'rigkit.config.js'))) return require('./project').viewsOfRoot(d);
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return 'biped';
}
async function generateWith(dir, { prompt, count, reference, turnaround }, run) {
  if (turnaround === 'project') turnaround = projectViews(dir);
  const G = require('./generate');
  const s = read(dir);
  const refs = refFiles(dir, s, reference), ref = refs[0] || null;
  const full = turnaround ? G.turnaround(prompt, turnaround, { styled: styledOf(prompt, refs) }) : prompt;
  const id = 'g' + ((s.generations || []).reduce((m, g) => Math.max(m, +g.id.slice(1) || 0), 0) + 1);
  const out = path.join(dir, 'source', 'gen', id);
  fs.mkdirSync(out, { recursive: true });
  let used;
  try { used = await run({ prompt: full, count, reference: ref ? path.resolve(dir, ref) : null, references: refs.map((f) => path.resolve(dir, f)), out }); } catch (e) { fs.rmSync(out, { recursive: true, force: true }); throw e; }
  const files = fs.readdirSync(out).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => rel(dir, path.join(out, f)));
  if (!files.length) { fs.rmSync(out, { recursive: true, force: true }); throw new Error('your agent returned no images'); }
  const g = { id, prompt: full, ...(turnaround ? { description: prompt, turnaround } : {}), ...used, count, reference: ref, ...(refs.length > 1 ? { references: refs } : {}), files, at: new Date().toISOString() };
  s.generations = (s.generations || []).concat(g);
  write(dir, s);
  return g;
}

// The configured generator: RIGKIT_IMAGE_COMMAND, else `generate` in the
// nearest rigkit.config.js at or above `from` (a built-in provider's name or a
// command, run from the config's folder). root: that folder, whose .env is read.
function generator(from) {
  let root = null, command = null, cwd = null;
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    const f = path.join(d, 'rigkit.config.js');
    if (fs.existsSync(f)) {
      root = d;
      const c = require('./config').requireConfig(f);
      // generate: a provider ('openai'), {provider, model}, or a command of your own.
      if (c.generate) {
        if (typeof c.generate === 'object') {
          command = c.generate.provider || c.generate.command;
          const p = require('./generate').PROVIDERS[command];
          if (c.generate.model && p && p.model && !process.env[p.model]) process.env[p.model] = c.generate.model;
        } else command = c.generate;
        cwd = d;
      }
      // env: extra env files (a path or a list, from the config's folder) with the project's keys.
      for (const e of [].concat(c.env || [])) require('./generate').loadEnvFile(path.resolve(d, e));
      break;
    }
    if (path.dirname(d) === d) break;
  }
  if (process.env.RIGKIT_IMAGE_COMMAND) { command = process.env.RIGKIT_IMAGE_COMMAND; cwd = process.cwd(); }
  if (process.env.RIGKIT_GENERATE) command = process.env.RIGKIT_GENERATE; // rigkit editor --provider
  return { command, cwd, root: root || path.resolve(from) };
}

// Choose the base: 'image', 'frame:<index>', or '<generation id>:<n>' (n from 1).
function choose(dir, pick) {
  const s = read(dir);
  let base;
  if (pick === 'image') {
    if (!s.media || s.media.kind !== 'image') throw new Error('no imported image');
    base = { from: 'image', file: s.media.file };
  } else if (/^frame:\d+$/.test(pick)) {
    const f = (s.frames || []).find((x) => x.index === +pick.split(':')[1]);
    if (!f) throw new Error(`frame ${pick.split(':')[1]} hasn't been picked (rigkit source frame ...)`);
    base = { from: 'frame', index: f.index, time: f.time, file: f.file };
  } else {
    const m = /^(g\d+):(\d+)$/.exec(pick || '');
    const g = m && (s.generations || []).find((x) => x.id === m[1]);
    if (!g || !g.files[+m[2] - 1]) throw new Error(`no such choice "${pick}": use image, frame:<index> or <generation>:<n>, e.g. g1:2`);
    base = { from: 'generation', generation: g.id, n: +m[2], file: g.files[+m[2] - 1] };
  }
  s.base = base;
  write(dir, s);
  return base;
}

// Fit the base onto the stage and save it as reference-<view>.png beside
// draw.py, for drawing over (draw.py --preview, the editor). A plain
// background round the subject is trimmed first (trim: false keeps the whole
// image); then it's scaled to fit inside the stage with a margin, centred,
// standing on the bottom margin.
// column: [i, n] takes the i-th of n views side by side first (one view of a
// turnaround sheet: [1, 2] the front, [2, 2] the side); row: [i, n] the i-th
// of n bands from the top (a sheet with views on top and parts below);
// crop: [x0, y0, x1, y1] a box as fractions of the image, before both.
// The sheet's plain background (whatever touches the edges) becomes the
// stage's white, and thin lines (a ground line, a rule) don't stretch the trim.
// The view a reference is for when none is named: the character's first drawn
// view, else the project's first view, else front.
// The view a reference is for when none is named: with column i/n of a sheet
// in the project's views (n of them), the i-th; else the first of the
// character's views (or the project's) still without one; else the first.
function firstView(dir, { column = null, uses = {} } = {}) {
  const pv = projectViews(dir);
  if (column && Array.isArray(pv) && pv.length === column[1]) return pv[column[0] - 1].name;
  let own = [];
  try { const rig = fs.readdirSync(dir).find((f) => f.endsWith('.rig.json')); if (rig) own = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, rig), 'utf8')).views || {}); } catch (e) { /* not drawn yet */ }
  const all = own.length ? own : Array.isArray(pv) ? pv.map((v) => v.name) : [];
  return all.find((v) => !uses[v]) || all[0] || 'front';
}
function use(dir, { view = null, stage = [700, 1000], margin = 0.05, trim = true, column = null, row = null, crop = null } = {}) {
  for (const [k, v] of [['column', column], ['row', row]]) if (v && !(v[1] >= 1 && v[0] >= 1 && v[0] <= v[1])) throw new Error(`${k} is i/n, e.g. 1/2`);
  if (crop && !(crop.length === 4 && crop.every((v) => v >= 0 && v <= 1) && crop[2] > crop[0] && crop[3] > crop[1])) throw new Error('crop is [x0, y0, x1, y1], fractions of the image');
  const s = read(dir);
  if (!s.base) throw new Error('choose a base image first');
  if (!view) view = firstView(dir, { column, uses: s.uses || {} });
  if (!/^[\w-]+$/.test(view)) throw new Error('view names use letters, digits, - and _');
  const out = path.join(dir, `reference-${view}.png`);
  const py = `
import sys, json
from PIL import Image, ImageChops, ImageDraw
src, out, w, h, m, trim = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), sys.argv[6] == '1'
ci, cn, ri, rn = int(sys.argv[7]), int(sys.argv[8]), int(sys.argv[9]), int(sys.argv[10])
crop = json.loads(sys.argv[11])
im = Image.open(src).convert('RGBA')
if crop:
    im = im.crop((round(crop[0] * im.width), round(crop[1] * im.height), round(crop[2] * im.width), round(crop[3] * im.height)))
def inkof(im):
    corner = im.getpixel((0, 0))
    return ImageChops.difference(im, Image.new('RGBA', im.size, corner)).convert('L').point(lambda v: 255 if v > 24 else 0)
def cut(im, i, n, across):
    # the i-th of n views, cut at the widest blank gaps between them (across: rows)
    ink = inkof(im)
    W, H = (im.height, im.width) if across else (im.width, im.height)
    px = (lambda a, b: ink.getpixel((b, a))) if across else (lambda a, b: ink.getpixel((a, b)))
    counts = [sum(1 for b in range(0, H, 2) if px(a, b)) for a in range(W)]
    thin = max(3, H // 2 // 50)  # a ground line or a thin rule doesn't count as a view
    blank = [c <= thin for c in counts]
    gaps, a = [], 0
    while a < W:
        if blank[a]:
            s0 = a
            while a < W and blank[a]:
                a += 1
            if s0 > 0 and a < W:
                gaps.append((a - s0, (s0 + a) // 2))
        else:
            a += 1
    cuts = sorted(c for _, c in sorted(gaps, reverse=True)[:n - 1]) if len(gaps) >= n - 1 else [round(W * k / n) for k in range(1, n)]
    e = [0] + cuts + [W]
    return im.crop((0, e[i - 1], im.width, e[i]) if across else (e[i - 1], 0, e[i], im.height))
if rn > 1:
    im = cut(im, ri, rn, True)
if cn > 1:
    im = cut(im, ci, cn, False)
if trim:
    # The background: the plain colour connected to the edges goes transparent
    # (a cream sheet doesn't leave a cream box on the white stage).
    ink = inkof(im)
    for xy in ((0, 0), (im.width - 1, 0), (0, im.height - 1), (im.width - 1, im.height - 1)):
        if ink.getpixel(xy) == 0:
            ImageDraw.floodfill(ink, xy, 128)
    a = im.getchannel('A').point(lambda v: v)
    a.paste(0, mask=ink.point(lambda v: 255 if v == 128 else 0))
    im.putalpha(a)
    # Trim to the figure: columns and rows with more than a thin line of ink.
    fg = ink.point(lambda v: 255 if v == 255 else 0)
    tw, th = max(2, im.height // 120), max(2, im.width // 120)
    cols = [x for x in range(im.width) if sum(1 for y in range(0, im.height, 2) if fg.getpixel((x, y))) > tw]
    rows = [y for y in range(im.height) if sum(1 for x in range(0, im.width, 2) if fg.getpixel((x, y))) > th]
    if cols and rows:
        im = im.crop((cols[0], rows[0], cols[-1] + 1, rows[-1] + 1))
k = min(w * (1 - 2 * m) / im.width, h * (1 - 2 * m) / im.height)
im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
bg = Image.new('RGBA', (w, h), 'white')
bg.alpha_composite(im, ((w - im.width) // 2, round(h * (1 - m)) - im.height))
bg.convert('RGB').save(out)
`;
  const r = spawnSync('python3', ['-c', py, path.join(dir, s.base.file), out, String(stage[0]), String(stage[1]), String(margin), trim ? '1' : '0', String(column ? column[0] : 1), String(column ? column[1] : 1), String(row ? row[0] : 1), String(row ? row[1] : 1), JSON.stringify(crop || null)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('fitting the image failed (needs python3 with pillow): ' + (r.stderr || '').trim().slice(-300));
  s.uses = s.uses || {};
  s.uses[view] = { file: rel(dir, out), stage, trim, ...(column ? { column: column.join('/') } : {}), ...(row ? { row: row.join('/') } : {}), ...(crop ? { crop } : {}), base: s.base, at: new Date().toISOString() };
  write(dir, s);
  // Parts shows each view's reference under that view's drawing (draw.py
  // --parts writes the list): add this one now, so it shows without running
  // draw.py again.
  const refJson = path.join(dir, 'parts', 'reference.json');
  if (fs.existsSync(refJson)) {
    let r = {};
    try { r = JSON.parse(fs.readFileSync(refJson, 'utf8')); } catch (e) { /* rewrite it */ }
    const img = path.relative(path.dirname(refJson), out).split(path.sep).join('/');
    // Each view keeps its own; image (the first view's) stays for older editors.
    fs.writeFileSync(refJson, JSON.stringify({ ...r, stage: r.stage || stage, image: r.image || img, views: { ...(r.views || {}), [view]: img }, crop: null, scale: 1, offset: [0, 0] }));
  }
  return { ...s.uses[view], view };
}

module.exports = { read, write, refFile, importMedia, importUrl, pickFrame, generate, record, mark, generator, choose, use, probe, parseTime, IMAGE, VIDEO };
