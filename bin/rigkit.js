#!/usr/bin/env node
// rigkit command line. Run `rigkit help`.
'use strict';
const fs = require('fs');
const path = require('path');
const { load, readRig, setupFor } = require('../js/lib/config');
const rive = require('../js/lib/rive');
const svg = require('../js/lib/svg');
const { serve } = require('../js/lib/serve');
const stamp = require('../js/lib/stamp');

const KIT = path.join(__dirname, '..');
const HELP = `rigkit - vector characters drawn in code, rigged and animated in Rive
(the .riv is the product; it needs your own \`rive login\`. The SVG is an emergency fallback.)

  rigkit init [name] [--topdown]
                             start a project here: rigkit.config.js and a
                             starter character in characters/<name>/draw.py
                             (--topdown: a top-down one, seen from three sides)
  rigkit build [options]     build every character in rigkit.config.js:
                               <out>/<name>.riv         THE PRODUCT: the Rive file, published
                                                        by the Rive CLI (needs \`rive login\`)
                               <out>/<name>.riv.json    its stamp: the scene it came from
                               <out>/<name>/scene.rml   the Rive source
                               <out>/<name>.rigkit.js   metadata + the SVG fallback (emergencies only)
                             Fails if the Rive CLI isn't signed in: run \`rive login\`
                             yourself (only you can), then build again.
      --no-publish             check the Rive markup but don't publish: the .riv
                               files stay OUT OF DATE (loud warning)
      --svg-only               skip the Rive CLI entirely: the .riv files stay
                               OUT OF DATE (loud warning)
      --only <name>            one character
      --config <file>          another config file
  rigkit check [--config f]  exit 1 if any character's .riv (or its copy at \`riv\`) is
                             missing, unstamped or older than its rig.json / config;
                             run it in tests and CI, and before calling art work done
  rigkit demo [--port 8790]  page with every built character and every state
  rigkit editor [--port 8791] [dir]
                             the parts editor, for folders made by draw.py --parts
  rigkit source <step> <dir> ...
                             reference artwork for the character in <dir>,
                             recorded in <dir>/source/source.json (the editor's
                             Source page uses the same record):
      import <dir> <file>        a still image or a video (video: ffmpeg)
        [--frame N | --time T]   ... and pick a frame of it right away
      frame <dir> --frame N | --time T
                                 pick a frame by index or time (12.5, 0:12.5)
      generate <dir> --prompt "..." [--count 2] [--reference base|<file>]
               [--provider openai|gemini|placeholder] [--model M]
               [--quality low|medium|high] [--shape square|landscape|portrait]
               [--turnaround [biped|topdown]]
                                 AI alternatives. Providers use YOUR key from
                                 the environment or a git-ignored .env
                                 (OPENAI_API_KEY, GEMINI_API_KEY); each image is
                                 a paid request. Default provider: \`generate\`
                                 in rigkit.config.js (a provider or a command).
                                 --turnaround: the prompt is a description, sent
                                 as a front + side (or top-down) model sheet
      providers [dir]            which providers are ready (keys set?)
      choose <dir> image | frame:<N> | <generation>:<n>
                                 the image to draw from (e.g. g1:2)
      use <dir> [--view front] [--stage 700x1000] [--no-trim] [--column i/n]
                                 fit it onto the stage as reference-<view>.png
                                 (a plain background round it is trimmed first;
                                 --column 2/2: just the right half of a sheet)
      status <dir>               what's recorded
  rigkit skill [dir]         install the Claude Code skill in <dir>/.claude/skills
                             (default: this project)

Docs: README.md in the rigkit folder (${KIT}).`;

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => args.includes(name);
const opt = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const VALUED = ['--only', '--config', '--port', '--frame', '--time', '--prompt', '--count', '--reference', '--view', '--stage', '--provider', '--model', '--column', '--quality', '--shape'];
const positional = () => args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && VALUED.includes(all[i - 1])) && !(i > 0 && all[i - 1] === '--turnaround' && ['biped', 'topdown'].includes(a)));

