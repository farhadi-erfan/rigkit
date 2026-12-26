// A multi-character example: a 43-second animated commercial. Two casts
// (the Beans and the everyday objects) share one rig and one pose table, so
// every acting state plays on all seven characters; three props have states too.
// Build from this folder:  node ../../bin/rigkit.js build
const bean = require('./anim/bean');
const props = require('./anim/props');

module.exports = {
  ...bean,
  characters: [
    // lid: rig units for a full blink (eye height * 0.2); look: pupil travel.
    { rig: 'characters/guy/guy.rig.json', artboard: 'Guy', ...bean, options: { leg: 22.4, lid: 24, look: 5 } },
    { rig: 'characters/pro/pro.rig.json', artboard: 'Pro', ...bean, options: { leg: 31.2, lid: 13.6, look: 3 } },
    { rig: 'characters/ang/ang.rig.json', artboard: 'Ang', ...bean, options: { leg: 11.2, lid: 13.6, look: 3 } },
    { rig: 'props/billboard/billboard.rig.json', artboard: 'Billboard', ...props.billboard },
    { rig: 'props/spot/spot.rig.json', artboard: 'Spot', ...props.spot },
    { rig: 'props/cannon/cannon.rig.json', artboard: 'Cannon', ...props.cannon },
    { rig: 'props/card/card.rig.json', artboard: 'Card', ...props.card },
    // The everyday-object cast: same part names, same acting.
    { rig: 'characters/ball/ball.rig.json', artboard: 'Ball', ...bean, options: { leg: 19.2, lid: 13.6, look: 4 } },
    { rig: 'characters/ruler/ruler.rig.json', artboard: 'Ruler', ...bean, options: { leg: 30, lid: 11.6, look: 2.5 } },
    { rig: 'characters/match/match.rig.json', artboard: 'Match', ...bean, options: { leg: 10, lid: 8.8, look: 2 } },
    { rig: 'characters/straw/straw.rig.json', artboard: 'Straw', ...bean, options: { leg: 22.4, lid: 10.8, look: 2 } },
  ],
  out: 'build',
};
