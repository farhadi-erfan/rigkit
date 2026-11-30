# rigkit

Draw a character as clean vector parts in Python, rig and animate it from one pose table, and ship it as a **Rive file** (`.riv`). The `.riv` is the product. rigkit also writes an animated SVG of the same poses, but only as an **emergency fallback**: for a browser where Rive can't run, or a Rive load that fails in production.

> **Publishing the `.riv` needs your own `rive login`.** It's a required step that only you can do. `rigkit build` stops with an error until the Rive CLI is signed in, and `rigkit check` fails while any `.riv` is missing or out of date. See [Using rigkit correctly](#using-rigkit-correctly).

![The two example characters, front and side views](docs/examples.png)

It also handles top-down game characters, seen from three sides with a `facing` input, and props with states of their own:

![A top-down character from the front, back and side, and a treasure chest](docs/topdown.png)

rigkit grew out of [TomStretch](https://github.com/farhadi-erfan/TomStretch), whose cat and mouse are made this way and ship here as examples. It has five parts:

- **Drawing** (Python): helpers for shapes that bend cleanly at the joints, a `Character` made of named parts and pivots, and previews beside your reference image.
- **Building** (Node): the character plus a pose table become Rive markup, which the Rive CLI checks and publishes as a stamped `.riv`. The same resolved poses also make the SVG fallback, so the two can't drift apart. `rigkit check` tells you when a `.riv` is behind its rig or config.
- **Runtime** (browser): `rigkit.puppet(el, art, { riv })` plays the `.riv` with the Rive web runtime, behind one API: `setState`, `set`. Use `strict: true` in development and tests so a Rive problem is an error, not a silent switch to the SVG.
- **Editor**: a browser tool to look at parts over the reference, move them and edit their points.
- **Claude Code skill**: the whole process, from a generated reference image to an animated character, written down so Claude can do it in any project (`rigkit skill`).

## Quick start

You need Node 18+ and Python 3.9+, plus these Python packages:

```bash
pip install shapely pymupdf pillow
```

You also need the [Rive CLI](https://rive.app/docs/cli), signed in to your Rive account. Run this once yourself; nobody else can do it for you:

```bash
rive login
```

```bash
git clone https://github.com/farhadi-erfan/rigkit
```

Then, in your project:

```bash
node ../rigkit/bin/rigkit.js init bean
```

This writes `rigkit.config.js` and a starter `characters/bean/draw.py`. Add `--topdown` for a top-down character instead (see *Top-down characters and props* below).

```bash
python3 characters/bean/draw.py --preview
```

This writes `bean.rig.json` plus `preview-front.png` and `preview-side.png`.

```bash
node ../rigkit/bin/rigkit.js build
```

This has the Rive CLI check the markup and publish `rigkit-build/bean.riv`, with its stamp `bean.riv.json`. It also writes `bean/scene.rml` (the Rive source) and `bean.rigkit.js` (metadata and the SVG fallback). If the Rive CLI isn't signed in, it stops and tells you to run `rive login`.

```bash
node ../rigkit/bin/rigkit.js check
```

This exits non-zero if any character's `.riv` is missing or older than its rig or config. Run it in tests or CI, and before calling art work done.

```bash
node ../rigkit/bin/rigkit.js demo
```

This opens http://127.0.0.1:8790, which plays every character's `.riv` in every state and input. A red banner lists any character whose `.riv` is missing or stale. The SVG fallback is hidden behind a checkbox.

`npm install github:farhadi-erfan/rigkit` also works. It puts `rigkit` on your npm scripts' path and makes `require('rigkit/presets/biped')` resolve. For the Python side, either `pip install -e path/to/rigkit/python` or let the drawing script add rigkit to `sys.path`, as the starter does.

To see the examples, run this in the rigkit folder:

```bash
node bin/rigkit.js build && node bin/rigkit.js check && node bin/rigkit.js demo
```

## How it fits together

```
reference image ─► draw.py ─► <name>.rig.json ─► rigkit build ─┬─► <name>.riv (+ .riv.json stamp)  THE PRODUCT, published by the Rive CLI (needs `rive login`)
 (front + side)    (Python)    parts tree,                      ├─► <name>/scene.rml               Rive markup it was published from
                               joints, art                      └─► <name>.rigkit.js               metadata + SVG fallback ─► runtime/rigkit.js
                                                 rigkit check ◄── is every .riv up to date with its rig and config?
                  rigkit.config.js: states, poses, switches, inputs, characters ───┘
```

### Drawing a character (Python)

```python
from rigkit import Character, Part, biped
from rigkit.vec import capsule, capsule_open, ellipse, fill, line, set_style

P = {'head': [fill(ellipse(350, 330, 175, 155), '#8FC1E3')], 'torso': [...], 'upper-arm-l': [...], ...}
JOINTS = {'rig': (350, 950), 'head': (350, 470), 'armL': (250, 560), 'foreL': (225, 650), ...}

ch = Character('bean', box=(100, 120), scale=112 / 840, feet=(50, 116), stroke_scale=2)
ch.view('front', biped.front(P, JOINTS), feet=(350, 950), reference='reference-front.png')
ch.view('side', biped.side(S, SIDE_JOINTS), feet=(350, 950), reference='reference-side.png')
ch.group('mouth', biped.groups()['mouth'])
ch.run()  # --preview, --parts, --turn, --out PATH
```

You draw on a **stage**: stage pixels, 700 × 1000 by default, the size of the reference image. The character is then mapped into its **box** in rig units, which is how big the app places it: `scale` is rig units per stage pixel, and each view's `feet` stage point lands on the box's feet point.

**Parts** are named pivots holding art (SVG `<path>` strings from `rigkit.vec`) and child parts, listed back to front. `rigkit.biped` builds the standard two-legged tree: a front view for acting and a side view, facing right, for travel. It uses the part names the biped preset animates; its header lists every art and joint name. For anything else, build the tree yourself with `Part(name, pivot, children, opacity=1, clip_by=None)` and write a pose table to match.

**Joints that bend cleanly:** draw limbs with `capsule`. Give a child segment (forearm, shin) an unoutlined round cap on its pivot, drawn in front of its parent:

```python
[fill(capsule(*a, *b, r1, r2), colour, False), line(capsule_open(*a, *b, r1, r2))]
```

**Masks:** `Mask(name, points, park=(dx, dy))` sits in a part of its own; another part with `clip_by=name` only shows inside it. A mask that should clip in only some states rests "parked" out of the way, and those states move its holder back. `biped.side(..., far_arm_clip=Mask(...))` is how TomStretch's climbing paw goes behind a window's edge.

### Eyes that match across views

A character can have the right number of eyes in every view and still look like someone else when it turns: different ellipse proportions, pupil sizes, line weights or fills between the front and the side or three-quarter drawing. `rigkit.eyes.Eye` is one eye design that every view draws from. It's opt-in: a character whose profile is meant to look different keeps its hand-drawn eyes.

```python
from rigkit.eyes import Eye

EYE = Eye(30, 44, pupil=(0.45, 0.45), pupil_at=(0.2, 0.15), shine=0.35)   # radii, pupil size and place, highlight
l, r = EYE.at(240, 240), EYE.at(360, 240)                    # front: {'white': [...], 'pupil': [...]}
P['eye-white-l'], P['pupil-l'] = l['white'], l['pupil']
near = EYE.at(330, 240)                                      # a turned head's near eye keeps the front design
far = EYE.far(262, 236, foreshorten=0.55, occlude=[NOSE])    # the far eye: narrower, cut where the nose covers it
```

The outline width doesn't change with `foreshorten`, so line weights match. `Eye(..., white=None)` is a solid eye (the scout's). `Eye.art(eye)` gives one list of elements.

`draw.py --turn` shows the views side by side at game size, open and blinking, with views named `*side*` or `*quarter*` also mirrored. It also reports any eye that the art drawn over it (a hat brim, a fringe, a nose) hides by more than a fifth (`Character.eye_cover()`).

### Top-down characters and props

**Top-down characters** are seen from above at a slant, the way most 2D games show them. `rigkit.topdown` (Python) builds three views: `down` (facing the camera), `up` (its back) and `side` (facing right). The `topdown` preset adds:

- **A `facing` input that picks the view, whatever the state:** 0 down, 1 up, 2 right, 3 left (the side view mirrored). Every state plays in every direction, so there's no `walk-up`, `walk-down`.
- **States:** idle, walk, run, action (the right arm winds up and swings), hurt, cheer and ride.
- **A centre anchor and room on all four sides.** The box's centre is the character's place, and the Rive artboard has margin all round.

- **Depth from behind:** in the up view the arms are drawn behind the body, so a swinging arm or one reaching forward for the reins is hidden by the back instead of hanging over it (`topdown.up(U, J, arms='front')` puts them back on top). Hands are art of their own (`hand-l`, `u-hand-l`, `s-hand-n`, ...), in parts the poses can hide; `hands=False` hides the up view's hands at rest. `u-coat` is a rear coat or cloak layer drawn over the arms and the body.
- **Ears** (`ear-l`/`-r`, `u-ear-l`/`-r`, `s-ear-n`, `s-ear-f`) sit in the head part behind the skull, with the hat and scarf over them: draw each ear's root well inside the head, so only the part that sticks out shows. In the side view the far ear goes behind the head and the near ear on it.
- **`ride`**: a seated state with both hands forward on the reins, after the six above.

Start one with `rigkit init <name> --topdown`. `examples/scout` is the same drawing. The art and joint names are listed at the top of `python/rigkit/topdown.py`. The shadow stays on the ground; bobs and squashes move the body, which carries the head and arms, while the feet stay planted.

**Props** (chests, doors, coins, plants) don't need a preset. Build the tree with `Part` yourself and give the prop its own states and poses on its config entry. `examples/chest` is a chest that opens and rattles:

```js
characters: [
  { rig: 'characters/scout/scout.rig.json', ...require('rigkit/presets/topdown') },
  { rig: 'props/chest/chest.rig.json', ...require('./props/chest/anim') },   // {states, poses, anchor, margin}
],
```

**A character that turns to face where it's going** (a car, a top-down shooter) needs only one view: rotate the container in your app.

### The project config (`rigkit.config.js`)

```js
const biped = require('rigkit/presets/biped');

module.exports = {
  ...biped, // states, poses, switches, inputs
  characters: [
    { rig: 'characters/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6 }, riv: 'public/cat.riv' },
  ],
  out: 'rigkit-build',
  // stateMachine: 'Main', margin: { x: 40, top: 30, bottom: 0 }, anchor: 'bottom', blendMs: 110
};
```

Each character can override the project's `states`, `poses`, `switches`, `inputs`, `margin`, `anchor`, `stateMachine`, `viewModel` and `blendMs` on its own entry, so characters that move differently can share one project.

**`anchor`** says which point of the box is the character's place: `'bottom'` (the feet, on the bottom edge) or `'center'`. The runtime reports it as `puppet.anchor`; your app positions the container by it.

**States** have the form `{name: {view?, <switch>?: option}}`. Their order is the number the `state` input takes, so add new states at the end. `view` picks which view the state shows (default: the first).

**Poses** come from `poses(options)` and have the form `{state: {frames, loop, parts: {part: channels}}}`, at 60 frames a second.
- **Channels:** `rot` (degrees, clockwise), `x` and `y` (rig units from rest), `sx`, `sy`, `opacity`.
- **Values:** a number is held for the whole state. `swing(n, a, b, phase, ease)` swings back and forth n times. `keys([[t, v, ease], ...])` gives explicit keys. `repeat(n, keys)` plays keys several times over. `pair(name, s => ...)` mirrors a pose onto the left and right limbs, and `stride(name, ph => ...)` puts the far limb half a cycle behind the near one. All of these come from `rigkit/motion`.
- **Eases:** `inout` (default), `in`, `out`, `linear`, `hold`.

**Switches** have the form `{name: {default, options: {option: [parts]}}}`: each state shows one option's parts (the biped's `mouth`).

