// The full square ad as a rigkit scenario: reads timeline-full.js and full.js
// (the hand-written scene) and writes scenarios/ad.json, which the studio's
// Scenarios tab opens and `rigkit scenario export ad` turns into a page or video.
//
//   node scene/full-to-scenario.js        (needs the installed Chrome, for the sound)
//
// What carries over: every actor, state change, input, move and ease; the
// camera; the cues as markers; the narration as captions; the studio background;
// the end card (as the vector `card` prop); and the sound, mixed to one track.
//
// Needs rigkit with flip keys and backdropBox (an actor turns round with a flip
// key; the studio picture is placed where the scene puts it).
// The drawn effects (light beam and pool, flying phone, boom pole and mic,
// confetti, screaming balloon, flash, starburst, cracks, the cut to black)
// become scenario effects (needs rigkit's effects): their motion, which the
// scene works out every frame, is sampled on twos and thinned to the keys a
// straight line between them can't stand in for.
// Not carried over: the ball's squash when the mic bonks him.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HERE = __dirname, ROOT = path.join(HERE, '..');
const NAME = 'ad';

const window = { location: { search: '' } };
const ctx = vm.createContext({ window, location: window.location, URLSearchParams, document: {} });
for (const f of ['engine.js', 'timeline-full.js', 'full.js']) vm.runInContext(fs.readFileSync(path.join(HERE, f), 'utf8'), ctx, { filename: f });
const A = window.AD, T = window.TIMELINE, C = T.cues;

// The scene's own world coordinates are kept; the camera frames them.
const wx = (x) => x, wy = (y) => y;
const r3 = (v) => Math.round(v * 1000) / 1000;
const keys = (list, f = (v) => v) => list.map(([t, v, e]) => (e && e !== 'inout' ? [r3(t), r3(f(v)), e] : [r3(t), r3(f(v))]));

const actors = [];
for (const [id, a] of Object.entries(A.actors)) {
  const tr = A.tracks[id] || {};
  const base = {
    character: a.art, x: r3(wx(a.x)), y: r3(wy(a.y)), width: r3(a.width), scale: a.scale != null ? a.scale : 1,
    rot: 0, opacity: 1, z: a.z || 0,
    clips: [{ t: 0, state: a.state }], keys: {}, inputs: {},
  };
  if (tr.x) base.keys.x = keys(tr.x, wx);
  if (tr.y) base.keys.y = keys(tr.y, wy);
  for (const p of ['scale', 'rot', 'z']) if (tr[p]) base.keys[p] = keys(tr[p]);
  for (const [k, v] of Object.entries(a.inputs || {})) base.inputs[k] = [[0, v, 'hold']];
  for (const e of A.events) {
    if (e.actor !== id) continue;
    if (e.state) base.clips.push({ t: r3(e.t), state: e.state });
    else if (e.input) (base.inputs[e.input] = base.inputs[e.input] || []).push([r3(e.t), e.value, 'hold']);
  }
  base.clips.sort((p, q) => p.t - q.t);
  for (const k of Object.keys(base.inputs)) base.inputs[k].sort((p, q) => p[0] - q[0]);

  // Which way it faces: a flip key at each turn.
  base.id = id;
  base.flip = (a.sx || 1) < 0;
  if (tr.sx) base.keys.flip = tr.sx.map(([t, v]) => [r3(t), v < 0]);
  if (tr.opacity) base.keys.opacity = keys(tr.opacity);
  actors.push(base);
}

// The end card, where the scene's HTML card sits on the billboard, fading in after the curtain.
const bill = A.actors.billboard;
const top = 905 - bill.width * bill.scale + 0.344 * bill.width * bill.scale;   // the billboard is square: height = width
const cw = 0.6 * bill.width * bill.scale, ch = 0.334 * bill.width * bill.scale;
actors.push({
  id: 'card', character: 'card', x: r3(wx(1270)), y: r3(wy(top + ch)), width: r3(cw), scale: 1, rot: 0, opacity: 0, z: 2, flip: false,
  clips: [{ t: 0, state: 'still' }],
  keys: { opacity: [[0, 0, 'hold'], [r3(C.product_reveal + 0.15), 0, 'linear'], [r3(C.product_reveal + 0.35), 1]] }, inputs: {},
});
actors.find((a) => a.id === 'billboard').z = 2;   // the card is drawn after the billboard (same z, later in the list)

