#!/usr/bin/env node
// rigkit command line. Run `rigkit help`.
'use strict';
const fs = require('fs');
const path = require('path');
const { load, readRig, setupFor } = require('../js/lib/config');
const rive = require('../js/lib/rive');
const svg = require('../js/lib/svg');
const { serve } = require('../js/lib/serve');
const stamp = require('../js/lib/stamp');

const KIT = path.join(__dirname, '..');
const HELP = `rigkit - vector characters drawn in code, animated as SVG (Rive: an opt-in fallback export)

  rigkit project [show] | check [--strict] | set '<json>' [--yes] | start <char>
                 | remove <char> | eyes [char…] | accept|unaccept <char> --check eyes|gait
                             the project's settings: the views every character is
                             drawn in (views.drawn: name and kind), the AI setup,
                             required directions; check lists each character's
                             missing directions and its views by kind
  rigkit scenario list | new <name> | show <name> | actor | clip | key | marker | caption | audio | export <name> --html f --mp4 f
                             scenarios: several characters on one stage on a timeline
                             (scenarios/<name>.json), like a video editor's sequences;
                             export a standalone page or a video. rigkit scenario --help
  rigkit label <kind> [where] <key or label> "<label>"   rename (the key stays); rigkit labels [character]
  rigkit rekey <kind> [where] <key or label> <new-key>   change a key on purpose (every use is rewritten)
  rigkit history [list] [--limit n] [--json] | undo [id] | back <id>
                             a project file's edits: undo one (the last by
                             default), or take the whole project back to just
                             after one (both are edits you can undo)
  rigkit git setup | clashes | take <path> mine|theirs
                             readable git diffs and merges for project files;
                             a merge takes what one side changed, merges JSON field
                             by field, and lists what both changed to choose
  rigkit files open <character> [--to dir] | status | save [--no-build] | close [--force]
                             one character of a project file as plain files to edit;
                             save checks them (they must parse and build) and takes
                             them back, merging with newer edits
  rigkit migrate [folder] [--out art.barare]
                             the project as one project file (.barare), checked
                             file for file against the folder; the folder stays
  rigkit barare <file> info | ls | cat <path> | history <path> | unpack <folder>
                             look inside a project file, or lay it out as files
  rigkit export <char> [--out f.golzar] [--no-history]
                             one character as a .golzar file: draw.py, rig,
                             parts, edits, poses, behavior, config entry; with its
                             history (gallery, references, assistant chats) unless
                             --no-history
  rigkit versions <char> [list] | save [note] | compare <a> [b] [--state s] [--frame n] [--view v]
                 | restore <id> | note <id> <text> | rm <id>
                             snapshots of a character (saved automatically before an
                             agent's edits, an import and a restore); compare renders
                             two side by side; restore saves what it replaces first
  rigkit import <f.golzar> [--name n]
                             bring one in: characters/<name>/, rigkit path fixed,
                             added to the config, parts drawn; its views matched to
                             the project's by kind: says which are left to draw
  rigkit init [name] [--topdown] [--preset biped]
                             start a project here: rigkit.config.js and a
                             starter character in characters/<name>/draw.py,
                             drawn in the project's views (rigkit.project.json),
                             else front + side (--topdown: down, up and side).
                             It starts with one state, idle (biped-basic); add
                             more from the studio's Motion library, or
                             --preset biped for the example cat and mouse's 34
  rigkit build [options]     build every character in rigkit.config.js:
                               <out>/<name>.rigkit.js   the animated SVG + metadata: the main
                                                        output, played by runtime/rigkit.js
      --rive                   also the optional Rive fallback export (or \`rive: true\` in the config,
                               or on a character): <out>/<name>.riv + its stamp
                               <name>.riv.json, published by the Rive CLI. Needs
                               your own \`rive login\` (only you can sign in).
      --no-publish             with the Rive export: check the Rive markup, don't publish
      --only <name>            one character
      --config <file>          another config file
  rigkit gait [char...] [--states walk,run] [--json] [--info] [--strict]
                             what makes a walk or run look wrong, from the pose
                             table and the drawing: feet that skate (eased while
                             planted, or not matching the ground), both feet up
                             in a walk, arms swinging with the same-side foot, a
                             front view that looks to one side, front/back feet
                             that point sideways, feet hidden behind the body.
                             Each finding says what to change. --strict: exit 1
  rigkit mocap [list | search <words> | get <clip> | credits] [--folder dir]
  rigkit capture <video> [--out take.pose.json] [--from s] [--to s] [--crop x,y,w,h] [--fps 30] [--no-face]
                                     track a person in a video (body and face) for anim from-mocap
                             the motion library for anim from-mocap: clips that
                             ship with rigkit (walks in many styles, runs, jumps,
                             dances...; 232), CMU's 2,435 clips (an id like 91_09
                             downloads once into .rigkit/mocap/), BVH folders
  rigkit check [--config f] [--rive]
                             exit 1 if any character's art (<name>.rigkit.js) is
                             missing or older than its rig.json / config, and, where
                             the Rive export is on, its .riv; also that behavior files
                             are valid (states, actions, edges) and part renames
                             (edits/names.json) still match the drawing; for tests and CI
  rigkit demo [--port 8790]  page with every built character and every state
                             (--base, --host and --trust-proxy as for editor)
  rigkit home [--port 8800]
                             your projects at one address: recent and pinned ones,
                             New project, Open and Find; each opens in its own
                             studio (with the project's own rigkit, if installed)
  rigkit app --package [--dir]
                             makes the app itself (a .dmg on a Mac) in desktop/dist, with
                             this rigkit inside (--dir: just the app, no installer)
  rigkit app [<project>] [--install]
                             rigkit as a desktop app: your projects in a window, each
                             opened with its own rigkit (--install fetches the app's
                             Electron the first time, about 100 MB)
  rigkit projects [list] | add <dir> | find <dir> | pin <id> | unpin <id> | forget <id>
                             the list rigkit home shows (kept on this computer)
  rigkit editor [--port 8791] [dir] [--config f] [--env file] [--provider p] [--model m]
               [--chat-provider p] [--chat-model m]
                             the studio, for the project in [dir]: Generate (images,
                             video frames, links, AI), Parts (layout, shapes), Rig
                             (joints), Animate (timeline, assistant), Behavior (state
                             machine graph, preview, assistant), and buttons
                             for build, draw.py, previews, Rive export and new
                             characters; edits go to <char>/edits/.
                             Your project's API: keys from its .env, env: in the
                             config or --env (never sent to the page); --provider /
                             --model for images, --chat-provider / --chat-model for
                             the assistant (openai, gemini, or a command)
      --base /admin-rigkit       serve it under a path (or RIGKIT_BASE): every page,
                                 fetch and asset follows it (for a reverse proxy)
      --host 0.0.0.0             the interface to listen on (or RIGKIT_HOST); default
                                 127.0.0.1. The studio has no login: put it behind
                                 an authenticating proxy before exposing it
      --trust-proxy              honour X-Forwarded-Prefix as the base (or
                                 RIGKIT_TRUST_PROXY=1); off by default
      --repo <git url> --branch <base> [--draft-branch name] [--workdir dir]
                                 work on a clone (RIGKIT_REPO, RIGKIT_BRANCH): saves are
                                 committed and pushed to the draft branch (default
                                 rigkit-studio/<base>; debounced, flushed on SIGTERM)
                                 with a pull request to the base; never the base itself.
                                 Token: GITHUB_TOKEN or RIGKIT_GITHUB_TOKEN
      --access-token-env NAME    every request must carry X-Rigkit-Access: <$NAME> (a
                                 fronting proxy adds it; RIGKIT_ACCESS_TOKEN works too);
                                 otherwise 403. /health stays open
      --mcp [--token-file f]     also answer MCP at <base>/mcp (bearer token from
                                 RIGKIT_MCP_TOKEN or the file), for a remote harness
  rigkit source <step> <dir> ...
                             reference artwork for the character in <dir>,
                             recorded in <dir>/source/source.json (the editor's
                             Source page uses the same record):
      import <dir> <file>        a still image or a video (video: ffmpeg)
        [--frame N | --time T]   ... and pick a frame of it right away
      frame <dir> --frame N | --time T
                                 pick a frame by index or time (12.5, 0:12.5)
      generate <dir> --prompt "..." [--count 2] [--reference base|<file>]
               [--provider openai|gemini|placeholder] [--model M]
               [--quality low|medium|high] [--shape square|landscape|portrait]
               [--turnaround [project|biped|topdown]]
                                 AI alternatives. Providers use YOUR key from
                                 the environment or a git-ignored .env
                                 (OPENAI_API_KEY, GEMINI_API_KEY); each image is
                                 a paid request. Default provider: \`generate\`
                                 in rigkit.config.js (a provider or a command).
                                 --turnaround: the prompt is a description, sent
                                 as a model sheet of the project's views left
                                 to right (biped: front + side; topdown: down,
                                 up, side)
      record <dir> <image...> --prompt "..." [--provider chatgpt] [--model M]
             [--at 2026-11-17] [--reference <file>] [--note "..."] [--picked 1,2]
                                 keep images made elsewhere (a chat app, a design
                                 tool) in the history, with their prompt: the
                                 Generate tab's gallery shows them
      mark <dir> <generation> [--note "..."] [--picked 1,2 | --picked ""]
                                 a note on a generation, and which images you liked
      providers [dir]            which providers are ready (keys set?)
      choose <dir> image | frame:<N> | <generation>:<n>
                                 the image to draw from (e.g. g1:2)
      use <dir> [--view front] [--stage 700x1000] [--no-trim] [--column i/n]
                                 fit it onto the stage as reference-<view>.png
                                 (a plain background round it is trimmed first;
                                 --column 2/2: just the right half of a sheet)
      status <dir>               what's recorded
  rigkit render <char...> [--states a,b] [--frames 0,30 | --every 10] [--view quarter] [--size 240] [--rive] [--out rigkit-render]
                [--input facing=2,holding=true]  input overrides (chromium engine)
                             PNGs of the built art's frames on a virtual clock:
                             the same frame is pixel-identical every time
                             (--rive: the .riv's frames too)
  rigkit render --setup [--download-chromium] [--rive]
                             once: playwright-core and resvg (--rive: the Rive web
                             runtime too) into ~/.cache/rigkit/render; uses an installed Chrome or
                             Edge, downloading Chromium's headless shell only without
                             one. --engine chromium|resvg|auto (RIGKIT_RENDER_ENGINE) and
                             --browser chrome|msedge|chromium (RIGKIT_RENDER_BROWSER) on
                             render / verify; resvg (no browser) poses frames itself:
                             the SVG only, no CSS animation, no Rive
  rigkit verify [char...] [--states a,b] [--every N] [--size 240] [--rive]
                [--baseline dir] [--save-baseline] [--threshold PCT] [--tolerance N]
                [--allow-missing] [--out rigkit-verify] [--json]
                             compare frames: SVG vs the Rive export (--rive) and the
                             build vs a saved baseline (rigkit-baseline/; save one with
                             --save-baseline); per-frame mismatch, contact sheets and
                             diff images in <out>/ (report.json, index.html); exit 1
                             on a mismatch over the threshold
  rigkit draw [char]         the studio's From drawing: draw.py --parts (every character
                             without [char])
  rigkit previews [char]     the studio's Previews: draw.py --preview --turn, then the
                             images' paths

Editing from the command line: the studio's features, writing the same edit
files the same way (<char>/edits/, behavior files). --json on list / show
commands prints JSON, for scripts and agents. --config <file> for another config.
  rigkit parts <char> <command>
      list [--view v]            the Layers tree: front first, nesting, renames
                                 (draw.py's name), runs, expressions, layer order
      labels | label <part> <text> | label <part> --clear
                                 the studio's layer names ("Near arm" for sArmN):
                                 display only, the id stays (edits/labels.json)
      paths <part>               a part's paths by number (paint, box)
      paint <part> <path> --fill #hex --stroke #hex|none --width N | --clear
                                 one path's look, in every state (edits/paint.json;
                                 width in rig units; none removes it)
      palette <from> <to> | palette <from> --clear
                                 one colour for another, on every path
      paints                     the paint edits, and the paths as built (--json)
      rename <part> <new>        everywhere: build, edits, presets (edits/names.json)
      split <part> --paths 1,3 --name <new>
                                 those paths, exactly as drawn, into a new part
                                 (a child of <part>)
      parent <part> <new parent> | parent <part> --clear
                                 move a part (and its children) under another
                                 part of its view: it moves with it; rest pose,
                                 pivot and drawing slot stay (edits/parts.json
                                 "parents"); --clear puts it back
      move <part> --dx N --dy N | scale <part> --by K | --to K
      rotate <part> --by DEG | --to DEG | mirror <part>
                                 the layout (all of a part's runs; name a run,
                                 e.g. head-2, for one)
      order <part> --front | --back | --before <p> (behind it) | --after <p>
                                 restack among siblings; with <p> outside the
                                 part's group, a draw rule (it's drawn there and
                                 still moves with its group, like Rive's Draw
                                 Order rules)
      shapes <part> move <i,j> --dx N --dy N | scale <i> --by K | rotate <i> --by DEG
                                 Edit shapes: paths inside one part
      path <part> <i> --d "M..."  one path's outline (the point editor's edit;
                                 stage pixels, as paths --json lists them);
                                 in every state, or with --expression <name>
                                 [--state <state>] only in that look (a shape
                                 variant of the part, made if new)
      key <part> <name> [--drop] | keys
                                 a dynamic layer: a key shape of the part (a
                                 copy whose points you move with path --key
                                 <name>), blended in by anim key --shape
      variant <part> <name> [--state <state>] [--drop] | variants
                                 a part's look for some states: make one (a copy
                                 to edit), show it in a state (drawn: the part
                                 as drawn), drop it, or list them
      edited                     the parts with edited shapes, and whether
                                 draw.py draws them differently since
      revert <part> | keep <part>
                                 Revert to drawing (drop the edited shapes), or
                                 keep the edit on today's drawing
      expressions [list] | add <group> <option> <part>... [--default]
                  | set-default <group> <option>
  rigkit rig <char> show | pivot <part> <x> <y> | reset <part>
  rigkit rig <char> view list | add <name> --from <view> [--input facing [--mirror]] [--tracks reuse|copy] | rm <name>
                             the joints (rig units), as the Rig tab edits them
  rigkit anim <char> <command>
      states                     every state: frames, loop, view, edited or new
      show <state>               its keys per part and channel (frames)
      set <state> <part> [--rot N] [--x N] [--y N] [--sx N] [--sy N] [--scale N]
          [--opacity N] [--at T] [--autokey]
                                 the Properties panel's change: a held value
                                 (on an animated channel, it replaces the keys);
                                 with --at, a key there where the channel is
                                 animated; --autokey keys a held one
      stopwatch <state> <part> <position|scale|rotation|opacity|channel> on|off [--at T] [--yes]
                                 on: one key at --at; off: hold the value at --at
                                 and drop the keys (--yes when there are several)
      reset <state> <part> [position|scale|rotation|opacity|channel]
                                 drop this state's edits there: the project's pose
      ease <state> <part> <position|scale|rotation|opacity|channel> <easy|easeIn|easeOut|linear|hold> (--at T | --all)
                                 After Effects' keyframe assistants on the keys at
                                 --at (or all): easy = F9, slow into and out of the
                                 key; easeIn = slow arriving; easeOut = slow leaving;
                                 hold toggles a hold
      key <state> <part> --at <frame | 500ms | 0.5s | 0.5t> [--rot N] [--x N] [--y N]
          [--sx N] [--sy N] [--scale N] [--opacity N] [--ease inout|in|out|linear|hold]
      unkey <state> <part> --at T [--channel rot,x]
      timing <state> [--part P]  the timing table: per part, channel and segment its
                                 start, duration (60 fps frames), from, to and easing
      timing-set <state> <part> <channel> <segment> [--start F] [--duration F | 500ms | 0.5s]
          [--ease inout|in|out|linear|hold] [--from V] [--to V]
                                 change one row; neighbouring keys stay in order
      from-clip <video> --point x,y [--pivot x,y] [--channel rot|x|y] [--fps 30]
          [--from SEC --to SEC] [--apply --state S --part P [--scale K] [--base V] [--force]]
                                 timing from a reference clip (needs ffmpeg): follows the
                                 point, splits its motion into moves and fits each one's
                                 easing, overshoot and spring; --apply keys it
      new-state <name> [--from <state>] [--frames N] [--loop | --no-loop] [--view v]
      inputs [list] | add <name> --blend 0,100 --a '{pose}' --b '{pose}'
             | add <name> --toggle equal,true --on '{pose}' | remove <name>
  rigkit behavior <char | file> <command>
                             <char>: its own behavior.json; a project behavior by
                             name (pair) or path
      show                       nodes, steps and edges as text
      graph                      a Mermaid flowchart (for docs and PRs)
      validate                   what rigkit check says about it (exit 1 on errors)
      run [--events "shake@3000,back@9000"] [--vars k=v,k2=v2] [--stub-ms 200]
          [--stub-return true] [--seed N] [--for MS]
                                 run it in simulated time, actions stubbed, and print
                                 the trace (nodes, states, actions, events)
      node add <name> [--priority P] [--group G] | rm <name> | rename <a> <b>
          | set <name> [--priority P] [--group G] | start <name>
      edge add <from|*> <to> [--on done|event|timer|idle] [--event E] [--ms 500 | 2000-5000]
          [--when "visits==1 & there==true"] [--weight W] [--chance C] | rm <index> | rm <from> <to>
      step add <node> state <actor> <state> | wait <ms | min-max>
          | action [actor.]<action> k=v... [--no-wait] [--as var] | set <var> <value | +N>
          | join | --json '{...}'   [--at N] [--exit]
          | rm <node> <n> | move <node> <n> <m>   (steps and edges count from 1, as show lists them)
  rigkit agent watch [--minutes 480]
                             for an agent, in the background: ends when the studio sends
                             it work, which wakes a harness that resumes on that
  rigkit ask parts|animate|behavior <char | behavior> "<request>" [--apply] [--yes]
          [--view v] [--state s] [--env f] [--chat-provider p] [--chat-model m]
                             the studio's assistants, headless: prints the proposal
                             (a summary and the diff of the edit files); --apply
                             writes it. One PAID request to your OpenAI / Gemini
                             account (your key, from .env or --env): it asks for
                             --yes first. A chat command (chat: in the config) needs no --yes.

  rigkit mcp [dir] [--http [--port 8792] [--host h] [--base /x] [--token-file f]]
                             an MCP server for your agent or harness: the CLI's
                             editing commands as tools (characters, status, build,
                             rig, parts, anim, behavior). stdio by default; --http
                             needs a bearer token (RIGKIT_MCP_TOKEN or --token-file).
                             rigkit editor --mcp also answers MCP at <base>/mcp.
                             An open studio shows the edits as they land.

  rigkit skill [dir]         install the Claude Code skill in <dir>/.claude/skills
                             (default: this project)

Docs: README.md in the rigkit folder (${KIT}).`;

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => args.includes(name);
const opt = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const VALUED = ['--preset', '--limit', '--check', '--kind', '--access-token-env', '--repo', '--branch', '--draft-branch', '--workdir', '--base', '--host', '--token-file', '--allow-origin', '--env', '--chat-provider', '--chat-model', '--only', '--config', '--port', '--frame', '--time', '--prompt', '--count', '--reference', '--view', '--stage', '--provider', '--model', '--column', '--quality', '--shape', '--at', '--note', '--picked'];
const positional = () => args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && VALUED.includes(all[i - 1])) && !(i > 0 && all[i - 1] === '--turnaround' && ['project', 'biped', 'topdown'].includes(a)));

