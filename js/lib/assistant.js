// The studio's assistant: asks the project's own AI (OpenAI or Gemini, with
// the keys the project gives the studio, or a command of its own) to change
// a character's animation. The reply is constrained to a JSON schema, then
// checked and clamped here into the studio's edits formats (edits/poses.json,
// edits/inputs.json), so a bad answer can't break the build. Nothing is saved
// until the user applies it.
//
// Settings (first found wins):
//   provider: rigkit editor --chat-provider, `chat` in rigkit.config.js
//             ('openai' | 'gemini' | {provider, model} | a command), else
//             OpenAI if OPENAI_API_KEY is set, else Gemini if GEMINI_API_KEY is.
//   model:    rigkit editor --chat-model, chat.model, RIGKIT_CHAT_MODEL, else
//             the default below.
// A command gets RIGKIT_CHAT_REQUEST (a JSON file: {prompt, schema}) in its
// environment and prints the JSON answer on stdout.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULTS = { openai: 'gpt-6.2-sol', gemini: 'gemini-4-hydrogen' };
const KEYS = { openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY' };
const EASES = ['inout', 'in', 'out', 'linear', 'hold'];
const CHANNELS = ['rot', 'x', 'y', 'sx', 'sy', 'opacity'];
const OPS = ['equal', 'notEqual', 'lessThan', 'lessThanOrEqual', 'greaterThan', 'greaterThanOrEqual'];

function settings(chat) {
  // The studio sends the work to a connected agent first (agent.js), keys after.
  const AG = require('./agent');
  const root = AG.enabledRoot();
  const ai = require('./project').aiOf(root);
  if (ai.mode === 'none') return { kind: 'none', label: 'AI off (project settings)', ready: false, off: true };
  const bridge = root && ai.mode !== 'keys' && !(chat && chat.agent === false) && process.env.RIGKIT_CHAT_AGENT !== '0';
  const agent = bridge && AG.connected(root);
  // The person asked for the keys this once (the studio's "send it to the keys instead").
  const keysOnce = useStore.getStore() === 'keys';
  if (agent && !keysOnce) return { kind: 'agent', root, client: agent.client, where: 'active', label: `your agent (${agent.client})`, ready: true };
  // "My agent": the work waits for it even between its turns, never a quiet paid call.
  if (bridge && ai.mode === 'harness' && !keysOnce) {
    const w = AG.whereIs(root), client = w.client || ai.harness || 'your agent';
    return { kind: 'agent', root, client, where: w.state, label: `your agent (${client})`, ready: true };
  }
  let provider = process.env.RIGKIT_CHAT || null;
  let model = process.env.RIGKIT_CHAT_MODEL || null;
  let command = null;
  if (!provider && chat) {
    if (typeof chat === 'object') { provider = chat.provider || null; model = model || chat.model || null; command = chat.command || null; }
    else if (KEYS[chat]) provider = chat;
    else command = chat;
  } else if (provider && !KEYS[provider]) { command = provider; provider = null; }
  if (command) return { kind: 'command', command, label: 'your command', ready: true };
  if (!provider) provider = process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY ? 'gemini' : 'openai';
  return { kind: 'provider', provider, model: model || DEFAULTS[provider], needs: KEYS[provider], ready: !!process.env[KEYS[provider]], label: `${provider === 'openai' ? 'OpenAI' : 'Gemini'} ${model || DEFAULTS[provider]}` };
}

const redact = (s) => [process.env.OPENAI_API_KEY, process.env.GEMINI_API_KEY].filter(Boolean).reduce((t, k) => t.split(k).join('<key>'), String(s));

async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try { const j = JSON.parse(text); msg = (j.error && (j.error.message || j.error.status)) || text; } catch (e) { /* not JSON */ }
    throw new Error(`HTTP ${r.status}: ${redact(String(msg).slice(0, 400))}`);
  }
  return JSON.parse(text);
}

// -> the JSON answer (an object matching `schema`).
// How hard the assistant should work on this request: low, medium or high
// (the studio sets it per area: drawing wants high, planning less). Carried
// through the request without threading it through every caller.
const EFFORTS = ['low', 'medium', 'high'];
const effortStore = new (require('async_hooks').AsyncLocalStorage)();
function withEffort(effort, fn) { return effortStore.run(EFFORTS.includes(effort) ? effort : null, fn); }
// X-Rigkit-Use: keys: this one request goes to the project's keys (the person chose it).
const useStore = new (require('async_hooks').AsyncLocalStorage)();
function withUse(use, fn) { return useStore.run(use === 'keys' ? 'keys' : null, fn); }
function effortNow() { return effortStore.getStore() || null; }

