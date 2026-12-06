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
  // A held channel (a number) becomes two keys first. Keys stay in order: a
  // start or an end is clamped between its neighbours.
  function edit(value, segment, change, frames) {
    const F = frames || 60;
    const ks = typeof value === 'number' ? [{ t: 0, v: value }, { t: 1, v: value }] : value.map((k) => ({ ...k })).sort((a, b) => a.t - b.t);
    const i = typeof value === 'number' ? 1 : segment;
    if (!(i >= 1 && i < ks.length)) throw new Error(`no segment ${segment} (this channel has ${ks.length - 1})`);
    const a = ks[i - 1], b = ks[i];
    const lo = i >= 2 ? ks[i - 2].t : 0, hi = i + 1 < ks.length ? ks[i + 1].t : 1;
    if (change.start != null) {
      const len = b.t - a.t;
      a.t = Math.max(lo, Math.min(b.t, Math.round(+change.start) / F));
      if (change.duration == null) b.t = Math.max(a.t, Math.min(hi, a.t + len)); // moving a segment keeps its length when it can
    }
    if (change.duration != null) b.t = Math.max(a.t + 1 / F, Math.min(hi, a.t + Math.max(1, Math.round(+change.duration)) / F));
    if (change.easing != null) {
      if (!EASES.includes(change.easing)) throw new Error(`easing is one of ${EASES.join(', ')}`);
      if (change.easing === 'inout') delete a.ease; else a.ease = change.easing;
    }
    if (change.from != null) a.v = +change.from;
    if (change.to != null) b.v = +change.to;
    for (const k of ks) k.t = Math.round(k.t * F) / F; // on frames
    return ks;
  }

  // Duration text (frames, 500ms, 0.5s) -> frames at 60 fps.
  function frames(v) {
    const s = String(v);
    if (/ms$/.test(s)) return (parseFloat(s) / 1000) * 60;
    if (/s$/.test(s)) return parseFloat(s) * 60;
    return parseFloat(s);
  }

  const api = { table, edit, frames, EASES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else g.rigkitTiming = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
