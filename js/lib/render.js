// Repeatable frame rendering and comparison: the animated SVG (and the Rive
// export, when there is one) drawn in headless Chromium on a virtual clock, so
// a state's frame comes out pixel-identical every time. rigkit render and
// rigkit verify use it; nothing else in rigkit needs it.
//
// It needs playwright-core (and, for the optional Rive export, the @rive-app/canvas runtime),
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
const PINS = { 'playwright-core': '1.65.2', '@rive-app/canvas': '2.57.1', '@resvg/resvg-js': '2.6.2' };
const cacheDir = () => process.env.RIGKIT_RENDER_CACHE || path.join(os.homedir(), '.cache', 'rigkit', 'render');

// A module from the project, rigkit's own node_modules, or the render cache.
function find(name, from) {
  for (const base of [from, KIT, cacheDir()].filter(Boolean)) {
    try { return require.resolve(name, { paths: [base] }); } catch (e) { /* next */ }
  }
  return null;
}
const SETUP_HINT = 'run `rigkit render --setup` once: it installs playwright-core (~14 MB) and resvg (~4 MB, the browserless fallback) into ~/.cache/rigkit/render, and uses an installed Chrome or Edge (downloading Chromium\'s headless shell, ~100 MB, only without one)';
const RIVE_HINT = 'run `rigkit render --setup --rive` once: it adds the Rive web runtime (~6 MB), for comparing with the optional Rive export';

// rigkit render --setup: the optional pieces, outside the project.
// What --setup installs: the Rive web runtime only with rive (the optional Rive export's frames).
const pinsFor = (rive) => Object.entries(PINS).filter(([k]) => rive || k !== '@rive-app/canvas');
function setup({ log = console.log, download = false, rive = false } = {}) {
  const pins = pinsFor(rive);
  const { spawnSync } = require('child_process');
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'package.json'))) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'rigkit-render-cache', private: true }) + '\n');
  log(`installing ${pins.map(([k, v]) => `${k}@${v}`).join(', ')} into ${dir}`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let r = spawnSync(npm, ['install', '--no-audit', '--no-fund', '--silent', ...pins.map(([k, v]) => `${k}@${v}`)], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('npm install failed');
  // An installed Chrome or Edge does; Chromium is downloaded only without one.
  const probe = (ch) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(dir, 'node_modules', 'playwright-core'))}).chromium.launch({channel:${JSON.stringify(ch)}}).then(b=>b.close()).then(()=>process.exit(0),()=>process.exit(1))`], { stdio: 'ignore', timeout: 60000 }).status === 0;
  const found = !download && ['chrome', 'msedge'].find(probe);
  if (found) log(`using the installed ${found === 'chrome' ? 'Chrome' : 'Edge'} (no Chromium download)`);
  else {
    log('downloading Chromium\'s headless shell (once)');
    r = spawnSync(process.execPath, [path.join(dir, 'node_modules', 'playwright-core', 'cli.js'), 'install', 'chromium-headless-shell'], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('the Chromium download failed');
  }
  log('rigkit render is ready (the resvg fallback too)');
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

async function openChromium({ root, size = 240, virtual = true, browser: browserPref }) {
  const pw = find('playwright-core', root);
  if (!pw) throw new Error(`rigkit render needs playwright-core: ${SETUP_HINT}`);
  const { chromium } = require(pw);
  const { browser, browserName } = await launch(chromium, browserPref);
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
    engine: 'chromium', browserName,
    label: `${browserName}: the animated SVG's CSS animation (and the Rive export) on a virtual clock`,
    browser, page, size, errors,
    hasRive: !!rivejs,
    // An art module (<name>.rigkit.js) and, optionally, its .riv.
    async load(name, artFile, rivFile /* , {cfg, ch}: unused here */) {
      add(`/${name}.rigkit.js`, artFile, 'text/javascript');
      await page.addScriptTag({ url: `${ORIGIN}/${name}.rigkit.js` });
      if (rivFile) {
        if (!rivejs) throw new Error(`comparing with Rive needs the Rive web runtime: ${RIVE_HINT}`);
        add(`/${name}.riv`, rivFile, 'application/octet-stream');
        if (!riveReady) { await page.addScriptTag({ url: `${ORIGIN}/rive.js` }); await page.evaluate((o) => { rive.RuntimeLoader.setWasmUrl(o + '/rive.wasm'); }, ORIGIN); riveReady = true; }
      }
    },
    // PNG (Buffer) of a state's frame. kind: 'svg' | 'rive'.
    // css: extra rules for this frame (rigkit project eyes tints a part, hides another).
    async frame(name, state, f, { kind = 'svg', inputs = {}, css = '' } = {}) {
      const ok = await page.evaluate(async ({ name, state, f, kind, inputs, size, origin, css }) => {
        const stage = document.getElementById('stage');
        let xs = document.getElementById('__rkx'); if (!xs) { xs = document.createElement('style'); xs.id = '__rkx'; document.head.append(xs); }
        xs.textContent = css || '';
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
          if (window.rigkit.reshapeAll) window.rigkit.reshapeAll(); // dynamic layers: shaped for this moment
        }
        await new Promise((r) => setTimeout(r, 30));
        return true;
      }, { name, state, f, kind, inputs, size: this.size, origin: ORIGIN, css });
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

