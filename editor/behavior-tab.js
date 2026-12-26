// The studio's Behavior tab: each character's behavior (and the project's
// multi-character ones) as a state machine graph, edited in place, checked as
// you go, previewed with rigkit's behavior runner on the real characters, and
// saved to the behavior file (<character>/behavior.json, or behavior.files in
// rigkit.config.js). Uses the studio's globals: $, esc, say, cur, AI.
(function () {
'use strict';
const U = (p) => (window.RIGKIT_BASE || '') + p; // under the studio's base path (rigkit editor --base)

const BV = {
  data: null, // /studio/behavior: files, actions, events, vars, states
  id: null, // the open file's id
  doc: null, // the open behavior (edited)
  saved: '', // its JSON as last saved / loaded
  past: [], future: [],
  sel: null, // {node} | {edge: index}
  view: { x: 0, y: 0, k: 1 },
  connecting: false,
  prop: null, // the assistant's proposal being shown
  run: null, // the preview runner
  live: null, fired: null,
  arts: {}, // actor -> art (for the preview)
  chats: {},
};
const NW = 150, NH = 48;
const clone = (o) => JSON.parse(JSON.stringify(o));
const shown = () => BV.prop || BV.doc;

async function behaviorTab() {
  say('');
  if (!BV.data) await bLoad();
  if (!BV.data) return;
  // Follow the studio's character: when it changes (or on first opening), open
  // a behavior that exists for it.
  const name = cur && cur.name;
  if (!BV.id || BV.char !== name) { BV.char = name; await bOpen(defaultFor(name)); }
  bRender();
}
// The character's own behavior.json if it has one; else the first project
// behavior it acts in; else its own (not created yet).
function defaultFor(name) {
  const fs = BV.data.files;
  const own = fs.find((f) => f.id === name);
  if (own && own.exists) return own.id;
  const shared = fs.find((f) => f.project && f.exists && ((f.doc && f.doc.actors) || f.actors).includes(name));
  if (shared) return shared.id;
  return own ? own.id : fs[0] && fs[0].id;
}
const actorsOf = (f) => (f.doc && f.doc.actors) || f.actors;
async function bLoad() {
  const r = await fetch(U('/studio/behavior'));
  if (!r.ok) { say(await r.text(), true); return; }
  BV.data = await r.json();
  bOptions();
}
function bOptions() {
  const sel = $('bFile'); sel.innerHTML = '';
  for (const f of BV.data.files) sel.add(new Option(f.project ? `project: ${f.name} (${actorsOf(f).join(', ')})` : `${f.name}'s own${f.exists ? '' : ' (none yet)'}`, f.id));
  if (BV.id) sel.value = BV.id;
}
function bFileInfo() { return BV.data.files.find((f) => f.id === BV.id); }
const bDirty = () => !!BV.doc && !BV.empty && JSON.stringify(BV.doc) !== BV.saved;
async function bOpen(id) {
  if (bDirty() && !(await UI.confirm('Discard the unsaved changes?', `The changes to this behavior aren't saved.`, { ok: 'Discard', danger: true }))) { $('bFile').value = BV.id; return; }
  bStop();
  const f = BV.data.files.find((x) => x.id === id);
  if (!f) return;
  BV.id = id; $('bFile').value = id;
  BV.doc = clone(f.doc || { 'rigkit-behavior': 1, actors: f.actors.slice(0, 1), nodes: {}, edges: [] });
  BV.past = []; BV.future = []; BV.sel = null; BV.prop = null;
  layout(BV.doc, false);
  BV.saved = JSON.stringify(BV.doc); // laid out: positions alone don't count as a change; nor does an untouched new file
  BV.empty = !f.exists; // a file that doesn't exist yet: offer to create it instead of an empty graph
  $('bSave').title = `Save ${f.name}'s behavior${f.exists ? '' : ' (not saved yet)'}${f.error ? ' · ' + f.error : ''} (Ctrl/⌘ S); Build puts it in the app`;
  bEmptyState(f);
  requestAnimationFrame(() => { fit(); bRender(); });
}
// A character with no behavior of its own: say so, offer to make one, and point at the shared ones it acts in.
function bEmptyState(f) {
  const box = $('bEmpty');
  box.hidden = !BV.empty;
  for (const b of ['bAddNode', 'bConnect', 'bDelete', 'bTidy', 'bSave', 'bRun']) $(b).disabled = BV.empty;
  if (!BV.empty) return;
  const shared = BV.data.files.filter((x) => x.project && x.exists && actorsOf(x).includes(f.name));
  box.innerHTML = '';
  box.append(Object.assign(document.createElement('p'), { innerHTML: `<b>${esc(f.name)}</b> has no behavior of its own yet.` }));
  const mk = document.createElement('button'); mk.className = 'b primary'; mk.textContent = `Create one for ${f.name}`;
  mk.onclick = () => { BV.empty = false; BV.saved = ''; bEmptyState(f); fit(); bRender(); say(`A new behavior for ${f.name}: one idle node to start from. Save keeps it.`); };
  box.append(mk, Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Or describe what it should do in the box above, and the assistant writes it.' }));
  if (shared.length) {
    box.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: `${f.name} acts in ${shared.length === 1 ? 'a project behavior' : 'these project behaviors'}:` }));
    for (const x of shared) { const b = document.createElement('button'); b.className = 'b'; b.textContent = `Open ${x.name} (${actorsOf(x).join(', ')})`; b.onclick = async () => { await bOpen(x.id); bRender(); }; box.append(b); }
  }
}
$('bFile').onchange = async () => { await bOpen($('bFile').value); bRender(); };
// Describe it: the same assistant as the drawer's Behavior area; its proposal shows in the graph to Apply or Discard.
$('bDescGo').onclick = async () => {
  const t = $('bDescIn').value.trim();
  if (!t) return $('bDescIn').focus();
  const f = bFileInfo();
  if (BV.empty && f) { BV.empty = false; BV.saved = ''; bEmptyState(f); fit(); bRender(); }
  if (window.asstOpen) await window.asstOpen('behavior', { focus: false });
  $('bChatIn').value = t; $('bDescIn').value = '';
  await $('bChatSend').onclick();
};
$('bDescIn').onkeydown = (e) => { if (e.key === 'Enter') $('bDescGo').click(); };

// ---- editing, undo ------------------------------------------------------------------
function edit(fn, { keepSel = true } = {}) {
  if (BV.prop) return say('Apply or Discard the assistant\'s proposal first.', true);
  BV.past.push(JSON.stringify(BV.doc)); if (BV.past.length > 300) BV.past.shift();
  BV.future = [];
  fn(BV.doc);
  if (!keepSel) BV.sel = null;
  bRender();
}
function bUndo(redo) {
  const from = redo ? BV.future : BV.past, to = redo ? BV.past : BV.future;
  if (!from.length) return say(redo ? 'Nothing to redo.' : 'Nothing to undo.');
  to.push(JSON.stringify(BV.doc));
  BV.doc = JSON.parse(from.pop());
  if (BV.sel && BV.sel.node && !BV.doc.nodes[BV.sel.node]) BV.sel = null;
  if (BV.sel && BV.sel.edge != null && !BV.doc.edges[BV.sel.edge]) BV.sel = null;
  bRender();
}
$('bUndo').onclick = () => bUndo(false);
$('bRedo').onclick = () => bUndo(true);
async function bSave() {
  if (BV.prop) return say('Apply or Discard the assistant\'s proposal first.', true);
  const r = await fetch(U('/studio/behavior/save'), { method: 'POST', body: JSON.stringify({ id: BV.id, doc: BV.doc }) });
  if (!r.ok) return say(await r.text(), true);
  const a = await r.json();
  BV.saved = JSON.stringify(BV.doc);
  const f = bFileInfo(); f.exists = true; f.doc = clone(BV.doc);
  bOptions();
  $('bSave').title = `Save ${f.name}'s behavior (Ctrl/⌘ S); Build puts it in the app`;
  say(`Saved to ${a.saved}${a.problems.errors.length ? ` (with ${a.problems.errors.length} problem${a.problems.errors.length > 1 ? 's' : ''}: rigkit check will fail until they're fixed)` : ''}. Build writes it for the app.`, !!a.problems.errors.length);
  bRender();
}
$('bSave').onclick = bSave;
addEventListener('keydown', (ev) => {
  if (!$('tab-behavior').classList.contains('on')) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName);
  if ((ev.metaKey || ev.ctrlKey) && ev.key === 's') { ev.preventDefault(); return bSave(); }
  if (typing) return;
  if ((ev.metaKey || ev.ctrlKey) && (ev.code === 'KeyZ' || ev.code === 'KeyY')) { ev.preventDefault(); return bUndo(ev.code === 'KeyY' || ev.shiftKey); }
  if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); return bDelete(); }
  if (ev.code === 'KeyC' && !ev.metaKey && !ev.ctrlKey) return bConnectStart();
  if (ev.key === '?') { ev.preventDefault(); return bHelp(); }
  if (ev.key === 'Escape') { BV.connecting = false; BV.sel = null; bRender(); }
});

