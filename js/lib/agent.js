// The harness bridge: the studio's AI work (the assistants, Generate) sent as
// tasks to an agent connected through rigkit's MCP server, instead of a paid
// call on the project's keys. Tasks live as files in the project, so the
// studio and any MCP server for the project (stdio or HTTP, another process)
// share them:
//
// They live in the project's state database (state.js), so the studio and any
// MCP server for the project (stdio or HTTP, another process) share them:
//   heartbeat  {at, client}: the agent's last MCP call
//   tasks      {id, kind, title, state, input, progress, result, error}
//
// kind "chat":   input {prompt, schema, name, image?}: answer with a JSON object
//                matching the schema (result {json}).
// kind "images": input {prompt, count, reference?, out}: write PNGs into out
//                (a local agent), or return them (result {images: [{data, mime}]},
//                base64) for rigkit to write.
// state: open -> claimed -> done | failed (or cancelled when nobody claims it).
//
// The studio uses an agent when one is connected (a heartbeat in the last 30 s)
// and falls back to the project's keys otherwise, except in a project set to
// "my agent" (ai.mode harness): there the work always goes to the agent and
// waits for it, even between its turns (a harness only polls while it takes a
// turn), and is never sent to the keys unless the person says so.
//   presence   {at, client}: a running MCP server (stdio: the agent's session
//   is open), refreshed every few seconds. Only the studio's server
// sends tasks (enable(root)); the CLI's `rigkit ask` never does, so an agent
// using the CLI can't end up waiting on itself. A later "connect your account"
// mode can be another source of the same tasks.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FRESH_MS = 30000;
// What every agent working the studio's tasks is told (MCP instructions, the
// task tool, each chat task): the person is in the studio, so that's where it talks.
const HARNESS = 'Between tasks call rigkit_agent_wait in a loop (it answers as soon as the studio sends work, or after a few quiet minutes) rather than ending your turn, until the person tells you to stop: the studio only reaches you while you take a turn. '
  + 'If your harness wakes you when a background command ends (Claude Code does), you may end your turn instead once `npx rigkit agent watch` runs in the background in the project\'s folder: it ends when the studio sends work, and you then call rigkit_agent_tasks. '
  + 'Working for the rigkit studio: the person is in the studio, not in your own chat, so say everything for them there: '
  + 'each task\'s answer (its reply), rigkit_agent_progress while you work, and rigkit_agent_say for anything after. In your own chat write a line at most. '
  + 'When you start on another area or character, move the studio there with rigkit_agent_show (tab, character, state, view), so they watch the work where it happens. '
  + 'Answer in the task\'s schema, so the studio previews it and the person can Apply or Discard. If you change files yourself instead (rigkit tools, or editing them), '
  + 'list each change in the answer\'s "changed" so the studio reloads and shows it, and run rigkit_build so the art is up to date. '
  + 'Everything you say in the studio is for the person, not a developer: name what they see (a character, view, part, animation, tab, button), never file names, paths, JSON, commands or part ids. '
  + 'Keep checking rigkit_agent_tasks every few seconds until the person tells you to stop.';
let ENABLED = null; // the project root whose studio sends tasks to an agent

const ST = require('./state');
const checkId = (id) => { if (!/^t[\w-]{6,40}$/.test(String(id))) throw new Error(`bad task id "${id}"`); return String(id); };

// The studio starts: tasks left open or claimed by an earlier run have nobody waiting for them.
function enable(root) {
  ENABLED = root; ignoreIt(root);
  for (const t of list(root)) { try { update(root, t.id, (x) => { if (x.state === 'open' || x.state === 'claimed') { x.state = 'expired'; x.error = 'the studio restarted'; } }); } catch (e) { /* gone */ } }
}
const enabledRoot = () => ENABLED;
// .rigkit/ holds per-machine state: keep it out of git.
function ignoreIt(root) {
  const gi = path.join(root, '.gitignore');
  try {
    const t = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : null;
    if (t != null && !/^\/?\.rigkit\/?$/m.test(t)) fs.appendFileSync(gi, `${t.endsWith('\n') || !t ? '' : '\n'}# rigkit's per-machine state (the agent bridge)\n.rigkit/\n`);
  } catch (e) { /* read-only: fine */ }
}

