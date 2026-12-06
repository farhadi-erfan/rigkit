// A fresh clone or worktree has no drawn parts (parts/ is git-ignored): the
// CLI's parts commands draw the character's parts first, as the studio does,
// and leave the other characters alone. On a temporary copy of the repo.
//   node test/parts-fresh.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-fresh-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|parts)([/\\]|$)/.test(f) });
const rk = (...args) => {
  const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout || '', err: r.stderr || '' };
};
const examples = fs.readdirSync(path.join(tmp, 'examples')).filter((d) => fs.existsSync(path.join(tmp, 'examples', d, 'draw.py')));
const layout = (d) => path.join(tmp, 'examples', d, 'parts', 'layout.json');
for (const d of examples) assert.ok(!fs.existsSync(layout(d)), `${d}: starts with no parts`);

const r = rk('parts', 'cat', 'list', '--json');
assert.ok(r.ok, r.out + r.err);
assert.ok(Array.isArray(JSON.parse(r.out)) || typeof JSON.parse(r.out) === 'object', 'stdout stays JSON');
assert.match(r.err, /drawing the parts: examples\/cat\/draw\.py --parts/);
assert.ok(fs.existsSync(layout('cat')), 'the cat was drawn');
for (const d of examples.filter((d) => d !== 'cat')) assert.ok(!fs.existsSync(layout(d)), `${d}: left alone`);

// Drawn once: the next command doesn't draw again.
const again = rk('parts', 'cat', 'list');
assert.ok(again.ok, again.out + again.err);
assert.doesNotMatch(again.err, /drawing the parts/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('parts in a fresh checkout: ok');
