// rigkit render --view / rigkit_render_frame view: a state played on another
// view without changing the character; an input that picks views is set instead.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/lib/render');
const C = require('../js/lib/config');
const cfg = C.load(path.join(__dirname, '..', 'rigkit.config.js'));
const by = (n) => cfg.characters.find((c) => c.name === n);

assert.deepStrictEqual(R.forView(cfg, by('mouse'), null, 'x.js'), { art: 'x.js', inputs: {} });
const scout = R.forView(cfg, by('scout'), 'up', 'scout.js');
assert.strictEqual(scout.art, 'scout.js');
assert.strictEqual(scout.inputs.facing, 1, 'scout picks views by facing: up is facing 1');
const m = R.forView(cfg, by('mouse'), 'side', 'mouse.js');
assert.ok(m.temp && fs.existsSync(m.art), 'a one-off art for the side view');
const art = require(m.art);
assert.ok(art.svg && art.meta.states.includes('idle'));
fs.rmSync(m.art);
assert.throws(() => R.forView(cfg, by('mouse'), 'back', 'mouse.js'), /no view "back"/);
console.log('render view: ok');