// ---- layout ------------------------------------------------------------------------
// Nodes without a position get one (all of them with Tidy): columns left to
// right by distance from the start along the ordinary edges; within a column,
// nodes sit near the nodes that lead to them, with a routine's nodes (group)
// together. Nodes only an "any" edge reaches (interrupts) get a band below.
function layout(doc, all) {
  const names = Object.keys(doc.nodes || {});
  const edges = (doc.edges || []).filter((e) => e.from !== '*' && doc.nodes[e.from] && doc.nodes[e.to]);
  const depth = {};
  const bfs = (from, d0) => {
    depth[from] = d0; const q = [from];
    while (q.length) { const n = q.shift(); for (const e of edges) if (e.from === n && depth[e.to] == null) { depth[e.to] = depth[n] + 1; q.push(e.to); } }
  };
  const start = doc.start && doc.nodes[doc.start] ? doc.start : names[0];
  if (start) bfs(start, 0);
  const main = new Set(Object.keys(depth));
  // The rest (interrupt targets, orphans): their own columns, in a band below.
  for (const n of names) if (depth[n] == null) bfs(n, 0);
  const placeBand = (band, top) => {
    const cols = {};
    for (const n of band) (cols[depth[n]] = cols[depth[n]] || []).push(n);
    const row = {};
    const ds = Object.keys(cols).map(Number).sort((a, b) => a - b);
    let maxRows = 0;
    for (const d of ds) {
      const col = cols[d];
      const bary = (n) => { const ps = edges.filter((e) => e.to === n && row[e.from] != null && depth[e.from] < d).map((e) => row[e.from]); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : col.indexOf(n); };
      const b = Object.fromEntries(col.map((n) => [n, bary(n)]));
      const gAvg = {};
      for (const n of col) { const g = doc.nodes[n].group || n; (gAvg[g] = gAvg[g] || []).push(b[n]); }
      const avg = (g) => gAvg[g].reduce((a, x) => a + x, 0) / gAvg[g].length;
      col.sort((x, y) => avg(doc.nodes[x].group || x) - avg(doc.nodes[y].group || y) || b[x] - b[y]);
      col.forEach((n, i) => (row[n] = i));
      maxRows = Math.max(maxRows, col.length);
      // Centre short columns against the tallest so far.
    }
    for (const n of band) if (all || !doc.nodes[n].pos) {
      const colLen = cols[depth[n]].length;
      doc.nodes[n].pos = [40 + depth[n] * (NW + 80), top + (row[n] + (maxRows - colLen) / 2) * (NH + 30)];
    }
    return maxRows;
  };
  const rows = placeBand(names.filter((n) => main.has(n)), 40);
  const rest = names.filter((n) => !main.has(n));
  if (rest.length) placeBand(rest, 40 + (rows + 0.6) * (NH + 30) + 30);
  doc.layout = doc.layout || {};
  if (all || !doc.layout['*']) doc.layout['*'] = [40, 40 + (rows + 0.6) * (NH + 30) - 10];
}
$('bTidy').onclick = () => { edit((d) => layout(d, true)); fit(); bRender(); };
// Share: this behavior as a file; Use a file: a shared one in its place (the studio page does it).
window.behaviorTarget = () => BV.id || null;
$('bShare').onclick = async () => {
  if (!BV.id || BV.empty) return toast('There is no behavior here to share yet.');
  if (bDirty() && !(await UI.confirm('Save first?', 'The file holds the saved behavior; your unsaved changes aren\u2019t in it.', { ok: 'Share the saved one', cancel: 'Cancel' }))) return;
  const a = document.createElement('a'); a.href = U(`/studio/behavior-file?target=${encodeURIComponent(BV.id)}`); a.download = `${String(BV.id).replace(/^project:/, '')}.modiri`; document.body.append(a); a.click(); a.remove();
};
$('bUseFile').onclick = () => $('bUseIn').click();
$('bUseIn').onchange = async () => {
  const f = $('bUseIn').files[0]; $('bUseIn').value = ''; if (!f) return;
  if (bDirty() && !(await UI.confirm('Discard the unsaved changes?', 'The behavior from the file takes this one\u2019s place.', { ok: 'Discard', danger: true }))) return;
  if (window.importBehavior) await window.importBehavior(f, BV.id);
};
function fit() {
  const d = shown(); if (!d) return;
  const box = $('bGraph').getBoundingClientRect();
  const ps = Object.values(d.nodes || {}).map((n) => n.pos).filter(Boolean).concat([(d.layout || {})['*'] || [60, -40]]);
  if (!ps.length || !box.width) { BV.view = { x: 0, y: 0, k: 1 }; return; }
  const x0 = Math.min(...ps.map((p) => p[0])) - 40, y0 = Math.min(...ps.map((p) => p[1])) - 40;
  const x1 = Math.max(...ps.map((p) => p[0])) + NW + 40, y1 = Math.max(...ps.map((p) => p[1])) + NH + 40;
  // Fit, but not smaller than readable: a big graph starts at its left (the start) and pans.
  const kFit = Math.min(1.4, box.width / (x1 - x0), box.height / (y1 - y0));
  const k = Math.max(kFit, Math.min(0.7, 1.4));
  const wide = (x1 - x0) * k > box.width, tall = (y1 - y0) * k > box.height;
  BV.view = { k, x: wide ? 10 - x0 * k : (box.width - (x1 - x0) * k) / 2 - x0 * k, y: tall ? 10 - y0 * k : (box.height - (y1 - y0) * k) / 2 - y0 * k };
  if (wide || tall) say('The graph is bigger than the view: drag the background to pan, the wheel zooms.');
}

// ---- drawing the graph -----------------------------------------------------------------
const trig = (e) => {
  const ms = (v) => (Array.isArray(v) ? (v[0] >= 1000 && v[1] >= 1000 ? `${+(v[0] / 1000).toFixed(1)}–${+(v[1] / 1000).toFixed(1)}s` : `${fmtMs(v[0])}–${fmtMs(v[1])}`) : fmtMs(v));
  let t = e.on === 'event' ? `on ${e.event || '?'}` : e.on === 'timer' ? `after ${ms(e.ms)}` : e.on === 'idle' ? `left alone ${ms(e.ms)}` : 'when done';
  if (e.when && e.when.length) t += ` if ${e.when.map((c) => `${c.var}${c.op || '=='}${JSON.stringify(c.value)}`).join(' & ')}`;
  if (e.chance != null && e.chance < 1) t += `, ${Math.round(e.chance * 100)}% of the time`;
  if (e.weight != null && e.weight !== 1) t += ` ×${e.weight}`;
  return t;
};
const fmtMs = (v) => (v == null ? '?' : v >= 1000 ? `${+(v / 1000).toFixed(1)}s` : `${v}ms`);
const stepText = (s) => s.do === 'state' ? `${s.actor || '?'} ▸ ${s.state || '?'}` : s.do === 'wait' ? `wait ${Array.isArray(s.ms) ? s.ms.map(fmtMs).join('–') : fmtMs(s.ms)}` : s.do === 'action' ? `${s.actor ? s.actor + '.' : ''}${s.action || '?'}${s.wait === false ? ' ↷' : ''}` : s.do === 'set' ? `${s.var} ${s.add != null ? '+= ' + s.add : '= ' + JSON.stringify(s.value)}` : s.do === 'together' ? `together (${(s.branches || []).length})` : s.do;

function problemsOf(d) {
  if (!d) return { errors: [], warnings: [] };
  const ctx = { states: BV.data.states, actions: BV.data.actions, events: BV.data.events, vars: BV.data.vars };
  const r = rigkit.behavior.validate(d, ctx);
  for (const a of d.actors || []) if (!BV.data.states[a]) r.errors.unshift(`actors: there's no character "${a}" in this project`);
  return r;
}

