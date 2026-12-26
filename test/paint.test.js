// Appearance edits (edits/paint.json, js/lib/paint.js): per-path fill, outline
// colour and outline width, and palette swaps, applied by the build after the
// parts edits and renames. The rules, the CLI (rigkit parts <char> paint |
// palette | paints) on a temporary copy of the repo, the build, a rename, and
// the studio's data.
//   node test/paint.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const P = require('../js/lib/paint');

// ---- 1. the rules ----------------------------------------------------------------
assert.strictEqual(P.color('#ABC'), '#aabbcc');
assert.strictEqual(P.color('C9813F'), '#c9813f');
assert.strictEqual(P.color(' None '), 'none');
assert.throws(() => P.color('red'), /colour like/);
assert.throws(() => P.validate({ palette: { none: '#000000' } }), /not none/);
assert.throws(() => P.validate({ paths: { a: { x: { fill: '#000' } } } }), /path numbers/);
assert.throws(() => P.validate({ paths: { a: { 0: { width: -1 } } } }), /width 0 to 200/);
assert.deepStrictEqual(P.validate({ palette: { '#FFF': '#000' }, paths: { a: { 0: { fill: '#F00', was: { fill: '#00F', stroke: null, width: 0 } }, 1: {} } } }),
  { palette: { '#ffffff': '#000000' }, paths: { a: { 0: { fill: '#ff0000', was: { fill: '#0000ff', stroke: null, width: 0 } } } } }, 'normalized; empty entries dropped');
assert.ok(P.none({}) && P.none({ palette: {}, paths: {} }) && !P.none({ palette: { '#000000': '#ffffff' } }));

