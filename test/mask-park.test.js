// A parked mask (Mask(..., park=(dx, dy))) clips only in states that move its
// holder part back; in every other state the build drops the clip, wherever
// the parked polygon lands (a far arm reaching left of a wall's edge stays
// whole in walk). An unparked mask clips in every state.
//   node test/mask-park.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SVG = require('../js/lib/svg');

// The rig, from the Python side: "wall" covers x <= 75 and rests 1000 to the
// right (so parked, it covers 75..1075: left of 75 would be cut).
const py = `
import json
from rigkit.character import Character, Part, Mask
body = Part('body', (100, 50), [
    Part('edge', (75, 50), [Mask('wall', [(-925, 0), (75, 0), (75, 100), (-925, 100)], park=(1000, 0))]),
    Part('box', (50, 50), [Mask('frame', [(0, 0), (200, 0), (200, 100), (0, 100)])]),
    Part('arm', (60, 50), ['<rect x="20" y="40" width="80" height="20" fill="#333"/>'], clip_by='wall'),
    Part('tail', (150, 50), ['<rect x="140" y="40" width="40" height="20" fill="#333"/>'], clip_by='frame'),
])
c = Character('t', (200, 100), 1, feet=(100, 96), here='.')
c.view('side', body, feet=(100, 96))
print(json.dumps(c.rig()))
`;
const r = spawnSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(ROOT, 'python') } });
assert.strictEqual(r.status, 0, r.stderr);
const rig = JSON.parse(r.stdout);
const find = (n, name) => (n.name === name || n.maskName === name ? n : (n.children || []).map((c) => find(c, name)).find(Boolean));
const wall = find(rig.views.side, 'wall');
assert.deepStrictEqual(wall.park, [1000, 0], 'the rig records the park');
assert.strictEqual(wall.points[0][0], 75, 'and the points rest parked');
assert.strictEqual(find(rig.views.side, 'frame').park, undefined, 'no park, no park key');

const ks = (a, b) => [{ t: 0, v: a, ease: 'inout' }, { t: 1, v: b, ease: 'inout' }];
const setup = {
  states: { walk: {}, climb: {}, reach: {} },
  poses: () => ({
    walk: { frames: 30, loop: true, parts: { arm: { rot: ks(0, 20) } } }, // never moves the holder
    climb: { frames: 30, loop: true, parts: { edge: { x: -1000 } } }, // brings the mask home
    reach: { frames: 30, loop: false, parts: { edge: { x: ks(0, -1000) } } }, // slides it in
  }),
};
const ch = { name: 't', options: {} };
const { svg, css } = SVG.build(rig, setup, ch, null);

// The animated SVG: the clip wrappers carry m-<mask>; the stylesheet turns the
// parked one off in walk only.
assert.ok(svg.includes('<g class="m-wall" clip-path="url(#rk-t-wall)">'), svg);
assert.ok(svg.includes('<g class="m-frame" clip-path="url(#rk-t-frame)">'));
const off = css.split('\n').filter((l) => l.includes('clip-path: none'));
assert.deepStrictEqual(off, ['.rk-t[data-state="walk"] .m-wall { clip-path: none; }'], off.join('\n'));

// Still frames (render.js's fallback) agree.
const still = (state) => SVG.poseFrame(rig, setup, ch, state, 15);
assert.ok(!still('walk').includes('url(#rk-t-wall)'), 'walk: the parked mask clips nothing');
assert.ok(still('walk').includes('url(#rk-t-frame)'), 'walk: an unparked mask still clips');
for (const s of ['climb', 'reach']) assert.ok(still(s).includes('url(#rk-t-wall)'), `${s}: the mask clips`);

console.log('parked masks: ok');
