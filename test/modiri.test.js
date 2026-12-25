// Shared behaviors (.modiri): a character's behavior saved as a file and given
// to another (its one actor plays as the new character; --map renames), checked
// against what the new character has; a behavior already there needs --replace.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-modiri-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');
const C = require(path.join(tmp, 'js/lib/cli'));
const G = require(path.join(tmp, 'js/lib/golzar'));
const run = async (...a) => { const out = [], log = console.log; console.log = (...x) => out.push(x.join(' ')); try { await C.behaviorCmd([...a, '--config', cfgFile]); } finally { console.log = log; } return out.join('\n'); };
const fails = async (re, ...a) => { try { await run(...a); } catch (e) { assert.match(e.message, re); return; } throw new Error(`${a.join(' ')} should fail`); };
const bh = (c) => JSON.parse(fs.readFileSync(path.join(tmp, `examples/${c}/behavior.json`), 'utf8'));

(async () => {
  fs.rmSync(path.join(tmp, 'examples/scout/behavior.json'), { force: true });
  await fails(/no behavior yet/, 'scout', 'export');

  const file = path.join(tmp, 'cat.modiri');
  assert.match(await run('cat', 'export', '--out', file), /cat's behavior saved/);
  assert.strictEqual(G.entries(fs.readFileSync(file)).kind, 'modiri');

  // Onto scout: cat's steps now move scout; what scout lacks is reported.
  const r = JSON.parse(await run('scout', 'import', file, '--json'));
  assert.deepStrictEqual(r.renamed, { cat: 'scout' });
  const doc = bh('scout');
  assert.deepStrictEqual(doc.actors, ['scout']);
  const actors = new Set(Object.values(doc.nodes).flatMap((n) => (n.steps || []).map((x) => x.actor).filter(Boolean)));
  assert.deepStrictEqual([...actors], ['scout'], 'every step moves scout');
  assert.ok(Array.isArray(r.errors) && Array.isArray(r.warnings));
  assert.deepStrictEqual(Object.keys(doc.nodes), Object.keys(bh('cat').nodes), 'the same nodes');

  // Again: scout has one now.
  await fails(/has a behavior already/, 'scout', 'import', file);
  const r2 = JSON.parse(await run('scout', 'import', file, '--replace', '--map', 'cat=scout', '--json'));
  assert.deepStrictEqual(r2.renamed, { cat: 'scout' });

  // The wrong kind of file, and a newer format.
  fs.writeFileSync(path.join(tmp, 'x.modiri'), G.pack([{ name: 'a.json', data: '{}' }], { kind: 'ayish' }));
  await fails(/\.ayish file, not a behavior/, 'scout', 'import', path.join(tmp, 'x.modiri'), '--replace');
  fs.writeFileSync(path.join(tmp, 'n.modiri'), G.pack([{ name: 'modiri.json', data: JSON.stringify({ modiri: 99 }) }], { kind: 'modiri' }));
  await fails(/newer rigkit/, 'scout', 'import', path.join(tmp, 'n.modiri'), '--replace');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('modiri: ok');
})().catch((e) => { console.error(e); process.exit(1); });
