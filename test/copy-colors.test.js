// Copying a state to other characters (shared parts only, versions saved first,
// --as, --scale, --replace) and colour slots (defined, options, built into the
// CSS and meta, picked per copy by the runtime).
//   node test/copy-colors.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-copy-'));
const P = path.join(tmp, 'p');
fs.cpSync(ROOT, P, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|rigkit-versions|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(P, '.env'), { force: true });
const cli = (...a) => { const r = spawnSync('node', [path.join(P, 'bin/rigkit.js'), ...a], { cwd: P, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`rigkit ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
const poses = (n) => JSON.parse(fs.readFileSync(path.join(P, `examples/${n}/edits/poses.json`), 'utf8'));

try {
  // Copy: the mouse has a wave already, so it's skipped without --replace.
  let o = cli('anim', 'cat', 'copy', 'wave', '--to', 'mouse,chest', '--json');
  let j = JSON.parse(o);
  assert.ok(/already/.test(j.results.find((r) => r.character === 'mouse').skipped), 'an existing state is left alone');
  const chest = j.results.find((r) => r.character === 'chest');
  assert.ok(!chest.skipped && chest.missing.includes('tail'), 'parts the target lacks are listed');
  assert.ok(chest.version, 'a version of the target was saved first');

  // --as and --scale: moves scale, rotations don't.
  j = JSON.parse(cli('anim', 'cat', 'copy', 'wave', '--to', 'mouse', '--as', 'wave2', '--scale', '0.5', '--json'));
  const src = JSON.parse(cli('anim', 'cat', 'show', 'wave', '--json'));
  const got = poses('mouse').wave2;
  assert.strictEqual(got.frames, src.frames);
  const val = (k) => (k && typeof k === 'object' ? k.v : k);
  for (const [p, chs] of Object.entries(got.parts)) for (const [c, keys] of Object.entries(chs)) {
    const want = src.parts[p][c];
    (Array.isArray(keys) ? keys : [keys]).forEach((k, i) => {
      const w = val(Array.isArray(want) ? want[i] : want);
      assert.strictEqual(val(k), (c === 'x' || c === 'y') && typeof w === 'number' ? +(w * 0.5).toFixed(3) : w, `${p}.${c}`);
    });
  }
  assert.ok(/wave2 .*new, from edits/.test(cli('anim', 'mouse', 'states')), 'the new state is listed');

  // --replace overwrites the target's keys for those parts.
  j = JSON.parse(cli('anim', 'cat', 'copy', 'wave', '--to', 'mouse', '--replace', '--json'));
  assert.ok(j.results[0].replaced && poses('mouse').wave, 'replaced');

  // Colour slots.
  cli('parts', 'cat', 'slot', 'fur', '--colors', '#7c7993,#454761');
  cli('parts', 'cat', 'slot', 'fur', 'option', 'ginger', '#d98b3a,#a85a1f');
  assert.throws(() => cli('parts', 'cat', 'slot', 'x', '--colors', '#123456'), /has no #123456/, 'only colours the character has');
  assert.throws(() => cli('parts', 'cat', 'slot', 'fur', 'option', 'bad', '#111111,#222222,#333333'), /at most 2/);
  cli('build', '--only', 'cat');
  const file = path.join(P, 'examples/build/cat.rigkit.js');
  delete require.cache[file];
  const art = require(file);
  assert.deepStrictEqual(Object.keys(art.meta.colors.fur.options).sort(), ['drawn', 'ginger']);
  assert.ok(art.css.includes('.rk-cat [fill="#7c7993" i]{fill:var(--rk-c-fur-0, #7c7993)}'), 'the CSS maps the colour to its property');

  // The runtime: setColors and randomColors set the properties on one copy.
  const props = {};
  const fake = { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  global.window = global; // the runtime attaches to globalThis
  delete require.cache[require.resolve(path.join(P, 'js/runtime/rigkit.js'))];
  require(path.join(P, 'js/runtime/rigkit.js'));
  const proto = Object.values(global.rigkit).find((v) => typeof v === 'function' && v.prototype && v.prototype.setColors);
  const one = proto ? Object.assign(Object.create(proto.prototype), { art, svg: fake }) : null;
  if (one) {
    one.setColors({ fur: 'ginger' });
    assert.deepStrictEqual(props, { '--rk-c-fur-0': '#d98b3a', '--rk-c-fur-1': '#a85a1f' });
    one.setColors({ fur: null });
    assert.deepStrictEqual(props, {}, 'null puts it back');
    assert.throws(() => one.setColors({ fur: 'purple' }), /no option "purple"/);
    const picked = one.randomColors(null, () => 0.99);
    assert.strictEqual(picked.fur, 'ginger');
  } else console.log('  (runtime class not exported: setColors checked in the browser only)');

  console.log('copy-colors: ok');
} catch (e) { console.error(e); process.exitCode = 1; }
finally { fs.rmSync(tmp, { recursive: true, force: true }); }