function artModule(name, art) {
  return (
    `// Generated by rigkit build: ${name}'s animated SVG and what a runtime needs to\n` +
    `// drive it (and its .riv, with the Rive export). Load after rigkit.js, or require() it.\n` +
    `(function (g) {\n  const art = ${JSON.stringify(art)};\n` +
    `  ((g.rigkit = g.rigkit || {}).art = g.rigkit.art || {})[${JSON.stringify(name)}] = art;\n` +
    `  if (typeof module === 'object' && module.exports) module.exports = art;\n` +
    `})(typeof globalThis !== 'undefined' ? globalThis : window);\n`
  );
}

const LOGIN = 'Run `rive login` yourself (only you can: it signs in to your Rive account), then run `rigkit build` again.';

// A warning nobody can miss.
function loud(lines) {
  const w = Math.max(...lines.map((l) => l.length)) + 4;
  const bar = '!'.repeat(w);
  console.error(['', bar, ...lines.map((l) => `! ${l.padEnd(w - 4)} !`), bar, ''].join('\n'));
}

// Outputs that don't match their current rig and config.
function stale(cfg) {
  return stamp.check(cfg, (ch) => riveFor(cfg, ch)).filter((r) => r.problem);
}

// Whether a character is exported to Rive: --rive on the command line, else
// `rive` on its config entry, else `rive` on the project.
function riveFor(cfg, ch) {
  if (flag('--svg-only') || flag('--no-rive')) return false;
  if (flag('--rive') || flag('--publish') || flag('--no-publish')) return true;
  return ch.rive != null ? !!ch.rive : !!cfg.rive;
}

