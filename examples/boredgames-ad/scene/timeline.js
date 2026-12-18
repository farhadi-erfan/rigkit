// The core-joke scene's timing: edit here.
//
// Narration lines play one after another. Each has a gap before it and a
// length; change a length (to match your recording) and every cue tied to
// that line or a later one moves with it.
//
// Cues are named moments. at(line, 'start' | 'end', offset) ties a cue to a
// line; after(cue, offset) ties it to another cue.
'use strict';
(function (g) {
  const LINES = [
    { id: 'meaning', gap: 0.7, dur: 1.6, text: 'یعنی می‌گی...' },
    { id: 'bored', gap: 1.2, dur: 1.3, text: 'حوصله‌ت...' },
    { id: 'boil', gap: 0.35, dur: 1.8, text: 'سر رفتــــــــــــه؟!' },
    { id: 'pun', gap: 0.75, dur: 1.8, text: 'پس زیرشو خاموش کن که سر نره!' },
    { id: 'laugh', gap: 0.15, dur: 1.5, text: 'هار هار هار هار!' },
    { id: 'stop', gap: 4.6, dur: 0.9, text: 'وایسا! وایسا!' },
  ];

  const line = {};
  let t = 0;
  for (const L of LINES) { t += L.gap; line[L.id] = { ...L, start: t, end: t + L.dur }; t += L.dur; }

  const C = {};
  const at = (id, edge, off = 0) => line[id][edge] + off;
  const after = (cue, off = 0) => C[cue] + off;
  const cue = (name, time) => { C[name] = time; };

  cue('opening', 0);
  cue('crew_enter', 0.3);
  cue('wheel_stuck', 1.35);
  cue('crew_in_place', 2.5);
  cue('dramatic_buildup', at('bored', 'start'));
  cue('lights_on', at('bored', 'start', 0.05));
  cue('extreme_nodding', at('boil', 'start'));
  cue('peak', at('boil', 'end', -0.3));
  cue('punchline', at('pun', 'start'));            // the music cuts here
  cue('faces_fall', after('punchline', 0.5));
  cue('narrator_laugh', at('laugh', 'start'));
  cue('awkward_silence', at('laugh', 'end'));
  cue('confetti_drop', after('awkward_silence', 0.4));
  cue('slow_blink', after('awkward_silence', 1.1));
  cue('eye_twitch', after('awkward_silence', 2.0));
  cue('anger_buildup', after('awkward_silence', 3.3));
  cue('camera_charge', after('anger_buildup', 0.95));
  cue('first_impact', after('camera_charge', 1.05));
  cue('second_impact', after('first_impact', 0.6));
  cue('camera_fall', after('second_impact', 0.05));
  cue('end', after('camera_fall', 1.4));

  g.TIMELINE = { LINES: Object.values(line), line, cues: C };
})(window);
