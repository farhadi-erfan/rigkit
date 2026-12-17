// Agents working the studio's tasks are told to talk in the studio and to list
// direct file edits in "changed", which the Parts and Animate answers carry.
'use strict';
const assert = require('assert');
const AG = require('../js/lib/agent');
const A = require('../js/lib/assistant');
assert.ok(/in the studio/.test(AG.HARNESS) && /"changed"/.test(AG.HARNESS));
const mcp = require('fs').readFileSync(require.resolve('../js/lib/mcp'), 'utf8');
assert.strictEqual((mcp.match(/require\('\.\/agent'\)\.HARNESS/g) || []).length, 2, 'MCP instructions and rigkit_agent_tasks carry it');
for (const s of [A.animSchema(), A.partsSchema()]) assert.ok(s.required.includes('changed') && s.properties.changed);
assert.deepStrictEqual(A.partsNormalize({ reply: 'r', changed: ['redrew draw.py'], transforms: [], restyles: [], shapes: [], splits: [] }, { parts: [], groups: {}, stage: [700, 1000] }).changed, ['redrew draw.py']);
assert.deepStrictEqual(A.partsNormalize({ reply: 'r', transforms: [], restyles: [], shapes: [], splits: [] }, { parts: [], groups: {}, stage: [700, 1000] }).changed, []);
console.log('harness prompt: ok');
