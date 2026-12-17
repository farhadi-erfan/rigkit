// A project drops variables its config (or preset) defines: rigkit.project.json
// "inputs": {name: null}; the basic preset has no "holding".
'use strict';
const assert = require('assert');
const E = require('../js/lib/edits');
const P = require('../js/lib/project');
const biped = require('../js/presets/biped');
const setup = E.applyInputs({ inputs: biped.inputs }, { holding: null });
assert.deepStrictEqual(Object.keys(setup.inputs({})), ['lookX', 'lookY', 'dir']);
assert.doesNotThrow(() => P.validate({ inputs: { holding: null } }));
assert.throws(() => P.validate({ inputs: { holding: { type: 'boolean' } } }), /null/);
assert.throws(() => P.validate({ inputs: { 'not a name': null } }), /variable name/);
console.log('project variables: ok');
