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
//                (source/gen/<id>-<n>.png)
//   base         the image chosen to draw from: the image, a frame, or one
//                generated alternative
//   uses         reference-<view>.png files made from a base, fitted onto
//                the stage, with the base they came from
//
// AI generation runs a command you choose (rigkit doesn't bundle a provider or
// handle keys): `generate` in rigkit.config.js, or RIGKIT_IMAGE_COMMAND. It is
// run by the shell with these in its environment and must write PNG files into
// RIGKIT_OUT:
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
  if (!fs.existsSync(f)) return { 'rigkit-source': 1, media: null, frames: [], generations: [], base: null, uses: {} };
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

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
function importMedia(dir, src, name) {
  const ext = path.extname(name || src).toLowerCase();
  const kind = VIDEO.includes(ext) && ext !== '.gif' ? 'video' : IMAGE.includes(ext) ? 'image' : null;
  if (!kind) throw new Error(`can't import ${ext || 'a file without an extension'}: use an image (${IMAGE.join(' ')}) or a video (${VIDEO.join(' ')})`);
  const s = read(dir);
  const media = path.join(dir, 'source', 'media');
  fs.mkdirSync(media, { recursive: true });
  const base = path.basename(name || src).replace(/[^\w.-]/g, '_');
  const dest = path.join(media, base);
  if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
  s.media = { kind, file: rel(dir, dest), imported: new Date().toISOString() };
  if (kind === 'video') Object.assign(s.media, probe(dest));
  if (kind === 'image' && !s.base) s.base = { from: 'image', file: s.media.file };
  return write(dir, s);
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

// Run the configured generator. reference: a path relative to dir, 'frame' /
// 'base' (the current base), or null. Returns the generation record.
function generate(dir, { prompt, count = 4, reference = null, command, cwd }) {
  if (!command) ({ command, cwd } = generator(cwd || dir));
  if (!command) throw new Error('no image generator: set `generate` in rigkit.config.js or RIGKIT_IMAGE_COMMAND (see README: Source artwork)');
  if (!prompt) throw new Error('give a prompt');
  const s = read(dir);
  let ref = null;
  if (reference === 'base' || reference === 'frame') {
    if (!s.base) throw new Error('nothing chosen to use as the reference yet');
    ref = s.base.file;
  } else if (reference) ref = rel(dir, path.resolve(dir, reference));
  const id = 'g' + ((s.generations || []).reduce((m, g) => Math.max(m, +g.id.slice(1) || 0), 0) + 1);
  const out = path.join(dir, 'source', 'gen', id);
  fs.mkdirSync(out, { recursive: true });
  const r = spawnSync(command, {
    shell: true, cwd: cwd || dir, encoding: 'utf8', timeout: 10 * 60 * 1000,
    env: { ...process.env, RIGKIT_PROMPT: prompt, RIGKIT_COUNT: String(count), RIGKIT_OUT: out, RIGKIT_REFERENCE: ref ? path.resolve(dir, ref) : '' },
  });
  if (r.status !== 0) throw new Error(`the generator failed (${r.status ?? r.signal}): ${(r.stderr || r.stdout || '').trim().slice(-400)}`);
  const files = fs.readdirSync(out).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => rel(dir, path.join(out, f)));
  if (!files.length) throw new Error(`the generator wrote no images to ${rel(dir, out)}`);
  const g = { id, prompt, count, reference: ref, files, at: new Date().toISOString() };
  s.generations = (s.generations || []).concat(g);
  write(dir, s);
  return g;
}

// The generator command: RIGKIT_IMAGE_COMMAND, else `generate` in the nearest
// rigkit.config.js at or above `from` (run from the config's folder).
function generator(from) {
  if (process.env.RIGKIT_IMAGE_COMMAND) return { command: process.env.RIGKIT_IMAGE_COMMAND, cwd: process.cwd() };
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    const f = path.join(d, 'rigkit.config.js');
    if (fs.existsSync(f)) {
      delete require.cache[f];
      const c = require(f);
      if (c.generate) return { command: c.generate, cwd: d };
    }
    if (path.dirname(d) === d) return {};
  }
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
function use(dir, { view = 'front', stage = [700, 1000], margin = 0.05, trim = true } = {}) {
  const s = read(dir);
  if (!s.base) throw new Error('choose a base image first');
  if (!/^[\w-]+$/.test(view)) throw new Error('view names use letters, digits, - and _');
  const out = path.join(dir, `reference-${view}.png`);
  const py = `
import sys
from PIL import Image
from PIL import ImageChops
src, out, w, h, m, trim = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), sys.argv[6] == '1'
im = Image.open(src).convert('RGBA')
if trim:  # crop to what differs from the corner colour (a plain background)
    bg = Image.new('RGBA', im.size, im.getpixel((0, 0)))
    box = ImageChops.difference(im, bg).convert('L').point(lambda v: 255 if v > 24 else 0).getbbox()
    if box:
        im = im.crop(box)
k = min(w * (1 - 2 * m) / im.width, h * (1 - 2 * m) / im.height)
im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
bg = Image.new('RGBA', (w, h), 'white')
bg.alpha_composite(im, ((w - im.width) // 2, round(h * (1 - m)) - im.height))
bg.convert('RGB').save(out)
`;
  const r = spawnSync('python3', ['-c', py, path.join(dir, s.base.file), out, String(stage[0]), String(stage[1]), String(margin), trim ? '1' : '0'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('fitting the image failed (needs python3 with pillow): ' + (r.stderr || '').trim().slice(-300));
  s.uses = s.uses || {};
  s.uses[view] = { file: rel(dir, out), stage, trim, base: s.base, at: new Date().toISOString() };
  write(dir, s);
  return s.uses[view];
}

module.exports = { read, write, importMedia, pickFrame, generate, generator, choose, use, probe, parseTime, IMAGE, VIDEO };
