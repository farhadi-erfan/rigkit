// rigkit runtime: shows a character built by `rigkit build` in a web page,
// as an animated SVG (no dependencies) or from its .riv file (with the Rive
// web runtime, @rive-app/canvas, loaded as the global `rive`).
//
//   <script src="rigkit.js"></script>
//   <script src="build/cat.rigkit.js"></script>          <!-- the art: rigkit.art.cat -->
//   const cat = rigkit.puppet(document.querySelector('#cat'), rigkit.art.cat);
//   const cat = rigkit.puppet(el, rigkit.art.cat, { riv: 'build/cat.riv' });   // Rive, SVG until it loads
//   cat.setState('walk');  cat.set('dir', -1);  cat.set('lookX', 80);  cat.set('holding', true);
//
// The container decides the size: the character's box fills its width
// (height follows the box's proportions). art.meta.anchor says which point of
// the box is the character's place: 'bottom' (its feet, on the bottom edge) or
// 'center' (top-down characters and props); puppet.anchor repeats it. Squashes,
// tails and raised arms may draw outside the box.
(function (g) {
  'use strict';
  const rk = (g.rigkit = g.rigkit || {});
  rk.art = rk.art || {};

  const styled = new WeakMap(); // root (document or shadow root) -> Set(names)
  function addStyle(root, art) {
    const seen = styled.get(root) || new Set();
    styled.set(root, seen);
    if (seen.has(art.meta.name)) return;
    seen.add(art.meta.name);
    const style = document.createElement('style');
    style.textContent = art.css;
    (root.head || root).appendChild(style);
  }

  // Whether a toggle input is on for value v.
  function toggleOn(when, v) {
    const [op, x] = when;
    switch (op) {
      case 'equal': return v === x;
      case 'notEqual': return v !== x;
      case 'lessThan': return v < x;
      case 'lessThanOrEqual': return v <= x;
      case 'greaterThan': return v > x;
      case 'greaterThanOrEqual': return v >= x;
    }
    return false;
  }

  class SvgPuppet {
    constructor(el, art, opts = {}) {
      this.el = el;
      this.art = art;
      this.kind = 'svg';
      this.anchor = art.meta.anchor || 'bottom';
      addStyle(opts.styleRoot || el.getRootNode() || document, art);
      el.insertAdjacentHTML('beforeend', art.svg);
      this.svg = el.lastElementChild;
      this.svg.style.cssText = 'display:block;width:100%;height:auto;overflow:visible';
      this.state = art.meta.states[0];
      for (const [name, def] of Object.entries(art.meta.inputs)) if (def.default != null) this.set(name, def.default);
    }
    setState(name) {
      if (!this.art.meta.states.includes(name)) throw new Error(`${this.art.meta.name} has no state "${name}"`);
      this.state = name;
      this.svg.dataset.state = name;
    }
    set(name, value) {
      const def = this.art.meta.inputs[name];
      if (!def) throw new Error(`${this.art.meta.name} has no input "${name}"`);
      if (def.views) this.svg.setAttribute(`data-${name}`, String(Math.max(0, Math.min(def.views.length - 1, Math.round(value)))));
      else if (def.toggle) this.svg.setAttribute(`data-${name}`, toggleOn(def.toggle.when, value) ? 'on' : 'off');
      else if (def.blend) {
        const t = (value - def.blend.from) / (def.blend.to - def.blend.from);
        this.svg.style.setProperty(`--rk-${name}`, String(Math.max(0, Math.min(1, t))));
      }
    }
    destroy() {
      this.svg.remove();
    }
  }

  // Draws the .riv on a canvas lined up with the character's box (the
  // artboard has room round the box: meta.rive.frame). Shows the SVG until
  // the file has loaded, and keeps it if loading fails.
  class RivePuppet {
    constructor(el, art, opts) {
      const R = opts.rive || g.rive;
      if (!R) throw new Error('rigkit: the Rive runtime (global `rive`) is not loaded');
      this.el = el;
      this.art = art;
      this.kind = 'rive';
      this.anchor = art.meta.anchor || 'bottom';
      this.values = {};
      this.fallback = new SvgPuppet(el, art, opts);
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      const f = art.meta.rive.frame;
      const k = 100 / f.box[0];
      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        position: 'absolute', bottom: -((f.bottom || 0) / f.box[1]) * 100 + '%', pointerEvents: 'none',
        // Widths are shares of the box's width (the container's), heights of
        // the box's height (the SVG's, which sets the container's height).
        left: -f.left * k + '%', width: f.width * k + '%',
        height: (f.height / f.box[1]) * 100 + '%',
        visibility: 'hidden',
      });
      el.appendChild(this.canvas);
      const src = typeof opts.riv === 'string' ? { src: opts.riv } : { buffer: opts.riv };
      this.rive = new R.Rive({
        ...src,
        canvas: this.canvas,
        artboard: art.meta.rive.artboard,
        stateMachines: art.meta.rive.stateMachine,
        autoplay: true,
        autoBind: true,
        layout: new R.Layout({ fit: R.Fit.Contain, alignment: R.Alignment.BottomCenter }),
        onLoad: () => {
          this.vmi = this.rive.viewModelInstance || null;
          this.loaded = true;
          this._resize();
          for (const [k, v] of Object.entries(this.values)) this._apply(k, v);
          this.canvas.style.visibility = 'visible';
          this.fallback.svg.style.visibility = 'hidden';
          if (opts.onLoad) opts.onLoad(this);
        },
        onLoadError: (e) => {
          console.warn('[rigkit] could not load the Rive file; showing the SVG', e);
          this.canvas.remove();
          this.kind = 'svg';
          if (opts.onError) opts.onError(e);
        },
      });
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(el);
      this.state = art.meta.states[0];
      for (const [name, def] of Object.entries(art.meta.inputs)) if (def.default != null) this.values[name] = def.default;
    }
    _resize() {
      if (!this.loaded) return;
      const dpr = g.devicePixelRatio || 1;
      const r = this.canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.rive.resizeToCanvas();
      }
    }
    _apply(name, value) {
      if (!this.vmi) return;
      try {
        const p = typeof value === 'boolean' ? this.vmi.boolean(name) : this.vmi.number(name);
        if (p) p.value = value;
      } catch (e) {
        /* no such property */
      }
    }
    setState(name) {
      this.fallback.setState(name);
      this.state = name;
      this.values.state = this.art.meta.states.indexOf(name);
      this._apply('state', this.values.state);
    }
    set(name, value) {
      this.fallback.set(name, value);
      this.values[name] = value;
      this._apply(name, value);
    }
    destroy() {
      this._ro.disconnect();
      try {
        this.rive.cleanup();
      } catch (e) {
        /* already gone */
      }
      this.canvas.remove();
      this.fallback.destroy();
    }
  }

  // opts.riv: URL or ArrayBuffer of the .riv (needs the Rive runtime); without
  //           it, the animated SVG.
  // opts.styleRoot: where the SVG's <style> goes (a shadow root, say);
  //           defaults to the container's document or shadow root.
  rk.puppet = (el, art, opts = {}) => (opts.riv && (opts.rive || g.rive) ? new RivePuppet(el, art, opts) : new SvgPuppet(el, art, opts));
  rk.SvgPuppet = SvgPuppet;
  rk.RivePuppet = RivePuppet;
})(typeof globalThis !== 'undefined' ? globalThis : window);
