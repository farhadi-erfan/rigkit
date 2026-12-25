// An agent and a person on one project: the MCP server records each edit
// (the project's state database, state.js), so an open studio can show the agent working, follow
// it to the character, tab and state it's on, and lock editing meanwhile; the
// studio can pause it (the same database), which makes the agent's
// edits wait, and on resume the agent's next answer says what the person
// changed. Plain files, so it works whichever process runs the MCP server
// (stdio for Codex or Claude Code, or the studio's own /mcp).
'use strict';
const fs = require('fs');
const path = require('path');

const ACTIVE_MS = 60 * 1000; // a call this recent counts as working
const ST = require('./state');
const LAST = 'agent.last', CONTROL = 'agent.control';

// Calls that only read (they never wait for a pause).
const READ_TOOLS = new Set(['rigkit_export', 'rigkit_characters', 'rigkit_status', 'rigkit_render_frame', 'rigkit_verify', 'rigkit_gait', 'rigkit_mocap', 'rigkit_build', 'rigkit_agent_tasks', 'rigkit_agent_wait', 'rigkit_agent_claim', 'rigkit_agent_progress', 'rigkit_agent_complete', 'rigkit_agent_fail', 'rigkit_agent_show', 'rigkit_agent_say']);
const READ_ARGS = { rigkit_versions: ['', 'list', 'compare'], rigkit_anim: ['states', 'show', 'timing', 'export'], rigkit_parts: ['list', 'show', 'tree'], rigkit_rig: ['show'], rigkit_behavior: ['show', 'graph', 'validate', 'run'], rigkit_scenario: ['', 'list', 'show', 'check', 'frame', 'export'] };
function isWrite(tool, args) {
  if (READ_TOOLS.has(tool)) return false;
  if (tool === 'rigkit_project') return ['set', 'remove', 'start'].includes(args && args.action);
  if (tool === 'rigkit_labels') return ['label', 'rekey'].includes(args && args.action);
  if (tool === 'rigkit_history') return ['undo', 'back'].includes(args && args.action);
  if (tool === 'rigkit_files') return (args && args.action) === 'save'; // open, status and close don't change the project
  // rigkit_source's status (as step or args) only reads; its other steps write.
  if (tool === 'rigkit_source') return ((args && args.step) || ((args && args.args) || [])[0] || 'status') !== 'status';
  const a = (args && args.args) || [];
  const first = a[0] || (tool === 'rigkit_rig' || tool === 'rigkit_behavior' ? 'show' : '');
  if (tool === 'rigkit_rig' && first === 'view') return a[1] && a[1] !== 'list';
  if (tool === 'rigkit_anim' && first === 'inputs') return a[1] && a[1] !== 'list';
  if (tool === 'rigkit_anim' && first === 'limbs' && a[1] === 'export') return false;
  if (tool === 'rigkit_behavior' && first === 'export') return false;
  if (tool === 'rigkit_anim' && (first === 'from-clip' || first === 'from-mocap')) return a.includes('--apply');
  return !(READ_ARGS[tool] || []).includes(first);
}

// The files a person or an agent edits (what the studio's live stream watches).
function watchedFiles(config) {
  const files = [];
  try {
    const cfg = require('./config').load(config);
    const add = (f) => { try { files.push([f, fs.statSync(f).mtimeMs]); } catch (e) { /* gone */ } };
    for (const ch of cfg.characters) {
      const d = path.dirname(ch.rig);
      add(ch.rig); add(path.join(d, 'parts', 'layout.json')); add(path.join(d, 'behavior.json')); add(path.join(d, 'draw.py'));
      // The parts' drawings: draw.py --parts rewrites them without changing the layout.
      const pd = path.join(d, 'parts'); if (fs.existsSync(pd)) for (const f of fs.readdirSync(pd)) if (/\.svg$/.test(f)) add(path.join(pd, f));
      for (const sub of ['edits', path.join('edits', 'parts')]) { const e = path.join(d, sub); if (fs.existsSync(e)) for (const f of fs.readdirSync(e)) if (/\.(json|svg)$/.test(f)) add(path.join(e, f)); }
    }
    for (const e of require('./behavior').files(cfg)) if (e.project) add(e.file);
    // Scenarios (scenarios/<name>.json): the Scenarios tab follows outside edits.
    { const sd = path.join(path.dirname(config), 'scenarios'); if (fs.existsSync(sd)) for (const f of fs.readdirSync(sd)) if (f.endsWith('.json')) add(path.join(sd, f)); }
  } catch (e) { /* no config */ }
  return new Map(files);
}

