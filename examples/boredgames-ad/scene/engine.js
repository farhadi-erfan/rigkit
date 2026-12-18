// A small, deterministic scene player around rigkit puppets.
//
// rigkit plays one character's states as CSS animations. This file adds what
// a short film needs on top: several puppets on one stage, state changes at
// set times, tweens for placement and camera, effects, and seek(t) that
// gives the same picture for the same t every time (every Web Animation on
// the page is paused and set to its own age on the scene's clock).
'use strict';
(function (g) {
  const EASE = {
    linear: (u) => u,
    in: (u) => u * u * u,
    out: (u) => 1 - (1 - u) ** 3,
    inout: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
    back: (u) => { const c = 1.9; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; },
    hold: () => 0,
  };

  // keys: [[t, v, ease?], ...] (seconds) -> value at t. ease shapes the segment starting at that key.
  function sample(keys, t) {
    if (!Array.isArray(keys)) return keys;
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, v0, e] = keys[i];
      const [t1, v1] = keys[i + 1];
      if (t < t1) {
        const u = (EASE[e || 'inout'] || EASE.inout)((t - t0) / (t1 - t0));
        return v0 + (v1 - v0) * u;
      }
    }
    return keys[keys.length - 1][1];
  }

  class Scene {
    // root: element of size W x H. spec: {actors, events, tracks, fx}
    constructor(root, spec) {
      this.root = root;
      this.spec = spec;
      this.W = spec.width || 1920;
      this.H = spec.height || 1080;
      this.t = -1;
      this.build();
    }

    build() {
      const S = this.spec;
      this.root.innerHTML = '';
      this.root.style.cssText += `;position:relative;overflow:hidden;width:${this.W}px;height:${this.H}px;background:${S.background || '#F4EAD5'}`;
      this.world = el('div', 'world', this.root, `position:absolute;left:0;top:0;width:${this.W}px;height:${this.H}px;transform-origin:50% 50%`);
      this.back = el('div', 'backdrop', this.world, 'position:absolute;inset:0');
      if (S.backdrop) this.back.innerHTML = S.backdrop;
      this.overlay = el('div', 'overlay', this.root, 'position:absolute;inset:0;pointer-events:none');
      this.actors = {};
      for (const [name, a] of Object.entries(S.actors)) {
        const box = el('div', 'actor ' + name, this.world, `position:absolute;left:0;top:0;transform-origin:50% 100%;z-index:${a.z || 0}`);
        const inner = el('div', 'inner', box, `width:${a.width}px`);
        const p = g.rigkit.puppet(inner, g.rigkit.art[a.art], { blendMs: a.blendMs != null ? a.blendMs : 120 });
        this.actors[name] = { spec: a, box, inner, puppet: p, h: inner.getBoundingClientRect().height };
      }
      this.fxLayer = el('div', 'fx', this.world, 'position:absolute;inset:0;z-index:50;pointer-events:none');
      if (S.overlayHtml) this.overlay.innerHTML = S.overlayHtml;
      this.births = new Map();
      this.clock = 0;
      this.done = 0; // events applied
      this.events = [...S.events].sort((a, b) => a.t - b.t);
      for (const [name, a] of Object.entries(S.actors)) {
        if (a.state) this.actors[name].puppet.setState(a.state);
        for (const [k, v] of Object.entries(a.inputs || {})) this.actors[name].puppet.set(k, v);
      }
      this.age(0);
    }

    // Pause every animation on the page at its age on the scene clock.
    age(T) {
      for (const a of document.getAnimations()) {
        if (!this.births.has(a)) this.births.set(a, this.clock);
        a.pause();
        a.currentTime = Math.max(0, (T - this.births.get(a)) * 1000);
      }
    }

    seek(t) {
      if (t < this.t) { this.destroy(); this.build(); }
      const twos = this.onTwos(t);
      while (this.done < this.events.length && this.events[this.done].t <= t) {
        const e = this.events[this.done++];
        const et = twos ? Math.floor(e.t * 12) / 12 : e.t;
        this.age(et);
        this.clock = e.t;
        const A = this.actors[e.actor];
        if (e.state) A.puppet.setState(e.state);
        if (e.input) A.puppet.set(e.input, e.value);
        this.age(e.t);
      }
      this.age(twos ? Math.max(this.clock, Math.floor(t * 12) / 12) : t);
      this.t = t;
      this.place(t);
    }

    onTwos(t) {
      return (this.spec.twos || []).some(([a, b]) => t >= a && t < b);
    }

    place(t) {
      const S = this.spec;
      for (const [name, A] of Object.entries(this.actors)) {
        const tr = (S.tracks[name]) || {};
        const v = (k, d) => (tr[k] != null ? sample(tr[k], t) : A.spec[k] != null ? A.spec[k] : d);
        const x = v('x', 0), y = v('y', 900), s = v('scale', 1), r = v('rot', 0), o = v('opacity', 1), sx = v('sx', 1), sy = v('sy', 1);
        const w = A.spec.width;
        // (x, y) is where the feet stand.
        A.box.style.transform = `translate(${x - w / 2}px, ${y - A.h}px) rotate(${r}deg) scale(${s * sx}, ${s * sy})`;
        A.box.style.opacity = o;
        A.box.style.zIndex = Math.round(v('z', A.spec.z || 0));
      }
      const cam = S.tracks.camera || {};
      const c = (k, d) => (cam[k] != null ? sample(cam[k], t) : d);
      const zoom = c('zoom', 1), cx = c('x', this.W / 2), cy = c('y', this.H / 2), rot = c('rot', 0);
      const shake = c('shake', 0);
      const sx = shake ? Math.sin(t * 97) * shake + Math.sin(t * 61) * shake * 0.6 : 0;
      const sy = shake ? Math.cos(t * 83) * shake + Math.sin(t * 47) * shake * 0.5 : 0;
      this.world.style.transform = `translate(${this.W / 2 + sx}px, ${this.H / 2 + sy}px) rotate(${rot}deg) scale(${zoom}) translate(${-cx}px, ${-cy}px)`;
      this.world.style.transformOrigin = '0 0';
      if (S.fx) S.fx(this, t, sample);
    }

    destroy() {
      for (const A of Object.values(this.actors)) A.puppet.destroy && A.puppet.destroy();
      for (const a of document.getAnimations()) a.cancel();
      this.root.innerHTML = '';
    }
  }

  function el(tag, cls, parent, css) {
    const e = document.createElement(tag);
    e.className = cls;
    if (css) e.style.cssText = css;
    parent.appendChild(e);
    return e;
  }

  g.Scene = Scene;
  g.sampleKeys = sample;
  g.EASE = EASE;
})(window);
