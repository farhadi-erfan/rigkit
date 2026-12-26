// rigkit as an MCP server (Model Context Protocol): an agent or harness drives a
// project through the same code the CLI and the studio use.
//
//   rigkit mcp [dir]                        stdio (a local agent starts it)
//   rigkit mcp [dir] --http [--port 8792] [--host 127.0.0.1] [--base /x]
//                                           HTTP; needs a bearer token from
//                                           RIGKIT_MCP_TOKEN or --token-file
//   rigkit editor ... --mcp                 the studio's server also answers
//                                           MCP at <base>/mcp (same token rule)
//
// Tools wrap the CLI commands (js/lib/cli.js, which calls ops.js and the
// edit writers), so an edit made here writes the same files a CLI or studio
// edit does, and an open studio shows it (it watches the project's edit files).
// Paid assistant calls (rigkit ask) are not exposed: the connected agent is
// the assistant.
'use strict';
const ACT = require('./actions');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KIT = path.join(__dirname, '..', '..');
const VERSION = require('../../package.json').version;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const argsProp = (what) => ({ type: 'array', items: { type: 'string' }, description: what });
const TOOLS = [
  { name: 'rigkit_characters', description: 'The project\'s characters (rigkit.config.js): name, folder, rig, whether it has parts and a draw.py, and whether its outputs are up to date.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'rigkit_status', description: 'What `rigkit check` sees: every output (art, app copies, runtime, behavior files and outputs, renames) and what is wrong with it. ok is false until rigkit_build fixes it.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'rigkit_build', description: '`rigkit build` (one character, or all): the animated SVG art, the app copies, the runtime and behaviors. Returns the log and exit code.', inputSchema: { type: 'object', properties: { character: { type: 'string', description: 'one character; omit for all' } }, additionalProperties: false } },
  { name: 'rigkit_rig', description: 'The Rig tab (joints and views): args ["show", "--json"] | ["pivot", part, x, y] | ["reset", part] | ["view", "list", "--json"] | ["view", "add", name, "--from", view, "--input", "facing", "--mirror", "--tracks", "reuse"|"copy"] (a clone of a view with its parts renamed name_*, put on the facing input after the existing values, mirrored next; reuse: moves with the original; copy: its own keys) | ["view", "rm", name]. Rig units.', inputSchema: { type: 'object', properties: { character: { type: 'string' }, args: argsProp('the `rigkit rig <character>` arguments; default ["show", "--json"]') }, required: ['character'], additionalProperties: false } },
  { name: 'rigkit_parts', description: 'Colour variants: ["slots"] | ["slot", name, "--colors", "#a,#b"] | ["slot", name, "option", opt, "#c,#d"] (the game picks per copy: setColors({name: opt}) or randomColors()). The Parts tab: args like the CLI\'s `rigkit parts <character> ...`: ["list", "--view", "side", "--json"] | ["labels", "--json"] | ["label", part, "Near arm"] (the studio\'s layer name; the id stays) | ["label", part, "--clear"] | ["paths", part] | ["paint", part, "0", "--fill", "#c9813f", "--stroke", "none", "--width", "2"] (one path, numbered as paths lists them, in every state; edits/paint.json) | ["paint", part, "0", "--clear"] | ["palette", "#7c7993", "#c9813f"] (one colour for another on every path) | ["palette", "#7c7993", "--clear"] | ["paints", "--json"] | ["rename", part, new] | ["split", part, "--paths", "1,3", "--name", new] | ["parent", part, newParent] (moves the part and its children under newParent, same view; rest pose and drawing slot kept) | ["parent", part, "--clear"] | ["move", part, "--dx", "4", "--dy", "-2"] | ["scale", part, "--by", "1.1"] | ["rotate", part, "--by", "5"] | ["mirror", part] | ["order", part, "--front" | "--back" | "--before", p | "--after", p] | ["shapes", part, "move"|"scale"|"rotate", "0,1", ...] | ["path", part, "0", "--d", "M0 0L10 0L10 10Z"] (one path outline, stage pixels, in every state; the part shapes become an edit) | ["path", part, "0", "--d", "M...", "--expression", "pounce", "--state", "jump"] (that outline only in the pounce look of the part, a shape variant made from its art if new; jump shows it) | ["variant", part, "pounce", "--state", "jump"] (make or show a look; "drawn" with --state shows the drawing; "--drop" removes it) | ["variants", "--json"] | ["key", part, "open"] (a key shape: the part becomes a dynamic layer whose drawing blends smoothly into it; a copy to move the points of, never adding or removing them) | ["path", part, i, "--d", "M...", "--key", "open"] (edit a key shape) | ["key", part, "open", "--drop"] | ["keys", "--json"] (each key shape, its part, whether it blends, the states keying it) | ["edited", "--json"] (edited parts, and whether draw.py draws them differently since) | ["revert", part] (back to the drawing) | ["keep", part] | ["expressions", "list"|"add"|"set-default", ...] | ["hands", "--size", "1.2"?, "--color", "#f6f1e6"?] (a hand with a palm and a back on every arm; expressions handL and handR, whose side follows the forearm unless a state picks one) | ["hands", "remove"] | ["redraw"] | ["relink", old, new]. Parts follow the drawing code: after you change draw.py, rigkit_build (or args ["<char>", "redraw"]) draws it again, and parts edited by hand keep their edits. If the drawing now names a part differently, the answer says which new part looks like the old one: args ["<char>", "relink", "<old>", "<new>"] keeps its key, so its animation, pivots, labels and edits carry over (ask the person first if unsure it\u2019s the same part).', inputSchema: { type: 'object', properties: { character: { type: 'string' }, args: argsProp('the `rigkit parts <character>` arguments') }, required: ['character', 'args'], additionalProperties: false } },
  { name: 'rigkit_anim', description: 'The Animate tab: args like `rigkit anim <character> ...`: ["states", "--json"] | ["show", state, "--json"] | ["limbs", "export", "--out", "file.ayish"] / ["limbs", "import", "file.ayish", "--replace"?] (saved limb choices as a shared file, for a character built the same way: same view by name, else the same kind) | ["export", "walk,run" or "all", "--out", "file.ezati"] (animations as a shared file, each part with its body role) | ["export", "walk", "--bvh", "walk.bvh", "--view"?, v] (one animation as BVH for 3D tools: the parts as joints, body parts with the usual skeleton names) | ["import", "file.ezati", "--state", "walk"?, "--as", name?, "--replace"?] (a shared file\u2019s animations onto this character: same part names first, then by body role; saved as a version first) | ["copy", state, "--to", "a,b" or "all", "--as", name?, "--parts", "p,q"?, "--scale", "0.8"?, "--replace"?] (the state\u2019s keys onto other characters, for the parts they share; each target saved as a version first) | ["key", state, part, "--at", "30", "--rot", "-150", "--ease", "out"] (--at: a frame, 500ms, 0.5s or 0.5t; values --rot --x --y --sx --sy --scale --opacity; a dynamic layer\u2019s key shapes: --shape open:0.8,smile:0.2, 0 the drawing to 1 the key shape, blended smoothly) | ["unkey", state, part, "--at", "30"] | ["set", state, part, "--rot", "12"] (a held value; on an animated channel it replaces the keys with that one value; with "--at", a key there where the channel is animated; "--autokey" keys a held one) | ["stopwatch", state, part, "rotation", "on"|"off", "--at", "30", "--yes"] | ["reset", state, part, "scale"] | ["ease", state, part, "rotation", "easy"|"easeIn"|"easeOut"|"linear"|"hold", "--at", "30" | "--all"] (the After Effects keyframe assistants: easy = slow into and out of the key, easeIn = slow arriving, easeOut = slow leaving) | ["timing", state, "--json"] (rows: part, channel, segment, start, duration in 60 fps frames, from, to, easing) | ["timing-set", state, part, channel, segment, "--duration", "500ms", "--ease", "out"] (also --start, --from, --to) | ["from-clip", videoPath, "--point", "x,y", "--pivot", "x,y", "--json"] (timing from a reference clip: moves with easing, overshoot and spring; add "--apply", "--state", s, "--part", p to key them; needs ffmpeg) | ["from-mocap", "clip.bvh", "--state", "walk", "--cycle", "--apply"] (motion capture onto the side view, or "--view", "front" for sideways moves like a wave or cartwheel: BVH or Stick Nodes .nodemc/.stknds/.nodes ("--drawn", "front" for face-on stick clips; "--clip"/"--figure" N pick one), or FBX/glTF/DAE through the user\u2019s Blender; maps joints to parts by name (--map with JSON part-to-joint names overrides), --cycle finds one loop, --facing left mirrors; reports how far the actor travels per loop) | ["new-state", name, "--from", state] | ["inputs", "list"|"add"|"remove", ...].', inputSchema: { type: 'object', properties: { character: { type: 'string' }, args: argsProp('the `rigkit anim <character>` arguments') }, required: ['character', 'args'], additionalProperties: false } },
  { name: 'rigkit_behavior', description: 'The Behavior tab: target is a character (its own behavior.json) or a project behavior by name or path; args like `rigkit behavior <target> ...`: ["show"] | ["graph"] (Mermaid) | ["validate"] | ["run", "--events", "shake@3000", "--vars", "k=v", "--seed", "1", "--json"] (simulated time, stubbed actions) | ["node", "add"|"rm"|"rename"|"set"|"start", ...] | ["edge", "add", from, to, "--on", "event", "--event", e] | ["edge", "rm", n] | ["step", "add", node, "state", actor, state] | ["step", "rm"|"move", ...] | ["export", "--out", "file.modiri"] / ["import", "file.modiri", "--replace"?, "--map", "old=new"?] (a behavior as a shared file: its one character plays as the target; the old one is kept as a version). Steps and edges count from 1. "to": "<back>" returns to what an interruption interrupted.', inputSchema: { type: 'object', properties: { target: { type: 'string' }, args: argsProp('the `rigkit behavior <target>` arguments; default ["show"]') }, required: ['target'], additionalProperties: false } },
  { name: 'rigkit_source', description: 'The Generate tab\'s record for a character (source/source.json): its gallery of generations (prompts, providers, dates, notes, picks; images made elsewhere too), the chosen image and the reference images made from it. step "status" (the record as JSON) | "choose" (pick: "g3:1", "image" or "frame:<n>") | "use" (fit the chosen image onto the stage as reference-<view>.png: view, stage [w, h], column [i, n]) | "mark" (id, notes, picked [n...]). No paid step: generating images is the studio\'s Generate (the user picks the provider).', inputSchema: { type: 'object', properties: { character: { type: 'string' }, step: { type: 'string', enum: ['status', 'choose', 'use', 'mark', 'import'] }, url: { type: 'string', description: 'import: the image to download (http/https, at most 30 MB) as a style reference; the chosen image stays' }, file: { type: 'string', description: 'import: an image on this machine instead' }, licence: { type: 'string', description: 'import: its licence or terms, as the source states them' }, args: { type: 'array', items: { type: 'string' }, description: 'instead of step and its fields, like the other tools: ["choose", "g7:1"], ["use", "front", "--column", "1/3"], ["mark", "g7", "--notes", "…"]' }, pick: { type: 'string' }, view: { type: 'string' }, stage: { type: 'array', items: { type: 'number' } }, column: { type: 'array', items: { type: 'number' } }, id: { type: 'string' }, notes: { type: 'string' }, picked: { type: 'array', items: { type: 'integer' } } }, required: ['character', 'step'], additionalProperties: false } },
  { name: 'rigkit_new_character', description: 'Start a new character in this project: rigkit\u2019s starter figure in characters/<name>/ (draw.py, its rig and parts), added to rigkit.config.js, so the studio can open it at once. It is drawn in the project\u2019s views (rigkit_project show: views.drawn, each with its kind: front, quarter, side, back, down, up, downQuarter, upQuarter); views of a diagonal kind start as copies to redraw. kind "topdown" only forces a top-down figure in a project without views. Then reshape it with rigkit_parts, or generate reference images for it in the studio\u2019s Generate (rigkit_source keeps its gallery).', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'lowercase letters, digits and -' }, kind: { type: 'string', enum: ['side', 'topdown'] } }, required: ['name'], additionalProperties: false } },
  { name: 'rigkit_generate', description: 'Make reference images for a character with the project\u2019s image provider (OpenAI or Gemini, with the project\u2019s key; paid per image), into its Generate gallery. Use it when the user wants images or style ideas; never draw them yourself. prompt: a complete prompt (who, style, look; for a sheet to rig from, use turnaround "project" so it asks for the project\u2019s views left to right on one baseline). count 1-4. provider: "openai", "gemini" or "placeholder" (free cards, for trying the flow); default the project\u2019s. turnaround "project" (the usual) adds rigkit\u2019s turnaround wording for the project\u2019s views, left to right in their order; "biped" (front + side) and "topdown" (down, up, side) are the older fixed sheets.', inputSchema: { type: 'object', properties: { character: { type: 'string' }, prompt: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 4 }, provider: { type: 'string' }, reference: { type: 'boolean', description: 'start from the character\u2019s chosen image (an imported photo or a picked generation)' }, references: { type: 'array', items: { type: 'string' }, description: 'several references, in order: "chosen", "g7:1" (a gallery image), or an imported reference\u2019s name ("poster.jpg"; see rigkit_source status, refs). Say in the prompt what each is for ("image 1 is the costume, image 2 the style")' }, turnaround: { type: 'string', enum: ['project', 'biped', 'topdown'] } }, required: ['character', 'prompt'], additionalProperties: false } },
  { name: 'rigkit_reference', description: 'Set up one view of an image as what the character is drawn over in Parts (reference-<view>.png beside draw.py; Parts shows it under the drawing). pick: the image, e.g. "g5:1" (else the chosen one). view: one of the character\u2019s views (rigkit_characters lists them, copies included); with no view, the first view still without a reference. column "i/n" takes one view of a sheet with several side by side, e.g. "2/3" for the second of the project\u2019s three views. Open studios switch to it live.', inputSchema: { type: 'object', properties: { character: { type: 'string' }, view: { type: 'string', description: 'one of the character\u2019s views; left out: the one the column picks, else the first without a reference' }, pick: { type: 'string' }, column: { type: 'string', description: 'one of several views side by side, "i/n" (e.g. "1/3")' }, row: { type: 'string', description: 'one band of a sheet with rows, "i/n" from the top (e.g. "1/2": the views above a parts row)' }, crop: { type: 'array', items: { type: 'number' }, description: '[x0, y0, x1, y1]: a box as fractions of the image, applied first' } }, required: ['character'], additionalProperties: false } },
  { name: 'rigkit_project', description: 'The project\u2019s settings (rigkit.project.json beside rigkit.config.js, shared with the studio\u2019s \u24d8 dialog and the CLI): views.drawn: the views every character is drawn in ([{name, kind}], kinds front, quarter, side, back, down, up, downQuarter, upQuarter; perspective follows from them), the AI setup (mode harness/keys/none, images auto/harness/provider/none), the camera directions every character must have (views.required, with views.map from a direction to an authored view or "<view>:mirror", and fallbacks), and per-character eye rules (characters.<name>.eyes: [{views, near, far, occluder, expect: partial|visible|hidden}]). action "show" (default) returns the settings and which keys are set (never their values); "check" lists each character\u2019s missing required directions and unverified three-quarter views; "eyes" renders the far eye with and without its occluder on each annotated view and frame (needs a build and the render setup) and reports a missing, fully hidden or fully exposed eye; "set" merges settings in (a perspective or required-direction change returns warnings first: send confirm true to save); "remove" takes a character out of the project (its folder to .rigkit/trash, its config line removed); "start" gives a character that isn\u2019t drawn for this project yet (check says state not-drawn: imported for another setup, its old drawing in imported/ and a picture of it in its references) rigkit\u2019s starter for this project\u2019s setup, in the folder the config names, then runs the project\u2019s build step (settings.make: the command that makes the config\u2019s rig from <name>.rig.json, for projects whose rigs are made by their own script). File names always come from the config: don\u2019t guess them. Only you or the user decide art: these checks report, they don\u2019t redraw. "accept" marks a finding as intended when the user says the art is deliberate (later checks list it apart; leave that art alone); "unaccept" removes the mark.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['show', 'check', 'eyes', 'set', 'remove', 'start', 'accept', 'unaccept'] }, settings: { type: 'object' }, mark: { type: 'object', description: 'accept/unaccept: {check: "eyes"|"gait", view?, kind?, note?} for character; only when the user says the art is deliberate', properties: { check: { type: 'string', enum: ['eyes', 'gait', 'views'] }, view: { type: 'string' }, kind: { type: 'string' }, note: { type: 'string' } } }, confirm: { type: 'boolean' }, character: { type: 'string' }, characters: { type: 'array', items: { type: 'string' } }, states: { type: 'array', items: { type: 'string' } }, frames: { type: 'array', items: { type: 'integer' } } }, additionalProperties: false } },
  { name: 'rigkit_versions', description: 'A character\u2019s versions: snapshots of its own work (draw.py, rig, parts, studio edits, poses, behavior; not its gallery) kept in the project, plus, in a git project, the commits that touched it ("git:<sha>"). One is saved automatically before your first edit to a character in a working stretch, before an import and before a restore, so the user can undo what you did. args: ["list"] | ["save", "a note"] | ["compare", "<a>", "<b>"(default "now"), "--state", "walk", "--frame", "10", "--view", "2"] (renders both side by side and lists the files and parts that differ) | ["restore", "<id>"] (saves the current state first) | ["note", "<id>", "text"] | ["rm", "<id>"]. Before a fix that touches many characters or art that may be deliberate: save a version, say what you will change, and let the user compare.', inputSchema: { type: 'object', properties: { character: { type: 'string' }, args: { type: 'array', items: { type: 'string' } } }, required: ['character'], additionalProperties: false } },
  { name: 'rigkit_files', description: 'For big edits to one character of a project saved as one project file: open lays the character out as plain files (draw.py, rig, poses, parts, behavior) in a folder (it says where) for you to edit with your own file tools; status lists what you changed; save checks the changes (JSON must parse, Python must parse, a changed drawing must run, the character must build) and takes them back, merging with edits made since you opened it, or refusing a clash (then close with force, open again and redo). close drops the folder. For small edits the other rigkit tools are simpler. A project kept in folders needs none of this: edit its files where they are.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'status', 'save', 'close'] }, character: { type: 'string' }, to: { type: 'string', description: 'open: a folder of your own instead of the default' }, build: { type: 'boolean', description: 'save: false skips the build check (still parses)' }, force: { type: 'boolean', description: 'close: drop unsaved changes' } }, required: ['action'], additionalProperties: false } },
  { name: 'rigkit_labels', description: 'Keys and labels. Everything in a project (characters, parts, animations, expressions and their options, shape keys, scenarios and their actors, behavior nodes, project inputs, actions, events and vars) has a key, which files, references and app code use and which never changes, and a label, which is what people see: any text. To rename something, set its label (action label): nothing that refers to it changes. action list: every key and label (give character for its parts, animations, expressions, options and shapes; without it, the project\u2019s characters, scenarios, inputs, actions, events and vars). action label: kind, key (or its current label), label ("" goes back to the one made from the key), plus where it is: character (part, state, expression, option, shape), expression (option), scenario (actor), behavior (node, when there are several). action rekey: changes a key on purpose and rewrites every file that uses it (character, part, state, expression, option, scenario, actor, node; a key from the project\u2019s code can\u2019t change). A character\u2019s key moves its folder, rig, drawing code, config line, built file, scenarios, behaviors and versions: only when the person asks for a different key, since app code using the old key won\u2019t follow.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'label', 'rekey'] }, kind: { type: 'string', enum: ['character', 'part', 'state', 'expression', 'option', 'shape', 'scenario', 'actor', 'node', 'input', 'action', 'event', 'var'] }, key: { type: 'string' }, label: { type: 'string' }, to: { type: 'string', description: 'rekey: the new key' }, character: { type: 'string' }, expression: { type: 'string' }, scenario: { type: 'string' }, behavior: { type: 'string' } } } },
  { name: 'rigkit_history', description: 'A project saved as one project file keeps every edit (yours, the person\u2019s in the studio, a command\u2019s). action list: the edits, newest first, with an id each. undo: takes back one edit (id; the newest by default), leaving pieces that changed again since; undoing an undo redoes it. back: the whole project as it was just after an edit (id). Undo and back are edits too, so they can be undone. A project kept in folders has no history here (use rigkit_versions).', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'undo', 'back'] }, id: { type: 'integer' }, limit: { type: 'integer' } }, additionalProperties: false } },
  { name: 'rigkit_scenario', description: 'Scenarios: several of the project\u2019s characters on one stage on a timeline, like a video editor\u2019s sequences (scenarios/<name>.json; the studio\u2019s Scenarios tab shows and edits the same, live). args like `rigkit scenario …`: ["list"] | ["new", name, "--duration", "8", "--width", "1920", "--height", "1080", "--fps", "24"] | ["set", name, "--backdrop", file, "--backdrop-box", "x,y,width,height"] (the backdrop picture, and where it goes on the stage; "" fills the frame) | ["show", name, "--json"] | ["nest", name, "add", other, "--at", s, "--from", s, "--to", s, "--x", px, "--y", px, "--scale", k] / ["nest", name, "set"|"rm", id] (another scenario played inside this one, its own from-to starting at --at) | ["export", name, "--hatami", "f.hatami", "--no-characters"?] / ["import", "f.hatami", "--id", new?] (a scenario as a file to share, with the scenarios inside and its characters) | ["actor", name, "add", character, "--id", id?, "--x", px, "--y", px (where its feet stand), "--width", px, "--state", "idle"] | ["actor", name, "set", id, "--x", …, "--flip", "true"] | ["actor", name, "rm", id] | ["effect", name, "add", id, "--picture", file | "--text", "…" | "--box", "--x", px, "--y", px, "--width", px, "--size", px, "--fill", c, "--line", c, "--radius", px, "--screen"] (effects: pictures, text, boxes centred on x, y; key them like actors, and their text, colours and size too; --screen keeps a flash or fade still above everything) | ["effect", name, "set"|"rm", id, …] | ["clip", name, actor, t, state] (the state plays from t seconds until that actor\u2019s next clip; state "-" removes) | ["key", name, actor or "camera", prop, t, value, "--ease", "inout|linear|in|out|back|hold"] (actor props x y scale rot opacity z flip, or any of its character\u2019s inputs such as lookX; flip is true/false and switches at its key, so an actor can turn round; camera x y zoom rot shake) | ["unkey", name, target, prop, t] | ["marker", name, t, label] | ["caption", name, t, text, "--dur", "2"] | ["audio", name, "add", file, "--at", t] | ["library", "list", "--json"] / ["library", "add", file] / ["library", "share", name, file] / ["library", "replace", file, newFile] / ["library", "rm", file] (pictures and sounds kept once for every scenario: give "library:<file>" wherever a picture, backdrop or sound is asked for; look here before adding a file again) | ["shift", name, t, by] | ["check", name] | ["frame", name, t] (returns a picture of that moment) | ["export", name, "--html", "out.html", "--mp4", "out.mp4"]. Use the characters\u2019 own animation states (rigkit_anim states) for clips; build characters before they can be shown. To have another character play an actor\u2019s part: ["actor", name, "replace", actor, character] keeps its timing and puts the animations it uses on the new character by body part (same name, else same role; ones it has stay its own) and rebuilds it; add "--keep" to leave the actor and add a copy beside it played by the new character. ["actor", name, "dup", actor] copies an actor.', inputSchema: { type: 'object', properties: { args: argsProp('the `rigkit scenario` arguments') }, required: ['args'], additionalProperties: false } },
  { name: 'rigkit_export', description: 'A character as one .golzar file (the same container as a project file): its draw.py, rig, parts, studio edits, poses and behavior, plus its config entry and a manifest (views with their kinds, states). history true (the default) also packs its Generate gallery (prompts, test generations, imported references) and the assistant chats about it; false shares just the character. Written to out (default: <name>.golzar in the project folder). Build outputs stay out: the project that imports it builds them.', inputSchema: { type: 'object', properties: { character: { type: 'string' }, history: { type: 'boolean' }, out: { type: 'string', description: 'a path for the file, relative to the project' } }, required: ['character'], additionalProperties: false } },
  { name: 'rigkit_import', description: 'Bring a character in from a .golzar (or .zip) file made by rigkit_export / the studio\u2019s Export: unpacked into characters/<name>/, its draw.py pointed at this project\u2019s rigkit, added to rigkit.config.js, its parts drawn; its history joins this project\u2019s gallery and coordinator chat. name renames it (needed when the name is taken). Its views are matched to the project\u2019s by kind: the reply says which of the project\u2019s views it still needs drawn and which of its own the project won\u2019t ask for. Open studios switch to it live.', inputSchema: { type: 'object', properties: { file: { type: 'string', description: 'the .golzar path, relative to the project' }, name: { type: 'string' } }, required: ['file'], additionalProperties: false } },
  { name: 'rigkit_mocap', description: 'The motion library for rigkit_anim from-mocap: 232 clips that ship with rigkit (193 styled walks and runs from 100STYLE: chicken, old, robot, penguin, akimbo, neutral...; CMU walks: drunk, sad, happy, shy, scared, zombie, march, limp...; jumps, dances, kicks, waves, falls, sitting...), CMU\u2019s full catalog of 2,435 clips (an id like "91_09" downloads on first use) and BVH files in a folder. query: words to search (none lists what ships with rigkit). Then: rigkit_anim ["from-mocap", "<id>", "--state", "walk", "--apply"]; library loops are one cycle already, CMU clips want "--cycle" or "--from"/"--to". A take captured from a person (the studio\u2019s Animate \u2192 Motion library \u2192 Capture: webcam or video, tracked in the browser) is a <name>.pose.json file: from-mocap takes it like a clip, the body as keys and the face as the character\u2019s expressions over time and, smoothly every frame, the key shapes of its dynamic layers named for what a face does (open, smile, wide; on a mouth also ee, oo, oh, m, f: lip sync) ("--no-face" leaves the face alone; "--no-body" uses only the face, for lip sync). On a front view, hands the person put on their head or together land on the character\u2019s head or each other, whatever its proportions ("--no-reach" copies the angles only); feet the person kept on the floor stay planted ("--no-plant" turns it off). Which body part moves each part: ["limbs", "--view", v] lists them, ["limbs", part, "forearm L"|"head"|"none"|"auto", "--view", v] changes one, ["limbs", part, "whole arm R"] that part and the ones below it, ["limbs", "setup", "four-legs"|"swap"|"head-body"|"auto"] the whole body at once; all kept for later imports. Agents can track a video themselves: from-mocap takes a video file directly (tracked first; "--crop", "x,y,w,h" as fractions or pixels picks one person), or the CLI\u2019s rigkit capture <video> [--from --to --crop] writes the take. Only parts the camera saw are keyed; the notes name the rest.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, folder: { type: 'string', description: 'a folder of BVH files to search too' } }, additionalProperties: false } },
  { name: 'rigkit_gait', description: 'Check walks and runs (any state named walk/run/jog): planted feet that slide (eased, lifted or not matching the ground speed), views that step different distances, both feet up in a walk, arms swinging with the same-side foot, a front view whose face looks to one side, front/back feet drawn pointing sideways, feet hidden behind the body. No browser. Each finding has where and a fix; info has the measurements (stance share, travel per cycle) and which views were checked; coverage lists each state\u2019s checked views and those with no known travel direction (diagonals are read from names like downRight, or set options gait.axes.<view> = [dx, dy]). Run it after changing a walk, the feet or the face, and after updating rigkit.', inputSchema: { type: 'object', properties: { characters: { type: 'array', items: { type: 'string' } }, states: { type: 'array', items: { type: 'string' } } }, additionalProperties: false } },
  // Frames and verification (render.js / verify.js: headless Chromium, set up once with `rigkit render --setup`).
  { name: 'rigkit_render_frame', description: 'One frame of a character\'s built art as a PNG image (virtual clock: the same frame is pixel-identical every time). The animated SVG is the output; kind "rive" draws the optional Rive fallback export instead (only for a project that turned it on and has a .riv). Build first (rigkit_build).', inputSchema: { type: 'object', properties: { character: { type: 'string' }, state: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, kind: { type: 'string', enum: ['svg', 'rive'] }, size: { type: 'integer', minimum: 64, maximum: 1024 }, engine: { type: 'string', enum: ['auto', 'chromium', 'resvg'] }, view: { type: 'string', description: 'play the state on this view (e.g. quarter), without changing the character' }, inputs: { type: 'object', description: 'input overrides for this frame, e.g. {"facing": 2} (a view-picking input takes the view index); needs the chromium engine', additionalProperties: { type: ['number', 'boolean', 'string'] } } }, required: ['character', 'state', 'frame'], additionalProperties: false } },
  { name: 'rigkit_verify', description: 'Compare frames: the build against a saved baseline (rigkit-baseline/), and, only for a project that uses the optional Rive fallback, SVG against its .riv (rive: true). Returns the report (per state and frame: mismatch %, pass) and, by default, the contact sheets of states that fail as images. saveBaseline: true saves the current frames as the baseline instead. Loop: change, rigkit_build, rigkit_verify until it passes.', inputSchema: { type: 'object', properties: { characters: { type: 'array', items: { type: 'string' } }, states: { type: 'string', description: 'comma-separated; default all' }, every: { type: 'integer', minimum: 1, description: 'look at every Nth frame (default: about 6 per state)' }, rive: { type: 'boolean' }, saveBaseline: { type: 'boolean' }, threshold: { type: 'number', description: '% of drawn pixels allowed to differ per frame' }, tolerance: { type: 'number', description: 'colour difference (0-255) that counts' }, size: { type: 'integer' }, images: { type: 'string', enum: ['failing', 'all', 'none'] } }, additionalProperties: false } },
  // The harness bridge (agent.js): the studio's AI work, as tasks for this agent.
  { name: 'rigkit_agent_tasks', description: 'Tasks the rigkit studio sent you (its assistants and Generate, instead of a paid call on the project\'s keys). Call it every few seconds while you are connected, or better rigkit_agent_wait, which answers as soon as there is work (any rigkit call keeps you connected). Each task has id, kind ("chat": answer input.prompt with a JSON object matching input.schema; "images": make input.count images for input.prompt with your own image model; if you have none, never draw them yourself: rigkit_agent_fail with error "use-provider" and the project\u2019s image provider makes them), title, state and input. Claim one, report progress, then complete or fail it. ' + require('./agent').HARNESS, inputSchema: { type: 'object', properties: { all: { type: 'boolean', description: 'include finished tasks' } }, additionalProperties: false } },
  { name: 'rigkit_agent_wait', description: 'Wait for the studio\u2019s work: answers with the open tasks as soon as there are any, or [] after `seconds` (default 120, at most 240) with nothing. Call it in a loop between tasks instead of ending your turn: the studio only reaches you while you are taking a turn, and waiting costs nothing while it waits. Stop when the person tells you to.', inputSchema: { type: 'object', properties: { seconds: { type: 'number' } }, additionalProperties: false } },
  { name: 'rigkit_agent_claim', description: 'Claim an open task, so the studio shows you are working on it.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'rigkit_agent_progress', description: 'A short progress note for a claimed task; the studio shows it as a step (\u201clooking for references\u201d, \u201cmaking 1 image\u201d), so send one for each step. The user can keep typing while you work: their new messages come back here as "userSays" (each once). Act on them: a correction changes what you do now. Plain words for the person: no file names, paths, commands or part ids.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, message: { type: 'string' } }, required: ['id', 'message'], additionalProperties: false } },
  { name: 'rigkit_agent_show', description: 'Move the open studio to what you are working on, so the person sees it: a tab (project, generate, parts, rig, animate, behavior, build), and optionally the character, the animation state (animate), the view (parts and animate) and a part (parts: selects it). Call it whenever you start on another area or character during a studio task; the studio follows unless the person turned "follow" off or paused you.', inputSchema: { type: 'object', properties: { tab: { type: 'string', enum: ['project', 'generate', 'parts', 'rig', 'animate', 'behavior', 'build'] }, character: { type: 'string' }, state: { type: 'string', description: 'animate: the state to open' }, view: { type: 'string', description: 'parts / animate: the view to show' }, part: { type: 'string', description: 'parts: the part to select' } }, required: ['tab'], additionalProperties: false } },
  { name: 'rigkit_agent_say', description: 'Post a message to the studio\u2019s coordinator chat at any time, outside a task\u2019s answer: when work you started from a studio request finishes after you answered, to report what you did, or to ask something. choices: up to 4 short answers shown as buttons (the user\u2019s click comes back as a new coordinator task). Work started from the studio always ends with a message there. Plain words for the person: no file names, paths, commands or part ids.', inputSchema: { type: 'object', properties: { message: { type: 'string' }, character: { type: 'string', description: 'the character it is about' }, choices: { type: 'array', items: { type: 'string' } }, images: { type: 'array', items: { type: 'string' }, description: 'gallery images to show with it, to look at closely: "g7" (the whole run) or "g7:1" (needs character)' } }, required: ['message'], additionalProperties: false } },
  { name: 'rigkit_agent_complete', description: 'Finish a task: {"id": ..., "result": ...}. chat: result {"json": <the answer object, matching input.schema>}. images: result {"images": [{"data": "<base64 PNG>", "mime": "image/png"}]} (or write the PNGs into input.out yourself, on the same machine, and pass {}). An answer the studio can\'t use is refused with the reason, and the task stays yours to send again.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, result: { type: 'object' }, json: { description: 'shorthand for result {"json": ...}' }, images: { type: 'array', description: 'shorthand for result {"images": ...}' } }, required: ['id'], additionalProperties: false } },
  { name: 'rigkit_agent_fail', description: 'Give a task up, with the reason; the studio tells the user.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, error: { type: 'string' } }, required: ['id', 'error'], additionalProperties: false } },
];

// One tool call at a time: the CLI code prints to the console, which is captured.
let queue = Promise.resolve();
function capture(fn) {
  const run = async () => {
    const out = [], said = [], log = console.log, err = console.error, code = process.exitCode;
    console.log = (...a) => { out.push(a.join(' ')); said.push(a.join(' ')); };
    console.error = (...a) => out.push(a.join(' '));
    process.exitCode = 0;
    try {
      await fn();
      const failed = process.exitCode && process.exitCode !== 0;
      // JSON stays JSON: a notice along the way ("drawing the parts") comes after it, on its own.
      const json = said.join('\n');
      if (!failed && out.length > said.length && /^\s*[[{]/.test(json)) {
        try { JSON.parse(json); return { text: json, notes: out.filter((l) => !said.includes(l)).join('\n'), isError: false }; } catch (e) { /* not JSON: as it came */ }
      }
      return { text: out.join('\n'), isError: !!failed };
    } catch (e) {
      out.push(`rigkit: ${e.message}`);
      return { text: out.join('\n'), isError: true };
    } finally {
      console.log = log; console.error = err; process.exitCode = code;
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

function core({ root, config }) {
  const C = require('./cli');
  const cfgArgs = ['--config', config];
  const strs = (a, dflt) => { const x = a == null ? dflt : a; if (!Array.isArray(x) || !x.every((s) => typeof s === 'string')) throw new Error('args must be a list of strings'); return x; };
  const loadCfg = () => require('./config').load(config);
  async function call(name, a = {}) {
    if (name === 'rigkit_characters') return capture(() => {
      const cfg = loadCfg();
      const rows = require('./stamp').check(cfg);
      console.log(JSON.stringify(cfg.characters.map((ch) => {
        const dir = path.dirname(ch.rig);
        const mine = rows.filter((r) => r.name === ch.name);
        return { name: ch.name, dir: path.relative(root, dir), rig: path.relative(root, ch.rig), built: fs.existsSync(ch.rig), parts: fs.existsSync(path.join(dir, 'parts', 'layout.json')), draw: fs.existsSync(path.join(dir, 'draw.py')), upToDate: mine.every((r) => !r.problem), views: (() => {
          // Its views with their kinds, copies marked: what references, animations and imports go by.
          try {
            const C = require('./config'), VK = require('./viewkinds'), kinds = C.setupFor(cfg, ch).viewKinds || {};
            const copies = require('./views').read(require('./edits'), ch);
            return Object.keys(C.readRig(ch).views).map((v) => ({ name: v, kind: VK.kindOf(v, kinds), ...(copies[v] ? { copyOf: copies[v].from } : {}) }));
          } catch (e) { return []; }
        })() };
      }), null, 2));
    });
    if (name === 'rigkit_generate') {
      const g = await ACT.generate({ config, root, by: 'mcp' }, { character: a.character, prompt: String(a.prompt), count: Math.max(1, Math.min(4, a.count || 1)), provider: a.provider, reference: Array.isArray(a.references) && a.references.length ? a.references : a.reference ? 'base' : null, turnaround: a.turnaround || undefined });
      return { text: `made ${g.files.length} image(s) with ${g.provider} for ${a.character} (${g.id}); they\u2019re in its Generate gallery. To draw from one: rigkit_reference` };
    }
    if (name === 'rigkit_reference') return capture(() => {
      const u = ACT.reference({ config, root, by: 'mcp' }, { character: a.character, view: a.view || null, column: a.column || null, row: a.row || null, crop: a.crop || null, pick: a.pick || null });
      console.log(`${a.character}: the ${u.view || a.view} view is set up to draw over (${u.file}); Parts shows it under the drawing`);
    });
    if (name === 'rigkit_new_character') return capture(() => {
      const r = ACT.newCharacter({ config, root, by: 'mcp' }, { name: a.name, kind: a.kind });
      console.log(`made ${r.name} in ${r.dir}${r.added ? ', added to rigkit.config.js' : ' (rigkit.config.js has no characters list to add it to: add it by hand)'}; open it in the studio, or reshape it with rigkit_parts`);
    });
    if (name === 'rigkit_project') {
      const P = require('./project'), act = a.action || 'show';
      if (act === 'eyes') { const r = await P.eyes(config, { characters: a.characters || null, states: a.states || null, frames: a.frames || undefined }); const ai = r.filter((x) => x.asIntended).length; return { text: (r.length ? `${r.filter((x) => !x.ok).length} of ${r.length} checks failed${ai ? ` (${ai} more marked as intended)` : ''}\n${P.REPORT_ONLY}\n` : 'no eye rules set (settings.characters.<name>.eyes)\n') + JSON.stringify(r, null, 1) }; }
      if (act === 'accept' || act === 'unaccept') { const m = a.mark || {}; const l = P.accept(config, { check: m.check, character: a.character || m.character, view: m.view, kind: m.kind, note: m.note }, { remove: act === 'unaccept' }); require('./actions').record(root, { type: 'project', by: 'agent' }); return { text: `${act === 'accept' ? 'marked as intended' : 'unmarked'}; ${l.length} finding${l.length === 1 ? '' : 's'} marked in the project` }; }
      return capture(() => {
        if (act === 'show') return console.log(JSON.stringify({ file: path.basename(P.fileOf(config)), exists: P.exists(config), settings: P.read(config) || {}, keys: P.keys() }, null, 1));
        if (act === 'check') return console.log(JSON.stringify(P.check(config), null, 1));
        if (act === 'start') { const r = require('./newchar').start(config, a.character); require('./actions').record(root, { type: 'drawn', character: r.name, tab: 'parts', by: 'agent' }); return console.log(JSON.stringify(r)); }
        if (act === 'remove') { const r = P.removeCharacter(config, a.character); require('./actions').record(root, { type: 'removed', character: a.character, by: 'agent' }); return console.log(JSON.stringify(r)); }
        if (act === 'set') {
          const next = P.validate({ ...(P.read(config) || {}), ...(a.settings || {}) });
          const warn = P.warnings(config, next);
          if (warn.length && !a.confirm) return console.log(JSON.stringify({ saved: false, warnings: warn, hint: 'tell the user, then send confirm true to save' }));
          P.write(config, next); require('./actions').record(root, { type: 'project', by: 'agent' });
          return console.log(JSON.stringify({ saved: true, warnings: warn }));
        }
        throw new Error('action: show, check, eyes, set or remove');
      });
    }
    if (name === 'rigkit_files') {
      const HI = require('./history'), act = a.action;
      const r = require('./filesview').run(HI.fileFor(root), [act, ...(a.character ? [a.character] : [])], { by: 'agent', to: a.to ? path.resolve(root, a.to) : undefined, build: a.build !== false, force: !!a.force });
      return { text: act === 'open' ? `${r.text}\nFolder: ${r.data.dir}` : r.text, ...(r.failed ? { isError: true } : {}) };
    }
    if (name === 'rigkit_labels') {
      const N = require('./naming'), ctx = { cfg: require('./config').load(config), cfgFile: config }, act = a.action || 'list';
      const where = { character: a.character, expression: a.expression, scenario: a.scenario, behavior: a.behavior };
      if (act === 'list') return { text: JSON.stringify(N.all(ctx, a.character), null, 1) };
      const r = act === 'rekey' ? N.rekey(ctx, a.kind, a.key, a.to, where) : N.setLabel(ctx, a.kind, a.key, a.label == null ? '' : a.label, where);
      require('./actions').record(root, { type: 'labels', character: a.character || null, by: 'agent' });
      return { text: JSON.stringify(r) };
    }
    if (name === 'rigkit_history') {
      const HI = require('./history'), act = a.action || 'list';
      const r = HI.run(HI.fileFor(root), act === 'list' ? ['list'] : [act, ...(a.id != null ? [String(a.id)] : [])], { by: 'agent', limit: a.limit || 30 });
      return { text: act === 'list' ? JSON.stringify(r.data, null, 1) : r.text };
    }
    if (name === 'rigkit_versions') {
      const r = await require('./versions').run(config, [a.character, ...((a.args || []).map(String))], { by: 'agent' });
      if ((a.args || [])[0] === 'restore') require('./actions').record(root, { type: 'drawn', character: a.character, tab: 'parts', by: 'agent' });
      return { text: r.text, images: r.images || [] };
    }
    if (name === 'rigkit_export') return capture(() => {
      const e = ACT.exportChar({ config, root, by: 'mcp' }, { character: a.character, history: a.history !== false });
      const out = path.resolve(root, a.out || e.file);
      fs.writeFileSync(out, e.data);
      console.log(`wrote ${path.relative(root, out) || out} (${Math.round(e.data.length / 1024)} KB, ${e.manifest.files} files, ${e.manifest.setup} setup, views ${e.manifest.views.join(', ')}${e.manifest.history ? ', with its history' : ', character only'})${e.manifest.dropped.length ? `; not carried (code in its config entry): ${e.manifest.dropped.join(', ')}` : ''}`);
    });
    if (name === 'rigkit_import') return capture(() => {
      const r = ACT.importChar({ config, root, by: 'mcp' }, fs.readFileSync(path.resolve(root, a.file)), { name: a.name });
      console.log([`imported ${r.name} into ${r.dir} (${r.setup} setup${r.history ? ', with its history' : ''})${r.added ? ', added to rigkit.config.js' : ''}`, ...r.notes].join('\n'));
    });
    if (name === 'rigkit_mocap') return capture(() => C.mocapCmd([...(a.query ? ['search', ...String(a.query).split(/\s+/)] : ['list']), ...(a.folder ? ['--folder', a.folder] : [])], root));
    if (name === 'rigkit_gait') return capture(() => {
      const G = require('./gaitcheck');
      const r = G.check(root, { only: a.characters && a.characters.length ? a.characters.map(String) : null, states: a.states && a.states.length ? a.states.map(String) : null });
      console.log(G.report(r) + '\n\n' + JSON.stringify(r, null, 2));
    });
    if (name === 'rigkit_status') return capture(() => {
      const cfg = loadCfg();
      const rows = [...require('./stamp').check(cfg), ...require('./checks').extraRows(cfg)].map((r) => ({ name: r.name, file: path.relative(root, r.riv), problem: r.problem || null, note: r.note || null }));
      console.log(JSON.stringify({ ok: rows.every((r) => !r.problem), rows }, null, 2));
    });
    if (name === 'rigkit_build') {
      // Only a character the config names (never a flag such as --rive), run without blocking the server.
      if (a.character != null && !loadCfg().characters.some((c) => c.name === a.character)) throw new Error(`no character "${a.character}" (${loadCfg().characters.map((c) => c.name).join(', ')})`);
      const { spawn } = require('child_process');
      return new Promise((ok) => {
        const p = spawn(process.execPath, [path.join(KIT, 'bin', 'rigkit.js'), 'build', ...cfgArgs, ...(a.character ? ['--only', String(a.character)] : [])], { cwd: root });
        let out = '';
        p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
        p.on('close', (code) => ok({ text: `${out}exit ${code}`, isError: code !== 0 }));
        p.on('error', (e) => ok({ text: e.message, isError: true }));
      });
    }
    if (name.startsWith('rigkit_agent_')) {
      const AG = require('./agent');
      if (!['rigkit_agent_tasks', 'rigkit_agent_wait', 'rigkit_agent_claim', 'rigkit_agent_progress', 'rigkit_agent_complete', 'rigkit_agent_fail', 'rigkit_agent_say', 'rigkit_agent_show'].includes(name)) throw Object.assign(new Error(`no tool "${name}"`), { code: -32602 });
      if (name === 'rigkit_agent_show') {
        const TABS = ['project', 'generate', 'parts', 'rig', 'animate', 'behavior', 'build'];
        if (!TABS.includes(a.tab)) return { text: `rigkit: tab is one of ${TABS.join(', ')}`, isError: true };
        let ch = null;
        if (a.character) {
          ch = loadCfg().characters.find((c) => c.name === a.character);
          if (!ch) return { text: `rigkit: no character "${a.character}" (${loadCfg().characters.map((c) => c.name).join(', ')})`, isError: true };
        }
        const m = ACT.record(root, { type: 'show', tab: a.tab, character: ch ? ch.name : null, state: a.state || null, view: a.view || null, part: a.part || null, by: 'mcp' });
        return { text: `The studio moves to ${a.tab}${ch ? ` (${ch.name}${a.state ? `, ${a.state}` : ''}${a.view ? `, ${a.view} view` : ''}${a.part ? `, ${a.part}` : ''})` : ''}, unless the person turned follow off or paused you. (${m.at})` };
      }
      if (name === 'rigkit_agent_say') {
        try {
          let images = [];
          if (Array.isArray(a.images) && a.images.length) {
            const ch = loadCfg().characters.find((c) => c.name === a.character);
            if (!ch) throw new Error('images need the character they belong to');
            const d = path.dirname(ch.rig), gens = (require('./source').read(d).generations || []), rel = path.relative(path.dirname(config), d).split(path.sep).join('/');
            for (const ref of a.images.map(String)) {
              const [id, n] = ref.split(':'); const g = gens.find((x) => x.id === id);
              if (!g) throw new Error(`no ${id} in ${ch.name}'s gallery`);
              const files = n ? [g.files[+n - 1]].filter(Boolean) : g.files;
              if (!files.length) throw new Error(`no image ${ref}`);
              images.push(...files.map((f) => ({ dir: rel, file: f, label: `${id}:${g.files.indexOf(f) + 1}`, character: ch.name })));
            }
          }
          const m = require('./golzar').say(root, { text: a.message, character: a.character, choices: a.choices, images });
          ACT.record(root, { type: 'say', id: m.id, text: m.text, character: m.character || null, choices: m.choices || [], images: m.images || [], by: 'mcp' });
        } catch (e) { return { text: `rigkit: ${e.message}`, isError: true }; }
        return { text: 'posted to the studio\u2019s coordinator chat', isError: false };
      }
      let r;
      // The agent's mistakes (a task already taken, an answer the studio can't use) come back as the tool's error, with the reason, so it can try again.
      try { r = name === 'rigkit_agent_tasks' ? AG.list(root, { all: !!a.all })
        : name === 'rigkit_agent_wait' ? await AG.waitWork(root, a.seconds, state.client)
        : name === 'rigkit_agent_claim' ? AG.claim(root, a.id, state.client)
        : name === 'rigkit_agent_progress' ? AG.progress(root, a.id, a.message)
        : name === 'rigkit_agent_complete' ? AG.complete(root, a.id, a.result !== undefined ? a.result : a.json !== undefined ? { json: a.json } : a.images !== undefined ? { images: a.images } : undefined)
        : AG.fail(root, a.id, a.error); } catch (e) { return { text: `rigkit: ${e.message}`, isError: true }; }
      const brief = (t) => ({ id: t.id, kind: t.kind, title: t.title, state: t.state, ...(t.state === 'open' || t.state === 'claimed' ? { input: t.input } : {}), ...(t.error ? { error: t.error } : {}) });
      const out = Array.isArray(r) ? r.map(brief) : brief(r);
      // The user's messages while you work: with each progress note (taken),
      // and, unread, on finishing (the studio then sends them as a new request).
      if (name === 'rigkit_agent_progress') { const said = AG.takeInbox(root, a.id); if (said.length) out.userSays = said; }
      if (name === 'rigkit_agent_complete' && AG.unread(r).length) out.note = `The user also said, while you worked (unread; the studio sends it as the next request): ${AG.unread(r).join(' / ')}`;
      return { text: JSON.stringify(out, null, 2), isError: false };
    }
    if (name === 'rigkit_render_frame') {
      const R = require('./render');
      const cfg = loadCfg();
      const ch = cfg.characters.find((c) => c.name === a.character);
      if (!ch) throw new Error(`no character "${a.character}"`);
      const art = path.join(cfg.out, `${ch.name}.rigkit.js`);
      if (!fs.existsSync(art)) throw new Error(`${ch.name} isn't built: run rigkit_build`);
      const riv = a.kind === 'rive' ? [path.join(cfg.out, `${ch.name}.riv`), ch.riv].find((f) => f && fs.existsSync(f)) : null;
      if (a.kind === 'rive' && !riv) throw new Error(`${ch.name} has no .riv (rigkit build --rive makes one)`);
      const inputs = R.inputsFor(cfg, ch, a.inputs && typeof a.inputs === 'object' ? a.inputs : null);
      const onView = R.forView(cfg, ch, a.view || null, art); // the state played on that view
      Object.assign(inputs, onView.inputs);
      const has = Object.keys(inputs).length;
      const sess = await R.open({ root, size: a.size || 320, engine: a.engine && a.engine !== 'auto' ? a.engine : has ? 'chromium' : a.engine });
      try {
        if (has && sess.engine !== 'chromium') throw new Error(R.RESVG_INPUTS);
        await sess.load(ch.name, onView.art, onView.temp ? null : riv, { cfg, ch });
        const png = await sess.frame(ch.name, String(a.state), +a.frame || 0, { kind: onView.temp ? 'svg' : a.kind || 'svg', inputs });
        return { text: `${ch.name} ${a.state} frame ${a.frame || 0}${a.view ? ` on the ${a.view} view` : ''}${has ? ` with ${Object.entries(inputs).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''} (${a.kind || 'svg'}; ${sess.label})`, images: [png] };
      } finally { await sess.close(); if (onView.temp) fs.rmSync(onView.art, { force: true }); }
    }
    if (name === 'rigkit_verify') {
      const V = require('./verify');
      const lines = [];
      const opt = { config, out: path.join(root, 'rigkit-verify'), ...(a.states ? { states: a.states } : {}), ...(a.every ? { every: a.every } : {}), ...(a.rive ? { rive: true } : {}), ...(a.saveBaseline ? { 'save-baseline': true } : {}), ...(a.threshold != null ? { threshold: a.threshold } : {}), ...(a.tolerance != null ? { tolerance: a.tolerance } : {}), ...(a.size ? { size: a.size } : {}) };
      const r = await V.verify(opt, a.characters || [], { log: (l) => lines.push(l) });
      const want = a.images || 'failing';
      const images = want === 'none' ? [] : r.characters.flatMap((c) => c.states.filter((st) => want === 'all' || !st.pass).map((st) => fs.readFileSync(path.join(opt.out, st.sheet)))).slice(0, 8);
      return { text: `${lines.join('\n')}\n\n${JSON.stringify(r, null, 2)}`, images, isError: false };
    }
    if (name === 'rigkit_rig') return capture(() => C.rigCmd([String(a.character), ...strs(a.args, ['show', '--json']), ...cfgArgs]));
    if (name === 'rigkit_source' && (a.step === 'import' || (Array.isArray(a.args) && a.args[0] === 'import'))) {
      let o = a;
      if (Array.isArray(a.args) && a.args[0] === 'import') {
        const [, first, ...rest] = a.args.map(String); const opt = {};
        for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
        o = { ...a, ...(/^https?:/.test(first || '') ? { url: first } : { file: first }), notes: opt.note || opt.notes, licence: opt.licence };
      }
      const r = await ACT.importRef({ config, root, by: 'mcp' }, { character: o.character, url: o.url, file: o.file, note: o.notes, licence: o.licence });
      return { text: `kept ${r.ref.file} as a reference for ${o.character} (${(r.ref.bytes / 1024).toFixed(0)} KB${r.ref.url ? `, from ${new URL(r.ref.url).host}` : ''}${r.ref.licence ? `, ${r.ref.licence}` : ''}); the chosen image is unchanged. Use it: rigkit_generate references ["${r.ref.file.split('/').pop()}"]`, isError: false };
    }
    if (name === 'rigkit_source') return capture(() => {
      const S = require('./source');
      // Also the other tools' shape: args ["choose", "g7:1"], ["use", "front", "--column", "1/3"], ["mark", "g7", "--notes", "…"].
      if (Array.isArray(a.args) && a.args.length) {
        const [st, first, ...rest] = a.args.map(String); const opt = {};
        for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
        a = { ...a, step: st };
        if (st === 'choose') a.pick = first;
        if (st === 'use') Object.assign(a, { view: first, row: opt.row || null, crop: opt.crop ? String(opt.crop).split(',').map(Number) : null, column: opt.column ? String(opt.column).split('/').map(Number) : null, stage: opt.stage ? String(opt.stage).split(/[x,]/).map(Number) : undefined });
        if (st === 'mark') Object.assign(a, { id: first, notes: opt.notes, picked: opt.picked ? String(opt.picked).split(',').map(Number) : undefined });
        if (st === 'import') Object.assign(a, /^https?:/.test(first || '') ? { url: first } : { file: first }, { notes: opt.note || opt.notes, licence: opt.licence });
      }
      const cfg = loadCfg();
      const ch = cfg.characters.find((c) => c.name === a.character);
      if (!ch) throw new Error(`no character "${a.character}"`);
      const d = path.dirname(ch.rig);
      const act = { config, root, by: 'mcp' };
      if (a.step === 'choose') ACT.choose(act, { character: ch.name, pick: String(a.pick || '') });
      else if (a.step === 'use') ACT.reference(act, { character: ch.name, view: a.view || null, stage: a.stage || [700, 1000], column: a.column || null, row: a.row || null, crop: a.crop || null });
      else if (a.step === 'mark') ACT.mark(act, { character: ch.name, id: String(a.id || ''), notes: a.notes, picked: a.picked });
      else if (a.step !== 'status') throw new Error('step is status, choose, use, mark or import');
      console.log(JSON.stringify(S.read(d), null, 1));
    });
    if (name === 'rigkit_parts') return capture(() => C.partsCmd([String(a.character), ...strs(a.args), ...cfgArgs]));
    if (name === 'rigkit_anim') return capture(() => C.animCmd([String(a.character), ...strs(a.args), ...cfgArgs]));
    if (name === 'rigkit_scenario') {
      const SC = require('./scenario');
      const args = strs(a.args);
      // A frame comes back as a picture for the agent to look at.
      if (args[0] === 'frame') {
        const s = SC.read(config, args[1]);
        const png = await SC.frame(config, s, +args[2] || 0);
        return { text: `${s.name} at ${+args[2] || 0}s`, images: [png] };
      }
      return capture(() => SC.cmd([...args, ...cfgArgs]));
    }
    if (name === 'rigkit_behavior') return capture(() => C.behaviorCmd([String(a.target), ...strs(a.args, ['show']), ...cfgArgs]));
    throw Object.assign(new Error(`no tool "${name}"`), { code: -32602 });
  }
  // Every MCP call is a heartbeat: the studio sees an agent connected.
  const state = { client: 'an agent' };
  const beat = () => { try { require('./agent').beat(root, state.client); } catch (e) { /* read-only project */ } };
  return { tools: TOOLS, call, state, beat, root, config };
}

// One JSON-RPC message -> its response (or null for a notification).
async function handle(c, msg) {
  const reply = (result) => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'invalid request');
  try {
    if (msg.method === 'initialize' && msg.params && msg.params.clientInfo && msg.params.clientInfo.name) c.state.client = String(msg.params.clientInfo.name).slice(0, 60);
    if (c.beat) c.beat();
    switch (msg.method) {
      case 'initialize': {
        const want = msg.params && msg.params.protocolVersion;
        return reply({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'rigkit', version: VERSION }, instructions: 'rigkit: vector characters, their parts, animation and behavior. Edits write the same files the studio and CLI write; run rigkit_status, then rigkit_build, and check again before calling art done. Walks and runs: rigkit_gait says what makes them look wrong (skating feet, a front view looking sideways, hidden feet) and how to fix it; run it after changing motion or feet, and after updating rigkit. A person may be watching in the rigkit studio, which follows your edits; if they pause you there, edits answer "paused" until they resume: wait (or keep reading), and on resume your next answer says what they changed. ' + require('./agent').HARNESS });
      }
      case 'notifications/initialized': case 'notifications/cancelled': return null;
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: c.tools });
      case 'tools/call': {
        const p = msg.params || {};
        // A known tool that fails answers with isError (the agent reads why);
        // an unknown tool is a protocol error.
        if (!c.tools.some((t) => t.name === p.name)) await c.call(p.name, p.arguments || {}); // throws: no such tool
        // A pause from the studio holds edits; after one, the first answer says what the user changed.
        const L = require('./agentlive');
        const g = c.root ? L.gate(c.root, c.config, p.name, p.arguments || {}) : { note: null };
        let r;
        if (g.blocked) r = { text: g.blocked, isError: true };
        else {
          // A version before an agent's first edit to a character in a while, so it can be undone.
          const pa = p.arguments || {};
          if (c.root && L.isWrite(p.name, pa) && typeof pa.character === 'string' && p.name !== 'rigkit_versions') require('./versions').beforeAgentEdit(c.config, pa.character, p.name);
          try { r = await c.call(p.name, p.arguments || {}); } catch (e) { r = { text: `rigkit: ${e.message}`, isError: true }; }
          if (g.note) r = { ...r, text: `${g.note}\n\n${r.text || ''}` };
        }
        if (c.root) L.record(c.root, p.name, p.arguments || {}, !r.isError && !g.blocked);
        return reply({ content: [{ type: 'text', text: r.text || '(no output)' }, ...(r.notes ? [{ type: 'text', text: r.notes }] : []), ...(r.images || []).map((png) => ({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }))], isError: !!r.isError });
      }
      default: return fail(-32601, `no method "${msg.method}"`);
    }
  } catch (e) {
    return fail(e.code || -32603, e.message);
  }
}

// stdio: one JSON message per line on stdin / stdout; anything else goes to stderr.
function stdio(opts) {
  const c = core(opts);
  // The agent's session is open while this process runs: the studio waits for
  // it between its turns rather than sending the work elsewhere.
  if (c.root) { const AG = require('./agent'); const p = () => { try { AG.present(c.root, c.state.client); } catch (e) { /* read-only */ } }; p(); setInterval(p, 5000).unref(); }
  const write = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  console.log = (...a) => process.stderr.write(a.join(' ') + '\n'); // never on the protocol stream
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); continue; }
      const batch = Array.isArray(msg) ? msg : [msg];
      Promise.all(batch.map((m) => handle(c, m))).then((rs) => { const out = rs.filter(Boolean); if (out.length) write(Array.isArray(msg) ? out : out[0]); });
    }
  });
  process.stdin.on('end', () => queue.then(() => process.exit(0)));
}

// HTTP (MCP's streamable HTTP transport, answering with JSON): POST <base>/mcp
// with "Authorization: Bearer <token>". -> a request handler (req, res, bodyText) => void
function httpHandler(opts) {
  const c = core(opts);
  const token = opts.token;
  if (!token || token.length < 16) throw new Error('the MCP HTTP endpoint needs a token of 16+ characters: set RIGKIT_MCP_TOKEN or pass --token-file <file>');
  const want = Buffer.from(token);
  const authed = (req) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m) return false;
    const got = Buffer.from(m[1].trim());
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  };
  const MAX = opts.maxBody || 1e6;
  // The body, only after the token passed, and capped. -> text or null (sent a 413)
  const readBody = (req, res) => new Promise((ok) => {
    const chunks = []; let n = 0, done = false;
    req.on('data', (d) => { if (done) return; n += d.length; if (n > MAX) { done = true; res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' }); res.end('{"error":"too large"}'); req.destroy(); ok(null); } else chunks.push(d); });
    req.on('end', () => { if (!done) { done = true; ok(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; ok(null); } });
  });
  return async (req, res) => {
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (!authed(req)) return send(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
    // A browser page on another site can't drive it (DNS rebinding): no Origin, or an allowed one.
    const origin = req.headers.origin;
    if (origin && !(opts.allowOrigins || []).includes(origin)) return send(403, { error: 'origin not allowed' });
    if (req.method === 'GET') return send(405, { error: 'this server answers POSTs with JSON (no server-sent stream)' }, { Allow: 'POST' });
    if (req.method === 'DELETE') return send(200, {});
    if (req.method !== 'POST') return send(405, { error: 'POST' }, { Allow: 'POST' });
    const bodyText = await readBody(req, res);
    if (bodyText == null) return;
    let msg;
    try { msg = JSON.parse(bodyText); } catch (e) { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
    const batch = Array.isArray(msg) ? msg : [msg];
    const out = (await Promise.all(batch.map((m) => handle(c, m)))).filter(Boolean);
    if (!out.length) return send(202);
    return send(200, Array.isArray(msg) ? out : out[0]);
  };
}

function readToken(file) {
  if (file) return fs.readFileSync(path.resolve(file), 'utf8').trim();
  return process.env.RIGKIT_MCP_TOKEN || '';
}

// rigkit mcp --http: a small server of its own.
function http(opts) {
  const { normBase } = require('./serve');
  const base = normBase(opts.base || '');
  const h = httpHandler(opts);
  const allowed = require('./serve').accessCheck(opts.accessToken || '');
  const server = require('http').createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/health' || p === `${base}/health`) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
    if (!allowed(req)) { res.writeHead(403); return res.end(); }
    if (p !== `${base}/mcp`) { res.writeHead(404); return res.end('not found'); }
    h(req, res).catch((e) => { res.writeHead(500); res.end(e.message); });
  });
  const host = opts.host || '127.0.0.1';
  server.listen(opts.port == null ? 8792 : opts.port, host, () => process.stderr.write(`rigkit mcp: http://${host}:${server.address().port}${base}/mcp (bearer token required)\n`));
  return server;
}

module.exports = { TOOLS, core, handle, stdio, httpHandler, http, readToken };