**Inputs** come from `inputs(options)` and come in three kinds:
- `{type, default, blend: {from, to, poses: [a, b]}}` mixes two poses by a number (gaze).
- `{type, default, toggle: {when: [op, value], on, off?, ms?}}` switches a pose on by a condition (heading, a held sign).
- `{type: 'number', default, views: [{view, mirror?}, ...]}` picks the view by its value (an index into the list), whatever the state; states then ignore their own `view`. Only one input per character can do this.

**Per-character options:** `characters[].options` is passed to `poses()` and `inputs()`. The biped reads:
- `look`: how far the pupils move.
- `headLimit`: past this angle, a raised arm bends at the elbow so the paw clears a wide head.
- `simpleArms`: wave with the whole arm.
- `maskPark`: how far a parked mask rests from its place.

**The biped preset** (`js/presets/biped`) has 34 states:
- **Travel:** walk, run, crouch, pounce, climb.
- **Acting:** idle, wave, cheer, confused, embarrassed, startled, scared, tired, sleep, laugh, fall, hang, and more.
- **Stretching exercises:** ex-overhead, ex-side, ex-chin, ….

It also has the `mouth` switch and four inputs: `lookX` and `lookY` (0 to 100, 50 = straight ahead), `dir` (1 right, -1 left) and `holding` (true or false).

