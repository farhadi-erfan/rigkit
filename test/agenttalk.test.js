// Talking to the agent while it works: the studio's chat stays open, the
// user's messages reach the running task (with the agent's next progress note,
// each once), what it didn't read is reported on finishing, the agent can post
// to the coordinator chat at any time (and the page's saves keep those posts),
// and rigkit_source takes an args list like the other tools.
//   node test/agenttalk.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-talk-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(tmp, '.env'), { force: true });
const AG = require(path.join(tmp, 'js/lib/agent'));
const G = require(path.join(tmp, 'js/lib/golzar'));

(async () => {
  try {
    const { serve } = require(path.join(tmp, 'js/lib/serve'));
    const TOKEN = 'talk-test-token-0123456789';
    const s = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: path.join(tmp, 'rigkit.config.js'), mcp: { token: TOKEN } });
    await new Promise((ok) => s.on('listening', ok));
    const U = `http://127.0.0.1:${s.address().port}`;
    const call = async (name, args) => { const x = await fetch(`${U}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); const t = await x.text(); return JSON.parse(t.startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data: ')).slice(6)).result; };
    // The inbox: delivered with the next progress note, once.
    const id = AG.submit(tmp, 'chat', { prompt: 'p', schema: {} }, 'coordinator: make a lion');
    AG.claim(tmp, id, 'test');
    AG.tell(tmp, id, 'it needs a tail');
    assert.deepStrictEqual(AG.unread(AG.get(tmp, id)), ['it needs a tail']);
    assert.deepStrictEqual(AG.takeInbox(tmp, id), ['it needs a tail']);
    assert.deepStrictEqual(AG.takeInbox(tmp, id), [], 'each message once');
    assert.throws(() => AG.tell(tmp, id, '  '), /empty/);

    try {
      // The studio's chat to the running coordinator task, then the agent's progress note returns it.
      const told = await (await fetch(`${U}/studio/agent/tell`, { method: 'POST', body: JSON.stringify({ text: 'make the mane red' }) })).json();
      assert.strictEqual(told.delivered, id);
      const listed = await (await fetch(`${U}/studio/agent`)).json();
      assert.deepStrictEqual(listed.tasks.find((t) => t.id === id).unread, ['make the mane red'], 'the studio sees it unread');
      const pr = JSON.parse((await call('rigkit_agent_progress', { id, message: 'drawing the mane' })).content[0].text);
      assert.deepStrictEqual(pr.userSays, ['make the mane red'], 'the agent gets it with its progress note');
      const pr2 = JSON.parse((await call('rigkit_agent_progress', { id, message: 'still drawing' })).content[0].text);
      assert.ok(!pr2.userSays, 'and only once');

      // Unread on finishing: the agent is told, and the studio sends it next.
      await fetch(`${U}/studio/agent/tell`, { method: 'POST', body: JSON.stringify({ text: 'and bigger ears' }) });
      const done = JSON.parse((await call('rigkit_agent_complete', { id, json: { reply: 'done', changed: [], actions: [], choices: [] } })).content[0].text);
      assert.match(done.note || '', /bigger ears/);
      const none = await (await fetch(`${U}/studio/agent/tell`, { method: 'POST', body: JSON.stringify({ text: 'hello?' }) })).json();
      assert.strictEqual(none.delivered, null, 'no running task: the studio holds it');

      // The agent posts to the coordinator chat; a page save without it keeps it.
      const said = await call('rigkit_agent_say', { message: 'g5 is ready in the gallery', character: 'cat', choices: ['Use it', 'Change something'] });
      assert.ok(!said.isError, said.content[0].text);
      const coord = () => JSON.parse(fs.readFileSync(path.join(tmp, '.rigkit/coordinator.json'), 'utf8'));
      assert.strictEqual(coord().slice(-1)[0].text, 'g5 is ready in the gallery');
      const changes = fs.readFileSync(path.join(tmp, '.rigkit/changes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(changes.some((c) => c.type === 'say' && c.choices.length === 2), 'the studio hears it as a change');
      G.saveChats(tmp, null, { coordinator: [{ role: 'you', text: 'an older page' }] });
      assert.deepStrictEqual(coord().map((m) => m.text), ['an older page', 'g5 is ready in the gallery'], 'the post survives a page save');
      assert.ok((await call('rigkit_agent_say', { message: ' ' })).isError);

      // Images with a post: gallery refs become pictures the studio can open big.
      const catDir = path.join(tmp, 'examples/cat');
      fs.mkdirSync(path.join(catDir, 'source'), { recursive: true });
      fs.writeFileSync(path.join(catDir, 'source', 'g1-1.png'), 'x'); fs.writeFileSync(path.join(catDir, 'source', 'g1-2.png'), 'x');
      fs.writeFileSync(path.join(catDir, 'source', 'source.json'), JSON.stringify({ 'rigkit-source': 1, generations: [{ id: 'g1', prompt: 'a cat', files: ['source/g1-1.png', 'source/g1-2.png'] }] }));
      const withImgs = await call('rigkit_agent_say', { message: 'check these', character: 'cat', images: ['g1'] });
      assert.ok(!withImgs.isError, withImgs.content[0].text);
      assert.deepStrictEqual(coord().slice(-1)[0].images.map((i) => `${i.dir}/${i.file} ${i.label}`), ['examples/cat/source/g1-1.png g1:1', 'examples/cat/source/g1-2.png g1:2']);
      assert.ok((await call('rigkit_agent_say', { message: 'x', character: 'cat', images: ['g9'] })).isError, 'an unknown run is refused');
      assert.ok((await call('rigkit_agent_say', { message: 'x', images: ['g1'] })).isError, 'images need the character');

      // rigkit_agent_show: the studio follows the agent to a tab, character, state and view.
      const sh = await call('rigkit_agent_show', { tab: 'animate', character: 'cat', state: 'idle', view: 'side' });
      assert.ok(!sh.isError, sh.content[0].text);
      const last = fs.readFileSync(path.join(tmp, '.rigkit/changes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).pop();
      assert.deepStrictEqual([last.type, last.tab, last.character, last.state, last.view, last.by], ['show', 'animate', 'cat', 'idle', 'side', 'mcp']);
      assert.ok((await call('rigkit_agent_show', { tab: 'nowhere' })).isError, 'an unknown tab is refused');
      assert.ok((await call('rigkit_agent_show', { tab: 'parts', character: 'nobody' })).isError, 'an unknown character is refused');

      // rigkit_source: the other tools' args shape.
      const st = await call('rigkit_source', { character: 'cat', args: ['status'] });
      assert.ok(!st.isError, st.content[0].text);
      const bad = await call('rigkit_source', { character: 'cat', args: ['choose', 'g99:1'] });
      assert.ok(bad.isError, 'a bad pick through args is refused like through step');
    } finally { s.close(); }
    console.log('agenttalk: ok');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
