# Example: an animated commercial (Bored Games ad)

A 48-second square cartoon commercial for [Bored Games](https://boredgame.cc)
(play board games with friends in the browser, Telegram and Bale), played live in
the browser: seven characters, three props, a camera, sound and
a timeline you retime by editing narration lengths. It shows rigkit doing
multi-character narrative animation.

What it demonstrates:

- **One rig, two casts.** Seven characters (three Beans and four everyday
  objects: a beach ball, a ruler, a matchstick and a bendy straw) share the
  same part names. One pose table, `anim/bean.js`, gives every one of them all
  ~40 acting states: nods from shy to spring-loaded, poker face, eye twitch,
  rolling up sleeves, cracking knuckles, stomping, charging, punching, sitting
  and scrolling, throwing a phone, peeking in, sighing, a forced smile.
- **Per-character options in the poses.** `lid`, `look` and `leg` in
  `rigkit.config.js` fit the same poses to very different bodies.
- **Different art on the same part.** The `steam` parts are steam puffs on
  the beans and a flame on the matchstick (`characters/objects.py`).
- **Props are rigs too.** The billboard (curtain, wheels, rope), the
  spotlight and the confetti cannon have their own states (`anim/props.js`).
- **A small scene layer around rigkit puppets** (`scene/engine.js`). It
  places actors and a camera, switches states at cues, and pauses every rigkit
  animation at its age on one clock, so playback is deterministic: scrub,
  step frames, or render frame by frame.
- **Sound with no audio files.** Music and effects are synthesized with Web
  Audio (`scene/audio.js`), live or mixed offline for the video.

- **A generated background plate.** `scene/art/studio.jpg` is an empty cartoon
  studio made with rigkit's Generate tab, placed behind the rigs.

Narration (Persian, recorded separately) is shown as captions for timing. The
reveal is the real Bored Games card: its colours, game icons (loaded from
boredgame.cc), the Telegram bot and a QR code for it (`scene/qr-telegram.svg`,
made with `npx qrcode -t svg https://t.me/Boredgbot`). At the end the last punch
knocks the camera into the screen on the studio wall, which lights up with
boredgame.cc's landing page (`scene/art/site.png`, a screenshot of the Persian
page); the page then comes out of the screen and fills the frame.

## Build

From this folder:

```bash
node ../../bin/rigkit.js build
```

Each `characters/*/draw.py` and `props/*/draw.py` redraws its rig
(`python3 draw.py`); the rigs are committed, so you only need to do that
after changing the drawings.

## Play it

```bash
python3 scene/serve.py 8812
```

Then open http://localhost:8812/ (the full ad) or
http://localhost:8812/examples/boredgames-ad/scene/joke.html (the 18 s core joke).

| Key | Does |
|---|---|
| Space | play / pause (the cursor hides while playing) |
| R | restart from the top |
| C | narration captions on / off (turn off before recording) |
| M | mute the sound effects and music |
| D | timeline bar with the current cue, for scrubbing |
| ← / → | one frame back / forward (Shift: one second) |
| Esc | stop and show the start screen |

Address options: `?t=12.5` opens paused at 12.5 s, `?captions=0` starts with
captions off, `?cast=beans` uses the first cast (the beans) instead of the
everyday objects.

## Render a video

```bash
npm install            # playwright-core; uses your installed Chrome
node scene/render.js full.html ad.mp4
```

This writes a 1080 x 1080, 24 fps H.264 MP4 with the sound mixed in and the
captions off. It needs ffmpeg. You can also screen-record the page: press C
to hide the captions, then R.

## As a scenario (the studio's Scenarios tab)

`scenarios/ad.json` is the whole commercial as a rigkit scenario: all its
actors, the camera, the sound, the captions, the card and every drawn effect
(the beam, the confetti, the grawlix balloon, the flash, the cracks, the screen
at the end). `node scene/full-to-scenario.js` remakes it from `scene/full.js`.

`scenarios/joke.json` (the everyday objects) and `scenarios/joke-beans.json` (the Beans) are the core joke as rigkit scenarios, so it opens in the studio's **Scenarios** tab. There you can scrub it, move characters, retime clips and keys, and export a page or a video:

```bash
node ../../bin/rigkit.js editor .                       # then the Scenarios tab
node ../../bin/rigkit.js scenario export joke --html joke-scenario.html --mp4 joke-scenario.mp4
```

`node scene/to-scenario.js` remakes them from `scene/timeline.js` and `scene/joke.js`. These carry over: the cast, every state change, the moves and their eases, the camera's zoom, pan, tilt and shake, the cues (as markers) and the narration (as captions).

These don't carry over yet, so they stay in the hand-written scene (`scene/joke.html`):
- the synthesized sound;
- the drawn effects: the spotlight's beam, the flash, the starburst, the cracks, the confetti, the grawlix balloon and the cut to black.

## Put your narration in

All timing is in `scene/timeline-full.js`. Each narrator line has:

- `gap`: the pause before the line, in seconds
- `dur`: how long the line takes

Record your lines, measure each one, and write its length into `dur`. Every
cue tied to that line, and everything after it, moves along. Cues are tied
to lines in the same file (for example `cue('punchline', at('pun', 'start'))`),
so you can also nudge a single moment without moving the rest.

The long gaps are deliberate: `stop` has 7.4 s of awkward silence and anger
before it, and `joking` has 5.3 s of the ad being finished without the narrator.

Then render again, or lay your audio under the video in your editor, starting at 0.

## Change what happens

- **Who does what when:** `scene/full.js`. The events list (`st(time, actor, state)`) changes acting states, and the tracks move actors and the camera (`[time, value, ease]`).
- **Acting states** (nods, poker face, sleeves, knuckles, punch…): `anim/bean.js`. They're shared by every character, so the beans and the objects can do all of them.
- **Characters:** the objects are drawn in `characters/objects.py`, and the beans in `characters/beanlib.py` plus each character's `draw.py`. They're built with the rigkit studio or `rigkit build`. `concepts/concepts.py` draws the early style sheets.
- **Props** (billboard, spotlight, cannon): `props/` and `anim/props.js`.
- **Sound effects and music:** `scene/audio.js`. The cue list is at the bottom of `scene/full.js`.

## The card on the billboard

It's in `scene/full.js` (look for `const card`). Its game icons and logo load
from boredgame.cc, so the page needs the network for them; everything else is
local.
