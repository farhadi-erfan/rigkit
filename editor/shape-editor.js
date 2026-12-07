// The studio's shape editor (isolation mode), one implementation for the
// Animate tab (on its stage) and the Parts tab. Modelled on Illustrator and
// Animate: a tools palette (Selection V, Direct Selection A, Pen P, Add and
// Delete Anchor + and -, Convert Anchor Shift+C, Hand H or Space-drag, Zoom
// Z), anchors as squares and handles with round ends, a hover highlight,
// marquee selection, Shift to add, arrows to nudge (Shift x10), snapping to
// points and to the pixel grid, the selected point's X and Y as hot text,
// a path list (close / open, smooth / corner), undo and redo, Done (Enter)
// and Cancel (Esc). It edits an SVG document's paths; the host saves it.
// Loaded after ui.js; sets window.ShapeEditor.
//
//   const ed = ShapeEditor.open({
//     mount,                  // the element it covers (position: relative)
//     svg,                    // the part's SVG text
//     crumbs: ['Cat', 'Tail'],
//     scope: { value, options: [{ value, label }], text: (v) => 'Editing: ...', onChange(v) } | null,
//     banner: { text, warn, buttons: [{ label, title, run(ed) }] } | null,
//     extras: [{ label, title, run(ed) }],   // host actions on the bar (Split off...)
//     appearance: () => {} | null,           // the Appearance window
//     history: [snapshot, ...] | null,       // steps from before (Undo past a save)
//     extra: { get(), set(v) } | null,       // host state kept in each undo step
//     done: async (svgText, ed) => true,     // Save; true closes
//     cancel: () => {},
//     title: 'Tail',                         // for the window title and the "?" list
//   });
'use strict';
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const f2 = (v) => +(+v).toFixed(2);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---- path data ------------------------------------------------------------------------
  // A path's outline as nodes: subpaths of {x, y, in, out} (in/out: curve
  // handles or null). Any SVG path data is read and written back as absolute
  // M / L / C / Z (arcs keep their end point).
  function parseD(d) {
    const toks = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    const subs = []; let i = 0, cmd = '', cx = 0, cy = 0, sub = null, lastC = null, lastQ = null;
    const num = () => parseFloat(toks[i++]);
    const node = (x, y) => ({ x, y, in: null, out: null });
    while (i < toks.length) {
      if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      const ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (C === 'Z') { if (sub) { sub.closed = true; cx = sub.nodes[0].x; cy = sub.nodes[0].y; } sub = null; lastC = lastQ = null; continue; }
      if (i >= toks.length || /[a-zA-Z]/.test(toks[i])) { i++; continue; }
      if (C === 'M') { cx = num() + ox; cy = num() + oy; sub = { closed: false, nodes: [node(cx, cy)] }; subs.push(sub); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
      if (!sub) { sub = { closed: false, nodes: [node(cx, cy)] }; subs.push(sub); }
      const prev = sub.nodes[sub.nodes.length - 1];
      if (C === 'L') { cx = num() + ox; cy = num() + oy; sub.nodes.push(node(cx, cy)); lastC = lastQ = null; }
      else if (C === 'H') { cx = num() + ox; sub.nodes.push(node(cx, cy)); lastC = lastQ = null; }
      else if (C === 'V') { cy = num() + oy; sub.nodes.push(node(cx, cy)); lastC = lastQ = null; }
      else if (C === 'C' || C === 'S') {
        let x1, y1;
        if (C === 'C') { x1 = num() + ox; y1 = num() + oy; } else { x1 = lastC ? 2 * cx - lastC[0] : cx; y1 = lastC ? 2 * cy - lastC[1] : cy; }
        const x2 = num() + ox, y2 = num() + oy; cx = num() + ox; cy = num() + oy;
        prev.out = { x: x1, y: y1 }; const n = node(cx, cy); n.in = { x: x2, y: y2 }; sub.nodes.push(n); lastC = [x2, y2]; lastQ = null;
      } else if (C === 'Q' || C === 'T') {
        let qx, qy;
        if (C === 'Q') { qx = num() + ox; qy = num() + oy; } else { qx = lastQ ? 2 * cx - lastQ[0] : cx; qy = lastQ ? 2 * cy - lastQ[1] : cy; }
        const x = num() + ox, y = num() + oy;
        prev.out = { x: cx + (2 / 3) * (qx - cx), y: cy + (2 / 3) * (qy - cy) };
        const n = node(x, y); n.in = { x: x + (2 / 3) * (qx - x), y: y + (2 / 3) * (qy - y) }; sub.nodes.push(n);
        cx = x; cy = y; lastQ = [qx, qy]; lastC = null;
      } else if (C === 'A') { i += 5; cx = num() + ox; cy = num() + oy; sub.nodes.push(node(cx, cy)); lastC = lastQ = null; }
      else i++;
    }
    for (const sp of subs) {
      const a = sp.nodes[0], b = sp.nodes[sp.nodes.length - 1];
      if (sp.closed && sp.nodes.length > 1 && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) { a.in = b.in; sp.nodes.pop(); }
    }
    return subs;
  }
  function writeD(subs) {
    let d = '';
    for (const sp of subs) {
      const ns = sp.nodes; if (!ns.length) continue;
      d += `M${f2(ns[0].x)} ${f2(ns[0].y)}`;
      const seg = (a, b) => (a.out || b.in ? `C${f2((a.out || a).x)} ${f2((a.out || a).y)} ${f2((b.in || b).x)} ${f2((b.in || b).y)} ${f2(b.x)} ${f2(b.y)}` : `L${f2(b.x)} ${f2(b.y)}`);
      for (let k = 1; k < ns.length; k++) d += seg(ns[k - 1], ns[k]);
      if (sp.closed && ns.length > 1) d += seg(ns[ns.length - 1], ns[0]) + 'Z';
      else if (sp.closed) d += 'Z';
    }
    return d;
  }
  // The segments of a subpath: [a, b] node pairs (with the closing one).
  const segsOf = (sp) => { const ns = sp.nodes, out = []; for (let k = 1; k < ns.length; k++) out.push([k - 1, k]); if (sp.closed && ns.length > 1) out.push([ns.length - 1, 0]); return out; };
  const bez = (p0, p1, p2, p3, t) => { const u = 1 - t; return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y }; };
  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const ctrl = (a, b) => [a, a.out || a, b.in || b, b];
  const smooth = (n) => !!(n.in && n.out && Math.abs((n.in.x - n.x) * (n.out.y - n.y) - (n.in.y - n.y) * (n.out.x - n.x)) < 1e-3 * (Math.hypot(n.in.x - n.x, n.in.y - n.y) * Math.hypot(n.out.x - n.x, n.out.y - n.y) + 1e-9) && ((n.in.x - n.x) * (n.out.x - n.x) + (n.in.y - n.y) * (n.out.y - n.y)) < 0);

  // ---- the editor ---------------------------------------------------------------------
  // Tool icons: 24-unit SVGs in the text colour.
  const ic = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const NIB = '<path d="M11 3.5l5.5 8.5-3 6.5h-5l-3-6.5z"/><path d="M11 3.5v6.8"/><circle cx="11" cy="11.6" r="1.3"/><path d="M8.2 21h5.6"/>';
  const ICONS = {
    select: ic('<path d="M6 3.5l12 9-5.6 1-3.2 5.5z" fill="currentColor"/>'),
    direct: ic('<path d="M6 3.5l12 9-5.6 1-3.2 5.5z"/>'),
    pen: ic(NIB),
    add: ic(`<g transform="translate(-2 1) scale(.9)">${NIB}</g><path d="M18 4v5M15.5 6.5h5"/>`),
    del: ic(`<g transform="translate(-2 1) scale(.9)">${NIB}</g><path d="M15.5 6.5h5"/>`),
    convert: ic('<path d="M4.5 19.5L12 6l7.5 13.5"/><rect x="10.3" y="4.3" width="3.4" height="3.4" fill="currentColor" stroke="none"/><path d="M5 12.5c2.5-1 4.5-3 6-5.5"/>'),
    hand: ic('<path d="M8 13V6.5a1.5 1.5 0 013 0V11M11 11V4.8a1.5 1.5 0 013 0V11M14 11V6.3a1.5 1.5 0 013 0V14c0 3.9-2.4 6.5-5.8 6.5-2.6 0-4-1.4-5.4-3.6L4 13a1.5 1.5 0 012.4-1.8L8 13.5"/>'),
    zoom: ic('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M8 10.5h5M10.5 8v5"/>'),
  };
  const TOOLS = [
    ['select', 'V', ICONS.select, 'Selection (V): click or drag around shapes to select them, drag to move them'],
    ['direct', 'A', ICONS.direct, 'Direct Selection (A): click or drag around points to select them, drag points and handles'],
    ['pen', 'P', ICONS.pen, 'Pen (P): click a path to add a point; click on empty canvas for corners, drag for curves, click the first point (or Enter) to finish a new shape'],
    ['add', '+', ICONS.add, 'Add Anchor Point (+): click a path to add a point there'],
    ['del', '-', ICONS.del, 'Delete Anchor Point (−): click a point to remove it'],
    ['convert', 'Shift+C', ICONS.convert, 'Convert Anchor Point (Shift+C): click a point to switch smooth / corner; drag from it to pull out curve handles'],
    ['hand', 'H', ICONS.hand, 'Hand (H, or hold Space): drag to pan'],
    ['zoom', 'Z', ICONS.zoom, 'Zoom (Z): click to zoom in, Alt-click to zoom out (⌘ + / ⌘ − ; ⌘ 0 fits all, Shift+⌘ 0 the part)'],
  ];

  // ---- path names -------------------------------------------------------------------
  // A name for each path from its paint: its own name if it has one, else a
  // guess: no fill but an outline -> Outline; the biggest filled path -> Fill;
  // one made of several pieces -> Markings; lighter or darker than the Fill ->
  // Highlight / Shade; with the colour in brackets. items: [{fill, stroke,
  // area, subs, name}] -> ['Fill (#7c7993)', 'Outline', ...].
  const hexOf = (c) => {
    if (!c || c === 'none' || String(c).startsWith('url')) return null;
    const m = String(c).match(/rgba?\(([^)]+)\)/);
    if (m) { const [r, g, b, a] = m[1].split(',').map((x) => parseFloat(x)); if (a === 0) return null; return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''); }
    let h = String(c).toLowerCase(); if (/^#[0-9a-f]{3}$/.test(h)) h = '#' + [...h.slice(1)].map((x) => x + x).join('');
    return h;
  };
  const lum = (h) => { const v = parseInt(h.slice(1), 16); return 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255); };
  function nameAll(items) {
    const filled = items.map((x, i) => [i, x]).filter(([, x]) => hexOf(x.fill));
    const main = filled.length ? filled.reduce((a, b) => ((b[1].area || 0) > (a[1].area || 0) ? b : a))[0] : -1;
    const mainLum = main >= 0 ? lum(/^#[0-9a-f]{6}$/.test(hexOf(items[main].fill)) ? hexOf(items[main].fill) : '#808080') : 128;
    const seen = {};
    return items.map((x, i) => {
      if (x.name) return x.name;
      const f = hexOf(x.fill), st = hexOf(x.stroke);
      let n;
      if (!f) n = st ? 'Outline' : 'Empty path';
      else {
        const role = i === main ? 'Fill' : (x.subs || 1) >= 3 ? 'Markings' : /^#[0-9a-f]{6}$/.test(f) && lum(f) > mainLum + 12 ? 'Highlight' : /^#[0-9a-f]{6}$/.test(f) && lum(f) < mainLum - 12 ? 'Shade' : 'Shape';
        n = `${role} (${f})`;
      }
      seen[n] = (seen[n] || 0) + 1;
      return seen[n] > 1 ? `${n} ${seen[n]}` : n;
    });
  }

  function open(o) {
    const mount = o.mount;
    const root = document.createElement('div');
    root.className = 'se'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', `Edit shape: ${o.title || ''}`); root.tabIndex = -1;
    root.innerHTML = `
      <div class="se-bar">
        <nav class="se-crumbs" aria-label="Where you are"></nav>
        <span class="se-scope"></span>
        <span class="grow"></span>
        <span class="se-extras"></span>
        <button class="b se-app" title="Fill, outline and width of each path, and colour swaps">Appearance…</button>
        <button class="b help se-help" title="Tools and keys (?)" aria-label="Tools and keys">?</button>
        <button class="b se-cancel" title="Leave without saving (Esc)">Cancel</button>
        <button class="b primary se-done" title="Save the shape (Enter)">Done</button>
      </div>
      <div class="se-banner" hidden><span class="t"></span><span class="grow"></span></div>
      <div class="se-body">
        <div class="se-tools" role="toolbar" aria-label="Tools" aria-orientation="vertical"></div>
        <div class="se-stage"><svg class="se-over" aria-hidden="true"></svg></div>
        <aside class="se-side panel props" aria-label="Shape properties"></aside>
      </div>
      <div class="se-status" role="status"></div>`;
    mount.append(root);
    const $ = (s) => root.querySelector(s);
    const stage = $('.se-stage'), over = $('.se-over'), side = $('.se-side');
    // The document.
    const holder = document.createElement('div'); holder.className = 'se-art';
    const txt = String(o.svg);
    holder.innerHTML = txt.slice(txt.indexOf('<svg'));
    const doc = holder.querySelector('svg');
    stage.prepend(holder);
    const attr0 = { viewBox: doc.getAttribute('viewBox'), width: doc.getAttribute('width'), height: doc.getAttribute('height'), pAR: doc.getAttribute('preserveAspectRatio') };
    const vb0 = (() => {
      const v = (attr0.viewBox || '').split(/[\s,]+/).map(Number);
      if (v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0) return { x: v[0], y: v[1], w: v[2], h: v[3] };
      return { x: 0, y: 0, w: parseFloat(attr0.width) || 100, h: parseFloat(attr0.height) || 100 };
    })();
    doc.setAttribute('width', '100%'); doc.setAttribute('height', '100%'); doc.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    // The rest of the character, dimmed and out of reach, where it is
    // (o.context: { node, matrix }: node in its own units, matrix from those
    // to the part's). Fit all shows it; Fit part only the part.
    const ctxSvg = document.createElementNS(NS, 'svg');
    ctxSvg.setAttribute('class', 'se-ctx'); ctxSvg.setAttribute('aria-hidden', 'true');
    ctxSvg.setAttribute('width', '100%'); ctxSvg.setAttribute('height', '100%'); ctxSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    let all = vb0;
    if (o.context && o.context.node) {
      const m = DOMMatrix.fromMatrix(o.context.matrix || new DOMMatrix());
      const g = document.createElementNS(NS, 'g'); g.setAttribute('transform', `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
      g.append(o.context.node); ctxSvg.append(g); stage.prepend(ctxSvg);
      try {
        const b = o.context.node.getBBox();
        const cs = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => m.transformPoint(new DOMPoint(x, y)));
        const x0 = Math.min(vb0.x, ...cs.map((q) => q.x)), y0 = Math.min(vb0.y, ...cs.map((q) => q.y)), x1 = Math.max(vb0.x + vb0.w, ...cs.map((q) => q.x)), y1 = Math.max(vb0.y + vb0.h, ...cs.map((q) => q.y));
        if (b.width > 0 && b.height > 0) all = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      } catch (e) { /* not laid out: Fit all is the part */ }
    }
    let vb = { ...vb0 };
    const setVB = () => { const v = `${vb.x} ${vb.y} ${vb.w} ${vb.h}`; doc.setAttribute('viewBox', v); ctxSvg.setAttribute('viewBox', v); };

    const S = { tool: 'select', shapes: new Set(), pts: new Set(), hover: null, snapPts: true, snapGrid: false, past: (o.history || []).slice(), future: [], touched: false, pen: null, spaceHand: false, drag: null, hits: [] };
    const paths = () => [...doc.querySelectorAll('path')].filter((p) => !p.closest('defs, clipPath, mask'));
    const idx = (p) => paths().indexOf(p);
    const say = (t) => { $('.se-status').textContent = t || ''; };
    const model = new Map(); // path -> subs (parsed when first needed, written back on change)
    const subsOf = (p) => { if (!model.has(p)) model.set(p, parseD(p.getAttribute('d'))); return model.get(p); };
    const commitPath = (p) => { p.setAttribute('d', writeD(subsOf(p))); };
    const key = (pi, si, ni) => `${pi}:${si}:${ni}`;
    const unkey = (k) => k.split(':').map(Number);

    // Coordinates: a path's own units <-> the screen <-> the overlay (CSS pixels in the stage).
    const ctm = (p) => p.getScreenCTM();
    const toScreen = (p, x, y) => new DOMPoint(x, y).matrixTransform(ctm(p));
    const toLocal = (p, cx, cy) => new DOMPoint(cx, cy).matrixTransform(ctm(p).inverse());
    const ov = (pt) => { const r = over.getBoundingClientRect(); return { x: pt.x - r.left, y: pt.y - r.top }; };
    const pxUnit = () => 1 / (doc.getScreenCTM() ? doc.getScreenCTM().a : 1); // one screen pixel in the drawing's units

    // ---- history ---------------------------------------------------------------------
    const state = () => ({ html: doc.innerHTML, shapes: [...S.shapes].map(idx), pts: [...S.pts], extra: o.extra ? o.extra.get() : null });
    const snap = () => { S.past.push(state()); if (S.past.length > 300) S.past.shift(); S.future = []; S.touched = true; };
    const restore = (st) => {
      doc.innerHTML = st.html; model.clear();
      const ps = paths();
      S.shapes = new Set((st.shapes || []).map((i) => ps[i]).filter(Boolean)); S.pts = new Set(st.pts || []);
      if (o.extra && st.extra !== undefined && st.extra !== null) o.extra.set(st.extra);
      render();
    };
    function undo(redo = false) {
      if (S.pen) { if (S.pen.nodes.length) { S.pen.nodes.pop(); render(); return say('Removed the last point'); } S.pen = null; return render(); }
      const from = redo ? S.future : S.past, to = redo ? S.past : S.future;
      if (!from.length) return say(redo ? 'Nothing to redo' : 'Nothing to undo');
      to.push(state()); restore(from.pop()); S.touched = true;
      say(redo ? 'Redone' : 'Undone');
    }

    // ---- the bar ---------------------------------------------------------------------
    $('.se-crumbs').innerHTML = (o.crumbs || []).map((c, i, a) => `<span${i === a.length - 1 ? ' class="cur"' : ''}>${esc(c)}</span>`).join('<span class="sep">›</span>') + '<span class="se-path"></span>';
    const scopeBox = $('.se-scope');
    function showScope() {
      if (!o.scope) { scopeBox.hidden = true; return; }
      scopeBox.innerHTML = `<span class="st"></span><select aria-label="What this edit changes">${o.scope.options.map((x) => `<option value="${esc(x.value)}"${x.value === o.scope.value ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
      scopeBox.querySelector('.st').textContent = o.scope.text(o.scope.value);
      scopeBox.classList.toggle('only', o.scope.value !== 'all');
      scopeBox.querySelector('select').onchange = (e) => { o.scope.value = e.target.value; if (o.scope.onChange) o.scope.onChange(o.scope.value); showScope(); root.focus(); };
    }
    showScope();
    for (const x of o.extras || []) {
      const b = document.createElement('button'); b.className = 'b'; b.textContent = x.label; if (x.title) b.title = x.title;
      b.onclick = () => x.run(api); $('.se-extras').append(b);
    }
    if (!o.appearance) $('.se-app').remove(); else $('.se-app').onclick = () => o.appearance(api);
    if (o.banner) {
      const bn = $('.se-banner'); bn.hidden = false; bn.classList.toggle('warn', !!o.banner.warn);
      bn.querySelector('.t').textContent = o.banner.text;
      for (const x of o.banner.buttons || []) { const b = document.createElement('button'); b.className = 'b'; b.textContent = x.label; if (x.title) b.title = x.title; b.onclick = () => x.run(api); bn.append(b); }
    }
    $('.se-help').onclick = () => keys();
    $('.se-cancel').onclick = () => cancel();
    $('.se-done').onclick = () => done();
    // Tools palette.
    for (const [id, k, ic, title] of TOOLS) {
      const b = document.createElement('button'); b.className = 'b'; b.dataset.tool = id; b.title = title; b.setAttribute('aria-label', title.split(':')[0]);
      b.innerHTML = ic; void k;
      b.onclick = () => setTool(id); $('.se-tools').append(b);
    }
    function setTool(t) {
      if (S.pen && t !== 'pen') finishPen(false);
      S.tool = t;
      root.querySelectorAll('.se-tools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
      if (t === 'direct' && !S.shapes.size && S.pts.size === 0) say('Click a path to show its points, or drag around points to select them');
      stage.dataset.tool = t;
      render();
    }

    // ---- drawing the overlay -----------------------------------------------------------
    function render() {
      over.innerHTML = '';
      S.hits = [];
      const ps = paths();
      for (const p of [...S.shapes]) if (!p.isConnected) S.shapes.delete(p);
      const add = (tag, at) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); over.append(e); return e; };
      const outline = (p, cls) => {
        const m = ctm(p), r = over.getBoundingClientRect();
        const M = new DOMMatrix([m.a, m.b, m.c, m.d, m.e - r.left, m.f - r.top]);
        add('path', { d: writeD(subsOf(p).map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((n) => ({ ...M.transformPoint(new DOMPoint(n.x, n.y)), in: n.in && M.transformPoint(new DOMPoint(n.in.x, n.in.y)), out: n.out && M.transformPoint(new DOMPoint(n.out.x, n.out.y)) })) }))), class: cls });
      };
      if (S.hover && S.hover.isConnected && !S.shapes.has(S.hover)) outline(S.hover, 'hov');
      const direct = ['direct', 'pen', 'add', 'del', 'convert'].includes(S.tool);
      for (const p of S.shapes) outline(p, direct ? 'selp' : 'sel');
      if (!direct && S.shapes.size) {
        // The selection's box.
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of S.shapes) { const b = p.getBoundingClientRect(); x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom); }
        const a = ov({ x: x0, y: y0 }), b = ov({ x: x1, y: y1 });
        add('rect', { x: a.x - 3, y: a.y - 3, width: b.x - a.x + 6, height: b.y - a.y + 6, class: 'box' });
      }
      if (direct) {
        // Points of the selected paths (and the one under the pointer).
        const showing = new Set(S.shapes); if (S.hover && S.hover.isConnected) showing.add(S.hover);
        for (const p of showing) {
          const pi = ps.indexOf(p);
          subsOf(p).forEach((sp, si) => sp.nodes.forEach((n, ni) => {
            const k = key(pi, si, ni), on = S.pts.has(k), s = ov(toScreen(p, n.x, n.y));
            if (on) for (const h of ['in', 'out']) if (n[h]) {
              const q = ov(toScreen(p, n[h].x, n[h].y));
              add('line', { x1: s.x, y1: s.y, x2: q.x, y2: q.y, class: 'hl' });
              add('circle', { cx: q.x, cy: q.y, r: 3.5, class: 'hd' });
              S.hits.push({ kind: 'handle', k, h, x: q.x, y: q.y, p });
            }
            add('rect', { x: s.x - 3.5, y: s.y - 3.5, width: 7, height: 7, class: 'an' + (on ? ' on' : '') });
            S.hits.push({ kind: 'anchor', k, x: s.x, y: s.y, p });
          }));
        }
      }
      if (S.pen) {
        const P = S.pen, M = P.p ? null : null;
        const pts = P.nodes.map((n) => ({ ...ov(toScreen(P.host, n.x, n.y)), in: n.in && ov(toScreen(P.host, n.in.x, n.in.y)), out: n.out && ov(toScreen(P.host, n.out.x, n.out.y)) }));
        if (pts.length) add('path', { d: writeD([{ closed: false, nodes: pts }]), class: 'pen' });
        pts.forEach((n, i) => add('rect', { x: n.x - 3.5, y: n.y - 3.5, width: 7, height: 7, class: 'an' + (i === 0 ? ' first' : '') }));
        void M;
      }
      if (S.drag && S.drag.marquee) { const m = S.drag.marquee; add('rect', { x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), width: Math.abs(m.x1 - m.x0), height: Math.abs(m.y1 - m.y0), class: 'mq' }); }
      $('.se-path').textContent = S.shapes.size === 1 ? ` › ${pathNames()[ps.indexOf([...S.shapes][0])]}` : S.shapes.size > 1 ? ` › ${S.shapes.size} paths` : '';
      sidePanel();
    }

    // ---- the side panel: point, paths, snapping, view ----------------------------------
    function firstPt() {
      if (!S.pts.size) return null;
      const [pi, si, ni] = unkey([...S.pts][0]), p = paths()[pi];
      const n = p && subsOf(p)[si] && subsOf(p)[si].nodes[ni];
      return n ? { p, pi, si, ni, n } : null;
    }
    function pathNames() {
      return nameAll(paths().map((p) => { const cs = getComputedStyle(p); let area = 0; try { const b = p.getBBox(); area = b.width * b.height; } catch (e) { /* hidden */ } return { fill: cs.fill, stroke: cs.stroke, area, subs: subsOf(p).length, name: p.getAttribute('data-name') }; }));
    }
    function sidePanel() {
      const ps = paths(), fp = firstPt();
      const hot = (v, k, lab) => UI.hot(f2(v), { k }, lab);
      let h = '';
      h += '<div class="group">Point</div>';
      if (fp) {
        h += `<div class="prow"><div class="pctl" title="The selected point, in the drawing's units${S.pts.size > 1 ? ` (the first of ${S.pts.size}; a change moves them all)` : ''}"><span class="pname">Position</span><span class="vals">${hot(fp.n.x, 'px', 'Point X')}<span class="sep">,</span>${hot(fp.n.y, 'py', 'Point Y')}</span></div></div>`;
        h += `<div class="prow"><span class="lab">Anchor</span><span class="val">${smooth(fp.n) ? 'smooth' : fp.n.in || fp.n.out ? 'corner (with handles)' : 'corner'}</span></div>`;
        h += '<div class="acts"><button class="b" data-do="smooth" title="Make the selected points smooth: curve handles in line">Smooth</button><button class="b" data-do="corner" title="Make the selected points corners: no handles">Corner</button><button class="b" data-do="delpts" title="Remove the selected points (Delete)">Delete</button></div>';
      } else h += `<div class="hint">${S.tool === 'direct' ? 'Click a point, or drag around points.' : 'Direct Selection (A) picks points.'}</div>`;
      h += '<div class="group">Paths</div><div class="layers se-list">';
      const names = pathNames();
      ps.forEach((p, i) => {
        const cs = getComputedStyle(p), fill = hexOf(cs.fill), stroke = hexOf(cs.stroke), subs = subsOf(p), closed = subs.length && subs.every((s) => s.closed);
        const sw = fill ? `background:${esc(fill)}` : stroke ? `background:transparent;border:2px solid ${esc(stroke)}` : 'background:transparent';
        h += `<div class="lrow${S.shapes.has(p) ? ' on' : ''}" data-pi="${i}" title="${esc(names[i])} (path ${i + 1} of ${ps.length}): click to select (Shift adds), double-click the name to rename"><i class="sw" style="${sw}"></i><span class="nm" data-rename="${i}">${esc(names[i])}</span><button class="b mini" data-close="${i}" title="${closed ? 'Open the path at its last segment' : 'Close the path'}">${closed ? 'Open' : 'Close'}</button></div>`;
      });
      h += '</div>';
      h += `<div class="group">Snap</div><div class="prow"><label class="pctl" title="A dragged point snaps to other points within a few pixels"><span class="pname">To points</span><input type="checkbox" data-snap="pts"${S.snapPts ? ' checked' : ''}></label></div><div class="prow"><label class="pctl" title="Points land on whole units of the drawing"><span class="pname">To pixel grid</span><input type="checkbox" data-snap="grid"${S.snapGrid ? ' checked' : ''}></label></div>`;
      const z = Math.round((vb0.w / vb.w) * 100);
      h += `<div class="group">View</div><div class="prow"><div class="pctl"><span class="pname">Zoom</span><span class="vals">${UI.hot(z, { k: 'zoom' }, 'Zoom')}<span class="unit">%</span></span></div></div><div class="acts">${all !== vb0 ? '<button class="b mini" data-do="fit" title="The whole character (⌘ 0)">Fit all</button>' : ''}<button class="b mini" data-do="fitpart" title="Zoom to the part (Shift+⌘ 0)">Fit part</button></div>`;
      side.innerHTML = h;
    }
    side.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'), row = ev.target.closest('.lrow');
      if (b && b.dataset.close != null) return toggleClosed(paths()[+b.dataset.close]);
      if (b && b.dataset.do === 'fit') return fit('all');
      if (b && b.dataset.do === 'fitpart') return fit('part');
      if (b && b.dataset.do === 'smooth') return convertPts(true);
      if (b && b.dataset.do === 'corner') return convertPts(false);
      if (b && b.dataset.do === 'delpts') return deletePts();
      if (row && !b) { const p = paths()[+row.dataset.pi]; if (ev.shiftKey) { S.shapes.has(p) ? S.shapes.delete(p) : S.shapes.add(p); } else { S.shapes = new Set([p]); S.pts.clear(); } render(); }
    });
    side.addEventListener('dblclick', (ev) => {
      const nm = ev.target.closest('[data-rename]'); if (!nm) return;
      const p = paths()[+nm.dataset.rename]; if (!p) return;
      const inp = document.createElement('input'); inp.type = 'text'; inp.value = pathNames()[+nm.dataset.rename]; inp.setAttribute('aria-label', 'Path name');
      nm.replaceWith(inp); inp.focus(); inp.select();
      let gone = false;
      const end = (keep) => { if (gone) return; gone = true; const v = inp.value.trim(); if (keep && v !== (p.getAttribute('data-name') || '')) { snap(); if (v) p.setAttribute('data-name', v); else p.removeAttribute('data-name'); } render(); root.focus({ preventScroll: true }); };
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
      inp.addEventListener('blur', () => end(true));
    });
    side.addEventListener('change', (ev) => { const c = ev.target.closest('[data-snap]'); if (!c) return; if (c.dataset.snap === 'pts') S.snapPts = c.checked; else S.snapGrid = c.checked; });
    side.addEventListener('mouseover', (ev) => { const row = ev.target.closest('.lrow'); const p = row ? paths()[+row.dataset.pi] : null; if (p !== S.hover) { S.hover = p; render(); } });
    UI.wireHot(side, {
      value: (h) => { if (h.dataset.k === 'zoom') return Math.round((vb0.w / vb.w) * 100); const fp = firstPt(); return fp ? fp.n[h.dataset.k === 'px' ? 'x' : 'y'] : 0; },
      step: (h) => (h.dataset.k === 'zoom' ? 5 : 0.5),
      clamp: (h, v) => (h.dataset.k === 'zoom' ? Math.max(10, Math.min(3200, v)) : v),
      set: (h, v) => {
        if (h.dataset.k === 'zoom') return zoomTo((v / 100) * 1, null);
        const fp = firstPt(); if (!fp) return;
        const d = h.dataset.k === 'px' ? { x: v - fp.n.x, y: 0 } : { x: 0, y: v - fp.n.y };
        snap(); movePts(d, true); render();
      },
      cancel: () => sidePanel(),
    });

    // ---- edits -----------------------------------------------------------------------
    // Move the selected points by d (in the first path's units; the others by the same screen move).
    function movePts(d, local = false) {
      const ps = paths(), byPath = new Map();
      for (const k of S.pts) { const [pi, si, ni] = unkey(k); const p = ps[pi]; if (!p) continue; (byPath.get(p) || byPath.set(p, []).get(p)).push([si, ni]); }
      for (const [p, list] of byPath) {
        const subs = subsOf(p);
        for (const [si, ni] of list) { const n = subs[si] && subs[si].nodes[ni]; if (!n) continue; n.x += d.x; n.y += d.y; if (n.in) { n.in.x += d.x; n.in.y += d.y; } if (n.out) { n.out.x += d.x; n.out.y += d.y; } }
        commitPath(p);
      }
      void local;
    }
    function moveShapes(d) {
      for (const p of S.shapes) { for (const sp of subsOf(p)) for (const n of sp.nodes) { n.x += d.x; n.y += d.y; if (n.in) { n.in.x += d.x; n.in.y += d.y; } if (n.out) { n.out.x += d.x; n.out.y += d.y; } } commitPath(p); }
    }
    function convertPts(toSmooth) {
      if (!S.pts.size) return say('Select points first (Direct Selection, A)');
      snap();
      for (const k of S.pts) {
        const [pi, si, ni] = unkey(k), p = paths()[pi], sp = subsOf(p)[si], n = sp && sp.nodes[ni];
        if (!n) continue;
        if (!toSmooth) { n.in = null; n.out = null; }
        else makeSmooth(sp, ni);
        commitPath(p);
      }
      render(); say(toSmooth ? 'Smooth points' : 'Corner points');
    }
    function makeSmooth(sp, ni) {
      const ns = sp.nodes, n = ns[ni], L = ns.length;
      const prev = ns[(ni - 1 + L) % L], next = ns[(ni + 1) % L];
      const hasPrev = sp.closed || ni > 0, hasNext = sp.closed || ni < L - 1;
      let dx = (hasNext ? next.x : n.x) - (hasPrev ? prev.x : n.x), dy = (hasNext ? next.y : n.y) - (hasPrev ? prev.y : n.y);
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      const a = hasPrev ? Math.hypot(n.x - prev.x, n.y - prev.y) / 3 : 0, b = hasNext ? Math.hypot(next.x - n.x, next.y - n.y) / 3 : 0;
      n.in = hasPrev ? { x: n.x - dx * a, y: n.y - dy * a } : null;
      n.out = hasNext ? { x: n.x + dx * b, y: n.y + dy * b } : null;
    }
    function deletePts() {
      if (!S.pts.size) return;
      snap();
      const ps = paths(), byPath = new Map();
      for (const k of S.pts) { const [pi, si, ni] = unkey(k); (byPath.get(ps[pi]) || byPath.set(ps[pi], []).get(ps[pi])).push([si, ni]); }
      for (const [p, list] of byPath) {
        const subs = subsOf(p);
        list.sort((a, b) => b[0] - a[0] || b[1] - a[1]).forEach(([si, ni]) => subs[si] && subs[si].nodes.splice(ni, 1));
        for (let si = subs.length - 1; si >= 0; si--) if (subs[si].nodes.length < 2) subs.splice(si, 1);
        if (!subs.length) { S.shapes.delete(p); model.delete(p); p.remove(); } else commitPath(p);
      }
      S.pts.clear(); render(); say('Removed the points');
    }
    function deleteShapes() {
      if (!S.shapes.size) return;
      snap(); for (const p of S.shapes) { model.delete(p); p.remove(); }
      S.shapes.clear(); S.pts.clear(); render(); say('Removed the shapes');
    }
    function toggleClosed(p) {
      snap();
      const subs = subsOf(p), closed = subs.every((s) => s.closed);
      for (const s of subs) s.closed = !closed;
      commitPath(p); render(); say(closed ? 'Opened the path' : 'Closed the path');
    }
    // The segment of a path nearest a screen point (within tol px): {p, si, a, b, t}.
    function segAt(cx, cy, only = null, tol = 6) {
      let best = null;
      for (const p of only ? [only] : paths().slice().reverse()) {
        const M = ctm(p); if (!M) continue;
        subsOf(p).forEach((sp, si) => segsOf(sp).forEach(([a, b]) => {
          const [p0, p1, p2, p3] = ctrl(sp.nodes[a], sp.nodes[b]).map((q) => M.transformPoint(new DOMPoint(q.x, q.y)));
          let bt = 0, bd = Infinity;
          for (let k = 0; k <= 48; k++) { const t = k / 48, q = bez(p0, p1, p2, p3, t), dd = Math.hypot(q.x - cx, q.y - cy); if (dd < bd) { bd = dd; bt = t; } }
          for (let st = 1 / 96; st > 1e-4; st /= 2) for (const t of [bt - st, bt + st]) { if (t < 0 || t > 1) continue; const q = bez(p0, p1, p2, p3, t), dd = Math.hypot(q.x - cx, q.y - cy); if (dd < bd) { bd = dd; bt = t; } }
          if (bd <= tol && (!best || bd < best.d)) best = { p, si, a, b, t: bt, d: bd };
        }));
        if (best && !only) break;
      }
      return best;
    }
    // A new point on a segment at t (de Casteljau: the curve keeps its shape).
    function insertAt(h) {
      snap();
      const sp = subsOf(h.p)[h.si], A = sp.nodes[h.a], B = sp.nodes[h.b], t = h.t;
      const [p0, p1, p2, p3] = ctrl(A, B);
      const curve = !!(A.out || B.in);
      let n;
      if (curve) {
        const q0 = lerp(p0, p1, t), q1 = lerp(p1, p2, t), q2 = lerp(p2, p3, t), r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t), s = lerp(r0, r1, t);
        A.out = q0; B.in = q2; n = { x: s.x, y: s.y, in: r0, out: r1 };
      } else { const s = lerp(p0, p3, t); n = { x: s.x, y: s.y, in: null, out: null }; }
      const at = h.b === 0 ? sp.nodes.length : h.b;
      sp.nodes.splice(at, 0, n);
      commitPath(h.p);
      const pi = idx(h.p);
      // Keys after the insertion shift by one.
      S.pts = new Set([...S.pts].map((k) => { const [a, b, c] = unkey(k); return a === pi && b === h.si && c >= at ? key(a, b, c + 1) : k; }));
      S.shapes.add(h.p); S.pts = new Set([key(pi, h.si, at)]);
      render(); say('Added a point');
    }
    function hitAt(cx, cy, kinds = ['handle', 'anchor']) {
      const o2 = ov({ x: cx, y: cy });
      let best = null;
      for (const h of S.hits) { if (!kinds.includes(h.kind)) continue; const d = Math.hypot(h.x - o2.x, h.y - o2.y); if (d <= 6 && (!best || d < best.d || (d === best.d && h.kind === 'handle'))) best = { ...h, d }; }
      return best;
    }
    // The topmost path under a screen point (fill, or near its outline).
    function shapeAt(ev) {
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      for (const el of els) if (el.tagName === 'path' && doc.contains(el) && paths().includes(el)) return el;
      const s = segAt(ev.clientX, ev.clientY, null, 5);
      return s ? s.p : null;
    }
    // Snapping a dragged point (screen) -> screen.
    function snapScreen(cx, cy, skip) {
      if (S.snapPts) {
        let best = null;
        for (const p of paths()) subsOf(p).forEach((sp, si) => sp.nodes.forEach((n, ni) => {
          const k = key(idx(p), si, ni); if (skip.has(k)) return;
          const s = toScreen(p, n.x, n.y), d = Math.hypot(s.x - cx, s.y - cy);
          if (d < 7 && (!best || d < best.d)) best = { x: s.x, y: s.y, d };
        }));
        if (best) return { x: best.x, y: best.y, snapped: 'point' };
      }
      return { x: cx, y: cy };
    }
    const gridded = (q) => (S.snapGrid ? { x: Math.round(q.x), y: Math.round(q.y) } : q);

    // ---- the pen: a new shape ------------------------------------------------------------
    function finishPen(closed) {
      const P = S.pen; S.pen = null;
      if (!P || P.nodes.length < 2) { render(); return; }
      snap();
      const p = document.createElementNS(NS, 'path');
      const ref = paths()[0];
      p.setAttribute('fill', closed ? (ref && ref.getAttribute('fill')) || 'currentColor' : 'none');
      if (!closed || (ref && ref.getAttribute('stroke'))) { p.setAttribute('stroke', (ref && ref.getAttribute('stroke')) || 'currentColor'); p.setAttribute('stroke-width', (ref && ref.getAttribute('stroke-width')) || '2'); }
      // The pen draws in the document's own units (no transform).
      doc.append(p);
      model.set(p, [{ closed, nodes: P.nodes }]);
      commitPath(p);
      S.shapes = new Set([p]); S.pts.clear(); render(); say(closed ? 'New shape' : 'New open path');
    }

    // ---- view: zoom and pan --------------------------------------------------------------
    function zoomAt(cx, cy, f) {
      const M = doc.getScreenCTM(); if (!M) return;
      const u = new DOMPoint(cx, cy).matrixTransform(M.inverse());
      const w = vb.w / f, h = vb.h / f;
      if (w < vb0.w / 32 || w > Math.max(vb0.w, all.w) * 10) return;
      vb = { x: u.x - (u.x - vb.x) / f, y: u.y - (u.y - vb.y) / f, w, h }; setVB(); render();
    }
    function zoomTo(k) { const r = stage.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, (vb.w / vb0.w) * k); }
    // Fit the whole character (what = 'all', the default) or just the part.
    function fit(what = 'all') { const b = what === 'part' ? vb0 : all, pad = 0.06; vb = { x: b.x - b.w * pad, y: b.y - b.h * pad, w: b.w * (1 + 2 * pad), h: b.h * (1 + 2 * pad) }; setVB(); render(); }
    function panBy(dx, dy) { const u = pxUnit(); vb.x -= dx * u; vb.y -= dy * u; setVB(); render(); }

    // ---- pointer --------------------------------------------------------------------
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.button !== 1) return;
      root.focus({ preventScroll: true });
      const tool = S.spaceHand || ev.button === 1 ? 'hand' : S.tool;
      const add = ev.shiftKey || ev.metaKey || ev.ctrlKey;
      const start = { x: ev.clientX, y: ev.clientY };
      const r = over.getBoundingClientRect();
      const begin = (d) => { S.drag = d; stage.setPointerCapture(ev.pointerId); };
      ev.preventDefault();
      if (tool === 'hand') return begin({ kind: 'pan', last: start });
      if (tool === 'zoom') return zoomAt(ev.clientX, ev.clientY, ev.altKey ? 1 / 1.5 : 1.5);
      if (tool === 'select') {
        const p = shapeAt(ev);
        if (p) {
          if (add) { S.shapes.has(p) ? S.shapes.delete(p) : S.shapes.add(p); render(); return; }
          if (!S.shapes.has(p)) { S.shapes = new Set([p]); S.pts.clear(); }
          render();
          return begin({ kind: 'shapes', last: start, moved: false });
        }
        if (!add) { S.shapes.clear(); S.pts.clear(); }
        render();
        return begin({ kind: 'marquee', what: 'shapes', marquee: { x0: start.x - r.left, y0: start.y - r.top, x1: start.x - r.left, y1: start.y - r.top } });
      }
      if (tool === 'direct' || tool === 'convert' || tool === 'del') {
        const h = hitAt(ev.clientX, ev.clientY, tool === 'direct' ? ['handle', 'anchor'] : ['anchor']);
        if (h && tool === 'del') { S.pts = new Set([h.k]); deletePts(); return; }
        if (h && tool === 'convert') {
          const [pi, si, ni] = unkey(h.k), p = paths()[pi], sp = subsOf(p)[si], n = sp.nodes[ni];
          S.pts = new Set([h.k]);
          return begin({ kind: 'pull', k: h.k, p, n, sp, ni, moved: false, was: n.in || n.out });
        }
        if (h && h.kind === 'handle') { S.pts = new Set([h.k]); return begin({ kind: 'handle', k: h.k, h: h.h, p: h.p, moved: false }); }
        if (h) {
          if (add) { S.pts.has(h.k) ? S.pts.delete(h.k) : S.pts.add(h.k); render(); return; }
          if (!S.pts.has(h.k)) S.pts = new Set([h.k]);
          render();
          const [pi, si, ni] = unkey(h.k), p = paths()[pi], n = subsOf(p)[si].nodes[ni];
          return begin({ kind: 'points', grab: { p, x: n.x, y: n.y }, last: start, moved: false });
        }
        if (tool !== 'direct') return;
        const p = shapeAt(ev);
        if (p) { if (add) S.shapes.add(p); else { S.shapes = new Set([p]); S.pts.clear(); } render(); return; }
        if (!add) S.pts.clear();
        render();
        return begin({ kind: 'marquee', what: 'points', marquee: { x0: start.x - r.left, y0: start.y - r.top, x1: start.x - r.left, y1: start.y - r.top } });
      }
      if (tool === 'add' || tool === 'pen') {
        if (tool === 'pen' && S.pen) {
          const P = S.pen, first = P.nodes[0];
          if (first && P.nodes.length > 2) { const s = toScreen(P.host, first.x, first.y); if (Math.hypot(s.x - ev.clientX, s.y - ev.clientY) < 8) return finishPen(true); }
          const q = gridded(toLocal(P.host, ev.clientX, ev.clientY));
          const n = { x: q.x, y: q.y, in: null, out: null }; P.nodes.push(n); render();
          return begin({ kind: 'penDrag', n, moved: false });
        }
        const s = segAt(ev.clientX, ev.clientY, S.shapes.size === 1 ? [...S.shapes][0] : null) || segAt(ev.clientX, ev.clientY);
        if (s) return insertAt(s);
        if (tool === 'add') return say('Click on a path to add a point');
        // A new shape: the pen's first point.
        const host = doc;
        const q = gridded(toLocal(host, ev.clientX, ev.clientY));
        S.pen = { host, nodes: [{ x: q.x, y: q.y, in: null, out: null }] };
        S.shapes.clear(); S.pts.clear(); render();
        say('Click for corners, drag for curves; click the first point (or Enter) to finish, Esc to drop it');
        return begin({ kind: 'penDrag', n: S.pen.nodes[0], moved: false });
      }
    });
    stage.addEventListener('pointermove', (ev) => {
      const D = S.drag;
      if (!D) {
        const p = S.tool === 'hand' || S.tool === 'zoom' || S.spaceHand ? null : shapeAt(ev);
        if (p !== S.hover) { S.hover = p; render(); }
        return;
      }
      const r = over.getBoundingClientRect();
      if (D.kind === 'pan') { panBy(ev.clientX - D.last.x, ev.clientY - D.last.y); D.last = { x: ev.clientX, y: ev.clientY }; return; }
      if (D.kind === 'marquee') { D.marquee.x1 = ev.clientX - r.left; D.marquee.y1 = ev.clientY - r.top; render(); return; }
      if (!D.moved) { snap(); D.moved = true; }
      if (D.kind === 'shapes') {
        const p = [...S.shapes][0], M = ctm(p).inverse();
        const a = M.transformPoint(new DOMPoint(D.last.x, D.last.y)), b = M.transformPoint(new DOMPoint(ev.clientX, ev.clientY));
        moveShapes({ x: b.x - a.x, y: b.y - a.y }); D.last = { x: ev.clientX, y: ev.clientY }; render(); return;
      }
      if (D.kind === 'points') {
        // The grabbed point follows the pointer (snapped); the others move with it.
        const g = D.grab, sp = snapScreen(ev.clientX, ev.clientY, S.pts);
        let q = toLocal(g.p, sp.x, sp.y); if (!sp.snapped) q = gridded(q);
        const [pi, si, ni] = unkey([...S.pts].find((k) => { const [a, b, c] = unkey(k); const n = subsOf(paths()[a])[b].nodes[c]; return paths()[a] === g.p && n.x === g.x && n.y === g.y; }) || [...S.pts][0]);
        void pi; void si; void ni;
        movePts({ x: q.x - g.x, y: q.y - g.y }); g.x = q.x; g.y = q.y;
        say(sp.snapped ? 'Snapped to a point' : ''); render(); return;
      }
      if (D.kind === 'handle') {
        const [, si, ni] = unkey(D.k), sp = subsOf(D.p)[si], n = sp.nodes[ni];
        const q = gridded(toLocal(D.p, ev.clientX, ev.clientY));
        const wasSmooth = D.smooth != null ? D.smooth : (D.smooth = smooth(n));
        n[D.h] = { x: q.x, y: q.y };
        const other = D.h === 'in' ? 'out' : 'in';
        if (wasSmooth && n[other] && !ev.altKey) { const L = Math.hypot(n[other].x - n.x, n[other].y - n.y), dx = n.x - q.x, dy = n.y - q.y, l = Math.hypot(dx, dy) || 1; n[other] = { x: n.x + (dx / l) * L, y: n.y + (dy / l) * L }; }
        commitPath(D.p); render(); return;
      }
      if (D.kind === 'pull' || D.kind === 'penDrag') {
        const n = D.n, host = D.kind === 'pull' ? D.p : S.pen.host;
        const q = toLocal(host, ev.clientX, ev.clientY);
        n.out = { x: q.x, y: q.y }; n.in = { x: 2 * n.x - q.x, y: 2 * n.y - q.y };
        if (D.kind === 'pull') commitPath(D.p);
        render();
      }
    });
    const up = () => {
      const D = S.drag; S.drag = null;
      if (!D) return;
      if (D.kind === 'marquee') {
        const m = D.marquee, r = over.getBoundingClientRect();
        const x0 = Math.min(m.x0, m.x1) + r.left, x1 = Math.max(m.x0, m.x1) + r.left, y0 = Math.min(m.y0, m.y1) + r.top, y1 = Math.max(m.y0, m.y1) + r.top;
        if (x1 - x0 > 2 || y1 - y0 > 2) {
          if (D.what === 'shapes') for (const p of paths()) { const b = p.getBoundingClientRect(); if (b.right >= x0 && b.left <= x1 && b.bottom >= y0 && b.top <= y1) S.shapes.add(p); }
          else {
            const ps = paths(), from = S.shapes.size ? [...S.shapes] : ps;
            for (const p of from) subsOf(p).forEach((sp, si) => sp.nodes.forEach((n, ni) => { const s = toScreen(p, n.x, n.y); if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) { S.pts.add(key(ps.indexOf(p), si, ni)); S.shapes.add(p); } }));
          }
        }
        render();
      } else if (D.kind === 'pull' && !D.moved) {
        // A click with Convert: smooth <-> corner.
        snap();
        if (D.n.in || D.n.out) { D.n.in = null; D.n.out = null; } else makeSmooth(D.sp, D.ni);
        commitPath(D.p); render();
      } else render();
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('dblclick', (ev) => {
      // Double-click a point: smooth <-> corner (as in the Parts editor).
      const h = hitAt(ev.clientX, ev.clientY, ['anchor']); if (!h) return;
      const [pi, si, ni] = unkey(h.k), p = paths()[pi], sp = subsOf(p)[si], n = sp.nodes[ni];
      snap(); if (n.in || n.out) { n.in = null; n.out = null; } else makeSmooth(sp, ni); commitPath(p); render();
    });
    stage.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * 0.01));
      else panBy(-ev.deltaX, -ev.deltaY);
    }, { passive: false });

    // ---- keys -----------------------------------------------------------------------
    const TOOL_KEYS = { v: 'select', a: 'direct', p: 'pen', '+': 'add', '=': 'add', '-': 'del', h: 'hand', z: 'zoom' };
    function onKey(ev) {
      if (!root.isConnected) return;
      if (document.querySelector('dialog[open]')) return;
      const t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      const mod = ev.metaKey || ev.ctrlKey;
      const stop = () => { ev.preventDefault(); ev.stopPropagation(); };
      if (mod && (ev.key === 'z' || ev.key === 'Z')) { stop(); return undo(ev.shiftKey); }
      if (mod && ev.key === 'y') { stop(); return undo(true); }
      if (mod && (ev.key === '=' || ev.key === '+')) { stop(); return zoomTo(1.25); }
      if (mod && ev.key === '-') { stop(); return zoomTo(0.8); }
      if (mod && (ev.key === '0' || ev.code === 'Digit0')) { stop(); return fit(ev.shiftKey ? 'part' : 'all'); }
      if (mod) return;
      if (ev.key === ' ') { stop(); if (!S.spaceHand) { S.spaceHand = true; stage.dataset.tool = 'hand'; } return; }
      if (ev.key === 'Enter') { stop(); return S.pen ? finishPen(false) : done(); }
      if (ev.key === 'Escape') {
        stop();
        if (S.pen) { S.pen = null; render(); return say('Dropped the new shape'); }
        return cancel();
      }
      if (ev.key === '?') { stop(); return keys(); }
      if (ev.shiftKey && (ev.key === 'C' || ev.key === 'c')) { stop(); return setTool('convert'); }
      const tk = TOOL_KEYS[ev.key];
      if (tk && !ev.altKey) { stop(); return setTool(tk); }
      if (ev.key === 'Delete' || ev.key === 'Backspace') { stop(); return S.pts.size ? deletePts() : deleteShapes(); }
      const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (mv) {
        stop();
        const k = ev.shiftKey ? 10 : 1;
        if (S.pts.size) { snap(); movePts({ x: mv[0] * k, y: mv[1] * k }); }
        else if (S.shapes.size) { snap(); moveShapes({ x: mv[0] * k, y: mv[1] * k }); }
        render();
      }
    }
    function onKeyUp(ev) { if (ev.key === ' ' && S.spaceHand) { S.spaceHand = false; stage.dataset.tool = S.tool; } }
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    const ro = new ResizeObserver(() => render()); ro.observe(stage);

    function keys() {
      return UI.shortcuts(`Edit shape${o.title ? ': ' + o.title : ''}`, [
        'Tools', ...TOOLS.map(([, k, , title]) => [k, title.replace(/^[^:]*: /, '').replace(/^\w/, (c) => c.toUpperCase())]),
        'Points and shapes',
        ['Shift+click', 'add to the selection, or take out'], ['Drag on empty canvas', 'select what the box touches'],
        ['Arrows / Shift+arrows', 'nudge 1 / 10 units'], ['Delete', 'remove the selected points (or shapes)'],
        ['Alt+drag a handle', 'move one handle of a smooth point on its own'], ['Double-click a point', 'smooth / corner'],
        'View', ['Space+drag / wheel', 'pan'], ['⌘ + / ⌘ − / ⌘ 0', 'zoom in / out / fit'], ['⌘ wheel', 'zoom at the pointer'],
        'Edit', ['⌘ Z / Shift+⌘ Z', 'undo / redo'], ['Enter', 'Done (save)'], ['Esc', 'Cancel (nothing is saved)'],
      ]);
    }

    // ---- leaving ----------------------------------------------------------------------
    function cleanSvg() {
      const c = doc.cloneNode(true);
      for (const [k, v] of Object.entries({ viewBox: attr0.viewBox, width: attr0.width, height: attr0.height, preserveAspectRatio: attr0.pAR })) if (v == null) c.removeAttribute(k); else c.setAttribute(k, v);
      c.querySelectorAll('[class]').forEach((e) => e.removeAttribute('class'));
      let s = c.outerHTML;
      if (!s.includes('xmlns=')) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      return s;
    }
    function close() { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true); ro.disconnect(); root.remove(); }
    let busy = false;
    async function done() {
      if (busy) return; busy = true;
      if (S.pen) finishPen(false);
      try { const ok = await o.done(cleanSvg(), api); if (ok !== false) close(); }
      catch (e) { say('Save failed: ' + e.message); }
      finally { busy = false; }
    }
    async function cancel() {
      if (S.touched) {
        const v = await UI.win({ title: 'Discard the shape edits?', body: 'Nothing you changed here is saved.', buttons: [{ label: 'Keep editing', value: false }, { label: 'Discard', value: true, primary: true, danger: true }] });
        if (!v) return root.focus();
      }
      close(); if (o.cancel) o.cancel();
    }

    const api = {
      el: root, doc, say, render, close, done, cancel, undo, snap, setTool, fit,
      paths, selected: () => [...S.shapes].filter((p) => p.isConnected),
      select: (ps) => { S.shapes = new Set(ps); S.pts.clear(); render(); },
      remove: (ps) => { for (const p of ps) { model.delete(p); S.shapes.delete(p); p.remove(); } render(); },
      // A copy of the document with only these paths (defs kept), as SVG text.
      extract: (keep) => { const all = paths(), want = new Set(keep.map((p) => all.indexOf(p))); const c = doc.cloneNode(true); [...c.querySelectorAll('path')].filter((p) => !p.closest('defs, clipPath, mask')).forEach((p, i) => { if (!want.has(i)) p.remove(); }); for (const [k, v] of Object.entries({ viewBox: attr0.viewBox, width: attr0.width, height: attr0.height, preserveAspectRatio: attr0.pAR })) if (v == null) c.removeAttribute(k); else c.setAttribute(k, v); let s = c.outerHTML; if (!s.includes('xmlns=')) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'); return s; },
      svg: cleanSvg,
      get history() { return S.past.slice(); },
      get touched() { return S.touched; },
      set scope(v) { if (o.scope) { o.scope.value = v; showScope(); } },
      get scope() { return o.scope ? o.scope.value : null; },
      model: { parseD, writeD },
    };
    fit(); setTool('select');
    root.focus({ preventScroll: true });
    return api;
  }

  // The affine matrix taking path data `from` onto `to` (the same path,
  // moved, scaled, turned): from three of their points, or null.
  function matchMatrix(from, to) {
    const pts = (d) => parseD(d).flatMap((sp) => sp.nodes.map((n) => [n.x, n.y]));
    const A = pts(from), B = pts(to);
    if (A.length < 3 || A.length !== B.length) return null;
    const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    let j = 1; A.forEach((p, k) => { if (d2(p, A[0]) > d2(A[j], A[0])) j = k; });
    const area = (k) => Math.abs((A[j][0] - A[0][0]) * (A[k][1] - A[0][1]) - (A[j][1] - A[0][1]) * (A[k][0] - A[0][0]));
    let k = 0; A.forEach((_, q) => { if (area(q) > area(k)) k = q; });
    if (area(k) < 1e-6) return null;
    const P = [A[0], A[j], A[k]], Q = [B[0], B[j], B[k]];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const M = P.map(([x, y]) => [x, y, 1]), D = det(M);
    const solve = (v) => [0, 1, 2].map((c) => det(M.map((row, r) => row.map((x, cc) => (cc === c ? v[r] : x)))) / D);
    const [a, c, e] = solve(Q.map((q) => q[0])), [b, d, f] = solve(Q.map((q) => q[1]));
    return new DOMMatrix([a, b, c, d, e, f]);
  }

  window.ShapeEditor = { open, parseD, writeD, nameAll, hexOf, matchMatrix };
})();
