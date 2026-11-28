// rigkit's Node API: what `rigkit build` uses, for build scripts of your own.
'use strict';
module.exports = {
  ...require('./lib/motion'), // swing, keys, repeat, pair, stride, merge
  config: require('./lib/config'),
  rive: require('./lib/rive'), // scene(rig, setup, ch) -> {rml, frame}; build(...)
  svg: require('./lib/svg'), // build(rig, setup, ch, frame) -> {svg, css, meta}
  states: require('./lib/states'),
};
