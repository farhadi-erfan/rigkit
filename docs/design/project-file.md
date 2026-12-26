# rigkit project files: design

Status: proposal, for approval before any code.

## Goal

A rigkit project becomes one reliable file instead of a tree of loose files
and file names, like a design app's project file:

- rigkit can be **installed in a code project** (library, command line,
  agent tools, runtime) with or without the studio;
- a **rigkit app on the computer** keeps recent projects and opens any project;
- **agents** keep working through rigkit's tools, and can lay work out as
  readable files when they need to;
- nothing gets lost or silently overwritten when the studio, the command line
  and an agent work on the same project at once.

## File types

All six are the same container (SQLite, below), holding different amounts.

| File       | Holds                                             | Used for |
|------------|---------------------------------------------------|----------|
| `.barare`  | a whole project                                   | the working file you open and save |
| `.golzar`  | one character (drawing, rig, parts, animations, behavior, gallery and chats if wanted) | sharing or reusing a character |
| `.modiri`  | one behavior tree                                 | sharing a behavior; giving several characters the same one |
| `.hatami`  | one sequence, plus the sequences, characters and media it uses | sharing a sequence |
| `.ezati`   | one or more animations (states), described by body part, not by one character | sharing animations between characters and projects |
| `.ayish`   | one limb mapping: which body part of one character (or a person, for capture) drives which part of another | reusing a mapping across captures, characters and projects |

- A `.barare` is the source of truth. The other three are exchange files:
  importing one copies its documents into a project, and exporting copies them
  out. Because the container is the same, importing and exporting is copying
  rows, not converting formats.
- **`.golzar` today** is a zip of the character's files. It moves to the new
  container. rigkit keeps reading the old zip ones.
- **Behavior trees become their own things.** Today a behavior belongs to one
  character (its `behavior.json`). A `.modiri` needs behaviors to be documents
  of their own that characters point to. A character with its own behavior
  keeps working exactly as now.
- **Why new formats for animations and mappings.** There's no standard for
  either in 2D rigs.
  - **Animations:** BVH is the known format, but it describes a 3D skeleton
    from motion capture. Lottie is the known vector format, but it's finished
    playback with no rig to put on another character. Spine and DragonBones
    have their own formats, each tied to its own runtime and skeleton.
  - **Mappings:** 3D tools have common bone names (the Mixamo and HumanIK
    style), but no file for 2D limb mappings.

  So `.ezati` and `.ayish` are rigkit's own. The body-part names follow the
  common 3D bone names where they overlap, and rigkit also exports an
  animation as BVH where it can, so other tools can take it.
- **An `.ezati` animation goes on any character with the same body parts.**
  Its keys are stored by body-part role (arm, forearm, head, mouth shapes,
  expressions), the way capture already puts motion on a character. A
  character that's missing a part simply doesn't get that part's motion.
  Saved mappings (`.ayish`) handle characters built differently.
- **Sequences inside sequences (new).** A sequence can place another sequence
  on its timeline like a clip, with a start, length, position and scale. It
  plays inside the parent's time. A sequence can't contain itself, directly or
  through another sequence.

## The container

One SQLite file per project, opened through Node's built-in SQLite. Inside, it
works like a document store:

```
meta(key, value)                    format version, the rigkit version that last wrote it, project name
docs(kind, id, rev, json, updated, by)
                                    one row per character, rig, state, part list, behavior, sequence, setting…
changes(seq, at, by, kind, id, rev, patch)
                                    every edit: history, undo, "what did the agent change"
media(hash, mime, data)             images, video, audio: stored once by content
refs(kind, id, hash, role)          which document uses which media
names(kind, id, label)              versions and named points in history
work(…)                             rigkit's working state: agent tasks, live status, chat (what state.db holds today)
```