async function ask(set, prompt, schema, name = 'rigkit_change', image = null, { search = false } = {}) {
  if (set.kind === 'none') throw new Error('the assistant is off in this project\u2019s settings (\u24d8 in the studio): turn on an agent or a key there');
  const effort = effortNow();
  if (set.kind === 'agent') return require('./agent').chat(set.root, effort ? `Effort: ${effort} (the user's setting for this area: ${effort === 'high' ? 'take the time to get the art right, and check it' : effort === 'low' ? 'be quick' : 'balanced'}).\n\n${prompt}` : prompt, schema, name, image, undefined, effort);
  if (set.kind === 'command') {
    const { spawnSync } = require('child_process');
    const f = path.join(os.tmpdir(), `rigkit-chat-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(f, JSON.stringify({ prompt, schema, ...(image ? { image: `data:${image.mime};base64,${image.data}` } : {}) }));
    try {
      const r = spawnSync(set.command, { shell: true, encoding: 'utf8', timeout: 5 * 60 * 1000, env: { ...process.env, RIGKIT_CHAT_REQUEST: f } });
      if (r.status !== 0) throw new Error(`the chat command failed (${r.status ?? r.signal}): ${redact((r.stderr || '').trim().slice(-300))}`);
      return JSON.parse(r.stdout);
    } finally { fs.rmSync(f, { force: true }); }
  }
  const key = process.env[set.needs];
  if (!key) throw new Error(`${set.needs} isn't set: give the studio your project's key (a .env beside rigkit.config.js, env: in the config, or rigkit editor --env <file>)`);
  if (set.provider === 'openai') {
    const base = (process.env.RIGKIT_OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const r = await post(`${base}/responses`, { Authorization: `Bearer ${key}` }, {
      model: set.model, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, ...(image ? [{ type: 'input_image', image_url: `data:${image.mime};base64,${image.data}` }] : [])] }],
      text: { format: { type: 'json_schema', name, schema, strict: true } },
      ...(effort && /^(gpt-[5-9]|o\d)/.test(set.model || '') ? { reasoning: { effort } } : {}), // reasoning models only
      ...(search ? { tools: [{ type: 'web_search' }] } : {}), // the coordinator can look things up (a paid tool call)
    });
    if (r.status === 'incomplete') throw new Error(`OpenAI stopped early (${(r.incomplete_details && r.incomplete_details.reason) || 'incomplete'})`);
    for (const item of r.output || []) {
      if (item.type !== 'message') continue;
      for (const part of item.content || []) {
        if (part.type === 'refusal') throw new Error(`OpenAI declined: ${part.refusal}`);
        if (part.type === 'output_text') return JSON.parse(part.text);
      }
    }
    throw new Error('OpenAI returned no answer');
  }
  const base = (process.env.RIGKIT_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const r = await post(`${base}/interactions`, { 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' }, {
    model: set.model, input: [{ type: 'text', text: prompt }, ...(image ? [{ type: 'image', data: image.data, mime_type: image.mime }] : [])], response_format: { type: 'text', mime_type: 'application/json', schema },
  });
  const found = [];
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v.output_text === 'string') found.push(v.output_text);
    if (v.type === 'text' && typeof v.text === 'string') found.push(v.text);
    for (const k of Object.keys(v)) if (k !== 'input') walk(v[k]);
  };
  walk(r);
  const json = found.reverse().find((t) => t.trim().startsWith('{'));
  if (!json) throw new Error('Gemini returned no answer');
  return JSON.parse(json);
}

// ---- animation: schema, prompt, checking ---------------------------------------
// ctx (optional): the character's dynamic layers add their k:<key> channels.
const keyChannels = (ctx) => [...new Set(Object.values((ctx && ctx.shapeKeys) || {}).flat().map((k) => `k:${k}`))];
function animSchema(ctx = null) {
  const key = { type: 'object', properties: { t: { type: 'number' }, v: { type: 'number' }, ease: { type: 'string', enum: EASES } }, required: ['t', 'v', 'ease'], additionalProperties: false };
  const channel = { type: 'object', properties: { part: { type: 'string' }, channel: { type: 'string', enum: [...CHANNELS, ...keyChannels(ctx)] }, keys: { type: 'array', items: key } }, required: ['part', 'channel', 'keys'], additionalProperties: false };
  const held = { type: 'object', properties: { part: { type: 'string' }, channel: { type: 'string', enum: CHANNELS }, value: { type: 'number' } }, required: ['part', 'channel', 'value'], additionalProperties: false };
  return {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two sentences to the user: what you changed and why, or a question if the request is unclear.' },
      changed: { type: 'array', items: { type: 'string' }, description: 'What you already changed yourself (with rigkit\'s tools or by editing files), one short line each in plain words for the person, naming what they see in the studio ("laat: a new quarter view", "walk: the arms swing wider"), never file names, paths or commands; the studio reloads and shows it. [] if nothing.' },
      states: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            existing: { type: 'boolean', description: 'true to change an existing state (only the channels you give are replaced), false to make a new one' },
            view: { type: 'string', description: 'for a new state: the view it shows ("" if the character picks views by an input)' },
            expressions: { type: 'array', description: 'expression options the state shows (any of the groups listed), or [] to leave them', items: { type: 'object', properties: { group: { type: 'string' }, option: { type: 'string' } }, required: ['group', 'option'], additionalProperties: false } },
            frames: { type: 'integer', description: 'length at 60 frames a second; 0 keeps the existing length' },
            loop: { type: 'boolean' },
            channels: { type: 'array', items: channel },
          },
          required: ['name', 'existing', 'view', 'expressions', 'frames', 'loop', 'channels'],
          additionalProperties: false,
        },
      },
      inputs: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            kind: { type: 'string', enum: ['blend', 'toggle'] },
            default: { type: 'number' },
            from: { type: 'number', description: 'blend: the input value that gives pose_a' },
            to: { type: 'number', description: 'blend: the value that gives pose_b' },
            when_op: { type: 'string', enum: OPS, description: 'toggle: on when value <op> when_value' },
            when_value: { type: 'number' },
            pose_a: { type: 'array', items: held, description: 'blend: the pose at `from` (offsets from the state\'s pose)' },
            pose_b: { type: 'array', items: held, description: 'blend: the pose at `to`; toggle: the pose while on' },
          },
          required: ['name', 'kind', 'default', 'from', 'to', 'when_op', 'when_value', 'pose_a', 'pose_b'],
          additionalProperties: false,
        },
      },
    },
    required: ['reply', 'changed', 'states', 'inputs'],
    additionalProperties: false,
  };
}

function animPrompt(ctx, message, history) {
  const parts = Object.entries(ctx.tree).map(([view, list]) => `${view} view:\n` + list.map((p) => `  ${'  '.repeat(Math.max(0, p.depth - 1))}${p.name} (pivot ${p.pivot.map((v) => v.toFixed(1)).join(', ')})`).join('\n')).join('\n');
  const st = ctx.state;
  return `You edit animations for "${ctx.name}", a 2D vector character animated by rigkit. Its box is ${ctx.box[0]} x ${ctx.box[1]} rig units (y down; the character's place is its ${ctx.anchor === 'center' ? 'centre' : 'feet, at the bottom'}).

Parts (a tree; each turns about its pivot, in rig units; children move with their parent):
${parts}

Channels: rot (degrees, positive = clockwise), x and y (offset from rest in rig units; negative y is up), sx and sy (scale, 1 = rest), opacity (0..1).${Object.keys(ctx.shapeKeys || {}).length ? ` Dynamic layers (parts whose shape blends smoothly into key shapes): ${Object.entries(ctx.shapeKeys).map(([p, ks]) => `${p}: ${ks.join(', ')}`).join('; ')}. Their channel k:<key> (0 = as drawn, 1 = all of that key shape; several can mix) changes the shape itself: use it for a mouth talking or opening, a cheek puffing, a chest breathing. To make a mouth say words, key its shapes along the sounds (ah/open for a, ee/wide for e and i, oo for u and w, oh for o, m for m b p, f for f v), a key every 4-8 frames, back to 0 between words.` : ''} A channel is keys {t, v, ease} with t from 0 to 1 over the state (60 frames a second); ease shapes the segment that starts at the key (inout, in, out, linear, hold). Parts you don't give stay as they are.

States (in order): ${ctx.states.map((s) => `${s.name}${s.view ? ` [${s.view}]` : ''} ${s.frames}f${s.loop ? ' loop' : ''}`).join(', ')}.
${ctx.switches.length ? `Expression groups a state can pick: ${ctx.switches.map((s) => `${s.name}: ${s.options.join(', ')}`).join('; ')}.\n` : ''}Inputs: ${ctx.inputs.map((i) => `${i.name} (${i.kind}${i.kind === 'blend' ? ` ${i.from}..${i.to}` : ''})`).join(', ') || 'none'}.

The state the user is looking at: "${st.name}" (${st.frames} frames, ${st.loop ? 'loops' : 'plays once'}${st.view ? `, ${st.view} view` : ''}). Its channels now:
${JSON.stringify(st.parts)}

${history.length ? 'Earlier in this conversation:\n' + history.map((h) => `${h.role}: ${h.text}`).join('\n') + '\n\n' : ''}The user asks: ${message}

Answer with the changes only: for the state being edited, "existing": true and just the channels that change (give whole key lists); for a new state, "existing": false with a short lowercase name and every channel it needs, its view, frames (20-120 for an action) and loop. Set a state's expressions (a mouth, eyes...) from the groups listed when the request calls for it. Keep motion readable and cartoony (anticipation, overshoot, settle), within the joints' natural range, and keep the first and last keys equal for a looping state. Add an input only if asked. Use only the part names listed. If the request is unclear, change nothing and ask in "reply".`;
}

const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

// The answer -> {reply, poses: {state: {frames?, loop?, view?, switches?, parts}}, inputs: {name: def}, notes}
function animNormalize(raw, ctx) {
  const notes = [];
  const allParts = new Set(Object.values(ctx.tree).flat().map((p) => p.name));
  const big = Math.max(ctx.box[0], ctx.box[1]);
  const LIMITS = { rot: [-400, 400], x: [-big, big], y: [-big, big], sx: [0.05, 4], sy: [0.05, 4], opacity: [0, 1] };
  for (const k of keyChannels(ctx)) LIMITS[k] = [0, 1];
  const rest = (ch) => (ch === 'sx' || ch === 'sy' || ch === 'opacity' ? 1 : 0);
  // A part's own key shapes only (k:open on a part without one does nothing).
  const fits = (part, ch) => CHANNELS.includes(ch) || (ch.startsWith('k:') && ((ctx.shapeKeys || {})[part] || []).includes(ch.slice(2)));
  const known = new Map(ctx.states.map((s) => [s.name, s]));
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  const poses = {};
  for (const st of (raw.states || []).slice(0, 4)) {
    let name = st.existing ? String(st.name) : slug(st.name);
    if (!name) continue;
    if (st.existing && !known.has(name)) { notes.push(`"${name}" isn't a state; made it a new one`); name = slug(name); }
    const isNew = !known.has(name);
    const parts = {};
    for (const c of st.channels || []) {
      if (!allParts.has(c.part)) { notes.push(`no part "${c.part}"; skipped`); continue; }
      if (!fits(c.part, c.channel)) { if (String(c.channel).startsWith('k:')) notes.push(`${c.part} has no key shape "${String(c.channel).slice(2)}"; skipped`); continue; }
      const [lo, hi] = LIMITS[c.channel];
      const keys = (c.keys || []).slice(0, 40).map((k) => ({ t: num(k.t, 0, 1, 0), v: +num(k.v, lo, hi, rest(c.channel)).toFixed(3), ease: EASES.includes(k.ease) ? k.ease : 'inout' })).sort((a, b) => a.t - b.t);
      if (!keys.length) continue;
      if (keys[0].t > 0) keys.unshift({ ...keys[0], t: 0 });
      if (keys[keys.length - 1].t < 1) keys.push({ ...keys[keys.length - 1], t: 1 });
      (parts[c.part] = parts[c.part] || {})[c.channel] = keys.every((k) => k.v === keys[0].v) ? keys[0].v : keys;
    }
    const e = { parts };
    if (isNew || st.frames) e.frames = Math.round(num(st.frames, 6, 900, isNew ? 60 : known.get(name).frames));
    if (isNew || st.loop !== known.get(name).loop) e.loop = !!st.loop;
    if (isNew && st.view && ctx.views.includes(st.view)) e.view = st.view;
    for (const x of st.expressions || []) {
      const g = ctx.switches.find((s) => s.name === x.group);
      if (g && g.options.includes(x.option)) e.switches = { ...(e.switches || {}), [x.group]: x.option };
      else notes.push(`no expression ${x.group}: ${x.option}; skipped`);
    }
    poses[name] = e;
  }
  const inputs = {};
  const pose = (list) => {
    const out = {};
    for (const c of list || []) {
      if (!allParts.has(c.part) || !fits(c.part, c.channel)) continue;
      const [lo, hi] = LIMITS[c.channel];
      (out[c.part] = out[c.part] || {})[c.channel] = +num(c.value, lo, hi, rest(c.channel)).toFixed(3);
    }
    return out;
  };
  for (const i of (raw.inputs || []).slice(0, 3)) {
    const name = String(i.name || '').replace(/[^\w]/g, '').slice(0, 24);
    if (!name || ctx.inputs.some((x) => x.name === name)) { notes.push(`input "${i.name}" skipped (empty or exists)`); continue; }
    if (i.kind === 'blend') inputs[name] = { type: 'number', default: num(i.default, -1e4, 1e4, 0), blend: { from: num(i.from, -1e4, 1e4, 0), to: num(i.to, -1e4, 1e4, 100), poses: [pose(i.pose_a), pose(i.pose_b)] } };
    else inputs[name] = { type: 'number', default: num(i.default, -1e4, 1e4, 0), toggle: { when: [OPS.includes(i.when_op) ? i.when_op : 'equal', num(i.when_value, -1e4, 1e4, 1)], on: pose(i.pose_b) } };
  }
  return { reply: String(raw.reply || '').slice(0, 600), changed: changedOf(raw), poses, inputs, notes };
}

// ---- parts: schema, prompt, checking ------------------------------------------------
function partsSchema() {
  const pathT = { type: 'object', properties: { d: { type: 'string', description: 'absolute path data: M, L, C, Q and Z only, stage pixels' }, fill: { type: 'string', description: '#rrggbb or "none"' }, stroke: { type: 'string', description: '#rrggbb or "none"' }, stroke_width: { type: 'number' } }, required: ['d', 'fill', 'stroke', 'stroke_width'], additionalProperties: false };
  return {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two sentences to the user: what you changed, or a question if the request is unclear.' },
      changed: { type: 'array', items: { type: 'string' }, description: 'What you already changed yourself (with rigkit\'s tools or by editing files), one short line each in plain words for the person, naming what they see in the studio ("laat: a new quarter view", "walk: the arms swing wider"), never file names, paths or commands; the studio reloads and shows it. [] if nothing.' },
      transforms: { type: 'array', items: { type: 'object', properties: { part: { type: 'string' }, dx: { type: 'number' }, dy: { type: 'number' }, scale_x: { type: 'number' }, scale_y: { type: 'number' }, rotate: { type: 'number', description: 'degrees clockwise about the part\'s top centre' } }, required: ['part', 'dx', 'dy', 'scale_x', 'scale_y', 'rotate'], additionalProperties: false } },
      restyles: { type: 'array', items: { type: 'object', properties: { part: { type: 'string' }, fill_from: { type: 'string', description: 'a colour the part uses now, or ""' }, fill_to: { type: 'string', description: '#rrggbb, or "" to keep' }, stroke_width: { type: 'number', description: 'new outline width in stage pixels, or 0 to keep' } }, required: ['part', 'fill_from', 'fill_to', 'stroke_width'], additionalProperties: false } },
      shapes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            part: { type: 'string', description: 'an existing part to redraw, or a new part\'s name' },
            new: { type: 'boolean' },
            parent: { type: 'string', description: 'new part: the part it hangs on (its joint)' },
            group: { type: 'string', description: 'new part: the expression group it is an option of (mouth, eyes...), or ""' },
            option: { type: 'string', description: 'new part in a group: the option\'s name (frown, wink...), or ""' },
            base_part: { type: 'string', description: 'only for a NEW group: the existing part that is the group\'s default look, or ""' },
            base_option: { type: 'string', description: 'only for a NEW group: the default option\'s name (open, normal...), or ""' },
            paths: { type: 'array', items: pathT },
          },
          required: ['part', 'new', 'parent', 'group', 'option', 'base_part', 'base_option', 'paths'],
          additionalProperties: false,
        },
      },
      key_shapes: {
        type: 'array',
        description: 'make a part a dynamic layer: each key shape is the part\'s paths with their points moved into another shape (a mouth saying ah, ee, oo), blended in smoothly by animations',
        items: { type: 'object', properties: { part: { type: 'string', description: 'an existing part, or one added in shapes in this answer' }, key: { type: 'string', description: 'the key shape\'s name: for a mouth that lip syncs ah, ee, oo, oh, m, f; else open, smile, puff...' }, paths: { type: 'array', items: pathT, description: 'the part\'s paths in the same order, each with exactly the same commands and number of points as the drawing, only the coordinates moved; same paint' } }, required: ['part', 'key', 'paths'], additionalProperties: false },
      },
      splits: {
        type: 'array',
        description: 'move some of a part\'s paths, exactly as drawn, into a new part of their own (a child of that part, turning about its own middle)',
        items: { type: 'object', properties: { part: { type: 'string', description: 'the part to split' }, paths: { type: 'array', items: { type: 'integer' }, description: 'indices of its paths (as listed) that go to the new part' }, name: { type: 'string', description: 'the new part\'s short camelCase name' } }, required: ['part', 'paths', 'name'], additionalProperties: false },
      },
    },
    required: ['reply', 'changed', 'transforms', 'restyles', 'shapes', 'key_shapes', 'splits'],
    additionalProperties: false,
  };
}

