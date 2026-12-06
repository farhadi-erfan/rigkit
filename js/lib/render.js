// Repeatable frame rendering and comparison: the animated SVG (and the Rive
// export, when there is one) drawn in headless Chromium on a virtual clock, so
// a state's frame comes out pixel-identical every time. rigkit render and
// rigkit verify use it; nothing else in rigkit needs it.
//
// It needs playwright-core (and, for Rive, the @rive-app/canvas runtime),
// which rigkit doesn't install by default: `rigkit render --setup` puts them
// in a cache outside the project (RIGKIT_RENDER_CACHE, default
// ~/.cache/rigkit/render) and downloads Chromium's headless shell once
// (Playwright's own cache). A project's own node_modules are used first.
//
// The clock: requestAnimationFrame, performance.now and Date.now are the
// page's virtual time, stepped one 60 fps frame at a time; CSS animations
// (the SVG art) are paused and set to the frame's time. Pixel work (diffs,
// contact sheets) happens in the page's canvas, so Node needs no image library.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const KIT = path.join(__dirname, '..', '..');
const PINS = { 'playwright-core': '1.65.2', '@rive-app/canvas': '2.57.1' };
const cacheDir = () => process.env.RIGKIT_RENDER_CACHE || path.join(os.homedir(), '.cache', 'rigkit', 'render');

// A module from the project, rigkit's own node_modules, or the render cache.
function find(name, from) {
  for (const base of [from, KIT, cacheDir()].filter(Boolean)) {
    try { return require.resolve(name, { paths: [base] }); } catch (e) { /* next */ }
  }
  return null;
}
const SETUP_HINT = 'run `rigkit render --setup` once: it installs playwright-core (~14 MB) and the Rive web runtime (~6 MB) into ~/.cache/rigkit/render and downloads Chromium\'s headless shell (~100 MB, Playwright\'s cache)';