const ARGS = ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb', '--disable-gpu', '--disable-skia-runtime-opts'];
// The browser: an installed Chrome, then Edge, then Playwright's own Chromium
// (downloaded only by `rigkit render --setup` when neither is installed).
// pref (or RIGKIT_RENDER_BROWSER): chrome | msedge | chromium.
async function launch(chromium, pref) {
  const want = pref || process.env.RIGKIT_RENDER_BROWSER;
  const order = want ? [want] : ['chrome', 'msedge', 'chromium'];
  const tried = [];
  for (const ch of order) {
    try {
      const browser = await chromium.launch({ headless: true, args: ARGS, ...(ch === 'chromium' ? {} : { channel: ch }) });
      return { browser, browserName: `${ch === 'chrome' ? 'Chrome' : ch === 'msedge' ? 'Edge' : 'Chromium'} ${browser.version()}` };
    } catch (e) { tried.push(`${ch}: ${e.message.split('\n')[0]}`); }
  }
  throw new Error(`no browser started (${tried.join('; ')}): ${SETUP_HINT}`);
}

// The fallback renderer: resvg (@resvg/resvg-js, a few MB, no browser). rigkit
// poses each frame itself (svg.js poseFrame: the same keys and easings, inputs
// at rest), so there is no CSS animation and no Rive; reports say so. Pixel
// work happens in Node (png.js).
async function openResvg({ root, size = 240 }) {
  const mod = find('@resvg/resvg-js', root);
  if (!mod) throw new Error(`the resvg fallback needs @resvg/resvg-js: ${SETUP_HINT}`);
  const { Resvg } = require(mod);
  const PNG = require('./png');
  const { readRig, setupFor } = require('./config');
  const S = require('./svg');
  const chars = new Map();
  const raster = (svg, width) => {
    const r = new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: '#ffffff', font: { loadSystemFonts: true } }).render();
    return r.asPng();
  };
  const toRGBA = (png) => PNG.decode(png);
  return {
    engine: 'resvg', browserName: null,
    label: 'resvg: frames posed by rigkit from the pose table (no CSS animation, no Rive; inputs at rest)',
    size, errors: [], hasRive: false,
    async load(name, artFile, rivFile, ctx = {}) {
      if (rivFile) throw new Error('the resvg fallback draws the SVG only: no Rive comparison (use the Chromium renderer)');
      if (!ctx.cfg || !ctx.ch) throw new Error('the resvg renderer needs the character\'s config');
      chars.set(name, { rig: readRig(ctx.ch), setup: setupFor(ctx.cfg, ctx.ch), ch: ctx.ch });
    },
    async frame(name, state, f, { kind = 'svg' } = {}) {
      if (kind !== 'svg') throw new Error('the resvg fallback draws the SVG only');
      const c = chars.get(name);
      if (!c) throw new Error(`no art "${name}"`);
      return raster(S.poseFrame(c.rig, c.setup, c.ch, state, f), this.size);
    },
    async compare(a, b, { tolerance = 32 } = {}) {
      const A = toRGBA(a), Bm = toRGBA(b);
      const w = Math.max(A.width, Bm.width), h = Math.max(A.height, Bm.height);
      const at = (im, x, y, k) => (x < im.width && y < im.height ? (() => { const i = (y * im.width + x) * 4; const al = im.data[i + 3] / 255; return Math.round(im.data[i + k] * al + 255 * (1 - al)); })() : 255);
      const out = new Uint8Array(w * h * 4);
      let drawn = 0, bad = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const ra = at(A, x, y, 0), ga = at(A, x, y, 1), ba = at(A, x, y, 2), rb = at(Bm, x, y, 0), gb = at(Bm, x, y, 1), bb = at(Bm, x, y, 2);
        const ink = ra < 250 || ga < 250 || ba < 250 || rb < 250 || gb < 250 || bb < 250;
        const off = ink && Math.max(Math.abs(ra - rb), Math.abs(ga - gb), Math.abs(ba - bb)) > tolerance;
        if (ink) drawn++; if (off) bad++;
        const g = 255 - (255 - (ra + ga + ba) / 3) * 0.25, i = (y * w + x) * 4;
        out[i] = off ? 230 : g; out[i + 1] = off ? 30 : g; out[i + 2] = off ? 30 : g; out[i + 3] = 255;
      }
      return { mismatch: drawn ? bad / drawn : 0, pixels: bad, drawn, size: [w, h], diff: PNG.encode({ width: w, height: h, data: out }) };
    },
    // The contact sheet as an SVG (images and labels), drawn by resvg.
    async sheet(title, rows) {
      const ims = rows.map((r) => r.cells.map((c) => (c.png ? { png: c.png, ...(() => { const d = PNG.decode(c.png); return { w: d.width, h: d.height }; })() } : null)));
      const all = ims.flat().filter(Boolean);
      const cw = Math.max(80, ...all.map((i) => i.w)), ch = Math.max(80, ...all.map((i) => i.h));
      const cols = Math.max(...rows.map((r) => r.cells.length)), lw = 120, th = 28, lh = 16;
      const W = lw + cols * (cw + 6) + 6, H = th + rows.length * (ch + lh + 8) + 6;
      const e = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/><text x="8" y="19" font-family="sans-serif" font-size="14" font-weight="bold" fill="#222">${e(title)}</text>`;
      rows.forEach((r, ri) => {
        const y = th + ri * (ch + lh + 8);
        svg += `<text x="8" y="${y + ch / 2}" font-family="sans-serif" font-size="12" fill="#222">${e(r.label)}</text>`;
        r.cells.forEach((c, ci) => {
          const x = lw + ci * (cw + 6), im = ims[ri][ci];
          svg += `<rect x="${x - 1}" y="${y - 1}" width="${cw + 2}" height="${ch + 2}" fill="none" stroke="${c.bad ? '#d0021b' : '#ddd'}" stroke-width="${c.bad ? 3 : 1}"/>`;
          if (im) svg += `<image x="${x}" y="${y}" width="${im.w}" height="${im.h}" href="data:image/png;base64,${im.png.toString('base64')}"/>`;
          svg += `<text x="${x}" y="${y + ch + 12}" font-family="sans-serif" font-size="11" fill="${c.bad ? '#d0021b' : '#555'}">${e(c.label)}</text>`;
        });
      });
      return raster(svg + '</svg>', W);
    },
    close: async () => {},
  };
}

// The renderer: engine 'chromium' (the main one), 'resvg' (the fallback), or
// 'auto' (Chromium when playwright-core is there, else resvg; RIGKIT_RENDER_ENGINE).
async function open(opts = {}) {
  const engine = opts.engine || process.env.RIGKIT_RENDER_ENGINE || 'auto';
  if (engine === 'resvg') return openResvg(opts);
  if (engine === 'chromium') return openChromium(opts);
  if (engine !== 'auto') throw new Error(`unknown render engine "${engine}" (chromium, resvg, auto)`);
  if (find('playwright-core', opts.root)) {
    try { return await openChromium(opts); } catch (e) { if (!find('@resvg/resvg-js', opts.root)) throw e; }
  }
  return openResvg(opts);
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

// Input overrides for a frame (facing=2, holding=true), checked against the
// character's inputs. raw: "k=v,k=v" or an object. Returns {name: value}.
// A render on one view (--view, the MCP frame tool's view): a character whose
// input picks views gets that input set; otherwise its states are built once,
// in memory, playing on the view (its files and outputs untouched).
// -> {art: the art file to load, inputs: {name: value}}
function forView(cfg, ch, view, art) {
  if (!view) return { art, inputs: {} };
  const { readRig, setupFor } = require('./config');
  const rig = readRig(ch);
  if (!rig.views[view]) throw new Error(`${ch.name} has no view "${view}" (${Object.keys(rig.views).join(', ')})`);
  const setup = setupFor(cfg, ch);
  const defs = (typeof setup.inputs === 'function' ? setup.inputs(ch.options) : setup.inputs) || {};
  const pick = Object.entries(defs).find(([, d]) => d && d.views);
  if (pick) {
    const i = pick[1].views.findIndex((v) => v.view === view && !v.mirror);
    if (i < 0) throw new Error(`${ch.name}'s ${pick[0]} input doesn't show "${view}" unmirrored`);
    return { art, inputs: { [pick[0]]: i } };
  }
  const states = Object.fromEntries(Object.entries(setup.states || {}).map(([n, st]) => [n, { ...st, view }]));
  const s2 = { ...setup, states };
  const rive = require('./rive'), svg = require('./svg'), stamp = require('./stamp');
  const { rml, frame } = rive.scene(rig, s2, ch);
  const built = svg.build(rig, s2, ch, frame, stamp.sha(rml));
  const file = path.join(require('os').tmpdir(), `rigkit-view-${process.pid}-${ch.name}-${view}.rigkit.js`);
  fs.writeFileSync(file, `(function (g) {\n  const art = ${JSON.stringify(built)};\n  ((g.rigkit = g.rigkit || {}).art = g.rigkit.art || {})[${JSON.stringify(ch.name)}] = art;\n  if (typeof module === 'object' && module.exports) module.exports = art;\n})(typeof globalThis !== 'undefined' ? globalThis : this);\n`);
  return { art: file, inputs: {}, temp: true };
}
function inputsFor(cfg, ch, raw) {
  if (raw == null || raw === '' || raw === true) return {};
  const pairs = typeof raw === 'object' ? Object.entries(raw) : String(raw).split(',').filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    if (i < 1) throw new Error(`--input ${p}: name=value (e.g. facing=2)`);
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  });
  const { setupFor } = require('./config');
  const setup = setupFor(cfg, ch);
  const defs = (typeof setup.inputs === 'function' ? setup.inputs(ch.options) : setup.inputs) || {};
  const out = {};
  for (const [k, v0] of pairs) {
    const d = defs[k];
    if (!d) throw new Error(`${ch.name} has no input "${k}"${Object.keys(defs).length ? ` (${Object.keys(defs).join(', ')})` : ' (it has no inputs)'}`);
    let v = v0;
    if (d.type === 'boolean') { if (v === 'true' || v === true) v = true; else if (v === 'false' || v === false) v = false; else throw new Error(`input ${k} is true or false, not "${v0}"`); }
    else { v = Number(v); if (!Number.isFinite(v)) throw new Error(`input ${k} is a number, not "${v0}"`); }
    if (d.views && !(Number.isInteger(v) && v >= 0 && v < d.views.length)) throw new Error(`input ${k} picks a view: 0-${d.views.length - 1} (${d.views.map((x, i) => `${i} ${x.view}${x.mirror ? ' mirrored' : ''}`).join(', ')})`);
    out[k] = v;
  }
  return out;
}
const RESVG_INPUTS = 'the resvg renderer draws inputs at their defaults; for an input override use the chromium engine (rigkit render --engine chromium, or engine "chromium")';

module.exports = { launch, forView, open, openChromium, openResvg, setup, pinsFor, find, framesOf, cacheDir, inputsFor, RESVG_INPUTS, SETUP_HINT, PINS };
