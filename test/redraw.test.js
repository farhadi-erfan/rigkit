// Parts linked to the drawing code (redraw.js): a changed drawing is drawn
// again by rigkit build (by its content, not file times); a part the drawing
// renamed is suggested as the same part, and relinking keeps its key, so its
// animation, labels and edits carry over.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-redraw-'));
fs.cpSync(path.join(ROOT, 'examples'), path.join(tmp, 'examples'), { recursive: true, filter: (f) => !/\/build(\/|$)/.test(f) && !/\/edits(\/|$)/.test(f) });
fs.copyFileSync(path.join(ROOT, 'rigkit.config.js'), path.join(tmp, 'rigkit.config.js'));
for (const d of ['js', 'python']) fs.symlinkSync(path.join(ROOT, d), path.join(tmp, d), 'dir');
fs.mkdirSync(path.join(tmp, 'node_modules')); fs.symlinkSync(ROOT, path.join(tmp, 'node_modules', 'rigkit'), 'dir');
const rk = (...a) => execFileSync(process.execPath, [BIN, ...a], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const chest = path.join(tmp, 'examples', 'chest');
const draw = path.join(chest, 'draw.py');
const code = (from, to) => fs.writeFileSync(draw, fs.readFileSync(draw, 'utf8').replace(from, to));
const check = () => { const r = spawnSync(process.execPath, [BIN, 'check'], { cwd: tmp, encoding: 'utf8' }); return r.stdout + r.stderr; };
const built = () => fs.readFileSync(path.join(tmp, 'examples', 'build', 'chest.rigkit.js'), 'utf8');

// First look: drawn from what it has (a stamp), nothing to redraw.
check();
assert.ok(fs.existsSync(path.join(chest, 'parts', '.drawn')));
// Where rigkit is doesn't count as a change (a project file's working copy, another
// computer, points at another folder), nor does a stamp from before that was so.
{
  const f = path.join(chest, 'parts', '.drawn'), src = fs.readFileSync(draw, 'utf8'), was = fs.readFileSync(f, 'utf8');
  assert.match(src, /^sys\.path\.insert\(/m);
  fs.writeFileSync(draw, src.replace(/^sys\.path\.insert\(.*$/m, "sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '/somewhere/else/python'))"));
  assert.ok(!/drawing code changed/.test(check()), 'rigkit in another folder: not a change');
  fs.writeFileSync(draw, src);
  fs.writeFileSync(f, require('crypto').createHash('sha1').update(src).digest('hex').slice(0, 16) + '\n');
  assert.ok(!/drawing code changed/.test(check())); assert.strictEqual(fs.readFileSync(f, 'utf8'), was, 'an older stamp is brought up to date');
}
assert.ok(!/redrew/.test(rk('build', '--only', 'chest')));
const lidMoves = (built().match(/p-lid/g) || []).length;
assert.ok(lidMoves > 0, 'the open animation moves the lid');
// A file time alone isn't a change (git doesn't keep times).
fs.utimesSync(draw, new Date(), new Date(Date.now() + 60000));
assert.ok(!/redrew/.test(rk('build', '--only', 'chest')));

// The lid gets a label and hand-edited shapes; then the drawing code calls it "top".
rk('label', 'part', 'chest', 'lid', 'Chest lid');
fs.mkdirSync(path.join(chest, 'edits', 'parts'), { recursive: true });
fs.copyFileSync(path.join(chest, 'parts', 'lid.svg'), path.join(chest, 'edits', 'parts', 'lid.svg'));
{ // a hand edit, added to the parts document (which holds its label too)
  const f = path.join(chest, 'edits', 'parts.json'), doc = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { 'rigkit-parts': 1 };
  fs.writeFileSync(f, JSON.stringify({ ...doc, parts: { ...(doc.parts || {}), lid: { shapes: true } } }));
}
code("Part('lid'", "Part('top'");
assert.match(check(), /chest: its drawing code changed/);
const out = rk('build', '--only', 'chest');
assert.match(out, /redrew chest/);
assert.match(out, /"top" looks like its old "lid" \(animation, name, edited shapes\): rigkit parts chest relink lid top/);
assert.ok(!/p-lid/.test(built()), 'renamed in the code, the lid lost its animation');

// Relinking keeps the key: the code's "top" is the part lid.
assert.match(rk('parts', 'chest', 'relink', 'lid', 'top'), /is the part "lid" now/);
assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(chest, 'edits', 'parts.json'), 'utf8')).names, { top: 'lid' });
const pe = JSON.parse(fs.readFileSync(path.join(chest, 'edits', 'parts.json'), 'utf8'));
assert.ok(pe.parts.top && pe.parts.top.shapes && !pe.parts.lid, 'its hand edits moved to the drawing\u2019s new name');
assert.ok(fs.existsSync(path.join(chest, 'edits', 'parts', 'top.svg')) && !fs.existsSync(path.join(chest, 'edits', 'parts', 'lid.svg')));
assert.match(rk('labels', 'chest'), /lid {2}"Chest lid"/);
rk('build', '--only', 'chest');
assert.strictEqual((built().match(/p-lid/g) || []).length, lidMoves, 'the animation plays on it again');
assert.match(fs.readFileSync(path.join(chest, 'parts', '.drawn'), 'utf8'), /^[0-9a-f]{16}\n$/);

// Drawing code that fails: the build stops and says so; the parts drawn before stay.
code("Part('top'", "Part(top_undefined");
const r = spawnSync(process.execPath, [BIN, 'build', '--only', 'chest'], { cwd: tmp, encoding: 'utf8' });
assert.notStrictEqual(r.status, 0);
assert.match(r.stderr, /the drawing code for chest failed[\s\S]*NameError[\s\S]*--no-redraw/);
assert.ok(fs.existsSync(path.join(chest, 'parts', 'top.svg')));
assert.match(rk('build', '--only', 'chest', '--no-redraw'), /chest:/);

fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
console.log('redraw: ok');