function build() {
  const cfg = load(opt('--config'));
  const only = opt('--only');
  const chars = cfg.characters.filter((c) => !only || c.name === only);
  if (!chars.length) throw new Error(only ? `no character "${only}" in the config` : 'the config lists no characters');
  // The SVG art is the output; Rive is an export you turn on.
  if (flag('--svg-only') || flag('--no-rive')) console.error(`rigkit: ${flag('--svg-only') ? '--svg-only' : '--no-rive'} is the default now (Rive is an opt-in export: --rive); you can leave it out.`);
  if (flag('--publish')) console.error('rigkit: --publish now means --rive (export and publish the .riv).');
  if (flag('--no-publish')) console.error('rigkit: --no-publish: the Rive export is checked but not published, so its .riv stays out of date.');
  const publish = !flag('--no-publish');
  const rivers = chars.filter((ch) => riveFor(cfg, ch));
  if (rivers.length) {
    const st = rive.status();
    if (!st.installed) throw new Error('the Rive CLI is not installed, and the Rive export is on (--rive, or `rive: true` in the config). Install it (https://rive.app/docs/cli) and run `rive login`, or build without the Rive export.');
    if (publish && !st.ok) throw new Error(`the Rive CLI is not signed in (${st.error}), so it can't publish the .riv files for the Rive export.\n${LOGIN.replace('`rigkit build` again', '`rigkit build --rive` again')}\nNothing was built. (Without --rive / \`rive: true\`, rigkit builds the SVG art, which needs no Rive account.)`);
  }
  fs.mkdirSync(cfg.out, { recursive: true });
  const rel = (p) => path.relative(process.cwd(), p);
  // Parts linked to the drawing code follow it: a changed drawing is drawn again first (redraw.js).
  if (!flag('--no-redraw')) for (const ch of chars) {
    const RD = require('../js/lib/redraw');
    if (!RD.stale(ch)) continue;
    const r = RD.redraw(ch, { cfg });
    if (!r.ok) throw new Error(`${r.error}\n(rigkit build --no-redraw builds from the parts drawn before)`);
    console.log(`redrew ${ch.name}: its drawing code changed (parts edited by hand keep their edits)`);
    for (const x of r.renamed) console.log(`  the drawing's "${x.to}" looks like its old "${x.from}" (${x.uses.join(', ')}): rigkit parts ${ch.name} relink ${x.from} ${x.to} keeps them`);
  }
  const riveFailed = [];
  for (const ch of chars) {
    const rig = readRig(ch);
    const setup = setupFor(cfg, ch);
    const exportRive = rivers.includes(ch);
    let r;
    if (exportRive) {
      const dir = path.join(cfg.out, ch.name);
      try {
        r = rive.build(rig, setup, ch, dir, { check: true, publish });
        console.log(`${ch.name}: ${rel(path.join(dir, 'scene.rml'))} (Rive export, checked; preview ${rel(path.join(dir, 'build', ch.name + '.png'))})`);
      } catch (e) {
        // The Rive export failed; the SVG art (the main output) still gets built.
        riveFailed.push(e.message);
        const { rml, frame } = rive.scene(rig, setup, ch);
        r = { frame, scene: stamp.sha(rml) };
      }
    } else {
      const { rml, frame } = rive.scene(rig, setup, ch); // the frame and the scene hash; no Rive CLI
      r = { frame, scene: stamp.sha(rml) };
    }
    const art = svg.build(rig, setup, ch, r.frame, r.scene);
    const file = path.join(cfg.out, `${ch.name}.rigkit.js`);
    fs.writeFileSync(file, artModule(ch.name, art));
    console.log(`${ch.name}: ${rel(file)} (animated SVG + metadata, ${fs.statSync(file).size} bytes)`);
    if (ch.art) {
      fs.mkdirSync(path.dirname(ch.art), { recursive: true });
      fs.copyFileSync(file, ch.art);
      console.log(`${ch.name}: copied to ${rel(ch.art)}`);
    }
    if (r.riv) {
      const dest = path.join(cfg.out, `${ch.name}.riv`);
      fs.copyFileSync(r.riv, dest);
      stamp.write(dest, { name: ch.name, artboard: ch.artboard, scene: r.scene });
      console.log(`${ch.name}: ${rel(dest)} + ${rel(stamp.stampOf(dest))}`);
      if (ch.riv) {
        fs.mkdirSync(path.dirname(ch.riv), { recursive: true });
        fs.copyFileSync(r.riv, ch.riv);
        fs.copyFileSync(stamp.stampOf(dest), stamp.stampOf(ch.riv));
        console.log(`${ch.name}: copied to ${rel(ch.riv)} (+ stamp)`);
      }
    }
  }
  // Behaviors: checked, then (behavior.out) written for the app.
  const BH = require('../js/lib/behavior');
  const bRows = BH.checkAll(cfg);
  for (const r of bRows) for (const w of r.warnings) console.log(`behavior ${r.name}: warning: ${w}`);
  const bBad = bRows.filter((r) => r.errors.length);
  for (const r of bBad) for (const e of r.errors) console.error(`behavior ${r.name}: ${e}`);
  const bSpec = BH.spec(cfg);
  if (bSpec.out && !bBad.length) {
    fs.mkdirSync(path.dirname(bSpec.out), { recursive: true });
    fs.writeFileSync(bSpec.out, BH.moduleText(cfg));
    console.log(`behaviors: ${bRows.length} written to ${rel(bSpec.out)}`);
  }
  if (cfg.runtime) {
    fs.mkdirSync(path.dirname(cfg.runtime), { recursive: true });
    fs.copyFileSync(path.join(KIT, 'js', 'runtime', 'rigkit.js'), cfg.runtime);
    console.log(`runtime: copied to ${rel(cfg.runtime)}`);
    if (bRows.length || cfg.behavior) {
      const bf = path.join(path.dirname(cfg.runtime), 'rigkit-behavior.js');
      fs.copyFileSync(path.join(KIT, 'js', 'runtime', 'behavior.js'), bf);
      console.log(`behavior runner: copied to ${rel(bf)}`);
    }
  }
  if (bBad.length) throw new Error(`behavior file problems (above) in ${bBad.map((r) => rel(r.file)).join(', ')}${bSpec.out ? `; ${rel(bSpec.out)} not written` : ''}`);
  if (riveFailed.length) throw new Error(`the SVG art is built, but the Rive export failed:\n  ${riveFailed.join('\n  ')}`);
  if (rivers.length && !publish) {
    const bad = stale(cfg).filter((r) => r.rive && rivers.some((c) => c.name === r.name));
    loud([
      'Rive export NOT PUBLISHED (--no-publish): these .riv files are out of date.',
      ...bad.map((r) => `  ${r.name}: ${rel(r.riv)}: ${r.problem}`),
      'To publish them: `rigkit build --rive` without --no-publish (it needs `rive login`, which only you can do).',
    ]);
  }
}

