// The Behavior tab's assistant, server side: the prompt (the behavior, the
// actors' states, the project's actions and events), a strict schema for its
// answer (the whole revised behavior, in a flat form), and turning that answer
// back into a behavior file, checked. Nothing is saved until the user applies
// it in the studio.
'use strict';
const B = require('../runtime/behavior');

const STEP_PROPS = {
  do: { type: 'string', enum: B.STEPS },
  actor: { type: 'string', description: 'state / action: the actor, or ""' },
  state: { type: 'string', description: 'state: the state name, or ""' },
  ms_min: { type: 'number', description: 'wait: ms (or the low end of a random range); -1 if not a wait' },
  ms_max: { type: 'number', description: 'wait: the high end of a random range, or -1 for a fixed wait' },
  action: { type: 'string', description: 'action: the project action\'s name, or ""' },
  args_json: { type: 'string', description: 'action: its arguments as a JSON object, e.g. {"sound":"boing"}; "{}" if none' },
  run_on: { type: 'boolean', description: 'action: true to start it and go on without waiting (a later join waits for it)' },
  as: { type: 'string', description: 'action: a var to keep its result in, or ""' },
  var: { type: 'string', description: 'set: the var, or ""' },
  value_json: { type: 'string', description: 'set: the value as JSON (e.g. 0, true, "x"), or "" when using add' },
  add: { type: 'number', description: 'set: a number to add instead of a value; 0 if not used' },
  branches_json: { type: 'string', description: 'together: a JSON list of step lists, in the behavior file\'s own step form ({"do": ...}); "" otherwise' },
};
const stepT = { type: 'object', properties: STEP_PROPS, required: Object.keys(STEP_PROPS), additionalProperties: false };

function schema() {
  return {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two sentences to the user: what you changed, or a question if the request is unclear.' },
      changed: { type: 'boolean', description: 'false when you only answer or ask (the behavior below is then ignored)' },
      start: { type: 'string' },
      vars_json: { type: 'string', description: 'the behavior\'s own vars with their starting values, as a JSON object' },
      nodes: {
        type: 'array',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, priority: { type: 'number' }, group: { type: 'string', description: 'a label grouping nodes of one routine, or ""' }, steps: { type: 'array', items: stepT }, exit: { type: 'array', items: stepT } },
          required: ['name', 'priority', 'group', 'steps', 'exit'],
          additionalProperties: false,
        },
      },
      edges: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'a node, or "*" for any node' },
            to: { type: 'string', description: 'a node, or "<back>" to return to the node an interruption interrupted' },
            on: { type: 'string', enum: B.TRIGGERS },
            event: { type: 'string', description: 'on event: its name, else ""' },
            ms_min: { type: 'number', description: 'timer / idle: ms (or the low end of a range), else -1' },
            ms_max: { type: 'number', description: 'timer / idle: the high end of a range, else -1' },
            when: { type: 'array', items: { type: 'object', properties: { var: { type: 'string' }, op: { type: 'string', enum: B.OPS }, value_json: { type: 'string' } }, required: ['var', 'op', 'value_json'], additionalProperties: false } },
            weight: { type: 'number', description: '1 unless several edges compete' },
            chance: { type: 'number', description: '0..1, or 1 for always' },
          },
          required: ['from', 'to', 'on', 'event', 'ms_min', 'ms_max', 'when', 'weight', 'chance'],
          additionalProperties: false,
        },
      },
    },
    required: ['reply', 'changed', 'start', 'vars_json', 'nodes', 'edges'],
    additionalProperties: false,
  };
}

function prompt(ctx, doc, message, history) {
  const actions = Object.entries(ctx.actions || {}).map(([n, a]) => `- ${n}${a.actor ? ' (needs an actor)' : ''}(${Object.entries(a.params || {}).map(([k, p]) => `${k}: ${p.type === 'enum' ? (p.values || []).join('|') : p.type}${p.required ? ' required' : ''}`).join(', ')})${a.doc ? ': ' + a.doc : ''}`);
  const { layout, ...plain } = doc;
  const nodes = {};
  for (const [k, n] of Object.entries(plain.nodes || {})) { const { pos, ...r } = n; nodes[k] = r; }
  return `You edit the behavior of a 2D character in rigkit: a state machine of routines, run by rigkit's behavior runner in an app.

The behavior file (JSON):
${JSON.stringify({ ...plain, nodes })}

How it runs: each node runs its steps in order, then waits for an edge. Edges: "done" (the node's steps finished), "event" (the app reports an event), "timer" (ms after the node started; fixed or a random range), "idle" (ms since the last event). An edge may have conditions ("when": var op value, all must hold), a chance (0..1) and a weight. Of the edges that pass at once, those with conditions win over those without (if before else); among those, one is picked by weight. Edges from the node itself may cut its steps short; edges from "*" (any node) only fire into a node of HIGHER priority than the current one, so priorities decide what may interrupt what. An edge "to": "<back>" returns to the node such an interruption interrupted (its steps start over), or the start node if nothing was: end an interruption routine (a fall, a scare) with a "done" edge to "<back>" when the character should carry on with what it was doing. Never from "*".
Steps: state {actor, state}; wait {ms or [min, max]}; action {action, actor, args, run_on (don't wait), as (keep the result in a var)}; join (wait for run-on actions); set {var, value or add}; together {branches: step lists run at once}. The last waited-for action's result is the var "result". A node's exit steps run when it is left (for tidying up).

Actors and their states:
${(doc.actors || []).map((a) => `- ${a}: ${((ctx.states || {})[a] || []).join(', ')}`).join('\n')}

The project's actions (only these exist; the app implements them):
${actions.join('\n') || '(none declared)'}

The project's events: ${(ctx.events || []).join(', ') || '(none declared: use short lowercase names)'}.
Vars the app sets: ${(ctx.vars || []).join(', ') || 'none'}.

${history.length ? 'Earlier in this conversation:\n' + history.map((h) => `${h.role}: ${h.text}`).join('\n') + '\n\n' : ''}The user asks: ${message}

Answer with the WHOLE behavior after the change (every node and edge, the unchanged ones too), in the flat form of the schema: unused fields are "" or -1 (ms) or 0 (add). Keep node names that stay the same, so the user's layout is kept. Use only the states and actions listed. If the request is unclear, set changed false and ask in "reply".`;
}