function partsPrompt(ctx, message, history) {
  const lines = ctx.parts.map((p) => `- ${p.name}${p.of ? ` (more of ${p.of}, drawn above its children)` : ''}${p.group ? ` [${p.group}: ${p.option}${p.shown ? ', shown' : ''}]` : ''} on ${p.parent || '(root)'}: box ${p.box.map((v) => Math.round(v)).join(' ')}; ${p.paints}${(p.paths || []).length > 1 ? '\n' + p.paths.map((q) => `    path ${q.i}: ${q.paint}, box ${q.box.map((v) => Math.round(v)).join(' ')}${q.d ? `: ${q.d}` : ''}`).join('\n') : p.d ? `\n    paths: ${p.d}` : ''}`);
  const KW = { front: 'facing the viewer', quarter: 'three-quarter, turned partly away', side: 'in profile', back: 'from behind', down: 'seen from above, facing the viewer', up: 'seen from above, from behind', downQuarter: 'seen from above, diagonal, facing the viewer', upQuarter: 'seen from above, diagonal, from behind' };
  const how = `${ctx.view} view${ctx.kind && KW[ctx.kind] ? ` (${KW[ctx.kind]})` : ''}${ctx.copyOf ? `, which is still a copy of the ${ctx.copyOf} view: the parts below are ${ctx.copyOf}'s` : ''}`;
  return `You redraw and add parts of "${ctx.name}", a 2D vector character in rigkit, ${how}. Coordinates are stage pixels (the stage is ${ctx.stage[0]} x ${ctx.stage[1]}, y down)${ctx.hasImage ? '; the attached image is the reference the character was drawn from' : ''}.

The style: flat colours, outlines in ${ctx.ink} about ${ctx.line} px wide, round joins. Keep new shapes in that style: same outline colour and width, colours from the palette below where they fit.
Palette in use: ${ctx.palette.join(', ')}.

Parts, back to front (box = x y width height; a part's paths are listed by index, back to front, with their data when short):
${lines.join('\n')}

Expression groups (a state shows one option): ${ctx.groups.map((g) => `${g.name}: ${g.options.join(', ')}`).join('; ') || 'none'}.
Dynamic layers (key shapes a part blends into): ${Object.entries(ctx.keys || {}).map(([p, ks]) => `${p}: ${ks.join(', ')}`).join('; ') || 'none'}.

${history.length ? 'Earlier in this conversation:\n' + history.map((h) => `${h.role}: ${h.text}`).join('\n') + '\n\n' : ''}The user asks: ${message}

Answer with changes only:
- transforms: move (dx, dy), scale (scale_x, scale_y, 1 = same) and rotate parts, relative to where they are now.
- restyles: recolour (fill_from -> fill_to, applied to fills and outlines of that colour) or change outline width.
- shapes: redraw an existing part (new false, all its paths), or add a new part (new true) with a short camelCase name, the part it hangs on (parent), and for an expression option its group and option. A new option of an existing group (a frowning mouth) goes on the same parent as the group's other options and sits where they sit. For a NEW group (e.g. eyes: open / wink) give base_part (the existing part that is the default) and base_option.
- key_shapes: make a part a dynamic layer whose shape animations blend smoothly (not swap): for each key shape, the part's paths again in the same order with the same commands and number of points, only the points moved. A mouth that should lip sync gets ah (open), ee (wide), oo (small round), oh (round), m (closed, lips pressed) and f (lower lip tucked), each in the same paths as the mouth at rest; draw it so every shape is made of the same points (a closed outline of the lips, plus its inside if any), e.g. a mouth of 8 cubic segments in one path. Draw a new mouth in shapes and its key shapes here in the same answer when asked for a mouth that can talk or lip sync. Prefer key shapes to expression options when the user wants smooth movement, talking or lip sync. If the part's drawing uses commands you may not write (arcs, relative ones) or has too few points to bend, redraw it in shapes in the same answer (the same look, in M/L/C/Q/Z with enough points) and match the key shapes to that.
- splits: when things drawn together in one part should move apart (a brow and whiskers inside the head), move their paths (by index) into a new part, exactly as drawn: give the part, the path indices and a new name. Prefer this to redrawing when the user asks to separate or break out a piece. To split several pieces out, give one split per piece (a path goes to one new part only).
Paths: absolute M, L, C, Q and Z only, at most 200 points per path, inside the stage. Fill "none" for an open stroke.
If the request is unclear, change nothing and ask in "reply".`;
}

