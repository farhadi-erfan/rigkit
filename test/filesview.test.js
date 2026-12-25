// The files view: one character of a project file as plain files, checked and
// taken back. Broken JSON, broken Python, a drawing that fails and a character
// that won't build are refused with nothing saved; edits merge with newer ones
// to other fields; a clash on the same field is refused; close guards unsaved
// work; a project kept in folders is told it doesn't need this.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');
const B = require(path.join(ROOT, 'js/lib/barare'));
const WC = require(path.join(ROOT, 'js/lib/workcopy'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-files-test-'));
const withKit = (d) => { fs.mkdirSync(path.join(d, 'node_modules'), { recursive: true }); fs.symlinkSync(ROOT, path.join(d, 'node_modules', 'rigkit'), 'dir'); };
const rk = (cwd, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rkFail = (cwd, ...a) => { const r = spawnSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8' }); assert.notStrictEqual(r.status, 0, `expected ${a.join(' ')} to fail`); return r.stdout + r.stderr; };

const old = path.join(tmp, 'old');
fs.mkdirSync(old); withKit(old);
rk(old, 'init', 'pip');
execFileSync('python3', [path.join(old, 'characters/pip/draw.py')], { cwd: path.join(old, 'characters/pip'), stdio: 'ignore' });
// A folder project doesn't need the files view.
assert.match(rkFail(old, 'files', 'open', 'pip'), /kept in folders/);

const proj = path.join(tmp, 'proj');
fs.mkdirSync(proj); withKit(proj);
const file = path.join(proj, 'pip.barare');
rk(old, 'migrate', '--out', file);

// Open lays the character out, stamped.
assert.match(rk(proj, 'files', 'open', 'pip'), /pip's \d+ files are in \.rigkit\/files\/pip/);
const F = path.join(proj, '.rigkit', 'files', 'pip');
assert.ok(fs.existsSync(path.join(F, 'draw.py')) && fs.existsSync(path.join(F, 'pip.rig.json')) && fs.existsSync(path.join(F, '.rigkit-files.json')));
assert.match(rk(proj, 'files', 'status'), /nothing changed/);
assert.match(rkFail(proj, 'files', 'open', 'nobody'), /no character called nobody/);

const rigF = path.join(F, 'pip.rig.json'), drawF = path.join(F, 'draw.py');
const rig0 = fs.readFileSync(rigF, 'utf8'), draw0 = fs.readFileSync(drawF, 'utf8');
const inFile = (rel) => { const p = B.open(file); try { return p.get(rel, { as: 'text' }).data; } finally { p.close(); } };

// Refused, nothing saved: broken JSON, broken Python, a drawing that fails.
fs.writeFileSync(rigF, '{oops');
assert.match(rkFail(proj, 'files', 'save'), /Nothing saved:[\s\S]*pip\.rig\.json: not valid JSON/);
fs.writeFileSync(rigF, rig0);
fs.writeFileSync(drawF, draw0 + '\ndef (\n');
assert.match(rkFail(proj, 'files', 'save'), /Nothing saved:[\s\S]*draw\.py:/);
fs.writeFileSync(drawF, draw0 + "\nraise SystemExit('boom')\n");
assert.match(rkFail(proj, 'files', 'save'), /pip's drawing fails: boom/);
assert.ok(!/boom|def \(/.test(inFile('characters/pip/draw.py')), 'nothing saved');
fs.writeFileSync(drawF, draw0);
assert.match(rk(proj, 'files', 'status'), /nothing changed/);

// A backup file beside them is never taken in.
fs.writeFileSync(drawF + '.bak', 'x');
assert.match(rk(proj, 'files', 'status'), /nothing changed/);

// A good edit: checked (the build in a throwaway copy leaves the project's build folder alone) and saved.
const rig = JSON.parse(rig0);
rig.name = 'pip';
rig.box = rig.box || {};
const note = { ...rig, notes: 'from the files view' };
fs.writeFileSync(rigF, JSON.stringify(note, null, 2));
assert.match(rk(proj, 'files', 'status'), /changed\s+pip\.rig\.json/);
const built = path.join(proj, 'rigkit-build');
const before = fs.existsSync(built) ? fs.readdirSync(built).join() : '';
assert.match(rk(proj, 'files', 'save'), /saved 1 change into pip\.barare/);
assert.strictEqual(fs.existsSync(built) ? fs.readdirSync(built).join() : '', before, 'the check built in a throwaway copy');
assert.strictEqual(JSON.parse(inFile('characters/pip/pip.rig.json')).notes, 'from the files view');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(WC.workOf(file), 'characters/pip/pip.rig.json'), 'utf8')).notes, 'from the files view', 'the working copy follows');

// Stale copy: an edit to another field merges; the same field clashes.
const workRig = path.join(WC.workOf(file), 'characters/pip/pip.rig.json');
const edit = (f, fn) => { const d = JSON.parse(fs.readFileSync(f, 'utf8')); fn(d); fs.writeFileSync(f, JSON.stringify(d, null, 2)); };
edit(workRig, (d) => { d.elsewhere = 'by a command'; });
rk(proj, 'anim', 'pip', 'states'); // any command saves the working copy in
edit(rigF, (d) => { d.notes = 'second edit'; });
assert.match(rk(proj, 'files', 'status'), /changed in the project since/);
assert.match(rk(proj, 'files', 'save', '--no-build'), /1 merged with newer edits/);
const merged = JSON.parse(inFile('characters/pip/pip.rig.json'));
assert.deepStrictEqual([merged.notes, merged.elsewhere], ['second edit', 'by a command']);
assert.strictEqual(JSON.parse(fs.readFileSync(rigF, 'utf8')).elsewhere, 'by a command', 'the folder has the merged result');

edit(workRig, (d) => { d.notes = 'theirs'; });
rk(proj, 'anim', 'pip', 'states');
edit(rigF, (d) => { d.notes = 'mine'; });
assert.match(rkFail(proj, 'files', 'save', '--no-build'), /not saved: [\s\S]*both changed notes[\s\S]*files close --force/);
assert.strictEqual(JSON.parse(inFile('characters/pip/pip.rig.json')).notes, 'theirs', 'newer work kept');

// Close guards unsaved work; --force drops it.
assert.match(rkFail(proj, 'files', 'close'), /1 unsaved change/);
assert.match(rk(proj, 'files', 'close', '--force'), /dropped 1 unsaved change/);
assert.ok(!fs.existsSync(F));
// Opened again: the project's version.
rk(proj, 'files', 'open', 'pip');
assert.strictEqual(JSON.parse(fs.readFileSync(rigF, 'utf8')).notes, 'theirs');

// The agent tool, through the agent's server code.
(async () => {
  rk(proj, 'files', 'close', '--force');
  const work = WC.workOf(file);
  const c = require(path.join(ROOT, 'js/lib/mcp')).core({ root: work, config: path.join(work, 'rigkit.config.js') });
  const o = await c.call('rigkit_files', { action: 'open', character: 'pip' });
  assert.match(o.text, /Folder: .*\.rigkit\/files\/pip/);
  edit(rigF, (d) => { d.notes = 'by the agent'; });
  assert.match((await c.call('rigkit_files', { action: 'status' })).text, /changed\s+pip\.rig\.json/);
  const sv = await c.call('rigkit_files', { action: 'save', build: false });
  assert.ok(!sv.isError, sv.text);
  assert.strictEqual(JSON.parse(inFile('characters/pip/pip.rig.json')).notes, 'by the agent');
  fs.writeFileSync(rigF, '{');
  assert.ok((await c.call('rigkit_files', { action: 'save' })).isError, 'a refused save is an error');
  await c.call('rigkit_files', { action: 'close', force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('files view: ok');
})().catch((e) => { console.error(e); process.exit(1); });