// ---- effects -------------------------------------------------------------
const S = window.sampleKeys, tracks = A.tracks;
const lerp = (a, b, u) => a + (b - a) * u;
const INK = '#2B2233';
const pics = {};   // file -> svg text
const overlays = [];
// Sampled keys, every 1/12 s from a to b, thinned: a key stays when a straight
// line from the last kept key to the next sample misses it by more than tol.
function bake(a, b, f, tol = 0.6, step = 1 / 12) {
  const raw = [];
  for (let t = a; t < b + 1e-9; t += step) raw.push([r3(t), f(Math.min(t, b))]);
  if (raw.length < 3) return raw.map(([t, v]) => [t, r3(v), 'linear']);
  const out = [raw[0]];
  for (let i = 1; i < raw.length - 1; i++) {
    const [t0, v0] = out[out.length - 1], [t2, v2] = raw[i + 1], [t1, v1] = raw[i];
    if (Math.abs(v0 + (v2 - v0) * (t1 - t0) / (t2 - t0) - v1) > tol) out.push(raw[i]);
  }
  out.push(raw[raw.length - 1]);
  return out.map(([t, v]) => [t, r3(v), 'linear']);
}
// Visible from a to b (opacity switches).
const window1 = (a, b, v = 1) => [[0, 0, 'hold'], [r3(a), v, 'hold'], [r3(b), 0, 'hold']];
const fx = (o) => { overlays.push(o); return o; };

// The spotlight's beam (pointing up as it comes on) and the pool of light: in the
// backdrop in the scene, so here behind every actor (z 0).
pics['beam.svg'] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="370 -200 440 720" width="440" height="720"><path d="M486 520 L 370 -200 L 810 -200 Z" fill="#FFF3A6" opacity=".35"/></svg>';
pics['pool.svg'] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="486 520 814 532" width="814" height="532"><path d="M486 520 L 560 960 L 1260 960 Z" fill="#FFF3A6" opacity=".35"/><ellipse cx="900" cy="985" rx="400" ry="66" fill="#FFF3A6" opacity=".75"/></svg>';
const sw = C.lights_on + 0.45;
fx({ id: 'beam', file: 'beam.svg', x: 590, y: 160, width: 440, height: 720, z: 0, opacity: 0, keys: { opacity: window1(C.lights_on, sw + 0.1) } });
const pool = [[0, 0, 'hold'], [r3(sw + 0.2), 1, 'hold']];
for (let t = C.product_reveal + 0.2; t < A.end; t += 1 / 9) pool.push([r3(t), Math.floor((t - C.product_reveal) * 9) % 4 === 1 ? 0.25 : 0.85, 'hold']);
fx({ id: 'pool', file: 'pool.svg', x: 893, y: 786, width: 814, height: 532, z: 0, opacity: 0, keys: { opacity: pool.filter((k, i) => i === 0 || k[1] !== pool[i - 1][1]) } });

// The phone, flung over his shoulder, spinning off to the left.
{
  const a = C.throw_phone + 0.29, b = a + 0.65, u = (t) => (t - a) / 0.65;
  fx({ id: 'phone', x: 950, y: 830, width: 54, height: 86, fill: '#3A3F58', line: INK, lineWidth: 5, radius: 10, z: 50, opacity: 0, keys: {
    opacity: window1(a, b),
    x: bake(a, b, (t) => lerp(950, 380, u(t)), 2, 1 / 24),
    y: bake(a, b, (t) => lerp(830, 860, u(t)) - Math.sin(u(t) * Math.PI) * 420, 2, 1 / 24),
    rot: bake(a, b, (t) => u(t) * 900, 3, 1 / 24),
  } });
}

