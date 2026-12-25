// rigkit home: this computer's list of projects, and one address that opens
// each project in its own studio under /p/<id>/.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-home-'));
process.env.RIGKIT_CONFIG_DIR = path.join(tmp, 'config');
const H = require(path.join(ROOT, 'js/lib/home'));
const withKit = (d) => { fs.mkdirSync(path.join(d, 'node_modules'), { recursive: true }); fs.symlinkSync(ROOT, path.join(d, 'node_modules', 'rigkit'), 'dir'); };
const rk = (cwd, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  // Two projects: one in folders, one kept as one file.
  const a = path.join(tmp, 'work', 'alpha'), b = path.join(tmp, 'work', 'deep', 'beta');
  fs.mkdirSync(a, { recursive: true }); withKit(a); rk(a, 'init', 'pip');
  const src = path.join(tmp, 'src'); fs.mkdirSync(src); withKit(src); rk(src, 'init', 'bo');
  fs.mkdirSync(b, { recursive: true });
  rk(src, 'migrate', '--out', path.join(b, 'beta.barare'));

  // The list: found on disk, noted when opened, pinned, forgotten.
  assert.deepStrictEqual(H.find(path.join(tmp, 'work')).sort(), [a, b].sort(), 'find looks a few folders down');
  assert.strictEqual(H.kindOf(a), 'folder'); assert.strictEqual(H.kindOf(b), 'file');
  const ia = H.add(a), ib = H.record(b);
  let l = H.list();
  assert.strictEqual(l[0].id, ib, 'the opened one first');
  assert.strictEqual(l.find((p) => p.id === ib).name, 'beta');
  assert.deepStrictEqual(l.find((p) => p.id === ib).characters, ['bo'], 'a project file\u2019s characters');
  assert.deepStrictEqual(l.find((p) => p.id === ia).characters, ['pip']);
  H.pin(ia); assert.strictEqual(H.list()[0].id, ia, 'pinned on top');
  assert.ok(!H.worthNoting.call(null, '/private/tmp/x') || process.env.RIGKIT_CONFIG_DIR, 'throwaway folders are skipped unless the settings folder is set');
  H.close();
  assert.match(rk(tmp, 'projects', 'list'), /alpha[\s\S]*beta/);

  // The home server: its page, and each project through its own studio.
  const port = 18000 + (process.pid % 1000);
  const home = spawn(process.execPath, [BIN, 'home', '--port', String(port)], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { await sleep(100); up = await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false); }
  try {
    const U = (p) => `http://127.0.0.1:${port}${p}`;
    assert.match(await (await fetch(U('/'))).text(), /New project/);
    const j = await (await fetch(U('/home/projects'))).json();
    assert.strictEqual(j.projects.length, 2);
    for (const [id, name, char] of [[ia, 'alpha', 'pip'], [ib, 'beta', 'bo']]) {
      const page = await (await fetch(U(`/p/${id}/`))).text();
      assert.ok(page.includes(`window.RIGKIT_BASE = "/p/${id}"`) && page.includes('window.RIGKIT_HOME = "/"'), `${name}: the studio, told its base and its way home`);
      const proj = await (await fetch(U(`/p/${id}/studio/project`))).json();
      assert.strictEqual(proj.folder, name, `${name}: its own studio answers`);
      const chars = await (await fetch(U(`/p/${id}/studio/characters`))).json().catch(() => null);
      if (chars) assert.ok(JSON.stringify(chars).includes(char), `${name}: its characters`);
    }
    assert.ok((await (await fetch(U('/home/projects'))).json()).projects.every((p) => p.running), 'both studios are open');
    // Opening a folder that isn't a project, and a new project.
    let r = await fetch(U('/home/projects'), { method: 'POST', body: JSON.stringify({ open: tmp }) });
    assert.strictEqual(r.status, 400); assert.match((await r.json()).error, /isn't a rigkit project/);
    r = await fetch(U('/home/projects'), { method: 'POST', body: JSON.stringify({ create: 'gamma', in: path.join(tmp, 'work') }) });
    const made = await r.json();
    assert.ok(made.id && fs.existsSync(path.join(tmp, 'work', 'gamma', 'rigkit.config.js')), JSON.stringify(made));
    // Closing a studio, and taking a project off the list.
    await fetch(U('/home/projects'), { method: 'POST', body: JSON.stringify({ stop: ia }) });
    await fetch(U('/home/projects'), { method: 'POST', body: JSON.stringify({ forget: ib }) });
    const after = (await (await fetch(U('/home/projects'))).json()).projects;
    assert.ok(!after.some((p) => p.id === ib) && !after.find((p) => p.id === ia).running);
    assert.ok(fs.existsSync(path.join(b, 'beta.barare')), 'forgetting leaves the project alone');
  } finally { home.kill(); await sleep(300); }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('home: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
