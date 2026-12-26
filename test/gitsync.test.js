// The studio on a Git working copy: clone, saves pushed to a draft branch with
// a pull request (never the base), the SIGTERM flush, verify on GitHub, and the
// publish hook. A local bare repository is the remote; GitHub and the publish
// endpoint are stand-ins.
//   node test/gitsync.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const G = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-git-'));
const seed = path.join(tmp, 'seed'), bare = path.join(tmp, 'remote.git');
fs.cpSync(ROOT, seed, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-baseline|examples[/\\][a-z]+[/\\]edits)([/\\]|$)/.test(f) });
G(tmp, 'init', '--quiet', '--bare', bare);
G(seed, 'init', '--quiet', '-b', 'main'); G(seed, 'add', '-A');
G(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'seed');
G(seed, 'remote', 'add', 'origin', bare); G(seed, 'push', '--quiet', 'origin', 'main');
const mainHead = G(bare, 'rev-parse', 'main');
// The remote's pre-receive hook: slow while <tmp>/slow exists, refusing while <tmp>/reject exists.
const SLOW = path.join(tmp, 'slow'), REJECT = path.join(tmp, 'reject');
fs.writeFileSync(path.join(bare, 'hooks', 'pre-receive'), `#!/bin/sh\ncat >/dev/null\n[ -f '${SLOW}' ] && sleep 3\n[ -f '${REJECT}' ] && { echo 'refused for the test' >&2; exit 1; }\nexit 0\n`, { mode: 0o755 });
// Someone else's commit on a branch of the remote.
function otherPush(branch, file, text) {
  const o = path.join(tmp, 'other-' + Math.random().toString(36).slice(2));
  G(tmp, 'clone', '--quiet', '--branch', branch, bare, o);
  fs.mkdirSync(path.dirname(path.join(o, file)), { recursive: true });
  fs.writeFileSync(path.join(o, file), text);
  G(o, 'add', '-A'); G(o, '-c', 'user.name=o', '-c', 'user.email=o@o', 'commit', '--quiet', '-m', 'other');
  G(o, 'push', '--quiet', 'origin', branch);
}
const remoteFile = (branch, file) => G(bare, 'show', `${branch}:${file}`);

// A zip (stored), for the verify artifact.
function zip(files) {
  const parts = [], central = []; let off = 0;
  const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ -1) >>> 0; };
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(data), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, n, d); central.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const TOKEN = 'ghs_testtoken0123456789';
const seen = { prs: [], dispatches: [], publish: [] };
const report = { pass: false, renderer: { label: 'test' }, notes: [], characters: [{ name: 'cat', states: [{ state: 'wave', pass: false, worstBaseline: 9.5, sheet: 'sheets/cat-wave.png' }] }] };
const api = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'), j = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/publish') { seen.publish.push({ auth: req.headers.authorization, body: JSON.parse(b) }); return j(200, { queued: true }); }
    assert.strictEqual(req.headers.authorization, `Bearer ${TOKEN}`);
    if (u.pathname === '/repos/o/r/pulls' && req.method === 'GET') return j(200, seen.prs.map((p) => ({ number: p.number, html_url: `https://github.com/o/r/pull/${p.number}` })));
    if (u.pathname === '/repos/o/r/pulls' && req.method === 'POST') { const p = { number: 7, ...JSON.parse(b) }; seen.prs.push(p); return j(201, { number: 7, html_url: 'https://github.com/o/r/pull/7' }); }
    if (/\/actions\/workflows\/verify\.yml\/dispatches$/.test(u.pathname)) { seen.dispatches.push(JSON.parse(b)); res.writeHead(204); return res.end(); }
    if (/\/actions\/workflows\/verify\.yml\/runs$/.test(u.pathname)) return j(200, { workflow_runs: seen.dispatches.length ? [{ id: 99, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/99', created_at: new Date().toISOString() }] : [] });
    if (u.pathname === '/repos/o/r/actions/runs/99/artifacts') return j(200, { artifacts: [{ id: 5, name: 'rigkit-verify' }] });
    if (u.pathname === '/repos/o/r/actions/artifacts/5/zip') { res.writeHead(200, { 'Content-Type': 'application/zip' }); return res.end(zip({ 'report.json': JSON.stringify(report), 'sheets/cat-wave.png': 'PNGDATA' })); }
    j(404, { message: 'not found ' + u.pathname });
  });
});