const ago = (ms) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`);
const control = (root) => { try { return ST.get(root, CONTROL) || { paused: false }; } catch (e) { return { paused: false }; } };
function setPaused(root, paused, config) {
  const c = control(root);
  // The files as they were at the pause, to tell the agent what changed.
  const snap = () => Object.fromEntries([...watchedFiles(config)].map(([f, t]) => [path.relative(root, f).split(path.sep).join('/'), t]));
  if (paused) { if (!c.paused) ST.set(root, CONTROL, { paused: true, since: Date.now(), files: config ? snap() : null }); }
  else if (c.paused) ST.set(root, CONTROL, { paused: false, pausedAt: c.since, resumedAt: Date.now(), told: false, files: c.files || null });
  return status(root);
}

function status(root) {
  let a = null; try { a = ST.get(root, LAST); } catch (e) { /* no state yet */ }
  const c = control(root);
  return { paused: !!c.paused, since: c.since || null, last: a, working: !!(a && Date.now() - a.at < ACTIVE_MS) };
}

// Before a tool call: { blocked: text } while paused (for an edit), else
// { note: text|null } (once after a resume: what the person changed).
function gate(root, config, tool, args) {
  const c = control(root);
  const write = isWrite(tool, args);
  if (c.paused && write) {
    return { blocked: `rigkit: paused. The user paused you in the rigkit studio ${ago(Date.now() - c.since)} ago to edit by hand, so edits wait until they press resume there. Don't retry this edit now: tell the user you're waiting, or carry on with reading (show, list, status, render). When they resume, your next call says what they changed.` };
  }
  if (!c.paused && c.resumedAt && !c.told) {
    ST.set(root, CONTROL, { ...c, told: true });
    const now = Object.fromEntries([...watchedFiles(config)].map(([f, t]) => [path.relative(root, f).split(path.sep).join('/'), t]));
    const before = c.files;
    const changed = before
      ? [...Object.keys(now).filter((f) => before[f] !== now[f]), ...Object.keys(before).filter((f) => !(f in now)).map((f) => `${f} (deleted)`)]
      : Object.entries(now).filter(([, t]) => t >= c.pausedAt - 500).map(([f]) => f);
    return { note: `Note: the user paused you in the studio for ${ago(c.resumedAt - c.pausedAt)} and ${changed.length ? `changed ${changed.join(', ')}` : 'changed nothing on disk'}. ${changed.length ? 'Re-read what you were working on (show/list) before you edit it again, and keep their changes.' : ''}`.trim() };
  }
  return { note: null };
}

// After a tool call: what the agent is doing, for the studio.
function record(root, tool, args, ok) {
  // Only edits: reads and the bridge's task polling don't lock the studio.
  if (!isWrite(tool, args)) return;
  const a = (args && args.args) || [];
  try {
    ST.set(root, LAST, {
      at: Date.now(), tool, write: isWrite(tool, args), ok,
      character: args && typeof args.character === 'string' ? args.character : (tool === 'rigkit_new_character' || tool === 'rigkit_import') && args && typeof args.name === 'string' ? args.name.toLowerCase() : null,
      target: args && typeof args.target === 'string' ? args.target : null,
      args: a.slice(0, 8).map((x) => String(x).slice(0, 80)),
    });
  } catch (e) { /* a read-only project: no live view */ }
}

module.exports = { isWrite, watchedFiles, control, setPaused, status, gate, record, ACTIVE_MS };
