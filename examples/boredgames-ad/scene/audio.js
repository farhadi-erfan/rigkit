// Sound for the scene, synthesized live with Web Audio (no audio files, no
// licences): the cheesy commercial music, squeaks, switches, bleeps, punches.
// sfx(name, opts) plays one; music.start(t0) / music.stop() for the score.
'use strict';
(function (g) {
  let ctx = null, master = null, base = 0, offline = false;
  const now = () => ctx.currentTime + base;  // base: the cue's time when rendering offline

  function init() {
    if (ctx) return ctx;
    ctx = new (g.AudioContext || g.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    return ctx;
  }

  function tone({ type = 'sine', f = 440, f2 = null, t = 0, dur = 0.2, vol = 0.2, attack = 0.005, release = 0.08, dest = master, filter = null }) {
    const o = ctx.createOscillator();
    const gn = ctx.createGain();
    const s = now() + t;
    o.type = type;
    o.frequency.setValueAtTime(f, s);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, s + dur);
    gn.gain.setValueAtTime(0, s);
    gn.gain.linearRampToValueAtTime(vol, s + attack);
    gn.gain.setValueAtTime(vol, s + Math.max(attack, dur - release));
    gn.gain.linearRampToValueAtTime(0, s + dur);
    let node = o;
    if (filter) { const bq = ctx.createBiquadFilter(); Object.assign(bq, { type: filter.type }); bq.frequency.value = filter.f; bq.Q.value = filter.q || 1; node = o.connect(bq); }
    node.connect(gn).connect(dest);
    o.start(s);
    o.stop(s + dur + 0.05);
    return o;
  }

  function noise({ t = 0, dur = 0.2, vol = 0.3, f = 1000, q = 1, type = 'bandpass', f2 = null, dest = master }) {
    const len = Math.ceil(ctx.sampleRate * (dur + 0.05));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bq = ctx.createBiquadFilter();
    bq.type = type;
    const s = now() + t;
    bq.frequency.setValueAtTime(f, s);
    if (f2) bq.frequency.exponentialRampToValueAtTime(f2, s + dur);
    bq.Q.value = q;
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(vol, s);
    gn.gain.exponentialRampToValueAtTime(0.001, s + dur);
    src.connect(bq).connect(gn).connect(dest);
    src.start(s);
    src.stop(s + dur + 0.05);
  }

  const SFX = {
    squeak: ({ pitch = 1, vol = 0.12 } = {}) => tone({ type: 'sine', f: 900 * pitch, f2: 1500 * pitch, dur: 0.09, vol }),
    squeakDown: ({ pitch = 1, vol = 0.12 } = {}) => tone({ type: 'sine', f: 1400 * pitch, f2: 800 * pitch, dur: 0.09, vol }),
    boing: () => { tone({ type: 'triangle', f: 180, f2: 520, dur: 0.18, vol: 0.18 }); tone({ type: 'sine', f: 520, f2: 260, t: 0.12, dur: 0.2, vol: 0.12 }); },
    wheel: () => { for (let i = 0; i < 4; i++) tone({ type: 'sawtooth', f: 1900 + i * 80, f2: 2300, t: i * 0.16, dur: 0.07, vol: 0.025, filter: { type: 'bandpass', f: 2200, q: 6 } }); },
    jam: () => { tone({ type: 'square', f: 140, f2: 90, dur: 0.12, vol: 0.08, filter: { type: 'lowpass', f: 900 } }); noise({ dur: 0.15, vol: 0.2, f: 400 }); },
    rumble: ({ dur = 1.5 } = {}) => noise({ dur, vol: 0.12, f: 140, q: 0.7, type: 'lowpass' }),
    steps: ({ n = 6, every = 0.14 } = {}) => { for (let i = 0; i < n; i++) noise({ t: i * every, dur: 0.05, vol: 0.25, f: 700 + (i % 2) * 200, q: 2 }); },
    click: () => { noise({ dur: 0.03, vol: 0.5, f: 3000, q: 4 }); tone({ type: 'square', f: 2200, dur: 0.02, vol: 0.06 }); },
    hum: () => tone({ type: 'sawtooth', f: 60, dur: 1.2, vol: 0.03, filter: { type: 'lowpass', f: 300 }, release: 1 }),
    tick: () => tone({ type: 'triangle', f: 2600, f2: 2400, dur: 0.03, vol: 0.05 }),
    twitch: () => { tone({ type: 'square', f: 3200, dur: 0.018, vol: 0.05 }); },
    crack: () => { for (let i = 0; i < 4; i++) noise({ t: i * 0.09 + Math.random() * 0.02, dur: 0.035, vol: 0.5, f: 1800, q: 3 }); },
    bleep: ({ dur = 0.35 } = {}) => tone({ type: 'sine', f: 1000, dur, vol: 0.16, attack: 0.002, release: 0.01 }),
    // Unintelligible furious gibberish: a buzzy voice jumping between vowels.
    gibber: ({ dur = 0.4 } = {}) => {
      const s = now();
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 5;
      const gn = ctx.createGain(); gn.gain.value = 0;
      o.connect(f1).connect(gn).connect(master);
      const steps = Math.round(dur / 0.07);
      for (let i = 0; i < steps; i++) {
        const tt = s + i * 0.07;
        o.frequency.setValueAtTime(260 + Math.random() * 220, tt);
        f1.frequency.setValueAtTime([700, 1100, 450, 1600, 900][Math.floor(Math.random() * 5)], tt);
        gn.gain.setValueAtTime(0.32 * (0.6 + Math.random() * 0.4), tt);
        gn.gain.setValueAtTime(0.05, tt + 0.055);
      }
      gn.gain.setValueAtTime(0, s + dur);
      o.start(s); o.stop(s + dur + 0.05);
    },
    // ---- the full ad ----
    scroll: () => noise({ dur: 0.12, vol: 0.07, f: 2600, f2: 1200, q: 1.2 }),
    clip: ({ seed = 1 } = {}) => {  // a burst of some imaginary video: chirps and a tinny laugh
      let r = seed * 9301 % 233;
      const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
      for (let i = 0; i < 5; i++) tone({ type: 'square', f: 300 + rnd() * 900, f2: 300 + rnd() * 900, t: i * 0.07, dur: 0.06, vol: 0.03, filter: { type: 'bandpass', f: 1800 } });
      for (let i = 0; i < 4; i++) noise({ t: 0.38 + i * 0.09, dur: 0.06, vol: 0.06, f: 1400 + rnd() * 600, q: 3 });
    },
    crash: () => { noise({ dur: 0.15, vol: 0.4, f: 300, q: 0.7, type: 'lowpass' });
      for (let i = 0; i < 7; i++) tone({ type: 'sine', f: 2800 + Math.random() * 2600, t: 0.02 + i * 0.035, dur: 0.07, vol: 0.05 });
      noise({ t: 0.02, dur: 0.3, vol: 0.12, f: 5000, type: 'highpass' }); },
    bonk: () => { tone({ type: 'triangle', f: 720, f2: 480, dur: 0.09, vol: 0.22 }); tone({ type: 'sine', f: 1500, dur: 0.04, vol: 0.06 }); },
    curtain: () => noise({ dur: 0.45, vol: 0.18, f: 900, f2: 3200, q: 0.7 }),
    thud: ({ vol = 0.35 } = {}) => { tone({ type: 'sine', f: 120, f2: 45, dur: 0.2, vol }); noise({ dur: 0.14, vol: vol * 0.8, f: 450, q: 0.7, type: 'lowpass' }); },
    whoosh: () => noise({ dur: 0.35, vol: 0.4, f: 400, f2: 3000, q: 1.5 }),
    punch: () => { tone({ type: 'sine', f: 160, f2: 40, dur: 0.25, vol: 0.7 }); noise({ dur: 0.18, vol: 0.6, f: 900, q: 0.8 }); noise({ t: 0.02, dur: 0.3, vol: 0.3, f: 3000, q: 0.5, type: 'highpass' }); },
    distort: () => { tone({ type: 'square', f: 90, dur: 0.4, vol: 0.12, filter: { type: 'lowpass', f: 1200 } }); noise({ dur: 0.4, vol: 0.25, f: 2500, q: 0.4 }); },
    clatter: () => { noise({ dur: 0.12, vol: 0.6, f: 200, q: 0.7, type: 'lowpass' }); for (let i = 0; i < 5; i++) noise({ t: 0.05 + i * 0.07 + Math.random() * 0.03, dur: 0.05, vol: 0.4 / (i + 1), f: 1500 + Math.random() * 2000, q: 3 }); },
    puff: () => noise({ dur: 0.25, vol: 0.18, f: 600, q: 0.6, type: 'lowpass' }),
    flash: () => noise({ dur: 0.08, vol: 0.2, f: 6000, type: 'highpass' }),
  };

  // The score: a relentlessly optimistic jingle that builds, then stops dead.
  // C major, I-V-vi-IV, getting louder and busier from 'start' to 'peak'.
  const music = {
    nodes: [],
    play(span, peakAt) {
      // span: seconds the music runs before the peak; peakAt: when to hit the top chord (s from now).
      const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(master);
      this.bus = bus;
      const bpm = 132, beat = 60 / bpm;
      const chords = [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]];
      const hz = (m) => 440 * 2 ** ((m - 69) / 12);
      const beats = Math.floor(span / beat);
      for (let b = 0; b < beats; b++) {
        const t = b * beat;
        const k = b / beats; // 0..1 build
        const ch = chords[Math.floor(b / 4) % 4];
        // bass
        if (b % 2 === 0) tone({ type: 'triangle', f: hz(ch[0] - 24), t, dur: beat * 0.9, vol: 0.14 + 0.08 * k, dest: bus });
        // bouncy arpeggio
        for (let s = 0; s < 2; s++) {
          const n = ch[(b * 2 + s) % 3] + 12;
          tone({ type: 'square', f: hz(n), t: t + s * beat / 2, dur: beat / 2 * 0.6, vol: 0.025 + 0.03 * k, dest: bus, filter: { type: 'lowpass', f: 1800 + 2500 * k } });
        }
        // claps and a rising snare roll near the top
        if (b % 2 === 1) noise({ t, dur: 0.08, vol: 0.12 + 0.2 * k, f: 1800, q: 1.2, dest: bus });
        if (k > 0.7) for (let r = 0; r < 4; r++) noise({ t: t + r * beat / 4, dur: 0.05, vol: 0.05 + 0.25 * (k - 0.7) * 3, f: 2500, q: 1, dest: bus });
        // brass-ish stabs later on
        if (k > 0.45 && b % 4 === 0) ch.forEach((m) => tone({ type: 'sawtooth', f: hz(m + 12), t, dur: beat * 0.7, vol: 0.03 + 0.04 * k, dest: bus, filter: { type: 'lowpass', f: 2200 } }));
      }
      // the 'glorious' top chord, held until it's cut
      const top = [60, 64, 67, 72];
      top.forEach((m) => tone({ type: 'sawtooth', f: hz(m + 12), t: peakAt, dur: 4, vol: 0.06, dest: bus, filter: { type: 'lowpass', f: 3000 }, release: 0.01 }));
      tone({ type: 'triangle', f: hz(36), t: peakAt, dur: 4, vol: 0.2, dest: bus, release: 0.01 });
      for (let r = 0; r < 24; r++) noise({ t: peakAt + r * 0.04, dur: 0.04, vol: 0.18, f: 2500, q: 1, dest: bus });
    },
    // A record-scratch-free hard cut: the music simply stops.
    cut() { if (this.bus) { this.bus.gain.setValueAtTime(0, now()); if (!offline) this.bus.disconnect(); this.bus = null; } },
  };

  g.Sound = {
    init,
    sfx: (name, o) => { if (ctx && !g.Sound.muted) SFX[name](o); },
    music: { play: (a, b) => ctx && !g.Sound.muted && music.play(a, b), cut: () => ctx && music.cut() },
    muted: false,
    // Render a cue list to a WAV (base64), for the video export. sound: [{t, name, opts} | {t, music, span, peakAt}]
    async renderWav(sound, seconds, rate = 48000) {
      offline = true;
      ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
      master = ctx.createGain(); master.gain.value = 0.8;
      const comp = ctx.createDynamicsCompressor();
      master.connect(comp).connect(ctx.destination);
      for (const s of sound) {
        base = s.t;
        if (s.music === 'play') music.play(s.span, s.peakAt);
        else if (s.music === 'cut') music.cut();
        else SFX[s.name](s.opts);
      }
      base = 0;
      const buf = await ctx.startRendering();
      const n = buf.length, out = new DataView(new ArrayBuffer(44 + n * 4));
      const str = (o, x) => [...x].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
      str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
      out.setUint16(22, 2, true); out.setUint32(24, rate, true); out.setUint32(28, rate * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
      str(36, 'data'); out.setUint32(40, n * 4, true);
      const L = buf.getChannelData(0), R = buf.getChannelData(1);
      for (let i = 0; i < n; i++) {
        out.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
        out.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
      }
      let bin = ''; const bytes = new Uint8Array(out.buffer);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      ctx = null; offline = false;
      return btoa(bin);
    },
    stopAll() { if (ctx) { music.cut(); ctx.close(); ctx = null; } },
  };
})(window);