function artModule(name, art) {
  return (
    `// Generated by rigkit build: ${name}'s animated SVG and what a runtime needs to\n` +
    `// drive it (and its .riv, if published). Load after rigkit.js, or require() it.\n` +
    `(function (g) {\n  const art = ${JSON.stringify(art)};\n` +
    `  ((g.rigkit = g.rigkit || {}).art = g.rigkit.art || {})[${JSON.stringify(name)}] = art;\n` +
    `  if (typeof module === 'object' && module.exports) module.exports = art;\n` +
    `})(typeof globalThis !== 'undefined' ? globalThis : window);\n`
  );
}

const LOGIN = 'Run `rive login` yourself (only you can: it signs in to your Rive account), then run `rigkit build` again.';

// A warning nobody can miss.
function loud(lines) {
  const w = Math.max(...lines.map((l) => l.length)) + 4;
  const bar = '!'.repeat(w);
  console.error(['', bar, ...lines.map((l) => `! ${l.padEnd(w - 4)} !`), bar, ''].join('\n'));
}

// Characters whose .riv doesn't match their current rig and config.
function stale(cfg) {
  return stamp.check(cfg).filter((r) => r.problem);
}

function build() {
  const cfg = load(opt('--config'));
  const only = opt('--only');
  const chars = cfg.characters.filter((c) => !only || c.name === only);
  if (!chars.length) throw new Error(only ? `no character "${only}" in the config` : 'the config lists no characters');
  // Rive is the output; skipping it has to be asked for.
  if (flag('--no-rive')) console.error('rigkit: --no-rive is now --svg-only (it skips the .riv, which then goes out of date).');
  if (flag('--publish')) console.error('rigkit: --publish is the default now; you can leave it out.');
  const svgOnly = flag('--svg-only') || flag('--no-rive');
  const publish = !svgOnly && !flag('--no-publish');
  if (!svgOnly) {
    const st = rive.status();
    if (!st.installed) throw new Error('the Rive CLI is not installed. rigkit builds Rive files with it: install it (https://rive.app/docs/cli), run `rive login`, then `rigkit build`.');
    if (publish && !st.ok) throw new Error(`the Rive CLI is not signed in (${st.error}), so it can't publish the .riv files.\n${LOGIN}\nNothing was built. (\`rigkit build --no-publish\` checks the Rive markup without publishing, but leaves every .riv out of date.)`);
  }
  fs.mkdirSync(cfg.out, { recursive: true });
  const rel = (p) => path.relative(process.cwd(), p);
  for (const ch of chars) {
    const rig = readRig(ch);
    const setup = setupFor(cfg, ch);
    const dir = path.join(cfg.out, ch.name);
    const r = rive.build(rig, setup, ch, dir, { check: !svgOnly, publish });
    console.log(`${ch.name}: ${rel(path.join(dir, 'scene.rml'))}${svgOnly ? ' (not checked: --svg-only)' : ` (checked; preview ${rel(path.join(dir, 'build', ch.name + '.png'))})`}`);
    const art = svg.build(rig, setup, ch, r.frame, r.scene);
    const file = path.join(cfg.out, `${ch.name}.rigkit.js`);
    fs.writeFileSync(file, artModule(ch.name, art));
    console.log(`${ch.name}: ${rel(file)} (metadata + SVG fallback, ${fs.statSync(file).size} bytes)`);
    if (r.riv) {
      const dest = path.join(cfg.out, `${ch.name}.riv`);
      fs.copyFileSync(r.riv, dest);
      stamp.write(dest, { name: ch.name, artboard: ch.artboard, scene: r.scene });
      console.log(`${ch.name}: ${rel(dest)} + ${rel(stamp.stampOf(dest))}`);
      if (ch.riv) {
        fs.mkdirSync(path.dirname(ch.riv), { recursive: true });
        fs.copyFileSync(r.riv, ch.riv);
        fs.copyFileSync(stamp.stampOf(dest), stamp.stampOf(ch.riv));
        console.log(`${ch.name}: copied to ${rel(ch.riv)} (+ stamp)`);
      }
    }
  }
  if (!publish) {
    const bad = stale(cfg).filter((r) => chars.some((c) => c.name === r.name));
    loud([
      `NOT PUBLISHED (${svgOnly ? '--svg-only' : '--no-publish'}): the Rive files are not up to date.`,
      ...bad.map((r) => `  ${r.name}: ${rel(r.riv)}: ${r.problem}`),
      'The SVG is only an emergency fallback: don\'t test or ship on it.',
      LOGIN.replace('then run `rigkit build` again', 'then run `rigkit build` (without the flag)'),
    ]);
  }
}

