// Back edges: an interruption returns to what it interrupted.
//   node test/behavior-back.test.js   (or: npm test)
'use strict';
const assert = require('assert');
const B = require('../js/runtime/behavior');

// A clock that runs timers in order, instantly.
function clock() {
  let now = 0, id = 0; const q = new Map();
  return {
    setTimeout: (f, ms) => { const k = ++id; q.set(k, { at: now + (ms || 0), f, k }); return k; },
    clearTimeout: (k) => q.delete(k),
    now: () => now,
    async run(until) {
      const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
      await settle();
      for (;;) {
        let n = null; for (const t of q.values()) if (!n || t.at < n.at || (t.at === n.at && t.k < n.k)) n = t;
        if (!n || n.at > until) break;
        q.delete(n.k); now = n.at; n.f(); await settle();
      }
      now = until;
    },
  };
}
const doc = {
  'rigkit-behavior': 1, actors: ['cat'], start: 'idle',
  nodes: {
    idle: { priority: 0, steps: [] },
    walk: { priority: 1, steps: [{ do: 'state', actor: 'cat', state: 'walk' }, { do: 'wait', ms: 1000 }] },
    rest: { priority: 1, steps: [{ do: 'wait', ms: 500 }] },
    fall: { priority: 3, steps: [{ do: 'state', actor: 'cat', state: 'fall' }, { do: 'wait', ms: 300 }] },
    land: { priority: 3, steps: [{ do: 'state', actor: 'cat', state: 'land' }, { do: 'wait', ms: 100 }] },
    scared: { priority: 5, steps: [{ do: 'wait', ms: 200 }] },
  },
  edges: [
    { from: 'idle', to: 'walk', on: 'event', event: 'go' },
    { from: 'walk', to: 'rest', on: 'done' },
    { from: 'rest', to: 'idle', on: 'done' },
    { from: '*', to: 'fall', on: 'event', event: 'ground-lost' },
    { from: 'fall', to: 'land', on: 'done' },
    { from: 'land', to: '<back>', on: 'done' },
    { from: '*', to: 'scared', on: 'event', event: 'shake' },
    { from: 'scared', to: '<back>', on: 'done' },
  ],
};
const ctx = { states: { cat: ['walk', 'fall', 'land'] }, events: ['go', 'ground-lost', 'shake'] };

(async () => {
  // 1. Validation accepts <back>; refuses it from any node; warns when nothing can be interrupted.
  assert.deepStrictEqual(B.validate(doc, ctx).errors, []);
  const bad = JSON.parse(JSON.stringify(doc));
  bad.edges.push({ from: '*', to: '<back>', on: 'event', event: 'go' }, { from: 'rest', to: '<back>', on: 'event', event: 'go' });
  const r = B.validate(bad, ctx);
  assert.ok(r.errors.some((m) => /from any node can't go back/.test(m)), r.errors.join('\n'));
  assert.ok(r.warnings.some((m) => /rest → back.*nothing is interrupted/.test(m)), r.warnings.join('\n'));

  // 2. A fall mid-walk returns to walk (its steps start over), then the walk goes on.
  let c = clock(); let path = [];
  let b = B(doc, { clock: c, actors: { cat: { setState() {} } } });
  b.on('node', (n) => path.push(n));
  b.start(); b.event('go');
  await c.run(400);
  b.event('ground-lost');
  assert.deepStrictEqual(b.stack, ['walk']);
  await c.run(3000);
  assert.deepStrictEqual(path, ['idle', 'walk', 'fall', 'land', 'walk', 'rest', 'idle']);
  assert.deepStrictEqual(b.stack, []);
  b.stop();

  // 3. Nested: a shake during the fall returns to the fall, then the fall to the walk.
  c = clock(); path = [];
  b = B(doc, { clock: c, actors: { cat: { setState() {} } } });
  b.on('node', (n) => path.push(n));
  b.start(); b.event('go'); await c.run(400);
  b.event('ground-lost'); await c.run(500);
  b.event('shake');
  assert.deepStrictEqual(b.stack, ['walk', 'fall']);
  await c.run(4000);
  assert.deepStrictEqual(path, ['idle', 'walk', 'fall', 'scared', 'fall', 'land', 'walk', 'rest', 'idle']);
  b.stop();

  // 4. Nothing interrupted (a fall from idle, priority 0): back goes to the start node.
  c = clock(); path = [];
  b = B(doc, { clock: c, actors: { cat: { setState() {} } } });
  b.on('node', (n) => path.push(n));
  b.start(); b.event('ground-lost');
  assert.deepStrictEqual(b.stack, ['idle']);
  await c.run(1000);
  assert.deepStrictEqual(path, ['idle', 'fall', 'land', 'idle']);

  // 5. goto clears the stack.
  b.event('go'); await c.run(1100); b.event('ground-lost'); assert.deepStrictEqual(b.stack, ['walk']);
  b.goto('rest'); assert.deepStrictEqual(b.stack, []);
  b.stop();
  console.log('behavior back edges: ok');
})().catch((e) => { console.error(e); process.exit(1); });