function bRender() {
  if (!BV.doc) return;
  const d = shown();
  const svg = $('bGraph'); svg.innerHTML = '';
  svg.classList.toggle('connecting', BV.connecting);
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('transform', `translate(${BV.view.x} ${BV.view.y}) scale(${BV.view.k})`);
  svg.append(g);
  const defs = document.createElementNS(NS, 'defs');
  defs.innerHTML = '<marker id="bArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:var(--edge)"/></marker><marker id="bArrS" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:var(--accent)"/></marker>';
  svg.prepend(defs);
  const pr = problemsOf(d);
  const badNodes = new Set();
  for (const m of pr.errors) { const x = m.match(/^node (\S+)/); if (x) badNodes.add(x[1]); }
  const changed = new Set(BV.prop ? Object.keys(d.nodes).filter((k) => JSON.stringify({ ...d.nodes[k], pos: 0 }) !== JSON.stringify({ ...(BV.doc.nodes[k] || {}), pos: 0 })) : []);
  const anyPos = (d.layout || {})['*'] || [60, -40];
  const posOf = (n) => (n === '*' ? anyPos : (d.nodes[n] && d.nodes[n].pos) || [0, 0]);
  const center = (n) => { const p = posOf(n); return n === '*' ? [p[0] + 40, p[1] + 16] : [p[0] + NW / 2, p[1] + NH / 2]; };
  const half = (n) => (n === '*' ? [40, 16] : [NW / 2, NH / 2]);
  // Where the segment from a's centre towards b leaves a's box.
  const exitPt = (n, to) => { const [cx, cy] = center(n), [hw, hh] = half(n), dx = to[0] - cx, dy = to[1] - cy; const t = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9)); return [cx + dx * Math.min(t, 1), cy + dy * Math.min(t, 1)]; };
  // Edges (several between the same two nodes bend apart). Their labels are
  // pills laid out afterwards, nudged apart and off the nodes.
  const pairCount = {}, labels = [];
  (d.edges || []).forEach((e, i) => {
    if (e.from !== '*' && !d.nodes[e.from]) return;
    if (e.to === '<back>') return backEdge(e, i);
    if (!d.nodes[e.to]) return;
    const key = [e.from, e.to].sort().join('|');
    const k = (pairCount[key] = (pairCount[key] || 0) + 1) - 1;
    const eg = document.createElementNS(NS, 'g');
    eg.setAttribute('class', `be${e.from === '*' ? ' any' : ''}${BV.sel && BV.sel.edge === i ? ' sel' : ''}${BV.fired === i ? ' fired' : ''}`);
    let dPath, lx, ly;
    if (e.from === e.to) {
      const p = posOf(e.from), x = p[0] + NW * 0.7, y = p[1];
      dPath = `M${x - 14} ${y} C${x - 30} ${y - 50 - k * 16} ${x + 40} ${y - 50 - k * 16} ${x + 14} ${y}`;
      lx = x; ly = y - 40 - k * 16;
    } else {
      const a = center(e.from), b = center(e.to);
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      const sign = e.from < e.to ? 1 : -1;
      const bend = (k * 28 + 16) * sign;
      const mx = (a[0] + b[0]) / 2 - (dy / len) * bend, my = (a[1] + b[1]) / 2 + (dx / len) * bend;
      const s = exitPt(e.from, [mx, my]), t = exitPt(e.to, [mx, my]);
      dPath = `M${s[0]} ${s[1]} Q${mx} ${my} ${t[0]} ${t[1]}`;
      lx = (s[0] + 2 * mx + t[0]) / 4; ly = (s[1] + 2 * my + t[1]) / 4;
    }
    eg.innerHTML = `<path class="hit" d="${dPath}"/><path class="l" d="${dPath}" marker-end="url(#${BV.sel && BV.sel.edge === i ? 'bArrS' : 'bArr'})"/>`;
    labels.push({ i, x: lx, y: ly, text: trig(e), cls: eg.getAttribute('class') });
    eg.onpointerdown = (ev) => { ev.stopPropagation(); if (BV.prop) return; BV.sel = { edge: i }; BV.connecting = false; bRender(); };
    g.append(eg);
  });
  // An edge back (to what an interruption interrupted): a short arrow down to a
  // small "↩ back" marker of its own below the source node.
  function backEdge(e, i) {
    const k = (pairCount[e.from + '|<back>'] = (pairCount[e.from + '|<back>'] || 0) + 1) - 1;
    const p = posOf(e.from), x = p[0] + NW / 2 + k * 64, y0 = p[1] + NH, y1 = y0 + 26;
    const eg = document.createElementNS(NS, 'g');
    eg.setAttribute('class', `be back${BV.sel && BV.sel.edge === i ? ' sel' : ''}${BV.fired === i ? ' fired' : ''}`);
    const dPath = `M${x} ${y0} L${x} ${y1}`;
    eg.innerHTML = `<path class="hit" d="${dPath}"/><path class="l" d="${dPath}" marker-end="url(#${BV.sel && BV.sel.edge === i ? 'bArrS' : 'bArr'})"/>` +
      `<rect class="bk" x="${x - 28}" y="${y1}" width="56" height="18" rx="9"/><text x="${x}" y="${y1 + 13}" text-anchor="middle">↩ back</text>` +
      `<text x="${x + 6}" y="${y0 + 15}">${esc(trig(e))}</text><title>Back to the node an interruption interrupted (or the start node)</title>`;
    eg.onpointerdown = (ev) => { ev.stopPropagation(); if (BV.prop) return; BV.sel = { edge: i }; BV.connecting = false; bRender(); };
    g.append(eg);
  }
  edgeLabels(g, labels, d, posOf);
  // The "any node" source, if used.
  if ((d.edges || []).some((e) => e.from === '*')) {
    const ag = document.createElementNS(NS, 'g'); ag.setAttribute('class', 'bn');
    ag.innerHTML = `<rect x="${anyPos[0]}" y="${anyPos[1]}" width="80" height="32" rx="16" style="stroke-dasharray:5 3"/><text class="t" x="${anyPos[0] + 40}" y="${anyPos[1] + 21}" text-anchor="middle">anywhere</text><title>Reactions: they can start from any node with a lower level</title>`;
    ag.onpointerdown = (ev) => startDrag(ev, '*');
    g.append(ag);
  }
  for (const [name, n] of Object.entries(d.nodes || {})) {
    const p = n.pos || [0, 0];
    const ng = document.createElementNS(NS, 'g');
    ng.setAttribute('class', `bn${name === (d.start || Object.keys(d.nodes)[0]) ? ' start' : ''}${BV.sel && BV.sel.node === name ? ' sel' : ''}${BV.live === name ? ' live' : ''}${badNodes.has(name) ? ' bad' : ''}${changed.has(name) ? ' changed' : ''}`);
    const steps = n.steps || [];
    const sub = `${n.priority ? `level ${n.priority} · ` : ''}${steps.length ? steps.slice(0, 2).map(stepText).join(', ') + (steps.length > 2 ? ` +${steps.length - 2}` : '') : 'waits'}`;
    ng.innerHTML = `<rect x="${p[0]}" y="${p[1]}" width="${NW}" height="${NH}" rx="9"/>${n.group ? `<rect x="${p[0]}" y="${p[1]}" width="6" height="${NH}" rx="3" style="fill:${hue(n.group)};stroke:none"/>` : ''}<text class="t" x="${p[0] + 12}" y="${p[1] + 19}">${esc(nodeLabel(n, name))}</text><text class="s" x="${p[0] + 12}" y="${p[1] + 37}">${esc(sub.length > 26 ? sub.slice(0, 25) + '…' : sub)}</text><title>${esc((n.label ? `${n.label} (key ${name})\n` : '') + (steps.map(stepText).join('\n') || 'no steps'))}</title>`;
    ng.onpointerdown = (ev) => startDrag(ev, name);
    ng.ondblclick = (ev) => { ev.stopPropagation(); const i = $('bIns').querySelector('input'); if (i) i.focus(); };
    g.append(ng);
  }
  // Banner, inspector, problems, preview controls.
  const ban = $('bBanner');
  ban.hidden = !BV.prop && !BV.connecting;
  ban.textContent = BV.prop ? 'The assistant\'s proposal (changed nodes are tinted): Apply or Discard it in the assistant panel.' : 'Click the node to connect to (Esc cancels).';
  $('bUndo').disabled = !BV.past.length; $('bRedo').disabled = !BV.future.length;
  const dirty = bDirty();
  $('bSave').textContent = dirty ? 'Save •' : 'Save';
  inspector();
  nodesList();
  const pb = $('bProblems');
  pb.innerHTML = !pr.errors.length && !pr.warnings.length ? '<div class="hint">No problems.</div>' : pr.errors.map((m) => `<div class="err">✕ ${esc(m)}</div>`).join('') + pr.warnings.map((m) => `<div class="wrn">! ${esc(m)}</div>`).join('');
  previewControls();
}
// Edge labels as pills at the edges' midpoints; overlapping ones (with each
// other or a node) are pushed apart along y, a few rounds.
function edgeLabels(g, labels, d, posOf) {
  const H = 18, wOf = (t) => t.length * 6.1 + 14;
  for (const l of labels) { l.w = wOf(l.text); l.y0 = l.y; }
  const boxes = Object.keys(d.nodes || {}).map((n) => { const p = posOf(n); return { x: p[0] - 4, y: p[1] - 4, w: NW + 8, h: NH + 8 }; });
  if ((d.edges || []).some((e) => e.from === '*')) { const p = posOf('*'); boxes.push({ x: p[0] - 4, y: p[1] - 4, w: 88, h: 40 }); }
  const hit = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < H + b.h;
  for (let round = 0; round < 12; round++) {
    let moved = false;
    for (let m = 0; m < labels.length; m++) {
      const a = labels[m];
      for (let n = 0; n < m; n++) {
        const b = labels[n];
        if (Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) < H + 2) { const push = (H + 2 - Math.abs(a.y - b.y)) / 2 + 0.5, dir = a.y >= b.y ? 1 : -1; a.y += push * dir; b.y -= push * dir; moved = true; }
      }
      for (const bx of boxes) {
        const c = { x: bx.x + bx.w / 2, y: bx.y + bx.h / 2, w: bx.w, h: bx.h };
        if (hit(a, c)) { const up = c.y - c.h / 2 - H / 2 - 1, down = c.y + c.h / 2 + H / 2 + 1; a.y = Math.abs(up - a.y) < Math.abs(down - a.y) ? up : down; moved = true; }
      }
    }
    if (!moved) break;
  }
  const layer = document.createElementNS(NS, 'g'); layer.setAttribute('class', 'blabs');
  for (const l of labels) {
    const lg = document.createElementNS(NS, 'g');
    lg.setAttribute('class', l.cls + ' blab');
    lg.innerHTML = `${Math.abs(l.y - l.y0) > 2 ? `<path class="lead" d="M${l.x} ${l.y0} L${l.x} ${l.y + (l.y > l.y0 ? -H / 2 : H / 2)}"/>` : ''}<rect x="${l.x - l.w / 2}" y="${l.y - H / 2}" width="${l.w}" height="${H}" rx="${H / 2}"/><text x="${l.x}" y="${l.y + 4}" text-anchor="middle">${esc(l.text)}</text>`;
    lg.onpointerdown = (ev) => { ev.stopPropagation(); if (BV.prop) return; BV.sel = { edge: l.i }; BV.connecting = false; bRender(); };
    layer.append(lg);
  }
  g.append(layer);
}
const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 55% 60%)`; };

// ---- graph interaction ---------------------------------------------------------------
const toGraph = (ev) => { const r = $('bGraph').getBoundingClientRect(); return [(ev.clientX - r.left - BV.view.x) / BV.view.k, (ev.clientY - r.top - BV.view.y) / BV.view.k]; };
let drag = null;
function startDrag(ev, name) {
  ev.stopPropagation();
  if (BV.prop) return;
  if (BV.connecting && name !== '*') {
    const from = BV.sel && BV.sel.node;
    BV.connecting = false;
    if (from) { edit((d) => d.edges.push({ from, to: name, on: 'done' })); BV.sel = { edge: BV.doc.edges.length - 1 }; bRender(); }
    return;
  }
  if (name !== '*') BV.sel = { node: name };
  const d = BV.doc, p = name === '*' ? (d.layout['*'] = d.layout['*'] || [60, -40]) : d.nodes[name].pos;
  drag = { name, start: toGraph(ev), orig: p.slice(), snap: JSON.stringify(d), moved: false };
  $('bGraph').setPointerCapture(ev.pointerId);
  bRender();
}
$('bGraph').addEventListener('pointerdown', (ev) => {
  if (BV.connecting) { BV.connecting = false; bRender(); return; }
  if (!BV.prop && BV.sel) { BV.sel = null; bRender(); }
  drag = { pan: true, x: ev.clientX, y: ev.clientY, v: { ...BV.view } };
  $('bGraph').setPointerCapture(ev.pointerId);
});
$('bGraph').addEventListener('pointermove', (ev) => {
  if (!drag) return;
  if (drag.pan) { BV.view.x = drag.v.x + ev.clientX - drag.x; BV.view.y = drag.v.y + ev.clientY - drag.y; return bRender(); }
  const q = toGraph(ev), dx = q[0] - drag.start[0], dy = q[1] - drag.start[1];
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  drag.moved = true;
  const p = drag.name === '*' ? BV.doc.layout['*'] : BV.doc.nodes[drag.name].pos;
  p[0] = Math.round(drag.orig[0] + dx); p[1] = Math.round(drag.orig[1] + dy);
  bRender();
});
$('bGraph').addEventListener('pointerup', () => {
  if (drag && drag.moved && !drag.pan) { BV.past.push(drag.snap); BV.future = []; bRender(); }
  drag = null;
});
$('bGraph').addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const r = $('bGraph').getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
  const f = Math.exp(-ev.deltaY * 0.0015), k = Math.min(3, Math.max(0.2, BV.view.k * f));
  BV.view.x = mx - (mx - BV.view.x) * (k / BV.view.k); BV.view.y = my - (my - BV.view.y) * (k / BV.view.k); BV.view.k = k;
  bRender();
}, { passive: false });
$('bGraph').addEventListener('dblclick', (ev) => { if (!BV.prop) addNode(toGraph(ev)); });

// A node's label, else one made from its key ("lookAround" shows as "Look around").
function madeLabel(k) { const w = String(k).replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().split(/\s+/); return w.map((x, i) => (/^([A-Z0-9]{2,}|[A-Z])$/.test(x) ? x : i ? x.toLowerCase() : x[0].toUpperCase() + x.slice(1).toLowerCase())).join(' '); }
function nodeLabel(n, k) { return (n && n.label) || madeLabel(k); }
function freshName(base = 'node') { let i = 1; while (BV.doc.nodes[`${base}${i}`]) i++; return `${base}${i}`; }
function addNode(at) {
  const name = freshName();
  const box = $('bGraph').getBoundingClientRect();
  const p = at || [(box.width / 2 - BV.view.x) / BV.view.k - NW / 2, (box.height / 2 - BV.view.y) / BV.view.k - NH / 2];
  edit((d) => { d.nodes[name] = { priority: 0, steps: [], pos: [Math.round(p[0]), Math.round(p[1])] }; if (!d.start) d.start = name; });
  BV.sel = { node: name }; bRender();
  const i = $('bIns').querySelector('input'); if (i) { i.focus(); i.select(); }
}
$('bAddNode').onclick = () => addNode();
function bConnectStart() {
  if (!BV.sel || !BV.sel.node) return say('Select the node the edge starts from, then Connect.', true);
  BV.connecting = true; bRender();
}
$('bConnect').onclick = bConnectStart;
function bDelete() {
  if (!BV.sel) return;
  if (BV.sel.node) {
    const n = BV.sel.node;
    edit((d) => { delete d.nodes[n]; d.edges = d.edges.filter((e) => e.from !== n && e.to !== n); if (d.start === n) d.start = Object.keys(d.nodes)[0] || ''; }, { keepSel: false });
  } else if (BV.sel.edge != null) { const i = BV.sel.edge; edit((d) => d.edges.splice(i, 1), { keepSel: false }); }
}
$('bDelete').onclick = bDelete;

// ---- the inspector -----------------------------------------------------------------------
function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e[k] = v; else if (k === 'text') e.textContent = v; else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const c of [].concat(kids)) if (c != null) e.append(c);
  return e;
}
const sel = (options, value, onchange, title) => { const s = el('select', { title }); for (const o of options) s.add(new Option(Array.isArray(o) ? o[1] : o, Array.isArray(o) ? o[0] : o)); s.value = value == null ? '' : value; s.onchange = () => onchange(s.value); return s; };
const inp = (value, onchange, attrs = {}) => { const i = el('input', { value: value == null ? '' : value, ...attrs }); i.onchange = () => onchange(i.value); return i; };
const num = (v) => (v === '' || v == null || isNaN(+v) ? null : +v);
const parseVal = (t) => { try { return JSON.parse(t); } catch (e) { return t; } };
const msInputs = (ms, set) => {
  const lo = Array.isArray(ms) ? ms[0] : ms, hi = Array.isArray(ms) ? ms[1] : '';
  const a = inp(lo, (v) => set(hi === '' ? num(v) ?? 0 : [num(v) ?? 0, hi]), { type: 'number', min: 0, step: 100, title: 'ms' });
  const b = inp(hi, (v) => set(num(v) == null ? lo : [lo, num(v)]), { type: 'number', min: 0, step: 100, title: 'to ms (random between)', placeholder: 'to' });
  return [a, el('span', { class: 'hint', text: '–' }), b, el('span', { class: 'hint', text: 'ms' })];
};

function inspector() {
  const box = $('bIns'); box.innerHTML = '';
  const d = shown(), ro = !!BV.prop;
  if (BV.sel && BV.sel.node && d.nodes[BV.sel.node]) return nodeInspector(box, BV.sel.node, ro);
  if (BV.sel && BV.sel.edge != null && d.edges[BV.sel.edge]) return edgeInspector(box, BV.sel.edge, ro);
  // The behavior as a whole.
  const f = bFileInfo();
  box.append(el('div', { class: 'phead' }, [el('span', { class: 'lname', text: f ? f.name : 'Behavior' })]));
  box.append(el('div', { class: 'pkind', text: 'Behavior' }));
  const chars = BV.data.characters;
  box.append(el('div', { class: 'group', text: 'Actors', title: 'The characters it drives' }));
  const ar = el('div', { class: 'tickrow' });
  for (const c of chars) {
    const cb = el('input', { type: 'checkbox', checked: (d.actors || []).includes(c), disabled: ro });
    cb.onchange = () => edit((x) => { x.actors = chars.filter((n) => (n === c ? cb.checked : (x.actors || []).includes(n))); });
    ar.append(el('label', { class: 'tick' }, [cb, c]));
  }
  box.append(ar);
  box.append(el('div', { class: 'group', text: 'Graph' }));
  box.append(el('label', { class: 'inp', title: 'The node it begins in' }, ['Start', sel(Object.entries(d.nodes).map(([k, n]) => [k, nodeLabel(n, k)]), d.start, (v) => edit((x) => (x.start = v)))]));
  box.append(el('div', { class: 'group', text: 'Vars', title: 'The behavior\'s own vars and the values they start with' }), varsEditor(d, ro));
  box.append(el('p', { class: 'hint', style: 'margin-top:10px', text: 'Select a node or an edge to edit it.' }));
}

// Vars as rows (name, type, starting value), or as JSON behind a toggle.
function varsEditor(d, ro) {
  const vars = d.vars || {}, wrap = el('div', { class: 'vars' });
  const setVars = (fn) => edit((x) => { const v = { ...(x.vars || {}) }; fn(v); x.vars = v; if (!Object.keys(v).length) delete x.vars; });
  if (BV.varsJson) {
    const vt = el('textarea', { rows: 4, 'aria-label': 'Variables as text', title: 'The variables and their starting values, as text: { "name": value, … }' });
    vt.value = JSON.stringify(vars, null, 1); vt.disabled = ro;
    vt.onchange = () => { try { const v = JSON.parse(vt.value || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; edit((x) => { x.vars = v; if (!Object.keys(v).length) delete x.vars; }); } catch (e) { say('Vars: that isn\'t a JSON object like {"visits": 0}', true); } };
    wrap.append(vt);
  } else {
    const typeOf = (v) => (typeof v === 'boolean' ? 'yes/no' : typeof v === 'number' ? 'number' : 'text');
    const names = Object.keys(vars);
    if (names.length) wrap.append(el('div', { class: 'vrow vhead', 'aria-hidden': 'true' }, [el('span', { text: 'Name' }), el('span', { text: 'Type' }), el('span', { text: 'Starts at' }), el('span')]));
    for (const k of names) {
      const v = vars[k];
      const name = inp(k, (nv) => { nv = nv.trim(); if (!/^[A-Za-z_][\w]*$/.test(nv)) return say('A var name: letters, digits and _', true), bRender(); if (nv !== k && nv in vars) return say(`There is a var ${nv} already`, true), bRender(); setVars((o) => { const out = {}; for (const [a, b] of Object.entries(o)) out[a === k ? nv : a] = b; Object.keys(o).forEach((a) => delete o[a]); Object.assign(o, out); }); }, { 'aria-label': `Var ${k} name`, disabled: ro });
      const type = sel(['number', 'yes/no', 'text'], typeOf(v), (t) => setVars((o) => { o[k] = t === 'number' ? (Number(o[k]) || 0) : t === 'yes/no' ? !!o[k] : String(o[k] ?? ''); }), `Var ${k} type`);
      type.disabled = ro;
      let val;
      if (typeof v === 'boolean') { val = el('input', { type: 'checkbox', checked: v, disabled: ro, 'aria-label': `Var ${k} starts at` }); val.onchange = () => setVars((o) => { o[k] = val.checked; }); }
      else val = inp(typeof v === 'number' ? v : String(v ?? ''), (nv) => setVars((o) => { o[k] = typeof v === 'number' ? (num(nv) ?? 0) : nv; }), { type: typeof v === 'number' ? 'number' : 'text', step: 'any', 'aria-label': `Var ${k} starts at`, disabled: ro });
      const del = el('button', { class: 'b mini', text: '✕', title: `Remove ${k}`, 'aria-label': `Remove var ${k}`, disabled: ro, onclick: () => setVars((o) => { delete o[k]; }) });
      wrap.append(el('div', { class: 'vrow' }, [name, type, val, del]));
    }
    if (!names.length) wrap.append(el('div', { class: 'hint', text: 'No vars.' }));
  }
  const acts = el('div', { class: 'acts' });
  if (!ro && !BV.varsJson) acts.append(el('button', { class: 'b', text: '+ Add', title: 'A new var, starting at 0', onclick: () => setVars((o) => { let n = 'var1', i = 1; while (n in o) n = `var${++i}`; o[n] = 0; }) }));
  acts.append(el('button', { class: 'b link', text: BV.varsJson ? 'Edit as rows' : 'Edit as text', 'aria-pressed': String(!!BV.varsJson), onclick: () => { BV.varsJson = !BV.varsJson; bRender(); } }));
  wrap.append(acts);
  return wrap;
}

// The left panel's list of nodes: click to select (the graph shows it).
function nodesList() {
  const box = $('bNodes'); if (!box) return;
  const d = shown(); box.innerHTML = '';
  const start = d.start || Object.keys(d.nodes)[0];
  for (const [name, n] of Object.entries(d.nodes)) {
    const r = el('div', { class: 'lrow' + (BV.sel && BV.sel.node === name ? ' on' : ''), role: 'option', 'aria-selected': String(!!(BV.sel && BV.sel.node === name)), title: `${n.label ? `${n.label} (key ${name})` : name}${n.group ? ` (routine: ${n.group})` : ''}${n.priority ? `, priority ${n.priority}` : ''}` });
    r.append(el('span', { class: 'gdot', style: `background:${n.group ? hue(n.group) : 'transparent'}` }), el('span', { class: 'nm', text: nodeLabel(n, name) }));
    if (name === start) r.append(el('span', { class: 'tag', text: 'start' }));
    else if (n.priority) r.append(el('span', { class: 'tag', text: `level ${n.priority}`, title: 'Reactions only interrupt lower levels' }));
    r.onclick = () => { BV.sel = { node: name }; bRender(); };
    box.append(r);
  }
  if (!Object.keys(d.nodes).length) box.append(el('div', { class: 'hint', style: 'padding:6px', text: 'No nodes yet: + Node, or double-click the graph.' }));
}

// The "?" window: how to edit, the project's actions, the keys.
function bHelp() {
  const acts = Object.entries(BV.data ? BV.data.actions : {});
  UI.shortcuts('Behavior: editing, actions and keys', [
    'Graph',
    ['Click a node or edge', 'edit it in Properties'], ['Double-click the graph', 'a new node'], ['Drag a node', 'arrange it (Tidy lays them all out again)'], ['C, then click a node', 'connect the selected node to it'],
    'Keys',
    ['Delete', 'delete the selected node or edge'], ['Ctrl/⌘ Z', 'undo'], ['Shift+Ctrl/⌘ Z', 'redo'], ['Ctrl/⌘ S', 'save'], ['Esc', 'deselect, or stop connecting'], ['?', 'this list'],
    'The project\'s actions',
    ...(acts.length ? acts.map(([n, a]) => [`${n}${a.actor ? ' (actor)' : ''}(${Object.entries(a.params).map(([k, q]) => `${k}: ${q.type === 'enum' ? q.values.join('|') : q.type}`).join(', ')})`, a.doc || '']) : [['None declared', "the game's actions are listed in the project's settings"]]),
  ]);
}
$('bHelp').onclick = bHelp;

function nodeInspector(box, name, ro) {
  const d = shown(), n = d.nodes[name];
  box.append(el('div', { class: 'phead' }, [el('span', { class: 'lname', text: name })]), el('div', { class: 'pkind', text: 'Node' }));
  box.append(el('div', { class: 'group', text: 'Node' }));
  // Name: what people see (any text). Key: what the behavior's connections and app code use.
  const labelIn = inp(n.label || '', (v) => { v = v.trim().slice(0, 40); edit((x) => { if (v && v !== name) x.nodes[name].label = v; else delete x.nodes[name].label; }); bRender(); }, { disabled: ro, 'aria-label': 'Node name', placeholder: madeLabel(name) });
  box.append(el('label', { class: 'inp', title: 'What the studio shows: any text. Connections and the app keep using its key' }, ['Name', labelIn]));
  const nameIn = inp(name, (v) => {
    v = v.trim();
    if (!/^[\w-]{1,40}$/.test(v)) return say('Node keys are letters, digits, - and _.', true), bRender();
    if (v !== name && d.nodes[v]) return say(`There is a node "${v}" already.`, true), bRender();
    edit((x) => {
      const nodes = {};
      for (const [k, val] of Object.entries(x.nodes)) nodes[k === name ? v : k] = val; // keeps the order
      x.nodes = nodes;
      for (const e of x.edges) { if (e.from === name) e.from = v; if (e.to === name) e.to = v; }
      if (x.start === name) x.start = v;
    });
    BV.sel = { node: v }; bRender();
  }, { disabled: ro, 'aria-label': 'Node key' });
  box.append(el('label', { class: 'inp', title: 'What connections and app code use. Change it only if the app should call it something else too' }, ['Key', nameIn]));
  box.append(el('label', { class: 'inp', title: 'A reaction (a connection from anywhere) only interrupts a node with a lower number: 0 for everyday moments, higher for ones that shouldn\u2019t be cut short' }, ['Level', inp(n.priority || 0, (v) => edit((x) => (x.nodes[name].priority = num(v) || 0)), { type: 'number', step: 0.5, style: 'width:70px', disabled: ro, title: 'Edges from "any" only interrupt a node of lower priority' })]));
  box.append(el('label', { class: 'inp', title: 'A routine label: its nodes share a colour and sit together' }, ['Routine', inp(n.group || '', (v) => edit((x) => { if (v) x.nodes[name].group = v; else delete x.nodes[name].group; }), { disabled: ro, placeholder: 'routine label', list: 'bGroups' })]));
  const st = el('input', { type: 'checkbox', checked: (d.start || Object.keys(d.nodes)[0]) === name, disabled: ro });
  st.onchange = () => edit((x) => (x.start = name));
  box.append(el('label', { class: 'inp' }, ['Start', el('span', {}, [st, el('span', { class: 'hint', text: ' the behavior starts here' })])]));
  box.append(el('div', { class: 'group', text: 'What it does, in order' }), stepsEditor(['nodes', name, 'steps'], n.steps || [], ro));
  box.append(el('div', { class: 'group', text: 'When it leaves', title: 'Run (not awaited) whenever the node is left, finished or interrupted: for tidying up' }), stepsEditor(['nodes', name, 'exit'], n.exit || [], ro));
  const outs = d.edges.map((e, i) => [e, i]).filter(([e]) => e.from === name || e.to === name);
  box.append(el('div', { class: 'group', text: 'Connections' }));
  for (const [e, i] of outs) box.append(el('div', { class: 'row', style: 'margin:2px 0' }, [el('button', { class: 'b', text: `${e.from === name ? '→ ' + (e.to === '<back>' ? 'back' : nodeLabel(d.nodes[e.to], e.to)) : '← ' + (e.from === '*' ? 'anywhere' : nodeLabel(d.nodes[e.from], e.from))}: ${trig(e)}`, onclick: () => { BV.sel = { edge: i }; bRender(); } })]));
  if (!ro) box.append(el('div', { class: 'acts' }, [el('button', { class: 'b', text: 'Connect → …', onclick: bConnectStart }), el('button', { class: 'b', text: 'Delete node', onclick: bDelete })]));
}

// Path into the doc: ['nodes', name, 'steps', 0, 'branches', 1] ...
const at = (d, pth) => pth.reduce((o, k) => o[k], d);
function setAt(pth, val) { edit((x) => { const parent = at(x, pth.slice(0, -1)); parent[pth[pth.length - 1]] = val; }); }

function stepsEditor(pth, steps, ro) {
  const wrap = el('div', { class: 'steps' });
  const d = shown();
  const actors = d.actors || [];
  steps.forEach((s, i) => {
    const sp = [...pth, i];
    const row = el('div', { class: 'step' });
    const head = el('div', { class: 'row' });
    head.append(sel(rigkit.behavior.STEPS, s.do, (v) => setAt(sp, v === 'wait' ? { do: 'wait', ms: 500 } : v === 'state' ? { do: 'state', actor: actors[0], state: '' } : v === 'together' ? { do: 'together', branches: [[], []] } : v === 'set' ? { do: 'set', var: '', value: 0 } : { do: v }), 'step'));
    const fields = [];
    const upd = (k, v) => edit((x) => { const o = at(x, sp); if (v === undefined || v === '') delete o[k]; else o[k] = v; });
    if (s.do === 'state') {
      fields.push(sel(actors, s.actor, (v) => upd('actor', v), 'actor'));
      fields.push(sel(['', ...((BV.data.states[s.actor] || []))], s.state, (v) => upd('state', v), 'state'));
    } else if (s.do === 'wait') fields.push(...msInputs(s.ms, (v) => upd('ms', v)));
    else if (s.do === 'action') {
      const acts = Object.keys(BV.data.actions);
      const spec = BV.data.actions[s.action];
      fields.push(sel(['', ...acts, ...(s.action && !acts.includes(s.action) ? [s.action] : [])], s.action, (v) => edit((x) => { const o = at(x, sp); o.action = v; delete o.args; if (!(BV.data.actions[v] || {}).actor) delete o.actor; else if (!o.actor) o.actor = actors[0]; }), 'action'));
      if (spec ? spec.actor : s.actor) fields.push(sel(['', ...actors], s.actor, (v) => upd('actor', v), 'actor'));
      if (spec) for (const [k, p] of Object.entries(spec.params)) {
        const v = (s.args || {})[k];
        const setArg = (val) => edit((x) => { const o = at(x, sp); o.args = o.args || {}; if (val === undefined || val === '') delete o.args[k]; else o.args[k] = val; if (!Object.keys(o.args).length) delete o.args; });
        const lab = el('label', { class: 'tick', title: p.doc || '' }, [k]);
        if (p.type === 'enum') lab.append(sel(['', ...p.values], v, (x) => setArg(x || undefined)));
        else if (p.type === 'boolean') { const c = el('input', { type: 'checkbox', checked: !!v }); c.onchange = () => setArg(c.checked); lab.append(c); }
        else if (p.type === 'number') lab.append(inp(v, (x) => setArg(num(x) ?? undefined), { type: 'number', step: 'any', placeholder: p.default != null ? String(p.default) : '', style: 'width:64px' }));
        else lab.append(inp(typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v), (x) => setArg(p.type === 'string' ? x : parseVal(x)), { placeholder: p.default != null ? String(p.default) : '', style: 'width:90px' }));
        fields.push(lab);
      }
      const w = el('input', { type: 'checkbox', checked: s.wait !== false, title: 'Wait for it to finish (off: run it on; a join waits for it)' });
      w.onchange = () => upd('wait', w.checked ? undefined : false);
      fields.push(el('label', { class: 'tick' }, [w, 'wait']));
      fields.push(el('label', { class: 'tick' }, ['as', inp(s.as || '', (v) => upd('as', v.trim() || undefined), { placeholder: 'var', style: 'width:60px', title: 'Keep its result in this var' })]));
    } else if (s.do === 'set') {
      fields.push(inp(s.var || '', (v) => upd('var', v.trim()), { placeholder: 'var', style: 'width:70px' }));
      const mode = s.add != null ? 'add' : 'value';
      fields.push(sel([['value', '='], ['add', '+=']], mode, (v) => edit((x) => { const o = at(x, sp); if (v === 'add') { delete o.value; o.add = 1; } else { delete o.add; o.value = 0; } })));
      fields.push(mode === 'add' ? inp(s.add, (v) => upd('add', num(v) ?? 0), { type: 'number', style: 'width:60px' }) : inp(JSON.stringify(s.value), (v) => upd('value', parseVal(v)), { style: 'width:70px', title: 'JSON: 1, true, "text"' }));
    }
    head.append(...fields);
    if (!ro) {
      const tools = el('span', { class: 'x' }, [
        el('button', { class: 'b', text: '↑', title: 'Earlier', disabled: i === 0, onclick: () => edit((x) => { const l = at(x, pth); [l[i - 1], l[i]] = [l[i], l[i - 1]]; }) }),
        el('button', { class: 'b', text: '↓', title: 'Later', disabled: i === steps.length - 1, onclick: () => edit((x) => { const l = at(x, pth); [l[i + 1], l[i]] = [l[i], l[i + 1]]; }) }),
        el('button', { class: 'b', text: '✕', title: 'Remove this step', onclick: () => edit((x) => at(x, pth).splice(i, 1)) }),
      ]);
      head.append(tools);
    }
    row.append(head);
    if (s.do === 'together') {
      (s.branches || []).forEach((b, j) => {
        row.append(el('div', { class: 'hint', text: `branch ${j + 1}` }), stepsEditor([...sp, 'branches', j], b, ro));
      });
      if (!ro) row.append(el('button', { class: 'b', text: '+ branch', onclick: () => edit((x) => { const o = at(x, sp); (o.branches = o.branches || []).push([]); }) }));
    }
    if (ro) row.querySelectorAll('input,select,button').forEach((e) => (e.disabled = true));
    wrap.append(row);
  });
  if (!ro) wrap.append(el('button', { class: 'b', text: '+ step', onclick: () => edit((x) => { let o = x; for (let k = 0; k < pth.length - 1; k++) o = o[pth[k]]; const key = pth[pth.length - 1]; (o[key] = o[key] || []).push({ do: 'state', actor: actors[0], state: '' }); }) }));
  return wrap;
}

function edgeInspector(box, i, ro) {
  const d = shown(), e = d.edges[i];
  const upd = (k, v) => edit((x) => { const o = x.edges[i]; if (v === undefined || v === '' || v === null) delete o[k]; else o[k] = v; });
  const names = Object.keys(d.nodes);
  box.append(el('div', { class: 'phead' }, [el('span', { class: 'lname', text: `${e.from === '*' ? 'any' : e.from} → ${e.to === '<back>' ? 'back' : e.to}` })]), el('div', { class: 'pkind', text: 'Connection' }));
  box.append(el('div', { class: 'group', text: 'Connection' }));
  box.append(el('label', { class: 'inp' }, ['From', sel([['*', '✱ anywhere (a reaction)'], ...names], e.from, (v) => upd('from', v))]));
  box.append(el('label', { class: 'inp' }, ['To', sel([...names, ['<back>', '↩ back (to what it interrupted)']], e.to, (v) => upd('to', v))]));
  if (e.to === '<back>') box.append(el('p', { class: 'hint', text: e.from === '*' ? 'An edge from any node can\'t go back: pick a node.' : 'Back to the node the last interruption (an edge from any node) interrupted, its steps from the start; the start node if nothing was interrupted.' }));
  box.append(el('label', { class: 'inp' }, ['When', sel([['done', 'it has finished'], ['event', 'something happens'], ['timer', 'some time has passed'], ['idle', 'it\u2019s left alone for a while']], e.on, (v) => edit((x) => { const o = x.edges[i]; o.on = v; if (v !== 'event') delete o.event; if (v !== 'timer' && v !== 'idle') delete o.ms; else if (o.ms == null) o.ms = 1000; }))]));
  if (e.on === 'event') {
    const evs = [...new Set([...(BV.data.events || []), ...d.edges.filter((x) => x.event).map((x) => x.event)])];
    const dl = el('datalist', { id: 'bEvList' }, evs.map((v) => el('option', { value: v })));
    box.append(dl, el('label', { class: 'inp' }, ['What happens', inp(e.event || '', (v) => upd('event', v.trim()), { list: 'bEvList', placeholder: 'name' })]));
    if (BV.data.eventDocs && BV.data.eventDocs[e.event]) box.append(el('div', { class: 'hint', text: BV.data.eventDocs[e.event] }));
  }
  if (e.on === 'timer' || e.on === 'idle') box.append(el('label', { class: 'inp' }, ['After', el('span', {}, msInputs(e.ms, (v) => upd('ms', v)))]));
  box.append(el('div', { class: 'group', text: 'Only if', title: 'Conditions: all must hold' }));
  const vars = [...new Set([...Object.keys(d.vars || {}), ...(BV.data.vars || []), 'result', 'event', 'error'])];
  box.append(el('datalist', { id: 'bVarList' }, vars.map((v) => el('option', { value: v }))));
  (e.when || []).forEach((c, j) => {
    const setC = (k, v) => edit((x) => (x.edges[i].when[j][k] = v));
    box.append(el('div', { class: 'cond' }, [
      inp(c.var, (v) => setC('var', v.trim()), { list: 'bVarList', placeholder: 'var' }),
      sel(rigkit.behavior.OPS, c.op || '==', (v) => setC('op', v)),
      inp(JSON.stringify(c.value), (v) => setC('value', parseVal(v)), { placeholder: 'value', title: 'JSON: 1, true, "text"' }),
      el('button', { class: 'b', text: '✕', onclick: () => edit((x) => { x.edges[i].when.splice(j, 1); if (!x.edges[i].when.length) delete x.edges[i].when; }) }),
    ]));
  });
  box.append(el('button', { class: 'b', text: '+ condition', onclick: () => edit((x) => (x.edges[i].when = [...(x.edges[i].when || []), { var: '', op: '==', value: true }])) }));
  box.append(el('label', { class: 'inp', title: 'Among edges that pass at the same moment, one is picked by weight' }, ['Weight', inp(e.weight ?? 1, (v) => upd('weight', num(v) == null || num(v) === 1 ? undefined : num(v)), { type: 'number', min: 0, step: 0.5, style: 'width:70px' })]));
  box.append(el('label', { class: 'inp', title: 'The chance (0..1) the edge is taken when it could be' }, ['Chance', inp(e.chance ?? 1, (v) => upd('chance', num(v) == null || num(v) >= 1 ? undefined : Math.max(0, num(v))), { type: 'number', min: 0, max: 1, step: 0.05, style: 'width:70px' })]));
  if (e.from === '*') box.append(el('p', { class: 'hint', text: `From any node: it only interrupts a node of lower priority than ${e.to} (${(d.nodes[e.to] || {}).priority || 0}).` }));
  if (!ro) box.append(el('div', { class: 'acts' }, [el('button', { class: 'b', text: 'Delete edge', onclick: bDelete })]));
  if (ro) box.querySelectorAll('input,select,button').forEach((x) => (x.disabled = true));
}

// ---- preview: the runner on the characters, actions stubbed ---------------------------------
function previewControls() {
  const d = shown();
  const evs = [...new Set([...(BV.data.events || []), ...(d.edges || []).filter((e) => e.on === 'event' && e.event).map((e) => e.event)])];
  const eb = $('bEvents'); eb.innerHTML = '';
  for (const ev of evs) eb.append(el('button', { class: 'chip', text: ev, title: (BV.data.eventDocs || {})[ev] || 'fire this event', disabled: !BV.run, onclick: () => { const ok = BV.run.event(ev); blog(`event ${ev}${ok ? '' : ' (nothing takes it here)'}`); } }));
  if (!evs.length) eb.append(el('span', { class: 'hint', text: 'none' }));
  else if (!BV.run) eb.title = 'Run first, then click an event to fire it';
  const vb = $('bVars'); vb.innerHTML = '';
  const names = [...new Set([...(BV.data.vars || []), ...Object.keys(d.vars || {})])];
  for (const k of names) {
    const v = BV.run ? BV.run.get(k) : (d.vars || {})[k];
    const input = typeof v === 'boolean' || (BV.data.vars || []).includes(k) && v == null ? el('input', { type: 'checkbox', checked: !!v }) : el('input', { value: v == null ? '' : JSON.stringify(v), style: 'width:70px' });
    input.onchange = () => { const val = input.type === 'checkbox' ? input.checked : parseVal(input.value); if (BV.run) BV.run.set(k, val); BV.pvars = { ...(BV.pvars || {}), [k]: val }; };
    input.setAttribute('aria-label', k);
    vb.append(el('tr', {}, [el('th', { text: k, scope: 'row' }), el('td', {}, [input])]));
  }
  if (!names.length) vb.append(el('tr', {}, [el('td', { class: 'hint', text: 'none' })]));
  $('bRun').disabled = !!BV.run || !!BV.empty; $('bStop').disabled = !BV.run;
  $('bPrev').classList.toggle('idle', !BV.run && !BV.ran);
  $('bNow').textContent = BV.run ? `in ${BV.live || '—'}` : '';
}
function blog(t, cls) {
  const l = $('bLog'); const line = el('div', { class: cls || '', text: `${(performance.now() / 1000).toFixed(1).padStart(6)}  ${t}` });
  l.append(line); while (l.childNodes.length > 300) l.firstChild.remove(); l.scrollTop = l.scrollHeight;
}
async function artOf(name) {
  if (BV.arts[name]) return BV.arts[name];
  const r = await fetch(U(`/studio/${encodeURIComponent(name)}`));
  if (!r.ok) throw new Error(await r.text());
  return (BV.arts[name] = (await r.json()).art);
}
let pvN = 0;
async function bRunStart() {
  const d = shown();
  const pr = problemsOf(d);
  if (pr.errors.length && !(await UI.confirm('Run it anyway?', `This behavior has ${pr.errors.length} problem${pr.errors.length > 1 ? 's' : ''} (see Problems on the left).`, { ok: 'Run' }))) return;
  BV.ran = true; $('bPrev').classList.remove('idle'); // the preview strip opens up (and stays open) once it has run
  const stage = $('bStage'); stage.innerHTML = '';
  const bubble = el('div', { class: 'bubble' }); stage.append(bubble);
  const actors = {};
  for (const a of d.actors || []) {
    const box = el('div', {}, [el('div', { class: 'pp', style: 'width:100%' }), a]);
    stage.append(box);
    try {
      const art = await artOf(a);
      const p = rigkit.puppet(box.firstChild, { ...art, meta: { ...art.meta, name: `${art.meta.name}#b${++pvN}` } }, { blendMs: 110 });
      actors[a] = { setState: (s) => p.setState(s), puppet: p };
    } catch (e) { box.firstChild.textContent = '(not built)'; actors[a] = { setState() {} }; }
  }
  const wait = () => +$('bStubMs').value || 0, ret = () => $('bStubOk').checked;
  const actions = {};
  for (const name of new Set([...Object.keys(BV.data.actions), ...usedActions(d)])) {
    actions[name] = (args, ctx) => new Promise((ok) => {
      blog(`${ctx.actorName ? ctx.actorName + '.' : ''}${name}(${Object.keys(args).length ? JSON.stringify(args) : ''})`);
      if (name === 'say' && args.text) { bubble.textContent = `${ctx.actorName || ''}: “${args.text}”`; setTimeout(() => (bubble.textContent = ''), args.ms || 1500); }
      const t = setTimeout(() => ok(ret()), wait());
      if (ctx.signal && ctx.signal.addEventListener) ctx.signal.addEventListener('abort', () => { clearTimeout(t); ok(false); });
    });
  }
  BV.run = rigkit.behavior(clone(d), { actors, actions, vars: BV.pvars || {} });
  const docEdges = shown().edges || [];
  BV.run.on('node', (n, from, via) => {
    BV.live = n;
    const k = via ? JSON.stringify(via) : null;
    BV.fired = k ? docEdges.findIndex((e) => JSON.stringify(e) === k) : null; // the runner has its own copy
    blog(`→ ${n}${via ? `  (${trig(via)}${via.to === '<back>' ? ', ↩ back to what was interrupted' : ''})` : ''}`, 'n'); bRender();
  });
  BV.run.on('step', (s) => { if (s.do === 'state') blog(`${s.actor} ▸ ${s.state}`); });
  BV.run.on('error', (e) => blog(String(e.message || e), 'e'));
  $('bLog').innerHTML = '';
  blog(`test run started: actions take ${+$('bStubMs').value || 0} ms and ${$('bStubOk').checked ? 'succeed' : 'fail'} (stand-ins, not the app's)`, 'n');
  BV.run.start();
  previewControls();
}
function usedActions(d) {
  const out = new Set();
  const walk = (l) => (l || []).forEach((s) => { if (s.do === 'action' && s.action) out.add(s.action); if (s.do === 'together') (s.branches || []).forEach(walk); });
  for (const n of Object.values(d.nodes || {})) { walk(n.steps); walk(n.exit); }
  return out;
}
function bStop() { if (BV.run) { BV.run.stop(); blog('stopped', 'n'); } BV.run = null; BV.live = null; BV.fired = null; if (BV.doc) bRender(); }
$('bRun').onclick = bRunStart;
$('bStop').onclick = bStop;

