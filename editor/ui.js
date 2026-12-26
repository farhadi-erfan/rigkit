// The studio's shared controls (editor/ui.css styles them): hot text (drag to
// scrub, click to type, as in After Effects), toasts, windows (one style for
// every dialog: a title bar, a body, buttons; Esc cancels, Enter takes the
// primary button, focus stays inside) and a tab's "?" shortcuts list.
// Every studio page loads it after theme.js; it sets window.UI.
'use strict';
(function () {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v) => String(+(+v).toFixed(2));

  // ---- hot text -------------------------------------------------------------------------
  // o: { value(h) -> number, step(h) -> number, set(h, v), clamp?(h, v) -> v,
  //      fmt?(v) -> text, cancel?(h) (a typed value dropped: redraw) }
  // Drag left/right to scrub (Shift x10, Alt x0.1); a click types a number in.
  function scrub(ev, h, o) {
    const f = o.fmt || fmt;
    const x0 = ev.clientX, v0 = o.value(h), st = o.step(h);
    let v = v0, dragging = false;
    h.setPointerCapture(ev.pointerId);
    h.onpointermove = (e) => {
      const dx = e.clientX - x0;
      if (!dragging && Math.abs(dx) < 3) return;
      dragging = true; h.classList.add('drag');
      v = +(v0 + dx * st * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1)).toFixed(3);
      if (o.clamp) v = o.clamp(h, v);
      h.textContent = f(v);
      if (o.live) o.live(h, v);
    };
    h.onpointerup = () => { h.onpointermove = h.onpointerup = null; h.classList.remove('drag'); if (dragging) o.set(h, v); else typeIn(h, o); };
  }
  function typeIn(h, o) {
    const f = o.fmt || fmt;
    const v0 = o.value(h), inp = document.createElement('input');
    inp.type = 'number'; inp.step = 'any'; inp.className = 'hotin'; inp.value = f(v0);
    if (h.getAttribute('aria-label')) inp.setAttribute('aria-label', h.getAttribute('aria-label'));
    h.replaceWith(inp); inp.focus(); inp.select();
    let done = false;
    const fin = (ok) => {
      if (done) return; done = true;
      let v = +inp.value;
      if (ok && inp.value.trim() !== '' && Number.isFinite(v) && v !== v0) { if (o.clamp) v = o.clamp(h, v); inp.replaceWith(h); o.set(h, v); }
      else { if (inp.isConnected) inp.replaceWith(h); if (o.cancel) o.cancel(h); }
    };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); };
    inp.onblur = () => fin(true);
  }
  // One listener for every .hot in root: pointer to scrub, Enter/Space to type.
  function wireHot(root, o) {
    root.addEventListener('pointerdown', (ev) => { const h = ev.target.closest('.hot'); if (h && root.contains(h)) { ev.preventDefault(); scrub(ev, h, o); } });
    root.addEventListener('keydown', (ev) => { const h = ev.target.closest('.hot'); if (h && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); typeIn(h, o); } });
  }
  // A hot value's markup: <span class="hot" ...data>text</span>.
  function hot(v, data = {}, label = '', f = fmt) {
    const d = Object.entries(data).map(([k, x]) => ` data-${k}="${esc(x)}"`).join('');
    return `<span class="hot" tabindex="0" role="spinbutton" aria-label="${esc(label)}"${d}>${esc(f(v))}</span>`;
  }

  // ---- toasts ---------------------------------------------------------------------------
  function toast(text) {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = text;
    box.append(t);
    setTimeout(() => t.classList.add('out'), 4000);
    setTimeout(() => t.remove(), 4700);
  }

  // ---- windows --------------------------------------------------------------------------
  // win({title, body (text or a Node), buttons: [{label, value, primary, danger, plain}], wide, check})
  // plain: the default button (Enter) drawn as a plain one, for a window whose
  // only button is Close: closing is not the action that moves the work on.
  // -> Promise of the button's value (undefined on Esc / the close button).
  // check(value, dialog): before the primary button closes the window; a string
  // keeps it open and shows as the window's error line.
  function win({ title = '', body = '', buttons = [{ label: 'OK', value: true, primary: true }], wide = false, check = null } = {}) {
    const back = document.activeElement;
    const d = document.createElement('dialog'); d.className = 'win' + (wide ? ' wide' : '');
    d.innerHTML = `<div class="wbar"><span class="wtitle"></span><button class="wx" type="button" aria-label="Close" title="Close (Esc)">×</button></div><div class="wbody"></div><div class="werr" role="alert" hidden></div><div class="wfoot"></div>`;
    d.querySelector('.wtitle').textContent = title;
    d.setAttribute('aria-label', title);
    const b = d.querySelector('.wbody');
    if (typeof body === 'string') b.textContent = body; else if (body) b.append(body);
    const foot = d.querySelector('.wfoot');
    let primary = null;
    return new Promise((resolve) => {
      let out;
      const close = (v) => { out = v; d.close(); };
      for (const k of buttons) {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'b' + (k.primary && !k.plain ? ' primary' : '') + (k.danger ? ' danger' : '');
        x.textContent = k.label;
        x.onclick = () => {
          const bad = k.primary && check ? check(k.value, d) : null;
          if (bad) { const e = d.querySelector('.werr'); e.textContent = bad; e.hidden = false; return; }
          close(typeof k.value === 'function' ? k.value(d) : k.value);
        };
        if (k.primary) primary = x;
        foot.append(x);
      }
      if (!buttons.length) foot.remove();
      d.querySelector('.wx').onclick = () => close(undefined);
      d.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
      d.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && primary && !primary.classList.contains('danger') && !(e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON')) { e.preventDefault(); primary.click(); }
        if (e.key === 'Tab') trap(e, d); // focus stays inside the window
      });
      d.addEventListener('close', () => { d.remove(); if (back && back.focus) back.focus(); resolve(out); });
      document.body.append(d);
      d.showModal();
      // A destructive primary button never has the focus to start with: Enter on it would be too easy.
      (b.querySelector('input,select,textarea') || (primary && primary.classList.contains('danger') ? foot.querySelector('.b:not(.primary)') : primary) || d.querySelector('.wx')).focus();
    });
  }

  // Tab and Shift+Tab go round the window's controls, never out of it.
  function trap(e, root) {
    const f = [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && !x.hidden && x.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }

  // confirm(title, body, {ok, cancel, danger}) -> Promise<boolean>: the browser's
  // confirm(), in the studio's window.
  async function confirm(title, body = '', { ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
    return (await win({ title, body, buttons: [{ label: cancel, value: false }, { label: ok, value: true, primary: true, danger }] })) === true;
  }

  // form({title, intro, fields: [{k, label, value, options, placeholder, title, multiline, rows, pick}], ok, check})
  // pick: async () => a value or null; adds a Choose… button beside the field (a system dialog, say).
  // -> Promise of {k: value} (trimmed), or undefined on Cancel/Esc. check(values)
  // returns an error to keep the window open.
  function form({ title, intro = '', fields = [], ok = 'OK', check = null, wide = false }) {
    const b = document.createElement('div'); b.className = 'wform';
    if (intro) { const p = document.createElement('p'); p.className = 'hint'; p.innerHTML = intro; b.append(p); }
    for (const x of fields) {
      const l = document.createElement('label'); l.className = 'wrow'; if (x.title) l.title = x.title;
      l.innerHTML = `<span>${esc(x.label)}</span>` + (x.options
        ? `<select data-k="${esc(x.k)}">${x.options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${v === x.value ? ' selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`
        : x.multiline ? `<textarea data-k="${esc(x.k)}" rows="${+x.rows || 6}" placeholder="${esc(x.placeholder || '')}" style="width:100%;min-width:min(560px,70vw);resize:vertical">${esc(x.value ?? '')}</textarea>`
        : `<input data-k="${esc(x.k)}" value="${esc(x.value ?? '')}" placeholder="${esc(x.placeholder || '')}" spellcheck="false">`);
      l.lastChild.setAttribute('aria-label', x.label);
      if (x.pick) {
        const c = document.createElement('button'); c.type = 'button'; c.className = 'b sm'; c.textContent = 'Choose\u2026'; c.title = `Choose the ${x.label.toLowerCase()}`;
        const input = l.querySelector('input');
        c.onclick = async (e) => { e.preventDefault(); const v = await x.pick(input.value); if (v) input.value = v; };
        l.append(c);
      }
      b.append(l);
    }
    const values = (d) => Object.fromEntries([...d.querySelectorAll('[data-k]')].map((e) => [e.dataset.k, e.value.trim()]));
    return win({ title, body: b, wide, buttons: [{ label: 'Cancel', value: undefined }, { label: ok, value: values, primary: true }], check: check && ((v, d) => check(values(d))) });
  }

  // menu(x, y, items): a context menu. items: {label, kb, title, run, disabled} | '-' | {note}.
  // Arrow keys move, Enter runs, Esc or a click elsewhere closes; focus goes back.
  function menu(x, y, items) {
    document.querySelectorAll('.menu').forEach((m) => m.remove());
    const back = document.activeElement;
    const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
    for (const it of items) {
      if (it === '-') { m.append(document.createElement('hr')); continue; }
      if (it.note) { const n = document.createElement('div'); n.className = 'mnote'; n.textContent = it.note; m.append(n); continue; }
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.disabled = !!it.disabled;
      b.innerHTML = `${esc(it.label)}${it.kb ? `<span class="kb">${esc(it.kb)}</span>` : ''}`;
      if (it.title) b.title = it.title;
      b.onclick = () => { close(); it.run(); };
      m.append(b);
    }
    const away = (ev) => { if (!m.contains(ev.target)) close(true); };
    function close(restore) { m.remove(); removeEventListener('pointerdown', away, true); if (restore && back && back.focus) back.focus(); }
    m.addEventListener('keydown', (e) => {
      const bs = [...m.querySelectorAll('button:not(:disabled)')], i = bs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); bs[e.key === 'Home' ? 0 : bs.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') { e.preventDefault(); close(true); }
      e.stopPropagation();
    });
    m.style.left = x + 'px'; m.style.top = y + 'px'; document.body.append(m);
    const r = m.getBoundingClientRect(); // keep it on screen
    if (r.bottom > innerHeight - 4) m.style.top = Math.max(4, y - r.height) + 'px';
    if (r.right > innerWidth - 4) m.style.left = Math.max(4, x - r.width) + 'px';
    setTimeout(() => addEventListener('pointerdown', away, true));
    const first = m.querySelector('button:not(:disabled)'); if (first) first.focus();
    return m;
  }

  // ---- the "?" shortcuts list -----------------------------------------------------------
  // rows: [[keys, what], ...] or a string heading.
  function shortcuts(title, rows) {
    const t = document.createElement('table'); t.className = 'kbd';
    for (const r of rows) {
      const tr = t.insertRow();
      if (typeof r === 'string') { const th = document.createElement('th'); th.colSpan = 2; th.textContent = r; tr.append(th); continue; }
      tr.insertCell().innerHTML = r[0].split(' / ').map((k) => `<kbd>${esc(k)}</kbd>`).join(' / ');
      tr.insertCell().textContent = r[1];
    }
    return win({ title, body: t, buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // Dropping a character file (.golzar) or animations (.ezati) anywhere imports it: the studio page
  // does it (window.rigkitImport); a page inside it passes the file up. A page
  // can take a drop itself first (UI.onCharacterDrop(fn): fn(file, event) -> true when handled).
  const isChar = (f) => /\.(golzar|zip|ezati|ayish|modiri|hatami)$/i.test(f.name || ''); // characters; animations, limb mappings and behaviors for the open one
  const hasFiles = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');
  let ownDrop = null;
  function onCharacterDrop(fn) { ownDrop = fn; }
  function importer() { try { if (window.rigkitImport) return window.rigkitImport; if (window.parent !== window && window.parent.rigkitImport) return window.parent.rigkitImport; } catch (e) { /* another origin */ } return null; }
  if (typeof addEventListener === 'function') addEventListener('dragover', (e) => { if (hasFiles(e) && importer() && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  if (typeof addEventListener === 'function') addEventListener('drop', async (e) => {
    if (!hasFiles(e) || e.defaultPrevented) return;
    const files = [...e.dataTransfer.files].filter(isChar), imp = importer();
    if (!files.length || !imp) return;
    e.preventDefault();
    for (const f of files) { if (ownDrop && (await ownDrop(f, e))) continue; await imp(f); }
  });

  window.UI = { esc, fmt, scrub, typeIn, wireHot, hot, toast, win, confirm, form, menu, shortcuts, onCharacterDrop };
})();
