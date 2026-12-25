// Working on a project kept as one file (.barare): commands and the agent's
// server work on its working copy (.rigkit/work) and save back into the file;
// paths to rigkit's code are kept neutral; clashes keep your version as .mine.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');
const B = require(path.join(ROOT, 'js/lib/barare'));
const WC = require(path.join(ROOT, 'js/lib/workcopy'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-work-'));
const withKit = (d) => { fs.mkdirSync(path.join(d, 'node_modules'), { recursive: true }); fs.symlinkSync(ROOT, path.join(d, 'node_modules', 'rigkit'), 'dir'); };
const rk = (cwd, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  // A fresh project, moved into one file.
  const old = path.join(tmp, 'old');
  fs.mkdirSync(old); withKit(old);
  rk(old, 'init', 'pip');
  execFileSync('python3', [path.join(old, 'characters/pip/draw.py')], { cwd: path.join(old, 'characters/pip'), stdio: 'ignore' });
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(proj); withKit(proj);
  const file = path.join(proj, 'pip.barare');
  assert.match(rk(old, 'migrate', '--out', file), /matches the folder file for file/);

  // Paths to rigkit's code are neutral inside, and point at this rigkit in the copy.
  const p = B.open(file);
  const cfg = p.get('rigkit.config.js', { as: 'text' }).data, draw = p.get('characters/pip/draw.py', { as: 'text' }).data;
  assert.ok(!cfg.includes(ROOT) && /rigkit:js\/presets\//.test(cfg), cfg);
  assert.ok(/'rigkit:python'/.test(draw), 'draw.py names rigkit:python');
  p.close();

  // 1. A command in the folder works on the copy and saves back.
  assert.match(rk(proj, 'anim', 'pip', 'states'), /idle/);
  const work = WC.workOf(file);
  assert.ok(fs.readFileSync(path.join(work, 'characters/pip/draw.py'), 'utf8').includes(path.join(WC.KIT, 'python').split(path.sep).join('/')), 'the copy points at this rigkit');
  rk(proj, 'anim', 'pip', 'key', 'idle', 'head', '--at', '10', '--rot', '7');
  let q = B.open(file);
  assert.strictEqual(q.history('characters/pip/edits/poses.json')[0].by, 'cli');
  q.close();
  rk(proj, 'build', 'pip');
  assert.ok(fs.existsSync(path.join(proj, 'rigkit-build', 'pip.rigkit.js')), 'builds land in the project folder');
  assert.ok(!B.open(file).list().some((e) => e.path.startsWith('rigkit-build/')), 'builds stay out of the project file');
  B.open(file).close();

  // 2. Changes made in the file come out; files removed from the copy are removed from it.
  q = B.open(file);
  q.put('characters/pip/behavior.json', { start: 'idle' }, { base: 0, by: 'test' });
  let r = WC.sync(file, { by: 'test' });
  assert.ok(r.written.includes('characters/pip/behavior.json'));
  fs.rmSync(path.join(work, 'characters/pip/behavior.json'));
  r = WC.sync(file, { by: 'test' });
  assert.deepStrictEqual(r.removed, ['characters/pip/behavior.json']);
  assert.strictEqual(q.get('characters/pip/behavior.json'), null);

  // 3. A clash: the same setting changed in the file and in the copy. The file wins; yours is kept as .mine.
  const P = 'characters/pip/edits/poses.json';
  const cur = q.get(P);
  const theirs = JSON.parse(JSON.stringify(cur.data)); theirs.idle.frames = 111;
  q.put(P, theirs, { base: cur.rev, by: 'studio' });
  const mine = JSON.parse(JSON.stringify(cur.data)); mine.idle.frames = 222;
  fs.writeFileSync(path.join(work, P), JSON.stringify(mine, null, 2));
  r = WC.sync(file, { by: 'cli' });
  assert.strictEqual(r.clashes.length, 1, JSON.stringify(r));
  assert.match(r.clashes[0].message, /idle\.frames/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(work, P), 'utf8')).idle.frames, 111);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(work, P) + '.mine', 'utf8')).idle.frames, 222);
  fs.rmSync(path.join(work, P) + '.mine');
  // Different settings changed on both sides: both kept.
  const c2 = q.get(P);
  const t2 = JSON.parse(JSON.stringify(c2.data)); t2.idle.loop = false; q.put(P, t2, { base: c2.rev, by: 'studio' });
  const m2 = JSON.parse(JSON.stringify(c2.data)); m2.idle.frames = 120; fs.writeFileSync(path.join(work, P), JSON.stringify(m2, null, 2));
  r = WC.sync(file, { by: 'cli' });
  assert.deepStrictEqual(r.merged, [P]);
  const both = JSON.parse(fs.readFileSync(path.join(work, P), 'utf8')).idle;
  assert.ok(both.loop === false && both.frames === 120, JSON.stringify(both));
  q.close();

  // 4. The agent's server saves what its tools change.
  const m = spawn(process.execPath, [BIN, 'mcp', proj], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', id = 0; const waiting = new Map();
  m.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } } });
  const req = (method, params) => new Promise((ok) => { const k = ++id; waiting.set(k, ok); m.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: k, method, params }) + '\n'); });
  await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Test Agent', version: '1' } });
  const res = await req('tools/call', { name: 'rigkit_anim', arguments: { character: 'pip', args: ['key', 'idle', 'head', '--at', '20', '--rot', '-4'] } });
  assert.ok(!res.result.isError, JSON.stringify(res.result));
  await sleep(2500);
  q = B.open(file);
  assert.strictEqual(q.history(P)[0].by, 'agent', JSON.stringify(q.history(P).slice(0, 2)));
  q.close();
  // Wait for the server to be gone: it may still be writing its working copy.
  await new Promise((ok) => { if (m.exitCode !== null || m.signalCode) return ok(); m.once('exit', ok); m.kill(); });

  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log('workcopy: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
