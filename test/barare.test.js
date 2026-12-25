// Project files (.barare, js/lib/barare.js): a project in and out byte for
// byte, revisions that merge or refuse instead of overwriting, history, format
// versions, and several processes saving at once.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const B = require(path.join(ROOT, 'js/lib/barare'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-barare-'));
const src = path.join(tmp, 'proj');
const w = (rel, data) => { const f = path.join(src, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

(async () => {
  // A small project, with things that must stay out.
  w('rigkit.config.js', 'module.exports = { characters: [] };\n');
  w('rigkit.project.json', '{"rigkit-project":1,  "views": {}}'); // odd spacing must survive
  w('characters/cat/draw.py', 'print("cat")\n');
  w('characters/cat/edits/poses.json', JSON.stringify({ walk: { frames: 40, loop: true }, run: { frames: 20 } }, null, 2));
  w('characters/cat/parts/head.svg', '<svg/>');
  w('characters/cat/source/pic.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  w('characters/cat/source/same.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])); // same bytes: stored once
  w('rigkit-build/cat.rigkit.js', 'built');
  w('node_modules/x/index.js', 'pkg');
  w('.rigkit/state.db', 'state');

  // 1. In and out, byte for byte; builds, packages and caches stay out.
  const file = path.join(tmp, 'proj.barare');
  const r = B.pack(src, file);
  assert.strictEqual(r.entries, 7);
  assert.ok(B.isProjectFile(file));
  assert.ok(B.compare(file, src).same);
  const p = B.open(file);
  assert.deepStrictEqual(p.list().map((e) => e.path).filter((x) => /build|node_modules|\.rigkit/.test(x)), []);
  assert.strictEqual(p.db.prepare('SELECT COUNT(*) AS n FROM blobs').get().n, 6, 'the two same pictures are one blob');
  const out = path.join(tmp, 'out');
  B.unpack(file, out);
  for (const rel of B.contentOf(src)) assert.ok(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(src, rel))), rel);
  assert.throws(() => B.pack(src, file), /exists already/);
  assert.throws(() => p.get('../etc/passwd'), /inside the project/);

  // 2. Revisions: a stale edit to different fields merges; to the same field it's refused.
  const P = 'characters/cat/edits/poses.json';
  const e1 = p.get(P);
  assert.strictEqual(e1.rev, 1);
  assert.strictEqual(e1.data.walk.frames, 40);
  const a = JSON.parse(JSON.stringify(e1.data)); a.walk.loop = false;
  assert.strictEqual(p.put(P, a, { base: 1, by: 'agent' }).rev, 2);
  const b = JSON.parse(JSON.stringify(e1.data)); b.run.frames = 24;
  const m = p.put(P, b, { base: 1, by: 'studio' });
  assert.ok(m.merged && m.rev === 3, JSON.stringify(m));
  assert.deepStrictEqual(p.get(P).data, { walk: { frames: 40, loop: false }, run: { frames: 24 } }, 'both edits kept');
  const c = JSON.parse(JSON.stringify(e1.data)); c.run.frames = 30;
  assert.throws(() => p.put(P, c, { base: 1 }), (err) => err.code === 'conflict' && err.clashes.includes('run.frames') && err.rev === 3);
  assert.throws(() => p.put('characters/cat/draw.py', 'x', { base: 0 }), /changed since/, 'text never merges');
  assert.strictEqual(p.put(P, p.get(P).data, { base: 3 }).changed, false, 'saving the same content is no change');

  // 3. History, old revisions, changes to follow, deleting.
  assert.deepStrictEqual(p.history(P).map((h) => [h.rev, h.by]), [[3, 'studio'], [2, 'agent'], [1, 'rigkit migrate']]);
  assert.strictEqual(p.at(P, 2).run.frames, 20);
  const end = p.since(0).end;
  p.put('characters/cat/behavior.json', { start: 'idle' }, { base: 0 });
  assert.deepStrictEqual(p.since(end).changes.map((x) => x.path), ['characters/cat/behavior.json']);
  assert.throws(() => p.del(P, { base: 1 }), /changed since/);
  p.del(P, { base: 3 });
  assert.strictEqual(p.get(P), null);
  assert.ok(p.history(P)[0].deleted);
  assert.strictEqual(p.at(P, 3).walk.loop, false, 'deleted, but its past is still there');
  p.close();

  // 4. A newer rigkit's file is refused; so is a file that isn't a project.
  const q = B.open(file); q.meta('format', B.FORMAT + 1); q.close();
  assert.throws(() => B.open(file), /newer rigkit/);
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(file); d.prepare("UPDATE meta SET value = ? WHERE key = 'format'").run(String(B.FORMAT)); d.close();
  fs.writeFileSync(path.join(tmp, 'not.barare'), 'hello');
  assert.throws(() => B.open(path.join(tmp, 'not.barare')), /isn't a rigkit project file/);
  assert.throws(() => B.open(path.join(tmp, 'none.barare')), /no project file/);

  // 5. Several processes editing different parts of one document at once: nothing is lost.
  const race = path.join(tmp, 'race.barare');
  const r0 = B.open(race, { create: true }); r0.put('doc.json', {}, { by: 'start' }); r0.close();
  const worker = (who) => new Promise((ok, no) => {
    const code = `const B = require(${JSON.stringify(path.join(ROOT, 'js/lib/barare'))}); const p = B.open(${JSON.stringify(race)});
      for (let i = 0; i < 25; i++) { const e = p.get('doc.json'); const d = e.data; d[${JSON.stringify(who)} + i] = i; p.put('doc.json', d, { base: e.rev, by: ${JSON.stringify(who)} }); }
      p.close();`;
    const c2 = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'inherit'] });
    c2.on('close', (x) => (x === 0 ? ok() : no(new Error(`${who} exited ${x}`))));
  });
  await Promise.all(['a', 'b', 'c'].map(worker));
  const r1 = B.open(race);
  assert.strictEqual(Object.keys(r1.get('doc.json').data).length, 75, 'every key from every process is there');
  r1.close();

  // A big animations file is kept one animation per piece: a new revision that
  // changes one animation adds little, and every revision reads back exactly.
  const big = path.join(tmp, 'big.barare'), pb = B.open(big, { create: true });
  const anims = {}; for (let i = 0; i < 12; i++) anims['a' + i] = { frames: Array.from({ length: 300 }, (_, j) => ({ t: j, r: (i * 7 + j * 13) % 360 })) };
  const text0 = JSON.stringify(anims, null, 2) + '\n';
  pb.put('characters/c/edits/poses.json', text0);
  const blobBytes = () => pb.db.prepare('SELECT SUM(LENGTH(data)) AS n FROM blobs').get().n;
  const before = blobBytes();
  assert.strictEqual(pb.db.prepare('SELECT packed FROM blobs WHERE hash = ?').get(pb.get('characters/c/edits/poses.json').hash).packed, 2, 'stored in pieces');
  const d1 = JSON.parse(text0); d1.a3.frames[0].r = 999; pb.put('characters/c/edits/poses.json', d1);
  assert.ok(blobBytes() - before < before / 6, `one changed animation adds little (${blobBytes() - before} of ${before})`);
  assert.strictEqual(pb.at('characters/c/edits/poses.json', 1, { as: 'text' }), text0, 'the first revision reads back exactly');
  assert.strictEqual(pb.get('characters/c/edits/poses.json').data.a3.frames[0].r, 999);
  const odd = '{"x": 1,\n "y": ' + JSON.stringify('z'.repeat(70000)) + '}';
  pb.put('odd.json', odd);
  assert.strictEqual(pb.get('odd.json', { as: 'text' }).data, odd, 'JSON in its own layout is kept whole, as written');
  pb.close();

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('barare: ok');
})().catch((e) => { console.error(e); process.exit(1); });
