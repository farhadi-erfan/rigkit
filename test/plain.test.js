// Studio messages in plain words (plain.js): no file names, paths or commands.
'use strict';
const assert = require('assert');
const { plain, deep } = require('../js/lib/plain');

const cases = {
  'not built: run rigkit build': 'not built: press Build',
  "cat isn't built: rigkit build cat": "cat isn't built: press Build",
  'arm: no such part in parts/ any more (draw.py changed?); its edit is kept but not shown': 'arm: no such part in the parts any more; its edit is kept but not shown',
  'edits/parts.json: "x" has no shapes (edits/parts/x.svg); skipped': '"x" has no shapes; skipped',
  'cat has no parts/layout.json: run draw.py --parts (rigkit draw)': 'cat has no parts: press From drawing in the Build tab',
  'no image provider is ready: set OPENAI_API_KEY or GEMINI_API_KEY in the project’s .env': 'no image provider is ready: add an OpenAI or Gemini key in the Project tab',
  'no rigkit.config.js in this folder: the Rig joints and Animate tabs need one (rigkit init makes it)': "this folder isn't a rigkit project: the Rig joints and Animate tabs need one",
  'updated pivots.json, poses.json, labels.json': 'updated joints, animations, layer names',
  'not a zip or .golzar file': 'not a zip or character package',
};
for (const [a, b] of Object.entries(cases)) assert.strictEqual(plain(a), b, a);
// Only message fields change: a path or command elsewhere stays.
const o = deep({ file: 'edits/poses.json', connect: 'npx rigkit mcp .', warnings: ['rig.json is old'], rows: [{ problem: 'run rigkit build', what: 'art' }] });
assert.strictEqual(o.file, 'edits/poses.json');
assert.strictEqual(o.connect, 'npx rigkit mcp .');
assert.deepStrictEqual(o.warnings, ['the rig is old']);
assert.strictEqual(o.rows[0].problem, 'press Build');
console.log('plain: ok');
