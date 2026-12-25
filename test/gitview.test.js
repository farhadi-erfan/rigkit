// Git and project files, in a real repository: `git diff` shows the changed
// documents as text; two branches that changed different fields (or different
// documents) merge cleanly; a field both changed is a clash that keeps yours,
// leaves the file in conflict, and is chosen with `rigkit git take`.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');
const B = require(path.join(ROOT, 'js/lib/barare'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-gitview-'));
const withKit = (d) => { fs.mkdirSync(path.join(d, 'node_modules'), { recursive: true }); fs.symlinkSync(ROOT, path.join(d, 'node_modules', 'rigkit'), 'dir'); };
const rk = (cwd, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const ok = (r) => { assert.strictEqual(r.status, 0, r.stderr + r.stdout); return r.stdout; };

// A project moved into one file, in a repository.
const old = path.join(tmp, 'old');
fs.mkdirSync(old); withKit(old);
rk(old, 'init', 'pip');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo); withKit(repo);
const file = path.join(repo, 'pip.barare');
rk(old, 'migrate', '--out', file);
ok(git(repo, 'init', '-q', '-b', 'main'));
fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n.rigkit\n*.barare-wal\n*.barare-shm\n');
assert.match(rk(repo, 'git', 'setup'), /on in this clone; \.gitattributes names them/);
assert.match(fs.readFileSync(path.join(repo, '.gitattributes'), 'utf8'), /\*\.barare diff=barare merge=barare/);
assert.doesNotMatch(rk(repo, 'git', 'setup'), /names them/, 'a second setup changes nothing');
const RIG = 'characters/pip/edits/notes.json';
const change = (fn, by = 'test') => { const p = B.open(file); try { const d = (p.get(RIG) || { data: {} }).data; fn(d); p.put(RIG, d, { by }); } finally { p.close(); } };
const read = () => { const p = B.open(file); try { return p.get(RIG).data; } finally { p.close(); } };
change((d) => { d.start = true; });
ok(git(repo, 'add', '-A')); ok(git(repo, 'commit', '-qm', 'start'));

// 1. git diff reads as text, and the saved file is complete without its side files.
change((d) => { d.notes = 'hello from main'; });
const diff = ok(git(repo, 'diff'));
assert.match(diff, /^\+\s+"notes": "hello from main"/m, diff.slice(0, 800));
assert.match(diff, /== characters\/pip\/edits\/notes\.json/);
assert.doesNotMatch(diff, /Binary files/);
ok(git(repo, 'commit', '-qam', 'notes'));
// What git committed is the whole project (the save folded its log back into the file).
const blob = spawnSync('git', ['show', 'HEAD:pip.barare'], { cwd: repo }).stdout;
fs.writeFileSync(path.join(tmp, 'committed.barare'), blob);
assert.match(rk(repo, 'git', 'textconv', path.join(tmp, 'committed.barare')), /"notes": "hello from main"/);

// 2. Different fields on two branches merge cleanly.
ok(git(repo, 'checkout', '-q', '-b', 'other'));
change((d) => { d.theirs = 'from other'; });
ok(git(repo, 'commit', '-qam', 'other'));
ok(git(repo, 'checkout', '-q', 'main'));
change((d) => { d.mine = 'from main'; });
ok(git(repo, 'commit', '-qam', 'main'));
const m = git(repo, 'merge', '--no-edit', 'other');
assert.strictEqual(m.status, 0, m.stderr + m.stdout);
let d = read();
assert.deepStrictEqual([d.mine, d.theirs, d.notes], ['from main', 'from other', 'hello from main']);
assert.match(ok(git(repo, 'log', '-1', '--format=%s')), /Merge branch 'other'/);

// 3. The same field on both: a clash, yours kept, the file in conflict until chosen.
ok(git(repo, 'checkout', '-q', 'other'));
ok(git(repo, 'merge', '-q', 'main'));
change((d) => { d.notes = 'theirs'; d.other2 = 'x'; });
ok(git(repo, 'commit', '-qam', 'other notes'));
ok(git(repo, 'checkout', '-q', 'main'));
change((d) => { d.notes = 'mine'; });
ok(git(repo, 'commit', '-qam', 'main notes'));
const c = git(repo, 'merge', '--no-edit', 'other');
assert.notStrictEqual(c.status, 0, 'a clash stops the merge');
assert.match(c.stderr + c.stdout, /need[s]? you to choose[\s\S]*characters\/pip\/edits\/notes\.json: notes/);
d = read();
assert.deepStrictEqual([d.notes, d.other2], ['mine', 'x'], 'yours kept where they clashed, the rest merged');
assert.match(rk(repo, 'git', 'clashes'), /notes\.json: notes/);
assert.match(rk(repo, 'git', 'take', RIG, 'theirs'), /all chosen: git add pip\.barare/);
assert.strictEqual(read().notes, 'theirs');
assert.match(rk(repo, 'git', 'clashes'), /nothing to choose/);
ok(git(repo, 'add', 'pip.barare')); ok(git(repo, 'commit', '-qm', 'merged'));

// 4. A picture both changed: yours kept, theirs chosen whole.
const PNG = 'characters/pip/extra.bin';
const putBin = (buf) => { const p = B.open(file); try { p.put(PNG, buf, { by: 'test' }); } finally { p.close(); } };
putBin(Buffer.from([1, 2, 3])); ok(git(repo, 'commit', '-qam', 'bin'));
ok(git(repo, 'checkout', '-q', '-b', 'pic')); putBin(Buffer.from([9, 9])); ok(git(repo, 'commit', '-qam', 'pic theirs'));
ok(git(repo, 'checkout', '-q', 'main')); putBin(Buffer.from([7])); ok(git(repo, 'commit', '-qam', 'pic mine'));
const pd = ok(git(repo, 'diff', 'HEAD~1'));
assert.match(pd, /== characters\/pip\/extra\.bin\s+\(\d+ B, [0-9a-f]{12}\)/, 'media by size and hash');
assert.notStrictEqual(git(repo, 'merge', '--no-edit', 'pic').status, 0);
assert.match(rk(repo, 'git', 'clashes'), /extra\.bin/);
const getBin = () => { const p = B.open(file); try { return [...p.get(PNG, { as: 'buffer' }).data]; } finally { p.close(); } };
assert.deepStrictEqual(getBin(), [7]);
rk(repo, 'git', 'take', PNG, 'theirs');
assert.deepStrictEqual(getBin(), [9, 9]);

// 5. Switching branches with a working copy laid out: the checked-out file wins, both ways.
ok(git(repo, 'merge', '--abort'));
const inWork = () => JSON.parse(fs.readFileSync(path.join(repo, '.rigkit', 'work', RIG), 'utf8')).notes;
rk(repo, 'history'); // lays the working copy out
change((d) => { d.notes = 'on main'; }); rk(repo, 'history');
ok(git(repo, 'commit', '-qam', 'main again'));
ok(git(repo, 'checkout', '-q', '-b', 'side'));
change((d) => { d.notes = 'on side'; }); rk(repo, 'history');
ok(git(repo, 'commit', '-qam', 'side'));
assert.deepStrictEqual([read().notes, inWork()], ['on side', 'on side']);
ok(git(repo, 'checkout', '-q', 'main'));
rk(repo, 'history');
assert.deepStrictEqual([read().notes, inWork()], ['on main', 'on main'], 'the old branch\'s files weren\'t saved over main');
ok(git(repo, 'checkout', '-q', 'side'));
rk(repo, 'history');
assert.deepStrictEqual([read().notes, inWork()], ['on side', 'on side']);
assert.ok(!fs.existsSync(path.join(repo, '.rigkit', 'work', RIG + '.mine')));

// Outside a repository, setup says so.
const r = spawnSync(process.execPath, [BIN, 'git', 'setup'], { cwd: old, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: tmp } });
assert.notStrictEqual(r.status, 0);
assert.match(r.stderr, /isn.t in a git repository/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('git view: ok');
