// rigkit capture <video>: a video of a person tracked on the command line
// (for agents and scripts), the same way the studio's Capture does it: the
// studio's own tracking code (editor/capture.js, MediaPipe's pose and face
// landmarkers) in headless Chrome or Chromium (rigkit render --setup), fed
// frames that ffmpeg cut from the video, cropped and trimmed. The tracker
// (MediaPipe's code and two models, about 20 MB, Apache-2.0) downloads once
// into ~/.cache/rigkit/capture; after that nothing goes over the network.
// -> a take (<name>.pose.json, posetake.js) for rigkit anim <char> from-mocap.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const R = require('./render');

const KIT = path.join(__dirname, '..', '..');
const VER = '1.5.0';
const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VER}`;
const FILES = {
  'vision_bundle.mjs': `${CDN}/vision_bundle.mjs`,
  'wasm/vision_wasm_internal.js': `${CDN}/wasm/vision_wasm_internal.js`,
  'wasm/vision_wasm_internal.wasm': `${CDN}/wasm/vision_wasm_internal.wasm`,
  'wasm/vision_wasm_module_internal.js': `${CDN}/wasm/vision_wasm_module_internal.js`,
  'wasm/vision_wasm_module_internal.wasm': `${CDN}/wasm/vision_wasm_module_internal.wasm`,
  'pose.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
  'face.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
};
const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|mpe?g|gif)$/i;
const cacheDir = () => process.env.RIGKIT_CAPTURE_CACHE || path.join(os.homedir(), '.cache', 'rigkit', 'capture', VER);

// The tracker's files, downloaded the first time.
function ensureTracker(say = () => {}) {
  const dir = cacheDir();
  const missing = Object.keys(FILES).filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) say(`downloading the tracker once (MediaPipe, about 20 MB) into ${dir}...`);
  for (const f of missing) {
    const out = path.join(dir, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const r = spawnSync('curl', ['-sfL', '--retry', '2', '-o', `${out}.part`, FILES[f]], { stdio: 'ignore' });
    if (r.status !== 0) { fs.rmSync(`${out}.part`, { force: true }); throw new Error(`couldn't download ${FILES[f]}${r.error ? ' (curl is needed)' : ''}`); }
    fs.renameSync(`${out}.part`, out);
  }
  return dir;
}

// "x,y,w,h": fractions of the picture (0..1) or pixels. -> [x, y, w, h] in pixels.
function parseCrop(s, W, H) {
  const v = String(s).split(',').map(Number);
  if (v.length !== 4 || v.some((x) => !Number.isFinite(x) || x < 0)) throw new Error('--crop x,y,w,h: the box\'s left, top, width and height, as fractions of the picture (0.2,0,0.5,1) or pixels');
  const frac = v.every((x) => x <= 1);
  let [x, y, w, h] = frac ? [v[0] * W, v[1] * H, v[2] * W, v[3] * H] : v;
  x = Math.min(W - 2, x); y = Math.min(H - 2, y); w = Math.min(W - x, w); h = Math.min(H - y, h);
  if (w < 16 || h < 16) throw new Error('--crop: the box is too small');
  return [x, y, w, h].map((n) => Math.floor(n / 2) * 2);
}

// Frames as JPEGs in dir, at fps, from..to, cropped, at most 720 pixels tall.
function cut(file, dir, { fps, from, to, crop }) {
  const vf = [`fps=${fps}`];
  if (crop) vf.push(`crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]}`);
  vf.push('scale=-2:\'min(720,ih)\'');
  const args = ['-v', 'error', '-protocol_whitelist', 'file', ...(from ? ['-ss', String(from)] : []), '-i', `file:${path.resolve(file)}`, ...(to != null ? ['-t', String(to - (from || 0))] : []), '-vf', vf.join(','), '-q:v', '3', path.join(dir, '%05d.jpg')];
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.error) throw new Error('reading a video needs ffmpeg on the PATH');
  if (r.status !== 0) throw new Error(`ffmpeg couldn't read ${file}: ${(r.stderr || '').trim().slice(-200)}`);
  return fs.readdirSync(dir).filter((f) => /^\d+\.jpg$/.test(f)).sort();
}