function check() {
  const cfg = load(opt('--config'));
  const rows = stamp.check(cfg);
  const rel = (p) => path.relative(process.cwd(), p);
  for (const r of rows) console.log(`${r.problem ? 'FAIL' : 'ok  '}  ${r.name}: ${rel(r.riv)}${r.problem ? ': ' + r.problem : ''}`);
  // A rig.json older than its draw script is likely stale too (not proof: git doesn't keep times).
  for (const ch of cfg.characters) {
    const draw = path.join(path.dirname(ch.rig), 'draw.py');
    if (fs.existsSync(draw) && fs.existsSync(ch.rig) && fs.statSync(draw).mtimeMs > fs.statSync(ch.rig).mtimeMs + 1000) console.log(`note  ${ch.name}: ${rel(draw)} is newer than ${rel(ch.rig)}: run it first?`);
  }
  const bad = rows.filter((r) => r.problem);
  if (bad.length) {
    console.error(`\nrigkit check: ${bad.length} problem(s). The .riv is the product: rebuild and publish with \`rigkit build\` (needs \`rive login\`, which only you can do).`);
    process.exitCode = 1;
  } else console.log('\nrigkit check: every .riv matches its rig and config.');
}

function init() {
  const name = (positional()[0] || 'buddy').toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cfgFile = path.resolve('rigkit.config.js');
  const charDir = path.resolve('characters', name);
  if (fs.existsSync(path.join(charDir, 'draw.py'))) throw new Error(`characters/${name}/draw.py already exists`);
  fs.mkdirSync(charDir, { recursive: true });
  const kitRel = path.relative(charDir, path.join(KIT, 'python')).split(path.sep).join('/');
  const top = flag('--topdown');
  const starter = fs.readFileSync(path.join(KIT, 'templates', top ? 'topdown.py' : 'draw.py'), 'utf8').replace(/__NAME__/g, name).replace(/__KIT_PYTHON__/g, kitRel);
  fs.writeFileSync(path.join(charDir, 'draw.py'), starter);
  console.log(`wrote characters/${name}/draw.py`);
  // A key for the image providers may go in .env: keep it out of git.
  const gi = path.resolve('.gitignore');
  const ignore = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  if (!/^\.env$/m.test(ignore)) {
    fs.writeFileSync(gi, ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + '# API keys for rigkit source generate (never commit them)\n.env\n');
    console.log(`${ignore ? 'added .env to' : 'wrote'} .gitignore`);
  }
  const preset = top ? 'topdown' : 'biped';
  const presetAbs = path.join(KIT, 'js', 'presets', preset);
  const presetRel = path.relative(process.cwd(), presetAbs).split(path.sep).join('/');
  const presetPath = presetRel.startsWith('../../..') ? presetAbs : presetRel.startsWith('.') ? presetRel : './' + presetRel;
  const entry = top ? `    { rig: 'characters/${name}/${name}.rig.json' },` : `    { rig: 'characters/${name}/${name}.rig.json', options: { look: 2.5 } },`;
  if (fs.existsSync(cfgFile)) {
    console.log(`rigkit.config.js exists; add this to its characters:\n${entry}`);
  } else {
    fs.writeFileSync(
      cfgFile,
      `// rigkit project: which characters to build and how they move (see rigkit's README).\n` +
        `let preset;\ntry {\n  preset = require('rigkit/presets/${preset}');\n} catch (e) {\n  preset = require(${JSON.stringify(presetPath)}); // rigkit not installed: use its folder\n}\n\n` +
        `// The .riv files are the product: \`rigkit build\` publishes them (it needs your\n// own \`rive login\`) and \`rigkit check\` fails while any is missing or stale.\n// The SVG it also writes is only an emergency fallback.\n` +
        `//\n// Reference images from AI (rigkit source generate, the editor's Source page):\n// uncomment \`generate\` and put your key in your shell or in .env (git-ignored):\n// OPENAI_API_KEY for 'openai', GEMINI_API_KEY for 'gemini'. rigkit never stores it.\n` +
        `module.exports = {\n  ...preset, // ${top ? 'states, poses, the facing input (0 down, 1 up, 2 right, 3 left), centre anchor' : 'states, poses, mouth switch, inputs (lookX, lookY, dir, holding)'}\n  characters: [\n${entry}\n  ],\n  out: 'rigkit-build',\n  // generate: 'openai', // or 'gemini', 'placeholder', or a command of your own\n};\n`,
    );
    console.log('wrote rigkit.config.js');
  }
  console.log(`\nNext:\n  rive login                                     # once, yourself: publishing the .riv needs it (only you can sign in)\n  rigkit source generate characters/${name} --provider openai --turnaround --prompt "your character"\n                                                 # optional: a reference image from AI (your OPENAI_API_KEY or\n                                                 # GEMINI_API_KEY in your shell or .env; each image is billed to you)\n  python3 characters/${name}/draw.py --preview   # draw; look at preview-*.png\n  rigkit build                                   # publish ${name}.riv (fails until \`rive login\`)\n  rigkit demo                                    # every state, played from the .riv\n  rigkit check                                   # must pass before the art is done\n\nRive is the product. The SVG rigkit also writes is only an emergency fallback: don't test on it.`);
}