// The boom: a pole from the intern's hands to a fuzzy mic over the ball's head.
{
  const P = C.crew_preparation, An = C.anger_buildup, SIZE_INT = A.actors.int.scale;
  const geo = (t) => {
    const ix = S(tracks.int.x, t), isx = S(tracks.int.sx, t), my = S(tracks.mic.y, t);
    const gx = ix - 40 * isx, gy = 935 - 470 * SIZE_INT;
    const leaving = t >= An + 2.1;
    const mx = leaving ? gx - 300 * isx * -1 : Math.max(920, ix - 190), mY = leaving ? gy - 160 : my;
    const bx = gx + (gx - mx) * 0.25, by = gy + (gy - mY) * 0.25, ex = mx, ey = mY - 30;
    return { mx, mY, cx: (bx + ex) / 2, cy: (by + ey) / 2, len: Math.hypot(ex - bx, ey - by), ang: Math.atan2(ey - by, ex - bx) * 180 / Math.PI };
  };
  const a = P + 0.9, b = A.end;
  const show = [[0, 0, 'hold'], [r3(a), 1, 'hold']];
  for (const [id, h, fill] of [['pole', 14, INK], ['pole-shine', 6, '#8C93A8']]) {
    fx({ id, x: 0, y: 0, width: 100, height: h, fill, radius: h / 2, z: 50, opacity: 0, keys: {
      opacity: show,
      x: bake(a, b, (t) => geo(t).cx), y: bake(a, b, (t) => geo(t).cy),
      width: bake(a, b, (t) => geo(t).len + h), rot: bake(a, b, (t) => geo(t).ang, 0.5),
    } });
  }
  pics['mic.svg'] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-62 -52 124 90" width="124" height="90"><rect x="-58" y="-34" width="116" height="68" rx="34" fill="#6A6F86" stroke="${INK}" stroke-width="7"/><path d="M-40 -30 l6 -10 M-20 -34 l3 -12 M0 -35 l0 -12 M20 -34 l-3 -12 M40 -30 l-6 -10" stroke="${INK}" stroke-width="5" stroke-linecap="round"/></svg>`;
  // the svg's centre is 7 px above the mic's own (viewBox y -52..38)
  fx({ id: 'mic', file: 'mic.svg', x: 0, y: 0, width: 124, height: 90, z: 51, opacity: 0, keys: {
    opacity: show,
    x: bake(a, b, (t) => geo(t).mx), y: bake(a, b, (t) => geo(t).mY - 7), rot: bake(a, b, (t) => Math.sin(t * 3) * 3, 0.4),
  } });
}

// One piece of confetti, alone, during the silence (its flutter: height).
{
  const a = C.confetti_drop, end = Math.min(a + 2.3 * 1.6, C.camera_charge), uu = (t) => Math.min(1, (t - a) / 2.3);
  fx({ id: 'confetto', x: 1050, y: 300, width: 28, height: 19, fill: '#DBFF7E', line: INK, lineWidth: 3, radius: 3, z: 50, opacity: 0, keys: {
    opacity: window1(a, end),
    x: bake(a, end, (t) => 1050 + Math.sin(uu(t) * 9) * 40, 1), y: bake(a, end, (t) => 300 + uu(t) * 655, 1),
    rot: bake(a, end, (t) => (uu(t) < 1 ? Math.sin(uu(t) * 11) * 70 : 0), 2),
    height: bake(a, end, (t) => 19 * (uu(t) < 1 ? Math.abs(Math.cos(uu(t) * 9)) * 0.8 + 0.2 : 0.6), 0.6),
  } });
}