function check() {
  const cfg = load(opt('--config'));
  const rows = stamp.check(cfg, (ch) => riveFor(cfg, ch));
  const rel = (p) => path.relative(process.cwd(), p);
  for (const r of rows) console.log(`${r.problem ? 'FAIL' : r.note ? 'note' : 'ok  '}  ${r.name}: ${rel(r.riv)}${r.problem ? ': ' + r.problem : r.note ? ': ' + r.note : ''}`);
  // A rig.json older than its draw script is likely stale too (not proof: git doesn't keep times).
  for (const ch of cfg.characters) {
    const draw = path.join(path.dirname(ch.rig), 'draw.py');
    if (require('../js/lib/redraw').stale(ch)) console.log(`note  ${ch.name}: its drawing code changed since its parts were drawn: rigkit build draws it again`);
  }
  // Renames, behavior files and the behavior outputs (checks.js, shared with the studio's Build tab).
  for (const r of require('../js/lib/checks').extraRows(cfg)) {
    rows.push(r);
    console.log(`${r.problem ? 'FAIL' : r.note ? 'note' : 'ok  '}  ${r.name}: ${rel(r.riv)}${r.problem ? ': ' + r.problem : r.note ? ': ' + r.note : ''}`);
  }
  const bad = rows.filter((r) => r.problem);
  if (bad.length) {
    const rv = bad.some((r) => r.rive);
    console.error(`\nrigkit check: ${bad.length} problem(s). Run \`rigkit build\`${rv ? ' (the Rive export needs `rive login`, which only you can do)' : ''}.`);
    process.exitCode = 1;
  } else console.log('\nrigkit check: every output matches its rig and config.');
}

function init() {
  const name = (positional()[0] || 'buddy').toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cfgFile = path.resolve('rigkit.config.js');
  const charDir = path.resolve('characters', name);
  // The project's views when it has settings (else front + side, or the top-down set with --topdown).
  const VKS = require('../js/lib/viewkinds');
  const hasSettings = fs.existsSync(path.resolve('rigkit.project.json'));
  const views = hasSettings ? require('../js/lib/project').viewsOfRoot(process.cwd()) : VKS.SETS[flag('--topdown') ? 'topdown' : 'front-side'].views;
  const top = flag('--topdown') || views.some((v) => VKS.TOPDOWN.includes(v.kind));
  // biped-basic: the everyday states only; --preset biped for the example cat and mouse's full set.
  const preset = top ? 'topdown' : opt('--preset', 'biped-basic');
  const FILES = { 'biped-basic': path.join('biped', 'basic.js'), biped: 'biped', topdown: 'topdown' };
  if (!FILES[preset]) throw new Error(`--preset ${preset}: use biped-basic (default), biped or topdown`);
  if (fs.existsSync(path.join(charDir, 'draw.py'))) throw new Error(`characters/${name}/draw.py already exists`);
  fs.mkdirSync(charDir, { recursive: true });
  const kitRel = path.relative(charDir, path.join(KIT, 'python')).split(path.sep).join('/');
  const starter = fs.readFileSync(path.join(KIT, 'templates', top ? 'topdown.py' : 'draw.py'), 'utf8').replace(/__NAME__/g, name).replace(/__KIT_PYTHON__/g, kitRel).replace(/__VIEWS__/g, `[${views.map((v) => `(${JSON.stringify(v.name)}, ${JSON.stringify(v.kind)})`).join(', ')}]`);
  fs.writeFileSync(path.join(charDir, 'draw.py'), starter);
  console.log(`wrote characters/${name}/draw.py`);
  // A key for the image providers may go in .env: keep it out of git.
  const gi = path.resolve('.gitignore');
  const ignore = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  if (!/^\.env$/m.test(ignore)) {
    fs.writeFileSync(gi, ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + '# API keys for rigkit source generate (never commit them)\n.env\n');
    console.log(`${ignore ? 'added .env to' : 'wrote'} .gitignore`);
  }
  const presetAbs = path.join(KIT, 'js', 'presets', FILES[preset]);
  const presetRel = path.relative(process.cwd(), presetAbs).split(path.sep).join('/');
  const presetPath = presetRel.startsWith('../../..') ? presetAbs : presetRel.startsWith('.') ? presetRel : './' + presetRel;
  const entry = top ? `    { rig: 'characters/${name}/${name}.rig.json' },` : `    { rig: 'characters/${name}/${name}.rig.json', options: { look: 2.5 } },`;
  if (fs.existsSync(cfgFile)) {
    if (require('../js/lib/newchar').addToConfig(cfgFile, name, { topdown: top })) console.log(`added ${name} to rigkit.config.js`);
    else console.log(`rigkit.config.js has no characters list rigkit could add to; add this to its characters:\n${entry}`);
  } else {
    fs.writeFileSync(
      cfgFile,
      `// rigkit project: which characters to build and how they move (see rigkit's README).\n` +
        `let preset;\ntry {\n  preset = require('rigkit/presets/${preset}');\n} catch (e) {\n  preset = require(${JSON.stringify(presetPath)}); // rigkit not installed: use its folder\n}\n\n` +
        `// \`rigkit build\` writes each character's animated SVG (rigkit-build/<name>.rigkit.js),\n// the main output; \`rigkit check\` fails while one is out of date. Add \`rive: true\`\n// here (or on a character) for the Rive export too: it needs your own \`rive login\`.\n` +
        `//\n// Reference images from AI (rigkit source generate, the editor's Source page):\n// uncomment \`generate\` and put your key in your shell or in .env (git-ignored):\n// OPENAI_API_KEY for 'openai', GEMINI_API_KEY for 'gemini'. rigkit never stores it.\n` +
        `module.exports = {\n  ...preset, // ${top ? 'states, poses, the facing input (0 down, 1 up, 2 right, 3 left), centre anchor' : preset === 'biped' ? 'states, poses, mouth switch, inputs (lookX, lookY, dir)' : 'one state (idle; add more in the studio\'s Motion library), poses, mouth switch, inputs (lookX, lookY, dir, holding). rigkit/presets/biped has 34 states'}\n  characters: [\n${entry}\n  ],\n  out: 'rigkit-build',\n  // generate: 'openai', // or 'gemini', 'placeholder', or a command of your own\n};\n`,
    );
    console.log('wrote rigkit.config.js');
  }
  console.log(`\nNext:\n  rigkit source generate characters/${name} --provider openai --turnaround --prompt "your character"\n                                                 # optional: a reference image from AI (your OPENAI_API_KEY or\n                                                 # GEMINI_API_KEY in your shell or .env; each image is billed to you)\n  python3 characters/${name}/draw.py --preview   # draw; look at preview-*.png\n  rigkit build                                   # the animated SVG: rigkit-build/${name}.rigkit.js\n  rigkit demo                                    # every state and input, in the browser\n  rigkit check                                   # must pass before the art is done\n\nRive is an optional export (rigkit build --rive) for native or mobile runtimes and\nfor handing a file to an animator; it needs your own \`rive login\`.`);
}

