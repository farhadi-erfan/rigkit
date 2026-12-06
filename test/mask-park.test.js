// A parked mask (Mask(..., park=(dx, dy))) hides nothing: its polygon is
// stretched by the park distance away from the park, so parked it still
// covers what it covered at home (a far arm reaching left of a wall's edge
// stays whole in walk), in the SVG and the Rive file alike. Home (the holder
// moved back by -park), its edge on the park side clips as drawn.
//   node test/mask-park.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

// "wall" covers x <= 75 (as drawn, 1000 wide) and rests 1000 to the right;
// "tilt" is a slanted quad parked diagonally; "frame" has no park.
const py = `
import json
from rigkit.character import Character, Part, Mask
body = Part('body', (100, 50), [
    Part('edge', (75, 50), [Mask('wall', [(-925, -50), (75, -50), (75, 150), (-925, 150)], park=(1000, 0))]),
    Part('lean', (75, 50), [Mask('tilt', [(0, 0), (60, 10), (50, 90), (-10, 80)], park=(300, 400))]),
    Part('box', (50, 50), [Mask('frame', [(0, 0), (200, 0), (200, 100), (0, 100)])]),
    Part('arm', (60, 50), ['<rect x="20" y="40" width="80" height="20" fill="#333"/>'], clip_by='wall'),
])
c = Character('t', (200, 100), 1, feet=(100, 96), here='.')
c.view('side', body, feet=(100, 96))
print(json.dumps(c.rig()))
`;
const r = spawnSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(ROOT, 'python') } });
assert.strictEqual(r.status, 0, r.stderr);
const rig = JSON.parse(r.stdout);
const find = (n, name) => (n.maskName === name ? n : (n.children || []).map((c) => find(c, name)).find(Boolean));
const pts = (name) => find(rig.views.side, name).points;
const box = (ps) => [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];

// wall, parked: from where it was (x -925) to 1000 past its edge, so it
// covers the whole 200 x 100 character; home (-1000): its edge still at 75.
assert.deepStrictEqual(box(pts('wall')), [-925, -50, 1075, 150], JSON.stringify(pts('wall')));
const home = pts('wall').map(([x, y]) => [x - 1000, y]);
assert.strictEqual(box(home)[2], 75, 'home, the clip edge is where it was drawn');

// tilt (diagonal park): parked, it holds the original quad (each corner moved
// back, or still there) and the points on the park side are where the park put them.
const tilt = pts('tilt');
const drawn = [[0, 0], [60, 10], [50, 90], [-10, 80]];
assert.strictEqual(tilt.length, 4);
const back = tilt.filter(([x, y]) => drawn.some(([a, b]) => Math.abs(a - x) < 1e-6 && Math.abs(b - y) < 1e-6));
const front = tilt.filter(([x, y]) => drawn.some(([a, b]) => Math.abs(a + 300 - x) < 1e-6 && Math.abs(b + 400 - y) < 1e-6));
assert.strictEqual(back.length + front.length, 4, JSON.stringify(tilt));
assert.ok(back.length && front.length, 'stretched along the park, not moved whole');

// No park: the points as drawn.
assert.deepStrictEqual(pts('frame'), [[0, 0], [200, 0], [200, 100], [0, 100]]);

console.log('parked masks: ok');
