// The core joke as rigkit scenarios: reads timeline.js and joke.js (the hand-written
// scene) and writes scenarios/joke.json (the everyday objects) and
// scenarios/joke-beans.json (the Beans), which the studio's Scenarios tab opens
// and `rigkit scenario export` turns into a page or a video.
//
//   node scene/to-scenario.js
//
// What carries over: who is on stage, every state change, every move and its
// ease, the camera (zoom, pan, tilt, shake), the cues as markers and the
// narration as captions. What doesn't: the synthesized sound (audio.js), and the
// drawn effects (the spotlight's beam, the flash, the starburst, the cracks, the
// confetti, the grawlix balloon, the cut to black). Those stay in the hand-written
// scene (joke.html).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HERE = __dirname, ROOT = path.join(HERE, '..');

function load(cast) {
  const window = { location: { search: cast === 'beans' ? '?cast=beans' : '' } };
  const ctx = vm.createContext({ window, location: window.location, URLSearchParams, document: {} });
  for (const f of ['timeline.js', 'joke.js']) vm.runInContext(fs.readFileSync(path.join(HERE, f), 'utf8'), ctx, { filename: f });
  return { J: window.JOKE, T: window.TIMELINE };
}

const r3 = (v) => Math.round(v * 1000) / 1000;
const keys = (list) => list.map(([t, v, e]) => (e && e !== 'inout' ? [r3(t), v, e] : [r3(t), v]));

function scenario(cast, name, title) {
  const { J, T } = load(cast);
  const actors = Object.entries(J.actors).map(([id, a]) => {
    const tr = J.tracks[id] || {};
    const out = {
      id, character: a.art, x: a.x, y: a.y, width: Math.round(a.width), scale: a.scale != null ? a.scale : 1,
      rot: 0, opacity: 1, z: a.z || 0, flip: a.sx === -1,
      clips: [{ t: 0, state: a.state }],
      keys: {}, inputs: {},
    };
    for (const p of ['x', 'y', 'scale', 'rot', 'opacity', 'z']) if (tr[p]) out.keys[p] = keys(tr[p]);
    // Inputs are set, not eased, in the scene: each key holds until the next.
    for (const [k, v] of Object.entries(a.inputs || {})) out.inputs[k] = [[0, v, 'hold']];
    return out;
  });
  const byId = Object.fromEntries(actors.map((a) => [a.id, a]));
  for (const e of J.events) {
    const a = byId[e.actor];
    if (e.state) a.clips.push({ t: r3(e.t), state: e.state });
    else if (e.input) (a.inputs[e.input] = a.inputs[e.input] || []).push([r3(e.t), e.value, 'hold']);
  }
  for (const a of actors) {
    a.clips.sort((x, y) => x.t - y.t);
    for (const k of Object.keys(a.inputs)) a.inputs[k].sort((x, y) => x[0] - y[0]);
  }
  const cam = {};
  for (const [p, list] of Object.entries(J.tracks.camera || {})) cam[p] = keys(list);
  return {
    'rigkit-scenario': 1, name, title,
    width: J.width, height: J.height, fps: 24, duration: r3(J.end), background: J.background,
    backdrop: 'backdrop.svg',
    actors, camera: { keys: cam },
    markers: Object.entries(T.cues).map(([n, t]) => ({ t: r3(t), name: n.replace(/_/g, ' ') })).sort((a, b) => a.t - b.t),
    captions: T.LINES.map((l) => ({ t: r3(l.start), dur: r3(l.end - l.start + 0.15), text: l.text })),
    audio: [],
  };
}

// The backdrop: the scene's own, without the spotlight's beam (an effect, above).
const { J } = load('objects');
const svg = J.backdrop.trim()
  .replace(/<g id="light"[\s\S]*?<\/g>/, '')
  .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
  .replace(/style="[^"]*"/, '');
const dir = path.join(ROOT, 'scenarios');
for (const [cast, name, title] of [['objects', 'joke', 'The joke (everyday objects)'], ['beans', 'joke-beans', 'The joke (the Beans)']]) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'backdrop.svg'), svg + '\n');
  fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(scenario(cast, name, title), null, 2) + '\n');
  console.log(`wrote scenarios/${name}.json`);
}