### What gets built

`rigkit build [--only name] [--config file]` writes these, per character. It stops before building anything if the Rive CLI isn't installed or signed in.

- **`<out>/<name>.riv`** is the Rive file your app ships, published (signed) by the Rive CLI on your machine. It's copied to `riv` too, if the character sets it. On a Free Rive plan the file carries Rive's watermark splash.
- **`<out>/<name>.riv.json`** is its stamp, written only after a successful publish (and copied next to `riv`):

  ```json
  { "rigkit": "0.3.0", "name": "cat", "artboard": "Cat",
    "scene": "sha256:…", "riv": "sha256:…", "published": "2026-11-30T00:11:16.016Z" }
  ```

  `scene` hashes the `scene.rml` the `.riv` was published from, and `riv` hashes the file itself. `rigkit check` regenerates the scene from the current `rig.json` and config and compares, so a `.riv` counts as stale as soon as either changes, built or not. The art module carries the same hash (`art.meta.rive.scene`), so the runtime can tell when a `.riv` doesn't match its art.

- **`<out>/<name>.rigkit.js`** holds the metadata the runtime needs and the SVG fallback. It registers `rigkit.art.<name> = {svg, css, meta}` and is also loadable with `require()`. The SVG nests one `<g class="p-<part>">` per part. The CSS plays each state as keyframes sampled from the same keys and easings Rive uses; toggles and blends work through attributes and CSS variables the runtime sets. `meta` lists the states, the inputs, the Rive frame and the scene hash.
- **`<out>/<name>/scene.rml`** is Rive markup. The Rive CLI verifies it and renders `build/<name>.png`. It contains:
  - one artboard, holding a box with room round it (`margin`) for squashes and tails;
  - one state machine (`stateMachine`) whose layer 1 cross-fades between states by the `state` number;
  - one layer per input;
  - a view model of the same name, with `state` and each input as properties.

