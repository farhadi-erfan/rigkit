// The access check for a studio behind a proxy (--access-token-env): every
// request needs X-Rigkit-Access, /health stays open, MCP keeps its own token too.
//   node test/access.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { serve, accessCheck } = require('../js/lib/serve');
const M = require('../js/lib/mcp');

const ACCESS = 'access-token-0123456789', MCP = 'mcp-token-0123456789abc';
(async () => {
  assert.throws(() => accessCheck('short'));
  const log = console.log; console.log = () => {};
  const s = serve({ root: ROOT, out: '', port: 0, page: 'editor/studio.html', config: path.join(ROOT, 'rigkit.config.js'), base: '/admin-rigkit', accessToken: ACCESS, mcp: { token: MCP } });
  await new Promise((ok) => s.on('listening', ok));
  console.log = log;
  const B = `http://127.0.0.1:${s.address().port}`;
  const get = async (p, headers = {}, init = {}) => { const r = await fetch(B + p, { headers, redirect: 'manual', ...init }); return { status: r.status, text: await r.text() }; };
  // No header, a wrong one, a near miss: 403 with no body, everywhere.
  for (const p of ['/admin-rigkit/', '/admin-rigkit/studio/characters', '/admin-rigkit/rigkit/js/runtime/rigkit.js', '/admin-rigkit/studio/events', '/studio/characters', '/admin-rigkit']) {
    for (const h of [{}, { 'X-Rigkit-Access': 'nope' }, { 'X-Rigkit-Access': ACCESS + 'x' }, { 'X-Rigkit-Access': ACCESS.slice(0, -1) }]) {
      const r = await get(p, h);
      assert.strictEqual(r.status, 403, `${p} ${JSON.stringify(h)}`); assert.strictEqual(r.text, '');
    }
  }
  // /health is open, with nothing in it.
  for (const p of ['/health', '/admin-rigkit/health']) { const r = await get(p); assert.strictEqual(r.status, 200); assert.strictEqual(r.text, '{"ok":true}'); }
  // With the header: the studio as usual.
  assert.strictEqual((await get('/admin-rigkit/studio/characters', { 'X-Rigkit-Access': ACCESS })).status, 200);
  assert.strictEqual((await get('/admin-rigkit/', { 'X-Rigkit-Access': ACCESS })).status, 200);
  // MCP: the access header and its own bearer token are both needed.
  const mcp = (headers) => fetch(`${B}/admin-rigkit/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }).then((r) => r.status);
  assert.strictEqual(await mcp({ Authorization: `Bearer ${MCP}` }), 403);
  assert.strictEqual(await mcp({ 'X-Rigkit-Access': ACCESS }), 401);
  assert.strictEqual(await mcp({ 'X-Rigkit-Access': ACCESS, Authorization: `Bearer ${MCP}` }), 200);
  s.close();

  // The standalone MCP server honours it too.
  const wr = process.stderr.write.bind(process.stderr); process.stderr.write = () => true;
  const h = M.http({ root: ROOT, config: path.join(ROOT, 'rigkit.config.js'), port: 0, token: MCP, accessToken: ACCESS });
  await new Promise((ok) => h.on('listening', ok));
  process.stderr.write = wr;
  const H = `http://127.0.0.1:${h.address().port}`;
  const call = (headers) => fetch(`${H}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }).then((r) => r.status);
  assert.strictEqual(await call({ Authorization: `Bearer ${MCP}` }), 403);
  assert.strictEqual(await call({ Authorization: `Bearer ${MCP}`, 'X-Rigkit-Access': ACCESS }), 200);
  assert.strictEqual((await fetch(`${H}/health`)).status, 200);
  h.close();
  console.log('access check: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
