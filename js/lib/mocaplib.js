// rigkit's motion library (mocap/): clips that ship with rigkit (trimmed:
// a loop is one cycle, an action its first seconds), the CMU database's full
// catalog (2,435 clips, fetched on first use into .rigkit/mocap/), and any
// folder of BVH files the user has (100STYLE, their own).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', '..', 'mocap');
const CMU_URL = (id) => `https://raw.githubusercontent.com/meshula/cmu-mocap/master/data/${String(+id.split('_')[0]).padStart(3, '0')}/${id}.bvh`;

let IDX = null, CAT = null;
const index = () => IDX || (IDX = JSON.parse(fs.readFileSync(path.join(LIB, 'index.json'), 'utf8')));
const catalog = () => CAT || (CAT = fs.readFileSync(path.join(LIB, 'cmu-catalog.tsv'), 'utf8').split('\n').filter(Boolean).map((l) => { const [id, ...d] = l.split('\t'); return { id, title: d.join(' ').trim() }; }));

// Clips matching every word of the query (all of them with none): the
// embedded ones first, then CMU's catalog, then BVH files under `dirs`.
function search(query = '', { dirs = [], limit = 40 } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s) => words.every((w) => s.toLowerCase().includes(w));
  const own = index().clips.filter((c) => hit(`${c.id} ${c.title} ${c.tags.join(' ')} ${c.source}`)).map((c) => ({ ...c, where: 'embedded' }));
  const cmu = words.length ? catalog().filter((c) => hit(`${c.id} ${c.title}`)).map((c) => ({ id: c.id, title: c.title, source: `CMU ${c.id}`, set: 'cmu', where: 'cmu (downloads on first use)' })) : [];
  const local = [];
  for (const d of dirs) for (const f of walk(d)) if (hit(path.relative(d, f))) local.push({ id: f, title: path.basename(f, path.extname(f)), source: path.relative(d, f), set: 'folder', where: d });
  const all = [...own, ...cmu, ...local];
  return { total: all.length, clips: all.slice(0, limit) };
}
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out); else if (/\.bvh$/i.test(e.name)) out.push(f);
  }
  return out;
}

// A clip name to a file: a path as given, an embedded id ("walk",
// "drunk-walk"), or a CMU id ("91_09", fetched once into
// <root>/.rigkit/mocap/cmu/). Returns {file, clip} (clip: the library entry).
function resolve(name, root, { say = () => {} } = {}) {
  if (!name || name === true) throw new Error('name a clip: a file, a library clip (rigkit mocap list) or a CMU id like 91_09 (rigkit mocap search <words>)');
  if (fs.existsSync(name)) return { file: name, clip: null };
  const own = index().clips.find((c) => c.id === name);
  if (own) return { file: path.join(LIB, own.file), clip: own };
  if (/^\d{1,3}_\d{1,3}$/.test(name)) {
    const [sub, take] = name.split('_').map((x) => String(+x));
    const id = `${sub.padStart(2, '0')}_${take.padStart(2, '0')}`;
    const row = catalog().find((c) => c.id === id);
    if (!row) throw new Error(`CMU has no clip ${name} (rigkit mocap search <words>)`);
    const file = path.join(root, '.rigkit', 'mocap', 'cmu', `${id}.bvh`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      say(`downloading CMU ${id} (${row.title}) from github.com/meshula/cmu-mocap...`);
      const r = spawnSync('curl', ['-sfL', '--retry', '2', '-o', `${file}.part`, CMU_URL(id)], { stdio: 'ignore' });
      if (r.status !== 0) { fs.rmSync(`${file}.part`, { force: true }); throw new Error(`couldn't download CMU ${id}${r.error ? ' (curl is needed)' : ''}: ${CMU_URL(id)}`); }
      fs.renameSync(`${file}.part`, file);
    }
    return { file, clip: { id, title: row.title, source: `CMU ${id}`, set: 'cmu', loop: false } };
  }
  throw new Error(`no clip "${name}": not a file, not in the library (rigkit mocap list), not a CMU id`);
}

