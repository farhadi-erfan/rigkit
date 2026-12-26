// Display labels for parts: the studio's layer names ("Near arm" for sArmN,
// with a Side badge), made from the part ids and editable. Only the label
// changes; the id stays what the build, poses and edits use.
//
//   <character folder>/edits/labels.json   { "sArmN": "Back arm", "tail": "Tail" }
//
// `rigkit parts <char> label <part> <text>` (or --clear) sets one; the studio
// renames a layer the same way. auto() is the label a part has until then.
'use strict';

const SIDES = { L: 'left', R: 'right', N: 'near', F: 'far' };
const WORDS = { rig: 'whole body', fore: 'forearm', pupils: 'pupils', pupil: 'pupil', glow: 'glow' };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const words = (s) => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase().trim();

// A part's label from its id. view: the view it's in; views: the character's
// views. The first view's parts have no prefix; another view's start with its
// initial (sArmN in the side view, uHead in the up view) or with its name
// (quarter_armL); a copied view's add its name to the parts it copies
// (downRight_sArmN).
function auto(name, view, views = []) {
  let n = String(name);
  let named = false;
  for (const v of [view, ...views]) if (v && n.length > v.length + 1 && n.startsWith(v + '_')) { n = n.slice(v.length + 1); named = true; break; }
  if (named || (view && views.length > 1 && view !== views[0])) {
    const ini = new Set(views.slice(1).map((v) => v.charAt(0)));
    if (view) ini.add(view.charAt(0));
    if (n.length > 1 && ini.has(n.charAt(0)) && /[A-Z]/.test(n.charAt(1)) && !(n.charAt(0) === 'm' && !ini.has('m'))) n = n.slice(1);
    else if (n.length > 2 && ini.has(n.charAt(0)) && n.charAt(1) === 'm' && /[A-Z]/.test(n.charAt(2))) n = n.slice(1); // smSmile
    n = n.charAt(0).toLowerCase() + n.slice(1);
  }
  // An expression option of the mouth: mSmile -> "Mouth: smile".
  const mouth = n.match(/^m([A-Z][\w-]*)$/);
  if (mouth) return `Mouth: ${words(mouth[1])}`;
  // A two-sided hand (hands.js): foreL_palm -> "Left palm", foreL_back -> "Left back of hand".
  const hand = n.match(/([LRNF])_(palm|back)$/);
  if (hand) return cap(hand[2] === 'palm' ? `${SIDES[hand[1]]} palm` : `${SIDES[hand[1]]} back of hand`);
  // A side: armL -> "Left arm", sShinF -> "Far shin".
  const side = n.match(/^(.*[a-z\d])([LRNF])$/);
  let base = side ? side[1] : n;
  base = WORDS[base] || words(base);
  return cap(side ? `${SIDES[side[2]]} ${base}` : base);
}

// Every part's label: {part: {label, auto, view}} (auto: the made-up one, no edit).
function all(rig, saved = {}) {
  const views = Object.keys(rig.views);
  const out = {};
  for (const [v, root] of Object.entries(rig.views)) {
    const walk = (n, parent) => {
      if (n.kind !== 'part') return;
      // A shape variant (partedits.js): its part's label and the option ("Tail: pounce").
      const made = n.variant && parent ? `${(out[parent.name] && out[parent.name].label) || auto(parent.name, v, views)}: ${n.variant.option}` : auto(n.name, v, views);
      out[n.name] = saved[n.name] ? { label: saved[n.name], auto: false, view: v, made } : { label: made, auto: true, view: v };
      if (n.variant && parent) out[n.name].variant = { of: parent.name, option: n.variant.option };
      n.children.forEach((c) => walk(c, n));
    };
    walk(root, null);
  }
  return out;
}

const MAX = 40;
function validate(data) {
  for (const [k, v] of Object.entries(data)) {
    if (k === '_') { // the character's other labels (naming.js)
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('labels._: {character, states, expressions, options, shapes}');
      for (const [sec, m] of Object.entries(v)) {
        if (sec === 'character') { if (typeof m !== 'string' || !m.trim() || m.length > MAX) throw new Error(`labels._.character: a label of 1 to ${MAX} characters`); continue; }
        if (!['states', 'expressions', 'options', 'shapes'].includes(sec) || !m || typeof m !== 'object') throw new Error(`labels._.${sec}: states, expressions, options or shapes`);
        const leaves = sec === 'options' ? Object.values(m).flatMap((o) => Object.values(o || {})) : Object.values(m);
        if (!leaves.every((t) => typeof t === 'string' && t.trim() && t.length <= MAX)) throw new Error(`labels._.${sec}: labels of 1 to ${MAX} characters`);
      }
      continue;
    }
    if (typeof v !== 'string' || !v.trim() || v.length > MAX) throw new Error(`labels.${k}: a name of 1 to ${MAX} characters`);
  }
}

module.exports = { auto, all, validate, MAX };
