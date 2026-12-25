// A project file's history: edits (one per save), undo (and undo of an undo:
// redo), going back to just after an edit; from the command line, the studio's
// endpoint and the agent tool; a folder project says it has none.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');
const B = require(path.join(ROOT, 'js/lib/barare'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-history-'));
const withKit = (d) => { fs.mkdirSync(path.join(d, 'node_modules'), { recursive: true }); fs.symlinkSync(ROOT, path.join(d, 'node_modules', 'rigkit'), 'dir'); };
const rk = (cwd, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RIGKIT_NO_RECENT: '1' } });
const fails = (cwd, ...a) => { try { rk(cwd, ...a); } catch (e) { return String(e.stderr); } throw new Error(`${a.join(' ')} should fail`); };
const states = (cwd) => rk(cwd, 'anim', 'pip', 'states');

(async () => {
  // 0. Edits, straight on a project file: one per save, newest first.
  const f0 = path.join(tmp, 'h.barare'), p = B.open(f0, { create: true });
  p.tx(() => { p.put('a.json', { v: 1 }, { by: 'migrate' }); p.put('b.json', { v: 1 }, { by: 'migrate' }); });
  p.tx(() => { p.put('a.json', { v: 2 }, { by: 'studio' }); p.put('c.json', { v: 1 }, { by: 'studio' }); });
  p.put('b.json', { v: 3 }, { by: 'agent' });
  let E = p.edits();
  assert.deepStrictEqual(E.map((e) => [e.by, e.paths]), [['agent', ['b.json']], ['studio', ['a.json', 'c.json']], ['migrate', ['a.json', 'b.json']]]);
  // Undo the studio's edit: a goes back, c (made by it) goes away; b is untouched.
  assert.deepStrictEqual(p.undo(E[1].id), { undone: ['a.json', 'c.json'], skipped: [] });
  assert.deepStrictEqual(p.get('a.json').data, { v: 1 }); assert.ok(!p.has('c.json')); assert.deepStrictEqual(p.get('b.json').data, { v: 3 });
  // Undo the undo: redo.
  p.undo(p.edits()[0].id);
  assert.deepStrictEqual(p.get('a.json').data, { v: 2 }); assert.ok(p.has('c.json'));
  // Pieces changed again since (here by the redo) are left alone.
  const r0 = p.undo(E[1].id);
  assert.deepStrictEqual(r0, { undone: [], skipped: ['a.json', 'c.json'] });
  // Only the one changed since is: undo the agent's edit of b while a changes again.
  p.put('a.json', { v: 9 }, { by: 'agent' });
  assert.deepStrictEqual(p.undo(E[0].id), { undone: ['b.json'], skipped: [] });
  assert.deepStrictEqual(p.get('b.json').data, { v: 1 });
  // Back to just after the first edit.
  p.back(E[2].id);
  assert.deepStrictEqual([p.get('a.json').data, p.get('b.json').data, p.has('c.json')], [{ v: 1 }, { v: 1 }, false]);
  assert.strictEqual(p.edits()[0].by, 'back');
  assert.throws(() => p.undo(999999), /no edit 999999/);
  p.close();

  // 1. A real project kept as one file: the command line.
  const old = path.join(tmp, 'old');
  fs.mkdirSync(old); withKit(old);
  rk(old, 'init', 'pip');
  execFileSync('python3', [path.join(old, 'characters/pip/draw.py')], { cwd: path.join(old, 'characters/pip'), stdio: 'ignore' });
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(proj); withKit(proj);
  rk(old, 'migrate', '--out', path.join(proj, 'pip.barare'));
  assert.match(fails(old, 'history'), /kept in folders/, 'a folder project has no history here');
  assert.match(rk(proj, 'history'), /making the project file/);
  rk(proj, 'anim', 'pip', 'new-state', 'hop');
  assert.match(states(proj), /hop/);
  let list = JSON.parse(rk(proj, 'history', '--json'));
  assert.strictEqual(list[0].who, 'a rigkit command');
  assert.match(rk(proj, 'history', 'undo'), /Undid a rigkit command/);
  assert.doesNotMatch(states(proj), /hop/, 'undo took the new state back, in the working copy too');
  assert.match(rk(proj, 'history', 'undo'), /Redid/);
  assert.match(states(proj), /hop/);
  list = JSON.parse(rk(proj, 'history', '--json'));
  const made = list[list.length - 1].id;
  assert.match(rk(proj, 'history', 'back', String(made)), /back to just after making the project file/);
  assert.doesNotMatch(states(proj), /hop/);
  assert.match(fails(proj, 'history', 'back'), /takes an edit/);

  // 2. The agent tool, through the agent's server code.
  const work = path.join(proj, '.rigkit', 'work');
  const M = require(path.join(ROOT, 'js/lib/mcp'));
  const c = M.core({ root: work, config: path.join(work, 'rigkit.config.js') });
  const call = (_, name, a) => c.call(name, a);
  {
    const out = await call(null, 'rigkit_history', { action: 'list', limit: 2 });
    assert.ok(JSON.parse(out.text)[0].by === 'back');
    const u = await call(null, 'rigkit_history', { action: 'undo' });
    assert.match(u.text, /Undid going back/);
    assert.match(states(proj), /hop/);
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('history: ok');
})().catch((e) => { console.error(e); process.exit(1); });