async function source() {
  const S = require('../js/lib/source');
  const [step, dirArg, fileArg] = positional();
  if (step === 'providers') {
    const G = require('../js/lib/generate');
    const conf = S.generator(path.resolve(dirArg || '.'));
    const env = G.loadEnv(conf.root);
    for (const p of G.available()) console.log(`${p.ready ? 'ready  ' : 'no key '} ${p.name.padEnd(12)} ${p.label}${p.needs ? `  (${p.needs}${p.ready ? ' set' : ' not set'}; model ${p.model})` : ''}`);
    console.log(`configured: ${conf.command || '(none: pass --provider)'}` + (env ? `; read ${path.relative(process.cwd(), env)}` : ''));
    if (env && !G.envIgnored(conf.root)) console.log('WARNING: .env is not git-ignored: add .env to .gitignore so a key is never committed.');
    return;
  }
  if (!step || !dirArg) return console.log(HELP);
  const dir = path.resolve(dirArg);
  if (!fs.existsSync(dir)) throw new Error(`no folder ${dirArg}`);
  const r = (p) => path.relative(process.cwd(), path.join(dir, p)) || '.';
  const frameOpts = () => (opt('--frame') != null ? { index: +opt('--frame') } : opt('--time') != null ? { time: opt('--time') } : null);
  const showFrame = (f) => console.log(`frame ${f.index} (${f.time}s): ${r(f.file)}`);
  if (step === 'import') {
    if (!fileArg) throw new Error('rigkit source import <dir> <image, video or link>');
    let s;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(fileArg)) { const r = await S.importUrl(dir, fileArg); s = r.record; console.log(r.note); }
    else s = S.importMedia(dir, path.resolve(fileArg));
    const m = s.media;
    console.log(`imported ${m.kind}: ${r(m.file)}` + (m.kind === 'video' ? ` (${m.frames} frames, ${m.fps} fps, ${m.duration.toFixed(2)}s)` : ''));
    if (m.kind === 'video' && frameOpts()) showFrame(S.pickFrame(dir, frameOpts()));
  } else if (step === 'frame') {
    if (!frameOpts()) throw new Error('give --frame <index> or --time <seconds | mm:ss.ms>');
    showFrame(S.pickFrame(dir, frameOpts()));
  } else if (step === 'generate') {
    // --turnaround alone: the project's views, left to right; biped / topdown: the older fixed sheets.
    let turn = flag('--turnaround') ? 'project' : null;
    const ti = args.indexOf('--turnaround');
    if (turn && ['project', 'biped', 'topdown'].includes(args[ti + 1])) turn = args[ti + 1];
    const count = +opt('--count', 2);
    const g = await S.generate(dir, { prompt: opt('--prompt'), count, reference: opt('--reference', null), provider: opt('--provider'), model: opt('--model'), turnaround: turn, quality: opt('--quality'), shape: opt('--shape') });
    console.log(`${g.id}: ${g.files.length} alternative(s) from ${g.provider}${g.model ? ' ' + g.model : ''}` + (g.reference ? `, starting from ${g.reference}` : ''));
    g.files.forEach((f, i) => console.log(`  ${g.id}:${i + 1}  ${r(f)}`));
    console.log(`choose one: rigkit source choose ${dirArg} ${g.id}:1`);
  } else if (step === 'record') {
    const files = positional().slice(2).map((f) => path.resolve(f));
    const g = S.record(dir, files, { prompt: opt('--prompt'), provider: opt('--provider'), model: opt('--model'), at: opt('--at'), reference: opt('--reference', null), notes: opt('--note'), picked: opt('--picked') ? opt('--picked').split(',').map(Number) : undefined });
    console.log(`${g.id}: ${g.files.length} image(s) recorded (${g.provider}${g.model ? ' ' + g.model : ''}, ${g.at.slice(0, 10)})`);
    g.files.forEach((f, i) => console.log(`  ${g.id}:${i + 1}  ${r(f)}`));
  } else if (step === 'mark') {
    const g = S.mark(dir, fileArg, { notes: opt('--note'), picked: opt('--picked') != null ? (opt('--picked') ? opt('--picked').split(',').map(Number) : []) : undefined });
    console.log(`${g.id}: ${g.notes ? `note "${g.notes}"` : 'no note'}; picked ${g.picked ? g.picked.join(', ') : 'none'}`);
  } else if (step === 'choose') {
    const b = S.choose(dir, fileArg);
    console.log(`base: ${r(b.file)}`);
  } else if (step === 'use') {
    const stage = opt('--stage', '700x1000').split('x').map(Number);
    if (stage.length !== 2 || stage.some((n) => !(n > 0))) throw new Error('--stage is WIDTHxHEIGHT, e.g. 600x600');
    const col = opt('--column') ? opt('--column').split('/').map(Number) : null;
    const u = S.use(dir, { view: opt('--view', 'front'), stage, trim: !flag('--no-trim'), column: col });
    console.log(`wrote ${r(u.file)} (${stage.join('x')}) from ${u.base.file}`);
  } else if (step === 'status') {
    const s = S.read(dir);
    if (s.media) console.log(`media: ${s.media.kind} ${s.media.file}`);
    for (const f of s.frames || []) console.log(`frame:${f.index}  ${f.time}s  ${f.file}`);
    for (const g of s.generations || []) console.log(`${g.id}: ${g.provider ? '[' + g.provider + '] ' : ''}"${g.description || g.prompt}"${g.reference ? ` (reference ${g.reference})` : ''}\n` + g.files.map((f, i) => `  ${g.id}:${i + 1}  ${f}`).join('\n'));
    console.log(`base: ${s.base ? s.base.file : '(none chosen)'}`);
    for (const [v, u] of Object.entries(s.uses || {})) console.log(`reference-${v}: ${u.file} from ${u.base.file}`);
  } else throw new Error(`unknown step "${step}" (import, frame, generate, record, mark, choose, use, status)`);
}

// Where the studio / demo is served: --base (RIGKIT_BASE), --host (RIGKIT_HOST),
// --trust-proxy (RIGKIT_TRUST_PROXY=1).
// The access token a fronting proxy adds as X-Rigkit-Access: from the env var
// --access-token-env names (or RIGKIT_ACCESS_TOKEN when it's set).
const accessToken = () => {
  const name = opt('--access-token-env');
  if (name) { const t = process.env[name]; if (!t) throw new Error(`${name} isn't set (--access-token-env)`); return t; }
  return process.env.RIGKIT_ACCESS_TOKEN || '';
};
const where = () => ({
  accessToken: accessToken(),
  mcp: flag('--mcp') ? { token: require('../js/lib/mcp').readToken(opt('--token-file')) } : null,
  base: opt('--base', process.env.RIGKIT_BASE || ''),
  host: opt('--host', process.env.RIGKIT_HOST || '127.0.0.1'),
  trustProxy: flag('--trust-proxy') || /^(1|true|yes)$/i.test(process.env.RIGKIT_TRUST_PROXY || ''),
});

function skill() {
  const dest = path.resolve(positional()[0] || '.', '.claude', 'skills', 'rigkit');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(path.join(KIT, 'skill', 'rigkit'))) fs.copyFileSync(path.join(KIT, 'skill', 'rigkit', f), path.join(dest, f));
  console.log(`installed the rigkit skill in ${path.relative(process.cwd(), dest) || '.'}`);
}

