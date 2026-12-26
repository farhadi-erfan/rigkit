// rigkit as a desktop app: the home page (your projects) in a window, each
// project's studio opened with the project's own rigkit when it has one
// (js/lib/home.js), native Open dialogs, a menu with recent projects, project
// files opened from Finder or the command line, and an update offer when a
// project needs a newer rigkit than the app's.
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } = require('electron');
const L = require('./lib');

const home = require(path.join(L.KIT, 'js', 'lib', 'home'));

const mac = process.platform === 'darwin';
let base = null; // the home server's address, once it listens
let server = null;
const pending = []; // paths asked for before the app was ready
const smoke = (() => { const i = process.argv.indexOf('--smoke'); return i >= 0 ? process.argv[i + 1] : null; })();

if (!smoke && !app.requestSingleInstanceLock()) app.quit();

function focused() { return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null; }

function newWindow(url = base + '/') {
  const w = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 600, title: 'rigkit', show: !smoke,
    // The window's first paint, before the page draws: the studio's own --bg
    // (editor/theme.css) for the system's light or dark setting.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161312' : '#f7f5f4',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  // Pages from the home server stay in the app; anything else opens in the browser.
  const inside = (u) => u.startsWith(base + '/');
  w.webContents.setWindowOpenHandler(({ url: u }) => { if (inside(u)) { newWindow(u); } else shell.openExternal(u); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, u) => {
    if (!inside(u)) { e.preventDefault(); shell.openExternal(u); return; }
    const m = /\/p\/([0-9a-f]{10})\/?$/.exec(new URL(u).pathname);
    if (m && !checkVersions(m[1], w)) e.preventDefault();
  });
  w.webContents.on('page-title-updated', () => refreshMenu());
  w.loadURL(url);
  return w;
}

// Before a project opens: a project file saved by a newer rigkit stops here;
// a project whose own rigkit is newer than the app's opens, with an offer to update.
function checkVersions(id, w) {
  const p = home.get(id);
  if (!p) return true;
  let v; try { v = L.versionCheck(p.path); } catch (e) { return true; }
  if (v.blocked) {
    dialog.showMessageBox(w, { type: 'warning', message: 'This project needs a newer rigkit', detail: v.blocked, buttons: ['Update the app', 'Cancel'], defaultId: 0, cancelId: 1 })
      .then(({ response }) => { if (response === 0) update(w); });
    return false;
  }
  if (v.newer && v.runs === 'project') {
    dialog.showMessageBox(w, { type: 'info', message: `${p.name || path.basename(p.path)} uses a newer rigkit (${v.project}) than this app (${v.app})`, detail: 'The project opens with its own rigkit, so it works as its command line and agents expect. Update the app to keep them in step everywhere.', buttons: ['OK', 'Update the app'], defaultId: 0, cancelId: 0 })
      .then(({ response }) => { if (response === 1) update(w); });
  }
  return true;
}

function openProjectAt(p, w = focused()) {
  const dir = L.projectDir(p, home);
  if (!dir) { dialog.showMessageBox(w, { type: 'warning', message: 'That isn\u2019t a rigkit project', detail: `${p} has no project file or rigkit settings. Use New Project to start one.` }); return; }
  if (home.kindOf(dir) === 'files') { dialog.showMessageBox(w, { type: 'warning', message: 'Several project files in one folder', detail: `${dir} has more than one project file: keep one project per folder to open it here.` }); return; }
  const id = home.record(dir);
  if (!checkVersions(id, w)) return;
  const url = `${base}/p/${id}/`;
  if (w) w.loadURL(url); else newWindow(url);
  refreshMenu();
}

