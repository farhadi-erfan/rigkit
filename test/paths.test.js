// Path editing (isolation mode): a part's edited shapes remember the drawing
// they were made on ("drawn" in edits/parts.json), so when draw.py draws the
// part differently the build, rigkit check, the CLI and the studio say so;
// Revert to drawing drops the edit, Keep takes today's drawing. The CLI
// (rigkit parts <char> path | edited | revert | keep), the server routes, and
// the pages. On a temporary copy of the repo (the example cat).
//   node test/paths.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-paths-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };
const cat = path.join(tmp, 'examples', 'cat');
const PE = require(path.join(tmp, 'js/lib/partedits'));
const OPS = require(path.join(tmp, 'js/lib/ops'));
const pe = () => JSON.parse(fs.readFileSync(path.join(cat, 'edits', 'parts.json'), 'utf8'));
const drawnSvg = path.join(cat, 'parts', 'torso.svg');
const redraw = () => fs.writeFileSync(drawnSvg, fs.readFileSync(drawnSvg, 'utf8').replace('<path ', '<path data-redrawn="1" '));

(async () => {
try {
  // ---- 1. the CLI ------------------------------------------------------------------
  let r = rk('parts', 'cat', 'edited');
  assert.ok(r.ok && /no edited shapes/.test(r.out), r.out);
  r = rk('parts', 'cat', 'path', 'torso', '0', '--d', 'M300 300L340 300L340 340Z');
  assert.ok(r.ok && /torso path 0: new outline/.test(r.out), r.out);
  assert.ok(fs.readFileSync(PE.svgOf(cat, 'torso'), 'utf8').includes('d="M300 300L340 300L340 340Z"'), 'the path data is written');
  const h0 = pe().parts.torso.drawn;
  assert.ok(/^[0-9a-f]{12}$/.test(h0) && h0 === PE.drawnHash(cat, 'torso'), 'the edit remembers the drawing it was made on');
  r = rk('parts', 'cat', 'path', 'torso', '0', '--d', 'M310 300L340 300Z');
  assert.ok(r.ok, r.out);
  assert.strictEqual(pe().parts.torso.drawn, h0, 'a later edit keeps the first drawing');
  assert.deepStrictEqual(JSON.parse(rk('parts', 'cat', 'edited', '--json').out), { torso: { changed: false, made: false, hash: h0 } });
  for (const [args, re] of [
    [['path', 'torso', '99', '--d', 'M0 0L1 1'], /has paths 0 to/],
    [['path', 'torso', '0', '--d', 'rm -rf'], /SVG path data/],
    [['path', 'torso', '0'], /--d/],
    [['path', 'torso'], /path number/],
    [['revert'], /revert <part>/],
  ]) { r = rk('parts', 'cat', ...args); assert.ok(!r.ok && re.test(r.out), `${args.join(' ')}: ${r.out}`); }

  // draw.py draws the part differently: the build, check and edited say so; the edit still wins.
  redraw();
  r = rk('parts', 'cat', 'edited');
  assert.ok(/torso\s+DRAWING CHANGED/.test(r.out), r.out);
  r = rk('build', 'cat');
  assert.ok(r.ok && /draw\.py draws torso differently since its shapes were edited; the edit is kept/.test(r.out), r.out);
  assert.ok(fs.readFileSync(path.join(tmp, 'examples', 'build', 'cat.rigkit.js'), 'utf8').length > 1000);
  r = rk('check');
  assert.ok(/note\s+cat torso shapes: .*draws torso differently/.test(r.out), r.out);
  r = rk('parts', 'cat', 'keep', 'torso');
  assert.ok(r.ok && /stay/.test(r.out), r.out);
  assert.notStrictEqual(pe().parts.torso.drawn, h0);
  assert.strictEqual(JSON.parse(rk('parts', 'cat', 'edited', '--json').out).torso.changed, false, 'kept: no note');
  r = rk('build', 'cat');
  assert.ok(r.ok && !/differently/.test(r.out), r.out);
  r = rk('parts', 'cat', 'revert', 'torso');
  assert.ok(r.ok && /back to its drawing/.test(r.out), r.out);
  assert.ok(!fs.existsSync(PE.svgOf(cat, 'torso')) && !fs.existsSync(path.join(cat, 'edits', 'parts.json')), 'the edit and its record go');
  r = rk('parts', 'cat', 'revert', 'torso');
  assert.ok(!r.ok && /aren't edited/.test(r.out), r.out);

  // A move survives a revert; parts made in the studio have no drawing to go back to.
  rk('parts', 'cat', 'move', 'torso', '--dx', '4');
  rk('parts', 'cat', 'path', 'torso', '0', '--d', 'M300 300L340 300Z');
  rk('parts', 'cat', 'revert', 'torso');
  assert.ok(pe().parts.torso.layout && !pe().parts.torso.shapes && !pe().parts.torso.drawn, JSON.stringify(pe().parts.torso));
  r = rk('parts', 'cat', 'split', 'torso', '--paths', '1', '--name', 'belly');
  assert.ok(r.ok, r.out);
  const d = PE.drawing(cat);
  assert.deepStrictEqual(d.belly, { changed: null, made: true, hash: null }, 'a split part: no drawing of its own');
  assert.throws(() => OPS.revertShapes(cat, 'belly'), /made in the studio/);
  assert.throws(() => OPS.keepShapes(cat, 'torso', 'nothex'), /12 hex/);
  // An edit from before the hash: whether the drawing changed can't be told.
  const legacy = pe(); delete legacy.parts.torso.drawn; PE.write(cat, legacy);
  assert.strictEqual(PE.drawing(cat).torso.changed, null);

  // ---- 2. the server: the editor's drawing.json, revert and keep -------------------
  fs.rmSync(path.join(cat, 'edits'), { recursive: true, force: true });
  OPS.setPathD(cat, 'torso', 0, 'M300 300L340 300Z');
  const was = pe().parts.torso.drawn;
  redraw();
  const { serve } = require(path.join(tmp, 'js/lib/serve'));
  const log = console.log; console.log = () => {};
  const s = await new Promise((ok) => { const x = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: path.join(tmp, 'rigkit.config.js') }); x.on('listening', () => ok(x)); });
  try {
    const base = `http://127.0.0.1:${s.address().port}`;
    const id = encodeURIComponent('examples/cat');
    let j = await (await fetch(`${base}/edit/${id}/drawing.json`)).json();
    assert.strictEqual(j.torso.changed, true);
    let res = await fetch(`${base}/drawing/${id}/torso?do=keep`, { method: 'POST' });
    assert.strictEqual((await res.json()).torso.changed, false);
    // The studio's Undo of a Revert: the edit made on the drawing it had then.
    res = await fetch(`${base}/drawing/${id}/torso?do=keep&hash=${was}`, { method: 'POST' });
    assert.deepStrictEqual((await res.json()).torso, { changed: true, made: false, hash: was });
    res = await fetch(`${base}/drawing/${id}/torso?do=revert`, { method: 'POST' });
    assert.deepStrictEqual(await res.json(), {});
    res = await fetch(`${base}/drawing/${id}/torso?do=revert`, { method: 'POST' });
    assert.strictEqual(res.status, 400);
    res = await fetch(`${base}/drawing/${id}/torso?do=nope`, { method: 'POST' });
    assert.strictEqual(res.status, 400);
    // The pages: isolation from the Parts layout and the Animate stage.
    const editor = await (await fetch(`${base}/rigkit/editor/editor.html`)).text();
    for (const f of ["cv.addEventListener('dblclick'", "rigkit !== 'isolate'", 'ShapeEditor.open', 'function splitOff', 'function breakUp', 'function vdrawnShow', 'Reattach to the drawing', 'RIGKIT_READY = name']) assert.ok(editor.includes(f), f);
    const studio = await (await fetch(`${base}/`)).text();
    for (const f of ["$('aStage').addEventListener('dblclick'", 'async function isolatePart', 'function partUnder']) assert.ok(studio.includes(f), f);
  } finally { s.close(); console.log = log; }
  const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'help'], { encoding: 'utf8' }).stdout;
  for (const cmd of ['path <part> <i> --d', 'edited', 'revert <part> | keep <part>']) assert.ok(help.includes(cmd), `rigkit help names ${cmd}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('paths: ok');
})().catch((e) => { console.error(e); process.exit(1); });
