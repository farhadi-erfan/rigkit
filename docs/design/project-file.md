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

All four are the same container (SQLite, below), holding different amounts.

| File       | Holds                                             | Used for |
|------------|---------------------------------------------------|----------|
| `.barare`  | a whole project                                   | the working file you open and save |
| `.golzar`  | one character (drawing, rig, parts, animations, behavior, gallery and chats if wanted) | sharing or reusing a character |
| `.modiri`  | one behavior tree                                 | sharing a behavior; giving several characters the same one |
| `.hatami`  | one sequence, plus the sequences, characters and media it uses | sharing a sequence |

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

- **Documents stay JSON.** A rig, a state's poses or a sequence is one JSON
  document, so adding a field never needs a database migration. SQLite can
  index fields inside the JSON when a search needs it.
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
6. **Backups.** The app keeps a rolling backup of each open project (SQLite's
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
- **Where the file lives in a code project:** one `.barare` file at a known
  place, for example `art.barare` next to the code, named in `package.json` or
  found automatically. Built art stays as plain files in `rigkit-build/`,
  because the game imports them. They're always rebuilt from the project file,
  and `rigkit check` confirms they match it.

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

1. **The container and the storage module.** The `.barare` file, the command
   line and the agent tools working on it, `rigkit migrate`, and the new
   `.golzar`. The studio still runs on folders during this phase, through the
   same module.
2. **The studio on the file.** The browser home page with recent projects, one
   address for every project, live updates from `changes`, and undo and history
   from `changes`.
3. **Exchange and history.** `.modiri` (behaviors as their own documents),
   `.hatami` (sequences inside sequences), the files view for agents, and the
   git text view and merge step.
4. **The desktop app.** Electron, running the project's own rigkit when it has
   one; offers to update itself when a project needs a newer rigkit.

## Open questions

- Is one name enough for the project file in a code project (`art.barare`),
  or should a project be able to have several?
- How long to keep detailed history before compacting it: a fixed number of
  days, or a size limit?
- Should a `.hatami` always carry copies of the characters it uses, or can it
  point to characters in a project when shared within the same project?