Skipping Rive has to be explicit, and it's loud:
- `--no-publish` has the Rive CLI check the markup but publishes nothing.
- `--svg-only` skips the Rive CLI altogether.

Both end with a warning that lists every `.riv` now out of date. The old flags still work: `--no-rive` means `--svg-only`, and `--publish` is now the default.

### In a page

```html
<script src="https://unpkg.com/@rive-app/canvas@2.51.0"></script>
<script src="rigkit/js/runtime/rigkit.js"></script>
<script src="rigkit-build/cat.rigkit.js"></script>
<div id="cat" style="width: 120px"></div>
<script>
  const cat = rigkit.puppet(document.getElementById('cat'), rigkit.art.cat, {
    riv: 'rigkit-build/cat.riv',
    strict: location.hostname === 'localhost', // dev and tests: Rive problems are errors
  });
  cat.setState('walk');
  cat.set('dir', -1);        // heading left
  cat.set('lookX', 80);      // eyes right
  cat.set('holding', true);  // a paw up
</script>
```

The container sets the width, and the character stands on its bottom edge; squashes and raised arms may draw outside it.

- **Rive:** load `@rive-app/canvas` first and always pass `{ riv: url or ArrayBuffer }`. While the file loads, the SVG stands in.
- **`strict: true`** (development and tests): no `riv`, no Rive runtime, a load error, a load slower than `strictTimeout` (default 8000 ms), or a `.riv` whose stamp doesn't match the art counts as an error. You get a `console.error`, `onError(error)` and a red marker over the character, instead of a quiet switch to the SVG.
- **Without `strict`** (production), the same problems fall back to the SVG with a `console.warn`. Pass `fallback: true` only where you show the SVG on purpose, e.g. a browser that can't run Rive.
- **Shadow DOM:** pass `{ styleRoot: shadowRoot }` so the CSS lands inside it.

### Using rigkit correctly

This section is for AI assistants (and people) working in a project that uses rigkit.

