// Waking an agent for the studio's work. An agent only acts while it takes a
// turn, so work sent between turns used to wait for a message in its own chat.
// Two ways round that:
//
//   on call   `rigkit agent watch`, left running in the background when the
//             agent's turn ends: it exits when the studio sends work, and a
//             harness that resumes when a background command ends (Claude Code)
//             takes its next turn, in the same session. Costs nothing meanwhile.
//   started   the studio's "Wake my agent" (a click each time, never by itself):
//             runs the person's own agent (Claude Code or Codex) once, without
//             a window, for the work that waits. It is signed in as the person
//             and gets rigkit's tools only. The project's API keys are taken
//             out of what it's given, so it can't quietly bill them.
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const ST = require('./state');

const KIT = path.join(__dirname, '..', '..', 'bin', 'rigkit.js');
const AS_NODE = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : null; // in the desktop app, rigkit runs on the app's own binary
const CALL_MS = 10000; // the watch reports every 2 s
const SAY = 'The rigkit studio has work waiting for you. Call rigkit_agent_tasks, then claim and finish each open task the way it says, until none is left. '
  + 'Then call rigkit_agent_wait once (seconds: 60) in case the person follows up, and stop when nothing comes. This one time, don\'t keep waiting after that.';

// ---- on call -------------------------------------------------------------------
const setOnCall = (root, client) => ST.set(root, 'agent.oncall', { at: Date.now(), client: client || 'your agent', pid: process.pid });
const COMING_MS = 45000; // called: the harness takes a moment to start its turn
function onCall(root) { const h = ST.get(root, 'agent.oncall'); return h && Date.now() - h.at < (h.called ? COMING_MS : CALL_MS) ? { client: h.client, called: !!h.called } : null; }
// Until the studio sends work (-> its open tasks) or `minutes` pass (-> []).
async function watch(root, { minutes = 480, client, every = 1000 } = {}) {
  const AG = require('./agent'), until = Date.now() + minutes * 60000;
  for (let i = 0; ; i++) {
    if (i % 2 === 0) setOnCall(root, client);
    const open = AG.list(root).filter((t) => t.state === 'open');
    if (open.length) { ST.set(root, 'agent.oncall', { at: Date.now(), client: client || 'your agent', called: true }); return open; }
    if (Date.now() >= until) { ST.del(root, 'agent.oncall'); return []; }
    await new Promise((r) => setTimeout(r, every));
  }
}

// ---- started ---------------------------------------------------------------------
// The project's folder as an agent is given it: beside the project file, when it's kept as one.
function serverArgs(root) {
  const file = process.env.RIGKIT_PROJECT_FILE;
  return file ? { cwd: path.dirname(file), args: [KIT, 'mcp', path.dirname(file), '--project', file] } : { cwd: path.resolve(root), args: [KIT, 'mcp', path.resolve(root)] };
}
// The command for a harness, or null (one rigkit can't start).
function command(root, harness) {
  const s = serverArgs(root);
  if (harness === 'claude') {
    return { bin: 'claude', cwd: s.cwd, label: 'Claude Code', args: ['-p', SAY, '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { rigkit: { command: process.execPath, args: s.args, ...(AS_NODE ? { env: AS_NODE } : {}) } } }), '--allowedTools', 'mcp__rigkit'] };
  }
  if (harness === 'codex') {
    const set = (k, v) => ['-c', `mcp_servers.rigkit.${k}=${JSON.stringify(v)}`];
    return { bin: 'codex', cwd: s.cwd, label: 'Codex', args: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', ...set('command', process.execPath), ...set('args', s.args), ...(AS_NODE ? ['-c', 'mcp_servers.rigkit.env={ELECTRON_RUN_AS_NODE="1"}'] : []), SAY] };
  }
  return null;
}
// Its environment: this one without API keys and tokens (the studio reads the
// project's .env into its own), and without the marks of an agent we may be running in.
function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/(_API_KEY|_AUTH_TOKEN|_ACCESS_TOKEN|_SECRET|_TOKEN)$/i.test(k) && !/^(CLAUDECODE|CLAUDE_CODE_|RIGKIT_|ELECTRON_RUN_AS_NODE)/.test(k)));
}
const FOUND = {}; // looked up once a minute: the studio asks every few seconds
const installed = (bin) => {
  const f = FOUND[bin];
  if (f && Date.now() - f.at < 60000) return f.ok;
  let ok = false; try { ok = require('child_process').spawnSync('which', [bin], { env: process.env }).status === 0; } catch (e) { /* no `which` */ }
  FOUND[bin] = { ok, at: Date.now() };
  return ok;
};
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const harnessOf = (root) => { try { return require('./project').aiOf(root).harness || 'claude'; } catch (e) { return 'claude'; } };

// Can the studio start it? -> {label} or null
function can(root) { const c = command(root, harnessOf(root)); return c && installed(c.bin) ? { label: c.label } : null; }
// How the last start went: {label, state: 'running' | 'ended' | 'failed', at, said?}
function last(root) {
  const w = ST.get(root, 'agent.woken');
  if (!w) return null;
  return { label: w.label, at: w.at, state: w.ended ? (w.code ? 'failed' : 'ended') : running(w.pid) ? 'running' : 'ended', ...(w.said ? { said: w.said } : {}) };
}
function wake(root) {
  const was = last(root);
  if (was && was.state === 'running') return was;
  const c = command(root, harnessOf(root));
  if (!c) throw new Error('rigkit can start Claude Code or Codex; send yours a message in its own chat');
  if (!installed(c.bin)) throw new Error(`${c.label} isn't installed on this computer`);
  const p = spawn(c.bin, c.args, { cwd: c.cwd, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  const hear = (d) => { said = (said + d).slice(-600); };
  p.stdout.on('data', hear); p.stderr.on('data', hear);
  const rec = { at: Date.now(), pid: p.pid, label: c.label };
  ST.set(root, 'agent.woken', rec);
  const end = (code) => { try { ST.set(root, 'agent.woken', { ...rec, ended: Date.now(), code: code || 0, said: said.trim() }); } catch (e) { /* the project closed */ } };
  p.on('error', (e) => { said = e.message; end(1); });
  p.on('close', (code) => end(code == null ? 1 : code));
  return last(root) || { label: c.label, at: rec.at, state: 'running' };
}

module.exports = { watch, onCall, wake, can, last, command, cleanEnv, SAY };
