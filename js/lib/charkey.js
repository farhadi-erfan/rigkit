// Changing a character's key (docs/design/keys-and-labels.md, stage 3): rare
// and on purpose. A character's key is in five places, and all of them move:
// its folder, its rig file, the name in its drawing code, its line in
// rigkit.config.js, and its built file; then everything that names it
// (scenarios, behaviors, project settings, versions). Its label stays what
// people saw.
'use strict';
const fs = require('fs');
const path = require('path');

const KEY = /^[a-z][a-z0-9-]{0,40}$/;
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const posix = (p) => p.split(path.sep).join('/');

// What would change, without changing anything (and the reasons it can't).
function plan(cfgFile, cfg, ch, to) {
  to = String(to || '').trim();
  const from = ch.name, root = path.dirname(cfgFile);
  if (!KEY.test(to)) throw new Error(`"${to}" isn't a character key: lowercase letters, digits and -, starting with a letter`);
  if (cfg.characters.some((c) => c.name === to)) throw new Error(`there's a character "${to}" already`);
  const dir = path.dirname(ch.rig);
  const moveDir = path.basename(dir) === from;
  const newDir = moveDir ? path.join(path.dirname(dir), to) : dir;
  if (moveDir && fs.existsSync(newDir)) throw new Error(`${posix(path.relative(root, newDir))} exists already`);
  const newRig = path.join(newDir, path.basename(ch.rig) === `${from}.rig.json` ? `${to}.rig.json` : path.basename(ch.rig));
  // The config names the rig by its path (and maybe the character by name).
  const src = fs.readFileSync(cfgFile, 'utf8');
  const rel = posix(path.relative(root, ch.rig)), newRel = posix(path.relative(root, newRig));
  const pathRe = new RegExp(`(['"\`])(\\./)?${esc(rel)}\\1`, 'g');
  const hits = (src.match(pathRe) || []).length;
  if (!hits) throw new Error(`rigkit.config.js doesn't name ${from}'s rig as "${rel}", so it can't be changed safely: change the key there by hand`);
  let next = src.replace(pathRe, (all, q, dot) => `${q}${dot || ''}${newRel}${q}`);
  const nameRe = new RegExp(`(name:\\s*)(['"\`])${esc(from)}\\2`, 'g');
  next = next.replace(nameRe, (all, k, q) => `${k}${q}${to}${q}`);
  const draw = path.join(dir, 'draw.py');
  const drawSrc = fs.existsSync(draw) ? fs.readFileSync(draw, 'utf8') : null;
  const drawRe = new RegExp(`Character\\((['"])${esc(from)}\\1`, 'g');
  const notes = [];
  if (drawSrc != null && !drawRe.test(drawSrc)) notes.push(`its drawing code doesn't name it Character('${from}', ...): if it writes its rig under another name, check it`);
  if (!moveDir) notes.push(`its folder (${posix(path.relative(root, dir))}) isn't named ${from}, so it stays where it is`);
  return { from, to, root, dir, newDir, moveDir, rig: ch.rig, newRig, cfgText: next, draw, drawSrc, drawRe, notes };
}

// -> {from, to, changed: [what moved or was rewritten], notes}
function rekey(cfgFile, cfg, ch, to) {
  const P = plan(cfgFile, cfg, ch, to), changed = [], rel = (f) => posix(path.relative(P.root, f));
  const { from } = P; to = P.to;
  // The character itself: folder, rig file, drawing code, config line.
  if (P.moveDir) { fs.renameSync(P.dir, P.newDir); changed.push(`${rel(P.dir)} -> ${rel(P.newDir)}`); }
  const rigNow = path.join(P.newDir, path.basename(P.rig));
  if (rigNow !== P.newRig && fs.existsSync(rigNow)) { fs.renameSync(rigNow, P.newRig); changed.push(`${path.basename(rigNow)} -> ${path.basename(P.newRig)}`); }
  if (fs.existsSync(P.newRig)) {
    // Its "name" only, keeping the file as the drawing code wrote it.
    const t = fs.readFileSync(P.newRig, 'utf8'), u = t.replace(new RegExp(`("name":\\s*)"${esc(from)}"`), `$1"${to}"`);
    if (u !== t) fs.writeFileSync(P.newRig, u);
  }
  const drawNow = path.join(P.newDir, 'draw.py');
  if (P.drawSrc != null && fs.existsSync(drawNow)) {
    const s = fs.readFileSync(drawNow, 'utf8').replace(P.drawRe, (all, q) => `Character(${q}${to}${q}`);
    fs.writeFileSync(drawNow, s); changed.push('its drawing code');
  }
  // Drawn parts keep their own name file; its stamp (the drawing code's hash) follows the edit.
  try { require('./redraw').stamp({ name: to, rig: P.newRig }); } catch (e) { /* not drawn */ }
  fs.writeFileSync(cfgFile, P.cfgText); changed.push('rigkit.config.js');
  // Everything that names it.
  const SC = require('./scenario');
  for (const x of SC.list(cfgFile)) {
    const s = SC.read(cfgFile, x.name); let hit = false;
    for (const a of s.actors) {
      if (a.character === from) { a.character = to; hit = true; }
      if (Array.isArray(a.cast) && a.cast.includes(from)) { a.cast = a.cast.map((c) => (c === from ? to : c)); hit = true; }
    }
    if (hit) { SC.write(cfgFile, s); changed.push(`scenario ${x.name}`); }
  }
  const cfg2 = require('./config').load(cfgFile), BH = require('./behavior'), OPS = require('./ops');
  for (const e of BH.files(cfg2)) {
    if (!e.exists || !e.project) continue;
    const doc = BH.read(e); let hit = false;
    if (Array.isArray(doc.actors) && doc.actors.includes(from)) { doc.actors = doc.actors.map((a) => (a === from ? to : a)); hit = true; }
    for (const n of Object.values(doc.nodes || {})) for (const st of n.steps || []) if (st.actor === from) { st.actor = to; hit = true; }
    if (hit) { OPS.saveBehavior(e, doc); changed.push(`behavior ${e.name || e.id}`); }
  }
  const PR = require('./project'), ps = PR.read(cfgFile);
  if (ps) {
    let hit = false;
    if (ps.characters && ps.characters[from]) { ps.characters = Object.fromEntries(Object.entries(ps.characters).map(([k, v]) => [k === from ? to : k, v])); hit = true; }
    for (const a of ps.accepted || []) if (a.character === from) { a.character = to; hit = true; }
    if (hit) { PR.write(cfgFile, ps); changed.push('project settings'); }
  }
  try { const n = require('./state').versionRename(P.root, from, to); if (n) changed.push(`${n} version${n === 1 ? '' : 's'}`); } catch (e) { /* no state yet */ }
  // Its built files: renamed (the next build rewrites them under the new key).
  if (cfg.out && fs.existsSync(cfg.out)) for (const f of fs.readdirSync(cfg.out)) {
    if (f.startsWith(`${from}.`)) { fs.renameSync(path.join(cfg.out, f), path.join(cfg.out, to + f.slice(from.length))); changed.push(`${rel(path.join(cfg.out, f))} -> ${to + f.slice(from.length)}`); }
  }
  const notes = [...P.notes, `app code that loads ${from}'s built file or plays it by its key won't follow: rigkit build, then point it at ${to}`];
  return { from, to, changed, notes };
}

module.exports = { plan, rekey, KEY };