- **Rive is the product.** What ships, what you test and what you demo is the `.riv`. The SVG in `<name>.rigkit.js` is an emergency fallback, not a second way to do the work.
- **Publishing needs the user's own `rive login`.** It's a required step, and only the user can do it: never sign in, or enter credentials, for them. If `rigkit build` says the Rive CLI isn't signed in, stop. Tell the user to run `rive login` and then `rigkit build`, and don't report the art work as done. Never reach for `--no-publish` or `--svg-only` to get past it, and never treat the SVG as a substitute.
- **Test against the `.riv`.** Use the demo page, or your app with `riv` set and `strict: true`. Something that looks right only in the SVG isn't done.
- **Run `rigkit check` before calling art work finished.** It must pass. When it fails, the `.riv` doesn't match the rig, even if `scene.rml` and the SVG look up to date.
- **After changing `draw.py`, the poses or the config:** run `python3 draw.py`, then `rigkit build`, then `rigkit check`.
- **AI reference images cost the user money and need their own key.** Use the configured provider (`rigkit source providers`), and confirm before making many images. Never ask for a key in chat or write one to a file. Without a key, ask the user which provider they want, or have them make the image themselves and `rigkit source import` it.
- **The SVG fallback is for real emergencies only:** a browser where Rive can't run, or a failed load in production. Never use it in a safe test or dev environment.

### Source artwork: images, video frames and AI

The reference you draw over can come from a still image, a frame of a video, or an image generator, started from a prompt or from that image or frame. The command line and the editor's **Source** page do the same steps and keep them in one record, `<character>/source/source.json`, so you can switch between them:

```bash
rigkit source import characters/bean sketch.png                    # a still image
rigkit source import characters/bean walk.mp4 --time 0:02.4        # a video, and a frame of it
rigkit source frame characters/bean --frame 61                     # another frame, by index (or --time)
rigkit source generate characters/bean --provider openai --turnaround --prompt "a round blue bean with tiny feet"
rigkit source generate characters/bean --prompt "the same bean, waving" --reference base   # from the chosen image
rigkit source choose characters/bean g1:3                          # image | frame:<N> | <generation>:<n>
rigkit source use characters/bean --view front --stage 700x1000    # → reference-front.png
rigkit source use characters/bean --view side --column 2/2          # the second view of a turnaround sheet (cut at the gap between views)
rigkit source status characters/bean
```

- **Video:** needs `ffmpeg` and `ffprobe`. A frame chosen by index or by time is the same exact frame, and each is kept as `source/frames/frame-<index>.png`.
- **The Source page** (`rigkit editor`, then *Source artwork…*): drop in a file, scrub the video frame by frame (← →), generate alternatives, click one to choose it, and make the reference.
- **`use`** trims a plain background, fits the image onto the stage standing on the bottom margin, and saves it as `reference-<view>.png` beside `draw.py`, ready for `draw.py --preview` and the editor. The record keeps the media, every picked frame, every generation (prompt, reference, alternatives) and which image each reference came from, so you can go back and choose again.

#### AI reference images

rigkit has two image providers built in. Both use **your own API key**, and each image they make is billed to your account:

| Provider | Key (you set it) | Default model | With `--reference` |
|---|---|---|---|
| `openai` | `OPENAI_API_KEY` | `gpt-image-2.6-sunburst` | the edit endpoint, with the image as a reference |
| `gemini` | `GEMINI_API_KEY` | `gemini-nano-banana-2.1` | the image sent along with the prompt (it answers with JPEG) |
| `placeholder` | none | test cards, no AI | the image pasted on the card |

- **Keys:** set the key in the shell you run rigkit from (`export OPENAI_API_KEY=...`), or in a `.env` file next to `rigkit.config.js`. `rigkit init` adds `.env` to `.gitignore`, and rigkit warns if a `.env` isn't ignored. rigkit only reads keys. It never writes them to the config, `source.json`, logs or the editor page, and it takes them out of error messages. Generation runs in the localhost server, so the browser never sees a key. Don't paste a key into a chat with an assistant.
- **Choosing a provider:** `--provider`, or `generate: 'openai'` (or `'gemini'`) in `rigkit.config.js`. `rigkit source providers` shows which have a key.
- **Models:** `--model` or `RIGKIT_OPENAI_MODEL` / `RIGKIT_GEMINI_MODEL` pick another model, e.g. a cheaper one or one your account has.
- **`--turnaround`** (or `--turnaround topdown`) treats the prompt as a description of the character and sends the request rigkit draws from best:
  - a model sheet with a front view and a side view facing right (top-down: down, up and side), the same proportions in each;
  - flat colours, a bold even outline, no shading, a plain white background;
  - the arms a little away from the body;
  - an original character, not resembling any existing one.

  The record keeps both your description and the full prompt. The editor's Source page has the same provider and turnaround pickers.
