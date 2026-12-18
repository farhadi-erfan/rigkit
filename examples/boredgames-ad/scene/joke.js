// The core joke: the crew rush in, everyone nods harder and harder, the pun
// lands, nobody laughs, the angry one punches the lens. Timing comes from
// timeline.js; this file says who does what at each cue.
'use strict';
(function (g) {
  const T = g.TIMELINE, C = T.cues, L = T.line;
  const K = 0.75; // screen px per stage px (every rig shares one scale)
  // Two casts on the same rig: the everyday objects (default) or the Beans (?cast=beans).
  const BEANS = new URLSearchParams(location.search).get('cast') === 'beans';
  const ART = BEANS ? { guy: 'guy', pro: 'pro', ang: 'ang' } : { guy: 'ball', pro: 'ruler', ang: 'match' };
  const SIZE = BEANS ? { guy: 1, ang: 1 } : { guy: 1.18, ang: 1.25 };

  // ---- who is on stage --------------------------------------------------------
  const actors = {
    spot: { art: 'spot', width: 600 * K, x: 190, y: -700, scale: 0.8, sx: -1, z: 1, state: 'off' },
    billboard: { art: 'billboard', width: 1200 * K, x: 2600, y: 905, scale: 0.78, z: 2, state: 'still' },
    pro: { art: ART.pro, width: 700 * K, x: 2900, y: 925, scale: 0.85, sx: -1, z: 4, state: 'push', inputs: { lookX: 50 } },
    cannon: { art: 'cannon', width: 600 * K, x: -260, y: 1000, scale: 0.95, z: 8, state: 'idle' },
    ang: { art: ART.ang, width: 700 * K, x: -420, y: 1010, scale: SIZE.ang, z: 9, state: 'hustle' },
    guy: { art: ART.guy, width: 700 * K, x: 960, y: 1012, scale: SIZE.guy, z: 10, state: 'nodHope', inputs: { lookY: 40 } },
  };

  // ---- state changes ------------------------------------------------------------
  const ev = [];
  const st = (t, actor, state) => ev.push({ t, actor, state });
  const inp = (t, actor, input, value) => ev.push({ t, actor, input, value });

  // Crew enter
  st(C.crew_enter, 'billboard', 'roll');
  st(C.wheel_stuck, 'billboard', 'stuck');
  st(C.wheel_stuck + 0.45, 'billboard', 'roll');
  st(C.crew_in_place - 0.1, 'billboard', 'still');
  st(C.crew_in_place - 0.05, 'pro', 'readyRope');
  st(C.crew_enter + 0.5, 'cannon', 'roll');
  st(C.crew_in_place - 0.2, 'cannon', 'idle');
  st(C.crew_in_place - 0.15, 'ang', 'ready');
  inp(1.2, 'guy', 'lookX', 30); inp(1.8, 'guy', 'lookX', 75); inp(2.4, 'guy', 'lookX', 50);

  // Build-up
  st(C.dramatic_buildup, 'guy', 'nodBig');
  st(C.lights_on, 'spot', 'on');
  st(C.dramatic_buildup + 0.3, 'cannon', 'armed');
  st(C.extreme_nodding, 'guy', 'nodSpring');
  st(C.extreme_nodding + 0.25, 'ang', 'nodBig');
  st(C.extreme_nodding + 0.5, 'pro', 'nodBig');
  st(C.peak, 'guy', 'peak');
  st(C.peak + 0.06, 'ang', 'peak');
  st(C.peak + 0.12, 'pro', 'peak');

  // The pun lands
  st(C.punchline, 'guy', 'settle');
  st(C.punchline + 0.05, 'cannon', 'idle');
  st(C.faces_fall, 'guy', 'poker');
  st(C.faces_fall + 0.35, 'pro', 'poker');
  st(C.faces_fall + 0.75, 'ang', 'poker');

  // Silence
  st(C.slow_blink, 'pro', 'pokerBlink');
  st(C.eye_twitch, 'ang', 'twitch');

  // Breakdown
  st(C.anger_buildup, 'ang', 'fume');
  st(C.anger_buildup + 0.45, 'guy', 'flinch');
  inp(C.anger_buildup + 0.45, 'guy', 'lookX', 10);
  st(C.anger_buildup + 0.6, 'pro', 'stepAway');
  st(C.camera_charge, 'ang', 'charge');
  st(C.first_impact - 0.14, 'ang', 'punch');
  st(C.first_impact + 0.25, 'ang', 'charge');
  st(C.second_impact - 0.14, 'ang', 'punch');

  // ---- movement (keys: [time, value, ease of the segment that starts there]) ------
  const B = { stuckA: C.wheel_stuck, stuckB: C.wheel_stuck + 0.45 };
  const billX = [[C.crew_enter, 2600, 'out'], [B.stuckA, 1700, 'hold'], [B.stuckB, 1700, 'out'], [C.crew_in_place - 0.1, 1350]];
  const tracks = {
    billboard: { x: billX },
    // The professional pushes from the right, then steps to the rope.
    pro: { x: [[C.crew_enter, 2600 + 330, 'out'], [B.stuckA, 1700 + 330, 'hold'], [B.stuckB, 1700 + 330, 'out'], [C.crew_in_place - 0.1, 1350 + 330, 'inout'],
               [C.crew_in_place + 0.25, 1350 + 300], [C.anger_buildup + 0.6, 1350 + 300, 'inout'], [C.anger_buildup + 2.2, 1350 + 560]] },
    // The angry one hurries the cannon in from the left.
    cannon: { x: [[C.crew_enter + 0.5, -260, 'out'], [C.crew_in_place - 0.2, 610]] },
    ang: {
      x: [[C.crew_enter + 0.5, -420, 'out'], [C.crew_in_place - 0.2, 450, 'hold'], [C.camera_charge, 450, 'in'], [C.first_impact, 960]],
      y: [[C.camera_charge, 1010, 'in'], [C.first_impact, 1620, 'hold'], [C.camera_fall, 1620, 'out'], [C.camera_fall + 0.3, 1560]],
      scale: [[C.camera_charge, SIZE.ang, 'in'], [C.first_impact - 0.02, 3.6, 'out'], [C.first_impact + 0.05, 4.4, 'out'], [C.first_impact + 0.4, 4.1, 'inout'],
              [C.second_impact - 0.02, 4.2, 'out'], [C.second_impact + 0.05, 4.8, 'out'], [C.camera_fall + 0.4, 4.4]],
      z: [[0, 9, 'hold'], [C.camera_charge, 30]],
    },
    // The spotlight drops in from above and bounces.
    spot: { y: [[C.crew_in_place - 0.55, -700, 'in'], [C.crew_in_place - 0.2, 905, 'out'], [C.crew_in_place - 0.1, 880, 'in'], [C.crew_in_place, 905]] },
    camera: {
      zoom: [[C.dramatic_buildup, 1, 'inout'], [C.peak, 1.12, 'hold'], [C.camera_fall, 1.12, 'out'], [C.camera_fall + 0.35, 1.3]],
      y: [[C.dramatic_buildup, 540, 'inout'], [C.peak, 600, 'hold'], [C.camera_fall, 600, 'out'], [C.camera_fall + 0.35, 420, 'out'], [C.camera_fall + 0.55, 450]],
      x: [[0, 960, 'hold'], [C.camera_fall, 960, 'out'], [C.camera_fall + 0.35, 1080]],
      rot: [[0, 0, 'hold'], [C.camera_fall, 0, 'out'], [C.camera_fall + 0.3, -17, 'out'], [C.camera_fall + 0.45, -13, 'inout'], [C.camera_fall + 0.6, -14]],
      shake: [[0, 0, 'hold'], [C.camera_charge, 0, 'in'], [C.first_impact - 0.05, 3, 'hold'], [C.first_impact, 26, 'out'], [C.first_impact + 0.5, 3, 'hold'],
              [C.second_impact, 30, 'out'], [C.camera_fall + 0.3, 6, 'out'], [C.camera_fall + 0.9, 1.2]],
    },
  };

  // ---- sound cues ----------------------------------------------------------------
  const sound = [];
  const sfx = (t, name, opts) => sound.push({ t, name, opts });
  const squeaks = (a, b, every, pitch0, pitch1, vol = 0.1, kind = 'squeak') => {
    for (let t = a, i = 0; t < b; t += every, i++) sfx(t, i % 2 ? 'squeakDown' : kind, { pitch: pitch0 + (pitch1 - pitch0) * (t - a) / (b - a), vol });
  };
  sound.push({ t: C.crew_enter, music: 'play', span: C.peak - C.crew_enter, peakAt: C.peak - C.crew_enter });
  sfx(C.crew_enter, 'wheel'); sfx(C.crew_enter + 0.65, 'wheel'); sfx(C.wheel_stuck, 'jam'); sfx(B.stuckB, 'wheel');
  sfx(C.crew_enter + 0.5, 'steps', { n: 10, every: 0.13 }); sfx(C.crew_enter + 0.6, 'rumble', { dur: 1.4 });
  sfx(C.crew_in_place - 0.2, 'clatter'); sfx(C.crew_in_place - 0.1, 'tick');
  squeaks(0.05, C.dramatic_buildup, 40 / 60, 0.7, 0.8, 0.06);
  sfx(C.lights_on, 'click'); sfx(C.lights_on + 0.02, 'hum');
  squeaks(C.dramatic_buildup, C.extreme_nodding, 26 / 60, 0.85, 1.05, 0.08);
  squeaks(C.extreme_nodding, C.peak, 14 / 60, 1.05, 1.6, 0.11);
  squeaks(C.extreme_nodding + 0.25, C.peak, 26 / 60, 1.4, 1.7, 0.05);
  sfx(C.peak, 'boing');
  sound.push({ t: C.punchline, music: 'cut' });
  sfx(C.punchline + 0.05, 'squeak', { pitch: 0.9, vol: 0.05 });
  sfx(C.confetti_drop + 2.3, 'tick');
  sfx(C.eye_twitch + 0.3, 'twitch'); sfx(C.eye_twitch + 0.82, 'twitch'); sfx(C.eye_twitch + 0.92, 'twitch'); sfx(C.eye_twitch + 1.8, 'twitch');
  sfx(C.anger_buildup + 0.15, 'crack');
  sfx(C.camera_charge, 'gibber', { dur: 0.35 }); sfx(C.camera_charge + 0.35, 'bleep', { dur: 0.25 }); sfx(C.camera_charge + 0.6, 'gibber', { dur: 0.2 });
  sfx(C.camera_charge + 0.8, 'bleep', { dur: 0.18 }); sfx(C.camera_charge + 0.98, 'bleep', { dur: 0.08 });
  sfx(C.first_impact - 0.12, 'whoosh'); sfx(C.first_impact, 'punch'); sfx(C.first_impact + 0.02, 'distort');
  sfx(C.first_impact + 0.25, 'gibber', { dur: 0.15 }); sfx(C.first_impact + 0.4, 'bleep', { dur: 0.12 });
  sfx(C.second_impact - 0.12, 'whoosh'); sfx(C.second_impact, 'punch'); sfx(C.camera_fall + 0.25, 'clatter'); sfx(C.camera_fall + 0.6, 'tick');
  sound.sort((a, b) => a.t - b.t);

  // ---- backdrop and effects --------------------------------------------------------
  const backdrop = `
  <svg width="1920" height="1080" viewBox="0 0 1920 1080" style="position:absolute;left:0;top:0;overflow:visible">
    <rect x="-2000" y="-2000" width="6000" height="5000" fill="#F4E4C8"/>
    <rect x="-2000" y="938" width="6000" height="2000" fill="#E9CFA6"/>
    <path d="M-2000 940 C -800 934, 300 946, 960 939 S 2700 944, 4000 938" fill="none" stroke="#2B2233" stroke-width="6" stroke-linecap="round"/>
    <g id="light" opacity="0">
      <path d="M236 520 L 590 960 L 1330 960 Z" fill="#FFF3A6" opacity=".35"/>
      <ellipse cx="960" cy="985" rx="430" ry="70" fill="#FFF3A6" opacity=".75"/>
    </g>
  </svg>`;

  const overlay = `
  <div id="flash" style="position:absolute;inset:0;background:#fff;opacity:0"></div>
  <svg id="burst" width="1920" height="1080" style="position:absolute;inset:0;opacity:0">
    <path d="M960 330 L1020 470 L1170 410 L1080 540 L1230 600 L1070 640 L1120 790 L990 690 L900 820 L880 670 L720 720 L820 590 L680 500 L850 480 L800 340 L920 450 Z"
      fill="#FFD23F" stroke="#2B2233" stroke-width="10" stroke-linejoin="round"/>
    <g stroke="#2B2233" stroke-width="10" stroke-linecap="round">
      <path d="M960 180 L960 260"/><path d="M1340 330 L1270 380"/><path d="M1460 640 L1370 630"/><path d="M560 640 L650 630"/><path d="M590 300 L660 360"/>
    </g>
  </svg>
  <div id="cracks" style="position:absolute;inset:0;opacity:0">
    <svg width="1920" height="1080"><g fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9">
      <path d="M980 560 L1120 420 L1190 440 L1330 260"/><path d="M980 560 L860 690 L880 760 L760 930"/><path d="M980 560 L1160 640 L1340 630"/><path d="M980 560 L800 470 L700 500"/>
    </g><g fill="none" stroke="#2B2233" stroke-width="2" opacity=".6">
      <path d="M980 560 L1120 420 L1190 440 L1330 260"/><path d="M980 560 L860 690 L880 760 L760 930"/><path d="M980 560 L1160 640 L1340 630"/><path d="M980 560 L800 470 L700 500"/>
    </g></svg>
  </div>
  <div id="black" style="position:absolute;inset:0;background:#000;opacity:0"></div>
  <div id="caption" dir="rtl"></div>`;

  // A grawlix balloon over the screaming (drawn in world space, follows him).
  const grawlix = ['#@!%', '&$#!!', '@%&*!', '#!!@$'];

  function fx(scene, t, sample) {
    const $ = (id) => scene.root.querySelector('#' + id);
    // light: on after the click, flickers once
    const on = t >= C.lights_on ? (t < C.lights_on + 0.06 ? 1 : t < C.lights_on + 0.12 ? 0.2 : 1) : 0;
    const light = scene.back.querySelector('#light');
    if (light) light.setAttribute('opacity', on);
    // one piece of confetti, alone, during the silence
    let c = scene.fxLayer.querySelector('.confetto');
    if (!c) {
      c = document.createElement('div');
      c.className = 'confetto';
      c.style.cssText = 'position:absolute;left:0;top:0;width:22px;height:13px;background:#F2B134;border:3px solid #2B2233;border-radius:3px';
      scene.fxLayer.appendChild(c);
    }
    const u = (t - C.confetti_drop) / 2.3;
    if (u > 0 && u <= 1.6) {
      const uu = Math.min(1, u);
      const x = 1180 + Math.sin(uu * 9) * 40, y = 300 + uu * 655;
      c.style.display = 'block';
      c.style.transform = `translate(${x}px, ${y}px) rotate(${uu < 1 ? Math.sin(uu * 11) * 70 : 0}deg) scaleY(${uu < 1 ? Math.abs(Math.cos(uu * 9)) * 0.8 + 0.2 : 0.6})`;
    } else c.style.display = 'none';
    // screaming balloon
    let b = scene.fxLayer.querySelector('.grawlix');
    if (!b) {
      b = document.createElement('div');
      b.className = 'grawlix';
      b.style.cssText = 'position:absolute;left:0;top:0;padding:10px 22px;background:#fff;border:6px solid #2B2233;border-radius:40px;font:900 46px/1 "Arial Black",system-ui;color:#D7263D;transform-origin:0 100%;white-space:nowrap';
      scene.fxLayer.appendChild(b);
    }
    const screaming = t >= C.camera_charge && t < C.first_impact - 0.1;
    if (screaming) {
      const A = scene.actors.ang;
      const x = sample(tracks.ang.x, t), s = sample(tracks.ang.scale, t), y = sample(tracks.ang.y, t);
      b.style.display = 'block';
      b.textContent = grawlix[Math.floor(t * 9) % grawlix.length];
      b.style.transform = `translate(${x + 60 * s}px, ${y - 330 * s}px) scale(${0.8 + s * 0.15}) rotate(${Math.sin(t * 40) * 4}deg)`;
    } else b.style.display = 'none';
    // impacts: one white frame, a starburst for three frames, cracks stay
    const hit = (h) => t >= h && t < h + 0.05 ? 1 : 0;
    $('flash').style.opacity = Math.max(hit(C.first_impact), hit(C.second_impact)) * 0.9;
    const burst = (t >= C.first_impact && t < C.first_impact + 0.13) || (t >= C.second_impact && t < C.second_impact + 0.13);
    $('burst').style.opacity = burst ? 1 : 0;
    $('cracks').style.opacity = t >= C.first_impact + 0.04 ? 1 : 0;
    $('cracks').style.transform = t >= C.camera_fall ? `rotate(${sample(tracks.camera.rot, t) * 0.0}deg)` : '';
    // cut to black
    $('black').style.opacity = t >= C.end ? 1 : 0;
    // captions (the narrator's line, for timing; hide with C)
    const line = T.LINES.find((l) => t >= l.start && t < l.end + 0.15);
    const cap = $('caption');
    cap.textContent = line && g.SHOW_CAPTIONS ? line.text : '';
    cap.style.opacity = cap.textContent ? 1 : 0;
  }

  g.JOKE = { width: 1920, height: 1080, background: '#F4E4C8', backdrop, overlayHtml: overlay, actors, events: ev, tracks, fx, sound, end: C.end + 1 };
})(window);