// ---- the assistant -----------------------------------------------------------------------------
function bChatHeader() {
  const c = AI && AI.chat;
  $('bChatWho').innerHTML = !c ? 'The assistant needs a rigkit project.'
    : c.kind === 'agent' ? `Sent to <b>${esc(c.label)}</b> as a task: no paid request. It shows in the header while your agent works on it; nothing changes until you Apply.`
    : c.kind === 'command' ? 'Uses your project\'s chat command.'
    : c.ready ? `${esc(c.label)}: it sees this behavior, the actors' states and the project's actions and events, and proposes a revised behavior. Each message is one paid request; nothing changes until you Apply.`
    : `<b>No ${/GEMINI/.test(c.needs || '') ? 'Gemini' : 'OpenAI'} key yet.</b> Add one in the <a href="#" onclick="show('project');return false">Project tab</a>.`;
  $('bChatSend').disabled = !c || (c.kind === 'provider' && !c.ready);
  const log = $('bChatLog'); log.innerHTML = '';
  for (const m of BV.chats[BV.id] || []) {
    const dv = el('div', { class: 'msg ' + m.role, text: m.text });
    if (m.summary) dv.append(el('div', { class: 'prop', style: 'white-space:pre-wrap', text: m.summary.join('\n') + (m.notes && m.notes.length ? `\n(${m.notes.join('; ')})` : '') + (m.problems && m.problems.errors.length ? `\nProblems: ${m.problems.errors.join('; ')}` : '') }));
    if (m.live) dv.append(el('div', { class: 'row' }, [el('button', { class: 'b primary', text: 'Apply', onclick: () => bApply(m) }), el('button', { class: 'b', text: 'Discard', onclick: () => bDiscard(m) })]));
    else if (m.applied) dv.append(el('div', { class: 'row' }, [el('span', { class: 'hint', text: 'Applied (Undo takes it back; Save keeps it).' })]));
    log.append(dv);
  }
  log.scrollTop = log.scrollHeight;
}
// The chat lives in the studio's assistant drawer (Behavior area); its proposals show in the graph here.
$('bChatIn').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('bChatSend').click(); };
$('bChatSend').onclick = async (o) => {
  const text = $('bChatIn').value.trim(); if (!text) return;
  if (!(o && o.fromCoordinator) && window.inScope && !(await window.inScope('behavior', text))) return;
  const c = AI.chat;
  if ($('bChatAsk').checked && c.kind === 'provider' && !(await UI.confirm(`Send this to ${c.label}?`, `It's one paid request on your ${c.provider === 'openai' ? 'OpenAI' : 'Gemini'} account.`, { ok: 'Send' }))) return;
  const log = (BV.chats[BV.id] = BV.chats[BV.id] || []);
  const history = log.filter((m) => m.role !== 'err').map((m) => ({ role: m.role === 'you' ? 'user' : 'assistant', text: m.text })).slice(-8);
  log.push({ role: 'you', text }); $('bChatIn').value = ''; bChatHeader();
  $('bChatSend').disabled = true; say(`Asking ${c.label}…`);
  try {
    const a = await window.askServer(U('/studio/behavior/assist'), { id: BV.id, doc: BV.doc, message: text, history });
    for (const m of log) m.live = false;
    const msg = { role: 'ai', text: a.reply || '(no reply)', summary: a.doc ? (a.summary.length ? a.summary : ['no changes']) : null, notes: a.notes, problems: a.problems, live: !!a.doc, doc: a.doc };
    log.push(msg);
    bStop();
    BV.prop = a.doc ? a.doc : null;
    if (BV.prop) { layout(BV.prop, false); BV.sel = null; say('Showing the proposal: Apply or Discard it.'); } else say('');
    bRender();
  } catch (e) { log.push({ role: 'err', text: String(e.message || e) }); say('The assistant failed: see its panel.', true); }
  $('bChatSend').disabled = false; bChatHeader();
};
function bApply(m) {
  const doc = m.doc; m.live = false; m.applied = true; BV.prop = null;
  edit((x) => { for (const k of Object.keys(x)) delete x[k]; Object.assign(x, clone(doc)); });
  bChatHeader(); say('Applied: Save writes it to the behavior file.');
}
function bDiscard(m) { m.live = false; BV.prop = null; bRender(); bChatHeader(); say('Discarded.'); }
addEventListener('resize', () => { if ($('tab-behavior').classList.contains('on')) bRender(); });
window.behaviorTab = behaviorTab;
// A live update to the open behavior file: reload it unless it has unsaved changes. -> reloaded?
window.behaviorReload = () => {
  if (bDirty() || BV.prop) return false;
  const id = BV.id, sel = BV.sel, view = { ...BV.view };
  BV.data = null; BV.doc = null;
  bLoad().then(async () => { if (!BV.data) return; BV.char = cur && cur.name; await bOpen(id); BV.sel = sel; requestAnimationFrame(() => { BV.view = view; bRender(); }); });
  return true;
};
window.BV = BV; // for debugging
})();