(async () => {
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  const A = `http://127.0.0.1:${api.address().port}`;
  Object.assign(process.env, { RIGKIT_GITHUB_API: A, RIGKIT_GITHUB_REPO: 'o/r', GITHUB_TOKEN: TOKEN, RIGKIT_PUBLISH_URL: `${A}/publish`, RIGKIT_PUBLISH_TOKEN: 'pub-token-123' });
  const GS = require('../js/lib/gitsync');
  const quiet = () => {};
  assert.throws(() => GS.clone({ repo: bare, base: 'main', draft: 'main', log: quiet }), /can't be the base branch/);

  // 1. Clone, then a studio save lands on the draft branch with one pull request; main is untouched.
  const wc = GS.clone({ repo: bare, base: 'main', workdir: path.join(tmp, 'wc'), log: quiet });
  assert.strictEqual(wc.draft, 'rigkit-studio/main');
  const git = GS.syncer({ ...wc, debounceMs: 300, log: quiet });
  const { serve } = require('../js/lib/serve');
  const log = console.log; console.log = () => {};
  const s = serve({ root: wc.dir, out: '', port: 0, page: 'editor/studio.html', config: path.join(wc.dir, 'rigkit.config.js'), git });
  await new Promise((ok) => s.on('listening', ok));
  console.log = log;
  const B = `http://127.0.0.1:${s.address().port}`;
  let r = await fetch(`${B}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ tail: [20, 100] }) });
  assert.ok(r.ok);
  for (let i = 0; i < 40 && (await (await fetch(`${B}/studio/git`)).json()).state !== 'synced'; i++) await sleep(150);
  let st = await (await fetch(`${B}/studio/git`)).json();
  assert.strictEqual(st.state, 'synced', JSON.stringify(st));
  assert.strictEqual(G(bare, 'rev-parse', 'main'), mainHead, 'the base branch was pushed to');
  assert.ok(G(bare, 'show', '--name-only', '--format=%s', 'rigkit-studio/main').includes('examples/cat/edits/parts.json'));
  assert.strictEqual(seen.prs.length, 1); assert.strictEqual(seen.prs[0].head, 'rigkit-studio/main'); assert.strictEqual(seen.prs[0].base, 'main');
  assert.strictEqual(st.pr.number, 7);
  // A second save: another push, the same pull request.
  await fetch(`${B}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ tail: [21, 100] }) });
  await (await fetch(`${B}/studio/git/sync`, { method: 'POST' })).json();
  assert.strictEqual(G(bare, 'rev-list', '--count', 'main..rigkit-studio/main'), '2');
  assert.strictEqual(seen.prs.length, 1);

  // 2. Verify on GitHub: dispatched on the draft branch; the report artifact comes back.
  r = await fetch(`${B}/studio/git/verify`, { method: 'POST' });
  assert.ok(r.ok, await r.clone().text());
  assert.deepStrictEqual(seen.dispatches[0], { ref: 'rigkit-studio/main' });
  const v = await (await fetch(`${B}/studio/git/verify`)).json();
  assert.strictEqual(v.state, 'completed'); assert.strictEqual(v.report.pass, false);
  assert.strictEqual(await (await fetch(`${B}/studio/git/verify/file/sheets/cat-wave.png`)).text(), 'PNGDATA');

  // 3. Publish: the draft branch's commit and the channel, with the bearer token.
  const pub = await (await fetch(`${B}/studio/publish`)).json();
  assert.ok(pub.enabled && pub.ready && pub.channel === 'beta');
  r = await fetch(`${B}/studio/publish`, { method: 'POST', body: JSON.stringify({ channel: 'beta' }) });
  const pr = await r.json();
  assert.ok(pr.ok);
  assert.strictEqual(seen.publish[0].auth, 'Bearer pub-token-123');
  assert.strictEqual(seen.publish[0].body.commit, G(bare, 'rev-parse', 'rigkit-studio/main'));
  assert.strictEqual(seen.publish[0].body.branch, 'rigkit-studio/main'); assert.strictEqual(seen.publish[0].body.channel, 'beta');

  // 3b. Someone else pushed to the draft branch: the studio's save goes on top of it.
  otherPush('rigkit-studio/main', 'NOTES.md', 'from a reviewer\n');
  await fetch(`${B}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ tail: [22, 100] }) });
  st = await (await fetch(`${B}/studio/git/sync`, { method: 'POST' })).json();
  st = await (await fetch(`${B}/studio/git`)).json();
  assert.strictEqual(st.state, 'synced', JSON.stringify(st));
  assert.strictEqual(remoteFile('rigkit-studio/main', 'NOTES.md'), 'from a reviewer');
  assert.deepStrictEqual(JSON.parse(remoteFile('rigkit-studio/main', 'examples/cat/edits/parts.json')).pivots.tail, [22, 100]);
  assert.strictEqual(G(bare, 'rev-list', '--count', 'main..rigkit-studio/main'), '4');

  // 3c. A conflicting push: the studio's edits go to a rescue branch; nothing is overwritten.
  otherPush('rigkit-studio/main', 'examples/cat/edits/parts.json', JSON.stringify({ 'rigkit-parts': 1, parts: {}, pivots: { tail: [1, 1] } }, null, 2) + '\n');
  const theirs = G(bare, 'rev-parse', 'rigkit-studio/main');
  await fetch(`${B}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ tail: [23, 100] }) });
  await (await fetch(`${B}/studio/git/sync`, { method: 'POST' })).json();
  st = await (await fetch(`${B}/studio/git`)).json();
  assert.strictEqual(st.state, 'error'); assert.ok(st.rescue && /^rigkit-studio\/main-rescue-/.test(st.rescue.branch), JSON.stringify(st));
  assert.ok(st.error.includes(st.rescue.branch));
  assert.strictEqual(G(bare, 'rev-parse', 'rigkit-studio/main'), theirs, 'the draft branch was overwritten');
  assert.deepStrictEqual(JSON.parse(remoteFile(st.rescue.branch, 'examples/cat/edits/parts.json')).pivots.tail, [23, 100]);
  // A later save joins the same rescue branch.
  const rescue = st.rescue.branch;
  await fetch(`${B}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ tail: [24, 100] }) });
  await (await fetch(`${B}/studio/git/sync`, { method: 'POST' })).json();
  st = await (await fetch(`${B}/studio/git`)).json();
  assert.strictEqual(st.rescue.branch, rescue);
  assert.deepStrictEqual(JSON.parse(remoteFile(rescue, 'examples/cat/edits/parts.json')).pivots.tail, [24, 100]);
  assert.strictEqual(G(bare, 'branch', '--list', 'rigkit-studio/main-rescue-*').split('\n').length, 1);
  s.close();

  // 4. A real `rigkit editor --repo` (the secrets left this process's environment, so they're passed on).
  async function editor(draft, debounce) {
    const port = 18000 + Math.floor(Math.random() * 2000);
    const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'editor', '--repo', bare, '--branch', 'main', '--draft-branch', draft, '--workdir', path.join(tmp, 'wc-' + draft.replace(/\W/g, '-')), '--port', String(port)], { env: { ...process.env, GITHUB_TOKEN: TOKEN, RIGKIT_SYNC_DEBOUNCE_MS: String(debounce) }, stdio: ['ignore', 'pipe', 'pipe'] });
    const e = { p, out: '', url: `http://127.0.0.1:${port}` };
    p.stdout.on('data', (d) => (e.out += d)); p.stderr.on('data', (d) => (e.out += d));
    e.exit = new Promise((ok) => p.on('exit', ok));
    for (let i = 0; i < 150 && !e.out.includes('Ctrl+C'); i++) await sleep(100);
    e.save = async (body) => assert.ok((await fetch(`${e.url}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify(body) })).ok);
    e.state = async () => (await (await fetch(`${e.url}/studio/git`)).json());
    return e;
  }
  const pivots = (branch) => JSON.parse(remoteFile(branch, 'examples/cat/edits/parts.json')).pivots;
  // 4a. A save, then SIGTERM before the debounce: it's pushed first.
  let e = await editor('studio/sleepy', 600000);
  await e.save({ head: [60, 50] });
  await sleep(200);
  e.p.kill('SIGTERM');
  assert.strictEqual(await e.exit, 0, e.out);
  assert.deepStrictEqual(pivots('studio/sleepy').head, [60, 50], 'the SIGTERM flush pushed the save');
  assert.ok(!e.out.includes(TOKEN), 'the token was printed');

  // 4b. SIGTERM while a sync is pushing, with a newer save waiting: both are pushed before exit.
  e = await editor('studio/busy', 100);
  fs.writeFileSync(SLOW, '');
  await e.save({ head: [61, 50] });
  for (let i = 0; i < 40 && (await e.state()).state !== 'syncing'; i++) await sleep(50);
  assert.strictEqual((await e.state()).state, 'syncing');
  await e.save({ head: [62, 50] });
  e.p.kill('SIGTERM');
  assert.strictEqual(await e.exit, 0, e.out);
  fs.rmSync(SLOW);
  assert.deepStrictEqual(pivots('studio/busy').head, [62, 50], 'the save made during a sync was lost');

  // 4c. A push that failed, then SIGTERM: the final save pushes it.
  e = await editor('studio/refused', 100);
  fs.writeFileSync(REJECT, '');
  await e.save({ head: [63, 50] });
  for (let i = 0; i < 80 && (await e.state()).state !== 'error'; i++) await sleep(100);
  assert.strictEqual((await e.state()).state, 'error');
  fs.rmSync(REJECT);
  e.p.kill('SIGTERM');
  assert.strictEqual(await e.exit, 0, e.out);
  assert.deepStrictEqual(pivots('studio/refused').head, [63, 50], 'the edit behind a failed push was lost');
  assert.ok(!e.out.includes(TOKEN), 'the token was printed');

  // 5. The token left the environment (children don't inherit it); a failing push names no token.
  assert.strictEqual(process.env.GITHUB_TOKEN, undefined);
  assert.strictEqual(process.env.RIGKIT_PUBLISH_TOKEN, undefined);
  const bad = GS.syncer({ dir: wc.dir, base: 'main', draft: 'rigkit-studio/main', repo: 'https://github.com/o/does-not-exist-' + TOKEN, log: quiet });
  assert.ok(!GS.redact(`x ${TOKEN} y AUTHORIZATION: basic abc`).includes(TOKEN));
  assert.ok(bad);

  api.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('git working copy, verify on GitHub, publish: ok');
  process.exit(0);
})().catch((e) => { console.error(e); api.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
