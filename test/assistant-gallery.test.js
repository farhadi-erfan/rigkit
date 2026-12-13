// The studio's one assistant and the Generate gallery:
//  - a parts proposal that adds an option to a new group (eyes: open / sleep)
//    previews without what hangs on the hidden default (the pupils go with the eyes);
//  - images made elsewhere are recorded with their prompts, and notes and picks kept;
//  - the coordinator's answer becomes steps; a new character is fully set up;
//  - the gallery and the drawer are on their pages.
//   node test/assistant-gallery.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'js/lib/config'));
const A = require(path.join(ROOT, 'js/lib/assistant'));
const PA = require(path.join(ROOT, 'js/lib/partassist'));
const S = require(path.join(ROOT, 'js/lib/source'));
const OPS = require(path.join(ROOT, 'js/lib/ops'));

(async () => {
  // 1. Sleep eyes: the preview shows the new option, hides the eyes and the pupils on them.
  const cfg = C.load(path.join(ROOT, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const dir = path.dirname(ch.rig);
  const { ctx, state } = PA.context(dir, ch, C.readRig(ch), 'front', C.setupFor(cfg, ch));
  assert.ok(ctx.parts.some((p) => p.name === 'pupils' && p.parent === 'eyes'), 'the example cat has pupils on its eyes');
  const answer = {
    reply: 'Added sleepy eyes.', transforms: [], restyles: [], splits: [],
    shapes: [{ part: 'eyesSleep', new: true, parent: 'head', group: 'eyes', option: 'sleep', base_part: 'eyes', base_option: 'open', paths: [
      { d: 'M292 226 Q322 254 352 226', fill: 'none', stroke: '#3B2A20', stroke_width: 4.5 },
      { d: 'M375 229 Q399 255 423 229', fill: 'none', stroke: '#3B2A20', stroke_width: 4.5 },
    ] }],
  };
  const prop = PA.propose(A.partsNormalize(answer, ctx), dir, state, C.setupFor(cfg, ch));
  const shown = prop.preview.entries.map((e) => e[0].split('|').pop());
  assert.ok(shown.includes('eyesSleep'), 'the new option is shown');
  assert.ok(!shown.includes('eyes'), 'the default look it replaces is hidden');
  assert.ok(!shown.includes('pupils'), 'and so is what hangs on it (the pupils)');
  assert.ok(shown.includes('head') && shown.includes('mSmile') && !shown.includes('mOpen'), 'the rest as before');
  assert.deepStrictEqual(prop.set.expressions.eyes.options, { open: ['eyes'], sleep: ['eyesSleep'] });

  // 2. The gallery's record: images made elsewhere, with their prompt; notes and picks.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-gallery-'));
  const png = path.join(tmp, 'sheet.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const c = path.join(tmp, 'c'); fs.mkdirSync(c);
  const g = S.record(c, [png, png], { prompt: 'a model sheet', provider: 'chatgpt', at: '2026-11-17T21:40Z', notes: 'the approved design', picked: [1] });
  assert.strictEqual(g.id, 'g1'); assert.strictEqual(g.files.length, 2);
  assert.ok(fs.existsSync(path.join(c, g.files[1])));
  assert.strictEqual(g.at, '2026-11-17T21:40:00.000Z'); assert.deepStrictEqual(g.picked, [1]);
  assert.throws(() => S.record(c, [png], {}), /prompt/);
  assert.throws(() => S.record(c, [path.join(tmp, 'x.svg')], { prompt: 'p' }), /png, jpg or webp/);
  assert.throws(() => S.record(c, [png], { prompt: 'p', at: 'someday' }), /isn't a date/);
  S.mark(c, 'g1', { notes: 'build on this', picked: [2, 2, 9] });
  let r = S.read(c).generations[0];
  assert.strictEqual(r.notes, 'build on this'); assert.deepStrictEqual(r.picked, [2]);
  S.mark(c, 'g1', { notes: '', picked: [] });
  r = S.read(c).generations[0];
  assert.ok(!('notes' in r) && !('picked' in r), 'empty clears');
  assert.strictEqual(S.record(c, [png], { prompt: 'next' }).id, 'g2');
  S.choose(c, 'g1:2');
  assert.strictEqual(S.read(c).base.file, g.files[1]);

  // 3. The coordinator: its answer becomes steps the studio runs, cleaned up
  //    (a stand-in chat command answers, so nothing is paid).
  const said = { reply: 'Creating Shir, then three looks.', changed: [], choices: ['Yes, set it up', 'Not yet'], actions: [
    { do: 'new_character', name: 'shir', kind: 'side', character: null, prompt: null, count: null, area: null, message: null },
    { do: 'generate', name: null, kind: null, character: 'shir', prompt: 'a sorrowful lion, Ta’zieh', count: 9, area: null, message: null },
    { do: 'ask', name: null, kind: null, character: 'shir', prompt: null, count: null, area: 'nowhere', message: 'x' },
    { do: 'use', character: 'shir', pick: 'g1:1', view: 'front', column: '1/4' },
    { do: 'draw it yourself', name: null, kind: null, character: null, prompt: null, count: null, area: null, message: null },
  ] };
  const fake = path.join(os.tmpdir(), `rigkit-coord-${process.pid}.js`);
  fs.writeFileSync(fake, `const r = JSON.parse(require('fs').readFileSync(process.env.RIGKIT_CHAT_REQUEST, 'utf8')); if (!/new_character/.test(r.prompt) || !r.schema.properties.actions) process.exit(3); process.stdout.write(${JSON.stringify(JSON.stringify(said))});`);
  const co = await OPS.coordinate({ ...cfg, chat: { command: `"${process.execPath}" "${fake}"`, agent: false } }, { message: 'make a lion called Shir and give me three looks', character: 'cat', tab: 'generate' });
  fs.rmSync(fake, { force: true });
  assert.strictEqual(co.reply, said.reply);
  assert.deepStrictEqual(co.actions.map((x) => x.do), ['new_character', 'generate', 'use'], 'unknown steps and areas are dropped');
  assert.deepStrictEqual(co.actions[2].column, [1, 4]); assert.deepStrictEqual(co.choices, ['Yes, set it up', 'Not yet']);
  assert.strictEqual(co.actions[1].count, 4, 'at most 4 images a step');

  // 4. A new character is fully set up: draw.py, its rig and parts, and the config entry.
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-newchar-'));
  fs.writeFileSync(path.join(proj, 'rigkit.config.js'), `module.exports = {\n  ...require(${JSON.stringify(path.join(ROOT, 'js/presets/biped'))}),\n  characters: [\n  ],\n  out: 'rigkit-build',\n};\n`);
  const made = require(path.join(ROOT, 'js/lib/newchar')).create(path.join(proj, 'rigkit.config.js'), { name: 'Shir' });
  assert.strictEqual(made.name, 'shir'); assert.ok(made.added);
  delete require.cache[require.resolve(path.join(proj, 'rigkit.config.js'))];
  const cfg2 = C.load(path.join(proj, 'rigkit.config.js'));
  assert.deepStrictEqual(cfg2.characters.map((c) => c.name), ['shir'], 'the config lists it');
  assert.ok(fs.existsSync(path.join(proj, 'characters/shir/shir.rig.json')), 'its rig is drawn');
  assert.throws(() => require(path.join(ROOT, 'js/lib/newchar')).create(path.join(proj, 'rigkit.config.js'), { name: 'shir' }), /already/);
  // Making a reference shows it in Parts at once (parts/reference.json points at it).
  const shirDir = path.join(proj, 'characters/shir');
  // (fitting the image needs Pillow; CI may not have it)
  if (require('child_process').spawnSync('python3', ['-c', 'import PIL']).status === 0) {
    const rg = S.record(shirDir, [png], { prompt: 'a sheet' }); S.choose(shirDir, `${rg.id}:1`);
    S.use(shirDir, { view: 'front' });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(shirDir, 'parts/reference.json'), 'utf8')).image, '../reference-front.png');
  }
  fs.rmSync(proj, { recursive: true, force: true });

  // 5. The pages: the gallery on Generate, the drawer on the studio.
  const src = fs.readFileSync(path.join(ROOT, 'editor/source.html'), 'utf8');
  assert.ok(src.includes('id="gallery"') && src.includes('id="vGallery"') && /rigkit !== 'gen-run'/.test(src), 'the gallery, and Generate driven by the assistant');
  const studio = fs.readFileSync(path.join(ROOT, 'editor/studio.html'), 'utf8');
  assert.ok(/\/studio\/coordinate/.test(studio) && /gen-run/.test(studio) && /inScope\('parts'/.test(studio), 'the drawer: the coordinator, Generate, and areas that keep to their work');
  console.log('assistant and gallery: ok');
})().catch((e) => { console.error(e); process.exit(1); });
