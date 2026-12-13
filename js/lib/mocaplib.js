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

const credits = () => index().credits || {};
module.exports = { LIB, index, catalog, search, resolve, credits, CMU_URL };
