// The studio's themes (editor/theme.css, editor/theme.js): every colour the
// studio's pages use is a theme variable, every variable they use is defined
// in both themes, and the pairs people read (text, keyframes, chips, the
// playhead, selections) have enough contrast (WCAG: 4.5 for text, 3 for marks).
//   node test/theme.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ED = path.join(__dirname, '..', 'editor');
const css = fs.readFileSync(path.join(ED, 'theme.css'), 'utf8');

// The variables of a block (light: :root, dark: html[data-theme="dark"]).
const block = (sel) => {
  const i = css.indexOf(sel);
  assert.ok(i >= 0, sel);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const light = block(':root, html[data-theme="light"]');
const dark = block('html[data-theme="dark"]');
assert.deepStrictEqual(Object.keys(dark).sort(), Object.keys(light).sort(), 'both themes define the same variables');
const stages = ['light', 'dark', 'checker'].map((s) => block(s === 'light' ? ':root, html[data-stage="light"]' : `html[data-stage="${s}"]`));
for (const s of stages) assert.deepStrictEqual(Object.keys(s).sort(), Object.keys(stages[0]).sort(), 'every stage defines the same variables');
const defined = new Set([...Object.keys(light), ...Object.keys(stages[0])]);

// WCAG contrast of two #rgb / #rrggbb colours.
const rgb = (h) => { h = h.replace('#', ''); if (h.length <= 4) h = [...h.slice(0, 3)].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
const lum = (h) => { const [r, g, b] = rgb(h).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [foreground, background, minimum, what]
const PAIRS = [
  ['--ink', '--bg', 4.5, 'text on the window'], ['--ink', '--panel', 4.5, 'text on panels'], ['--ink', '--field', 4.5, 'text on buttons and inputs'],
  ['--muted', '--panel', 4.5, 'secondary text'], ['--muted', '--field', 4.5, 'secondary text on fields'], ['--faint', '--panel', 3, 'hints and icons'],
  ['--on-accent', '--accent', 4.5, 'selected tabs, state chips, primary buttons'], ['--accent-ink', '--panel', 4.5, 'accent text'],
  ['--ink', '--sel', 4.5, 'a selected row'], ['--ink', '--hover', 4.5, 'a hovered row'], ['--ink', '--you', 4.5, 'your chat messages'],
  ['--edit', '--panel', 4.5, 'edited, as text'], ['--edit', '--sum', 3, 'edited part rows'],
  ['--warn-ink', '--warn-bg', 4.5, 'warnings'], ['--err-ink', '--err-bg', 4.5, 'errors'], ['--err', '--panel', 4.5, 'error text'], ['--ok', '--panel', 3, 'the ✓ mark'], ['--ok', '--ok-bg', 3, 'up to date'],
  ['--ink', '--sum', 4.5, 'timeline part rows'], ['--ink', '--track', 4.5, 'timeline channel rows'], ['--muted', '--ruler', 4.5, 'the ruler\'s frame numbers'],
  ['--key|--key-line', '--track', 3, 'a keyframe on its row (its fill or its outline)'], ['--accent', '--track', 3, 'a selected keyframe'], ['--key-sum', '--sum', 3, 'a part row\'s keyframes'],
  ['--curve', '--track', 3, 'the value curve'], ['--playhead', '--track', 3, 'the playhead'], ['--playhead', '--sum', 3, 'the playhead on part rows'],
  ['--line', '--field', 1.3, 'borders (decorative)'], ['--accent', '--field', 3, 'the selected chip and outlines'],
  ['--log-ink', '--log-bg', 4.5, 'the build log'],
  ['--blue-ink', '--panel', 4.5, 'blue text'], ['--blue-ink', '--field', 4.5, 'blue text on fields'], ['--on-blue', '--blue', 4.5, 'text on a blue chip'],
  ['--ink', '--tag-bg', 4.5, 'tags'], ['--sel-line', '--panel', 1.3, 'a selected row\'s edge (decorative)'], ['--focus', '--panel', 3, 'the focus ring'], ['--focus', '--field', 3, 'the focus ring on fields'],
  ['--on-accent', '--accent-hover', 4.5, 'a hovered primary button'], ['--accent-ink', '--field', 4.5, 'accent text on fields'],
];
const bad = [];
for (const [name, T] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg, min, what] of PAIRS) {
    const c = Math.max(...fg.split('|').map((f) => contrast(T[f], T[bg])));
    if (c < min) bad.push(`${name}: ${what} (${fg} on ${bg}) ${c.toFixed(2)} < ${min}`);
  }
}
for (const [i, s] of stages.entries()) {
  const c = contrast(s['--stage-ink'], s['--stage']);
  if (c < 4.5) bad.push(`stage ${['light', 'dark', 'checker'][i]}: labels on the stage ${c.toFixed(2)}`);
}
assert.deepStrictEqual(bad, [], bad.join('\n'));

// The pages: theme.css and theme.js in the head, no colours of their own in
// their styles (but the vector editor's handles, drawn on the art), and no
// variable the themes don't define.
const ALLOWED = new Set(['#e0382a', '#2b6cb0']); // Edit shapes: the selected path and its handles, over the art in any theme
for (const page of ['studio.html', 'editor.html', 'source.html', 'scenarios.html', 'scenario-monitor.html', 'home.html']) {
  const html = fs.readFileSync(path.join(ED, page), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes('/rigkit/editor/theme.css') && head.includes('/rigkit/editor/theme.js'), `${page} loads the theme`);
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const hex = [...style.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()).filter((h) => !ALLOWED.has(h));
  assert.deepStrictEqual(hex, [], `${page}: colours outside the theme`);
  assert.ok(!/rgba?\(/.test(style), `${page}: rgba() outside the theme`);
  const used = new Set([...html.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]));
  for (const v of used) assert.ok(defined.has(v), `${page} uses ${v}, which theme.css doesn't define`);
}
// The shared look (ui.css, ui.js): theme variables only, and the studio and
// Parts pages load it.
for (const f of ['ui.css', 'ui.js', 'capture.js']) {
  const src = fs.readFileSync(path.join(ED, f), 'utf8');
  assert.deepStrictEqual([...src.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]), [], `${f}: colours outside the theme`);
  assert.ok(!/rgba?\(/.test(src), `${f}: rgba() outside the theme`);
  for (const m of src.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(m[1]), `${f} uses ${m[1]}, which theme.css doesn't define`);
}
for (const page of ['studio.html', 'editor.html']) {
  const head = fs.readFileSync(path.join(ED, page), 'utf8').split('</head>')[0];
  assert.ok(head.includes('/rigkit/editor/ui.css') && head.includes('/rigkit/editor/ui.js'), `${page} loads ui.css and ui.js`);
}
const tab = fs.readFileSync(path.join(ED, 'behavior-tab.js'), 'utf8');
for (const m of tab.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(m[1]), `behavior-tab.js uses ${m[1]}`);

// theme.js: a choice is kept per browser, System follows the computer, and
// other pages hear about it.
const vm = require('vm');
const store = {}, listeners = {}, attrs = {};
let dark$ = true;
const ctx = {
  localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  window: { matchMedia: () => ({ get matches() { return dark$; }, addEventListener: (e, f) => (listeners.mq = f) }), addEventListener: (e, f) => (listeners[e] = (listeners[e] || []).concat(f)), dispatchEvent: (e) => (listeners[e.type] || []).forEach((f) => f(e)) },
  document: { documentElement: { dataset: attrs }, readyState: 'complete', querySelectorAll: () => [], addEventListener() {} },
  CustomEvent: function (type, o) { this.type = type; this.detail = o.detail; },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
};
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ED, 'theme.js'), 'utf8').replace(/window\.matchMedia/g, 'window.matchMedia').replace(/\bwindow\b/g, 'window'), ctx);
const RT = ctx.window.RigkitTheme;
assert.strictEqual(attrs.theme, 'dark', 'System follows a dark computer');
assert.strictEqual(attrs.stage, 'light', 'the stage defaults to light, whatever the theme');
dark$ = false; listeners.mq();
assert.strictEqual(attrs.theme, 'light', 'and follows it when it changes');
let heard = 0;
ctx.window.addEventListener('rigkit-theme', () => heard++);
RT.set('theme', 'dark'); RT.set('stage', 'checker');
assert.strictEqual(attrs.theme, 'dark'); assert.strictEqual(attrs.stage, 'checker');
assert.deepStrictEqual([store['rigkit-theme'], store['rigkit-stage']], ['dark', 'checker'], 'kept in this browser');
assert.ok(heard >= 2, 'the page hears about it (canvases redraw)');
RT.set('theme', 'nonsense');
assert.strictEqual(store['rigkit-theme'], 'dark', 'nonsense is ignored');
// Another page (or frame) chose light: this one follows.
store['rigkit-theme'] = 'light';
listeners.storage.forEach((f) => f({ key: 'rigkit-theme' }));
assert.strictEqual(attrs.theme, 'light');

console.log('theme: ok');
