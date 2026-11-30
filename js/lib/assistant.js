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
async function ask(set, prompt, schema, name = 'rigkit_change') {
  if (set.kind === 'command') {
    const { spawnSync } = require('child_process');
    const f = path.join(os.tmpdir(), `rigkit-chat-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(f, JSON.stringify({ prompt, schema }));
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
      model: set.model, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      text: { format: { type: 'json_schema', name, schema, strict: true } },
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
    model: set.model, input: [{ type: 'text', text: prompt }], response_format: { type: 'text', mime_type: 'application/json', schema },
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
function animSchema() {
  const key = { type: 'object', properties: { t: { type: 'number' }, v: { type: 'number' }, ease: { type: 'string', enum: EASES } }, required: ['t', 'v', 'ease'], additionalProperties: false };
  const channel = { type: 'object', properties: { part: { type: 'string' }, channel: { type: 'string', enum: CHANNELS }, keys: { type: 'array', items: key } }, required: ['part', 'channel', 'keys'], additionalProperties: false };
  const held = { type: 'object', properties: { part: { type: 'string' }, channel: { type: 'string', enum: CHANNELS }, value: { type: 'number' } }, required: ['part', 'channel', 'value'], additionalProperties: false };
  return {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two sentences to the user: what you changed and why, or a question if the request is unclear.' },
      states: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            existing: { type: 'boolean', description: 'true to change an existing state (only the channels you give are replaced), false to make a new one' },
            view: { type: 'string', description: 'for a new state: the view it shows ("" if the character picks views by an input)' },
            mouth: { type: 'string', description: 'mouth option for the state, or "" to leave it' },
            frames: { type: 'integer', description: 'length at 60 frames a second; 0 keeps the existing length' },
            loop: { type: 'boolean' },
            channels: { type: 'array', items: channel },
          },
          required: ['name', 'existing', 'view', 'mouth', 'frames', 'loop', 'channels'],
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
    required: ['reply', 'states', 'inputs'],
    additionalProperties: false,
  };
}

function animPrompt(ctx, message, history) {
  const parts = Object.entries(ctx.tree).map(([view, list]) => `${view} view:\n` + list.map((p) => `  ${'  '.repeat(Math.max(0, p.depth - 1))}${p.name} (pivot ${p.pivot.map((v) => v.toFixed(1)).join(', ')})`).join('\n')).join('\n');
  const st = ctx.state;
  return `You edit animations for "${ctx.name}", a 2D vector character animated by rigkit. Its box is ${ctx.box[0]} x ${ctx.box[1]} rig units (y down; the character's place is its ${ctx.anchor === 'center' ? 'centre' : 'feet, at the bottom'}).

Parts (a tree; each turns about its pivot, in rig units; children move with their parent):
${parts}

Channels: rot (degrees, positive = clockwise), x and y (offset from rest in rig units; negative y is up), sx and sy (scale, 1 = rest), opacity (0..1). A channel is keys {t, v, ease} with t from 0 to 1 over the state (60 frames a second); ease shapes the segment that starts at the key (inout, in, out, linear, hold). Parts you don't give stay as they are.

States (in order): ${ctx.states.map((s) => `${s.name}${s.view ? ` [${s.view}]` : ''} ${s.frames}f${s.loop ? ' loop' : ''}`).join(', ')}.
${ctx.switches.length ? `Expression groups a state can pick: ${ctx.switches.map((s) => `${s.name}: ${s.options.join(', ')}`).join('; ')}.\n` : ''}Inputs: ${ctx.inputs.map((i) => `${i.name} (${i.kind}${i.kind === 'blend' ? ` ${i.from}..${i.to}` : ''})`).join(', ') || 'none'}.

The state the user is looking at: "${st.name}" (${st.frames} frames, ${st.loop ? 'loops' : 'plays once'}${st.view ? `, ${st.view} view` : ''}). Its channels now:
${JSON.stringify(st.parts)}

${history.length ? 'Earlier in this conversation:\n' + history.map((h) => `${h.role}: ${h.text}`).join('\n') + '\n\n' : ''}The user asks: ${message}

Answer with the changes only: for the state being edited, "existing": true and just the channels that change (give whole key lists); for a new state, "existing": false with a short lowercase name and every channel it needs, its view, frames (20-120 for an action) and loop. Keep motion readable and cartoony (anticipation, overshoot, settle), within the joints' natural range, and keep the first and last keys equal for a looping state. Add an input only if asked. Use only the part names listed. If the request is unclear, change nothing and ask in "reply".`;
}

const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

// The answer -> {reply, poses: {state: {frames?, loop?, view?, switches?, parts}}, inputs: {name: def}, notes}
function animNormalize(raw, ctx) {
  const notes = [];
  const allParts = new Set(Object.values(ctx.tree).flat().map((p) => p.name));
  const big = Math.max(ctx.box[0], ctx.box[1]);
  const LIMITS = { rot: [-400, 400], x: [-big, big], y: [-big, big], sx: [0.05, 4], sy: [0.05, 4], opacity: [0, 1] };
  const rest = (ch) => (ch === 'sx' || ch === 'sy' || ch === 'opacity' ? 1 : 0);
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
      if (!CHANNELS.includes(c.channel)) continue;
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
    const mouth = ctx.switches.find((s) => s.name === 'mouth');
    if (st.mouth && mouth && mouth.options.includes(st.mouth)) e.switches = { mouth: st.mouth };
    poses[name] = e;
  }
  const inputs = {};
  const pose = (list) => {
    const out = {};
    for (const c of list || []) {
      if (!allParts.has(c.part) || !CHANNELS.includes(c.channel)) continue;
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
  return { reply: String(raw.reply || '').slice(0, 600), poses, inputs, notes };
}

module.exports = { settings, ask, animSchema, animPrompt, animNormalize, DEFAULTS };
