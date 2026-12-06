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
  assert.ok(G(bare, 'show', '--name-only', '--format=%s', 'rigkit-studio/main').includes('examples/cat/edits/pivots.json'));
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
  s.close();

  // 4. A real `rigkit editor --repo`: a save, then SIGTERM before the debounce: it's pushed first.
  const port = 18000 + Math.floor(Math.random() * 2000);
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'editor', '--repo', bare, '--branch', 'main', '--draft-branch', 'studio/sleepy', '--workdir', path.join(tmp, 'wc2'), '--port', String(port)], { env: { ...process.env, RIGKIT_SYNC_DEBOUNCE_MS: '600000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 100 && !out.includes('Ctrl+C'); i++) await sleep(100);
  r = await fetch(`http://127.0.0.1:${port}/studio/cat/edits/pivots`, { method: 'POST', body: JSON.stringify({ head: [60, 50] }) });
  assert.ok(r.ok);
  await sleep(200);
  p.kill('SIGTERM');
  const code = await new Promise((ok) => p.on('exit', ok));
  assert.strictEqual(code, 0, out);
  assert.ok(G(bare, 'show', '--name-only', '--format=%s', 'studio/sleepy').includes('examples/cat/edits/pivots.json'), 'the SIGTERM flush pushed the save');
  assert.ok(!out.includes(TOKEN), 'the token was printed');

  // 5. A failing push names no token.
  process.env.GITHUB_TOKEN = TOKEN;
  const bad = GS.syncer({ dir: wc.dir, base: 'main', draft: 'rigkit-studio/main', repo: 'https://github.com/o/does-not-exist-' + TOKEN, log: quiet });
  assert.ok(!GS.redact(`x ${TOKEN} y AUTHORIZATION: basic abc`).includes(TOKEN));
  assert.ok(bad);

  api.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('git working copy, verify on GitHub, publish: ok');
  process.exit(0);
})().catch((e) => { console.error(e); api.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
