// Following a project file (.barare) as it changes (docs/design/project-file.md,
// phase 2): the studio and an agent's server watch its change log, and what
// another program saved is laid out in their working copy at once and told to
// the studio's pages, with who saved it. In one process: the command that
// keeps the working copy in step (bin/rigkit.js) says what it laid out here,
// and the studio's live events (serve.js) pass it on.
'use strict';
const { EventEmitter } = require('events');

const bus = new EventEmitter(); // 'laid-out' {files: [absolute paths], by: [who]}
bus.setMaxListeners(50);

// The project file's position in its change log (its last change's number).
function end(p) { return p.db.prepare('SELECT MAX(seq) AS s FROM changes').get().s || 0; }

// Who saved the changes after a position, and which paths: {by: [...], paths: [...]}.
function after(p, seq) {
  const rows = p.db.prepare('SELECT by, path FROM changes WHERE seq > ? ORDER BY seq LIMIT 5000').all(seq);
  return { by: [...new Set(rows.map((r) => r.by || 'rigkit'))], paths: [...new Set(rows.map((r) => r.path))] };
}

module.exports = { bus, end, after };
