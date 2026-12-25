// .golzar packages: a character out of one project and into another, with
// and without its history; renaming; the rigkit path and config entry fixed;
// the setup mismatch note; the studio's chats saved, packed and brought along;
// and the same through a running studio's routes and its /mcp.
//   node test/golzar.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-golzar-'));
const copy = (to) => { fs.cpSync(ROOT, to, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) }); fs.rmSync(path.join(to, '.env'), { force: true }); return to; };
const A = copy(path.join(tmp, 'a')), B = copy(path.join(tmp, 'b'));
const G = require(path.join(A, 'js/lib/golzar'));
const ACT = require(path.join(A, 'js/lib/actions'));
const ctxA = { config: path.join(A, 'rigkit.config.js'), root: A, by: 'test' };
const ctxB = { config: path.join(B, 'rigkit.config.js'), root: B, by: 'test' };

(async () => {
  try {
    // A history to pack: a gallery record, a chat, a coordinator message.
    const mouseDir = path.join(A, 'examples/mouse');
    fs.mkdirSync(path.join(mouseDir, 'source'), { recursive: true });
    fs.writeFileSync(path.join(mouseDir, 'source', 'source.json'), JSON.stringify({ 'rigkit-source': 1, generations: [{ id: 'g1', prompt: 'a mouse', files: [] }] }));
    G.saveChats(A, mouseDir, { areas: { parts: [{ role: 'you', text: 'make the ears bigger' }] }, coordinator: [{ role: 'you', text: 'about the mouse', character: 'mouse' }, { role: 'you', text: 'about the cat', character: 'cat' }] });
    const back = G.loadChats(A, mouseDir);
    assert.strictEqual(back.areas.parts[0].text, 'make the ears bigger', 'chats are kept');

    // Export, with and without history.
    const full = ACT.exportChar(ctxA, { character: 'mouse' });
    const bare = ACT.exportChar(ctxA, { character: 'mouse', history: false });
    const names = (buf) => G.entries(buf).files.map((f) => f.name);
    assert.ok(names(full.data).includes('character/source/chats.json') && names(full.data).includes('history/coordinator.json'), 'history packed');
    assert.ok(!names(bare.data).some((n) => n.startsWith('character/source/') || n.startsWith('history/')), 'character only leaves history out');
    assert.ok(names(full.data).includes('character/draw.py') && names(full.data).includes('character/mouse.rig.json'));
    assert.deepStrictEqual(full.manifest.entry.options, { look: 1.8, headLimit: 80, simpleArms: true }, 'config entry data travels');
    assert.strictEqual(full.manifest.setup, 'side');
    // The same container as a project file; an older zip package still reads, and other kinds are refused.
    assert.ok(full.data.subarray(0, 15).toString() === 'SQLite format 3', 'a project-file container');
    assert.strictEqual(G.entries(full.data).kind, 'golzar');
    const asZip = G.zip(G.entries(full.data).files);
    assert.deepStrictEqual(G.readPackage(asZip).manifest.name, 'mouse', 'an older zip .golzar still reads');
    assert.throws(() => G.readPackage(G.pack([{ name: 'a.json', data: Buffer.from('{}') }], { kind: 'hatami' })), /\.hatami file, not a character/);

    // Import into B: the name is taken, so rename; path, config, parts, history.
    assert.throws(() => ACT.importChar(ctxB, full.data), /already/);
    const r = ACT.importChar(ctxB, full.data, { name: 'minnie' });
    const dir = path.join(B, 'characters/minnie');
    assert.ok(fs.existsSync(path.join(dir, 'minnie.rig.json')) && fs.existsSync(path.join(dir, 'parts', 'layout.json')), 'drawn under its new name');
    const py = fs.readFileSync(path.join(dir, 'draw.py'), 'utf8');
    assert.ok(py.includes("'../../python'") && py.includes("Character('minnie'"), 'draw.py points at this rigkit, with the new name');
    const cfgSrc = fs.readFileSync(ctxB.config, 'utf8');
    assert.ok(/characters\/minnie\/minnie\.rig\.json'.*"look":1\.8/.test(cfgSrc), 'config entry added with its options');
    assert.strictEqual(G.loadChats(B, dir).areas.parts[0].text, 'make the ears bigger', 'its chats came along');
    const coordB = require(path.join(ROOT, 'js/lib/state')).get(B, 'coordinator', []);
    assert.deepStrictEqual(coordB.map((m) => m.text), ['about the mouse'], 'only the coordinator messages about it');
    assert.strictEqual(coordB[0].character, 'minnie');
    const built = spawnSync(process.execPath, [path.join(B, 'bin/rigkit.js'), 'build', 'minnie'], { cwd: B, encoding: 'utf8' });
    assert.strictEqual(built.status, 0, built.stderr);
    assert.ok(r.added && r.history);

    // A side character into a top-down project: added with this project's
    // views left to draw; its side drawing kept in imported/ and a picture of
    // it in its references; check says "not drawn"; Start a drawing makes a
    // top-down starter where the config says.
    const T = copy(path.join(tmp, 't'));
    const cfgT = path.join(T, 'rigkit.config.js');
    fs.writeFileSync(cfgT, "module.exports = { characters: [ { rig: 'examples/scout/scout.rig.json', ...require('./js/presets/topdown') } ], out: 'examples/build' };\n");
    const rt = ACT.importChar({ config: cfgT, root: T, by: 'test' }, bare.data);
    const mt = path.join(T, 'characters/mouse');
    assert.ok(!rt.fits && rt.notes.some((n) => /drawn for side.*this project is topdown.*left to draw/.test(n)), rt.notes.join(' | '));
    assert.ok(fs.existsSync(path.join(mt, 'imported', 'draw.py')) && !fs.existsSync(path.join(mt, 'draw.py')), 'its side drawing is kept apart');
    // A picture of its views in its references, where previews can render (not on bare CI).
    if (!rt.notes.some((n) => /Couldn't render/.test(n))) {
      const refs = JSON.parse(fs.readFileSync(path.join(mt, 'source', 'source.json'), 'utf8')).refs || [];
      assert.ok(refs.some((x) => /imported-side/.test(x.file) && /another setup/.test(x.note)), JSON.stringify(refs));
    }
    const P = require(path.join(T, 'js/lib/project'));
    const ck = P.check(cfgT).find((c) => c.character === 'mouse');
    assert.ok(ck.state === 'not-drawn' && /start a drawing/.test(ck.note), JSON.stringify(ck));
    const st = require(path.join(T, 'js/lib/newchar')).start(cfgT, 'mouse');
    assert.ok(fs.existsSync(path.join(mt, 'mouse.rig.json')) && fs.existsSync(path.join(mt, 'draw.py')), JSON.stringify(st));
    assert.ok('down' in JSON.parse(fs.readFileSync(path.join(mt, 'mouse.rig.json'), 'utf8')).views, 'a top-down starter');

    // Through a running studio: export download, import upload, and /mcp.
    const { serve } = require(path.join(B, 'js/lib/serve'));
    const TOKEN = 'golzar-test-token-0123456789';
    const s = serve({ root: B, out: '', port: 0, page: 'editor/studio.html', config: ctxB.config, mcp: { token: TOKEN } });
    await new Promise((ok) => s.on('listening', ok));
    const U = `http://127.0.0.1:${s.address().port}`;
    try {
      const dl = await fetch(`${U}/studio/export?character=minnie&history=0`);
      assert.strictEqual(dl.status, 200);
      assert.match(dl.headers.get('content-disposition'), /minnie\.golzar/);
      const up = await fetch(`${U}/studio/import?name=mickey`, { method: 'POST', body: Buffer.from(await dl.arrayBuffer()) });
      const ur = await up.json();
      assert.ok(up.ok && ur.name === 'mickey', JSON.stringify(ur));
      await fetch(`${U}/studio/chats`, { method: 'POST', body: JSON.stringify({ character: 'mickey', areas: { animate: [{ role: 'you', text: 'hi' }] } }) });
      assert.strictEqual((await (await fetch(`${U}/studio/chats?character=mickey`)).json()).areas.animate[0].text, 'hi');
      const call = async (name, args) => { const x = await fetch(`${U}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); const t = await x.text(); return JSON.parse(t.startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data: ')).slice(6)).result; };
      const ex = await call('rigkit_export', { character: 'mickey', out: 'mickey.golzar' });
      assert.ok(!ex.isError && fs.existsSync(path.join(B, 'mickey.golzar')), ex.content[0].text);
      const im = await call('rigkit_import', { file: 'mickey.golzar', name: 'goofy' });
      assert.ok(!im.isError && /imported goofy/.test(im.content[0].text), im.content[0].text);
      const page = await (await fetch(U + '/')).text();
      assert.ok(page.includes('id="hExport"') && page.includes('id="hImport"'), 'the studio has Export and Import');
    } finally { s.close(); }
    console.log('golzar: ok');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
