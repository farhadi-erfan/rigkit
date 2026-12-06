// A hosted studio's draft branch follows its base: merged (or empty) drafts
// move up to the base, drafts with open edits get the base merged in when it's
// clean, a conflict or unsaved work leaves things alone. On start and while
// running (syncer.follow). Offline: bare repositories in a temp folder.
//   node test/follow.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const G = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const GS = require('../js/lib/gitsync');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-follow-'));
const bare = path.join(tmp, 'p.git'), dev = path.join(tmp, 'dev');
G(tmp, 'init', '--quiet', '--bare', '-b', 'main', bare);
G(tmp, 'clone', '--quiet', bare, dev);
G(dev, 'checkout', '--quiet', '-B', 'main');
const write = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const commit = (dir, msg) => { G(dir, 'add', '-A'); G(dir, 'commit', '--quiet', '-m', msg); };
write(dev, 'a.txt', 'one\n'); write(dev, 'b.txt', 'one\n'); commit(dev, 'start');
G(dev, 'push', '--quiet', 'origin', 'main');
// What a merged pull request looks like: main moves on (here, a plain push).
const onMain = (f, t, msg) => { G(dev, 'checkout', '--quiet', 'main'); G(dev, 'pull', '--quiet', 'origin', 'main'); write(dev, f, t); commit(dev, msg); G(dev, 'push', '--quiet', 'origin', 'main'); };
const remote = (ref) => G(dev, 'ls-remote', bare, ref).split('\t')[0];

(async () => {
  let logs = [];
  const log = (m) => logs.push(m);
  const wc = GS.clone({ repo: bare, base: 'main', workdir: path.join(tmp, 'wc'), log });
  const s = GS.syncer({ ...wc, debounceMs: 10, maxWaitMs: 50, followMs: 0, log });
  const settle = async () => { for (let i = 0; i < 100 && s.status().state !== 'synced' && s.status().state !== 'clean'; i++) await new Promise((ok) => setTimeout(ok, 20)); await s.sync(); };

  // 1. Nothing of its own: main moves, the draft fast-forwards (and is pushed).
  onMain('a.txt', 'two\n', 'main 2');
  let r = s.follow();
  assert.strictEqual(r.how, 'fast-forward', JSON.stringify(r) + logs.join('\n'));
  assert.deepStrictEqual(r.files, ['a.txt']);
  assert.strictEqual(fs.readFileSync(path.join(wc.dir, 'a.txt'), 'utf8'), 'two\n');
  await settle();
  assert.strictEqual(remote('refs/heads/rigkit-studio/main'), remote('refs/heads/main'), 'the draft branch on the remote moved up too');
  assert.strictEqual(s.follow().how, 'current');

  // 2. Edits of its own (saved), main moves elsewhere: main is merged in.
  write(wc.dir, 'b.txt', 'studio\n'); s.mark(); await settle();
  onMain('a.txt', 'three\n', 'main 3');
  r = s.follow();
  assert.strictEqual(r.how, 'merged', JSON.stringify(r));
  assert.strictEqual(fs.readFileSync(path.join(wc.dir, 'a.txt'), 'utf8'), 'three\n');
  assert.strictEqual(fs.readFileSync(path.join(wc.dir, 'b.txt'), 'utf8'), 'studio\n', 'the studio edit stays');
  await settle();
  assert.strictEqual(G(wc.dir, 'rev-parse', 'HEAD'), remote('refs/heads/rigkit-studio/main'));

  // 3. Unsaved work in the working copy: left alone.
  write(wc.dir, 'b.txt', 'typing\n');
  onMain('a.txt', 'four\n', 'main 4');
  assert.strictEqual(GS.catchUp(wc.dir, 'main', log).how, 'unsaved');
  assert.strictEqual(fs.readFileSync(path.join(wc.dir, 'b.txt'), 'utf8'), 'typing\n');
  s.mark(); await settle();

  // 4. A conflict: the draft stays as it is, and the log says why.
  onMain('b.txt', 'main edit\n', 'main 5');
  const head = G(wc.dir, 'rev-parse', 'HEAD');
  logs = [];
  r = s.follow();
  assert.strictEqual(r.how, 'conflict', JSON.stringify(r));
  assert.strictEqual(G(wc.dir, 'rev-parse', 'HEAD'), head);
  assert.strictEqual(G(wc.dir, 'status', '--porcelain'), '', 'no half-done merge left behind');
  assert.ok(logs.some((l) => /doesn't merge cleanly/.test(l)), logs.join('\n'));

  // 5. On start: a draft branch already merged into main (the pull request
  // went in, main moved on) starts from main, not from its old self.
  G(dev, 'fetch', '--quiet', 'origin');
  G(dev, 'push', '--quiet', '--force', 'origin', 'origin/main:refs/heads/rigkit-studio/main'); // the draft as merged
  onMain('a.txt', 'six\n', 'main 6');
  logs = [];
  const wc2 = GS.clone({ repo: bare, base: 'main', workdir: path.join(tmp, 'wc2'), log });
  assert.strictEqual(fs.readFileSync(path.join(wc2.dir, 'a.txt'), 'utf8'), 'six\n', logs.join('\n'));
  assert.ok(logs.some((l) => /caught up with main \(fast-forward/.test(l)), logs.join('\n'));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('draft branch follows its base: ok');
  process.exit(0);
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
