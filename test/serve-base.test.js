// The studio under a base path (rigkit editor --base), and the default unchanged.
//   node test/serve-base.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { serve, normBase } = require('../js/lib/serve');
const ROOT = path.join(__dirname, '..');

const start = (opts) => new Promise((ok) => {
  const s = serve({ root: ROOT, out: '', port: 0, page: 'editor/studio.html', config: path.join(ROOT, 'rigkit.config.js'), ...opts });
  s.on('listening', () => ok(s));
});
const get = async (s, p, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${s.address().port}${p}`, { headers, redirect: 'manual' });
  return { status: r.status, text: await r.text(), location: r.headers.get('location') };
};

(async () => {
  const log = console.log; console.log = () => {}; // the server's banner
  // 1. normBase
  assert.strictEqual(normBase(''), ''); assert.strictEqual(normBase('/'), '');
  assert.strictEqual(normBase('admin-rigkit/'), '/admin-rigkit');
  assert.strictEqual(normBase('/a/b'), '/a/b');
  assert.throws(() => normBase('/a b')); assert.throws(() => normBase('/../x'.replace('..', '%2e%2e')));

  // 2. No base: the page is as before (its own absolute URLs), told an empty base.
  let s = await start({});
  let r = await get(s, '/');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('window.RIGKIT_BASE = "";'));
  assert.ok(r.text.includes('<script src="/rigkit/js/runtime/rigkit.js">'));
  assert.strictEqual((await get(s, '/studio/characters')).status, 200);
  assert.strictEqual((await get(s, '/rigkit/editor/behavior-tab.js')).status, 200);
  // Dotfiles, dot-directories and odd types aren't served.
  fs.writeFileSync(path.join(ROOT, '.env.servetest'), 'SECRET=1');
  try {
    for (const p of ['/.env.servetest', '/.git/HEAD', '/.gitignore', '/rigkit/.gitignore', '/package-lock.json.bak', '/README.md', '/js/../.env.servetest', '/%2e%2e/etc/passwd', '/examples/cat/draw.py'])
      assert.strictEqual((await get(s, p)).status, 404, p);
  } finally { fs.rmSync(path.join(ROOT, '.env.servetest'), { force: true }); }
  assert.strictEqual((await get(s, '/examples/cat/behavior.json')).status, 200);
  // X-Forwarded-Prefix is ignored unless trusted.
  r = await get(s, '/', { 'X-Forwarded-Prefix': '/evil' });
  assert.ok(r.text.includes('window.RIGKIT_BASE = "";') && !r.text.includes('/evil'));
  s.close();

  // 3. A base: everything under it; /base redirects to /base/; the stripped form still works.
  s = await start({ base: '/admin-rigkit' });
  r = await get(s, '/admin-rigkit');
  assert.strictEqual(r.status, 301); assert.strictEqual(r.location, '/admin-rigkit/');
  r = await get(s, '/admin-rigkit/');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('window.RIGKIT_BASE = "/admin-rigkit";'));
  assert.ok(r.text.includes('<script src="/admin-rigkit/rigkit/js/runtime/rigkit.js">'));
  assert.ok(!/\s(?:src|href)="\/(?!admin-rigkit\/|\/)/.test(r.text), 'an absolute src/href escaped the base');
  for (const p of ['/admin-rigkit/studio/characters', '/admin-rigkit/studio/behavior', '/admin-rigkit/characters', '/admin-rigkit/source', '/admin-rigkit/parts', '/admin-rigkit/rigkit/js/runtime/behavior.js', '/admin-rigkit/edit/examples%2Fcat/layout.json', '/studio/characters'])
    assert.strictEqual((await get(s, p)).status, 200, p);
  r = await get(s, '/admin-rigkit/parts');
  assert.ok(r.text.includes('window.RIGKIT_BASE = "/admin-rigkit";'));
  s.close();

  // 4. trustProxy: X-Forwarded-Prefix sets the base for that request.
  s = await start({ trustProxy: true });
  r = await get(s, '/', { 'X-Forwarded-Prefix': '/admin-rigkit' });
  assert.ok(r.text.includes('window.RIGKIT_BASE = "/admin-rigkit";'));
  r = await get(s, '/', { 'X-Forwarded-Prefix': 'not a path' });
  assert.ok(r.text.includes('window.RIGKIT_BASE = "";'));
  s.close();

  // 5. The pages route every URL through U() (so the base applies): no bare '/studio…' literals.
  const P = /['"`]\/(?:studio|source|save|svg|characters|edit|parts|built|source-dirs)\b/;
  for (const f of ['editor/studio.html', 'editor/editor.html', 'editor/source.html', 'editor/behavior-tab.js', 'demo/index.html']) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (!P.test(l) || /U\(\s*['"`]\//.test(l)) return;
      if (/^\s*<(a|script|link)\b[^>]*(href|src)="\//.test(l)) return; // static markup: the server moves it under the base
      assert.fail(`${f}:${i + 1}: an absolute URL outside U(): ${l.trim().slice(0, 120)}`);
    });
  }
  console.log = log;
  console.log('studio base path: ok');
})().catch((e) => { console.error(e); process.exit(1); });
