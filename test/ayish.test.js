// Shared limb mappings (.ayish): a character's saved limb choices by view, used
// on another character (same view by name, else the same kind of view; parts
// it doesn't have are listed); refusals for nothing saved, the wrong kind of
// file and a newer format.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-ayish-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');
const C = require(path.join(tmp, 'js/lib/cli'));
const G = require(path.join(tmp, 'js/lib/golzar'));
const run = (...a) => { const out = [], log = console.log; console.log = (...x) => out.push(x.join(' ')); try { C.animCmd([...a, '--config', cfgFile]); } finally { console.log = log; } return out.join('\n'); };
const limbsOf = (c) => { try { return JSON.parse(fs.readFileSync(path.join(tmp, `examples/${c}/edits/limbs.json`), 'utf8')); } catch (e) { return {}; } };
for (const c of ['scout', 'cat']) fs.rmSync(path.join(tmp, `examples/${c}/edits/limbs.json`), { force: true });

// Nothing saved: nothing to share.
assert.throws(() => run('scout', 'limbs', 'export'), /no limb choices saved/);

// Scout's choices in its "down" view: its body follows the person's head (odd, on purpose), its rig nothing.
const rows = JSON.parse(run('scout', 'limbs', '--view', 'down', '--json')).rows;
const someLimb = rows.find((r) => r.part === 'body') ? 'body' : rows[1].part;
run('scout', 'limbs', someLimb, 'head', '--view', 'down');
run('scout', 'limbs', 'rig', 'none', '--view', 'down');
const file = path.join(tmp, 'scout-limbs.ayish');
assert.match(run('scout', 'limbs', 'export', '--out', file), /limb choices \(down\) saved/);
const pk = G.entries(fs.readFileSync(file));
assert.strictEqual(pk.kind, 'ayish');
const body = JSON.parse(pk.files[0].data.toString('utf8'));
assert.deepStrictEqual(body.views.down.saved, { [someLimb]: 'head', rig: '' });
assert.strictEqual(body.views.down.follows[someLimb], 'head');

// Onto a fresh copy of scout itself: the same view, the same parts.
fs.rmSync(path.join(tmp, 'examples/scout/edits/limbs.json'));
const r1 = JSON.parse(run('scout', 'limbs', 'import', file, '--json'));
assert.deepStrictEqual(r1.views[0].set.sort(), [someLimb, 'rig'].sort());
assert.deepStrictEqual(limbsOf('scout').down, { [someLimb]: 'head', rig: '' });

// Onto cat, which has no "down" view: skipped, said why; or matched by kind when it has one.
const r2 = JSON.parse(run('cat', 'limbs', 'import', file, '--json'));
const v2 = r2.views[0];
assert.ok(v2.skipped || (v2.view && Array.isArray(v2.unknown)), JSON.stringify(r2));
if (v2.view) assert.ok(v2.unknown.length || v2.set.length);

// The wrong kind of file, and a newer format.
fs.writeFileSync(path.join(tmp, 'x.ayish'), G.pack([{ name: 'a.json', data: '{}' }], { kind: 'ezati' }));
assert.throws(() => run('cat', 'limbs', 'import', path.join(tmp, 'x.ayish')), /\.ezati file, not a limb mapping/);
fs.writeFileSync(path.join(tmp, 'n.ayish'), G.pack([{ name: 'ayish.json', data: JSON.stringify({ ayish: 99 }) }], { kind: 'ayish' }));
assert.throws(() => run('cat', 'limbs', 'import', path.join(tmp, 'n.ayish')), /newer rigkit/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('ayish: ok');