const parse = (s, fb) => { if (s == null || s === '') return fb; try { return JSON.parse(s); } catch (e) { return fb; } };
function stepOf(s, notes) {
  const o = { do: s.do };
  if (s.do === 'state') Object.assign(o, { actor: s.actor, state: s.state });
  else if (s.do === 'wait') o.ms = s.ms_max >= 0 && s.ms_max > s.ms_min ? [Math.max(0, s.ms_min), s.ms_max] : Math.max(0, s.ms_min);
  else if (s.do === 'action') {
    o.action = s.action;
    if (s.actor) o.actor = s.actor;
    const a = parse(s.args_json, null);
    if (a && typeof a === 'object' && !Array.isArray(a)) { if (Object.keys(a).length) o.args = a; } else if (s.args_json && s.args_json !== '{}') notes.push(`${s.action}: arguments weren't JSON; dropped`);
    if (s.run_on) o.wait = false;
    if (s.as) o.as = s.as;
  } else if (s.do === 'set') { o.var = s.var; if (s.value_json !== '' && s.value_json != null) o.value = parse(s.value_json, s.value_json); else o.add = s.add || 0; }
  else if (s.do === 'together') { const b = parse(s.branches_json, []); o.branches = Array.isArray(b) ? b.filter(Array.isArray) : []; }
  return o;
}

// The answer -> {reply, doc (or null), notes, summary, problems}
function normalize(raw, doc, ctx) {
  const notes = [];
  if (!raw.changed) return { reply: String(raw.reply || ''), doc: null, notes, summary: [] };
  const nodes = {};
  for (const n of (raw.nodes || []).slice(0, 80)) {
    const name = String(n.name || '').trim();
    if (!/^[\w-]{1,40}$/.test(name) || nodes[name]) { notes.push(`node "${name}": bad or repeated name; skipped`); continue; }
    const was = (doc.nodes || {})[name];
    const nd = { priority: +n.priority || 0, steps: (n.steps || []).slice(0, 60).map((s) => stepOf(s, notes)) };
    if (n.group) nd.group = n.group;
    if ((n.exit || []).length) nd.exit = n.exit.slice(0, 20).map((s) => stepOf(s, notes));
    if (was && was.pos) nd.pos = was.pos;
    nodes[name] = nd;
  }
  const edges = [];
  for (const e of (raw.edges || []).slice(0, 200)) {
    const o = { from: e.from, to: e.to, on: e.on };
    if (e.on === 'event') o.event = e.event;
    if (e.on === 'timer' || e.on === 'idle') o.ms = e.ms_max >= 0 && e.ms_max > e.ms_min ? [Math.max(0, e.ms_min), e.ms_max] : Math.max(0, e.ms_min);
    const when = (e.when || []).map((c) => ({ var: c.var, op: c.op, value: parse(c.value_json, c.value_json) })).filter((c) => c.var);
    if (when.length) o.when = when;
    if (e.weight != null && e.weight !== 1) o.weight = Math.max(0, +e.weight || 0);
    if (e.chance != null && e.chance < 1) o.chance = Math.min(1, Math.max(0, +e.chance || 0));
    edges.push(o);
  }
  const out = { ...doc, start: nodes[raw.start] ? raw.start : Object.keys(nodes)[0], vars: parse(raw.vars_json, doc.vars || {}) || {}, nodes, edges };
  const problems = B.validate(out, ctx);
  // A short account of what changed.
  const summary = [];
  const before = doc.nodes || {};
  for (const k of Object.keys(nodes)) if (!before[k]) summary.push(`new node ${k}`); else if (JSON.stringify({ ...before[k], pos: 0 }) !== JSON.stringify({ ...nodes[k], pos: 0 })) summary.push(`changed node ${k}`);
  for (const k of Object.keys(before)) if (!nodes[k]) summary.push(`removed node ${k}`);
  const key = (e) => JSON.stringify(e);
  const was = new Set((doc.edges || []).map(key)), now = new Set(edges.map(key));
  for (const e of edges) if (!was.has(key(e))) summary.push(`edge ${e.from} → ${e.to} (${e.on}${e.event ? ' ' + e.event : ''})`);
  const gone = (doc.edges || []).filter((e) => !now.has(key(e))).length;
  if (gone) summary.push(`${gone} edge${gone > 1 ? 's' : ''} removed or changed`);
  return { reply: String(raw.reply || '').slice(0, 600), doc: out, notes, summary, problems };
}

module.exports = { schema, prompt, normalize };