async function source() {
  const S = require('../js/lib/source');
  const [step, dirArg, fileArg] = positional();
  if (step === 'providers') {
    const G = require('../js/lib/generate');
    const conf = S.generator(path.resolve(dirArg || '.'));
    const env = G.loadEnv(conf.root);
    for (const p of G.available()) console.log(`${p.ready ? 'ready  ' : 'no key '} ${p.name.padEnd(12)} ${p.label}${p.needs ? `  (${p.needs}${p.ready ? ' set' : ' not set'}; model ${p.model})` : ''}`);
    console.log(`configured: ${conf.command || '(none: pass --provider)'}` + (env ? `; read ${path.relative(process.cwd(), env)}` : ''));
    if (env && !G.envIgnored(conf.root)) console.log('WARNING: .env is not git-ignored: add .env to .gitignore so a key is never committed.');
    return;
  }
  if (!step || !dirArg) return console.log(HELP);
  const dir = path.resolve(dirArg);
  if (!fs.existsSync(dir)) throw new Error(`no folder ${dirArg}`);
  const r = (p) => path.relative(process.cwd(), path.join(dir, p)) || '.';
  const frameOpts = () => (opt('--frame') != null ? { index: +opt('--frame') } : opt('--time') != null ? { time: opt('--time') } : null);
  const showFrame = (f) => console.log(`frame ${f.index} (${f.time}s): ${r(f.file)}`);
  if (step === 'import') {
    if (!fileArg) throw new Error('rigkit source import <dir> <image or video>');
    const s = S.importMedia(dir, path.resolve(fileArg));
    const m = s.media;
    console.log(`imported ${m.kind}: ${r(m.file)}` + (m.kind === 'video' ? ` (${m.frames} frames, ${m.fps} fps, ${m.duration.toFixed(2)}s)` : ''));
    if (m.kind === 'video' && frameOpts()) showFrame(S.pickFrame(dir, frameOpts()));
  } else if (step === 'frame') {
    if (!frameOpts()) throw new Error('give --frame <index> or --time <seconds | mm:ss.ms>');
    showFrame(S.pickFrame(dir, frameOpts()));
  } else if (step === 'generate') {
    let turn = flag('--turnaround') ? 'biped' : null;
    const ti = args.indexOf('--turnaround');
    if (turn && ['biped', 'topdown'].includes(args[ti + 1])) turn = args[ti + 1];
    const count = +opt('--count', 2);
    const g = await S.generate(dir, { prompt: opt('--prompt'), count, reference: opt('--reference', null), provider: opt('--provider'), model: opt('--model'), turnaround: turn, quality: opt('--quality'), shape: opt('--shape') });
    console.log(`${g.id}: ${g.files.length} alternative(s) from ${g.provider}${g.model ? ' ' + g.model : ''}` + (g.reference ? `, starting from ${g.reference}` : ''));
    g.files.forEach((f, i) => console.log(`  ${g.id}:${i + 1}  ${r(f)}`));
    console.log(`choose one: rigkit source choose ${dirArg} ${g.id}:1`);
  } else if (step === 'choose') {
    const b = S.choose(dir, fileArg);
    console.log(`base: ${r(b.file)}`);
  } else if (step === 'use') {
    const stage = opt('--stage', '700x1000').split('x').map(Number);
    if (stage.length !== 2 || stage.some((n) => !(n > 0))) throw new Error('--stage is WIDTHxHEIGHT, e.g. 600x600');
    const col = opt('--column') ? opt('--column').split('/').map(Number) : null;
    const u = S.use(dir, { view: opt('--view', 'front'), stage, trim: !flag('--no-trim'), column: col });
    console.log(`wrote ${r(u.file)} (${stage.join('x')}) from ${u.base.file}`);
  } else if (step === 'status') {
    const s = S.read(dir);
    if (s.media) console.log(`media: ${s.media.kind} ${s.media.file}`);
    for (const f of s.frames || []) console.log(`frame:${f.index}  ${f.time}s  ${f.file}`);
    for (const g of s.generations || []) console.log(`${g.id}: ${g.provider ? '[' + g.provider + '] ' : ''}"${g.description || g.prompt}"${g.reference ? ` (reference ${g.reference})` : ''}\n` + g.files.map((f, i) => `  ${g.id}:${i + 1}  ${f}`).join('\n'));
    console.log(`base: ${s.base ? s.base.file : '(none chosen)'}`);
    for (const [v, u] of Object.entries(s.uses || {})) console.log(`reference-${v}: ${u.file} from ${u.base.file}`);
  } else throw new Error(`unknown step "${step}" (import, frame, generate, choose, use, status)`);
}

function skill() {
  const dest = path.resolve(positional()[0] || '.', '.claude', 'skills', 'rigkit');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(path.join(KIT, 'skill', 'rigkit'))) fs.copyFileSync(path.join(KIT, 'skill', 'rigkit', f), path.join(dest, f));
  console.log(`installed the rigkit skill in ${path.relative(process.cwd(), dest) || '.'}`);
}

try {
  if (cmd === 'build') build();
  else if (cmd === 'check') check();
  else if (cmd === 'init') init();
  else if (cmd === 'skill') skill();
  else if (cmd === 'source') source().catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  else if (cmd === 'demo') {
    let out = path.resolve('rigkit-build');
    let root = process.cwd();
    try {
      ({ out, root } = load(opt('--config')));
    } catch (e) {
      /* no config: the default folder */
    }
    serve({ root, out, port: +opt('--port', 8790), page: 'demo/index.html' });
  } else if (cmd === 'editor') {
    serve({ root: path.resolve(positional()[0] || '.'), out: '', port: +opt('--port', 8791), page: 'editor/editor.html' });
  } else console.log(HELP);
} catch (e) {
  console.error('rigkit:', e.message);
  process.exit(1);
}
