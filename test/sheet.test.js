// From a sheet to parts: a sheet with rows (views on top, pieces below) on a
// cream background with a ground line under the views. Rows and columns cut
// it at the blank space, a box crops it, the cream becomes the stage's white
// (no cream rectangle) and the ground line doesn't stretch the trim. The live
// feed watches draw.py and the parts' drawings, so Parts follows a redraw.
//   node test/sheet.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-sheet-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) });
const S = require(path.join(tmp, 'js/lib/source'));
const L = require(path.join(tmp, 'js/lib/agentlive'));
const dir = path.join(tmp, 'examples/cat');
const py = (code, ...args) => { const r = spawnSync('python3', ['-c', code, ...args], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim(); };

try {
  // 1200 x 900 cream sheet: two figures (front red, side blue) standing on a
  // full-width ground line in the top band; three small pieces in the bottom band.
  const sheet = path.join(tmp, 'sheet.png');
  py(`
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1200, 900), (245, 235, 210)); d = ImageDraw.Draw(im)
d.rectangle((200, 80, 400, 560), fill=(200, 40, 40)); d.rectangle((800, 80, 960, 560), fill=(40, 60, 200))
d.line((0, 562, 1199, 562), fill=(60, 50, 40), width=3)
for x in (150, 500, 850): d.ellipse((x, 700, x + 120, 820), fill=(30, 140, 60))
im.save(sys.argv[1])`, sheet);
  S.importMedia(dir, sheet, 'sheet.png');

  // What a reference holds: its size, the figure's box, and whether any cream is left.
  const look = (f) => JSON.parse(py(`
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB'); W, H = im.size
px = im.load()
fig = [(x, y) for x in range(0, W, 2) for y in range(0, H, 2) if px[x, y] != (255, 255, 255) and sum(px[x, y]) < 600]
cream = sum(1 for x in range(0, W, 3) for y in range(0, H, 3) if abs(px[x, y][0] - 245) < 8 and abs(px[x, y][1] - 235) < 8 and abs(px[x, y][2] - 210) < 8)
green = sum(1 for x in range(0, W, 3) for y in range(0, H, 3) if px[x, y][1] > 120 and px[x, y][0] < 80)
red = sum(1 for x in range(0, W, 3) for y in range(0, H, 3) if px[x, y][0] > 150 and px[x, y][1] < 80)
blue = sum(1 for x in range(0, W, 3) for y in range(0, H, 3) if px[x, y][2] > 150 and px[x, y][0] < 80)
xs = [p[0] for p in fig]; ys = [p[1] for p in fig]
print(json.dumps({'size': [W, H], 'box': [min(xs), min(ys), max(xs), max(ys)] if fig else None, 'cream': cream, 'green': green, 'red': red, 'blue': blue}))`, path.join(dir, f)));

  // The front view of the top row: no cream box, no pieces, and the figure fills the stage's height.
  S.use(dir, { view: 'front', row: [1, 2], column: [1, 2] });
  let r = look('reference-front.png');
  assert.deepStrictEqual(r.size, [700, 1000]);
  assert.strictEqual(r.cream, 0, 'the cream background became white');
  assert.strictEqual(r.green, 0, 'the pieces row is left out');
  assert.ok(r.red > 0 && r.blue === 0, 'only the front figure');
  assert.ok(r.box[3] - r.box[1] > 850, `the figure fills the height (${r.box[3] - r.box[1]} of 1000): the ground line didn't stretch the trim`);

  // The side view, and the pieces row on its own.
  S.use(dir, { view: 'side', row: [1, 2], column: [2, 2] });
  r = look('reference-side.png'); assert.ok(r.blue > 0 && r.red === 0 && r.green === 0);
  S.use(dir, { view: 'pieces', row: [2, 2] });
  r = look('reference-pieces.png'); assert.ok(r.green > 0 && r.red === 0 && r.blue === 0, 'the bottom row');

  // A box: just the side figure, as fractions of the sheet.
  S.use(dir, { view: 'boxed', crop: [0.6, 0.05, 0.85, 0.66] });
  r = look('reference-boxed.png'); assert.ok(r.blue > 0 && r.red === 0 && r.green === 0, 'the box keeps only what is inside');
  assert.deepStrictEqual(S.read(dir).uses.boxed.crop, [0.6, 0.05, 0.85, 0.66]);
  assert.throws(() => S.use(dir, { view: 'x', crop: [0.5, 0.5, 0.2, 0.9] }), /crop is/);
  assert.throws(() => S.use(dir, { view: 'x', row: [3, 2] }), /row is i\/n/);

  // Parts follows draw.py and its parts' drawings.
  const watched = [...L.watchedFiles(path.join(tmp, 'rigkit.config.js')).keys()].map((f) => path.relative(tmp, f).split(path.sep).join('/'));
  assert.ok(watched.includes('examples/cat/draw.py'), 'draw.py is watched');
  assert.ok(watched.some((f) => /^examples\/cat\/parts\/.+\.svg$/.test(f)), 'the parts’ drawings are watched');
  console.log('sheet: ok');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