// The agent: every MCP call counts as a heartbeat.
function beat(root, client) { ST.set(root, 'agent.heartbeat', { at: Date.now(), client: client || 'an agent' }); }
function connected(root) {
  const h = ST.get(root || ENABLED || '.', 'agent.heartbeat');
  return h && Date.now() - h.at < FRESH_MS ? { client: h.client, at: h.at } : null;
}
// The agent's session is open (its MCP server runs) though it may be between turns.
const PRESENT_MS = 15000;
function present(root, client) { ST.set(root, 'agent.presence', { at: Date.now(), client: client || 'an agent', pid: process.pid }); }
function presence(root) {
  const h = ST.get(root || ENABLED || '.', 'agent.presence');
  return h && Date.now() - h.at < PRESENT_MS ? { client: h.client, at: h.at } : null;
}
// Where the agent is: 'active' (a call in the last 30 s), 'idle' (its session is
// open but it's between turns), 'oncall' (idle, but the work wakes it: agentwake.js), or 'away'.
function whereIs(root) {
  const c = connected(root); if (c) return { state: 'active', client: c.client };
  const o = require('./agentwake').onCall(root || ENABLED || '.'); if (o) return { state: 'oncall', client: (presence(root) || o).client }; // between turns, and woken by the work itself
  const p = presence(root); if (p) return { state: 'idle', client: p.client };
  const h = ST.get(root || ENABLED || '.', 'agent.heartbeat');
  return { state: 'away', client: h ? h.client : null };
}
// The studio can send it work: connected, or in a "my agent" project at all (it waits).
function reachable(root) {
  const c = connected(root); if (c) return { ...c, where: 'active' };
  if (!harness(root)) return null;
  const w = whereIs(root);
  return { client: w.client || 'your agent', where: w.state };
}
// Wait for work (rigkit_agent_wait): the open tasks as soon as there are any,
// else [] after `seconds`. Each check is a heartbeat, so the agent stays connected.
async function waitWork(root, seconds, client) {
  const until = Date.now() + Math.max(1, Math.min(240, +seconds || 120)) * 1000;
  for (;;) {
    beat(root, client);
    const open = list(root).filter((t) => t.state === 'open');
    if (open.length || Date.now() >= until) return open;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

function list(root, { all = false } = {}) { return ST.taskList(root, { all }); }
function get(root, id) { const t = ST.taskGet(root, checkId(id)); if (!t) throw new Error(`no task ${id}`); return t; }
// Read-modify-write under the database's write lock, so two processes (two
// MCP servers, the studio) can't both claim a task or lose an update.
function update(root, id, fn) {
  checkId(id);
  return ST.tx(root, () => {
    const t = ST.taskGet(root, id);
    if (!t) throw new Error(`no task ${id}`);
    fn(t); t.updated = Date.now(); ST.taskPut(root, t);
    return t;
  });
}

function submit(root, kind, input, title) {
  const id = 't' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  ST.taskPut(root, { id, kind, title: title || kind, state: 'open', created: Date.now(), input, progress: [] });
  // Old finished tasks go after a day.
  ST.taskDrop(root, Date.now() - 864e5);
  return id;
}
function claim(root, id, client) {
  return update(root, id, (t) => {
    if (t.state !== 'open') throw new Error(`task ${id} is ${t.state}`);
    t.state = 'claimed'; t.claimedBy = client || 'an agent'; t.progress.push({ at: Date.now(), message: 'claimed' });
  });
}
function progress(root, id, message) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('progress needs a message (a short note for the studio)');
  return update(root, id, (t) => { if (t.state !== 'claimed') throw new Error(`task ${id} is ${t.state}`); t.progress.push({ at: Date.now(), message: String(message).slice(0, 300) }); });
}
// The user's messages to a task while it runs (the studio's chat stays open).
// The agent gets them with its next progress note (and from the task); each is
// marked read once it has.
function tell(root, id, text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('an empty message');
  return update(root, id, (t) => { if (t.state !== 'open' && t.state !== 'claimed') throw new Error(`task ${id} is ${t.state}`); (t.inbox = t.inbox || []).push({ at: Date.now(), text: text.slice(0, 4000), read: false }); });
}
function takeInbox(root, id) {
  let got = [];
  update(root, id, (t) => { got = (t.inbox || []).filter((m) => !m.read).map((m) => m.text); for (const m of t.inbox || []) m.read = true; });
  return got;
}
const unread = (t) => (t.inbox || []).filter((m) => !m.read).map((m) => m.text);
const MAX_RESULT = 40e6, MAX_IMAGES = 8;
function complete(root, id, result) {
  const size = JSON.stringify(result == null ? null : result).length;
  if (size > MAX_RESULT) throw new Error(`the result is too large (${Math.round(size / 1e6)} MB; at most ${MAX_RESULT / 1e6} MB)`);
  if (result && Array.isArray(result.images) && result.images.length > MAX_IMAGES) throw new Error(`at most ${MAX_IMAGES} images`);
  return update(root, id, (t) => {
    if (t.state !== 'claimed' && t.state !== 'open') throw new Error(`task ${id} is ${t.state}`);
    t.result = checkResult(t, result); t.state = 'done';
  });
}
// A result the studio can use, or an error back to the agent (the task stays
// as it was, so the agent can send it again): a chat answer is a JSON object
// (a string of one is parsed), under "json" or as the whole result.
function checkResult(t, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('result must be an object: {"json": {...}} for a chat task, {"images": [...]} (or {}) for an images task');
  if (t.kind !== 'chat') return result;
  let j = result.json !== undefined ? result.json : result;
  if (typeof j === 'string') { try { j = JSON.parse(j); } catch (e) { throw new Error(`result.json isn't valid JSON (${e.message}); send the answer object itself: {"json": {...}}`); } }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('a chat task\'s answer is a JSON object matching input.schema: {"json": {...}}');
  const req = (t.input && t.input.schema && t.input.schema.required) || [];
  const missing = req.filter((k) => !(k in j) && k !== 'changed'); // "changed" may be left out: nothing changed directly
  if (missing.length) throw new Error(`the answer is missing ${missing.join(', ')} (input.schema requires ${req.join(', ')})`);
  return { ...result, json: j };
}
// The user stops waiting for a task (the agent went quiet): it's cancelled, so
// the studio can go on and the agent's late answer is refused with that reason.
function stop(root, id) {
  return update(root, id, (t) => { if (t.state !== 'open' && t.state !== 'claimed') throw new Error(`task ${id} is ${t.state}`); t.state = 'cancelled'; t.error = 'the user stopped waiting for it in the studio'; });
}
function fail(root, id, error) {
  return update(root, id, (t) => { if (t.state === 'done') throw new Error(`task ${id} is done`); t.state = 'failed'; t.error = String(error).slice(0, 1000); });
}

// Wait for a task: resolves its result; rejects if it fails, nobody claims it
// in `claimMs`, or it isn't done in `timeoutMs`.
// In a "my agent" project nobody-claims-it waits much longer: the agent may be
// between turns, and the studio shows how to wake it (and offers the keys).
const harness = (root) => { try { return require('./project').aiOf(root).mode === 'harness'; } catch (e) { return false; } };
function wait(root, id, { claimMs = harness(root) ? 30 * 60000 : 30000, timeoutMs = 10 * 60000, every = 300 } = {}) {
  const t0 = Date.now();
  let since = null; // when it was claimed: the working time counts from there
  return new Promise((ok, no) => {
    const tick = () => {
      let t;
      try { t = get(root, id); } catch (e) { return no(e); }
      if (t.state !== 'open' && since == null) since = Date.now();
      if (t.state === 'done') return ok(t.result);
      if (t.state === 'failed' && /^use-provider\b/.test(t.error || '')) return no(Object.assign(new Error('your agent handed it to the project\u2019s image provider'), { useProvider: true }));
      if (t.state === 'failed') return no(new Error(`your agent couldn't do it: ${t.error || 'no reason given'}`));
      if (t.state === 'open' && Date.now() - t0 > claimMs) {
        // Cancel only if it's still open under the lock (it may have just been claimed).
        let cancelled = false;
        try { update(root, id, (x) => { if (x.state === 'open') { x.state = 'cancelled'; cancelled = true; } }); } catch (e) { /* gone */ }
        if (cancelled) return no(new Error(harness(root) ? 'your agent didn\'t pick it up in 30 minutes: wake it in the studio, or send it a message in its own chat, then try again' : 'your agent didn\'t pick the task up (is it polling rigkit_agent_tasks?)'));
        return setTimeout(tick, every);
      }
      if (t.state === 'cancelled' && /stopped waiting/.test(t.error || '')) return no(new Error('you stopped waiting for your agent'));
      if (t.state === 'expired' || t.state === 'cancelled') return no(new Error(`the task was ${t.state}`));
      if (since != null && Date.now() - since > timeoutMs) { try { fail(root, id, 'timed out'); } catch (e) { /* gone */ } return no(new Error('your agent took too long')); }
      setTimeout(tick, every);
    };
    tick();
  });
}

// The studio's assistants, through the agent: {prompt, schema, name, image} -> the JSON answer.
async function chat(root, prompt, schema, name, image, title, effort) {
  const id = submit(root, 'chat', { prompt: `${prompt}\n\n${HARNESS}`, schema, name, ...(effort ? { effort } : {}), ...(image ? { image: `data:${image.mime};base64,${image.data}` } : {}) }, title || `assistant: ${name}`);
  const r = await wait(root, id);
  const j = r && (r.json !== undefined ? r.json : r);
  if (typeof j === 'string') { try { return JSON.parse(j); } catch (e) { throw new Error('your agent\'s answer wasn\'t JSON'); } }
  if (!j || typeof j !== 'object') throw new Error('your agent\'s answer wasn\'t a JSON object');
  return j;
}
// Generate, through the agent: PNGs into `out`.
async function images(root, { prompt, count, reference, references, out }) {
  const id = submit(root, 'images', { prompt, count, reference: reference || null, references: references && references.length > 1 ? references : undefined, out }, `generate ${count} image${count > 1 ? 's' : ''}`);
  const r = await wait(root, id);
  let n = 0;
  for (const im of (r && r.images) || []) {
    const buf = Buffer.from(String(im.data || '').replace(/^data:[^,]*,/, ''), 'base64');
    if (buf.length < 8 || buf.length > 30e6) continue;
    const ext = /jpe?g/.test(im.mime || '') ? 'jpg' : /webp/.test(im.mime || '') ? 'webp' : 'png';
    fs.writeFileSync(path.join(out, `agent-${++n}.${ext}`), buf);
  }
  return { model: (r && r.model) || 'your agent' };
}

module.exports = { HARNESS, reachable, present, presence, whereIs, waitWork, harness, stop, checkResult, enable, enabledRoot, beat, connected, list, get, submit, claim, progress, tell, takeInbox, unread, complete, fail, wait, chat, images, FRESH_MS };
