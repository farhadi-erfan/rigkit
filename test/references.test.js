// References: imported images are listed (older imports found on disk), a
// style reference imported from a link keeps where it came from and doesn't
// change the chosen image, a generation can take several references in order,
// and the coordinator can import and use them (its schema stays strict).
//   node test/references.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-refs-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(tmp, '.env'), { force: true });
const S = require(path.join(tmp, 'js/lib/source'));
const ACT = require(path.join(tmp, 'js/lib/actions'));
const OPS = require(path.join(tmp, 'js/lib/ops'));
const PNG = fs.readFileSync(path.join(ROOT, 'docs/examples.png'));
const ctx = { config: path.join(tmp, 'rigkit.config.js'), root: tmp, by: 'test' };
const dir = path.join(tmp, 'examples/cat');

(async () => {
  const site = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  try {
    // An older record: the latest import is media, an earlier one is only on disk.
    fs.mkdirSync(path.join(dir, 'source', 'media'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'source', 'media', 'old-photo.png'), PNG);
    let s = S.importMedia(dir, path.join(ROOT, 'docs/examples.png'), 'costume.png');
    assert.strictEqual(s.base.file, 'source/media/costume.png', 'a dropped image is still the chosen one');
    s = S.read(dir);
    assert.deepStrictEqual(s.refs.map((r) => r.file).sort(), ['source/media/costume.png', 'source/media/old-photo.png'], 'older imports are found');

    // A style reference from a link: kept with its source and licence; the chosen image stays.
    const r = await ACT.importRef(ctx, { character: 'cat', url: `http://127.0.0.1:${site.address().port}/poster.png`, note: 'the show’s poster', licence: 'fair use' });
    assert.ok(/poster\.png$/.test(r.ref.file) && r.ref.licence === 'fair use' && r.ref.bytes === PNG.length && /127\.0\.0\.1/.test(r.ref.url));
    s = S.read(dir);
    assert.strictEqual(s.base.file, 'source/media/costume.png', 'importing a reference keeps the chosen image');
    assert.strictEqual(s.media.file, 'source/media/costume.png');
    const changes = JSON.stringify(require(path.join(__dirname, '..', 'js/lib/state')).logSince(tmp, 0).changes);
    assert.ok(/"type":"imported"/.test(changes), 'the studio hears about it');

    // Several references, in order, by name; the run records them.
    assert.deepStrictEqual(['chosen', 'poster.png', 'ref:old-photo.png'].map((x) => S.refFile(dir, s, x)), ['source/media/costume.png', 'source/media/poster.png', 'source/media/old-photo.png']);
    assert.throws(() => S.refFile(dir, s, 'nope.png'), /no reference/);
    assert.throws(() => S.refFile(dir, s, '../../../etc/passwd'), /no reference/);
    const g = await ACT.generate(ctx, { character: 'cat', prompt: 'the costume in the poster’s style', count: 1, provider: 'placeholder', reference: ['chosen', 'poster.png'] });
    assert.deepStrictEqual(g.references, ['source/media/costume.png', 'source/media/poster.png']);
    assert.strictEqual(g.reference, 'source/media/costume.png');
    const G = require(path.join(tmp, 'js/lib/generate'));
    assert.match(G.turnaround('a lion', 'biped'), /Flat colours/, 'the plain sheet asks for flat colours');
    assert.doesNotMatch(G.turnaround('a lion', 'biped', { styled: true }), /Flat colours/, 'a styled one keeps the user\u2019s style');
    const g2 = await ACT.generate(ctx, { character: 'cat', prompt: 'a lion', count: 1, provider: 'placeholder', turnaround: 'biped', reference: ['chosen', 'poster.png'] });
    assert.doesNotMatch(g2.prompt, /Flat colours/, 'style references override the flat style');
    assert.throws(() => S.refFile(dir, S.read(dir), 'g99:1'), /no image g99:1/);
    assert.strictEqual(S.refFile(dir, S.read(dir), `${g.id}:1`), g.files[0], 'a gallery image works as a reference');

    // The coordinator: an import step and references, its schema still strict.
    const sch = OPS.coordinatorSchema ? OPS.coordinatorSchema() : null;
    if (sch) {
      const it = sch.properties.actions.items;
      assert.ok(it.properties.do.enum.includes('import'));
      assert.deepStrictEqual(Object.keys(it.properties).sort(), [...it.required].sort(), 'every field is required (strict schemas)');
    }

    // Through the studio and MCP.
    const { serve } = require(path.join(tmp, 'js/lib/serve'));
    const TOKEN = 'refs-test-token-0123456789';
    const srv = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: ctx.config, mcp: { token: TOKEN } });
    await new Promise((ok) => srv.on('listening', ok));
    const U = `http://127.0.0.1:${srv.address().port}`;
    const call = async (name, args) => { const x = await fetch(`${U}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); const t = await x.text(); return JSON.parse(t.startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data: ')).slice(6)).result; };
    try {
      const st = await fetch(`${U}/studio/import-ref`, { method: 'POST', body: JSON.stringify({ character: 'mouse', url: `http://127.0.0.1:${site.address().port}/style.png`, licence: 'CC BY 4.0' }) });
      assert.ok(st.ok, await st.clone().text());
      assert.strictEqual((await st.json()).ref.licence, 'CC BY 4.0');
      const im = await call('rigkit_source', { character: 'mouse', args: ['import', 'docs/topdown.png', '--note', 'a layout idea'] });
      assert.ok(!im.isError && /kept source\/media\/topdown\.png/.test(im.content[0].text), im.content[0].text);
      const gen = await call('rigkit_generate', { character: 'mouse', prompt: 'mouse in that style', provider: 'placeholder', references: ['style.png', 'topdown.png'] });
      assert.ok(!gen.isError, gen.content[0].text);
      const last = S.read(path.join(tmp, 'examples/mouse')).generations.slice(-1)[0];
      assert.deepStrictEqual(last.references, ['source/media/style.png', 'source/media/topdown.png']);
    } finally { srv.close(); }
    console.log('references: ok');
  } finally { site.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
