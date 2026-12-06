// A hosted studio's working copy finds rigkit: dev dependencies are installed
// even in production mode (NODE_ENV=production, npm's omit=dev), and a project
// without rigkit installed gets the running one linked in. npm gets no
// secrets. A config that doesn't load says why, and the server stays up.
// Offline: the project's rigkit is a local folder (a file: dependency).
//   node test/clone-deps.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const KIT_VERSION = require('../package.json').version;
const G = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-deps-'));
// A stand-in rigkit, another version, whose presets are the real ones.
const fake = path.join(tmp, 'fake-rigkit');
fs.mkdirSync(path.join(fake, 'presets'), { recursive: true });
fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'rigkit', version: '0.0.1-test', main: 'index.js', exports: { '.': './index.js', './presets/biped': './presets/biped.js' } }));
fs.writeFileSync(path.join(fake, 'index.js'), 'module.exports = {};\n');
fs.writeFileSync(path.join(fake, 'presets', 'biped.js'), `module.exports = require(${JSON.stringify(path.join(ROOT, 'js', 'presets', 'biped'))});\n`);
const CONFIG = "const biped = require('rigkit/presets/biped');\nmodule.exports = { ...biped, characters: [] };\n";

// A project in a bare repository (its main branch): files -> the remote's path.
function project(name, files) {
  const src = path.join(tmp, name), bare = path.join(tmp, name + '.git');
  fs.mkdirSync(src);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(src, f), text);
  if (files['package.json']) execFileSync(npm, ['install', '--package-lock-only', '--offline', '--no-audit', '--no-fund'], { cwd: src, stdio: 'ignore' });
  G(tmp, 'init', '--quiet', '--bare', bare);
  G(src, 'init', '--quiet', '-b', 'main'); G(src, 'add', '-A');
  G(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'project');
  G(src, 'remote', 'add', 'origin', bare); G(src, 'push', '--quiet', 'origin', 'main');
  return bare;
}

