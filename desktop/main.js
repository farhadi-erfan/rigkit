// morshed as a desktop app: the home page (your projects) in a window, each
// project's studio opened with the project's own morshed when it has one
// (js/lib/home.js), native Open dialogs, a menu with recent projects, project
// files opened from Finder or the command line, and an update offer when a
// project needs a newer morshed than the app's.
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } = require('electron');
const L = require('./lib');
const U = require('./update');

// A downloaded morshed that doesn't load is put aside, and the app starts again on the one before it.
const home = (() => { try { return require(path.join(L.KIT, 'js', 'lib', 'home')); } catch (e) { if (L.KIT === L.OWN || !U.reject(L.KIT)) throw e; app.relaunch(); app.exit(0); return null; } })();

const mac = process.platform === 'darwin';
let base = null; // the home server's address, once it listens
let server = null;
const pending = []; // paths asked for before the app was ready
// Shown until the projects are ready: the page itself needs nothing from disk.
const WAIT = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>Morshed</title><style>
  :root { color-scheme: light dark } body { margin: 0; height: 100vh; display: grid; place-content: center; text-align: center; font: 15px/1.5 -apple-system, system-ui, sans-serif; background: light-dark(#f7f5f4, #161312); color: light-dark(#2b2523, #efe9e6) }
  p { max-width: 30em; margin: 6px auto } #more { opacity: .75 }</style><p id="say" role="status">Opening your projects…</p><p id="more"></p>`)}`;
const saying = (w, say, more) => { if (w && !w.isDestroyed()) w.webContents.executeJavaScript(`{ const s = document.getElementById('say'), m = document.getElementById('more'); if (s) s.textContent = ${JSON.stringify(say)}; if (m) m.textContent = ${JSON.stringify(more)}; }`).catch(() => {}); };
const waiting = (w) => (dir) => saying(w, `macOS is asking if Morshed may open files in ${path.basename(L.askedFor(dir))}.`, 'Choose Allow to go on. If you don\u2019t see the question, look behind your other windows.');
function refusedNote(w, dir) {
  return dialog.showMessageBox(w, { type: 'warning', message: `Morshed isn\u2019t allowed to open ${path.basename(dir)}`, detail: mac ? 'Allow it in System Settings \u2192 Privacy & Security \u2192 Files and Folders, then open the project again.' : 'Check the folder\u2019s permissions, then open the project again.' });
}
const smoke = (() => { const i = process.argv.indexOf('--smoke'); return i >= 0 ? process.argv[i + 1] : null; })();

if (!smoke && !app.requestSingleInstanceLock()) app.quit();

function focused() { return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null; }

function newWindow(url = base + '/') {
  const w = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 600, title: 'Morshed', show: !smoke,
    // The window's first paint, before the page draws: the studio's own --bg
    // (editor/theme.css) for the system's light or dark setting.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161312' : '#f7f5f4',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  // Pages from the home server stay in the app; anything else opens in the browser.
  const inside = (u) => !!base && u.startsWith(base + '/');
  w.webContents.setWindowOpenHandler(({ url: u }) => { if (inside(u)) { newWindow(u); } else shell.openExternal(u); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, u) => {
    if (!inside(u)) { e.preventDefault(); shell.openExternal(u); return; }
    const m = /\/p\/([0-9a-f]{10})\/?$/.exec(new URL(u).pathname);
    if (m && !checkVersions(m[1], w)) e.preventDefault();
  });
  // Unsaved changes hold the page. A browser asks; here nothing would be said, and the window just stays.
  w.webContents.on('will-prevent-unload', (e) => {
    if (dialog.showMessageBoxSync(w, { type: 'warning', message: 'You have unsaved changes', detail: 'They\u2019re lost if you leave this page.', buttons: ['Stay', 'Leave without saving'], defaultId: 0, cancelId: 0 }) === 1) e.preventDefault();
  });
  w.webContents.on('page-title-updated', () => refreshMenu());
  w.loadURL(url);
  return w;
}

// Before a project opens: a project file saved by a newer morshed stops here;
// a project whose own morshed is newer than the app's opens, with an offer to update.
function checkVersions(id, w) {
  const p = home.get(id);
  if (!p) return true;
  let v; try { v = L.versionCheck(p.path); } catch (e) { return true; }
  if (v.blocked) {
    dialog.showMessageBox(w, { type: 'warning', message: 'This project needs a newer Morshed', detail: v.blocked, buttons: ['Update the app', 'Cancel'], defaultId: 0, cancelId: 1 })
      .then(({ response }) => { if (response === 0) update(w, p.path); });
    return false;
  }
  if (v.newer && v.runs === 'project' && !U.skipped(v.project)) {
    dialog.showMessageBox(w, { type: 'info', message: `${p.name || path.basename(p.path)} uses a newer Morshed (${v.project}) than this app (${v.app})`, detail: 'Nothing is wrong: the project runs on its own, newer one. Updating the app brings the rest of it up to date too.', buttons: ['Update the app', 'Not now'], defaultId: 0, cancelId: 1 })
      .then(({ response }) => { if (response === 0) update(w, p.path, { asked: true }); else U.skip(v.project); });
  }
  return true;
}

async function openProjectAt(p, w = focused()) {
  const [no] = await L.askAccess([p], { waiting: waiting(w) });
  if (no) { refusedNote(w, no); return; }
  const dir = L.projectDir(p, home);
  if (!dir) { dialog.showMessageBox(w, { type: 'warning', message: 'That isn\u2019t a Morshed project', detail: `${p} has no project file or settings. Use New Project to start one.` }); return; }
  if (home.kindOf(dir) === 'files') { dialog.showMessageBox(w, { type: 'warning', message: 'Several project files in one folder', detail: `${dir} has more than one project file: keep one project per folder to open it here.` }); return; }
  const id = home.record(dir);
  if (!checkVersions(id, w)) return;
  const url = `${base}/p/${id}/`;
  if (w) w.loadURL(url); else newWindow(url);
  refreshMenu();
}

async function pickProject(w = focused()) {
  const r = await dialog.showOpenDialog(w, { title: 'Open a project', buttonLabel: 'Open', properties: ['openDirectory', 'openFile'], filters: [{ name: 'Morshed projects', extensions: ['barare'] }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
}

// The project a window shows, to open it again after an update.
function shownIn(w) { const m = w && !w.isDestroyed() && /\/p\/([0-9a-f]{10})\//.exec(w.webContents.getURL()), p = m && home.get(m[1]); return p ? p.path : null; }
// Starts the app again, on the same project.
function again(project) { app.relaunch({ args: [...process.argv.slice(1).filter((a) => a.startsWith('-')), ...(project ? [project] : [])] }); app.quit(); }

let updating = false;
// The installed app: see if there's a newer morshed, get it, start again on it.
async function updateInstalled(w, project, { asked = false, quiet = false } = {}) {
  if (updating) return 'Already updating.';
  updating = true;
  const now = L.versionCheck.appVersion();
  try {
    const next = await U.latest();
    if (U.cmpVersion(next, now) <= 0) { await dialog.showMessageBox(w, { type: 'info', message: 'Morshed is up to date', detail: `Version ${now}.` }); return; }
    if (!asked) { const { response } = await dialog.showMessageBox(w, { type: 'question', message: `Update Morshed to ${next}?`, detail: `You have ${now}. It takes a few seconds, then the app opens again where you were. Save your changes first.`, buttons: ['Update', 'Not now'], defaultId: 0, cancelId: 1 }); if (response !== 0) return; }
    if (w && !w.isDestroyed()) { w.setProgressBar(2); w.setTitle('Updating Morshed\u2026'); }
    await U.download();
    again(project);
  } catch (e) { if (quiet) return e.message; await dialog.showMessageBox(w, { type: 'error', message: 'Updating didn\u2019t work', detail: `${e.message}\n\nNothing changed: you still have ${now}.` }); }
  finally { updating = false; if (w && !w.isDestroyed()) { w.setProgressBar(-1); w.setTitle(w.webContents.getTitle() || 'Morshed'); } }
}

function update(w = focused(), project = shownIn(w), how = {}) {
  const plan = L.updatePlan();
  if (plan.how === 'download') return updateInstalled(w, project, how);
  if (plan.how === 'manual') return dialog.showMessageBox(w, { type: 'info', message: 'Updating Morshed', detail: plan.text });
  dialog.showMessageBox(w, { type: 'question', message: 'Update Morshed?', detail: `Gets the newest version into ${plan.cwd} and opens the app again. Projects with their own version keep it.`, buttons: ['Update', 'Cancel'], defaultId: 0, cancelId: 1 }).then(async ({ response }) => {
    if (response !== 0) return;
    const run = (cmd, args) => new Promise((ok, no) => { const c = spawn(cmd, args, { cwd: plan.cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }); let err = ''; c.stderr.on('data', (d) => { err += d; }); c.on('error', no); c.on('exit', (code) => (code === 0 ? ok() : no(new Error(err.trim().split('\n').pop() || `${cmd} stopped`)))); });
    try { for (const [cmd, args] of plan.steps) await run(cmd, args); }
    catch (e) { return dialog.showMessageBox(w, { type: 'error', message: 'Updating didn\u2019t work', detail: e.message }); }
    again(project);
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
    case 'docs': shell.openExternal('https://github.com/farhadi-erfan/morshed#readme'); break;
  }
}
function build(items) { return items.map((it) => { const o = { ...it }; delete o.action; delete o.id; if (it.submenu) o.submenu = build(it.submenu); if (it.action) o.click = () => act(it); return o; }); }
function refreshMenu() { let recent = []; try { recent = home.list(); } catch (e) { /* no list yet */ } Menu.setApplicationMenu(Menu.buildFromTemplate(build(L.menuTemplate({ mac, recent })))); if (mac) app.addRecentDocument && recent.slice(0, 5).forEach((p) => app.addRecentDocument(p.path)); }

// The pages' Update button: only the installed app updates itself (a source checkout has the menu).
let newest = null; // {v, at}: looked for every few hours at most
ipcMain.handle('app-version', async () => {
  const version = L.versionCheck.appVersion();
  if (L.updatePlan().how !== 'download') return { version, newest: null, can: false };
  try { if (!newest || Date.now() - newest.at > 6 * 3600 * 1000) newest = { v: await U.latest(), at: Date.now() }; } catch (e) { return { version, newest: null, can: false }; }
  return { version, newest: newest.v, can: U.cmpVersion(newest.v, version) > 0 };
});
ipcMain.handle('app-update', (e) => { const w = BrowserWindow.fromWebContents(e.sender); return updateInstalled(w, shownIn(w), { asked: true, quiet: true }); });
ipcMain.handle('pick-project', async (e) => { const p = await pickProject(BrowserWindow.fromWebContents(e.sender)); if (!p) return null; const d = L.projectDir(p, home); return d || p; });
ipcMain.handle('pick-folder', async (e, start) => { const from = start && String(start).replace(/^~(?=$|\/)/, app.getPath('home')); const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'Choose a folder', defaultPath: from || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; });

// A project file from Finder (double-click, drag on the Dock icon), or a path on the command line.
app.on('open-file', (e, p) => { e.preventDefault(); if (base) openProjectAt(p); else pending.push(p); });
app.on('second-instance', (e, argv) => { const p = argv.slice(1).find((a) => !a.startsWith('-') && a !== '.' && require('fs').existsSync(a)); const w = focused(); if (w) { if (w.isMinimized()) w.restore(); w.focus(); } if (p) openProjectAt(p); });

app.whenReady().then(async () => {
  // The window first, then anything that reads the person's folders.
  const w = newWindow(WAIT);
  await new Promise((ok) => { w.webContents.once('did-finish-load', ok); setTimeout(ok, 3000); });
  if (L.packaged) { const p = L.shellPath(); if (p) process.env.PATH = p; process.env.PYTHONDONTWRITEBYTECODE = '1'; } // (nothing is written inside the app)
  // The studios run as child processes: Electron's own binary, run as Node.
  await L.askAccess([...pending, ...home.paths()], { waiting: waiting(w) });
  server = home.serveHome({ port: 0, host: '127.0.0.1', log: () => {}, nodeEnv: { ELECTRON_RUN_AS_NODE: '1' } });
  server.on('listening', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    refreshMenu();
    const argPath = process.argv.slice(1).find((a, i, all) => !a.startsWith('-') && all[i - 1] !== '--smoke' && a !== '.' && a !== __dirname && require('fs').existsSync(a) && !a.endsWith('main.js'));
    const first = pending.shift() || argPath;
    if (w.isDestroyed()) { if (first) newWindow().webContents.once('did-finish-load', () => openProjectAt(first)); }
    else { w.loadURL(base + '/'); if (first) w.webContents.once('did-finish-load', () => openProjectAt(first, w)); }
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
// Once every window has closed: before that, unsaved changes can still hold one open, and its page asks for its project.
app.on('will-quit', () => { if (server) server.stopAll(); });
