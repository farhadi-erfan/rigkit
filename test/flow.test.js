// The whole flow through one running studio, the way a person and an agent use
// it together: an agent (over the studio's /mcp) and the studio's own routes
// make a character, generate images, set up a reference, and every change
// reaches an open page's live stream; the pages load, and Parts can show the
// reference. Free: images come from the placeholder provider.
//   node test/flow.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-flow-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(tmp, '.env'), { force: true });
const { serve } = require(path.join(tmp, 'js/lib/serve'));
const TOKEN = 'flow-test-token-0123456789';
const hasPil = spawnSync('python3', ['-c', 'import PIL']).status === 0;

(async () => {
  const s = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: path.join(tmp, 'rigkit.config.js'), mcp: { token: TOKEN } });
  await new Promise((ok) => s.on('listening', ok));
  const B = `http://127.0.0.1:${s.address().port}`;
  try {
    // An open page's live stream.
    const seen = [];
    const ac = new AbortController();
    const stream = await fetch(`${B}/studio/events`, { signal: ac.signal });
    (async () => {
      const rd = stream.body.getReader(); let buf = '';
      for (;;) {
        const { value, done } = await rd.read().catch(() => ({ done: true }));
        if (done) return;
        buf += Buffer.from(value).toString('utf8');
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); const d = ev.split('\n').find((l) => l.startsWith('data: ')); if (d) { const m = JSON.parse(d.slice(6)); if (m.change) seen.push(m.change); } }
      }
    })();
    const waitFor = async (pred, what) => { for (let t = 0; t < 80; t++) { const c = seen.find(pred); if (c) return c; await new Promise((ok) => setTimeout(ok, 100)); } throw new Error(`the page never heard: ${what}`); };
    await new Promise((ok) => setTimeout(ok, 300));

    // The agent, over the studio's /mcp.
    let id = 0;
    const tool = async (name, args) => {
      const r = await fetch(`${B}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
      const text = await r.text();
      const j = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data: ')).slice(6));
      return j.result;
    };
    const ok = (r) => { assert.ok(r && !r.isError, r && r.content && r.content[0].text); return r.content[0].text; };

    // 1. The agent makes a character: the studio lists it, the page hears it.
    ok(await tool('rigkit_new_character', { name: 'shir' }));
    const listed = await (await fetch(`${B}/studio/characters`)).json();
    assert.ok(listed.some((c) => c.name === 'shir'), 'the studio lists the new character');
    const made = await waitFor((c) => c.type === 'character' && c.character === 'shir', 'character');
    assert.strictEqual(made.by, 'mcp');

    // 2. The agent generates (placeholder, free) into its gallery.
    ok(await tool('rigkit_generate', { character: 'shir', prompt: 'a lion, front and side', count: 1, provider: 'placeholder' }));
    const g = await waitFor((c) => c.type === 'generated' && c.character === 'shir', 'generated');
    const rec = await (await fetch(`${B}/source/${encodeURIComponent(g.dir)}`)).json();
    assert.strictEqual(rec.generations.length, 1, 'the Generate page sees the run');

    // 3. A reference, set up by the agent: Parts can show it.
    if (hasPil) {
      ok(await tool('rigkit_reference', { character: 'shir', pick: `${g.id}:1`, view: 'front', column: '1/2' }));
      await waitFor((c) => c.type === 'reference' && c.character === 'shir', 'reference');
      const img = await fetch(`${B}/edit/${encodeURIComponent(g.dir)}/reference-image`);
      assert.strictEqual(img.status, 200, 'Parts gets the reference image');
    }

    // 4. The studio's own routes go through the same actions and are heard too.
    const r = await fetch(`${B}/studio/new-character`, { method: 'POST', body: JSON.stringify({ name: 'pele', kind: 'topdown' }) });
    assert.ok(r.ok, await r.clone().text());
    assert.strictEqual((await waitFor((c) => c.type === 'character' && c.character === 'pele', 'studio character')).by, 'studio');
    const gen = await fetch(`${B}/source/${encodeURIComponent('characters/pele')}/generate`, { method: 'POST', body: JSON.stringify({ prompt: 'x', count: 1, provider: 'placeholder' }) });
    assert.ok(gen.ok, await gen.clone().text());
    await waitFor((c) => c.type === 'generated' && c.character === 'pele', 'studio generate');

    // 5. The pages load and their scripts parse.
    for (const p of ['/', '/source', '/parts']) {
      const html = await (await fetch(B + p)).text();
      for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]); // eslint-disable-line no-new-func
    }
    ac.abort();
    console.log(`flow: ok${hasPil ? '' : ' (reference step skipped: no Pillow)'}`);
  } finally {
    s.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
