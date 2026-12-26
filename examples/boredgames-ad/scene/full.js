// The full ad, shots 1-10. Timing comes from timeline-full.js (narration
// lines and named cues); this file says who does what at each cue.
//
//   01 opening .......... the ball slumps on the floor, scrolling
//   02 friends_enter .... the match and the ruler peek in and nod
//   03 offer_solution ... hope! the phone goes flying, everyone runs off
//   04 crew_preparation . billboard, cannon, spotlight and boom roll in
//   05 dramatic_buildup . lights, nodding as hard as physically possible
//   06 punchline ........ music cuts, faces fall, the narrator laughs alone
//   07 awkward_silence .. nothing moves; one confetto; an eye twitches
//   08 anger_buildup .... sleeves, knuckles, stomp, charge, two punches
//   09 aftermath ........ the camera on the floor; the ruler does the reveal
//   10 final_punch ...... "just kidding!" - one more punch, cut to black
'use strict';
(function (g) {
  const T = g.TIMELINE, C = T.cues;
  const K = 0.75; // screen px per stage px (every rig shares one scale)
  const BEANS = new URLSearchParams(location.search).get('cast') === 'beans';
  const ART = BEANS ? { guy: 'guy', pro: 'pro', ang: 'ang', int: 'pro' } : { guy: 'ball', pro: 'ruler', ang: 'match', int: 'straw' };
  const SIZE = BEANS ? { guy: 1, ang: 1, int: 0.8 } : { guy: 1.18, ang: 1.25, int: 0.82 };

  // Final positions of the set (world px). The frame is square, 1080 x 1080; at the
  // wide shot (zoom 0.8) it shows x 310-1660, y -140-1210.
  // The screen on the studio wall (inside its frame, world px) and the zoom at
  // which it fills the frame's width.
  const MON = { x: 1547.7, y: 225.3, w: 209.6, h: 76.1 };
  MON.zoom = 1080 / MON.w;
  const X = { spot: 440, bill: 1270, rope: 1530, cannon: 690, ang: 560, guy: 900, int: 1110, away: 1650 };

  // ---- who is on stage ----------------------------------------------------------
  const actors = {
    spot: { art: 'spot', width: 600 * K, x: X.spot, y: -700, scale: 0.8, sx: -1, z: 1, state: 'off' },
    billboard: { art: 'billboard', width: 1200 * K, x: 2600, y: 905, scale: 0.78, z: 2, state: 'still' },
    int: { art: ART.int, width: 700 * K, x: 2400, y: 935, scale: SIZE.int, sx: -1, z: 3, state: 'boomHold', inputs: { lookX: 70 } },
    pro: { art: ART.pro, width: 700 * K, x: 1700, y: 925, scale: 0.85, sx: -1, z: 4, state: 'peek' },
    cannon: { art: 'cannon', width: 600 * K, x: -400, y: 1000, scale: 0.95, z: 8, state: 'idle' },
    ang: { art: ART.ang, width: 700 * K, x: 180, y: 1010, scale: SIZE.ang, z: 9, state: 'peek', inputs: { lookX: 85 } },
    guy: { art: ART.guy, width: 700 * K, x: X.guy, y: 1012, scale: SIZE.guy, z: 10, state: 'sitScroll', inputs: { lookY: 50 } },
  };

  // ---- state changes --------------------------------------------------------------
  const ev = [];
  const st = (t, actor, state) => ev.push({ t, actor, state });
  const inp = (t, actor, input, value) => ev.push({ t, actor, input, value });

  // 01 Caught scrolling. Eyes lead, then the head; phone; lens; shy smile, two nods.
  st(C.look_up, 'guy', 'lookUp');
  st(C.embarrassed_nod, 'guy', 'sitShy');
  // 02 Friends peek in, look at him, look at us, nod (each at his own speed).
  inp(C.friends_enter + 0.9, 'ang', 'lookX', 50);
  inp(C.friends_enter + 1.1, 'pro', 'lookX', 50);
  st(C.second_question + 0.2, 'guy', 'sitNod');
  st(C.collective_nod, 'ang', 'peekNod');
  st(C.collective_nod + 0.3, 'pro', 'peekScroll');
  inp(C.collective_nod + 0.6, 'guy', 'lookX', 20); inp(C.collective_nod + 1.0, 'guy', 'lookX', 80); inp(C.collective_nod + 1.4, 'guy', 'lookX', 50);
  // 03 Hope. The phone goes over his shoulder; the friends realise it's their cue.
  st(C.offer_solution + 0.7, 'guy', 'realize');
  inp(C.offer_solution + 0.9, 'ang', 'lookX', 85);   // they look at him, at each other: it's their cue
  inp(C.offer_solution + 1.2, 'pro', 'lookX', 85);
  inp(C.throw_phone - 0.5, 'ang', 'lookX', 100); inp(C.throw_phone - 0.45, 'pro', 'lookX', 100);
  st(C.throw_phone, 'guy', 'throwPhone');
  st(C.crew_exit, 'ang', 'hustle');
  st(C.crew_exit + 0.1, 'pro', 'hustle');
  st(C.stand_up, 'guy', 'standUp');
  st(C.stand_up + 0.55, 'guy', 'nodHope');
  // 04 The crew rush the set in.
  st(C.crew_preparation, 'pro', 'push');
  st(C.crew_preparation, 'billboard', 'roll');
  st(C.wheel_stuck, 'billboard', 'stuck');
  st(C.wheel_stuck + 0.45, 'billboard', 'roll');
  st(C.crew_in_place - 0.1, 'billboard', 'still');
  st(C.crew_in_place - 0.05, 'pro', 'readyRope');
  st(C.crew_preparation + 0.3, 'cannon', 'roll');
  st(C.crew_preparation + 0.3, 'ang', 'hustle');
  st(C.crew_in_place - 0.9, 'cannon', 'idle');
  st(C.crew_in_place - 0.9, 'ang', 'ready');
  st(C.early_cheer, 'ang', 'cheer');            // celebrating too early...
  st(C.early_cheer + 0.55, 'pro', 'shush');     // ...and silently told to wait
  st(C.early_cheer + 0.95, 'ang', 'ready');
  st(C.early_cheer + 1.0, 'pro', 'readyRope');
  st(C.crew_preparation + 0.9, 'int', 'boomHold');
  inp(C.crew_preparation + 0.6, 'guy', 'lookX', 25); inp(C.crew_preparation + 1.4, 'guy', 'lookX', 80); inp(C.crew_preparation + 2.4, 'guy', 'lookX', 50);
  inp(C.boom_bonk + 0.15, 'guy', 'lookY', 20); inp(C.boom_bonk + 0.9, 'guy', 'lookY', 50);
  inp(C.boom_bonk + 0.2, 'int', 'lookX', 50);
  // The spotlight comes on pointing at the ceiling, then swings into place.
  st(C.lights_on, 'spot', 'wrong');
  st(C.lights_on + 0.45, 'spot', 'swing');
  // 05 Build-up: everyone nods harder; the intern is always a beat late.
  st(C.dramatic_buildup, 'guy', 'nodBig');
  st(C.dramatic_buildup + 0.3, 'cannon', 'armed');
  st(C.dramatic_buildup + 0.5, 'int', 'boomNod');
  st(C.extreme_nodding, 'guy', 'nodSpring');
  st(C.extreme_nodding + 0.25, 'ang', 'nodBig');
  st(C.extreme_nodding + 0.5, 'pro', 'nodBig');
  st(C.peak, 'guy', 'peak');
  st(C.peak + 0.06, 'ang', 'peak');
  st(C.peak + 0.12, 'pro', 'peak');
  // 06 The pun lands: the music stops, faces fall one at a time.
  st(C.punchline, 'guy', 'settle');
  st(C.punchline + 0.05, 'cannon', 'idle');
  st(C.faces_fall, 'guy', 'poker');
  st(C.faces_fall + 0.35, 'pro', 'poker');
  st(C.faces_fall + 0.75, 'ang', 'poker');
  st(C.faces_fall + 1.5, 'int', 'boomPoker');   // nodding a little too long
  // 07 Silence.
  st(C.slow_blink, 'pro', 'pokerBlink');
  st(C.eye_twitch, 'ang', 'twitch');
  // 08 Breakdown: trigger down, a breath, sleeves, knuckles, a stomp, the charge.
  const A = C.anger_buildup;
  st(A, 'ang', 'putDown');
  st(A + 0.8, 'ang', 'sleeves');
  st(A + 1.9, 'ang', 'knuckles');
  st(A + 1.95, 'guy', 'flinch');
  inp(A + 1.95, 'guy', 'lookX', 10);
  st(A + 2.1, 'int', 'walk');                   // quietly leaving
  st(A + 2.3, 'pro', 'stepAway');
  st(A + 2.6, 'ang', 'stomp');
  st(C.camera_charge, 'ang', 'charge');
  st(C.first_impact - 0.14, 'ang', 'punch');
  st(C.first_impact + 0.25, 'ang', 'charge');
  st(C.second_impact - 0.14, 'ang', 'punch');
  // 09 Someone has to finish the ad.
  const F = C.aftermath;
  st(F, 'pro', 'poker'); inp(F, 'pro', 'lookX', 85);          // toward the chaos
  inp(F + 0.9, 'pro', 'lookX', 50);                            // at the lens
  st(F + 0.5, 'guy', 'poker'); inp(F + 0.5, 'guy', 'lookX', 50);
  st(F + 1.2, 'pro', 'sigh');
  st(F + 2.1, 'pro', 'walk');
  st(C.product_reveal - 0.35, 'pro', 'pull');
  st(C.product_reveal, 'billboard', 'reveal');
  inp(C.product_reveal + 0.2, 'guy', 'lookX', 85);
  st(C.product_reveal + 0.2, 'spot', 'flicker');
  st(C.product_reveal + 0.75, 'pro', 'presentForced'); inp(C.product_reveal + 0.75, 'pro', 'lookX', 50);
  st(C.product_reveal + 0.95, 'cannon', 'puff');
  inp(C.product_reveal + 1.6, 'guy', 'lookX', 50);

  // ---- movement (keys: [time, value, ease of the segment that starts there]) -------
  const P = C.crew_preparation, B = { a: C.wheel_stuck, b: C.wheel_stuck + 0.45 };
  const tracks = {
    guy: { sy: [[C.boom_bonk - 0.02, 1, 'out'], [C.boom_bonk + 0.04, 0.86, 'out'], [C.boom_bonk + 0.25, 1.04, 'inout'], [C.boom_bonk + 0.4, 1]] },
    billboard: { x: [[P, 2600, 'out'], [B.a, 1700, 'hold'], [B.b, 1700, 'out'], [C.crew_in_place - 0.1, X.bill]],
      // its curtain cord would cross the wall screen in the last close-up
      opacity: [[0, 1, 'hold'], [C.site_on - 0.2, 0, 'hold']] },
    pro: {
      x: [[C.friends_enter + 0.1, 1480, 'out'], [C.friends_enter + 0.6, 1270, 'hold'], [C.crew_exit + 0.1, 1270, 'in'], [C.crew_exit + 0.6, 2000, 'hold'],
          [P, 2600 + 330, 'out'], [B.a, 1700 + 330, 'hold'], [B.b, 1700 + 330, 'out'], [C.crew_in_place - 0.1, X.bill + 330, 'inout'],
          [C.crew_in_place + 0.25, X.rope], [A + 2.3, X.rope, 'inout'], [A + 3.9, X.away, 'hold'],
          [F + 2.1, X.away, 'inout'], [C.product_reveal - 0.4, X.rope]],
      sx: [[0, -1, 'hold'], [C.crew_exit + 0.1, 1, 'hold'], [P, -1]],
    },
    cannon: { x: [[P + 0.3, -400, 'out'], [C.crew_in_place - 0.9, X.cannon]] },
    ang: {
      x: [[C.friends_enter, 330, 'out'], [C.friends_enter + 0.45, 545, 'hold'], [C.crew_exit, 545, 'in'], [C.crew_exit + 0.45, 0, 'hold'],
          [P + 0.3, -560, 'out'], [C.crew_in_place - 0.9, X.ang, 'hold'],
          [A + 2.6, X.ang, 'linear'], [C.camera_charge, X.ang + 110, 'in'], [C.first_impact, 985]],
      y: [[A + 2.6, 1010, 'linear'], [C.camera_charge, 1060, 'in'], [C.first_impact, 1620, 'hold'], [C.camera_fall, 1620, 'out'], [C.camera_fall + 0.3, 1560]],
      scale: [[A + 2.6, SIZE.ang, 'linear'], [C.camera_charge, SIZE.ang * 1.3, 'in'], [C.first_impact - 0.02, 3.6, 'out'], [C.first_impact + 0.05, 4.4, 'out'],
              [C.first_impact + 0.4, 4.1, 'inout'], [C.second_impact - 0.02, 4.2, 'out'], [C.second_impact + 0.05, 4.8, 'out'], [C.camera_fall + 0.4, 4.4]],
      sx: [[0, 1, 'hold'], [C.crew_exit, -1, 'hold'], [P + 0.3, 1]],
      z: [[0, 9, 'hold'], [C.camera_charge, 30]],
      opacity: [[0, 1, 'hold'], [C.camera_fall + 0.3, 0]],   // off attacking the narrator
    },
    // The intern walks in under the boom, then sneaks off when the violence starts.
    int: {
      x: [[P + 0.9, 2400, 'out'], [P + 2.3, X.int, 'hold'], [A + 2.1, X.int, 'linear'], [A + 4.5, 2400]],
      sx: [[0, -1, 'hold'], [A + 2.1, 1]],
    },
    // The spotlight is lowered from the rafters and bounces.
    spot: { y: [[P + 1.3, -700, 'in'], [P + 1.65, 905, 'out'], [P + 1.75, 880, 'in'], [P + 1.85, 905]] },
    // The boom mic (drawn in fx): where it hangs, and the bonk.
    mic: {
      y: [[P + 0.9, 360, 'hold'], [C.boom_bonk - 0.2, 360, 'in'], [C.boom_bonk, 640, 'out'], [C.boom_bonk + 0.35, 380, 'inout'], [C.boom_bonk + 0.6, 360, 'hold'],
          [C.awkward_silence + 0.6, 360, 'inout'], [C.awkward_silence + 4, 400, 'hold'], [A + 2.1, 400, 'in'], [A + 2.6, 250]],
    },
    camera: {
      // Medium shot on the ball; widen as the crew arrives; push in for the build-up;
      // dead still in the silence; the fall; a tilted view of the floor.
      zoom: [[0, 1.25, 'hold'], [P, 1.25, 'inout'], [C.crew_in_place + 0.3, 0.8, 'hold'], [C.dramatic_buildup, 0.8, 'inout'], [C.peak, 0.85, 'hold'],
             [C.camera_fall, 0.85, 'out'], [C.camera_fall + 0.35, 1.05, 'hold'], [C.product_reveal + 0.3, 1.05, 'inout'], [C.product_reveal + 1.6, 1.45, 'hold'],
             [C.monitor_zoom, 1.45, 'inout'], [C.site_on - 0.1, MON.zoom, 'hold'], [C.site_open, MON.zoom, 'in'], [C.site_open + 0.35, MON.zoom * 1.8]],
      x: [[0, 900, 'hold'], [P, 900, 'inout'], [C.crew_in_place + 0.3, 985, 'hold'], [C.camera_fall, 985, 'out'], [C.camera_fall + 0.35, 1130, 'hold'],
          [C.product_reveal + 0.3, 1130, 'inout'], [C.product_reveal + 1.6, 1290, 'hold'], [C.monitor_zoom, 1290, 'inout'], [C.site_on - 0.1, MON.x]],
      y: [[0, 720, 'hold'], [P, 720, 'inout'], [C.crew_in_place + 0.3, 535, 'hold'], [C.dramatic_buildup, 535, 'inout'], [C.peak, 590, 'hold'],
          [C.camera_fall, 590, 'out'], [C.camera_fall + 0.35, 470, 'out'], [C.camera_fall + 0.55, 500, 'hold'], [C.product_reveal + 0.3, 500, 'inout'], [C.product_reveal + 1.6, 580, 'hold'], [C.monitor_zoom, 580, 'inout'], [C.site_on - 0.1, MON.y]],
      rot: [[0, 0, 'hold'], [C.camera_fall, 0, 'out'], [C.camera_fall + 0.3, -17, 'out'], [C.camera_fall + 0.45, -12, 'inout'], [C.camera_fall + 0.6, -13, 'hold'], [C.product_reveal + 0.3, -13, 'inout'], [C.product_reveal + 1.6, -9, 'hold'], [C.monitor_zoom, -9, 'inout'], [C.site_on - 0.1, 0]],
      shake: [[0, 0, 'hold'], [C.camera_charge, 0, 'in'], [C.first_impact - 0.05, 3, 'hold'], [C.first_impact, 26, 'out'], [C.first_impact + 0.5, 3, 'hold'],
              [C.second_impact, 30, 'out'], [C.camera_fall + 0.3, 6, 'out'], [C.camera_fall + 0.9, 1.2, 'out'], [C.camera_fall + 2.5, 0.4, 'hold'],
              [C.final_punch, 9, 'out'], [C.final_punch + 0.4, 1, 'out'], [C.site_on - 0.1, 0]],
    },
  };

  // ---- sound cues ------------------------------------------------------------------
  const sound = [];
  const sfx = (t, name, opts) => sound.push({ t, name, opts });
  const squeaks = (a, b, every, pitch0, pitch1, vol = 0.1) => {
    for (let t = a, i = 0; t < b; t += every, i++) sfx(t, i % 2 ? 'squeakDown' : 'squeak', { pitch: pitch0 + (pitch1 - pitch0) * (t - a) / (b - a), vol });
  };
  // 01 scrolling, and bits of imaginary videos (they stop when the narrator speaks)
  for (let t = 0.1, i = 0; t < C.look_up; t += 0.4, i++) sfx(t, 'scroll');
  sfx(0.05, 'clip', { seed: 3 }); sfx(0.85, 'clip', { seed: 7 }); sfx(1.6, 'clip', { seed: 11 });
  sfx(C.embarrassed_nod + 0.53, 'squeak', { pitch: 0.6, vol: 0.04 }); sfx(C.embarrassed_nod + 0.8, 'squeak', { pitch: 0.6, vol: 0.04 });
  // 02
  sfx(C.friends_enter, 'steps', { n: 2, every: 0.12 }); sfx(C.friends_enter + 0.1, 'steps', { n: 2, every: 0.14 });
  squeaks(C.second_question + 0.2, C.offer_solution, 34 / 60, 0.65, 0.7, 0.04);
  for (let t = C.collective_nod + 0.3; t < C.offer_solution; t += 52 / 60) sfx(t + 0.2, 'scroll');
  // 03
  sfx(C.offer_solution + 0.7, 'boing');
  sfx(C.throw_phone + 0.25, 'whoosh'); sfx(C.throw_phone + 1.0, 'crash');
  sfx(C.crew_exit, 'steps', { n: 5, every: 0.08 });
  sfx(C.stand_up + 0.1, 'boing');
  sound.push({ t: C.music_in, music: 'play', span: C.peak - C.music_in, peakAt: C.peak - C.music_in });
  // 04
  sfx(P, 'wheel'); sfx(P + 0.65, 'wheel'); sfx(C.wheel_stuck, 'jam'); sfx(B.b, 'wheel');
  sfx(P + 0.3, 'steps', { n: 10, every: 0.13 }); sfx(P + 0.4, 'rumble', { dur: 1.4 });
  sfx(P + 1.0, 'steps', { n: 8, every: 0.17 });
  sfx(P + 1.65, 'clatter'); sfx(C.crew_in_place - 0.9, 'clatter'); sfx(C.crew_in_place - 0.1, 'tick');
  sfx(C.boom_bonk, 'bonk');
  squeaks(C.stand_up + 0.55, C.dramatic_buildup, 40 / 60, 0.7, 0.8, 0.05);
  // 05
  sfx(C.lights_on, 'click'); sfx(C.lights_on + 0.02, 'hum'); sfx(C.lights_on + 0.45, 'whoosh');
  squeaks(C.dramatic_buildup, C.extreme_nodding, 26 / 60, 0.85, 1.05, 0.08);
  squeaks(C.extreme_nodding, C.peak, 14 / 60, 1.05, 1.6, 0.11);
  squeaks(C.extreme_nodding + 0.25, C.peak, 26 / 60, 1.4, 1.7, 0.05);
  sfx(C.peak, 'boing');
  // 06-07: the music stops dead; almost nothing
  sound.push({ t: C.punchline, music: 'cut' });
  sfx(C.punchline + 0.05, 'squeak', { pitch: 0.9, vol: 0.05 });
  sfx(C.confetti_drop + 2.3, 'tick');
  sfx(C.eye_twitch + 0.3, 'twitch'); sfx(C.eye_twitch + 0.82, 'twitch'); sfx(C.eye_twitch + 0.92, 'twitch'); sfx(C.eye_twitch + 1.8, 'twitch');
  // 08
  sfx(A + 0.2, 'tick');
  sfx(A + 1.9 + 0.2, 'crack');
  sfx(A + 2.1, 'steps', { n: 6, every: 0.33 });
  sfx(A + 2.6, 'thud', { vol: 0.2 }); sfx(A + 3.1, 'thud', { vol: 0.25 }); sfx(A + 3.6, 'thud', { vol: 0.3 });
  sfx(C.camera_charge, 'gibber', { dur: 0.35 }); sfx(C.camera_charge + 0.35, 'bleep', { dur: 0.25 }); sfx(C.camera_charge + 0.6, 'gibber', { dur: 0.2 });
  sfx(C.camera_charge + 0.8, 'bleep', { dur: 0.18 }); sfx(C.camera_charge + 0.98, 'bleep', { dur: 0.08 });
  sfx(C.first_impact - 0.12, 'whoosh'); sfx(C.first_impact, 'punch'); sfx(C.first_impact + 0.02, 'distort');
  sfx(C.first_impact + 0.25, 'gibber', { dur: 0.15 }); sfx(C.first_impact + 0.4, 'bleep', { dur: 0.12 });
  sfx(C.second_impact - 0.12, 'whoosh'); sfx(C.second_impact, 'punch'); sfx(C.camera_fall + 0.25, 'clatter'); sfx(C.camera_fall + 0.6, 'tick');
  // 09 the fight goes on off screen, quieter; then the reveal
  for (let t = C.camera_fall + 1.0, i = 0; t < C.product_reveal - 0.6; t += 0.55 + (i % 3) * 0.12, i++) {
    sfx(t, 'thud', { vol: 0.18 + (i % 2) * 0.08 });
    if (i % 2) sfx(t + 0.15, 'bleep', { dur: 0.1 + (i % 3) * 0.05 }); else sfx(t + 0.12, 'gibber', { dur: 0.18 });
  }
  sfx(F + 2.1, 'steps', { n: 4, every: 0.33 });
  sfx(C.product_reveal - 0.1, 'curtain'); sfx(C.product_reveal + 0.2, 'click');
  sfx(C.product_reveal + 0.95, 'puff');
  // 10
  sfx(C.final_punch - 0.1, 'whoosh'); sfx(C.final_punch, 'punch'); sfx(C.final_punch + 0.05, 'thud', { vol: 0.3 });
  sfx(C.monitor_zoom + 0.05, 'whoosh'); sfx(C.site_on, 'click'); sfx(C.site_on + 0.08, 'click'); sfx(C.site_open, 'whoosh');
  sound.sort((a, b) => a.t - b.t);

  // ---- backdrop and effects ----------------------------------------------------------
  // The studio: a generated background plate (art/studio.jpg, flat cartoon,
  // made with rigkit's Generate), placed so its floor line meets ours at y 940,
  // with plain wall and floor colour beyond its edges for camera moves.
  const backdrop = `
  <svg width="1080" height="1080" viewBox="0 0 1080 1080" style="position:absolute;left:0;top:0;overflow:visible">
    <rect x="-2000" y="-2000" width="6000" height="5000" fill="#FADFC2"/>
    <rect x="-2000" y="940" width="6000" height="2000" fill="#E6AC84"/>
    <rect x="-2000" y="934" width="6000" height="12" fill="#964A68"/>
    <image href="art/studio.jpg" x="250" y="-140" width="1470" height="1470" preserveAspectRatio="none"/>
    <image id="site-strip" href="art/site-strip.png" x="${MON.x - MON.w / 2}" y="${MON.y - MON.h / 2}" width="${MON.w}" height="${MON.h}" preserveAspectRatio="none" opacity="0"/>
    <g id="beam" opacity="0"><path d="M486 520 L 370 -200 L 810 -200 Z" fill="#FFF3A6" opacity=".35"/></g>
    <g id="light" opacity="0">
      <path d="M486 520 L 560 960 L 1260 960 Z" fill="#FFF3A6" opacity=".35"/>
      <ellipse cx="900" cy="985" rx="400" ry="66" fill="#FFF3A6" opacity=".75"/>
    </g>
  </svg>`;

  const overlay = `
  <div id="flash" style="position:absolute;inset:0;background:#fff;opacity:0"></div>
  <svg id="burst" width="1080" height="1080" viewBox="420 0 1080 1080" style="position:absolute;inset:0;opacity:0">
    <path d="M960 330 L1020 470 L1170 410 L1080 540 L1230 600 L1070 640 L1120 790 L990 690 L900 820 L880 670 L720 720 L820 590 L680 500 L850 480 L800 340 L920 450 Z"
      fill="#FFD23F" stroke="#2B2233" stroke-width="10" stroke-linejoin="round"/>
    <g stroke="#2B2233" stroke-width="10" stroke-linecap="round">
      <path d="M960 180 L960 260"/><path d="M1340 330 L1270 380"/><path d="M1460 640 L1370 630"/><path d="M560 640 L650 630"/><path d="M590 300 L660 360"/>
    </g>
  </svg>
  <div id="cracks" style="position:absolute;inset:0;opacity:0">
    <svg width="1080" height="1080" viewBox="420 0 1080 1080"><g fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9">
      <path d="M980 560 L1120 420 L1190 440 L1330 260"/><path d="M980 560 L860 690 L880 760 L760 930"/><path d="M980 560 L1160 640 L1340 630"/><path d="M980 560 L800 470 L700 500"/>
    </g><g fill="none" stroke="#2B2233" stroke-width="2" opacity=".6">
      <path d="M980 560 L1120 420 L1190 440 L1330 260"/><path d="M980 560 L860 690 L880 760 L760 930"/><path d="M980 560 L1160 640 L1340 630"/><path d="M980 560 L800 470 L700 500"/>
    </g></svg>
  </div>
  <img id="site" src="art/site.png" style="position:absolute;inset:0;width:1080px;height:1080px;opacity:0">
  <div id="black" style="position:absolute;inset:0;background:#000;opacity:0"></div>
  <div id="caption" dir="rtl"></div>`;

  // The product card that sits on the billboard once the curtain goes up: the
  // real Bored Games look and copy from boredgame.cc (dark green, lime, pink),
  // its game icons, and a QR code for the Telegram bot (scene/qr-telegram.svg,
  // made with: npx qrcode -t svg https://t.me/Boredgbot).
  const SITE = 'https://boredgame.cc';
  const QR = '<svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 27 27" shape-rendering="crispEdges"><path fill="#FFFFFF" d="M0 0h27v27H0z"/><path stroke="#081B16" d="M1 1.5h7m1 0h1m1 0h1m1 0h3m3 0h7M1 2.5h1m5 0h1m1 0h3m2 0h1m2 0h1m1 0h1m5 0h1M1 3.5h1m1 0h3m1 0h1m1 0h2m2 0h2m1 0h1m2 0h1m1 0h3m1 0h1M1 4.5h1m1 0h3m1 0h1m2 0h1m2 0h2m2 0h1m1 0h1m1 0h3m1 0h1M1 5.5h1m1 0h3m1 0h1m1 0h1m2 0h1m2 0h1m1 0h1m1 0h1m1 0h3m1 0h1M1 6.5h1m5 0h1m2 0h1m1 0h1m1 0h2m1 0h1m1 0h1m5 0h1M1 7.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M11 8.5h1m1 0h2m1 0h1M1 9.5h1m2 0h6m2 0h2m1 0h2m1 0h1m2 0h1m1 0h3M3 10.5h1m1 0h2m1 0h1m2 0h1m1 0h1m1 0h2m4 0h4M1 11.5h1m1 0h2m1 0h3m2 0h7m3 0h2m2 0h1M1 12.5h1m1 0h4m2 0h4m3 0h1m1 0h1m1 0h1m1 0h4M1 13.5h4m2 0h2m1 0h2m5 0h1m1 0h1m5 0h1M1 14.5h6m1 0h1m4 0h1m1 0h3m3 0h1m2 0h1M1 15.5h2m1 0h1m1 0h2m1 0h3m3 0h4m2 0h5M1 16.5h1m1 0h1m1 0h1m3 0h3m1 0h1m2 0h5m1 0h2m1 0h1M1 17.5h1m1 0h2m1 0h2m3 0h4m1 0h6m1 0h2M9 18.5h1m1 0h2m2 0h1m1 0h1m3 0h1m1 0h2M1 19.5h7m1 0h1m3 0h2m1 0h2m1 0h1m1 0h1m3 0h1M1 20.5h1m5 0h1m1 0h2m1 0h1m1 0h4m3 0h1M1 21.5h1m1 0h3m1 0h1m1 0h4m1 0h1m1 0h6m2 0h2M1 22.5h1m1 0h3m1 0h1m1 0h2m2 0h4m1 0h2m4 0h2M1 23.5h1m1 0h3m1 0h1m3 0h2m1 0h1m2 0h2m2 0h5M1 24.5h1m5 0h1m2 0h5m4 0h3m1 0h3M1 25.5h7m1 0h1m2 0h3m1 0h2m1 0h1m2 0h1m2 0h1"/></svg>\n';
  const games = [['picker-dice', 'تاس دروغگو'], ['picker-tanks', 'تانک‌های پنهان'], ['picker-goal', 'فوتبال تاسی'], ['picker-cards', 'حکم'], ['picker-mouse', 'موش و گربه']];
  const card = `<style>.card>*{flex-shrink:0}</style>
  <div class="card" dir="rtl" style="position:absolute;inset:0;border-radius:16px;background:#081B16;color:#F4F1E8;
       display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;text-align:center;padding-top:4px;box-sizing:border-box;
       font-family:Vazirmatn,'Noto Sans Arabic','Geeza Pro',Tahoma,sans-serif">
    <div dir="ltr" style="display:flex;align-items:center;gap:8px;font:700 28px/1 system-ui,-apple-system,sans-serif;color:#F4F1E8">
      <img src="${SITE}/favicon.svg" style="width:30px;height:30px"><span>Bored Games<span style="color:#DBFF7E">.</span></span></div>
    <div style="font-weight:800;font-size:34px;line-height:1.2;color:#DBFF7E">حوصله‌ات سر رفته؟ <span style="color:#F2A7C8;font-style:italic">بازی کن!</span></div>
    <div style="font-size:15px;opacity:.85">در مرورگر یا مستقیماً در تلگرام و بله، با دوستات بازی کن</div>
    <div style="display:flex;gap:10px;margin:4px 0 2px">${games.map(([f, n]) => `
      <div style="display:flex;flex-direction:column;align-items:center;gap:3px;width:78px">
        <div style="width:42px;height:42px;border:2px solid #DBFF7E;border-radius:12px;display:flex;align-items:center;justify-content:center;background:#10302A">
          <img src="${SITE}/after-hours/${f}.svg" style="width:28px;height:28px"></div>
        <div style="font-size:12px;white-space:nowrap">${n}</div></div>`).join('')}</div>
    <div style="display:flex;gap:16px;align-items:center" dir="ltr">
      <div style="width:84px;height:84px;background:#fff;border-radius:10px;padding:4px;box-sizing:border-box">${QR}</div>
      <div style="display:flex;flex-direction:column;align-items:flex-start;gap:6px">
        <div style="background:#F2A7C8;color:#081B16;font:800 22px/1 system-ui,sans-serif;padding:9px 16px;border-radius:12px">t.me/Boredgbot</div>
        <div style="font:600 20px/1 system-ui,sans-serif;color:#DBFF7E">boredgame.cc</div>
      </div>
    </div>
  </div>`;

  const grawlix = ['#@!%', '&$#!!', '@%&*!', '#!!@$'];
  const lerp = (a, b, u) => a + (b - a) * u;

  function fx(scene, t, sample) {
    const $ = (id) => scene.root.querySelector('#' + id);
    const make = (cls, css, parent = scene.fxLayer, html = '') => {
      let e = parent.querySelector('.' + cls);
      if (!e) { e = document.createElement('div'); e.className = cls; e.style.cssText = css; e.innerHTML = html; parent.appendChild(e); }
      return e;
    };

    // The light pool: on once the spotlight has swung round; flickers at the reveal.
    const sw = C.lights_on + 0.45;
    const beam = t >= C.lights_on && t < sw + 0.1 ? 1 : 0;
    let on = t >= sw + 0.2 ? 1 : 0;
    if (t >= C.product_reveal + 0.2) on = Math.floor((t - C.product_reveal) * 9) % 4 === 1 ? 0.25 : 0.85;
    scene.back.querySelector('#beam').setAttribute('opacity', beam);
    scene.back.querySelector('#light').setAttribute('opacity', on);

    // The phone, flung over his shoulder, spinning off to the left.
    const ph = make('flyphone', 'position:absolute;left:0;top:0;width:44px;height:76px;margin:-38px 0 0 -22px;background:#3A3F58;border:5px solid #2B2233;border-radius:10px');
    const u = (t - (C.throw_phone + 0.29)) / 0.65;
    if (u > 0 && u < 1) {
      ph.style.display = 'block';
      ph.style.transform = `translate(${lerp(950, 380, u)}px, ${lerp(830, 860, u) - Math.sin(u * Math.PI) * 420}px) rotate(${u * 900}deg)`;
    } else ph.style.display = 'none';

    // The boom: a pole from the intern's hands to a fuzzy mic over the ball's head.
    const boom = make('boom', 'position:absolute;left:0;top:0;overflow:visible', scene.fxLayer,
      '<svg width="1" height="1" style="overflow:visible"><line class="pole" stroke="#2B2233" stroke-width="14" stroke-linecap="round"/>' +
      '<line class="pole2" stroke="#8C93A8" stroke-width="6" stroke-linecap="round"/>' +
      '<g class="mic"><rect x="-58" y="-34" width="116" height="68" rx="34" fill="#6A6F86" stroke="#2B2233" stroke-width="7"/>' +
      '<path d="M-40 -30 l6 -10 M-20 -34 l3 -12 M0 -35 l0 -12 M20 -34 l-3 -12 M40 -30 l-6 -10" stroke="#2B2233" stroke-width="5" stroke-linecap="round"/></g></svg>');
    boom.style.zIndex = 0;
    const ix = sample(tracks.int.x, t), isx = sample(tracks.int.sx, t), my = sample(tracks.mic.y, t);
    const showBoom = t >= P + 0.9;
    boom.style.display = showBoom ? 'block' : 'none';
    if (showBoom) {
      const gx = ix - 40 * isx, gy = 935 - 470 * SIZE.int;           // the hands
      const leaving = t >= A + 2.1;
      const mx = leaving ? gx - 300 * isx * -1 : Math.max(920, ix - 190), mY = leaving ? gy - 160 : my;
      const bx = gx + (gx - mx) * 0.25, by = gy + (gy - mY) * 0.25;  // butt of the pole behind the hands
      for (const cls of ['pole', 'pole2']) {
        const l = boom.querySelector('.' + cls);
        l.setAttribute('x1', bx); l.setAttribute('y1', by); l.setAttribute('x2', mx); l.setAttribute('y2', mY - 30);
      }
      boom.querySelector('.mic').setAttribute('transform', `translate(${mx} ${mY}) rotate(${Math.sin(t * 3) * 3})`);
    }

    // One piece of confetti, alone, during the silence.
    const c = make('confetto', 'position:absolute;left:0;top:0;width:22px;height:13px;background:#DBFF7E;border:3px solid #2B2233;border-radius:3px');
    const cu = (t - C.confetti_drop) / 2.3;
    if (cu > 0 && cu <= 1.6 && t < C.camera_charge) {
      const uu = Math.min(1, cu);
      c.style.display = 'block';
      c.style.transform = `translate(${1050 + Math.sin(uu * 9) * 40}px, ${300 + uu * 655}px) rotate(${uu < 1 ? Math.sin(uu * 11) * 70 : 0}deg) scaleY(${uu < 1 ? Math.abs(Math.cos(uu * 9)) * 0.8 + 0.2 : 0.6})`;
    } else c.style.display = 'none';

    // The pathetic confetti puff at the reveal: three pieces, and they barely leave the barrel.
    for (let i = 0; i < 3; i++) {
      const p = make('puffbit' + i, `position:absolute;left:0;top:0;width:16px;height:10px;background:${['#F2A7C8', '#2E7D5B', '#DBFF7E'][i]};border:3px solid #2B2233;border-radius:2px`);
      const pu = (t - (C.product_reveal + 1.0)) / 1.2;
      if (pu > 0 && pu < 1.5) {
        const q = Math.min(1, pu);
        p.style.display = 'block';
        p.style.transform = `translate(${780 + i * 26 + q * (i - 1) * 30}px, ${760 - Math.sin(q * Math.PI * 0.8) * (60 + i * 20) + q * 160}px) rotate(${q * (200 + i * 90)}deg)`;
      } else p.style.display = 'none';
    }

    // The screaming balloon.
    const b = make('grawlix', 'position:absolute;left:0;top:0;padding:10px 22px;background:#fff;border:6px solid #2B2233;border-radius:40px;font:900 46px/1 "Arial Black",system-ui;color:#D7263D;transform-origin:0 100%;white-space:nowrap');
    if (t >= C.camera_charge && t < C.first_impact - 0.1) {
      const x = sample(tracks.ang.x, t), s = sample(tracks.ang.scale, t), y = sample(tracks.ang.y, t);
      b.style.display = 'block';
      b.textContent = grawlix[Math.floor(t * 9) % grawlix.length];
      b.style.transform = `translate(${x + 60 * s}px, ${y - 330 * s}px) scale(${0.8 + s * 0.15}) rotate(${Math.sin(t * 40) * 4}deg)`;
    } else b.style.display = 'none';

    // The product card, inside the billboard (so it moves with it); shown once the curtain is up.
    const bill = scene.actors.billboard;
    const cardBox = make('cardbox', 'position:absolute;left:20%;width:60%;pointer-events:none', bill.box, card);
    cardBox.style.top = (bill.h * 0.344) + 'px';
    cardBox.style.height = (bill.h * 0.334) + 'px';
    const cu2 = (t - (C.product_reveal + 0.15)) / 0.2;
    cardBox.style.opacity = Math.max(0, Math.min(1, cu2));

    // Impacts: one white frame, a starburst for three frames, the cracks stay.
    const hit = (h) => t >= h && t < h + 0.05 ? 1 : 0;
    $('flash').style.opacity = Math.max(hit(C.first_impact), hit(C.second_impact), hit(C.final_punch) * 0.5) * 0.9;
    const burst = (t >= C.first_impact && t < C.first_impact + 0.13) || (t >= C.second_impact && t < C.second_impact + 0.13);
    $('burst').style.opacity = burst ? 1 : 0;
    $('cracks').style.opacity = t >= C.first_impact + 0.04 ? (t >= C.site_on ? 0 : t >= C.product_reveal ? 0.28 : 1) : 0;
    $('black').style.opacity = 0;
    // The end: the wall screen flickers on with boredgame.cc, then the page comes
    // out of it and fills the frame.
    $('site-strip').setAttribute('opacity', siteStrip(t));
    const so = siteOpen(t);
    $('site').style.opacity = so.opacity;
    $('site').style.transform = `scale(${so.scale})`;

    // Captions (the narrator's line, for timing; C hides them).
    const line = T.LINES.find((l) => t >= l.start && t < l.end + 0.15);
    const cap = $('caption');
    cap.textContent = line && g.SHOW_CAPTIONS ? line.text : '';
    cap.style.opacity = cap.textContent ? 1 : 0;
  }

  function siteStrip(t) {
    if (t < C.site_on) return 0;
    const k = Math.floor((t - C.site_on) * 24);  // a few frames of flicker as it comes on
    return k < 6 ? [1, 0.15, 0.9, 0, 1, 0.6][k] : 1;
  }
  function siteOpen(t) {
    const u = Math.max(0, Math.min(1, (t - C.site_open) / 0.35)), e = u * u * (3 - 2 * u);
    return { opacity: e, scale: 0.4 + 0.6 * e };
  }
  g.AD = { width: 1080, height: 1080, background: '#FADFC2', backdrop, overlayHtml: overlay, actors, events: ev, tracks, fx, sound, end: C.end, MON, siteStrip, siteOpen };
})(window);