const HEX = /^#[0-9a-fA-F]{6}$|^#[0-9a-fA-F]{3}$/;
// Path data the assistant may use: absolute M L C Q Z, numbers near the stage.
function checkPath(d, stage) {
  const s = String(d || '').trim();
  if (!s || s.length > 20000) return 'empty or too long';
  if (/[^MLCQZ0-9eE.,\s+-]/.test(s)) return 'only absolute M, L, C, Q and Z are allowed';
  if (!/^M/.test(s)) return 'must start with M';
  const nums = s.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  if (nums.length > 1200) return 'too many points';
  if (nums.length % 2) return 'an odd number of coordinates';
  for (let i = 0; i < nums.length; i += 2) {
    const x = +nums[i], y = +nums[i + 1];
    if (!(x >= -0.25 * stage[0] && x <= 1.25 * stage[0] && y >= -0.25 * stage[1] && y <= 1.25 * stage[1])) return 'a point is far outside the stage';
  }
  return null;
}

// What the answer says was already changed in the files (agents that edit directly).
const changedOf = (raw) => (Array.isArray(raw && raw.changed) ? raw.changed : []).map((x) => String(x).slice(0, 200)).filter(Boolean).slice(0, 20);
// The answer -> {reply, transforms, restyles, shapes (checked), notes}
function partsNormalize(raw, ctx) {
  const notes = [];
  const have = new Set(ctx.parts.map((p) => p.name));
  const allNames = new Set(ctx.allParts);
  const transforms = [];
  for (const t of (raw.transforms || []).slice(0, 30)) {
    if (!have.has(t.part)) { notes.push(`no part "${t.part}" in this view; skipped`); continue; }
    transforms.push({ part: t.part, dx: num(t.dx, -ctx.stage[0] / 2, ctx.stage[0] / 2, 0), dy: num(t.dy, -ctx.stage[1] / 2, ctx.stage[1] / 2, 0), sx: num(t.scale_x, 0.2, 4, 1) || 1, sy: num(t.scale_y, 0.2, 4, 1) || 1, rot: num(t.rotate, -180, 180, 0) });
  }
  const restyles = [];
  for (const r of (raw.restyles || []).slice(0, 30)) {
    if (!have.has(r.part)) { notes.push(`no part "${r.part}" to restyle; skipped`); continue; }
    const to = HEX.test(r.fill_to || '') ? r.fill_to : '';
    const from = HEX.test(r.fill_from || '') ? r.fill_from : '';
    const w = num(r.stroke_width, 0, 40, 0);
    if (!to && !w) continue;
    restyles.push({ part: r.part, from, to, width: w });
  }
  const shapes = [];
  for (const s of (raw.shapes || []).slice(0, 8)) {
    const name = String(s.part || '');
    const isNew = !!s.new;
    if (isNew) {
      if (!/^[a-zA-Z][\w-]{0,30}$/.test(name) || allNames.has(name)) { notes.push(`new part "${name}": bad or taken name; skipped`); continue; }
      if (!allNames.has(s.parent)) { notes.push(`new part "${name}": no parent "${s.parent}"; skipped`); continue; }
    } else if (!have.has(name)) { notes.push(`no part "${name}" to redraw; skipped`); continue; }
    const paths = [];
    for (const p of (s.paths || []).slice(0, 24)) {
      const bad = checkPath(p.d, ctx.stage);
      if (bad) { notes.push(`${name}: a path skipped (${bad})`); continue; }
      const fill = p.fill === 'none' || HEX.test(p.fill || '') ? p.fill : 'none';
      const stroke = p.stroke === 'none' || HEX.test(p.stroke || '') ? p.stroke : 'none';
      if (fill === 'none' && stroke === 'none') { notes.push(`${name}: an invisible path skipped`); continue; }
      paths.push({ d: String(p.d).trim().replace(/\s+/g, ' '), fill, stroke, width: stroke === 'none' ? 0 : num(p.stroke_width, 0.5, 40, ctx.line) });
    }
    if (!paths.length) { notes.push(`${name}: no usable paths; skipped`); continue; }
    const group = /^\w+$/.test(s.group || '') ? s.group : '';
    const option = group && /^[\w-]+$/.test(s.option || '') ? s.option : '';
    const out = { part: name, new: isNew, parent: isNew ? s.parent : null, group: isNew ? group : '', option: isNew ? option : '', paths };
    if (isNew && group && !ctx.groups.some((g) => g.name === group)) {
      if (!have.has(s.base_part)) { notes.push(`new group "${group}" needs base_part (the existing look); skipped`); continue; }
      out.basePart = s.base_part; out.baseOption = /^[\w-]+$/.test(s.base_option || '') ? s.base_option : 'normal';
    }
    shapes.push(out);
  }
  const splits = [];
  const taken = new Set([...allNames, ...shapes.filter((x) => x.new).map((x) => x.part)]);
  const used = {}; // part -> path indices already split off
  for (const sp of (raw.splits || []).slice(0, 12)) {
    const p = ctx.parts.find((x) => x.name === sp.part);
    const name = String(sp.name || '');
    if (!p) { notes.push(`no part "${sp.part}" to split; skipped`); continue; }
    if (!/^[a-zA-Z][\w-]{0,30}$/.test(name) || taken.has(name)) { notes.push(`split of ${sp.part}: bad or taken name "${name}"; skipped`); continue; }
    if (shapes.some((x) => x.part === p.name)) { notes.push(`split of ${p.name}: it is also redrawn; skipped`); continue; }
    const n = (p.paths || []).length;
    const u = (used[p.name] = used[p.name] || new Set());
    const idx = [...new Set((sp.paths || []).map((v) => Math.round(+v)))].filter((v) => v >= 0 && v < n && !u.has(v)).sort((a, b) => a - b);
    if (!idx.length) { notes.push(`split of ${p.name} into ${name}: no usable path indices; skipped`); continue; }
    idx.forEach((v) => u.add(v));
    taken.add(name);
    splits.push({ part: p.name, paths: idx, name });
  }
  // Key shapes: paths like a shape's, checked; whether they match the drawing is checked on proposing.
  const keyShapes = [];
  const newParts = new Set(shapes.filter((x) => x.new).map((x) => x.part));
  for (const k of (raw.key_shapes || []).slice(0, 12)) {
    const part = String(k.part || ''), key = String(k.key || '');
    if (!have.has(part) && !newParts.has(part)) { notes.push(`key shape ${key} of "${part}": no such part in this view; skipped`); continue; }
    if (!/^[a-zA-Z][a-zA-Z0-9-]{0,20}$/.test(key)) { notes.push(`key shape "${key}" of ${part}: a name of letters, digits and -; skipped`); continue; }
    if (keyShapes.some((x) => x.part === part && x.key === key)) continue;
    const paths = [];
    for (const p of (k.paths || []).slice(0, 24)) {
      const bad = checkPath(p.d, ctx.stage);
      if (bad) { paths.length = 0; notes.push(`${part}'s key shape ${key}: a path is unusable (${bad}); skipped`); break; }
      const fill = p.fill === 'none' || HEX.test(p.fill || '') ? p.fill : 'none';
      const stroke = p.stroke === 'none' || HEX.test(p.stroke || '') ? p.stroke : 'none';
      paths.push({ d: String(p.d).trim().replace(/\s+/g, ' '), fill, stroke, width: stroke === 'none' ? 0 : num(p.stroke_width, 0.5, 40, ctx.line) });
    }
    if (paths.length) keyShapes.push({ part, key, paths });
  }
  return { reply: String(raw.reply || '').slice(0, 600), changed: changedOf(raw), transforms, restyles, shapes, keyShapes, splits, notes };
}

module.exports = { withUse, withEffort, effortNow, EFFORTS, settings, ask, animSchema, animPrompt, animNormalize, partsSchema, partsPrompt, partsNormalize, checkPath, DEFAULTS };
