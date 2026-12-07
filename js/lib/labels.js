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
// views (the first one's parts have no prefix; the others' start with the
// view's initial: sArmN in the side view, uHead in the up view).
function auto(name, view, views = []) {
  let n = String(name);
  if (view && views.length > 1 && view !== views[0]) {
    const i = view.charAt(0);
    if (n.length > 1 && n.charAt(0) === i && /[A-Z]/.test(n.charAt(1))) n = n.slice(1);
    else if (n.length > 2 && n.charAt(0) === i && n.charAt(1) === 'm' && /[A-Z]/.test(n.charAt(2))) n = n.slice(1); // smSmile
    n = n.charAt(0).toLowerCase() + n.slice(1);
  }
  // An expression option of the mouth: mSmile -> "Mouth: smile".
  const mouth = n.match(/^m([A-Z][\w-]*)$/);
  if (mouth) return `Mouth: ${words(mouth[1])}`;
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
    if (typeof v !== 'string' || !v.trim() || v.length > MAX) throw new Error(`labels.${k}: a name of 1 to ${MAX} characters`);
  }
}

module.exports = { auto, all, validate, MAX };
