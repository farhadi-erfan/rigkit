// Project settings (rigkit.project.json): validation, warnings before a
// perspective change, the required-directions check, saving a pasted key to a
// git-ignored .env (never echoed), removing a character, AI off for the
// assistant and Generate, an input's own transition (#60), the far-eye check
// (#79, when the render setup is there), and the studio's routes.
//   node test/project.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-project-'));
const A = path.join(tmp, 'a');
fs.cpSync(ROOT, A, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|mocap|rigkit-verify|rigkit-render|characters)([/\\]|$)/.test(f) });
fs.rmSync(path.join(A, '.env'), { force: true });
fs.rmSync(path.join(A, 'rigkit.project.json'), { force: true });
fs.mkdirSync(path.join(A, '.git')); // a git project: .env must end up ignored
const cfgFile = path.join(A, 'rigkit.config.js');
const P = require(path.join(A, 'js/lib/project'));
const rk = (...args) => spawnSync('node', [path.join(A, 'bin/rigkit.js'), ...args], { cwd: A, encoding: 'utf8' });
const saved = { ...process.env };

(async () => {
  try {
    // Validation and the round trip.
    assert.throws(() => P.validate({ perspective: 'iso' }), /perspective/);
    assert.throws(() => P.validate({ ai: { mode: 'magic' } }), /ai.mode/);
    assert.throws(() => P.validate({ views: { map: { right: 'side:flip' } } }), /mirror/);
    assert.throws(() => P.validate({ characters: { hen: { eyes: [{ near: 'eyeN' }] } } }), /far eye/);
    assert.strictEqual(P.exists(cfgFile), false);
    P.write(cfgFile, { perspective: 'side', views: { required: ['front', 'right'] } });
    assert.strictEqual(P.read(cfgFile)['rigkit-project'], 1);

    // A different perspective warns first, naming the characters drawn for another.
    const w = P.warnings(cfgFile, { perspective: 'topdown' });
    assert.ok(w.some((x) => /side to topdown/.test(x) && /cat/.test(x) && !/scout/.test(x)), w.join(' | '));
    const cli = rk('project', 'set', '{"perspective":"topdown"}');
    assert.notStrictEqual(cli.status, 0, 'the CLI refuses without --yes');
    assert.strictEqual(P.read(cfgFile).perspective, 'side');

    // Required directions: who lacks which, mirrors, fallbacks.
    let c = Object.fromEntries(P.check(cfgFile, { views: { required: ['down', 'up', 'right', 'left'] } }).map((x) => [x.character, x]));
    assert.deepStrictEqual(c.scout.missing, [], 'scout has all four (left is side mirrored)');
    assert.deepStrictEqual(c.cat.missing, ['down', 'up', 'left'], JSON.stringify(c.cat.directions));
    c = Object.fromEntries(P.check(cfgFile, { views: { required: ['down'], fallbacks: { down: 'front' } } }).map((x) => [x.character, x]));
    assert.ok(c.cat.directions[0].fallback && c.cat.missing.length === 0, 'a fallback counts, marked as one');

    // A pasted key: saved to .env (0600), .env git-ignored, the value never returned.
    const KEY = 'sk-test-' + 'x'.repeat(40);
    assert.throws(() => P.saveKey(A, 'openai', 'not a key'), /look like/);
    const r = P.saveKey(A, 'openai', KEY);
    assert.ok(!JSON.stringify(r).includes(KEY), 'the reply never carries the key');
    assert.ok(fs.readFileSync(path.join(A, '.env'), 'utf8').includes(`OPENAI_API_KEY=${KEY}`));
    assert.strictEqual(fs.statSync(path.join(A, '.env')).mode & 0o777, 0o600);
    assert.ok(/^\.env$/m.test(fs.readFileSync(path.join(A, '.gitignore'), 'utf8')));
    assert.strictEqual(P.keys().openai.set, true);
    P.saveKey(A, 'openai', KEY + 'y'); // replaced, not added twice
    assert.strictEqual((fs.readFileSync(path.join(A, '.env'), 'utf8').match(/OPENAI_API_KEY=/g) || []).length, 1);

    // AI off: the assistant and Generate both refuse, and say where to turn it on.
    P.write(cfgFile, { ...P.read(cfgFile), ai: { mode: 'none' } });
    require(path.join(A, 'js/lib/agent')).enable(A);
    const AS = require(path.join(A, 'js/lib/assistant'));
    assert.strictEqual(AS.settings({}).kind, 'none');
    await assert.rejects(AS.ask(AS.settings({}), 'hi', {}), /off in this project/);
    const S = require(path.join(A, 'js/lib/source'));
    await assert.rejects(S.generate(path.join(A, 'examples/mouse'), { prompt: 'a mouse', provider: 'placeholder' }), /off in this project/);
    P.write(cfgFile, { ...P.read(cfgFile), ai: { mode: 'keys', images: 'provider' } });
    assert.strictEqual(AS.settings({}).kind, 'provider');

    // #60: an input's own transition goes into the art, apart from blendMs.
    let x = rk('anim', 'scout', 'inputs', 'blend', 'facing', '0');
    assert.strictEqual(x.status, 0, x.stderr);
    x = rk('build', 'scout');
    assert.strictEqual(x.status, 0, x.stderr + x.stdout);
    const artFile = path.join(A, 'examples/build/scout.rigkit.js');
    delete require.cache[artFile];
    const meta = require(artFile).meta;
    assert.strictEqual(meta.inputs.facing.blendMs, 0, 'facing snaps');
    assert.ok(meta.blendMs > 0, 'state changes still ease');
    assert.ok(meta.inputs.facing.views.length === 4, 'the input keeps its views');
    const rt = fs.readFileSync(path.join(A, 'js/runtime/rigkit.js'), 'utf8');
    assert.ok(/set\(name, value, opts = \{\}\)/.test(rt) && /_ease\(change, own\)/.test(rt), 'the runtime honours it');

    // #79: the far eye, rendered with and without its occluder (needs the render setup).
    P.write(cfgFile, { ...P.read(cfgFile), characters: { cat: { eyes: [{ far: 'eyes', occluder: 'pupils' }, { far: 'pupils', occluder: 'eyes' }, { far: 'noSuchPart' }] } } });
    rk('build', 'cat');
    let eyes = null;
    try { eyes = await P.eyes(cfgFile, { frames: [0] }); } catch (e) { if (!/playwright|chromium|render --setup|Executable/i.test(e.message)) throw e; console.log('project: far-eye check skipped (no render setup)'); }
    if (eyes) {
      const by = (far) => eyes.find((e) => e.far === far);
      assert.ok(by('eyes').ok, `pupils partly cover the eye whites: ${JSON.stringify(by('eyes'))}`);
      assert.ok(!by('pupils').ok && /fully exposed/.test(by('pupils').problem), JSON.stringify(by('pupils')));
      assert.ok(!by('noSuchPart').ok && /missing/.test(by('noSuchPart').problem));
    }

    // Removing a character: its line out of the config, its folder to .rigkit/trash.
    const gone = P.removeCharacter(cfgFile, 'chest');
    assert.ok(gone.moved && fs.existsSync(path.join(A, gone.moved)), 'kept in the trash');
    assert.ok(!fs.existsSync(path.join(A, 'examples/chest')));
    assert.ok(!/examples\/chest/.test(fs.readFileSync(cfgFile, 'utf8')));
    const left = rk('project', 'check');
    assert.ok(left.status === 0 && !/^chest/m.test(left.stdout) && /^cat/m.test(left.stdout), left.stdout + left.stderr);

    // The studio's routes, on a real studio.
    const { spawn } = require('child_process');
    const port = 8900 + Math.floor(Math.random() * 90);
    const ed = spawn(process.execPath, [path.join(A, 'bin/rigkit.js'), 'editor', A, '--port', String(port)], { cwd: A, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; ed.stdout.on('data', (d) => (out += d)); ed.stderr.on('data', (d) => (out += d));
    try {
      for (let i = 0; i < 150 && !out.includes('Ctrl+C'); i++) await new Promise((ok) => setTimeout(ok, 100));
      const U = (p) => `http://127.0.0.1:${port}${p}`;
      const g = await (await fetch(U('/studio/project'))).json();
      assert.ok(g.exists && g.keys.openai.set, JSON.stringify(g).slice(0, 300));
      assert.deepStrictEqual(g.harness.list.map((h) => h.id), ['claude', 'codex', 'other']);
      assert.ok(!JSON.stringify(g).includes('sk-test-'), 'the settings never carry a key');
      const kt = await (await fetch(U('/studio/keys'), { method: 'POST', body: JSON.stringify({ provider: 'gemini', value: 'AIza-test-' + 'z'.repeat(30) }) })).text();
      assert.ok(!kt.includes('zzzz') && /GEMINI_API_KEY/.test(kt), kt);
      const w2 = await (await fetch(U('/studio/project'), { method: 'POST', body: JSON.stringify({ settings: { perspective: 'topdown' } }) })).json();
      assert.ok(!w2.saved && w2.warnings.length, JSON.stringify(w2));
      const ok = await (await fetch(U('/studio/project'), { method: 'POST', body: JSON.stringify({ settings: { perspective: 'topdown' }, confirm: true }) })).json();
      assert.ok(ok.saved && P.read(cfgFile).perspective === 'topdown', JSON.stringify(ok));
      const studio = await (await fetch(U('/'))).text();
      assert.ok(/id="projBtn"/.test(studio), 'the studio has the ⓘ button');
    } finally { ed.kill(); }
    // A config that builds entries from a pattern (names mapped to
    // characters/<n>/<n>.game.rig.json, as DBKH's does): one character without
    // that file is reported, not a crash of the whole check (the settings
    // dialog didn't open), and placeRig puts the rig where the config expects it.
    {
      const B = path.join(tmp, 'b'), hen = path.join(B, 'characters', 'hen');
      fs.mkdirSync(hen, { recursive: true });
      fs.copyFileSync(path.join(A, 'examples/cat/cat.rig.json'), path.join(hen, 'hen.rig.json'));
      const cfgB = path.join(B, 'rigkit.config.js');
      fs.writeFileSync(cfgB, "module.exports = { ...require(" + JSON.stringify(path.join(A, "js/presets/biped")) + "), characters: ['hen'].map((n) => ({ name: n, rig: `characters/${n}/${n}.game.rig.json` })) };\n");
      const before = P.check(cfgB);
      assert.ok(before.length === 1 && before[0].state === 'not-drawn', JSON.stringify(before));
      // No guessing: the note names both files and asks for the project's build step.
      assert.ok(before[0].state === 'needs-rig' || before[0].state === 'not-drawn', JSON.stringify(before));
      fs.writeFileSync(path.join(hen, 'draw.py'), '# drawn elsewhere\n');
      const n2 = P.check(cfgB)[0];
      assert.ok(n2.state === 'needs-rig' && /hen\.game\.rig\.json/.test(n2.note) && /build step/.test(n2.note), JSON.stringify(n2));
      // The project's build step makes it (here: a copy, as a stand-in for a real script).
      P.write(cfgB, { make: 'node -e "const f=require(\'fs\'),n=process.env.RIGKIT_CHARACTER;f.copyFileSync(\'characters/\'+n+\'/\'+n+\'.rig.json\',\'characters/\'+n+\'/\'+n+\'.game.rig.json\')"' });
      const m = P.runMake(cfgB, 'hen');
      assert.ok(m.ran && m.ok && fs.existsSync(path.join(hen, 'hen.game.rig.json')), m.log);
      const after = P.check(cfgB);
      assert.ok(!after[0].error && !after[0].state, JSON.stringify(after));
    }
    // Removing from a list of names mapped to entries (DBKH: [...].map(actor),
    // #84): only that name goes, the other names and chained groups stay, its
    // folder goes to the trash. A list built by code can't be edited: nothing
    // changes and the error says why.
    {
      const C = path.join(tmp, 'c');
      for (const n of ['hen', 'duck', 'goose']) {
        fs.mkdirSync(path.join(C, 'characters', n), { recursive: true });
        fs.copyFileSync(path.join(A, 'examples/cat/cat.rig.json'), path.join(C, 'characters', n, `${n}.rig.json`));
      }
      const cfgC = path.join(C, 'rigkit.config.js');
      const preset = JSON.stringify(path.join(A, 'js/presets/biped'));
      fs.writeFileSync(cfgC, `const actor = (name) => ({ name, rig: \`characters/\${name}/\${name}.rig.json\` });\nmodule.exports = {\n  ...require(${preset}),\n  characters: ['hen', 'duck']\n    .map(actor)\n    .concat(['goose'].map(actor)),\n};\n`);
      const r = P.removeCharacter(cfgC, 'hen');
      const src = fs.readFileSync(cfgC, 'utf8');
      assert.ok(src.includes("['duck']") && src.includes("['goose']") && !src.includes("'hen'"), src);
      assert.ok(r.moved && fs.existsSync(path.join(C, r.moved)) && !fs.existsSync(path.join(C, 'characters/hen')), JSON.stringify(r));
      const left = rk('project', 'check'); // still loads, in a fresh process
      fs.writeFileSync(cfgC, `const actor = (name) => ({ name, rig: \`characters/\${name}/\${name}.rig.json\` });\nconst cast = () => 'duck goose'.split(' ');\nmodule.exports = { ...require(${preset}), characters: cast().map(actor) };\n`);
      const kept = fs.readFileSync(cfgC, 'utf8');
      assert.throws(() => P.removeCharacter(cfgC, 'duck'), /can't take it out safely.*Nothing was changed/);
      assert.strictEqual(fs.readFileSync(cfgC, 'utf8'), kept, 'the config is untouched');
      assert.ok(fs.existsSync(path.join(C, 'characters/duck')), 'its folder stays');
    }
    console.log('project: ok');
  } finally {
    process.env = saved;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
