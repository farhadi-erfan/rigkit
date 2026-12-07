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
  // win({title, body (text or a Node), buttons: [{label, value, primary, danger}], wide})
  // -> Promise of the button's value (undefined on Esc / the close button).
  function win({ title = '', body = '', buttons = [{ label: 'OK', value: true, primary: true }], wide = false } = {}) {
    const back = document.activeElement;
    const d = document.createElement('dialog'); d.className = 'win' + (wide ? ' wide' : '');
    d.innerHTML = `<div class="wbar"><span class="wtitle"></span><button class="wx" type="button" aria-label="Close" title="Close (Esc)">×</button></div><div class="wbody"></div><div class="wfoot"></div>`;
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
        const x = document.createElement('button'); x.type = 'button'; x.className = 'b' + (k.primary ? ' primary' : '') + (k.danger ? ' danger' : '');
        x.textContent = k.label; x.onclick = () => close(k.value);
        if (k.primary) primary = x;
        foot.append(x);
      }
      if (!buttons.length) foot.remove();
      d.querySelector('.wx').onclick = () => close(undefined);
      d.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
      d.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && primary && !(e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON')) { e.preventDefault(); primary.click(); }
      });
      d.addEventListener('close', () => { d.remove(); if (back && back.focus) back.focus(); resolve(out); });
      document.body.append(d);
      d.showModal();
      (b.querySelector('input,select,textarea') || primary || d.querySelector('.wx')).focus();
    });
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

  window.UI = { esc, fmt, scrub, typeIn, wireHot, hot, toast, win, shortcuts };
})();