- **Big JSON is kept in pieces.** A JSON document over 64 KB whose top level is
  an object (a character's animations) is stored one top-level key per piece,
  plus a short list of the pieces. A revision that changes one animation stores
  only that animation; the document's hash, history and reads are unchanged.
  Documents in a layout of their own are kept whole, so every revision still
  reads back byte for byte.
- **Documents stay JSON.** A rig, a state's poses or a sequence is one JSON
  document, so adding a field never needs a database migration. SQLite can
  index fields inside the JSON when a search needs it.
- **Actors are slots (new).** In a sequence, each actor is a slot: a role
  name, the character playing it now, and the motion on its timeline (which
  states, when, where and how big). The motion belongs to the slot, not to
  the character.
  - **Replace a character:** in Scenarios, choose another character for a slot.
    Its timing stays, and its animations are put on the new character through
    body-part roles and any saved mapping, the same way an `.ezati` is applied.
    Anything that doesn't carry over (a state the new character can't play, a
    part it doesn't have) is listed, not dropped silently.
  - **Keep the original too:** the old character stays in the project, and the
    slot can switch back. A slot can also be duplicated, so both characters
    play side by side.
  - **A `.hatami` can carry its characters or leave them out.** Left out,
    each slot holds a plain placeholder character that already has the
    animations. Opening it shows the placeholders, and you drop your own
    characters into their slots.
  - **Drag and drop:** dropping a `.golzar`, `.ezati`, `.ayish`, `.modiri` or
    `.hatami` anywhere in the studio imports it. A character dropped on a slot
    in Scenarios replaces that slot's character.
  - **This comes first, before the project file,** in today's folder-based
    projects, because it doesn't depend on the new container.
- **Media is stored by content.** The same picture used ten times is stored
  once, and a picture nothing uses any more is cleaned up.

## Rules that keep it from getting messed up

1. **One way in.** The studio, the command line and the MCP server all go
   through the same storage module. Every save is a transaction. No other code
   opens the file for writing.
2. **No silent overwrites.** Every document has a revision number. A save must
   say which revision it started from. If someone else saved in between, rigkit
   merges the JSON when the edits don't touch the same fields, and refuses with
   a clear message when they do. This covers you and an agent editing the same
   character at once.
3. **Every change is recorded** in `changes`. Undo, redo, versions, "restore
   to before the agent's edits" and the studio's live updates all read from
   this one place. Old detail is compacted over time, and named versions are
   always kept.
4. **The file knows its version.** `meta` records the format version.
   - rigkit refuses to open a file written by a newer format, and says which
     version to update to.
   - Before upgrading an older file, rigkit writes a backup copy next to it.
5. **Crash safety.** SQLite's write-ahead log keeps a crash from damaging the
   file.
   - The log lives in two helper files next to the project while it's open.
     rigkit folds them back in on close, so a closed project is one file.
   - Copying or syncing a project while it's open can lose recent edits. The
     app warns when a project sits in a synced folder (Dropbox, iCloud,
     OneDrive).
6. **Autosave, like design apps.** Every edit is saved as soon as it's made,
   as one small transaction. There's no Save button to forget and nothing
   waiting in memory to lose.
   - **Versions you name** are the "save as a milestone" step: a named point in
     history you can always go back to.
   - **Crash recovery:** after a crash, the studio reopens exactly where it was,
     because nothing was unsaved.
   - Autosave keeps the window for conflicts small, but it doesn't remove it:
     the revision rule (2) still guards edits made at the same moment.
7. **Backups.** The app keeps a rolling backup of each open project (SQLite's
   online backup), every few minutes and on close.

## Installing: in a project, on the computer, or both

- **In a code project:** `npm install rigkit` gives the library, the command
  line, the agent tools (MCP) and the runtime the game uses. The studio comes
  with it but is optional.
- **On the computer:** the rigkit app has a home page with recent and pinned
  projects, New project, Open, and a project switcher. First this works in the
  browser at one fixed address; later as a desktop app (Electron).
- **Which rigkit runs a project.** When a project has rigkit installed, the app
  runs **that project's rigkit** on it, not its own. If the project has no
  rigkit of its own, the app uses its built-in copy. So the app, the project's
  command line and its agents always agree on one version.
- **When the project is newer than the app,** the app says so and offers to
  update itself ("update your studio"). It does not open the project with an
  older version.
- **Where the file lives in a code project:** a `.barare` file at a known
  place, for example `art.barare` next to the code, named in `package.json` or
  found automatically. A code project can have several, and the home page
  lists each. Built art stays as plain files in `rigkit-build/`,
  because the game imports them. They're always rebuilt from the project file,
  and `rigkit check` confirms they match it.

## The working copy (decided)

rigkit's drawing step (Python), builds and renderer need real files. So a project
file is laid out in `.rigkit/work` beside it, and the command line, the studio
and the agent server work there.

- **Saving back:** changes in the copy are saved into the project file after
  every command, and every moment while the studio or the agent server runs.
  Each save names the revision it started from, so the revision rules apply.
- **Paths to rigkit:** paths to rigkit's own code are kept in the file as
  `rigkit:<path inside rigkit>` and pointed at the running rigkit in the copy.
- **Builds:** the copy's build folder links to the project's own, so built art
  lands where the app imports it.
- **The project folder** shows the `.barare`, the built art and `.rigkit/`.

## Agents

- **rigkit's tools first.** Agents use the MCP tools and the command line as
  they do today. Every tool reads and writes the project file through the rules
  above.
- **A files view for big edits.**
  - `rigkit open <character> --files` lays a character out as readable files
    (its drawing code, rig, poses, parts) in a working folder, each stamped with
    the revision it came from.
  - `rigkit save <character> --files` checks them (they must parse and build)
    and takes them back in. The revision rule applies, so an agent's stale
    copy can't overwrite newer work.
  - The working folder is a temporary copy, never the source of truth.
- **The studio still follows agents live,** now from the `changes` table
  instead of watching files.

## Git

- A `.barare` is binary. rigkit installs a git text view for it: `git diff`
  and pull requests show the changed documents as readable JSON and the
  changed media by name and size.
- Two branches that both changed the project file are merged by a rigkit merge
  step, document by document, using the same revision rules. Changes to the
  same field are listed for a person to choose.
- Large media can go through Git LFS if a project wants it. That stays
  optional.

## Moving existing projects

Tom Stretch, Sticky Disasters, edare-bargh and BoredGames, plus any project
that uses rigkit today:

1. `rigkit migrate` reads the project's folders and its `.rigkit/state.db`,
   and writes one `.barare`.
2. It builds from the new file and compares the output with what the folders
   build. They must match exactly.
3. The old folders stay untouched until the project is confirmed working from
   its file. Only then does a second, explicit step remove them.

## Phases

0. **Actor slots, now, in today's projects.** Replace a character in
   Scenarios while keeping its motion, keep or duplicate the original, and drag
   and drop a `.golzar` anywhere in the studio to import it. This works with
   today's folders.
1. **The container and the storage module.** The `.barare` file, the command
   line and the agent tools working on it, `rigkit migrate`, and the new
   `.golzar`. The studio still runs on folders during this phase, through the
   same module.
2. **The studio on the file.** The browser home page with recent projects, one
   address for every project, live updates from `changes`, and undo and history
   from `changes`.
   - First part (done): `rigkit home`, with a per-computer project list
     (`projects.db`), New, Open and Find. Each project's studio runs as its own
     process behind `/p/<id>/`, using the project's own rigkit when installed.
     A project file saves a moment after each change.
   - History (done): `changes` read as edits (one per save: changes in one
     transaction share its time). Undo one edit (pieces changed since are
     left alone; undoing an undo redoes it), or take the whole project back to
     just after an edit; both are new edits. `rigkit history`, the studio's
     History window and the `rigkit_history` agent tool.
   - Following `changes` (done, js/lib/follow.js): the studio and an agent's
     server watch the file's change log twice a second; a change saved into
     the file elsewhere (an undo, a merge, an agent's own copy, another
     machine's save) is laid out in their working copy at once and told to the
     studio's pages with who saved it. A full save every 15 seconds stays as a
     fallback for writes the file watcher misses.
3. **Exchange and history.** Done so far: `.ezati` (export and import by body role, CLI, studio Share… and drop, agent tool through `rigkit_anim`); BVH export (`rigkit anim <char> export <state> --bvh`, studio Share… for 3D tools; it reads back through rigkit's own BVH import); `.ayish` (limb choices by view, matched by view name or kind; CLI, studio and drop); `.modiri` (one behavior; its character plays as the target, `--map` for others; CLI, Behavior tab and drop); scenarios inside scenarios and `.hatami` (with or without characters; left-out characters come in as stand-ins: the starter figure under their key, playing the scenario's animations from a `.ezati` inside the file). Git: `rigkit git setup` (textconv and a merge driver; clashes chosen with `rigkit git take`); the working copy's notes moved out of the project file into `.rigkit/copies.sqlite`, so switching branches can't save an old branch over a new one. The files view: `rigkit files open|status|save|close` and `rigkit_files` (save checks parse, drawing and build in a throwaway copy, then merges by revision).
   `.modiri` (behaviors as their own documents),
   `.hatami` (sequences inside sequences, placeholders), `.ezati` (animations
   by body part, plus BVH export), `.ayish` (saved mappings), drag and drop for
   all of them, the files view for agents, and the git text view and merge
   step. The studio's layout is reworked around projects and these files where
   it helps.
4. **The desktop app.** Electron, running the project's own rigkit when it has
   one; offers to update itself when a project needs a newer rigkit.
   - Done (desktop/, `rigkit app`): the home page in a window, the system's
     Open dialog, File menu with Open Recent, one running app at a time,
     version checks (a project's own newer rigkit opens with an update offer;
     a project file of a newer format waits for the update), and updating a
     git checkout from the app.
   - Still to do: a packaged, signed app to download (electron-builder), and
     `.barare` files opening from Finder, which needs the packaged app.

Stable identity (keys and labels, parts as data linked to the drawing code) has its own plan: [keys-and-labels.md](keys-and-labels.md).

## Decided

- A code project can have several `.barare` files.
- Keep all history for now. Watch how big projects get, and add compacting
  only if they need it.
- A `.hatami` can carry its characters or use placeholders. Characters can
  always be replaced while the originals are kept.
- Autosave every edit, with named versions as milestones.