const ORIGIN = 'http://rigkit.capture';
// opts: {out, from, to, crop, fps, face, say, root}. -> {file, take, seconds, frames, body, faces}
async function capture(video, { out = null, from = null, to = null, crop = null, fps = 30, face = true, say = () => {}, root = process.cwd() } = {}) {
  if (!fs.existsSync(video)) throw new Error(`no video ${video}`);
  const info = require('./clip').probe(video);
  if (!(fps > 0 && fps <= 60)) throw new Error('--fps: more than 0, at most 60');
  if (from != null && !(from >= 0)) throw new Error('--from: seconds, 0 or more');
  if (to != null && !(to > (from || 0))) throw new Error('--to comes after --from');
  const box = crop ? parseCrop(crop, info.width, info.height) : null;
  const seconds = (to != null ? Math.min(to, info.duration || to) : info.duration || 0) - (from || 0);
  if (seconds * fps > 3600) throw new Error(`that's about ${Math.round(seconds * fps)} frames (at most 3600): pick a part with --from/--to, or a lower --fps`);
  const dir = ensureTracker(say);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-capture-'));
  let browser = null;
  try {
    say(`cutting ${seconds.toFixed(1)} s at ${fps} fps${box ? `, cropped to ${box[2]}x${box[3]}` : ''}...`);
    const frames = cut(video, tmp, { fps, from, to, crop: box });
    if (!frames.length) throw new Error('no frames in that part of the video');
    const pw = R.find('playwright-core', root);
    if (!pw) throw new Error(`rigkit capture needs playwright-core and a browser: ${R.SETUP_HINT}`);
    const { chromium } = require(pw);
    const L = await R.launch(chromium);
    browser = L.browser;
    const ctx = await browser.newContext();
    const type = (f) => (/\.m?js$/.test(f) ? 'text/javascript' : /\.wasm$/.test(f) ? 'application/wasm' : /\.jpg$/.test(f) ? 'image/jpeg' : /\.html$/.test(f) ? 'text/html' : 'application/octet-stream');
    await ctx.route(`${ORIGIN}/**`, (route) => {
      const p = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/+/, '');
      let file = null;
      if (p === 'index.html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body></body>' });
      if (p === 'capture.js') file = path.join(KIT, 'editor', 'capture.js');
      else if (p.startsWith('t/')) file = path.join(dir, p.slice(2));
      else if (p.startsWith('f/')) file = path.join(tmp, p.slice(2));
      if (!file || p.includes('..') || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, contentType: type(file), body: fs.readFileSync(file), headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    // Anything else (the internet) is refused: the tracker comes from the cache.
    await ctx.route((u) => !String(u).startsWith(ORIGIN), (route) => route.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('__rkSay', (m) => say(m));
    await page.goto(`${ORIGIN}/index.html`);
    await page.addScriptTag({ url: `${ORIGIN}/capture.js` });
    say(`tracking ${frames.length} frames (${L.browserName})...`);
    const res = await page.evaluate(async ({ origin, names, fps, face }) => {
      const C = window.RigCapture;
      await C.load(null, { urls: { cdn: `${origin}/t`, pose: `${origin}/t/pose.task`, face: `${origin}/t/face.task` }, delegates: ['CPU'] });
      const out = [];
      let W = 0, H = 0;
      for (let n = 0; n < names.length; n++) {
        const img = new Image();
        img.src = `${origin}/f/${names[n]}`;
        await img.decode();
        W = img.naturalWidth; H = img.naturalHeight;
        const fr = C.track(img, Math.round((n * 1000) / fps) + 1, face);
        out.push({ t: Math.round((n / fps) * 1e4) / 1e4, ...fr });
        if (n % 30 === 29) window.__rkSay(`  ${n + 1}/${names.length}`);
      }
      return { frames: out, W, H };
    }, { origin: ORIGIN, names: frames, fps, face });
    if (errors.length && !res.frames.length) throw new Error(errors[0]);
    const take = { 'rigkit-pose': 1, fps, width: res.W, height: res.H, source: 'video', name: path.basename(video).replace(/\.[^.]+$/, ''), frames: res.frames };
    if (crop) take.crop = box;
    const body = res.frames.filter((f) => f.w).length, faces = res.frames.filter((f) => f.f).length;
    const file = out || path.join(path.dirname(path.resolve(video)), `${take.name}.pose.json`);
    fs.writeFileSync(file, JSON.stringify(take));
    return { file, take, seconds: +(frames.length / fps).toFixed(2), frames: frames.length, body: +(body / frames.length).toFixed(2), faces: +(faces / frames.length).toFixed(2) };
  } finally {
    if (browser) await browser.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { capture, parseCrop, ensureTracker, cacheDir, VIDEO, FILES };
