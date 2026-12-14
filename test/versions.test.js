// Character versions: save, list, diff (files and parts), restore (which saves
// what it replaces first), automatic saves before an agent's edits (one per
// working stretch), git commits listed as versions, and "as intended" marks on
// check findings.
//   node test/versions.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-versions-'));
const P = path.join(tmp, 'p');
fs.cpSync(ROOT, P, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|rigkit-versions|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(P, '.env'), { force: true });
const cfgFile = path.join(P, 'rigkit.config.js');
const V = require(path.join(P, 'js/lib/versions'));
const PR = require(path.join(P, 'js/lib/project'));
const { load } = require(path.join(P, 'js/lib/config'));
const cat = () => load(cfgFile).characters.find((c) => c.name === 'cat');
const parts = path.join(P, 'examples/cat/edits/parts.json');
const cli = (...a) => spawnSync('node', [path.join(P, 'bin/rigkit.js'), ...a], { cwd: P, encoding: 'utf8' });

(async () => {
  try {
    // Save, then change the layout (a part moved), then diff.
    const v1 = V.save(P, cat(), { note: 'start', by: 'test' });
    assert.ok(v1 && v1.id, 'saved');
    assert.strictEqual(V.save(P, cat(), { by: 'test', auto: true }).id, v1.id, 'an automatic save with nothing changed reuses the newest');
    const r = cli('parts', 'cat', 'move', 'earL', '--dx', '30');
    assert.strictEqual(r.status, 0, r.stderr);
    const d = V.diff(P, cat(), v1.id, 'now');
    assert.ok(d.added.includes('edits/parts.json') || d.changed.includes('edits/parts.json'), 'the layout file differs');
    assert.deepStrictEqual(d.parts, ['earL'], 'the moved part is named');

    // List: newest first, "now" marked.
    let list = V.list(P, cat(), { git: false });
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].current, false, 'the saved version is not the current state any more');

    // Restore: what it replaces is saved first, so it can be undone.
    const rs = V.restore(P, cat(), v1.id, { by: 'test' });
    assert.ok(rs.before && rs.before !== v1.id, 'the state before the restore is saved');
    assert.ok(!fs.existsSync(parts) || !JSON.stringify(JSON.parse(fs.readFileSync(parts, 'utf8'))).includes('earL'), 'the move is gone');
    list = V.list(P, cat(), { git: false });
    assert.strictEqual(list.length, 2);
    assert.ok(list.find((v) => v.id === v1.id).current, 'restored: v1 is now');
    V.restore(P, cat(), rs.before, { by: 'test' });
    assert.deepStrictEqual(V.diff(P, cat(), rs.before, 'now').parts, [], 'undoing the restore brings the move back');

    // Automatic saves before an agent's edits: one per working stretch.
    const a1 = V.beforeAgentEdit(cfgFile, 'cat', 'rigkit_parts');
    assert.ok(a1 && a1.by === 'agent' && a1.auto, 'saved before the agent edit');
    cli('parts', 'cat', 'move', 'earL', '--dx', '5');
    assert.strictEqual(V.beforeAgentEdit(cfgFile, 'cat', 'rigkit_parts'), null, 'not again within the same stretch');

    // The CLI and compare's diff (rendering needs the render setup; skip if missing).
    const out = cli('versions', 'cat', 'list', '--no-git');
    assert.strictEqual(out.status, 0, out.stderr);
    assert.ok(/before the agent's edits/.test(out.stdout), out.stdout);
    try {
      const c = await V.run(cfgFile, ['cat', 'compare', v1.id, 'now', '--state', 'idle'], {});
      assert.strictEqual(c.images.length, 2, 'two renders');
      assert.ok(c.images[0].length > 1000 && !c.images[0].equals(c.images[1]), 'the two differ');
    } catch (e) {
      if (!/render|playwright|resvg|chromium/i.test(e.message)) throw e;
      console.log('  (compare render skipped: ' + e.message.split('\n')[0] + ')');
    }

    // Git commits that touched the character are versions too.
    const g = (...a) => spawnSync('git', a, { cwd: P, encoding: 'utf8' });
    if (g('init', '-q').status === 0) {
      g('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', 'examples/cat');
      g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'cat as committed');
      const gv = V.list(P, cat()).find((v) => v.git);
      assert.ok(gv && gv.note === 'cat as committed', 'a commit is listed');
      assert.ok(Object.keys(V.filesOf(P, cat(), gv.id)).includes('draw.py'), 'a commit\'s files can be read');
    }

    // "As intended": a marked finding stops counting as a problem.
    PR.accept(cfgFile, { check: 'eyes', character: 'cat', view: 'se', note: 'the mask hides it on purpose' });
    assert.ok(PR.isAccepted(PR.read(cfgFile), { check: 'eyes', character: 'cat', view: 'se' }));
    assert.ok(!PR.isAccepted(PR.read(cfgFile), { check: 'eyes', character: 'cat', view: 'sw' }), 'other views still count');
    assert.ok(!PR.isAccepted(PR.read(cfgFile), { check: 'gait', character: 'cat', view: 'se' }), 'other checks still count');
    PR.accept(cfgFile, { check: 'eyes', character: 'cat', view: 'se' }, { remove: true });
    assert.ok(!PR.isAccepted(PR.read(cfgFile), { check: 'eyes', character: 'cat', view: 'se' }), 'unmarked');
    assert.ok(/Report only/.test(PR.REPORT_ONLY));

    console.log('versions: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})();
