// The Scenarios tab's assistant, server side: from a written script (scenes,
// narration, who does what), a proposed scenario made of the same operations
// the studio, CLI and MCP use. The prompt gives the scenario as it is, the
// project's characters with their animations and inputs, and the other
// scenarios (to place inside). The answer is a list of operations, applied
// here to a copy: nothing is saved until the user applies it in the studio.
// What the script needs and the project lacks (an animation, a prop) comes back
// as notes, with what was used instead.
'use strict';

function schema() {
  return {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One to three sentences to the user, in their language: what you laid out, or a question when the script is unclear (then changed is false).' },
      changed: { type: 'boolean', description: 'false when you only answer or ask (ops are then ignored)' },
      ops_json: { type: 'string', description: 'A JSON array of operations, applied in order to the scenario as it is now (see the prompt); "[]" if none.' },
      missing: { type: 'array', items: { type: 'string' }, description: 'What the script needs that the project does not have (an animation, a character, a prop, a sound), each with what you used instead; [] if nothing.' },
      beats: { type: 'array', items: { type: 'string' }, description: 'The timeline you made, one short line per beat: "0-2.5s: Pip walks in"; [] if not changed.' },
    },
    required: ['reply', 'changed', 'ops_json', 'missing', 'beats'],
    additionalProperties: false,
  };
}

function prompt({ scenario, characters, others, media = [] }, message, history = []) {
  const chars = characters.map((c) => `- ${c.name}: animations ${c.states.join(', ') || '(none yet)'}${Object.keys(c.inputs || {}).length ? `; inputs ${Object.entries(c.inputs).map(([k, v]) => `${k} (${Array.isArray(v.values) ? v.values.join('/') : v.type || 'number'})`).join(', ')}` : ''}`).join('\n');
  const now = JSON.stringify({ ...scenario, nested: undefined });
  return `You lay out a scenario in rigkit: several characters on one stage, on a timeline, like a video editor's sequence. The user gives you a script (scenes, narration, who does what); you turn it into operations on the scenario.

The stage is ${scenario.width}x${scenario.height} px at ${scenario.fps} fps. An actor's (x, y) is where its feet stand; y about ${Math.round(scenario.height * 0.85)} is the floor. x grows to the right.

The project's characters (use only these, and only their animations):
${chars || '(none: say so, and add nothing)'}
${others.length ? `\nOther scenarios you can place inside this one (nest-add): ${others.join(', ')}` : ''}
${media.length ? `\nPictures and sounds the project has (use these exact names as file or backdrop):\n${media.map((m) => `- ${m.ref}: ${m.kind}`).join('\n')}\n` : ''}
The scenario now (operations apply to it; to start over, remove what's there first):
${now}

Operations (JSON objects; times in seconds, rounded to 0.01):
- {"do":"set","values":{"duration":30,"title":"…","background":"#ffffff"}}
- {"do":"actor-add","character":"pip","id":"pip","x":400,"y":900,"width":300,"state":"idle"}   width: its size on the stage in px
- {"do":"actor-set","id":"pip","values":{"x":600,"flip":true,"scale":1.2}}
- {"do":"actor-rm","id":"pip"}
- {"do":"clip","actor":"pip","t":2.5,"state":"walk"}   it plays that animation from t until its next clip
- {"do":"key","target":"pip","prop":"x","t":2.5,"value":400,"ease":"inout"}   props: x, y, scale, rot, opacity, z, flip (true/false); an input's name keys the input. Two keys make a move: the value at each key, eased between (ease: linear, in, out, inout, back, hold)
- {"do":"key","target":"camera","prop":"zoom","t":10,"value":1.4}   camera: x, y (what it looks at), zoom, rot, shake
- {"do":"caption","t":1,"dur":2.5,"text":"…"}   narration or dialogue shown at the bottom
- {"do":"marker","t":12,"name":"punchline"}   a named beat
- {"do":"overlay-add","id":"title","values":{"text":"…","size":96,"color":"#000000","x":960,"y":200}}   words on the stage; {"values":{"fill":"#000000"},"screen":true} is a full-screen box (key its opacity to fade)
${media.some((m) => m.kind === 'picture') ? '- {"do":"overlay-add","id":"lamp","file":"../_library/lamp.png","values":{"width":300,"x":960,"y":540}}   one of the pictures; {"do":"set","values":{"backdrop":"../_library/night.png"}} puts one behind everything\n' : ''}${media.some((m) => m.kind === 'sound') ? '- {"do":"audio","file":"../_library/boom.mp3","t":4.2,"gain":1}   one of the sounds, from t\n' : ''}- {"do":"nest-add","scenario":"intro","t":0,"in":0,"out":3,"x":960,"y":540,"scale":1}   another scenario played inside this one

How to lay it out:
- Time it like the script would be read: narration at about 2.6 words a second, with a short pause between lines; give jokes and reactions room (a beat of silence before a punchline). Set the duration to fit.
- Put a caption for each narration or dialogue line, a marker at each scene or beat, and a clip whenever a character's acting changes. Characters walk (a walk clip plus x keys) rather than jump.
- Keep characters on the floor and inside the frame unless the script says otherwise; face them toward each other (flip) when they talk.
- Use the camera sparingly: a push-in (zoom) for emphasis, a little shake for an impact.
- When the script needs an animation, character or prop the project doesn't have, use the closest one there is and list it in missing ("a nod: used idle; add a nod animation"). Never invent animation or character names.
- If the script is unclear, ask in reply with changed false.
${history.length ? `\nThe conversation so far:\n${history.map((m) => `${m.role}: ${m.text}`).join('\n')}\n` : ''}
The user: ${message}`;
}

// The answer, applied to a copy of the scenario. -> {reply, scenario|null, beats, missing, errors, applied}
function normalize(answer, s, { apply, normalize: norm }) {
  const out = { reply: String(answer.reply || ''), scenario: null, beats: answer.beats || [], missing: answer.missing || [], errors: [], applied: 0 };
  if (!answer.changed) return out;
  let ops = [];
  try { ops = JSON.parse(answer.ops_json || '[]'); } catch (e) { out.errors.push(`the operations weren't readable: ${e.message}`); return out; }
  if (!Array.isArray(ops)) { out.errors.push('the operations weren\u2019t a list'); return out; }
  let x = JSON.parse(JSON.stringify(s));
  for (const op of ops) {
    try { x = apply(x, op); out.applied++; } catch (e) { out.errors.push(`${op && op.do}: ${e.message}`); }
  }
  out.scenario = norm(x, s.name);
  return out;
}

module.exports = { schema, prompt, normalize };