(async () => {
  // Production mode, the way a host sets it, and secrets npm mustn't see.
  Object.assign(process.env, { NODE_ENV: 'production', NPM_CONFIG_OMIT: 'dev', OPENAI_API_KEY: 'sk-test-secret', RIGKIT_PUBLISH_TOKEN: 'pub-secret', RIGKIT_ACCESS_TOKEN: 'acc-secret', NPM_TOKEN: 'npm-ok' });
  const GS = require('../js/lib/gitsync');
  const C = require('../js/lib/config');

  // 0. npm gets no secrets, but keeps a registry's token.
  const env = GS.npmEnv();
  for (const k of ['OPENAI_API_KEY', 'RIGKIT_PUBLISH_TOKEN', 'RIGKIT_ACCESS_TOKEN', 'GITHUB_TOKEN']) assert.ok(!(k in env), k);
  assert.strictEqual(env.NPM_TOKEN, 'npm-ok'); assert.strictEqual(env.NODE_ENV, 'production');

  // 1. rigkit only in devDependencies, NODE_ENV=production: it's installed anyway.
  const pkg = JSON.stringify({ name: 'pet', private: true, dependencies: {}, devDependencies: { rigkit: `file:${fake}` } });
  const bare = project('pet', { 'package.json': pkg, 'rigkit.config.js': CONFIG });
  // (What went wrong before: a plain npm ci in production mode leaves rigkit out.)
  const plain = path.join(tmp, 'plain');
  G(tmp, 'clone', '--quiet', bare, plain);
  spawnSync(npm, ['ci', '--no-audit', '--no-fund'], { cwd: plain, stdio: 'ignore' });
  assert.ok(!fs.existsSync(path.join(plain, 'node_modules', 'rigkit')), 'plain npm ci in production mode should leave rigkit out (else this test proves nothing)');
  let logs = [];
  let wc = GS.clone({ repo: bare, base: 'main', workdir: path.join(tmp, 'wc1'), log: (m) => logs.push(m) });
  assert.ok(logs.includes('rigkit: npm ci --include=dev'), logs.join('\n'));
  assert.ok(!GS.npmEnv().OPENAI_API_KEY);
  const got = GS.rigkitFrom(wc.dir);
  assert.ok(got && got.version === '0.0.1-test', JSON.stringify(got));
  assert.ok(!fs.lstatSync(path.join(wc.dir, 'node_modules', 'rigkit')).isSymbolicLink() || fs.realpathSync(path.join(wc.dir, 'node_modules', 'rigkit')) === fs.realpathSync(fake), 'the project\'s own rigkit, not a link to this one');
  // Another version than the studio's: one warning.
  assert.strictEqual(logs.filter((l) => /the project uses rigkit 0\.0\.1-test and this studio is/.test(l)).length, 1, logs.join('\n'));
  assert.ok(C.load(path.join(wc.dir, 'rigkit.config.js')).states, 'the config loads');

  // 2. rigkit not listed at all (no package.json): the running rigkit is linked in, and the log says so.
  const bare2 = project('bare-pet', { 'rigkit.config.js': CONFIG });
  logs = [];
  wc = GS.clone({ repo: bare2, base: 'main', workdir: path.join(tmp, 'wc2'), log: (m) => logs.push(m) });
  const link = path.join(wc.dir, 'node_modules', 'rigkit');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.strictEqual(fs.realpathSync(link), fs.realpathSync(ROOT));
  assert.ok(logs.some((l) => /no rigkit installed .* using this rigkit .*linked at node_modules\/rigkit/.test(l)), logs.join('\n'));
  const linked = GS.rigkitFrom(wc.dir);
  assert.deepStrictEqual([fs.realpathSync(linked.root), linked.version], [fs.realpathSync(ROOT), KIT_VERSION]);
  assert.ok(C.load(path.join(wc.dir, 'rigkit.config.js')).states, 'the config loads');
  assert.ok(G(wc.dir, 'status', '--porcelain') === '', 'node_modules stays out of commits');
  // Reused: nothing to do, no second link message.
  logs = [];
  GS.clone({ repo: bare2, base: 'main', workdir: path.join(tmp, 'wc2'), log: (m) => logs.push(m) });
  assert.ok(!logs.some((l) => /linked/.test(l)), logs.join('\n'));

  // 2b. Parts are git-ignored: a fresh clone draws the missing ones, and what
  // draw.py rewrites that Git tracks (its rig.json) is put back. A draw.py that
  // fails is logged, not fatal; one that already has parts isn't run.
  const DRAW = "import os, sys\nd = os.path.dirname(os.path.abspath(__file__))\nos.makedirs(os.path.join(d, 'parts'), exist_ok=True)\nopen(os.path.join(d, 'parts', 'layout.json'), 'w').write('{}')\nopen(os.path.join(d, 'pet.rig.json'), 'w').write('{\"redrawn\": true}')\n";
  const bare3 = project('drawn', { 'rigkit.config.js': CONFIG, '.gitignore': 'parts/\n' });
  const seed = path.join(tmp, 'drawn-seed');
  G(tmp, 'clone', '--quiet', '-b', 'main', bare3, seed);
  for (const [d, py] of [['cat', DRAW], ['broken', 'import shapely_nope\n'], ['done', 'raise SystemExit(3)\n']]) {
    fs.mkdirSync(path.join(seed, 'characters', d), { recursive: true });
    fs.writeFileSync(path.join(seed, 'characters', d, 'draw.py'), py);
    fs.writeFileSync(path.join(seed, 'characters', d, 'pet.rig.json'), '{"committed": true}');
  }
  G(seed, 'add', '-A'); G(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'characters'); G(seed, 'push', '--quiet', 'origin', 'main');
  logs = [];
  wc = GS.clone({ repo: bare3, base: 'main', workdir: path.join(tmp, 'wc3'), log: (m) => logs.push(m) });
  assert.ok(fs.existsSync(path.join(wc.dir, 'characters', 'cat', 'parts', 'layout.json')), logs.join('\n'));
  assert.strictEqual(fs.readFileSync(path.join(wc.dir, 'characters', 'cat', 'pet.rig.json'), 'utf8'), '{"committed": true}', 'the rig.json is put back');
  assert.strictEqual(G(wc.dir, 'status', '--porcelain'), '', 'a start leaves nothing to commit');
  assert.ok(logs.some((l) => /characters\/broken\/draw\.py --parts failed \(.*shapely_nope/.test(l)), logs.join('\n'));
  assert.ok(logs.some((l) => /put back as committed/.test(l)), logs.join('\n'));
  // Drawn already: not run again (done/draw.py would fail if it were).
  fs.mkdirSync(path.join(wc.dir, 'characters', 'done', 'parts'), { recursive: true });
  fs.writeFileSync(path.join(wc.dir, 'characters', 'done', 'parts', 'layout.json'), '{}');
  fs.mkdirSync(path.join(wc.dir, 'characters', 'broken', 'parts'), { recursive: true });
  fs.writeFileSync(path.join(wc.dir, 'characters', 'broken', 'parts', 'layout.json'), '{}');
  logs = [];
  GS.clone({ repo: bare3, base: 'main', workdir: path.join(tmp, 'wc3'), log: (m) => logs.push(m) });
  assert.ok(!logs.some((l) => /drawing the parts/.test(l)), logs.join('\n'));

  // 3. A config that can't load: a clear error, a 422, and the server stays up.
  const broken = path.join(tmp, 'broken');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, 'rigkit.config.js'), CONFIG);
  fs.mkdirSync(path.join(broken, 'cat')); fs.writeFileSync(path.join(broken, 'cat', 'draw.py'), '# a character\n');
  assert.throws(() => C.load(path.join(broken, 'rigkit.config.js')), (e) => e.configError && /rigkit\.config\.js didn't load: it needs rigkit\/presets\/biped, and rigkit isn't installed in .*npm install --save-dev rigkit/.test(e.message));
  fs.writeFileSync(path.join(broken, 'other.config.js'), "require('left-pad-nope');\n");
  assert.throws(() => C.requireConfig(path.join(broken, 'other.config.js')), /other\.config\.js didn't load: it needs left-pad-nope/);
  const { serve } = require('../js/lib/serve');
  const quiet = console.log, err = console.error, warn = console.warn; console.log = console.error = console.warn = () => {};
  const s = serve({ root: broken, out: '', port: 0, page: 'editor/studio.html', config: path.join(broken, 'rigkit.config.js') });
  await new Promise((ok) => s.on('listening', ok));
  const B = `http://127.0.0.1:${s.address().port}`;
  try {
    let r = await fetch(`${B}/studio/characters`);
    assert.strictEqual(r.status, 422);
    assert.ok(/rigkit isn't installed/.test(await r.text()));
    r = await fetch(`${B}/source/cat`); // loaded the config outside any catch: it took the server down
    assert.strictEqual(r.status, 422, await r.clone().text());
    r = await fetch(`${B}/health`);
    assert.strictEqual(r.status, 200, 'the server is still up');
  } finally { s.close(); console.log = quiet; console.error = err; console.warn = warn; }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('working copy dependencies: ok');
  process.exit(0);
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
