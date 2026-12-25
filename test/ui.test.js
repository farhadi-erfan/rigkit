// The studio's shared look (editor/ui.css, editor/ui.js) and the Parts and Rig
// tabs built on it: Layers on the left, Properties on the right with hot text,
// help in tooltips and a "?" list. Layers show each part's display label
// (layers.json carries it, as the CLI's parts list and the studio use).
//   node test/ui.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const ED = path.join(ROOT, 'editor');
const read = (f) => fs.readFileSync(path.join(ED, f), 'utf8');

// ui.js: one global, UI, with the shared controls.
const ctx = { window: {}, document: {}, setTimeout };
vm.createContext(ctx);
vm.runInContext(read('ui.js'), ctx);
const UI = ctx.window.UI;
for (const k of ['esc', 'fmt', 'scrub', 'typeIn', 'wireHot', 'hot', 'toast', 'win', 'confirm', 'form', 'menu', 'shortcuts']) assert.strictEqual(typeof UI[k], 'function', `UI.${k}`);
assert.strictEqual(UI.esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
assert.strictEqual(UI.fmt(1.23456), '1.23');
const h = UI.hot(12.5, { key: 'x' }, 'Position X');
assert.ok(/class="hot"/.test(h) && /data-key="x"/.test(h) && /role="spinbutton"/.test(h) && />12\.5</.test(h), h);

// The pages: the studio's hot text and toasts are the shared ones; Parts and
// Rig have Layers left, Properties right, and a "?" list.
const studio = read('studio.html'), editor = read('editor.html');
assert.ok(/const hotDown = \(ev, h\) => UI\.scrub\(ev, h, HOT\)/.test(studio), 'Animate scrubs with UI.scrub');
assert.ok(/const toast = \(text\) => UI\.toast\(text\)/.test(studio), 'the studio toasts with UI.toast');
assert.ok(!/function hotDown\(|function typeIn\(/.test(studio), 'no second copy of hot text in the studio');
for (const id of ['id="left" class="panel"', 'id="right" class="panel"', 'class="tbar"', 'id="props" class="props"', 'id="help"', '/rigkit/editor/shape-editor.js']) assert.ok(editor.includes(id), `Parts: ${id}`);
assert.ok(/UI\.wireHot\(\$\('props'\), PHOT\)/.test(editor), 'Parts: Transform is hot text');
assert.ok(!editor.includes('id="vhelp"') && !editor.includes('<h2>Keys</h2>'), 'Parts: the long help text moved into the "?" lists');
assert.ok(/every state and animation/.test(editor), 'isolation mode says its edits change every state');
for (const id of ['id="jLeft" class="panel"', 'id="jSide" class="panel"', 'id="jSel" class="props"', 'id="jHelp"']) assert.ok(studio.includes(id), `Rig: ${id}`);
// Behavior: the same layout (left panel, toolbar over the graph, Properties with Save in its foot).
for (const id of ['id="bLeft" class="panel"', 'class="layers" id="bNodes"', 'id="bSide" class="panel"', 'id="bIns" class="props"', 'aria-label="Behavior tools"', 'id="bHelp"']) assert.ok(studio.includes(id), `Behavior: ${id}`);
const btab = read('behavior-tab.js');
assert.ok(btab.includes('function nodesList') && btab.includes('function bHelp'), 'Behavior: the nodes list and the ? window');
assert.ok(!btab.includes("Click a node or an edge to edit it. Double-click the graph"), 'Behavior: the standing help paragraph is in the ? window');
// Generate (source.html): Import and Generated left, the chosen image in the middle, Properties right; help behind "?".
const source = read('source.html');
for (const id of ['/rigkit/editor/ui.css', '/rigkit/editor/ui.js', 'id="sLeft" class="panel"', 'id="sSide" class="panel"', 'class="props"', 'class="tbar"', 'id="sHelp"', 'id="baseCap"']) assert.ok(source.includes(id), `Generate: ${id}`);
for (const id of ['id="provider"', 'id="turn"', 'id="prompt"', 'id="count"', 'id="useRef"', 'id="gen"', 'id="view"', 'id="sw"', 'id="sh"', 'id="col"', 'id="use"', 'id="file"', 'id="link"', 'id="linkGo"', 'id="seek"', 'id="pick"']) assert.ok(source.includes(id), `Generate keeps ${id}`);
assert.ok(!source.includes('<h2>1 · Image or video</h2>') && /UI\.win\(\{ title: 'Generate: how it works'/.test(source), 'Generate: the standing help text is in the ? window');
// Build: a toolbar, Status and Log panels; "What rigkit check sees" is in the ? list.
for (const id of ['aria-label="Project steps"', 'class="panel" id="bStatus"', 'class="panel" id="bLogBox"', 'id="buildHelp"', 'id="bSum"', 'id="logClear"']) assert.ok(studio.includes(id), `Build: ${id}`);
assert.ok(!studio.includes('class="btools"') && /function buildHelp\(\)/.test(studio), 'Build: the shared toolbar, and the help in the ? list');
assert.ok(/UI\.wireHot\(\$\('jSel'\), JHOT\)/.test(studio), 'Rig: Anchor Point and Bend are hot text');
assert.ok(!studio.includes('id="pBar"'), 'Parts: the assistant button is in the Parts toolbar');

// Windows: one style. No native confirm/prompt/alert anywhere in the studio; the
// Build windows, New state and the keyframe menu use UI.win/UI.form/UI.menu; the
// docked assistants and the timing table have the windows' title bar.
for (const f of fs.readdirSync(ED).filter((f) => /\.(html|js)$/.test(f))) {
  const code = read(f).replace(/\/\/.*$/gm, '');
  assert.ok(!/(^|[^.\w])(?<!function )(confirm|prompt|alert)\(/m.test(code) && !/window\.(confirm|prompt|alert)\(/.test(code), `${f}: a native confirm/prompt/alert`);
}
const uijs = read('ui.js');
assert.ok(/function trap\(e, root\)/.test(uijs) && /e\.key === 'Tab'\) trap\(e, d\)/.test(uijs), 'UI.win keeps the focus inside');
assert.ok(!studio.includes('id="dlg"') && !studio.includes('id="aForm"') && !studio.includes('showModal'), 'the studio has no windows of its own');
assert.ok(/UI\.form\(\{\s*title: 'New state'/.test(studio) && /UI\.form\(\{\s*title: 'New character'/.test(studio) && /UI\.menu\(x, y,/.test(studio), 'New state, New character and the keyframe menu are the shared ones');
// One assistant, opened from the header on every tab: a docked window with an
// area for each step, and the header names the AI once (no other AI labels).
assert.ok(/<aside id="asst" class="dock"[^>]*>\s*<div class="wbar">/.test(studio), 'the assistant: a docked window');
assert.ok(/<button[^>]*id="asstBtn"[^>]*aria-controls="asst"/.test(studio.split('<main>')[0]), 'the assistant opens from the header');
for (const a of ['generate', 'parts', 'animate', 'behavior', 'any']) assert.ok(studio.includes(`data-area="${a}"`) && studio.includes(`data-pane="${a}"`), `assistant area ${a}`);
for (const id of ['chatIn', 'pChatIn', 'bChatIn', 'gChatIn', 'xChatIn']) assert.ok(new RegExp(`<aside id="asst"[\\s\\S]*id="${id}"[\\s\\S]*</aside>`).test(studio), `${id} is in the assistant`);
assert.ok(!/id="(chatOpen|bChatOpen|aiWho|agentWho|chat|pchat|bchat)"/.test(studio), 'no per-tab assistants or extra AI labels');
assert.ok(studio.includes('<div class="wbar"><span class="wtitle">Timing table'), 'the timing table has the title bar');

// layers.json: a label for every part (edits/labels.json, else made from its id).
const C = require(path.join(ROOT, 'js/lib/config'));
const OPS = require(path.join(ROOT, 'js/lib/ops'));
const cfg = C.load(path.join(ROOT, 'rigkit.config.js'));
const ch = (cfg.characters || []).find((c) => c.name === 'cat');
assert.ok(ch, 'the example cat is in rigkit.config.js');
{
  const L = OPS.layers(cfg, ch);
  const all = [];
  const walk = (n) => { all.push(n); n.children.forEach(walk); };
  Object.values(L.views).forEach(walk);
  assert.ok(all.length > 5 && all.every((n) => typeof n.label === 'string' && n.label), 'every layer has a label');
  const ear = all.find((n) => n.name === 'earL');
  assert.ok(ear && ear.label === 'Left ear', ear && ear.label);
}
// Parts: shift-click adds parts to the selection; moves act on all of them.
assert.ok(/pick\(vis\[0\], ev\.shiftKey\)/.test(editor), 'shift-click in Layers adds to the selection');
assert.ok(/if \(ev\.shiftKey\) \{ pick\(n, true\)/.test(editor), 'shift-click on the stage adds to the selection');
assert.ok(/for \(const \[e, l, t\] of drag\.at\)/.test(editor), 'dragging moves every selected part');
assert.ok(/Shift\+click/.test(editor), 'the keys list names shift-click');
// A top-level function is already window.<name>: "window.f = (...) => f(...)" replaces it with itself (endless calls).
for (const f of fs.readdirSync(ED).filter((x) => /\.(html|js)$/.test(x))) {
  const src = read(f);
  for (const m of src.matchAll(/window\.(\w+)\s*=\s*\([^)]*\)\s*=>\s*(\w+)\(/g)) {
    assert.ok(!(m[1] === m[2] && new RegExp(`(^|\\n)(async\\s+)?function\\s+${m[1]}\\b`).test(src)), `${f}: window.${m[1]} wraps the top-level function of the same name and calls itself forever`);
  }
}
console.log('ui: ok');