// ---- one list: categories and views ------------------------------------------
// A clip's category, from its title, tags and source (the first rule that matches).
const CATEGORIES = [
  ['Two people', /2 subjects|two.person|partner/],
  ['Dance', /danc|salsa|lindy|waltz|tango|ballet|charleston|disco|twist|cha.?cha|boogie|jig|polka|samba|rumba|hula|moonwalk/],
  ['Acrobatics', /cartwheel|flip|handstand|somersault|acrobat|gymnast|tumbl|pirouette|spin around|roundoff|aerial/],
  ['Fighting', /punch|kick|box(ing)?\b|martial|karate|kung|fight|sword|fenc|block|strike|jab|uppercut|wrestl|kendo|judo/],
  ['Exercise', /tai chi|stretch|yoga|exercis|squat|push.?up|sit.?up|jumping jack|lunge|toe touch|calisthen|warm.?up|ex-|aerobic|jack\b/],
  ['Sports', /basketball|dribbl|soccer|football|golf|tennis|baseball|bowl|swim|ski\b|skat|throw|catch|volley|frisbee|sport|shoot|pitch|bat\b|racket|hockey/],
  ['Jumps', /jump|hop|leap|skip/],
  ['Runs', /\brun|jog|sprint|dash/],
  ['Walks', /walk|march|stride|step|sneak|stroll|limp|stagger|tiptoe|shuffle|strut|pace|stomp|wander/],
  ['Climb & fall', /climb|ladder|fall|trip|stumbl|get(ting)? up|faint|collaps|lay(ing)? down|lie down|crawl|roll|ledge/],
  ['Everyday', /mop|sit|stand|drink|eat|pick|wash|sweep|cook|bread|soup|reach|carry|lift|push|pull|open|door|phone|read|writ|chair|stool|sleep|yawn|wipe|brush|comb|drive|motorcycle|bike|ride|teapot|box\b|object|place|navigate|look/],
  ['Gestures', /wave|wav(ing)|bow|clap|cheer|point|gestur|signal|laugh|cry|happy|sad|angry|shrug|nod|greet|salute|story|rhyme|talk|express|emotion|scar|surpris|excit|mime|pantomime|conduct|clumsy|proud|tired|sexy|shy|depress|confident|cool|careful|heavy/],
  ['Animals & play', /animal|bear|monkey|dog|\bcat\b|chicken|elephant|dino|pterosaur|human subject|mickey|playground|swing|slide|penguin|zombie|robot|mummy|superhero|alien/],
];
const CATEGORY_NAMES = [...CATEGORIES.map(([n]) => n), 'Other'];
const categorize = (text) => { const t = String(text).toLowerCase(); for (const [n, re] of CATEGORIES) if (re.test(t)) return n; return 'Other'; };
// The view a clip suits, from its description, for clips not measured
// (detectView needs the motion): front for motion sideways, side otherwise.
const FRONT_WORDS = /cartwheel|sideways|side ?step|sidestep|jumping jack|wave|waving|clap|stretch|yoga|lateral|left and right|signal|conduct|danc|salsa|lindy|twist|arms? (up|out|over)|star ?jump|jack\b/;
const guessView = (text) => (FRONT_WORDS.test(String(text).toLowerCase()) ? 'front' : 'side');

