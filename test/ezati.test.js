// Shared animation files (.ezati): a character's states saved with each part's
// body role, put on another character by part name, else by role; the wrong
// kind of file, a newer format and a name taken are refused or skipped.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-ezati-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');
const C = require(path.join(tmp, 'js/lib/cli'));
const G = require(path.join(tmp, 'js/lib/golzar'));
const run = (...a) => { const out = [], log = console.log; console.log = (...x) => out.push(x.join(' ')); try { C.animCmd([...a, '--config', cfgFile]); } finally { console.log = log; } return out.join('\n'); };
const posesOf = (c) => JSON.parse(fs.readFileSync(path.join(tmp, `examples/${c}/edits/poses.json`), 'utf8'));

// Export scout's action: roles go with it (its "body" is the spine).
const file = path.join(tmp, 'scout-action.ezati');
assert.match(run('scout', 'export', 'action', '--out', file), /1 animation \(action\) saved/);
const pk = G.entries(fs.readFileSync(file));
assert.strictEqual(pk.kind, 'ezati');
const st = JSON.parse(pk.files.find((f) => f.name === 'states/action.json').data.toString('utf8'));
assert.strictEqual(st.roles.body.key, 'spine|');
assert.ok(st.frames > 0 && Object.keys(st.parts).length);

// Onto cat, which calls its spine "torso".
const out = run('cat', 'import', file, '--json');
const r = JSON.parse(out)[0];
assert.strictEqual(r.state, 'action', out);
assert.strictEqual(r.byRole.body, 'torso', 'body went onto torso by role');
assert.ok(posesOf('cat').action.parts.torso, 'cat has the action on its torso');
// Again: the name is taken, so it's skipped unless --replace or --as.
assert.match(run('cat', 'import', file), /skipped, has a "action" state already/);
assert.match(run('cat', 'import', file, '--as', 'action2'), /action2: \d+ parts on cat/);
assert.ok(posesOf('cat').action2);
assert.match(run('cat', 'import', file, '--state', 'nope'), /has no "nope"/);

// The wrong kind of file, and one from a newer rigkit.
const proj = G.pack([{ name: 'a.json', data: '{}' }], { kind: 'golzar' });
fs.writeFileSync(path.join(tmp, 'x.ezati'), proj);
assert.throws(() => run('cat', 'import', path.join(tmp, 'x.ezati')), /\.golzar file, not animations/);
fs.writeFileSync(path.join(tmp, 'new.ezati'), G.pack([{ name: 'ezati.json', data: JSON.stringify({ ezati: 99, states: [] }) }], { kind: 'ezati' }));
assert.throws(() => run('cat', 'import', path.join(tmp, 'new.ezati')), /newer rigkit/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('ezati: ok');
