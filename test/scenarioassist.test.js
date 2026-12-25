// The Scenarios assistant: a script in, a proposed scenario out. A stand-in
// chat command answers (no paid call): the prompt carries the stage, the
// characters and their animations; the answer's operations are applied to a
// copy (nothing saved), broken ones listed, missing things passed on.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-scassist-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap|scenarios)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');

// The stand-in: keeps the prompt, answers with a layout (one step uses an animation scout doesn't have).
const seen = path.join(tmp, 'prompt.txt');
const fake = path.join(tmp, 'fake-chat.js');
fs.writeFileSync(fake, `const fs = require('fs');
const req = JSON.parse(fs.readFileSync(process.env.RIGKIT_CHAT_REQUEST, 'utf8'));
fs.writeFileSync(${JSON.stringify(seen)}, req.prompt);
const ops = [
  { do: 'set', values: { duration: 6 } },
  { do: 'actor-add', character: 'scout', id: 'scout', x: 300, y: 900, state: 'idle' },
  { do: 'clip', actor: 'scout', t: 1, state: 'walk' },
  { do: 'key', target: 'scout', prop: 'x', t: 1, value: 300 },
  { do: 'key', target: 'scout', prop: 'x', t: 3, value: 900 },
  { do: 'caption', t: 0.5, dur: 2, text: 'Meet Scout.' },
  { do: 'marker', t: 3, name: 'arrives' },
  { do: 'clip', actor: 'nobody', t: 4, state: 'wave' },
];
process.stdout.write(JSON.stringify({ reply: 'Scout walks in while the narrator introduces them.', changed: true, ops_json: JSON.stringify(ops), missing: ['a wave: used idle'], beats: ['0-1s: Scout stands', '1-3s: Scout walks in'] }));
`);
process.env.RIGKIT_CHAT = `node ${fake}`;
process.env.RIGKIT_CHAT_AGENT = '0';

const SC = require(path.join(tmp, 'js/lib/scenario'));
const OPS = require(path.join(tmp, 'js/lib/ops'));
const cfg = require(path.join(tmp, 'js/lib/config')).load(cfgFile);

(async () => {
  SC.write(cfgFile, SC.blank('intro', { duration: 2 }));
  SC.write(cfgFile, SC.blank('ad', { duration: 10 }));
  const r = await OPS.askScenario(cfg, cfgFile, 'ad', 'Scene 1: Scout walks in. Narrator: "Meet Scout." Scout waves.');

  const p = fs.readFileSync(seen, 'utf8');
  assert.match(p, /1920x1080 px at 24 fps/);
  assert.match(p, /- scout: animations [^\n]*idle/, 'the characters and their animations');
  assert.match(p, /place inside this one \(nest-add\): intro/, 'the other scenarios');
  assert.match(p, /The user: Scene 1: Scout walks in/);

  assert.strictEqual(r.by, 'your command');
  assert.strictEqual(r.applied, 7);
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.errors[0], /^clip: there's no actor nobody/);
  assert.deepStrictEqual(r.missing, ['a wave: used idle']);
  assert.strictEqual(r.scenario.duration, 6);
  assert.deepStrictEqual(r.scenario.actors[0].clips.map((c) => [c.t, c.state]), [[0, 'idle'], [1, 'walk']]);
  assert.deepStrictEqual(r.scenario.actors[0].keys.x.map((k) => k.slice(0, 2)), [[1, 300], [3, 900]]);
  assert.deepStrictEqual(r.scenario.captions.map((c) => c.text), ['Meet Scout.']);
  // Nothing saved yet.
  assert.deepStrictEqual(SC.read(cfgFile, 'ad').actors, []);

  // An answer that only asks back changes nothing.
  const SA = require(path.join(tmp, 'js/lib/scenarioassist'));
  const q = SA.normalize({ reply: 'Who is the narrator?', changed: false, ops_json: '[{"do":"set","values":{"duration":3}}]', missing: [], beats: [] }, SC.read(cfgFile, 'ad'), { apply: SC.apply, normalize: SC.normalize });
  assert.strictEqual(q.scenario, null);
  const bad = SA.normalize({ reply: 'x', changed: true, ops_json: '{not json', missing: [], beats: [] }, SC.read(cfgFile, 'ad'), { apply: SC.apply, normalize: SC.normalize });
  assert.match(bad.errors[0], /weren't readable/);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('scenario assistant: ok');
})().catch((e) => { console.error(e); process.exit(1); });
