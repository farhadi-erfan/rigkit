// anim key on a new channel: one key per time (issue #54), for x, rotation and scale.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-key-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
const CLI = require('../js/lib/cli');
const cfg = ['--config', path.join(tmp, 'rigkit.config.js')];
const run = (...a) => { let out = ''; const log = console.log; console.log = (s) => { out += s + '\n'; }; try { CLI.animCmd(['scout', ...a, ...cfg]); } finally { console.log = log; } return out; };
const track = (part, c) => JSON.parse(run('show', 'walk', '--json')).parts[part][c];
for (const [flag, c, v, v2] of [['--x', 'x', '3', '7'], ['--rot', 'rot', '15', '-20'], ['--sx', 'sx', '1.2', '0.8']]) {
  const part = 'sEyes';
  run('key', 'walk', part, '--at', '0', flag, v, '--ease', 'linear');
  let k = track(part, c);
  assert.ok(Array.isArray(k), `${c}: keyed`);
  assert.strictEqual(k.filter((x) => x.t === 0).length, 1, `${c}: one key at 0: ${JSON.stringify(k)}`);
  assert.strictEqual(k[0].v, +v);
  run('key', 'walk', part, '--at', '10', flag, v2);
  k = track(part, c);
  const ts = k.map((x) => x.t);
  assert.strictEqual(new Set(ts).size, ts.length, `${c}: one key per time: ${JSON.stringify(k)}`);
  assert.deepStrictEqual(k.map((x) => x.v), [+v, +v2, +v], `${c}: 0 holds, 10 moves, loops back`);
  // A lone key later than 0 still moves from the rest value.
  run('key', 'walk', 'sHead', '--at', '10', flag, v2);
  const h = track('sHead', c);
  assert.ok(Array.isArray(h) && h.length >= 2 && h[0].t === 0 && new Set(h.map((x) => x.t)).size === h.length, `${c}: lone later key: ${JSON.stringify(h)}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('anim key: ok');
