// A project file's history, as edits (barare.js keeps every change): list
// them, undo one, or take the whole project back to how it was after one.
// Used by `rigkit history`, the studio's History window and the rigkit_history
// agent tool. A project kept in folders has no such history (git and a
// character's versions cover it).
'use strict';
const fs = require('fs');
const path = require('path');
const B = require('./barare');
const W = require('./workcopy');

// The project file behind a folder: the project's own folder, or its working
// copy (.rigkit/work). -> its path, or null for a project kept in folders.
function fileFor(dir) {
  let d = path.resolve(dir);
  if (path.basename(d) === 'work' && path.basename(path.dirname(d)) === '.rigkit') d = path.dirname(path.dirname(d));
  try { return W.find(d, process.env.RIGKIT_PROJECT_FILE ? path.resolve(process.env.RIGKIT_PROJECT_FILE) : undefined); } catch (e) { return null; }
}

const NOT_A_FILE = 'History is kept for a project saved as one project file; this project is kept in folders (its characters\u2019 versions and git keep its past).';

// Who saved an edit, in words.
function who(by) {
  const b = String(by || '');
  if (b === 'studio' || b === 'you') return 'you, in the studio';
  if (b === 'agent' || b === 'mcp') return 'your agent';
  if (b === 'undo') return 'undo';
  if (b === 'back') return 'going back';
  if (/migrate/.test(b)) return 'making the project file';
  return b === 'cli' ? 'a rigkit command' : `a rigkit command (${b})`;
}

const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// args: [] | ['list'] | ['undo', id?] | ['back', id]; opts: {by, limit}
// -> {text, data}
function run(file, args = [], { by, limit = 30 } = {}) {
  if (!file) throw new Error(NOT_A_FILE);
  const p = B.open(file);
  const [sub = 'list', id] = args.map(String);
  if (sub === 'list') {
    const edits = p.edits({ limit });
    const text = edits.length ? edits.map((e) => `${String(e.id).padStart(6)}  ${when(e.at)}  ${who(e.by)}: ${e.paths.slice(0, 4).join(', ')}${e.paths.length > 4 ? ` and ${e.paths.length - 4} more` : ''}`).join('\n')
      + '\n\nrigkit history undo <id> undoes one edit; rigkit history back <id> takes the whole project back to just after it.' : 'No edits yet.';
    return { text, data: edits.map((e) => ({ ...e, who: who(e.by) })) };
  }
  if (sub === 'undo') {
    const target = id ? Number(id) : (p.edits({ limit: 1 })[0] || {}).id;
    if (!target) throw new Error('nothing to undo');
    const e = p.edit(target);
    const r = p.undo(target);
    const out = sync(file, by);
    return { text: `${e.by === 'undo' ? 'Redid what that undo took back' : `Undid ${who(e.by)}\u2019s edit of ${when(e.at)}`}: ${r.undone.join(', ') || 'nothing left to change'}${r.skipped.length ? `. Changed again since, so left as they are: ${r.skipped.join(', ')}` : ''}.${out}`, data: r };
  }
  if (sub === 'back') {
    if (!id) throw new Error('back takes an edit\u2019s id (rigkit history lists them)');
    const e = p.edit(Number(id));
    const r = p.back(Number(id));
    const out = sync(file, by);
    return { text: r.changed.length ? `The project is back to just after ${who(e.by)}\u2019s edit of ${when(e.at)} (${r.changed.length} changed: ${r.changed.slice(0, 6).join(', ')}${r.changed.length > 6 ? '\u2026' : ''}). Undo that with rigkit history undo.${out}` : 'The project is already like that.', data: r };
  }
  throw new Error('history: list, undo [id] or back <id>');
}

// Lay the result out in the working copy straight away, so an open studio follows it.
function sync(file, by) {
  if (!fs.existsSync(W.workOf(file))) return '';
  const r = W.sync(file, { by: by || 'undo' });
  return r.clashes.length ? ` (${r.clashes.length} unsaved change${r.clashes.length > 1 ? 's' : ''} in the working copy clashed and ${r.clashes.length > 1 ? 'were' : 'was'} kept beside ${r.clashes.length > 1 ? 'them' : 'it'})` : '';
}

module.exports = { run, fileFor, who, NOT_A_FILE };
