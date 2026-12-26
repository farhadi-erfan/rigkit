// The full ad's timing: edit here.
//
// Narration lines play one after another: `gap` is the pause before a line,
// `dur` its length. Set each dur to your recording and every cue tied to that
// line, or to a later one, moves with it. Cues (the named moments the scene
// uses) are tied to lines below.
'use strict';
(function (g) {
  const LINES = [
    { id: 'wasting', gap: 0.9, dur: 3.4, text: 'بازم داری وقتت رو با دیدن ویدیوهای مسخره‌ی یوتیوبی تلف می‌کنی؟' },
    { id: 'allday', gap: 1.6, dur: 3.0, text: 'همه‌ی روزت رو با شبکه‌های اجتماعی به بطالت می‌گذرونی؟' },
    { id: 'escape', gap: 1.4, dur: 3.0, text: 'دلت می‌خواد یه چیزی پیدا کنی که از این وضعیت دربیای؟' },
    { id: 'meaning', gap: 1.5, dur: 1.5, text: 'یعنی می‌گی...' },
    { id: 'bored', gap: 1.4, dur: 1.3, text: 'حوصله‌ت...' },
    { id: 'boil', gap: 0.35, dur: 1.8, text: 'سر رفتــــــــــــه؟!' },
    { id: 'pun', gap: 0.75, dur: 1.8, text: 'پس زیرشو خاموش کن که سر نره!' },
    { id: 'laugh', gap: 0.15, dur: 1.5, text: 'هار هار هار هار هار!' },
    { id: 'stop', gap: 7.4, dur: 0.9, text: 'وایسا! وایسا!' },
    { id: 'notyet', gap: 0.35, dur: 1.4, text: 'بابا هنوز تبلیغو نگفتیم!' },
    { id: 'ouch', gap: 0.1, dur: 0.4, text: 'آخ!' },
    { id: 'joking', gap: 5.3, dur: 1.2, text: 'بابا شوخی کردم!' },
  ];

  const line = {};
  let t = 0;
  for (const L of LINES) { t += L.gap; line[L.id] = { ...L, start: t, end: t + L.dur }; t += L.dur; }
  const at = (id, edge, off = 0) => line[id][edge] + off;
  const C = {};
  const cue = (name, time) => { C[name] = time; };

  cue('opening', 0);
  cue('first_question', at('wasting', 'start'));
  cue('look_up', at('wasting', 'start', 0.9));
  cue('embarrassed_nod', C.look_up + 2.6);
  cue('second_question', at('allday', 'start'));
  cue('friends_enter', at('allday', 'start', 0.5));
  cue('collective_nod', at('allday', 'start', 1.6));
  cue('offer_solution', at('escape', 'start'));
  cue('throw_phone', at('escape', 'end', -0.3));
  cue('stand_up', C.throw_phone + 0.65);
  cue('crew_exit', C.throw_phone + 0.2);
  cue('music_in', at('escape', 'end', 0.3));
  cue('crew_preparation', at('meaning', 'start', -0.6));
  cue('wheel_stuck', C.crew_preparation + 1.1);
  cue('boom_bonk', at('meaning', 'end', 0.3));
  cue('early_cheer', at('meaning', 'end', 0.5));
  cue('crew_in_place', at('bored', 'start', -0.25));
  cue('dramatic_buildup', at('bored', 'start'));
  cue('lights_on', at('bored', 'start', 0.05));
  cue('extreme_nodding', at('boil', 'start'));
  cue('peak', at('boil', 'end', -0.3));
  cue('punchline', at('pun', 'start'));          // the music cuts here
  cue('faces_fall', C.punchline + 0.5);
  cue('narrator_laugh', at('laugh', 'start'));
  cue('awkward_silence', at('laugh', 'end'));
  cue('confetti_drop', C.awkward_silence + 0.4);
  cue('slow_blink', C.awkward_silence + 1.1);
  cue('eye_twitch', C.awkward_silence + 2.0);
  cue('camera_charge', at('stop', 'start', -0.3));
  cue('anger_buildup', C.camera_charge - 3.6);  // puts the trigger down, sleeves, knuckles, stomps
  cue('first_impact', at('stop', 'end', 0.15));
  cue('second_impact', at('notyet', 'end', 0.05));
  cue('camera_fall', at('ouch', 'start'));
  cue('product_reveal', at('joking', 'start', -2.4));
  cue('aftermath', C.camera_fall + 0.9);         // the professional looks at the chaos, sighs, walks over
  cue('final_punch', at('joking', 'end', 0.25));
  cue('monitor_zoom', C.final_punch + 0.1);     // the punch knocks the camera up to the wall screen
  cue('site_on', C.monitor_zoom + 0.95);         // the screen lights up with boredgame.cc
  cue('site_open', C.site_on + 1.3);             // the page comes out of the screen, full frame
  cue('end', C.site_open + 3.0);

  g.TIMELINE = { LINES: Object.values(line), line, cues: C };
})(window);