// Every clip in one list: our own (the biped preset's states), the ones that ship with rigkit (view measured by
// rigkit mocap measure) and CMU's catalog (view guessed from its description;
// it downloads on first use). -> [{id, title, source, set, loop, seconds, category, view, measured}]
function all() {
  const shipped = index().clips;
  const have = new Set(shipped.map((c) => (String(c.source).match(/^CMU (\d+_\d+)/) || [])[1]).filter(Boolean));
  const own = shipped.map((c) => ({ id: c.id, title: c.title, source: c.source, set: c.set, loop: !!c.loop, seconds: c.seconds, tags: c.tags, category: categorize(`${c.title} ${(c.tags || []).filter((t) => !['loop', 'style'].includes(t)).join(' ')}`), view: c.view || guessView(c.title), measured: !!c.view, shipped: true }));
  const cmu = catalog().filter((c) => !have.has(c.id) && !/^unknown$/i.test(c.title.trim())).map((c) => ({ id: c.id, title: c.title, source: `CMU ${c.id}`, set: 'cmu', loop: false, category: categorize(c.title), view: guessView(c.title), measured: false, shipped: false }));
  return [...ours(), ...own, ...cmu];
}

// Our own: the full biped preset's hand-made states (rigkit/presets/biped),
// worked out for the character they're played on. Not motion capture: they
// key the biped's parts, faces included.
const OURS_CATEGORY = { walk: 'Walks', sneak: 'Walks', 'ex-march': 'Exercise', run: 'Runs', pounce: 'Jumps', land: 'Jumps', crouch: 'Everyday', press: 'Everyday', grab: 'Everyday', climb: 'Climb & fall', fall: 'Climb & fall', hang: 'Climb & fall', splat: 'Climb & fall' };
function ours() {
  const biped = require('../presets/biped');
  const P = biped.poses({});
  return Object.entries(biped.states).map(([name, st]) => ({
    id: `rigkit:${name}`, title: name.replace(/^ex-/, 'stretch: ').replace(/-/g, ' '), source: 'rigkit biped preset', set: 'rigkit',
    loop: !!(P[name] && P[name].loop), seconds: P[name] ? +(P[name].frames / 60).toFixed(2) : null,
    category: OURS_CATEGORY[name] || (/^ex-/.test(name) ? 'Exercise' : 'Gestures'), view: st.view || 'front', measured: true, shipped: true, state: name,
  }));
}
// One of them as a proposal for a character: {poses: {<as>: {frames, loop, view, switches, parts}}}.
function oursProposal(name, ch, rig, as = name) {
  const biped = require('../presets/biped');
  const st = biped.states[name];
  if (!st) throw new Error(`rigkit's biped preset has no state "${name}"`);
  const P = biped.poses((ch && ch.options) || {})[name] || { frames: 60, loop: true, parts: {} };
  const have = new Set(Object.keys(require('./states').partsOf(rig)));
  const parts = Object.fromEntries(Object.entries(P.parts || {}).filter(([p]) => have.has(p)).map(([p, c]) => [p, JSON.parse(JSON.stringify(c))]));
  if (!Object.keys(parts).length) throw new Error(`${name} keys the biped's parts, and this character has none of them`);
  const switches = Object.fromEntries(Object.entries(st).filter(([k]) => k !== 'view'));
  return { poses: { [as]: { frames: P.frames, loop: !!P.loop, view: st.view || 'front', ...(Object.keys(switches).length ? { switches } : {}), parts } } };
}

// Measure each shipped clip's view (mocap.detectView) into index.json.
function measure({ say = () => {} } = {}) {
  const M = require('./mocap');
  const os = require('os');
  const idx = JSON.parse(fs.readFileSync(path.join(LIB, 'index.json'), 'utf8'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-measure-'));
  let n = 0;
  try {
    for (const c of idx.clips) {
      try { const d = M.detectView(M.load(path.join(LIB, c.file), tmp, {})); c.view = d.view; c.viewRatio = d.ratio; n++; } catch (e) { say(`${c.id}: ${e.message}`); }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  fs.writeFileSync(path.join(LIB, 'index.json'), JSON.stringify(idx, null, 1) + '\n');
  IDX = null;
  return n;
}

const credits = () => index().credits || {};
module.exports = { LIB, index, catalog, search, resolve, credits, CMU_URL, all, ours, oursProposal, measure, categorize, guessView, CATEGORY_NAMES };
