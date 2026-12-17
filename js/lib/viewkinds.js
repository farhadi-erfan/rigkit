// View kinds: what each of a character's views shows (front, quarter, side,
// back, down, up, and the top-down diagonals downQuarter and upQuarter), so an animation made for one kind plays on another when a
// character doesn't have it (a side-only character plays idle in profile; a
// front-only one walks facing us).
//
// A project names its views and their kinds (rigkit.project.json
// "views": {"drawn": [{"name": "front", "kind": "front"}, ...]}); without that,
// a view's kind comes from its name.
//
// Part names follow rigkit.biped: the first front-like view (front, quarter or
// back) has the plain names (armL, legR, torso), another front-like view the
// same with its prefix ("quarter_armL", the root "quarter_rig"), and the side
// view the s-names (sArmN for the near arm, which is the right one: facing
// right, a character shows its right side). translate() maps between them.
'use strict';

const KINDS = ['front', 'quarter', 'side', 'back', 'down', 'up', 'downQuarter', 'upQuarter'];
// The top-down kinds: a character with any of them is drawn top-down (down, up,
// side), its diagonals cloned from down and up (edits/views.json) to redraw.
const TOPDOWN = ['down', 'up', 'downQuarter', 'upQuarter'];
const CLONE_FROM = { downQuarter: 'down', upQuarter: 'up' };
// What stands in for a missing kind, best first.
const STAND_IN = {
  front: ['quarter', 'back', 'side', 'down'],
  quarter: ['front', 'side', 'back', 'down'],
  side: ['quarter', 'front', 'back', 'down'],
  back: ['up', 'front', 'quarter', 'side'],
  down: ['downQuarter', 'front', 'quarter', 'side'],
  up: ['upQuarter', 'back', 'front', 'side'],
  downQuarter: ['down', 'quarter', 'side', 'front'],
  upQuarter: ['up', 'back', 'side'],
};
// The project's view sets to start from.
const SETS = {
  side: { label: 'Side only (one profile view, like La Linea)', views: [{ name: 'side', kind: 'side' }] },
  front: { label: 'Front only (a mascot, a dialogue portrait)', views: [{ name: 'front', kind: 'front' }] },
  'front-side': { label: 'Front and side', views: [{ name: 'front', kind: 'front' }, { name: 'side', kind: 'side' }] },
  'front-quarter-side': { label: 'Front, three-quarter and side', views: [{ name: 'front', kind: 'front' }, { name: 'quarter', kind: 'quarter' }, { name: 'side', kind: 'side' }] },
  quarter: { label: 'Three-quarter only', views: [{ name: 'quarter', kind: 'quarter' }] },
  topdown: { label: 'Top-down, 4 directions (down, up, sideways)', views: [{ name: 'down', kind: 'down' }, { name: 'up', kind: 'up' }, { name: 'side', kind: 'side' }] },
  topdown8: { label: 'Top-down, 8 directions (with the diagonals)', views: [{ name: 'down', kind: 'down' }, { name: 'up', kind: 'up' }, { name: 'side', kind: 'side' }, { name: 'downRight', kind: 'downQuarter' }, { name: 'upRight', kind: 'upQuarter' }] },
  isometric: { label: 'Isometric (the four diagonals)', views: [{ name: 'downRight', kind: 'downQuarter' }, { name: 'upRight', kind: 'upQuarter' }] },
};

function kindOf(name, kinds = {}) {
  if (kinds[name]) return kinds[name];
  const n = String(name);
  if (/^down.*(right|left|side|quarter|diag)/i.test(n)) return 'downQuarter';
  if (/^up.*(right|left|side|quarter|diag)/i.test(n)) return 'upQuarter';
  if (/quarter|three|34/i.test(n)) return 'quarter';
  if (/^front/i.test(n)) return 'front';
  if (/back/i.test(n)) return 'back';
  if (/^down/i.test(n)) return 'down';
  if (/^up/i.test(n)) return 'up';
  if (/side|right|left|profile/i.test(n)) return 'side';
  return 'front';
}
const frontLike = (k) => k === 'front' || k === 'quarter' || k === 'back';

// The view to play a state on: the one it asks for, else one of the same kind,
// else the best stand-in. null when the character has none of them.
function pick(wanted, views, kinds = {}) {
  if (views.includes(wanted)) return wanted;
  const want = kindOf(wanted, kinds);
  for (const k of [want, ...(STAND_IN[want] || [])]) {
    const v = views.find((x) => kindOf(x, kinds) === k);
    if (v) return v;
  }
  return null;
}

// rigkit.biped's front <-> side part names.
const F2S = {
  rig: 'sRig', tail: 'sTail', torso: 'sTorso', head: 'sHead', eyes: 'sEyes', pupils: 'sPupil',
  armR: 'sArmN', foreR: 'sForeN', armL: 'sArmF', foreL: 'sForeF',
  legR: 'sLegN', shinR: 'sShinN', legL: 'sLegF', shinL: 'sShinF',
  mSmile: 'smSmile', mFlat: 'smFlat', mOpen: 'smOpen', mWavy: 'smFlat', mPant: 'smOpen',
};
const S2F = Object.fromEntries(Object.entries(F2S).filter(([f]) => !['mWavy', 'mPant'].includes(f)).map(([f, s]) => [s, f]));

// Each view's naming: its root part's name says it (rig, quarter_rig, sRig).
function namingOf(rig) {
  const out = {};
  for (const [v, root] of Object.entries(rig.views || {})) {
    const n = (root && root.name) || '';
    out[v] = n === 'sRig' ? { side: true, prefix: '' } : { side: false, prefix: n.endsWith('rig') ? n.slice(0, -3) : '' };
  }
  return out;
}

// A part name from another view's naming, in view `to`'s (null when that view
// has no such part). parts: the character's parts by name.
function translate(part, to, naming, parts) {
  let f = part;
  if (S2F[part]) f = S2F[part];
  else for (const n of Object.values(naming)) if (!n.side && n.prefix && part.startsWith(n.prefix)) { f = part.slice(n.prefix.length); break; }
  const t = naming[to];
  if (!t) return null;
  const name = t.side ? F2S[f] : t.prefix + f;
  return name && parts[name] ? name : null;
}
// Whether a part name follows a naming this character has (then it's its own
// part or one it doesn't draw, and nothing is translated).
function native(part, naming) {
  const side = !!S2F[part];
  return Object.values(naming).some((n) => (side ? n.side : !n.side && (n.prefix === '' || part.startsWith(n.prefix))));
}

module.exports = { TOPDOWN, CLONE_FROM, KINDS, SETS, STAND_IN, kindOf, frontLike, pick, F2S, S2F, namingOf, translate, native };
