// The desktop app's decisions, kept apart from Electron so they can be tested
// with plain Node: what a path the app is asked to open means, whether a
// project needs a newer rigkit than the app's, and the app menu's shape.
'use strict';
const fs = require('fs');
const path = require('path');

// rigkit itself: beside this folder when the app runs from rigkit's source, or
// inside the packaged app (Contents/Resources/rigkit).
const KIT = (() => {
  const inside = process.resourcesPath && path.join(process.resourcesPath, 'rigkit');
  if (inside && fs.existsSync(path.join(inside, 'bin', 'rigkit.js'))) return inside;
  return path.join(__dirname, '..');
})();
const packaged = KIT !== path.join(__dirname, '..');

// Opened from Finder or the Dock, an app gets only the system's own PATH, so
// ffmpeg, python3, npm or an agent installed with Homebrew or npm wouldn't be
// found. The person's shell knows the full one; null when it can't say.
function shellPath({ env = process.env, platform = process.platform, run = require('child_process').spawnSync } = {}) {
  if (platform === 'win32') return null;
  const sh = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  const r = run(sh, ['-ilc', 'printf "\\n__PATH__%s__END__" "$PATH"'], { encoding: 'utf8', timeout: 5000, env: { ...env, TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'ignore'] });
  const m = /__PATH__([\s\S]*?)__END__/.exec((r && r.stdout) || '');
  if (!m || !m[1].includes('/')) return null;
  return [...new Set([...m[1].split(':'), ...String(env.PATH || '').split(':')].filter(Boolean))].join(':');
}

// A folder, a project file or a file inside a project -> the project folder, or null.
function projectDir(p, home) {
  if (!p) return null;
  let d = path.resolve(String(p));
  if (!fs.existsSync(d)) return null;
  if (fs.statSync(d).isFile()) d = path.dirname(d);
  for (let i = 0; i < 6 && d && d !== path.dirname(d); i++, d = path.dirname(d)) if (home.kindOf(d)) return d;
  return null;
}

// "0.21.0" vs "0.22.1" -> -1, 0, 1 (numbers only; anything after - is ignored).
function cmpVersion(a, b) {
  const pa = String(a || '0').split('-')[0].split('.').map(Number), pb = String(b || '0').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x < y ? -1 : 1; }
  return 0;
}
const versionAt = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version; } catch (e) { return null; } };

// What opening a project with this app means for versions:
// {runs: 'project'|'app', app, project?, newer?: true, blocked?: message}.
// A project with its own rigkit runs that one (newer: the app is behind it, so
// offer to update). A project without one runs the app's; a project file saved
// by a newer rigkit than the app's can't be opened until the app is updated.
function versionCheck(dir, { kit = KIT } = {}) {
  const app = versionAt(kit);
  const own = path.join(dir, 'node_modules', 'rigkit');
  if (fs.existsSync(path.join(own, 'bin', 'rigkit.js'))) {
    const project = versionAt(own);
    return { runs: 'project', app, project, ...(cmpVersion(project, app) > 0 ? { newer: true } : {}) };
  }
  const B = require(path.join(kit, 'js', 'lib', 'barare'));
  for (const f of fs.readdirSync(dir).filter((x) => /\.barare$/i.test(x))) {
    let fmt = null;
    try { const DB = require(path.join(kit, 'js', 'lib', 'state')).sqlite(); const db = new DB(path.join(dir, f), { readOnly: true }); const r = db.prepare("SELECT value FROM meta WHERE key = 'format'").get(); db.close(); fmt = r ? Number(JSON.parse(r.value)) : null; } catch (e) { /* not readable here: the studio says why */ }
    if (fmt && fmt > B.FORMAT) return { runs: 'app', app, newer: true, blocked: `${f} was saved by a newer rigkit (project format ${fmt}; this app reads up to ${B.FORMAT}). Update the app to open it.` };
  }
  return { runs: 'app', app };
}

// How the app updates itself: a git checkout pulls and reinstalls; otherwise the command to run.
function updatePlan(kit = KIT) {
  if (fs.existsSync(path.join(kit, '.git'))) return { how: 'git', steps: [['git', ['pull', '--ff-only']], ['npm', ['install', '--no-audit', '--no-fund']]], cwd: kit };
  if (packaged && kit === KIT) return { how: 'manual', text: 'This app carries its own rigkit. To update it, get the newest rigkit and build the app again with rigkit app --package, then replace this app with the new one.' };
  return { how: 'manual', text: 'Install the newest rigkit (npm install -g github:farhadi-erfan/rigkit), then open the app again.' };
}

// The app menu: plain data, turned into Electron's menu in main.js. Actions are names.
function menuTemplate({ mac, recent = [] }) {
  const file = { label: 'File', submenu: [
    { label: 'New Project\u2026', accelerator: 'CmdOrCtrl+N', action: 'new' },
    { label: 'Open\u2026', accelerator: 'CmdOrCtrl+O', action: 'open' },
    { label: 'Open Recent', submenu: recent.length ? recent.slice(0, 10).map((p) => ({ label: p.name || path.basename(p.path), action: 'recent', id: p.id })) : [{ label: 'No projects yet', enabled: false }] },
    { type: 'separator' },
    { label: 'Your Projects', accelerator: 'CmdOrCtrl+Shift+H', action: 'home' },
    { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', action: 'window' },
    { type: 'separator' },
    { role: mac ? 'close' : 'quit' },
  ] };
  return [
    ...(mac ? [{ label: 'rigkit', submenu: [{ role: 'about' }, { label: 'Check for Updates\u2026', action: 'update' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    file,
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [...(mac ? [] : [{ label: 'Check for Updates\u2026', action: 'update' }]), { label: 'rigkit on GitHub', action: 'docs' }] },
  ];
}

module.exports = { KIT, packaged, shellPath, projectDir, cmpVersion, versionCheck, updatePlan, menuTemplate };
