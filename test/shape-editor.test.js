// The shared shape editor (editor/shape-editor.js): its path parser and writer
// keep a drawing exactly (absolute commands), and both studio tabs load it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'editor/shape-editor.js'), 'utf8');
const win = {};
vm.runInNewContext(src, { window: win, document: {}, DOMPoint: class {}, console });
const { parseD, writeD } = win.ShapeEditor;
assert.ok(parseD && writeD, 'ShapeEditor exports parseD and writeD');

const nums = (d) => (d.match(/-?\d*\.?\d+(e-?\d+)?/gi) || []).map(Number);
const same = (a, b, m) => { const x = nums(a), y = nums(b); assert.strictEqual(x.length, y.length, m); x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 1e-6, `${m}: ${v} vs ${y[i]}`)); };

// Absolute curves round-trip unchanged.
const d1 = 'M10 10 C20 0 40 0 50 10 C60 20 60 40 50 50 L10 50 Z';
const s1 = parseD(d1);
assert.strictEqual(s1.length, 1, 'one subpath');
assert.ok(s1[0].closed, 'closed');
same(writeD(s1), 'M10 10 C20 0 40 0 50 10 C60 20 60 40 50 50 L10 50 L10 10 Z', 'round trip (the closing segment is written out)');
assert.strictEqual(writeD(parseD(writeD(s1))), writeD(s1), 'stable');

// Relative and shorthand commands come back as the same shape in absolute form.
const s2 = parseD('m0 0 h10 v10 h-10 z M20 20 l5 5');
assert.strictEqual(s2.length, 2, 'two subpaths');
assert.ok(s2[0].closed && !s2[1].closed, 'first closed, second open');
const back = parseD(writeD(s2));
assert.deepStrictEqual(back.map((x) => x.nodes.length), s2.map((x) => x.nodes.length), 'node counts kept');

// Both tabs use it.
for (const f of ['editor/studio.html', 'editor/editor.html']) assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes('/rigkit/editor/shape-editor.js'), f);
console.log('shape-editor ok');