// A project kept as one file (.barare): commands work on its working copy
// (.rigkit/work, workcopy.js), laid out before and saved back after. --project
// names the file when a folder has several.
if (cmd && !['migrate', 'barare', 'init', 'skill', 'help', '--help', '-h', 'home', 'app', 'projects', 'git'].includes(cmd)) {
  const named = opt('--project');
  if (named) args.splice(args.indexOf('--project'), 2);
  const at = ['editor', 'mcp'].includes(cmd) ? positional()[0] : null;
  let file = null;
  try { file = require('../js/lib/workcopy').find(path.resolve(at || '.'), named); } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  if (file) {
    process.env.RIGKIT_PROJECT_FILE = file;
    const WC = require('../js/lib/workcopy'), work = WC.workOf(file);
    const tell = (r) => { for (const c of r.clashes) console.error(`rigkit: ${c.message} Your version is kept as ${path.relative(process.cwd(), path.join(work, c.path))}.mine.`); };
    try { tell(WC.sync(file, { by: cmd })); } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
    if (at) args[args.indexOf(at)] = work; else if (['editor', 'mcp'].includes(cmd)) args.splice(1, 0, work);
    else if (!args.includes('--config')) args.push('--config', path.join(work, 'rigkit.config.js'));
    // Saving: the working copy's changes go into the file, and what changed in
    // the file elsewhere comes out (told to the studio's pages, follow.js).
    const F = require('../js/lib/follow'), B = require('../js/lib/barare');
    let busy = false, logAt = 0;
    try { logAt = F.end(B.open(file)); } catch (e) { /* read when first saved */ }
    const save = () => {
      if (busy) return; busy = true;
      try {
        const p = B.open(file), who = F.after(p, logAt).by;
        const r = WC.sync(file, { by: cmd === 'editor' ? 'studio' : cmd === 'mcp' ? 'agent' : 'cli' });
        tell(r);
        logAt = F.end(p);
        const out = [...r.written, ...r.deleted];
        if (out.length) F.bus.emit('laid-out', { files: out.map((rel) => path.join(work, ...rel.split('/'))), by: who });
      } catch (e) { console.error('rigkit: saving into', path.basename(file), 'failed:', e.message); } finally { busy = false; }
    };
    process.on('exit', save);
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
    // The studio and an agent's server keep running: each change written here
    // is saved a moment after the last write, and the file's change log is
    // watched, so a change saved elsewhere (a command, an agent, another
    // studio, an undo) is laid out here within half a second.
    if (['editor', 'mcp'].includes(cmd)) {
      let soon = null;
      try {
        fs.watch(work, { recursive: true }, (ev, name) => {
          if (!name || /(^|[\\/])(\.rigkit|rigkit-build|node_modules)([\\/]|$)|\.mine$|\.tmp$/.test(String(name))) return;
          clearTimeout(soon); soon = setTimeout(save, 250);
        }).unref();
      } catch (e) { /* no file watching here: the slower save below still catches the copy's changes */ }
      setInterval(() => { try { if (F.end(B.open(file)) > logAt) save(); } catch (e) { /* the file is busy: next time */ } }, 400).unref();
      setInterval(save, 15000).unref(); // the copy's changes, should a write slip past the watcher
    }
  }
}