- **Cost:** `--count` defaults to 2 alternatives, and the editor asks before making more than 2 with a paid provider. For trials, `--quality low --shape square` is OpenAI's cheapest setting (about a cent an image).
- **Gemini on the free tier:** Google's free tier gives no image model any quota, so Gemini answers "quota exceeded" until billing is enabled for the key in Google AI Studio. With billing on, the default model is the cheapest Gemini image model (about $0.034 an image at 1K).
- **Your own command:** set `generate: 'python3 tools/gen.py'` in `rigkit.config.js` (it runs from the config's folder), or set `RIGKIT_IMAGE_COMMAND`. The command gets `RIGKIT_PROMPT`, `RIGKIT_COUNT`, `RIGKIT_OUT` (a folder) and `RIGKIT_REFERENCE` (an image path, or empty) in its environment. It writes PNG, JPEG or WebP files into `RIGKIT_OUT`; `templates/generate-placeholder.py` is an example.
- **Without an API:** make the image in any tool you like (ChatGPT, an image app, a drawing), then `rigkit source import` it.

### The editor

**Turn sheet:** `python3 draw.py --turn` writes `preview-turn.png`. It shows every view, with the side views also mirrored, at the stage size and at the size the game shows them (one rig unit = one pixel, plus an enlarged copy), open and blinking. Ears, eyes or hands that pop as the character turns show up there before export.

```bash
python3 characters/bean/draw.py --parts   # parts/<part>.svg + layout.json
rigkit editor                             # http://127.0.0.1:8791
```

It shows every part over the reference, with menus for each view and each expression:
- **Moving parts:** drag to move, the wheel to scale, Shift+wheel to rotate, `[` `]` to restack, Ctrl/⌘+S to save `parts/layout.json`.
- **Hide** (H) hides the selected part until you press Show hidden, so you can see what it covers (an arm behind the back, an ear behind the head). It isn't saved. Parts are listed in the order they're drawn: a part whose art goes both under and over its children (a head with ears behind it and a nose in front) comes out as `head`, `head-2`, ….
- **Edit shapes…** splits a part into pieces, recolours it, edits its points, or draws new shapes; this saves the part's SVG and keeps the original as `.orig.svg`.
- **Undo:** Ctrl/⌘+Z undoes. In the layout, Shift+Ctrl/⌘+Z redoes, and undoing a shape Save also writes that part's SVG back as it was. In Edit shapes, Undo takes back pen points one at a time while drawing. Each part keeps its own history for the page session, so after you Save and reopen it, Undo can still step back to the earlier shapes (Save writes them back). If there's nothing left to undo, the editor says so.

The editor works on `parts/`. Carry the changes you want to keep back into `draw.py`, which stays the source.

### The Claude Code skill

```bash
rigkit skill
```

This copies `skill/rigkit/SKILL.md` into `.claude/skills/rigkit/`. Claude Code then knows the whole process: asking for a reference turnaround, drawing over it in code with clean joints, the preview checks, building, checking every state in the demo, and wiring the character into an app.

## Repository layout

```
python/rigkit/     vec.py (drawing helpers), character.py (Character, Part, Mask, export, previews,
                   editor parts), biped.py (the two-view biped tree), topdown.py (the
                   three-view top-down tree), preview.py
js/lib/            states.js (resolves poses), rive.js (RML + Rive CLI), svg.js (SVG + CSS keyframes),
                   rml.js (markup writer), motion.js (swing, keys, pair, ...), config.js, serve.js
js/presets/biped/  states, poses, switches and inputs for two-legged characters
js/runtime/        rigkit.js: the browser runtime (SVG and Rive puppets)
js/presets/topdown/  states, poses and the facing input for top-down characters
bin/rigkit.js      the command line: init, build, demo, editor, skill
editor/            the parts editor (served by `rigkit editor`)
demo/              the demo page (served by `rigkit demo`)
skill/rigkit/      the Claude Code skill
templates/         the starter characters `rigkit init` writes (draw.py; topdown.py for --topdown)
examples/          the TomStretch cat and mouse, the top-down scout, and a chest prop;
                   rigkit.config.js builds them
```

## License

MIT. The example characters are from TomStretch, by the same author.
