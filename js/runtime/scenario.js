// rigkit scenario player: a sequence of several built characters on one stage,
// played on a clock. Load rigkit.js and each character's art module first.
//
//   const sc = rigkit.scenario(stageEl, spec, { assets: 'scenarios/joke/' });
//   sc.play(); sc.pause(); sc.seek(2.5); sc.time; sc.duration; sc.destroy();
//   sc.onTime = (t) => …           // called on every frame while it plays
//
// spec (a scenario file, scenarios/<name>.json):
//   { width, height, fps, duration, background, backdrop,
//   { …, backdropBox: { x, y, width, height }?   // where the backdrop goes (default: it fills the frame)
//     actors: [{ id, character, x, y, width, scale, rot, opacity, z, flip,
//                clips: [{ t, state }],                   // the state from t until the next clip
//                keys: { x|y|scale|rot|opacity|z|flip: [[t, v, ease?], …] },   // flip steps (true/false)
//                inputs: { name: [[t, v, ease?], …] } }],   // numbers ease, others switch
//     overlays: [{ id, x, y, width, height, scale, rot, opacity, z, screen,     // effects: pictures, text, boxes
//                  file | text, size, color, fill, line, lineWidth, radius,
//                  keys: { any of those but id, file and screen: [[t, v, ease?], …] } }],
//     camera: { keys: { x|y|zoom|rot|shake: [[t, v, ease?], …] } },
//     captions: [{ t, dur, text }], audio: [{ t, file, gain }], markers: [{ t, name }],
//     nests: [{ id, scenario, t, in?, out?, x?, y?, scale?, z? }],   // other scenarios placed in this one
//     nested: { name: spec, … } }                                 // their specs (rigkit fills this in)
//
// A nest plays another scenario from its time `in` to `out` (default: all of
// it), starting at t, its frame centred on (x, y) (default: the middle) and
// scaled. Its actors, effects, captions and sounds join this one for that
// stretch (its own camera and backdrop don't); nests can hold nests.
//
// An overlay is a picture (file), text, or a box (fill, line, radius), centred on
// (x, y). One in the world shares the actors' z and moves with the camera; one on
// the screen (screen: true) stays put above them (a flash, a fade to black).
//
// (x, y) is where an actor's feet stand (its anchor), in stage pixels. A key's
// ease shapes the stretch that starts at that key: linear, in, out, inout
// (the default), back (overshoots), hold (keeps the value until the next key).
//
// seek(t) gives the same picture for the same t every time: every animation
// on the page is paused and set to its own age on the scenario's clock, so a
// page that shows a scenario should show only that (exports and renders do).
(function (g) {
  'use strict';
  const rk = (g.rigkit = g.rigkit || {});

  const EASE = {
    linear: (u) => u,
    in: (u) => u * u * u,
    out: (u) => 1 - (1 - u) ** 3,
    inout: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
    back: (u) => { const c = 1.9; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; },
    hold: () => 0,
  };

  // keys: [[t, v, ease?], …] -> the value at t (numbers ease; anything else steps).
  function sample(keys, t, d) {
    if (!Array.isArray(keys) || !keys.length) return d;
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, v0, e] = keys[i];
      const [t1, v1] = keys[i + 1];
      if (t < t1) {
        if (typeof v0 !== 'number' || typeof v1 !== 'number') return v0;
        const u = (EASE[e || 'inout'] || EASE.inout)((t - t0) / (t1 - t0 || 1));
        return v0 + (v1 - v0) * u;
      }
    }
    return keys[keys.length - 1][1];
  }

  // How long a scenario runs: its duration, else its last key, clip, caption or marker.
  function lengthOf(spec) {
    if (spec.duration > 0) return spec.duration;
    let end = 0;
    const keys = (o) => { for (const k of Object.values(o || {})) for (const x of k || []) end = Math.max(end, x[0]); };
    for (const a of spec.actors || []) { keys(a.keys); keys(a.inputs); for (const c of a.clips || []) end = Math.max(end, c.t); }
    for (const o of spec.overlays || []) keys(o.keys);
    keys((spec.camera || {}).keys);
    for (const c of spec.captions || []) end = Math.max(end, c.t + (c.dur || 0));
    for (const m of spec.markers || []) end = Math.max(end, m.t);
    return end + 1;
  }

  // A spec with its nests played out: their actors, effects, captions and sounds
  // shifted, moved and scaled into this one, shown only while the nest plays.
  function expand(spec, depth) {
    depth = depth || 0;
    if (!spec || !(spec.nests || []).length || !spec.nested || depth > 8) return spec;
    const out = Object.assign({}, spec, { actors: (spec.actors || []).slice(), overlays: (spec.overlays || []).slice(), captions: (spec.captions || []).slice(), audio: (spec.audio || []).slice(), nests: [] });
    const W = spec.width || 1920, H = spec.height || 1080;
    for (const n of spec.nests) {
      const src = spec.nested[n.scenario];
      if (!src) continue;
      const inner = expand(Object.assign({}, src, { nested: spec.nested }), depth + 1);
      const iW = inner.width || 1920, iH = inner.height || 1080, len = lengthOf(inner);
      const a0 = +n.in || 0, a1 = n.out != null ? +n.out : len, t0 = +n.t || 0, sh = t0 - a0;
      if (!(a1 > a0)) continue;
      const span = [t0, t0 + (a1 - a0)];
      const s = n.scale != null ? +n.scale : 1, cx = n.x != null ? +n.x : W / 2, cy = n.y != null ? +n.y : H / 2, dz = +n.z || 0;
      const X = (v) => cx + s * (v - iW / 2), Y = (v) => cy + s * (v - iH / 2);
      const shift = (keys, f) => { const o = {}; for (const [k, l] of Object.entries(keys || {})) o[k] = (l || []).map((x) => [x[0] + sh, f && f[k] && typeof x[1] === 'number' ? f[k](x[1]) : x[1], x[2]].filter((v, i) => i < 2 || v !== undefined)); return o; };
      const pos = { x: X, y: Y, scale: (v) => v * s, z: (v) => v + dz };
      const within = (sp) => (sp ? [Math.max(span[0], sp[0] + sh), Math.min(span[1], sp[1] + sh)] : span);
      for (const a of inner.actors || []) {
        const clips = (a.clips || []).map((c) => ({ t: c.t + sh, state: c.state }));
        const before = clips.filter((c) => c.t <= t0).pop();   // what it's doing when the nest starts
        const kept = clips.filter((c) => c.t > t0);
        if (before) kept.unshift({ t: t0, state: before.state });
        out.actors.push(Object.assign({}, a, {
          id: n.id + '/' + a.id, x: X(a.x != null ? a.x : iW / 2), y: Y(a.y != null ? a.y : iH * 0.85), scale: (a.scale != null ? a.scale : 1) * s, z: (a.z || 0) + dz,
          clips: kept, keys: shift(a.keys, pos), inputs: shift(a.inputs), span: within(a.span),
        }));
      }
      for (const o of inner.overlays || []) {
        const screen = !!o.screen;
        out.overlays.push(Object.assign({}, o, screen ? { id: n.id + '/' + o.id, keys: shift(o.keys), span: within(o.span) } : {
          id: n.id + '/' + o.id, x: X(o.x != null ? o.x : iW / 2), y: Y(o.y != null ? o.y : iH / 2), scale: (o.scale != null ? o.scale : 1) * s, z: (o.z || 0) + dz,
          keys: shift(o.keys, pos), span: within(o.span),
        }));
      }
      for (const c of inner.captions || []) { const t = c.t + sh, e = t + (c.dur || 2); if (e > span[0] && t < span[1]) out.captions.push(Object.assign({}, c, { t: Math.max(t, span[0]), dur: Math.min(e, span[1]) - Math.max(t, span[0]) })); }
      for (const x of inner.audio || []) { const t = x.t + sh; if (t >= span[0] - 1e-6 && t < span[1]) out.audio.push(Object.assign({}, x, { t })); }
    }
    delete out.nested;
    return out;
  }

  function el(tag, cls, parent, css) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (css) e.style.cssText = css;
    parent.appendChild(e);
    return e;
  }

  class Scenario {
    constructor(root, spec, opts = {}) {
      this.root = root;
      spec = expand(spec);
      this.spec = spec;
      this.opts = opts;
      this.W = spec.width || 1920;
      this.H = spec.height || 1080;
      this.duration = lengthOf(spec);
      this.time = 0;
      this.playing = false;
      this.onTime = null;
      this.sounds = [];
      this.build();
      this.seek(0);
    }

    url(file) { return /^(data:|https?:|\/)/.test(file) ? file : (this.opts.assets || '') + file; }

    build() {
      const S = this.spec;
      this.root.innerHTML = '';
      this.root.style.position = this.root.style.position || 'relative';
      this.root.style.overflow = 'hidden';
      this.root.style.width = this.W + 'px';
      this.root.style.height = this.H + 'px';
      this.root.style.background = S.background || '#ffffff';
      this.world = el('div', 'rk-world', this.root, `position:absolute;left:0;top:0;width:${this.W}px;height:${this.H}px;transform-origin:0 0`);
      const bb = S.backdropBox || { x: 0, y: 0, width: this.W, height: this.H };
      if (S.backdrop) el('img', 'rk-backdrop', this.world, `position:absolute;left:${bb.x}px;top:${bb.y}px;width:${bb.width}px;height:${bb.height}px;object-fit:cover`).src = this.url(S.backdrop);
      this.actors = [];
      for (const a of S.actors || []) {
        const art = (rk.art || {})[a.character];
        const box = el('div', 'rk-actor', this.world, `position:absolute;left:0;top:0;z-index:${a.z || 0}`);
        box.dataset.actor = a.id;
        const inner = el('div', 'rk-inner', box, `width:${a.width || 300}px`);
        if (!art) { inner.textContent = `${a.character}: not built`; inner.style.cssText += ';font:14px sans-serif;color:#b00;border:1px dashed #b00;padding:8px'; this.actors.push({ spec: a, box, inner, puppet: null, h: 40 }); continue; }
        const p = rk.puppet(inner, art, { blendMs: a.blendMs != null ? a.blendMs : undefined });
        const h = inner.offsetHeight || (a.width || 300); // layout size: a scaled stage (a monitor) doesn't change it
        this.actors.push({ spec: a, box, inner, puppet: p, h, anchor: (art.meta && art.meta.anchor) || 'bottom' });
      }
      // Effects: in the world (with the camera) or on the screen (above everything, still).
      this.screen = el('div', 'rk-screen', this.root, `position:absolute;left:0;top:0;width:${this.W}px;height:${this.H}px;pointer-events:none`);
      this.overlays = [];
      for (const o of S.overlays || []) {
        const box = el('div', 'rk-overlay', o.screen ? this.screen : this.world, 'position:absolute;left:0;top:0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;white-space:pre-wrap;overflow:visible');
        box.dataset.overlay = o.id;
        let img = null;
        if (o.file) { img = el('img', '', box, 'display:block;width:100%;height:100%;object-fit:contain;pointer-events:none'); img.src = this.url(o.file); img.draggable = false; }
        else box.dir = 'auto';
        this.overlays.push({ spec: o, box, img, last: {} });
      }
      this.captionEl = el('div', 'rk-caption', this.root, 'position:absolute;left:5%;right:5%;bottom:5%;text-align:center;font:600 44px/1.3 system-ui,sans-serif;color:#fff;text-shadow:0 2px 6px #000;pointer-events:none');
      this.captionEl.dir = 'auto'; // right-to-left text reads right
      if (this.opts.captions === false) this.captionEl.hidden = true;
      // State changes, in time order: [{t, actor, state}] and stepped inputs.
      this.events = [];
      for (const A of this.actors) for (const c of A.spec.clips || []) if (c.state) this.events.push({ t: c.t, A, state: c.state });
      this.events.sort((a, b) => a.t - b.t);
      this.births = new Map();
      this.clock = 0;
      this.done = 0;
      this.shown = -1;
      this.age(0);
    }

    // Pause every animation on the page at its age on the scenario's clock.
    age(T) {
      for (const a of document.getAnimations()) {
        if (!this.births.has(a)) this.births.set(a, this.clock);
        a.pause();
        a.currentTime = Math.max(0, (T - this.births.get(a)) * 1000);
      }
      if (rk.reshapeAll) rk.reshapeAll(); // dynamic layers drawn for this moment
    }

    seek(t) {
      t = Math.max(0, Math.min(this.duration, +t || 0));
      if (t < this.shown) { this.teardown(); this.build(); }
      while (this.done < this.events.length && this.events[this.done].t <= t) {
        const e = this.events[this.done++];
        this.age(e.t);
        this.clock = e.t;
        if (e.A.puppet) e.A.puppet.setState(e.state);
        this.age(e.t);
      }
      this.age(t);
      this.shown = t;
      this.time = t;
      this.place(t);
      return t;
    }

    place(t) {
      for (const A of this.actors) {
        const a = A.spec, k = a.keys || {};
        const v = (n, d) => sample(k[n], t, a[n] != null ? a[n] : d);
        const x = v('x', this.W / 2), y = v('y', this.H * 0.85), s = v('scale', 1), r = v('rot', 0), o = v('opacity', 1);
        const fk = k.flip, f = fk && fk.length ? fk.filter((x) => x[0] <= t).pop() : null;   // flip steps: the last key at or before t
        const flip = f ? f[1] === true || f[1] === 1 || f[1] === -1 : fk && fk.length ? fk[0][1] === true || fk[0][1] === 1 || fk[0][1] === -1 : a.flip;
        const w = a.width || 300;
        const top = A.anchor === 'center' ? A.h / 2 : A.h;
        A.box.style.transformOrigin = `${w / 2}px ${top}px`;
        A.box.style.transform = `translate(${x - w / 2}px, ${y - top}px) rotate(${r}deg) scale(${s * (flip ? -1 : 1)}, ${s})`;
        A.box.style.opacity = o;
        A.box.style.display = a.span && (t < a.span[0] || t >= a.span[1]) ? 'none' : '';
        A.box.style.zIndex = Math.round(v('z', a.z || 0));
        if (A.puppet) for (const [name, keys] of Object.entries(a.inputs || {})) {
          const val = sample(keys, t);
          if (val !== undefined && A.last !== undefined && A.last[name] === val) continue;
          (A.last = A.last || {})[name] = val;
          try { A.puppet.set(name, val, { blendMs: 0 }); } catch (e) { /* not an input of this character */ }
        }
      }
      for (const O of this.overlays) this.placeOverlay(O, t);
      const ck = (this.spec.camera || {}).keys || {};
      const c = (n, d) => sample(ck[n], t, d);
      const zoom = c('zoom', 1), cx = c('x', this.W / 2), cy = c('y', this.H / 2), rot = c('rot', 0), shake = c('shake', 0);
      const sx = shake ? Math.sin(t * 97) * shake + Math.sin(t * 61) * shake * 0.6 : 0;
      const sy = shake ? Math.cos(t * 83) * shake + Math.sin(t * 47) * shake * 0.5 : 0;
      this.world.style.transform = `translate(${this.W / 2 + sx}px, ${this.H / 2 + sy}px) rotate(${rot}deg) scale(${zoom}) translate(${-cx}px, ${-cy}px)`;
      const cap = (this.spec.captions || []).find((x) => t >= x.t && t < x.t + (x.dur || 2));
      const text = cap ? cap.text : '';
      if (this.captionEl.textContent !== text) this.captionEl.textContent = text;
    }

    placeOverlay(O, t) {
      const o = O.spec, k = o.keys || {};
      const v = (n, d) => sample(k[n], t, o[n] != null ? o[n] : d);
      const w = v('width', o.file ? 200 : 0), h = v('height', 0), x = v('x', this.W / 2), y = v('y', this.H / 2);
      const b = O.box, st = b.style;
      if (o.span) { st.display = t < o.span[0] || t >= o.span[1] ? 'none' : 'flex'; if (st.display === 'none') return; }
      // Size: a picture keeps its shape when only its width is given; text sizes to fit.
      st.width = w ? w + 'px' : 'auto';
      st.height = h ? h + 'px' : 'auto';
      if (O.img) O.img.style.height = h ? '100%' : 'auto';
      if (!O.img) {
        const text = v('text', '');
        if (O.last.text !== text) { b.textContent = text == null ? '' : String(text); O.last.text = text; }
        st.font = `800 ${v('size', 48)}px/1.15 system-ui,sans-serif`;
        st.color = v('color', '#000');
        st.padding = text ? `${Math.round(v('size', 48) * 0.25)}px ${Math.round(v('size', 48) * 0.45)}px` : '0';
      }
      const lw = v('lineWidth', o.line ? 4 : 0);
      st.background = v('fill', 'transparent');
      st.border = lw ? `${lw}px solid ${v('line', '#000')}` : 'none';
      const r = v('radius', 0);
      st.borderRadius = typeof r === 'number' ? r + 'px' : r;
      // Centred on (x, y): measure after the size is set.
      const bw = w || b.offsetWidth, bh = h || b.offsetHeight;
      st.transformOrigin = '50% 50%';
      st.transform = `translate(${x - bw / 2}px, ${y - bh / 2}px) rotate(${v('rot', 0)}deg) scale(${v('scale', 1)})`;
      st.opacity = v('opacity', 1);
      st.zIndex = Math.round(v('z', o.screen ? 0 : 100));
      st.display = v('opacity', 1) <= 0 ? 'none' : 'flex';
    }

    // Sound plays in the page while it plays (exports mix it into the video instead).
    sound(on) {
      if (!on) { for (const s of this.sounds) s.el.pause(); return; }
      if (!this.sounds.length) this.sounds = (this.spec.audio || []).filter((a) => a.file).map((a) => { const e = new Audio(this.url(a.file)); e.volume = Math.max(0, Math.min(1, a.gain != null ? a.gain : 1)); return { a, el: e }; });
      for (const s of this.sounds) {
        const into = this.time - (s.a.t || 0);
        clearTimeout(s.wait);
        if (into >= 0) { try { s.el.currentTime = into; } catch (e) { /* not loaded yet */ } s.el.play().catch(() => {}); } else { s.el.pause(); s.wait = setTimeout(() => { if (this.playing) { s.el.currentTime = 0; s.el.play().catch(() => {}); } }, -into * 1000); }
      }
    }

    play() {
      if (this.playing) return;
      if (this.time >= this.duration) this.seek(0);
      this.playing = true;
      const from = this.time, start = performance.now();
      this.sound(true);
      const step = () => {
        if (!this.playing) return;
        const t = from + (performance.now() - start) / 1000;
        if (t >= this.duration) { this.seek(this.duration); this.pause(); if (this.onEnd) this.onEnd(); if (this.onTime) this.onTime(this.time); return; }
        this.seek(t);
        if (this.onTime) this.onTime(t);
        this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    }

    pause() { this.playing = false; cancelAnimationFrame(this.raf); this.sound(false); for (const s of this.sounds) clearTimeout(s.wait); }

    teardown() {
      for (const A of this.actors || []) if (A.puppet && A.puppet.destroy) A.puppet.destroy();
      for (const a of document.getAnimations()) a.cancel();
      this.root.innerHTML = '';
    }

    destroy() { this.pause(); this.teardown(); }
  }

  rk.scenario = (root, spec, opts) => new Scenario(root, spec, opts);
  rk.scenario.sample = sample;
  rk.scenario.lengthOf = lengthOf;
  rk.scenario.expand = expand;
  rk.scenario.EASES = Object.keys(EASE);
})(typeof window !== 'undefined' ? window : globalThis);