// Top-level commands: a flag this file never mentions is a mistake, not something
// to ignore (the editing commands check their own flags in cli.js).
if (['build', 'check', 'gait', 'capture', 'project', 'export', 'import', 'init', 'skill', 'source', 'demo', 'editor', 'mcp', 'home', 'app', 'projects', 'history', 'files', 'agent'].includes(cmd)) {
  const src = fs.readFileSync(__filename, 'utf8');
  const known = new Set([...src.matchAll(/--([a-z][\w-]*)/g)].map((m) => m[1]).concat([...src.matchAll(/\bo(?:\.([a-z][\w$]*)|\[\s*'([^']+)'\s*\])/g)].map((m) => m[1] || m[2])));
  const given = args.slice(1).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')[0]);
  try { require('../js/lib/cli').checkFlags(Object.fromEntries(given.map((k) => [k, true])), known, cmd); }
  catch (e) { console.error('rigkit:', e.message.replace(/ Known: .*/, ` (rigkit help lists them)`)); process.exit(1); }
}

try {
  if (cmd === 'build') build();
  else if (cmd === 'check') check();
  else if (cmd === 'gait') {
    // What makes a walk or run look wrong (feet skating, facing, hidden feet, arm phase), with fixes.
    const C = require('../js/lib/cli');
    const { pos, opt: o } = C.parseArgs(args.slice(1));
    const G = require('../js/lib/gaitcheck');
    const r = G.check(process.cwd(), { config: o.config && path.resolve(o.config), only: pos.length ? pos : null, states: o.states ? String(o.states).split(',') : null });
    console.log(o.json ? JSON.stringify(r, null, 2) : G.report(r) + (o.info ? '\n\n' + r.map((x) => x.info.map((i) => `${x.character}: ${i}`).join('\n')).join('\n') : ''));
    if (o.strict && r.some((x) => x.error || x.findings.some((f) => f.kind !== 'ground'))) process.exit(1);
  }
  else if (cmd === 'capture') {
    // A video of a person tracked (body and face) into a take for from-mocap.
    const C = require('../js/lib/cli');
    const { pos, opt: o } = C.parseArgs(args.slice(1));
    if (!pos[0]) { console.error('rigkit capture <video> [--out take.pose.json] [--from s] [--to s] [--crop x,y,w,h] [--fps 30] [--no-face] [--json]'); process.exit(1); }
    const num = (k) => (o[k] != null && o[k] !== true ? +o[k] : null);
    require('../js/lib/videotrack').capture(pos[0], { out: o.out && o.out !== true ? path.resolve(o.out) : null, from: num('from'), to: num('to'), crop: o.crop && o.crop !== true ? o.crop : null, fps: num('fps') || 30, face: !o['no-face'], say: (m) => console.error(m) })
      .then((r) => console.log(o.json ? JSON.stringify({ file: r.file, seconds: r.seconds, frames: r.frames, body: r.body, face: r.faces }) : `${path.relative(process.cwd(), r.file)}: ${r.seconds} s, ${r.frames} frames; a body in ${Math.round(r.body * 100)}%, a face in ${Math.round(r.faces * 100)}%\nput it on a character: rigkit anim <character> from-mocap ${path.relative(process.cwd(), r.file)} --state <state> --apply`))
      .catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'mocap') {
    // The motion library (clips that ship with rigkit, CMU's catalog, BVH folders).
    try { require('../js/lib/cli').mocapCmd(args.slice(1)); } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'project') {
    // The project's settings (rigkit.project.json), shared with the studio's ⓘ dialog and MCP.
    (async () => {
      const cfgFile = path.resolve(opt('--config') || 'rigkit.config.js');
      const P = require('../js/lib/project'), sub = args[1] || 'show';
      if (sub === 'show') return console.log(JSON.stringify({ settings: P.read(cfgFile) || {}, keys: Object.fromEntries(Object.entries(P.keys()).map(([k, v]) => [k, v.set ? 'set' : 'not set'])) }, null, 2));
      if (sub === 'check') {
        const r = P.check(cfgFile);
        console.log(`project views: ${P.viewsOf(cfgFile).map((v) => (v.kind === v.name ? v.name : `${v.name} (${v.kind})`)).join(', ')}`);
        for (const c of r) if (c.error) console.log(`${c.character.padEnd(12)} broken: ${c.error}`); else console.log(`${c.character.padEnd(12)} ${('has ' + (c.views || []).join(', ')).padEnd(26)} ${c.missing.length ? 'missing ' + c.missing.join(', ') : 'all required directions'}${c.directions.filter((d) => d.fallback).map((d) => `; ${d.direction} uses ${d.view} (fallback)`).join('')}${c.unverified.length ? `; unverified: ${c.unverified.join(', ')} (no eye rules)` : ''}`);
        if (flag('--strict') && r.some((c) => c.error || c.missing.length)) process.exit(1);
        return;
      }
      if (sub === 'eyes') {
        const only = args.slice(2).filter((x) => !x.startsWith('--'));
        const r = await P.eyes(cfgFile, { characters: only.length ? only : null });
        if (!r.length) return console.log('no eye rules: add characters.<name>.eyes to rigkit.project.json');
        for (const x of r) console.log(`${x.asIntended ? 'ok* ' : x.ok ? 'ok  ' : 'FAIL'} ${x.character} ${x.view} ${x.state}@${x.frame}: far eye ${x.far} ${Math.round(x.share * 100)}% visible${x.problem ? ` — ${x.problem}` : ''}`);
        if (r.some((x) => x.asIntended)) console.log('ok* = marked as intended (rigkit project accept)');
        if (r.some((x) => !x.ok)) console.log(P.REPORT_ONLY);
        if (flag('--strict') && r.some((x) => !x.ok)) process.exit(1);
        return;
      }
      if (sub === 'accept' || sub === 'unaccept') {
        const who = args[2];
        if (!who || !opt('--check')) throw new Error(`rigkit project ${sub} <char> --check eyes|gait [--view v] [--kind k] [--note "why"]`);
        const l = P.accept(cfgFile, { check: opt('--check'), character: who, view: opt('--view'), kind: opt('--kind'), note: opt('--note') }, { remove: sub === 'unaccept' });
        return console.log(`${sub === 'accept' ? 'marked as intended' : 'unmarked'}; ${l.length} marked in ${path.basename(P.fileOf(cfgFile))}`);
      }
      if (sub === 'set') {
        const next = P.validate({ ...(P.read(cfgFile) || {}), ...JSON.parse(args[2] || '{}') });
        const warn = P.warnings(cfgFile, next);
        if (warn.length && !flag('--yes')) { console.log(warn.join('\n') + '\nNot saved: add --yes to save anyway.'); return process.exit(1); }
        P.write(cfgFile, next);
        return console.log(`saved ${path.basename(P.fileOf(cfgFile))}${warn.length ? '\n' + warn.join('\n') : ''}`);
      }
      if (sub === 'start') { const r = require('../js/lib/newchar').start(cfgFile, args[2]); console.log(`drew a starter for ${r.name} in ${r.dir}`); for (const n of r.notes) console.log('note: ' + n); return; }
      if (sub === 'remove') { const r = P.removeCharacter(cfgFile, args[2]); return console.log(`removed ${args[2]} from ${r.config}${r.moved ? `; its folder is in ${r.moved}` : ''}`); }
      throw new Error('rigkit project show | check [--strict] | eyes [characters] [--strict] | set \'{json}\' [--yes] | remove <character> | start <character>');
    })().catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'export' || cmd === 'import') {
    // .golzar packages: one character, with or without its history.
    try {
      const cfgFile = path.resolve(opt('--config') || 'rigkit.config.js'), ctx = { config: cfgFile, root: path.dirname(cfgFile), by: 'cli' };
      const A = require('../js/lib/actions'), pos = args.slice(1).filter((x, i, l) => !x.startsWith('--') && !(l[i - 1] || '').match(/^--(out|name|config)$/));
      if (cmd === 'export') {
        if (!pos[0]) throw new Error('rigkit export <character> [--out file.golzar] [--no-history]');
        const e = A.exportChar(ctx, { character: pos[0], history: !flag('--no-history') });
        const out = path.resolve(opt('--out') || e.file);
        fs.writeFileSync(out, e.data);
        console.log(`${path.relative(process.cwd(), out)}: ${Math.round(e.data.length / 1024)} KB, ${e.manifest.files} files, ${e.manifest.setup} (${e.manifest.views.join(', ')})${e.manifest.history ? ', with its history' : ''}`);
      } else {
        if (!pos[0]) throw new Error('rigkit import <file.golzar> [--name n]');
        const r = A.importChar(ctx, fs.readFileSync(path.resolve(pos[0])), { name: opt('--name') });
        console.log([`imported ${r.name} into ${r.dir}${r.added ? ', added to rigkit.config.js' : ''}`, ...r.notes].join('\n'));
      }
    } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'versions') {
    const cfgFile = path.resolve(opt('--config') || 'rigkit.config.js');
    require('../js/lib/versions').run(cfgFile, args.slice(1).filter((x, i, l) => x !== '--config' && l[i - 1] !== '--config'), { by: 'cli' }).then((r) => {
      console.log(r.text);
      if (r.images && r.images.length) {
        const out = path.resolve(opt('--out') || 'rigkit-versions');
        fs.mkdirSync(out, { recursive: true });
        r.images.forEach((png, i) => { const f = path.join(out, `${i ? 'b' : 'a'}-${String(r.data.diff[i ? 'b' : 'a']).replace(/[^\w.-]/g, '_')}.png`); fs.writeFileSync(f, png); console.log(path.relative(process.cwd(), f)); });
      }
    }).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'scenario' || cmd === 'scenarios') {
    require('../js/lib/scenario').cmd(cmd === 'scenarios' && !args[1] ? ['list', ...args.slice(1)] : args.slice(1)).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'history') {
    try {
      const HI = require('../js/lib/history');
      const r = HI.run(HI.fileFor('.'), positional().slice(0), { by: 'cli', limit: +opt('--limit', 30) || 30 });
      console.log(flag('--json') ? JSON.stringify(r.data, null, 1) : r.text);
    } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'git') {
    // Readable diffs and merges for project files (gitview.js); git calls textconv and merge itself.
    try {
      let file = null;
      try { file = require('../js/lib/workcopy').find(process.cwd(), opt('--project')); } catch (e) { /* several: name one */ }
      process.exitCode = require('../js/lib/gitview').cmd(args.slice(1).filter((a, i, l) => a !== '--project' && l[i - 1] !== '--project'), { file });
    } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'files') {
    // One character of a project file as plain files to edit, then checked and taken back (filesview.js).
    try {
      const HI = require('../js/lib/history');
      const r = require('../js/lib/filesview').run(HI.fileFor('.'), positional(), { by: 'cli', to: opt('--to') && path.resolve(opt('--to')), build: !flag('--no-build'), force: flag('--force') });
      console.log(flag('--json') ? JSON.stringify(r.data, null, 1) : r.text);
      if (r.failed) process.exit(1);
    } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'migrate' || cmd === 'barare') {
    try { require('../js/lib/barare').cmd(args); } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'label' || cmd === 'labels' || cmd === 'rekey') {
    // Keys and labels (naming.js): renaming sets a label; keys and everything using them stay.
    try {
      const N = require('../js/lib/naming'), cfgFile = path.resolve(opt('--config') || 'rigkit.config.js');
      const ctx = { cfg: require('../js/lib/config').load(cfgFile), cfgFile }, a = positional();
      if (cmd === 'labels') {
        const all = N.all(ctx, a[0]);
        console.log(flag('--json') ? JSON.stringify(all, null, 1) : Object.entries(all).filter(([, l]) => l.length).map(([k, l]) => `${k}s:\n` + l.map((x) => `  ${(x.expression ? x.expression + '.' : '') + x.key}${x.label !== x.key ? `  "${x.label}"` : ''}${x.set ? '' : '  (made from the key)'}`).join('\n')).join('\n') || 'nothing yet');
      } else {
        const kind = a[0];
        if (!N.KINDS.includes(kind)) throw new Error(N.USAGE);
        const where = ['part', 'state', 'expression', 'shape'].includes(kind) ? { character: a[1] } : kind === 'option' ? { character: a[1], expression: a[2] } : kind === 'actor' ? { scenario: a[1] } : kind === 'node' && a.length > 3 ? { behavior: a[1] } : {};
        const rest = a.slice(1 + Object.keys(where).length);
        if (rest.length !== 2) throw new Error(N.USAGE);
        if (cmd === 'rekey') {
          const r = N.rekey(ctx, kind, rest[0], rest[1], where);
          console.log(`${r.kind} ${r.from} has the key ${r.to} now${r.changed.length ? `; rewritten: ${r.changed.join(', ')}` : ''}`);
          for (const w of r.warnings) console.error('note:', w);
        } else {
          const r = N.setLabel(ctx, kind, rest[0], rest[1], where);
          console.log(`${r.kind} ${r.key} is labelled "${r.label}" (its key stays ${r.key})`);
        }
      }
    } catch (e) { console.error('rigkit:', e.message); process.exit(1); }
  }
  else if (cmd === 'init') init();
  else if (cmd === 'skill') skill();
  else if (cmd === 'source') source().catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  else if (['parts', 'anim', 'rig', 'behavior', 'ask', 'draw', 'previews'].includes(cmd)) {
    const C = require('../js/lib/cli');
    const rest = args.slice(1);
    const envs = args.map((x, i) => (args[i - 1] === '--env' ? x : null)).filter(Boolean);
    const run = cmd === 'parts' ? () => C.partsCmd(rest) : cmd === 'anim' ? () => C.animCmd(rest) : cmd === 'rig' ? () => C.rigCmd(rest) : cmd === 'behavior' ? () => C.behaviorCmd(rest)
      : cmd === 'ask' ? () => C.askCmd(rest, { config: path.resolve(opt('--config') || 'rigkit.config.js'), env: envs, chatProvider: opt('--chat-provider'), chatModel: opt('--chat-model') })
      : () => C.drawCmd(rest, cmd);
    Promise.resolve().then(run).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'render' || cmd === 'verify') {
    // Frames on a virtual clock (headless Chromium, set up once with --setup).
    const C = require('../js/lib/cli');
    const { pos, opt: o } = C.parseArgs(args.slice(1));
    const V = require('../js/lib/verify');
    // --help prints the usage (it used to render every character).
    if (o.help || o.h || pos[0] === 'help') { const u = fs.readFileSync(__filename, 'utf8').split('\n').filter((l) => new RegExp(`^\\s+rigkit ${cmd}\\b`).test(l)); console.log(u.join('\n') || `rigkit ${cmd}: see rigkit help`); }
    else if (o.setup) { require('../js/lib/render').setup({ download: !!o['download-chromium'], rive: !!o.rive }); }
    else if (cmd === 'render') V.render(o, pos).then((r) => console.log(`${r.files.length} frame${r.files.length === 1 ? '' : 's'} in ${path.relative(process.cwd(), r.out) || '.'}`)).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
    else V.verify(o, pos, { log: o.json ? () => {} : console.log }).then((r) => {
      if (o.json) console.log(JSON.stringify(r, null, 2));
      else { for (const n of r.notes) console.log(`note  ${n}`); console.log(`\nrigkit verify: ${r.pass ? 'pass' : 'FAIL'} (report: ${path.relative(process.cwd(), o.out ? path.resolve(o.out) : path.join(require('../js/lib/config').load(o.config).root, 'rigkit-verify')) || '.'}/report.json, index.html, sheets/)`); }
      if (!r.pass) process.exitCode = 1;
    }).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'agent') {
    // On call: ends when the studio sends work, which wakes an agent whose harness resumes on that.
    if (positional()[0] !== 'watch') throw new Error('rigkit agent watch [--minutes 480]   (leave it running in the background: it ends when the studio sends work)');
    const minutes = +opt('--minutes', 480);
    if (!(minutes > 0)) throw new Error('--minutes: how long to watch');
    require('../js/lib/agentwake').watch(path.dirname(path.resolve(opt('--config') || 'rigkit.config.js')), { minutes }).then((open) => {
      console.log(open.length ? `The studio sent work: call rigkit_agent_tasks, then claim and finish ${open.length > 1 ? `these ${open.length}` : 'it'}: ${open.map((t) => t.title).join('; ')}` : 'No work came. Start it again to stay on call.');
      process.exit(0);
    }).catch((e) => { console.error('rigkit:', e.message); process.exit(1); });
  }
  else if (cmd === 'mcp') {
    // An MCP server for agents and harnesses: stdio, or HTTP with a bearer token.
    const root = path.resolve(positional()[0] || '.');
    const config = path.resolve(opt('--config') || path.join(root, 'rigkit.config.js'));
    process.chdir(root);
    const M = require('../js/lib/mcp');
    const allowOrigins = args.map((x, i) => (args[i - 1] === '--allow-origin' ? x : null)).filter(Boolean);
    if (flag('--http')) M.http({ root, config, port: +opt('--port', 8792), host: opt('--host', process.env.RIGKIT_HOST || '127.0.0.1'), base: opt('--base', process.env.RIGKIT_BASE || ''), token: M.readToken(opt('--token-file')), allowOrigins, accessToken: accessToken() });
    else M.stdio({ root, config });
  }
  else if (cmd === 'demo') {
    let out = path.resolve('rigkit-build');
    let root = process.cwd();
    try {
      ({ out, root } = load(opt('--config')));
    } catch (e) {
      /* no config: the default folder */
    }
    serve({ root, out, port: +opt('--port', 8790), page: 'demo/index.html', ...where() });
  } else if (cmd === 'app') {
    // The desktop app (desktop/): Electron, fetched into desktop/node_modules on first use.
    const D = path.join(KIT, 'desktop');
    const bin = (() => { try { return require(path.join(D, 'node_modules', 'electron')); } catch (e) { return null; } })();
    if (!bin) {
      if (!flag('--install')) { console.error(`rigkit: the desktop app needs Electron, about 100 MB, fetched once: run rigkit app --install (or npm install in ${D})`); process.exit(1); }
      const r = require('child_process').spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: D, stdio: 'inherit' });
      if (r.status !== 0) process.exit(r.status || 1);
    }
    if (flag('--package')) {
      // The app as something to put in Applications: it carries this rigkit. Not signed by
      // Apple (that's paid), so another Mac asks before opening it the first time.
      const B = path.join(D, 'node_modules', '.bin', 'electron-builder');
      if (!fs.existsSync(B)) { const r = require('child_process').spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: D, stdio: 'inherit' }); if (r.status !== 0) process.exit(r.status || 1); }
      const v = require('../package.json').version;
      const r = require('child_process').spawnSync(B, ['--publish', 'never', ...(flag('--dir') ? ['--dir'] : []), `-c.extraMetadata.version=${v}`], { cwd: D, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
      if (r.status !== 0) process.exit(r.status || 1);
      const made = fs.readdirSync(path.join(D, 'dist')).filter((f) => /\.(dmg|exe|AppImage)$/.test(f) || /^(mac|win|linux)/.test(f));
      console.log(`made the app: ${made.map((f) => path.join(D, 'dist', f)).join('\n              ')}`);
      process.exit(0);
    }
    const at = positional()[0];
    const child = require('child_process').spawn(require(path.join(D, 'node_modules', 'electron')), [D, ...(at ? [path.resolve(at)] : [])], { detached: true, stdio: 'ignore', env: (({ ELECTRON_RUN_AS_NODE, ...e }) => e)(process.env) });
    child.unref();
    console.log('rigkit: opening the desktop app');
  } else if (cmd === 'home') {
    require('../js/lib/home').serveHome({ port: +opt('--port', 8800), host: opt('--host', '127.0.0.1') });
  } else if (cmd === 'projects') {
    const H = require('../js/lib/home');
    const [sub = 'list', arg] = positional();
    if (sub === 'list') {
      const l = H.list();
      if (flag('--json')) console.log(JSON.stringify(l, null, 2));
      else console.log(l.length ? l.map((p) => `${p.id}  ${p.pinned ? '* ' : '  '}${p.name.padEnd(22)} ${p.shown}${!p.exists ? '  (not found)' : !p.kind ? '  (not a rigkit project)' : ''}`).join('\n') : 'no projects yet: rigkit projects add <dir>, or find <dir>');
    } else if (sub === 'add') { if (!arg || !H.kindOf(path.resolve(arg))) { console.error(`rigkit: ${arg || '(none)'} isn't a rigkit project folder`); process.exit(1); } console.log(H.add(path.resolve(arg))); }
    else if (sub === 'find') { const d = H.find(arg || '.'); d.forEach((x) => H.add(x)); console.log(d.length ? d.join('\n') : 'no rigkit projects there'); }
    else if (['pin', 'unpin', 'forget'].includes(sub) && arg) { if (!H.get(arg)) { console.error(`rigkit: no project ${arg} (rigkit projects list)`); process.exit(1); } sub === 'forget' ? H.forget(arg) : H.pin(arg, sub === 'pin'); }
    else { console.error('rigkit projects [list] | add <dir> | find <dir> | pin <id> | unpin <id> | forget <id>'); process.exit(1); }
  } else if (cmd === 'editor') {
    let root = path.resolve(positional()[0] || '.');
    // A working copy from Git (a hosted studio): clone, then save to a draft branch.
    let git = null;
    const repo = opt('--repo', process.env.RIGKIT_REPO);
    if (repo) {
      const GS = require('../js/lib/gitsync');
      const wc = GS.clone({ repo, base: opt('--branch', process.env.RIGKIT_BRANCH || 'main'), draft: opt('--draft-branch'), workdir: opt('--workdir', process.env.RIGKIT_WORKDIR) });
      root = positional()[0] ? path.resolve(wc.dir, positional()[0]) : wc.dir;
      git = GS.syncer({ ...wc, debounceMs: +(process.env.RIGKIT_SYNC_DEBOUNCE_MS || 15000) });
      git.hook();
      console.log(`rigkit: saving to ${wc.draft} (never ${wc.base}); a pull request opens on the first push`);
    }
    const config = path.resolve(opt('--config') || path.join(root, 'rigkit.config.js'));
    const envs = args.map((x, i) => (args[i - 1] === '--env' ? x : null)).filter(Boolean);
    serve({ root, out: '', port: +opt('--port', 8791), page: 'editor/studio.html', config, env: envs, provider: opt('--provider'), model: opt('--model'), chatProvider: opt('--chat-provider'), chatModel: opt('--chat-model'), ...where(), git });
  } else console.log(HELP);
} catch (e) {
  console.error('rigkit:', e.message);
  process.exit(1);
}