async function pickProject(w = focused()) {
  const r = await dialog.showOpenDialog(w, { title: 'Open a project', buttonLabel: 'Open', properties: ['openDirectory', 'openFile'], filters: [{ name: 'rigkit projects', extensions: ['barare'] }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
}

function update(w = focused()) {
  const plan = L.updatePlan();
  if (plan.how === 'manual') return dialog.showMessageBox(w, { type: 'info', message: 'Updating rigkit', detail: plan.text });
  dialog.showMessageBox(w, { type: 'question', message: 'Update the app\u2019s rigkit?', detail: `Gets the newest rigkit into ${plan.cwd} and opens the app again. Projects with their own rigkit keep theirs.`, buttons: ['Update', 'Cancel'], defaultId: 0, cancelId: 1 }).then(async ({ response }) => {
    if (response !== 0) return;
    const run = (cmd, args) => new Promise((ok, no) => { const c = spawn(cmd, args, { cwd: plan.cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }); let err = ''; c.stderr.on('data', (d) => { err += d; }); c.on('error', no); c.on('exit', (code) => (code === 0 ? ok() : no(new Error(err.trim().split('\n').pop() || `${cmd} stopped`)))); });
    try { for (const [cmd, args] of plan.steps) await run(cmd, args); }
    catch (e) { return dialog.showMessageBox(w, { type: 'error', message: 'Updating didn\u2019t work', detail: e.message }); }
    app.relaunch(); app.quit();
  });
}

function act(item) {
  const w = focused();
  switch (item.action) {
    case 'new': if (w) { w.loadURL(base + '/#new'); } else newWindow(base + '/#new'); break;
    case 'open': pickProject(w).then((p) => p && openProjectAt(p, w)); break;
    case 'recent': { const p = home.get(item.id); if (p) openProjectAt(p.path, w); break; }
    case 'home': if (w) w.loadURL(base + '/'); else newWindow(); break;
    case 'window': newWindow(); break;
    case 'update': update(w); break;
    case 'docs': shell.openExternal('https://github.com/farhadi-erfan/rigkit#readme'); break;
  }
}
function build(items) { return items.map((it) => { const o = { ...it }; delete o.action; delete o.id; if (it.submenu) o.submenu = build(it.submenu); if (it.action) o.click = () => act(it); return o; }); }
function refreshMenu() { let recent = []; try { recent = home.list(); } catch (e) { /* no list yet */ } Menu.setApplicationMenu(Menu.buildFromTemplate(build(L.menuTemplate({ mac, recent })))); if (mac) app.addRecentDocument && recent.slice(0, 5).forEach((p) => app.addRecentDocument(p.path)); }

ipcMain.handle('pick-project', async (e) => { const p = await pickProject(BrowserWindow.fromWebContents(e.sender)); if (!p) return null; const d = L.projectDir(p, home); return d || p; });
ipcMain.handle('pick-folder', async (e, start) => { const from = start && String(start).replace(/^~(?=$|\/)/, app.getPath('home')); const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'Choose a folder', defaultPath: from || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; });

// A project file from Finder (double-click, drag on the Dock icon), or a path on the command line.
app.on('open-file', (e, p) => { e.preventDefault(); if (base) openProjectAt(p); else pending.push(p); });
app.on('second-instance', (e, argv) => { const p = argv.slice(1).find((a) => !a.startsWith('-') && a !== '.' && require('fs').existsSync(a)); const w = focused(); if (w) { if (w.isMinimized()) w.restore(); w.focus(); } if (p) openProjectAt(p); });

app.whenReady().then(() => {
  if (L.packaged) { const p = L.shellPath(); if (p) process.env.PATH = p; process.env.PYTHONDONTWRITEBYTECODE = '1'; } // (nothing is written inside the app)
  // The studios run as child processes: Electron's own binary, run as Node.
  server = home.serveHome({ port: 0, host: '127.0.0.1', log: () => {}, nodeEnv: { ELECTRON_RUN_AS_NODE: '1' } });
  server.on('listening', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    refreshMenu();
    const argPath = process.argv.slice(1).find((a, i, all) => !a.startsWith('-') && all[i - 1] !== '--smoke' && a !== '.' && a !== __dirname && require('fs').existsSync(a) && !a.endsWith('main.js'));
    const first = pending.shift() || argPath;
    const w = newWindow();
    if (first) w.webContents.once('did-finish-load', () => openProjectAt(first, w));
    for (const p of pending.splice(0)) openProjectAt(p);
    if (smoke) w.webContents.once('did-finish-load', () => setTimeout(async () => {
      const img = await w.webContents.capturePage();
      require('fs').writeFileSync(smoke, img.toPNG());
      console.log(`smoke: ${w.webContents.getTitle()} ${w.webContents.getURL()}`);
      app.quit();
    }, first ? 6000 : 1500));
  });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length && base) newWindow(); });
});
app.on('window-all-closed', () => { if (!mac || smoke) app.quit(); });
app.on('before-quit', () => { if (server) server.stopAll(); });
