// The desktop app's decisions (desktop/lib.js), without Electron: what a path
// opens, version checks (a project's own newer rigkit, a project file saved by
// a newer rigkit), the update plan and the menu's shape; and the home server
// starting the studios with the extra environment the app gives them.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-desktop-'));
process.env.RIGKIT_CONFIG_DIR = path.join(tmp, 'cfg');
const L = require(path.join(ROOT, 'desktop', 'lib'));
const H = require(path.join(ROOT, 'js', 'lib', 'home'));
const B = require(path.join(ROOT, 'js', 'lib', 'barare'));

// Paths: a project folder, its project file, a file deep inside; not a project.
const proj = path.join(tmp, 'proj');
fs.mkdirSync(path.join(proj, 'characters', 'pip', 'edits'), { recursive: true });
const p = B.open(path.join(proj, 'pip.barare'), { create: true }); p.close();
fs.writeFileSync(path.join(proj, 'characters', 'pip', 'edits', 'poses.json'), '{}');
assert.strictEqual(L.projectDir(proj, H), proj);
assert.strictEqual(L.projectDir(path.join(proj, 'pip.barare'), H), proj);
assert.strictEqual(L.projectDir(path.join(proj, 'characters', 'pip', 'edits', 'poses.json'), H), proj);
assert.strictEqual(L.projectDir(tmp, H), null);
assert.strictEqual(L.projectDir(path.join(tmp, 'nope'), H), null);

// Versions.
assert.strictEqual(L.cmpVersion('0.21.0', '0.22.1'), -1);
assert.strictEqual(L.cmpVersion('1.0.0', '0.99.9'), 1);
assert.strictEqual(L.cmpVersion('0.21.0-beta', '0.21'), 0);
const app = require(path.join(ROOT, 'package.json')).version;
assert.deepStrictEqual(L.versionCheck(proj), { runs: 'app', app });
// A project file saved by a newer rigkit: blocked, with words to say why.
{ const q = B.open(path.join(proj, 'pip.barare')); q.meta('format', B.FORMAT + 1); q.close(); }
const v = L.versionCheck(proj);
assert.ok(v.blocked && v.newer && /newer rigkit/.test(v.blocked) && !/\.barare|JSON/i.test(v.blocked.replace('pip.barare', '')), JSON.stringify(v));
{ const q = require(path.join(ROOT, 'js', 'lib', 'state')).sqlite(); const d = new q(path.join(proj, 'pip.barare')); d.prepare("UPDATE meta SET value = ? WHERE key = 'format'").run(JSON.stringify(B.FORMAT)); d.close(); }
// A project with its own rigkit runs it; a newer one is said, not blocked.
const own = path.join(proj, 'node_modules', 'rigkit');
fs.mkdirSync(path.join(own, 'bin'), { recursive: true });
fs.writeFileSync(path.join(own, 'bin', 'rigkit.js'), '');
fs.writeFileSync(path.join(own, 'package.json'), JSON.stringify({ version: '99.0.0' }));
const v2 = L.versionCheck(proj);
assert.deepStrictEqual(v2, { runs: 'project', app, project: '99.0.0', newer: true });
assert.strictEqual(H.rigkitFor(proj), path.join(own, 'bin', 'rigkit.js'));
fs.writeFileSync(path.join(own, 'package.json'), JSON.stringify({ version: app }));
assert.ok(!L.versionCheck(proj).newer);

// Opened from Finder: the person's shell says where their tools are.
{
  const say = (stdout) => ({ env: { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin' }, platform: 'darwin', run: () => ({ stdout }) });
  assert.strictEqual(L.shellPath(say('hello from .zshrc\n__PATH__/opt/homebrew/bin:/usr/bin__END__')), '/opt/homebrew/bin:/usr/bin:/bin');
  assert.strictEqual(L.shellPath(say('')), null);
  assert.strictEqual(L.shellPath({ ...say(''), platform: 'win32' }), null);
}
// The packaged app carries what rigkit needs, opens project files, and isn't set to publish or sign with an account.
{
  const pk = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop', 'package.json'), 'utf8')), b = pk.build, root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const inside = b.extraResources[0].filter;
  for (const f of root.files.filter((x) => !x.startsWith('desktop/'))) assert.ok(inside.includes(f) || inside.includes(`${f}/**`), `${f} is in the app`);
  assert.strictEqual(b.fileAssociations[0].ext, 'barare');
  assert.strictEqual(b.mac.identity, '-'); assert.ok(!b.publish);
  for (const f of ['main.js', 'lib.js', 'preload.js']) assert.ok(b.files.includes(f));
}

// Updating: a git checkout pulls; anything else gets words.
assert.strictEqual(L.updatePlan(ROOT).how, fs.existsSync(path.join(ROOT, '.git')) ? 'git' : 'manual');
assert.strictEqual(L.updatePlan(tmp).how, 'manual');

// The menu: recent projects, the actions main.js handles, platform menus.
const mac = L.menuTemplate({ mac: true, recent: [{ id: 'a1', name: 'Pip', path: proj }] });
const all = []; const walk = (items) => items.forEach((it) => { all.push(it); if (it.submenu) walk(it.submenu); }); walk(mac);
const actions = new Set(all.filter((x) => x.action).map((x) => x.action));
for (const a of ['new', 'open', 'recent', 'home', 'window', 'update', 'docs']) assert.ok(actions.has(a), a);
assert.ok(all.some((x) => x.action === 'recent' && x.label === 'Pip' && x.id === 'a1'));
const main = fs.readFileSync(path.join(ROOT, 'desktop', 'main.js'), 'utf8');
for (const a of actions) assert.ok(main.includes(`case '${a}'`), `main.js handles ${a}`);
assert.strictEqual(mac[0].label, 'rigkit');
const win = L.menuTemplate({ mac: false, recent: [] });
assert.ok(win[0].label === 'File' && JSON.stringify(win).includes('No projects yet'));
// The app never runs its own windows as Node: only the studios it starts.
assert.ok(!/process\.env\.ELECTRON_RUN_AS_NODE\s*=/.test(main), 'ELECTRON_RUN_AS_NODE only for the studios');
assert.ok(/nodeEnv: \{ ELECTRON_RUN_AS_NODE: '1' \}/.test(main));

// The home server passes nodeEnv to the studios it starts.
const homeSrc = fs.readFileSync(path.join(ROOT, 'js', 'lib', 'home.js'), 'utf8');
assert.ok(/\.\.\.nodeEnv, RIGKIT_HOME_URL/.test(homeSrc) && /encoding: 'utf8', env: \{ \.\.\.process\.env, \.\.\.nodeEnv \}/.test(homeSrc));

H.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('desktop: ok');
