// The animated SVG is how characters ship; Rive is an opt-in fallback export.
// Nothing on the default paths asks for the Rive CLI, its web runtime or a
// login: build, check, render setup, the studio, MCP and CI. With `rive: true`
// in the config the fallback shows up again.
//   node test/svg-default.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

// render --setup: the Rive web runtime only with --rive.
const R = require('../js/lib/render');
assert.ok(!R.pinsFor(false).some(([k]) => k === '@rive-app/canvas'), 'no Rive runtime by default');
assert.ok(R.pinsFor(true).some(([k]) => k === '@rive-app/canvas'), '--rive adds it');
assert.ok(!/Rive/.test(R.SETUP_HINT), 'the setup hint asks for no Rive');

// The CLI's default paths: no Rive CLI, no login.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-svg-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8', env: { ...process.env, PATH: path.dirname(process.execPath) } }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };
(async () => {
  try {
    // PATH holds only node: there is no `rive` to find, and the build doesn't look.
    let r = rk('build', '--only', 'cat');
    assert.ok(r.ok && !/rive login|Rive CLI/i.test(r.out), r.out);
    assert.ok(fs.existsSync(path.join(tmp, 'examples', 'build', 'cat.rigkit.js')));
    assert.ok(!fs.existsSync(path.join(tmp, 'examples', 'build', 'cat.riv')), 'no .riv unless asked');
    r = rk('check');
    assert.ok(!/rive login/i.test(r.out), r.out);
    const help = rk('help').out;
    assert.match(help.split('\n')[0], /animated as SVG \(Rive: an opt-in fallback export\)/);

    // The studio: Export Rive… only where the project opted in.
    const { serve } = require(path.join(tmp, 'js/lib/serve'));
    const log = console.log; console.log = () => {};
    const open = (config) => new Promise((ok) => { const x = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config }); x.on('listening', () => ok(x)); });
    let s = await open(path.join(tmp, 'rigkit.config.js'));
    try {
      const base = `http://127.0.0.1:${s.address().port}`;
      const chars = await (await fetch(`${base}/studio/characters`)).json();
      assert.ok(chars.length && chars.every((c) => c.rive === false), JSON.stringify(chars.map((c) => [c.name, c.rive])));
      const page = await (await fetch(`${base}/`)).text();
      assert.ok(/<button class="b" id="tRive" hidden /.test(page), 'Export Rive… starts hidden');
      assert.ok(page.includes("$('tRive').hidden = !(has && cur.rive);"), 'and shows only with rive: true');
    } finally { s.close(); }
    const optIn = path.join(tmp, 'rigkit.rive.config.js');
    fs.writeFileSync(optIn, `module.exports = { ...require('./rigkit.config.js'), rive: true };\n`);
    s = await open(optIn);
    try {
      const chars = await (await fetch(`http://127.0.0.1:${s.address().port}/studio/characters`)).json();
      assert.ok(chars.every((c) => c.rive === true), 'rive: true opts every character in');
    } finally { s.close(); console.log = log; }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // MCP and CI describe Rive as optional; CI's verify run asks for no Rive.
  const mcp = fs.readFileSync(path.join(ROOT, 'js/lib/mcp.js'), 'utf8');
  assert.match(mcp, /optional Rive fallback export/);
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(!/--rive/.test(ci), 'ci.yml runs no Rive');
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/rigkit-verify.yml'), 'utf8');
  assert.match(wf, /\$RK render --setup \$rive/);
  const skill = fs.readFileSync(path.join(ROOT, 'skill/rigkit/SKILL.md'), 'utf8');
  assert.match(skill, /Don't steer toward Rive/);
  console.log('svg by default: ok');
})().catch((e) => { console.error(e); process.exit(1); });