// The pathetic confetti puff at the reveal: three pieces that barely leave the barrel.
for (let i = 0; i < 3; i++) {
  const a = C.product_reveal + 1.0, end = a + 1.2 * 1.5, q = (t) => Math.min(1, (t - a) / 1.2);
  fx({ id: `puff-${i + 1}`, x: 780, y: 760, width: 22, height: 16, fill: ['#F2A7C8', '#2E7D5B', '#DBFF7E'][i], line: INK, lineWidth: 3, radius: 2, z: 50, opacity: 0, keys: {
    opacity: window1(a, end),
    x: bake(a, end, (t) => 780 + i * 26 + q(t) * (i - 1) * 30 + 11, 1),
    y: bake(a, end, (t) => 760 - Math.sin(q(t) * Math.PI * 0.8) * (60 + i * 20) + q(t) * 160 + 8, 1),
    rot: bake(a, end, (t) => q(t) * (200 + i * 90), 3),
  } });
}

// The screaming balloon: censored gibberish, a new one nine times a second, shaking.
{
  const grawlix = ['#@!%', '&$#!!', '@%&*!', '#!!@$'];
  const a = C.camera_charge, b = C.first_impact - 0.1;
  const text = [[0, '', 'hold']];
  for (let t = a; t < b; t += 1 / 9) text.push([r3(t), grawlix[Math.floor(t * 9) % grawlix.length], 'hold']);
  text.push([r3(b), '', 'hold']);
  const sc = (t) => S(tracks.ang.scale, t), wd = (t) => (grawlix[Math.floor(t * 9) % 4].length * 34 + 56);
  fx({ id: 'balloon', text: '', size: 46, color: '#D7263D', fill: '#ffffff', line: INK, lineWidth: 6, radius: 40, x: 0, y: 0, z: 60, opacity: 0, keys: {
    opacity: window1(a, b), text,
    x: bake(a, b, (t) => S(tracks.ang.x, t) + 60 * sc(t) + wd(t) / 2 * (0.8 + sc(t) * 0.15), 2, 1 / 24),
    y: bake(a, b, (t) => S(tracks.ang.y, t) - 330 * sc(t) + 39 * (0.8 + sc(t) * 0.15), 2, 1 / 24),
    scale: bake(a, b, (t) => 0.8 + sc(t) * 0.15, 0.02, 1 / 24),
    rot: bake(a, b, (t) => Math.sin(t * 40) * 4, 0.3, 1 / 24),
  } });
}

// Impacts, on the screen: one white frame, a starburst for three frames, the cracks stay; then black.
const hits = [C.first_impact, C.second_impact, C.final_punch];
const flash = [[0, 0, 'hold']];
for (const [i, h] of hits.entries()) flash.push([r3(h), i === 2 ? 0.45 : 0.9, 'hold'], [r3(h + 0.05), 0, 'hold']);
fx({ id: 'flash', screen: true, x: 540, y: 540, width: 1080, height: 1080, fill: '#ffffff', z: 1, opacity: 0, keys: { opacity: flash } });
pics['burst.svg'] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="420 0 1080 1080" width="1080" height="1080"><path d="M960 330 L1020 470 L1170 410 L1080 540 L1230 600 L1070 640 L1120 790 L990 690 L900 820 L880 670 L720 720 L820 590 L680 500 L850 480 L800 340 L920 450 Z" fill="#FFD23F" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/><g stroke="${INK}" stroke-width="10" stroke-linecap="round"><path d="M960 180 L960 260"/><path d="M1340 330 L1270 380"/><path d="M1460 640 L1370 630"/><path d="M560 640 L650 630"/><path d="M590 300 L660 360"/></g></svg>`;
fx({ id: 'burst', screen: true, file: 'burst.svg', x: 540, y: 540, width: 1080, height: 1080, z: 2, opacity: 0, keys: { opacity: [[0, 0, 'hold'], [r3(C.first_impact), 1, 'hold'], [r3(C.first_impact + 0.13), 0, 'hold'], [r3(C.second_impact), 1, 'hold'], [r3(C.second_impact + 0.13), 0, 'hold']] } });
const CR = '<path d="M980 560 L1120 420 L1190 440 L1330 260"/><path d="M980 560 L860 690 L880 760 L760 930"/><path d="M980 560 L1160 640 L1340 630"/><path d="M980 560 L800 470 L700 500"/>';
pics['cracks.svg'] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="420 0 1080 1080" width="1080" height="1080"><g fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9">${CR}</g><g fill="none" stroke="${INK}" stroke-width="2" opacity=".6">${CR}</g></svg>`;
fx({ id: 'cracks', screen: true, file: 'cracks.svg', x: 540, y: 540, width: 1080, height: 1080, z: 3, opacity: 0, keys: { opacity: [[0, 0, 'hold'], [r3(C.first_impact + 0.04), 1, 'hold'], [r3(C.product_reveal), 0.28, 'hold'], [r3(C.site_on), 0, 'hold']] } });
// The end: the wall screen flickers on with boredgame.cc (in the world, behind
// everyone), then the page comes out of it and fills the frame.
const M = A.MON, strip = [[0, 0, 'hold']];
for (let k = 0; k < 7; k++) strip.push([r3(C.site_on + k / 24), A.siteStrip(C.site_on + k / 24 + 0.001), 'hold']);
fx({ id: 'site-strip', file: 'site-strip.png', x: M.x, y: M.y, width: M.w, height: M.h, z: 0, opacity: 0, keys: { opacity: strip } });
const openK = (f) => [[0, f(0), 'hold'], ...bake(C.site_open, C.site_open + 0.35, f, 0.01, 1 / 24)];
fx({ id: 'site', screen: true, file: 'site.png', x: 540, y: 540, width: 1080, height: 1080, z: 5, opacity: 0, scale: 0.4,
  keys: { opacity: openK((t) => A.siteOpen(t).opacity), scale: openK((t) => A.siteOpen(t).scale) } });

