// The motion library (mocaplib.js, mocap/): every shipped clip parses, loops
// close, search finds shipped and CMU clips, names resolve (a CMU id from the
// cache, no network here), and from-mocap and the MCP tool take a name.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../js/lib/mocap');
const L = require('../js/lib/mocaplib');
const ROOT = path.join(__dirname, '..');

const idx = L.index();
assert.ok(idx.clips.length >= 200 && idx.credits['100style'] && idx.credits.cmu, 'clips ship with rigkit');
for (const c of idx.clips) {
  const bvh = M.parse(fs.readFileSync(path.join(L.LIB, c.file), 'utf8'));
  const roles = M.bvhRoles(bvh);
  assert.ok(roles.hips !== undefined && roles.thighL !== undefined, `${c.id}: a humanoid skeleton`);
  assert.ok(idx.credits[c.set], `${c.id}: its set is credited`);
  if (c.loop) {
    // One cycle: the legs (relative to the hips, in the hips' heading, since
    // some walks curve) end about where they start.
    const p0 = M.pose(bvh, 0), upv = p0[roles.head].map((v, d) => v - p0[roles.hips][d]);
    const ax = upv.map(Math.abs).indexOf(Math.max(...upv.map(Math.abs))), up = [0, 0, 0]; up[ax] = Math.sign(upv[ax]);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => a.map((v, d) => v - b[d]);
    const rel = (f) => {
      const p = M.pose(bvh, f); let a = sub(p[roles.thighR], p[roles.thighL]); a = sub(a, up.map((u) => u * dot(a, up)));
      const n = Math.hypot(...a); a = a.map((x) => x / n); const fw = [up[1] * a[2] - up[2] * a[1], up[2] * a[0] - up[0] * a[2], up[0] * a[1] - up[1] * a[0]];
      return ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'].map((k) => { const v = sub(p[roles[k]], p[roles.hips]); return [dot(v, a), dot(v, up), dot(v, fw)]; });
    };
    const d = (x, y) => x.reduce((s, v, n) => s + Math.hypot(...v.map((q, k) => q - y[n][k])), 0);
    const a = rel(0); let most = 0;
    for (let f = 1; f < bvh.frames; f++) most = Math.max(most, d(a, rel(f)));
    const q = d(a, rel(bvh.frames - 1)) / most;
    assert.ok(q < 0.3, `${c.id}: the loop closes (${q.toFixed(2)} of its widest change)`);
  }
}
assert.strictEqual(L.catalog().length, 2435);
let s = L.search('drunk');
assert.ok(s.clips[0].where === 'embedded' && s.clips.some((c) => c.id === 'drunk-walk') && s.clips.some((c) => c.id === 'drunk-run') && s.clips.some((c) => c.id === '91_09'), 'shipped first, then CMU');
assert.strictEqual(L.search('').total, idx.clips.length, 'no query: what ships');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-mlib-'));
try {
  assert.strictEqual(L.resolve('walk', tmp).clip.id, 'walk');
  assert.throws(() => L.resolve('no-such-clip', tmp), /no clip/);
  assert.throws(() => L.resolve('999_99', tmp), /CMU has no clip/);
  // A CMU id comes from the cache once fetched ("7_1" is 07_01).
  const cached = path.join(tmp, '.rigkit/mocap/cmu/07_01.bvh');
  fs.mkdirSync(path.dirname(cached), { recursive: true });
  fs.copyFileSync(path.join(L.LIB, 'cmu/walk.bvh'), cached);
  assert.strictEqual(L.resolve('7_1', tmp).file, cached);
  // A folder of the user's BVH files is searched too.
  fs.mkdirSync(path.join(tmp, 'style/Happy'), { recursive: true });
  fs.copyFileSync(path.join(L.LIB, 'cmu/walk.bvh'), path.join(tmp, 'style/Happy/Happy_FW.bvh'));
  s = L.search('happy fw', { dirs: [path.join(tmp, 'style')] });
  assert.ok(s.clips.some((c) => c.set === 'folder' && c.id.endsWith('Happy_FW.bvh')));

  // from-mocap takes a library name; the MCP tool lists and searches.
  const CLI = require('../js/lib/cli');
  const log = console.log; let said = '';
  console.log = (m) => { said += m; };
  try { CLI.animCmd(['cat', 'from-mocap', 'happy-walk', '--json', '--config', path.join(ROOT, 'rigkit.config.js')]); } finally { console.log = log; }
  const r = JSON.parse(said);
  assert.ok(/happy-walk \(CMU 82_12\)/.test(r.clip.file) && r.map.sLegN && r.frames > 30, said.slice(0, 200));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

const MCP = require('../js/lib/mcp');
const core = MCP.core({ root: ROOT, config: path.join(ROOT, 'rigkit.config.js') });
(async () => {
  const res = (await MCP.handle(core, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rigkit_mocap', arguments: { query: 'zombie' } } })).result;
  assert.ok(!res.isError && /zombie-walk/.test(res.content[0].text) && /120_22/.test(res.content[0].text), res.content[0].text);
  console.log('mocap library: ok');
})().catch((e) => { console.error(e); process.exit(1); });