// rigkit render --setup: the optional pieces, outside the project.
function setup({ log = console.log } = {}) {
  const { spawnSync } = require('child_process');
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'package.json'))) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'rigkit-render-cache', private: true }) + '\n');
  log(`installing ${Object.entries(PINS).map(([k, v]) => `${k}@${v}`).join(', ')} into ${dir}`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let r = spawnSync(npm, ['install', '--no-audit', '--no-fund', '--silent', ...Object.entries(PINS).map(([k, v]) => `${k}@${v}`)], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('npm install failed');
  log('downloading Chromium\'s headless shell (once)');
  r = spawnSync(process.execPath, [path.join(dir, 'node_modules', 'playwright-core', 'cli.js'), 'install', 'chromium-headless-shell'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('the Chromium download failed');
  log('rigkit render is ready');
}

// The page: rigkit's runtime, the virtual clock, and helpers. Served from a
// made-up origin through Playwright's routing (no server, no network).
const ORIGIN = 'http://rigkit.render';
const CLOCK = `(() => {
  let now = 0, id = 0, q = [];
  const realRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = (f) => { const k = ++id; q.push([k, f]); return k; };
  window.cancelAnimationFrame = (k) => { q = q.filter((x) => x[0] !== k); };
  performance.now = () => now;
  const D = Date; const t0 = 1700000000000;
  window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [t0 + now])); } static now() { return t0 + now; } };
  // One frame of virtual time: run the frame callbacks queued so far.
  window.__rkStep = (ms) => { now += ms; const run = q; q = []; for (const [, f] of run) { try { f(now); } catch (e) { console.error(e); } } };
  window.__rkNow = () => now;
  window.__rkRealRaf = realRaf;
})();`;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; background: #fff; }
  #stage { position: relative; display: inline-block; background: #fff; }
  * { animation-play-state: running; }
</style></head><body><div id="stage"></div></body></html>`;

async function open({ root, size = 240, virtual = true }) {
  const pw = find('playwright-core', root);
  if (!pw) throw new Error(`rigkit render needs playwright-core: ${SETUP_HINT}`);
  const { chromium } = require(pw);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb', '--disable-gpu', '--disable-skia-runtime-opts'] });
  } catch (e) {
    throw new Error(`Chromium didn't start (${e.message.split('\n')[0]}): ${SETUP_HINT}`);
  }
  const ctx = await browser.newContext({ viewport: { width: Math.max(320, size * 2), height: Math.max(320, size * 2) }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'no-preference' });
  const files = new Map(); // path -> {body, type}
  await ctx.route(`${ORIGIN}/**`, (route) => {
    const p = new URL(route.request().url()).pathname;
    const f = files.get(p);
    if (!f) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body: f.body, contentType: f.type, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  if (virtual) await ctx.addInitScript(CLOCK);
  const add = (p, file, type) => files.set(p, { body: fs.readFileSync(file), type });
  files.set('/index.html', { body: Buffer.from(PAGE), type: 'text/html' });
  add('/rigkit.js', path.join(KIT, 'js', 'runtime', 'rigkit.js'), 'text/javascript');
  const rivejs = find('@rive-app/canvas/rive.js', root);
  if (rivejs) { add('/rive.js', rivejs, 'text/javascript'); add('/rive.wasm', path.join(path.dirname(rivejs), 'rive.wasm'), 'application/wasm'); add('/rive_fallback.wasm', path.join(path.dirname(rivejs), 'rive_fallback.wasm'), 'application/wasm'); }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/index.html`);
  await page.addScriptTag({ url: `${ORIGIN}/rigkit.js` });
  let riveReady = false;
  const s = {
    browser, page, size, errors,
    hasRive: !!rivejs,
    // An art module (<name>.rigkit.js) and, optionally, its .riv.
    async load(name, artFile, rivFile) {
      add(`/${name}.rigkit.js`, artFile, 'text/javascript');
      await page.addScriptTag({ url: `${ORIGIN}/${name}.rigkit.js` });
      if (rivFile) {
        if (!rivejs) throw new Error(`comparing with Rive needs the Rive web runtime: ${SETUP_HINT}`);
        add(`/${name}.riv`, rivFile, 'application/octet-stream');
        if (!riveReady) { await page.addScriptTag({ url: `${ORIGIN}/rive.js` }); await page.evaluate((o) => { rive.RuntimeLoader.setWasmUrl(o + '/rive.wasm'); }, ORIGIN); riveReady = true; }
      }
    },
    // PNG (Buffer) of a state's frame. kind: 'svg' | 'rive'.
    async frame(name, state, f, { kind = 'svg', inputs = {} } = {}) {
      const ok = await page.evaluate(async ({ name, state, f, kind, inputs, size, origin }) => {
        const stage = document.getElementById('stage');
        if (window.__rkP) { try { window.__rkP.destroy(); } catch (e) { /* gone */ } }
        stage.innerHTML = '';
        stage.style.width = size + 'px';
        const art = rigkit.art[name];
        if (!art) return `no art "${name}"`;
        if (!art.meta.states.includes(state)) return `${name} has no state "${state}"`;
        const opts = { blendMs: 0 };
        if (kind === 'rive') {
          let loaded, failed;
          const p = new Promise((ok, no) => { loaded = ok; failed = no; });
          window.__rkP = rigkit.puppet(stage, art, { ...opts, riv: `${origin}/${name}.riv`, onLoad: () => loaded(), onError: (e) => failed(e) });
          // Rive loads on the real clock; its frames then run on the virtual one.
          const t = setTimeout(() => failed(new Error('the .riv did not load in 15 s')), 15000);
          try { await p; } catch (e) { clearTimeout(t); return String(e.message || e); }
          clearTimeout(t);
          // A Free-plan .riv opens with Rive's splash (a black screen with its
          // logo): step virtual time until the artboard shows (up to 20 s).
          const c = stage.querySelector('canvas');
          const splash = () => { const x = document.createElement('canvas'); x.width = 4; x.height = 4; const g = x.getContext('2d'); g.drawImage(c, 0, 0, 4, 4); const d = g.getImageData(0, 0, 1, 1).data; return d[3] > 200 && d[0] < 40 && d[1] < 40 && d[2] < 40; };
          for (let i = 0; i < 1200 && (i < 6 || splash()); i++) window.__rkStep(1000 / 60);
          if (splash()) return 'the .riv still shows Rive\'s splash after 20 s of virtual time';
          for (let i = 0; i < 30; i++) window.__rkStep(1000 / 60); // and settle in the first state
        } else window.__rkP = rigkit.puppet(stage, art, opts);
        const P = window.__rkP;
        for (const [k, v] of Object.entries(inputs)) P.set(k, v);
        const ms = (f * 1000) / 60;
        if (kind === 'rive') {
          // Entering a state restarts its timeline: come from another state, so frame 0 is the state's start.
          const other = art.meta.states.find((x) => x !== state);
          if (other) { P.setState(other); for (let i = 0; i < 12; i++) window.__rkStep(1000 / 60); }
          P.setState(state);
          window.__rkStep(0); // the state machine takes the new input
          for (let i = 0; i < f; i++) window.__rkStep(1000 / 60);
          window.__rkStep(0);
        } else P.setState(state);
        if (kind === 'rive') { /* posed above */ }
        else {
          // The art's CSS animations, paused at the frame's time.
          await new Promise((r) => setTimeout(r, 0));
          for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; }
        }
        await new Promise((r) => setTimeout(r, 30));
        return true;
      }, { name, state, f, kind, inputs, size: this.size, origin: ORIGIN });
      if (ok !== true) throw new Error(ok);
      const el = await page.$('#stage');
      return el.screenshot({ animations: 'allow', caret: 'hide', scale: 'css' });
    },
    // Compare two PNGs: {mismatch (fraction of the drawn pixels), pixels, diff (PNG)}.
    async compare(a, b, { tolerance = 32 } = {}) {
      const r = await page.evaluate(async ({ a, b, tolerance }) => {
        const img = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + src; });
        const [A, Bm] = await Promise.all([img(a), img(b)]);
        const w = Math.max(A.width, Bm.width), h = Math.max(A.height, Bm.height);
        const px = (im) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0); return x.getImageData(0, 0, w, h).data; };
        const da = px(A), db = px(Bm);
        const out = document.createElement('canvas'); out.width = w; out.height = h;
        const ox = out.getContext('2d'); const od = ox.createImageData(w, h);
        let drawn = 0, bad = 0;
        for (let i = 0; i < da.length; i += 4) {
          const ink = (d) => d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250;
          const isInk = ink(da) || ink(db);
          const delta = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
          if (isInk) drawn++;
          const off = isInk && delta > tolerance;
          if (off) bad++;
          // The diff: the first image faded, mismatches in red.
          const g = 255 - (255 - (da[i] + da[i + 1] + da[i + 2]) / 3) * 0.25;
          od.data[i] = off ? 230 : g; od.data[i + 1] = off ? 30 : g; od.data[i + 2] = off ? 30 : g; od.data[i + 3] = 255;
        }
        ox.putImageData(od, 0, 0);
        return { mismatch: drawn ? bad / drawn : 0, pixels: bad, drawn, diff: out.toDataURL('image/png').split(',')[1], size: [w, h] };
      }, { a: a.toString('base64'), b: b.toString('base64'), tolerance });
      return { ...r, diff: Buffer.from(r.diff, 'base64') };
    },
    // A contact sheet: rows of labelled images. rows: [{label, cells: [{label, png}]}] -> PNG
    async sheet(title, rows) {
      const data = rows.map((r) => ({ label: r.label, cells: r.cells.map((c) => ({ label: c.label, png: c.png ? c.png.toString('base64') : null, bad: !!c.bad })) }));
      const b64 = await page.evaluate(async ({ title, data }) => {
        const img = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = 'data:image/png;base64,' + src; });
        const ims = await Promise.all(data.flatMap((r) => r.cells.map((c) => (c.png ? img(c.png) : null))));
        const cw = Math.max(80, ...ims.filter(Boolean).map((i) => i.width)), ch = Math.max(80, ...ims.filter(Boolean).map((i) => i.height));
        const cols = Math.max(...data.map((r) => r.cells.length)), lw = 120, th = 28, lh = 16;
        const c = document.createElement('canvas'); c.width = lw + cols * (cw + 6) + 6; c.height = th + data.length * (ch + lh + 8) + 6;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        x.fillStyle = '#222'; x.font = 'bold 14px sans-serif'; x.fillText(title, 8, 19);
        let k = 0;
        data.forEach((r, ri) => {
          const y = th + ri * (ch + lh + 8);
          x.fillStyle = '#222'; x.font = '12px sans-serif'; x.fillText(r.label, 8, y + ch / 2);
          r.cells.forEach((cell, ci) => {
            const im = ims[k++], cx = lw + ci * (cw + 6);
            x.strokeStyle = cell.bad ? '#d0021b' : '#ddd'; x.lineWidth = cell.bad ? 3 : 1; x.strokeRect(cx - 1, y - 1, cw + 2, ch + 2);
            if (im) x.drawImage(im, cx, y);
            x.fillStyle = cell.bad ? '#d0021b' : '#555'; x.font = '11px sans-serif'; x.fillText(cell.label, cx, y + ch + 12);
          });
        });
        return c.toDataURL('image/png').split(',')[1];
      }, { title, data });
      return Buffer.from(b64, 'base64');
    },
    close: () => browser.close(),
  };
  return s;
}

// Frames to look at: every N frames through the state (and its last), or a list.
function framesOf(total, { every, frames, skip = 0 } = {}) {
  if (frames) return [...new Set(String(frames).split(',').map(Number).filter((f) => f >= 0 && f <= total))];
  const n = Math.max(1, every || Math.max(1, Math.round(total / 6)));
  const out = [];
  for (let f = skip; f < total; f += n) out.push(f);
  if (!out.includes(total - 1) && total > 1) out.push(total - 1);
  return out;
}

module.exports = { open, setup, find, framesOf, cacheDir, SETUP_HINT, PINS };
