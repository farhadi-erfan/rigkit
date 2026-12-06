// Timing tables: a state's animation as rows (part, channel, segment, start,
// duration, from, to, easing) instead of keys, and edits on those rows turned
// back into keys. Shared by the CLI (rigkit anim <char> timing), MCP (through
// rigkit_anim) and the studio's Animate tab (served to the page), so all three
// read and write timing the same way. Frames are 60 fps; a channel's keys are
// [{t (0..1), v, ease}], the ease of a key shaping the segment that starts at it.
(function (g) {
  'use strict';
  const EASES = ['inout', 'in', 'out', 'linear', 'hold'];
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // A state's entry {frames, parts: {part: {channel: number | keys}}} -> rows.
  // A held channel (a number) is one row, easing "held".
  function table(entry) {
    const F = entry.frames || 60;
    const rows = [];
    for (const [part, chs] of Object.entries(entry.parts || {})) {
      for (const [channel, v] of Object.entries(chs)) {
        if (typeof v === 'number') { rows.push({ part, channel, segment: 0, start: 0, duration: F, from: r3(v), to: r3(v), easing: 'held' }); continue; }
        const ks = v.slice().sort((a, b) => a.t - b.t);
        for (let i = 1; i < ks.length; i++) {
          const a = ks[i - 1], b = ks[i];
          rows.push({ part, channel, segment: i, start: Math.round(a.t * F), duration: Math.round((b.t - a.t) * F), from: r3(a.v), to: r3(b.v), easing: a.ease || 'inout' });
        }
      }
    }
    return rows;
  }

  // One row's change -> the channel's new keys. segment: 1-based (from key
  // segment-1 to key segment). change: {start, duration (frames), easing, from, to}.
  // A held channel (a number) becomes two keys first. Keys stay in order, a
  // frame apart at least: a start or an end stops a frame short of its
  // neighbour. Only the keys this row moves are put on whole frames.
  function edit(value, segment, change, frames) {
    const F = frames || 60;
    for (const k of ['start', 'duration', 'from', 'to']) {
      if (change[k] != null && (typeof change[k] !== 'number' || !Number.isFinite(change[k]))) throw new Error(`${k} must be a number (got ${JSON.stringify(change[k])})`);
    }
    if (change.duration != null && change.duration < 1) throw new Error('duration is at least 1 frame');
    const ks = typeof value === 'number' ? [{ t: 0, v: value }, { t: 1, v: value }] : value.map((k) => ({ ...k })).sort((a, b) => a.t - b.t);
    const i = typeof value === 'number' ? 1 : segment;
    if (!Number.isInteger(i) || i < 1 || i >= ks.length) throw new Error(`no segment ${segment} (this channel has ${ks.length - 1}, counting from 1)`);
    const a = ks[i - 1], b = ks[i], f = 1 / F;
    const loA = i >= 2 ? ks[i - 2].t + f : 0; // a's earliest: a frame after the key before it
    const hiB = i + 1 < ks.length ? ks[i + 1].t - f : 1; // b's latest: a frame before the key after it
    if (hiB - loA < f - 1e-9) throw new Error('no room to move this segment: its neighbouring keys are a frame apart');
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    if (change.start != null) {
      const len = b.t - a.t;
      a.t = clamp(Math.round(change.start) / F, loA, hiB - f);
      // Moving a segment keeps its length when it can, except that the state's
      // last key stays at its end (the segment stretches instead).
      const pinned = i + 1 === ks.length && b.t >= 1 - 1e-9;
      if (change.duration == null && !pinned) b.t = clamp(a.t + len, a.t + f, hiB);
    }
    if (change.duration != null) b.t = clamp(a.t + Math.max(1, Math.round(change.duration)) / F, a.t + f, hiB);
    if (change.easing != null) {
      if (!EASES.includes(change.easing)) throw new Error(`easing is one of ${EASES.join(', ')}`);
      if (change.easing === 'inout') delete a.ease; else a.ease = change.easing;
    }
    if (change.from != null) a.v = change.from;
    if (change.to != null) b.v = change.to;
    return ks;
  }

  // Duration text (frames, 500ms, 0.5s) -> frames at 60 fps; anything else throws.
  function frames(v) {
    const m = /^\s*(-?\d+(?:\.\d+)?|-?\.\d+)\s*(ms|s)?\s*$/.exec(typeof v === 'number' ? String(v) : typeof v === 'string' ? v : '');
    if (!m) throw new Error(`"${v === true ? '' : v}" isn't a time: frames (12), milliseconds (500ms) or seconds (0.5s)`);
    const n = parseFloat(m[1]);
    return m[2] === 'ms' ? (n / 1000) * 60 : m[2] === 's' ? n * 60 : n;
  }

  const api = { table, edit, frames, EASES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else g.rigkitTiming = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