// A small rig: one part with three paths (the middle one a mask, not numbered).
const shape = (fill, stroke, width, extra) => ({ kind: 'shape', d: 'M0 0L1 1', paint: { fill, stroke, width }, ...extra });
const rig = { views: { front: { kind: 'part', name: 'body', children: [shape('#7c7993', '#3b2a20', 2), shape('#000000', null, 0, { maskName: 'm' }), shape('#ffffff', null, 0)] } } };
const lst = P.list(rig);
assert.deepStrictEqual(lst.body.map((p) => [p.i, p.fill, p.stroke, p.width]), [[0, '#7c7993', '#3b2a20', 2], [1, '#ffffff', null, 0]], 'masks are not paths you paint');
const warns = [];
const painted = P.apply(rig, P.validate({
  palette: { '#7c7993': '#c9813f', '#ffffff': '#fff7e0' },
  paths: { body: { 0: { stroke: 'none', was: { fill: '#7c7993', stroke: '#3b2a20', width: 2 } }, 1: { stroke: '#112233', was: { fill: '#ffffff', stroke: null, width: 0 } } } },
}), (m) => warns.push(m));
const [a, , b] = painted.views.front.children;
assert.deepStrictEqual(a.paint, { fill: '#c9813f', stroke: null, width: 0 }, 'palette on the fill; the outline removed, so no width');
assert.deepStrictEqual(b.paint, { fill: '#fff7e0', stroke: '#112233', width: 1 }, 'a new outline gets width 1');
assert.deepStrictEqual(warns, []);
assert.strictEqual(rig.views.front.children[0].paint.fill, '#7c7993', 'the rig passed in is unchanged');
// Path edits win over the palette.
const won = P.apply(rig, P.validate({ palette: { '#7c7993': '#c9813f' }, paths: { body: { 0: { fill: '#010203' } } } }));
assert.strictEqual(won.views.front.children[0].paint.fill, '#010203');
// draw.py changed the path since it was painted: reported and skipped, never painting another path.
const stale = P.apply(rig, P.validate({ paths: { body: { 0: { fill: '#010203', was: { fill: '#999999', stroke: '#3b2a20', width: 2 } }, 5: { fill: '#010203' } }, gone: { 0: { fill: '#010203' } } } }), (m) => warns.push(m));
assert.strictEqual(stale.views.front.children[0].paint.fill, '#7c7993');
assert.strictEqual(warns.length, 3, warns.join('\n'));
assert.ok(/drawn differently/.test(warns[0]) && /no path 5/.test(warns[1]) && /"gone" isn't a part/.test(warns[2]), warns.join('\n'));

// ---- 2. the CLI, the build and a rename, on a copy -------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-paint-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };
const paintFile = path.join(tmp, 'examples', 'cat', 'edits', 'parts.json'); // its "paint" section
const saved = () => JSON.parse(fs.readFileSync(paintFile, 'utf8')).paint;
try {
  let r = rk('parts', 'cat', 'paints');
  assert.ok(r.ok && /no paint edits/.test(r.out), r.out);
  r = rk('parts', 'cat', 'paints', '--json');
  const drawn = JSON.parse(r.out).now;
  const torso = drawn.sTorso;
  assert.ok(torso && torso.length >= 2, 'the torso has paths');
  const p0 = torso[0];

  r = rk('parts', 'cat', 'paint', 'sTorso', '0', '--fill', '#123456', '--width', '3');
  assert.ok(r.ok && /sTorso path 0: fill #123456, width 3/.test(r.out), r.out);
  assert.deepStrictEqual(saved().paths.sTorso['0'], { fill: '#123456', width: 3, was: { fill: p0.fill, stroke: p0.stroke, width: p0.stroke ? p0.width : 0 } }, 'what it was is kept, to notice a redraw');
  r = rk('parts', 'cat', 'paint', 'sTorso', '0', '--stroke', 'none');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(Object.keys(saved().paths.sTorso['0']).sort(), ['fill', 'stroke', 'was', 'width'], 'a second edit adds to the first');
  r = rk('parts', 'cat', 'paint', 'sTorso', '99', '--fill', '#000');
  assert.ok(!r.ok && /has paths 0 to/.test(r.out), r.out);
  r = rk('parts', 'cat', 'paint', 'nope', '0', '--fill', '#000');
  assert.ok(!r.ok && /isn't a part run/.test(r.out), r.out);
  r = rk('parts', 'cat', 'paint', 'sTorso', '0', '--fill', 'red');
  assert.ok(!r.ok && /colour like/.test(r.out), r.out);
  r = rk('parts', 'cat', 'paint', 'sTorso', '1');
  assert.ok(!r.ok && /--fill, --stroke or --width/.test(r.out), r.out);

  // A palette swap: every path with that colour, in fill or outline.
  const from = torso[1].fill;
  r = rk('parts', 'cat', 'palette', from, '#abcdef');
  assert.ok(r.ok && new RegExp(`${from} -> #abcdef on \\d+ path`).test(r.out), r.out);
  r = rk('parts', 'cat', 'palette', '#010101', '#abcdef');
  assert.ok(!r.ok && /has no #010101/.test(r.out), r.out);
  r = rk('parts', 'cat', 'paints');
  assert.ok(r.ok && /palette .* -> #abcdef/.test(r.out) && /sTorso path 0: fill #123456/.test(r.out), r.out);
  const now = JSON.parse(rk('parts', 'cat', 'paints', '--json').out).now.sTorso;
  assert.deepStrictEqual([now[0].fill, now[0].stroke, now[0].width], ['#123456', null, 0], 'the rig as built has the path paint');
  assert.strictEqual(now[1].fill, '#abcdef', 'and the swap');

  // The build: the SVG and the Rive scene both carry the colours.
  r = rk('build', 'cat');
  assert.ok(r.ok, r.out);
  const svg = fs.readFileSync(path.join(tmp, 'examples', 'build', 'cat.rigkit.js'), 'utf8');
  assert.ok(svg.includes('#123456') && svg.includes('#abcdef'), 'the built SVG has the new colours');
  const C = require(path.join(tmp, 'js/lib/config'));
  const cfg = C.load(path.join(tmp, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const rml = require(path.join(tmp, 'js/lib/rive')).scene(C.readRig(ch), C.setupFor(cfg, ch), ch).rml.toLowerCase();
  assert.ok(rml.includes('123456') && rml.includes('abcdef'), 'the Rive scene has them too');

  // A rename carries the paint with the part.
  r = rk('parts', 'cat', 'rename', 'sTorso', 'sBody');
  assert.ok(r.ok && /paint/.test(r.out), r.out);
  assert.ok(saved().paths.sBody && !saved().paths.sTorso, JSON.stringify(saved().paths));

  // Cleared one at a time: the file goes with the last one.
  r = rk('parts', 'cat', 'paint', 'sBody', '0', '--clear');
  assert.ok(r.ok && /back as drawn/.test(r.out), r.out);
  r = rk('parts', 'cat', 'palette', from, '--clear');
  assert.ok(r.ok && /back to itself/.test(r.out) && /no paint edits left/.test(r.out), r.out);
  assert.ok(!fs.existsSync(paintFile) || !JSON.parse(fs.readFileSync(paintFile, 'utf8')).paint, 'no paint edits left: the section goes');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---- 3. the studio: its data and its page ----------------------------------------
(async () => {
  const { serve } = require('../js/lib/serve');
  const log = console.log; console.log = () => {};
  const s = await new Promise((ok) => { const x = serve({ root: ROOT, out: '', port: 0, page: 'editor/studio.html', config: path.join(ROOT, 'rigkit.config.js') }); x.on('listening', () => ok(x)); });
  try {
    const base = `http://127.0.0.1:${s.address().port}`;
    const d = await (await fetch(`${base}/studio/cat`)).json();
    assert.ok(d.paths.sTorso && d.paths.sTorso[0].fill, 'the studio gets each run\'s paths as drawn');
    assert.ok('paint' in d.edits, 'paint is an edit kind the page saves');
    const bad = await fetch(`${base}/studio/cat/edits/paint`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ palette: { '#000000': 'red' } }) });
    assert.ok(bad.status >= 400, 'a bad colour is refused');
    const page = await (await fetch(`${base}/`)).text();
    for (const f of ['function appearanceHtml', 'function setPaint', 'function setSwap']) assert.ok(page.includes(f), f);
    const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'help'], { encoding: 'utf8' }).stdout;
    for (const cmd of ['paint <part> <path>', 'palette <from> <to>', 'paints']) assert.ok(help.includes(cmd), `rigkit help names ${cmd}`);
  } finally { s.close(); console.log = log; }
  console.log('paint: ok');
})().catch((e) => { console.error(e); process.exit(1); });