const cam = {};
for (const [p, list] of Object.entries(A.tracks.camera)) cam[p] = keys(list);

const scenario = {
  'rigkit-scenario': 1, name: NAME, title: 'The full ad (square)',
  width: A.width, height: A.height, fps: 24, duration: r3(A.end), background: A.background,
  backdrop: 'studio.jpg', backdropBox: { x: 250, y: -140, width: 1470, height: 1470 },
  actors, overlays, camera: { keys: cam },
  markers: Object.entries(C).map(([n, t]) => ({ t: r3(t), name: n.replace(/_/g, ' ') })).sort((p, q) => p.t - q.t),
  captions: T.LINES.map((l) => ({ t: r3(l.start), dur: r3(l.end - l.start + 0.15), text: l.text })),
  audio: [{ t: 0, file: 'sound.m4a', gain: 1 }],
};

(async () => {
  const dir = path.join(ROOT, 'scenarios', NAME);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(HERE, 'art', 'studio.jpg'), path.join(dir, 'studio.jpg'));
  for (const [f, svg] of Object.entries(pics)) fs.writeFileSync(path.join(dir, f), svg + '\n');
  for (const f of ['site.png', 'site-strip.png']) fs.copyFileSync(path.join(HERE, 'art', f), path.join(dir, f));
  // The sound: the scene's synthesized cues, mixed offline in Chrome, then AAC.
  const { chromium } = require('playwright-core');
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage();
  await p.goto('file://' + path.join(HERE, 'full.html') + '?t=0&captions=0');
  await p.waitForFunction('window.ready === true');
  const wav = await p.evaluate('Sound.renderWav(AD.sound, AD.end)');
  await b.close();
  const tmp = path.join(dir, 'sound.wav');
  fs.writeFileSync(tmp, Buffer.from(wav, 'base64'));
  require('child_process').execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-c:a', 'aac', '-b:a', '160k', path.join(dir, 'sound.m4a')]);
  fs.rmSync(tmp);
  fs.writeFileSync(path.join(ROOT, 'scenarios', NAME + '.json'), JSON.stringify(scenario, null, 2) + '\n');
  console.log(`wrote scenarios/${NAME}.json: ${actors.length} actors, ${scenario.duration}s`);
})();
