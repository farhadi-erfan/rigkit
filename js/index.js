// rigkit's Node API: what `rigkit build` uses, for build scripts of your own.
'use strict';
module.exports = {
  ...require('./lib/motion'), // swing, keys, repeat, pair, stride, merge
  config: require('./lib/config'),
  rive: require('./lib/rive'), // scene(rig, setup, ch) -> {rml, frame}; build(...); status() -> signed in?
  svg: require('./lib/svg'), // build(rig, setup, ch, frame) -> {svg, css, meta}
  states: require('./lib/states'),
  behavior: require('./runtime/behavior'), // behavior(doc, {actions, actors, vars}) -> runner; .validate(doc, ctx)
  behaviors: require('./lib/behavior'), // the project's behavior files: files(cfg), checkAll(cfg), spec(cfg)
  stamp: require('./lib/stamp'), // check(cfg) -> [{name, riv, problem}]: is every .riv up to date?
};
