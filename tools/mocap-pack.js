#!/usr/bin/env node
// Builds rigkit's embedded motion library (mocap/) from downloaded clips:
// each clip trimmed (a loop to one cycle, an action to its first seconds),
// resampled and rounded, written as a small BVH, and listed in
// mocap/index.json with its source and credit.
//   node tools/mocap-pack.js tools/mocap-cmu.json <folder of downloaded clips>
// pack.json: { "set": "cmu", "dir": "<downloaded clips>", "clips": [
//   { "id": "walk", "src": "35_01.bvh", "title": "Walk", "loop": true, "source": "CMU 35_01" }, ...] }
// Optional per clip: cut [first, last] frames, span [s, s], minSec, maxSec.
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('../js/lib/mocap');

const LIB = path.join(__dirname, '..', 'mocap');
const pack = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (process.argv[3]) pack.dir = process.argv[3];
if (!pack.dir) throw new Error("usage: node tools/mocap-pack.js <pack.json> <folder of downloaded clips>");
const idxFile = path.join(LIB, 'index.json');
const idx = fs.existsSync(idxFile) ? JSON.parse(fs.readFileSync(idxFile, 'utf8')) : { clips: [] };
fs.mkdirSync(path.join(LIB, pack.set), { recursive: true });
const r2 = (v) => { const s = (Math.round(v * 100) / 100).toString(); return s === '-0' ? '0' : s; };
for (const c of pack.clips) {
  const text = fs.readFileSync(path.join(pack.dir, c.src), 'utf8');
  let bvh = M.parse(text);
  // cut: [first, last] frames worth using (100STYLE's Frame_Cuts.csv).
  if (c.cut) { const [a, b] = c.cut; bvh = { ...bvh, data: bvh.data.slice(a, b + 1), frames: b - a + 1 }; }
  const roles = M.bvhRoles(bvh);
  let f0 = 0, f1 = bvh.frames - 1;
  if (c.span) [f0, f1] = c.span.map((s) => Math.min(bvh.frames - 1, Math.round(s / bvh.frameTime)));
  else if (c.loop) [f0, f1] = M.findCycle(bvh, roles, { minSec: c.minSec || 0.4 });
  else f1 = Math.min(f1, Math.round((c.maxSec || 8) / bvh.frameTime));
  const fps = c.loop ? 60 : 30;
  const step = Math.max(1, Math.round(1 / bvh.frameTime / fps));
  const rows = [];
  for (let f = f0; f <= f1; f += step) rows.push(bvh.data[f].map(r2).join(' '));
  const head = text.slice(0, text.search(/^\s*MOTION\b/m));
  const out = `${head.replace(/\r/g, '').trimEnd()}\nMOTION\nFrames: ${rows.length}\nFrame Time: ${(bvh.frameTime * step).toFixed(7)}\n${rows.join('\n')}\n`;
  const file = `${pack.set}/${c.id}.bvh`;
  fs.writeFileSync(path.join(LIB, file), out);
  const secs = +((rows.length - (c.loop ? 1 : 0)) * bvh.frameTime * step).toFixed(2);
  const entry = { id: c.id, title: c.title, file, loop: !!c.loop, seconds: secs, tags: c.tags || [], source: c.source, set: pack.set };
  const clash = idx.clips.find((x) => x.id === c.id && x.set !== pack.set);
  if (clash) throw new Error(`"${c.id}" is already a ${clash.set} clip: give this one another id`);
  idx.clips = idx.clips.filter((x) => x.id !== c.id).concat(entry);
  console.log(`${c.id.padEnd(18)} ${c.src.padEnd(22)} ${String(rows.length).padStart(4)} frames ${secs}s ${(out.length / 1024).toFixed(0)} KB`);
}
idx.clips.sort((a, b) => a.set.localeCompare(b.set) || a.id.localeCompare(b.id));
if (pack.credit) idx.credits = { ...(idx.credits || {}), [pack.set]: pack.credit };
fs.writeFileSync(idxFile, `${JSON.stringify(idx, null, 1)}\n`);
