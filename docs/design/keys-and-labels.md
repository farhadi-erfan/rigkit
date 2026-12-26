# Keys and labels: stable identity in rigkit

Status: agreed plan (2026-12-25). Stage 1 built: `rigkit label | labels | rekey`, the `rigkit_labels` tool, labels in the studio's character menu and animation list (js/lib/naming.js). Labels in the studio's other lists (expressions, scenarios, behavior nodes) come next.
Stage 2, first part, built (js/lib/redraw.js): parts redraw when the drawing code changes (the studio on save, `rigkit build`), hand-edited parts keep their edits ("edited by hand", Reattach to the drawing), and a part renamed in the code is offered as the same part (`rigkit parts <char> relink`), keeping its key. Still to do: fold `names.json` and `parts.json` into the part data, which fits best with stage 3 (parts as rows in the project file).
Stage 3 built (js/lib/charkey.js, js/lib/partdoc.js): a character's key changes on purpose (`rigkit rekey character`, Rename… in the Project tab), moving its folder, rig, drawing code, config line and built file and rewriting scenarios, behaviors, project settings and versions; each character's part data is one document, `edits/parts.json`, with sections (parts, order, names, labels, pivots, paint) keyed by part key, old separate files folded in on the next save. Sections rather than one record per part: every reader already looks things up by key, so the move kept each reader as it was. The studio's other lists show labels too: expressions and their options in Animate, behavior nodes in the graph, node list, Start menu and connections (the node inspector's Name sets the label, Key changes the key), scenarios by their title.

## The problem

Today a name is three things at once: the handle in the drawing code
(`Part('lid', …)`), the name people see, and the key every other file uses.
Nothing has an identity that outlives a rename:

- characters, scenarios and project behaviors are identified by file or folder name;
- parts, animations, expressions and shape keys are keys in maps; scenario
  actors have an `id`, but it's an editable name;
- only parts and behavior nodes can be renamed, and a part rename misses limb
  choices, eye settings, and shape variants and keys;
- a rename on one git branch plus an edit on the other loses the edit (the
  merge sees a delete and an add).

The deeper cause for parts is two sources of truth: the drawing code makes the
parts, and every edit outside it is a patch re-applied by name after each
redraw (`edits/names.json`, `edits/parts.json`).

## The model

- **Key:** short, readable, made from the name given when something is
  created (lowercase, hyphens, `-2` if taken), then **frozen**. Files, folders,
  references and the runtime use keys. The studio shows a key as small grey
  text; changing one is a deliberate, separate action that rewrites every
  reference.
- **Label:** what people see and type; any text (spaces, any language).
  Renaming changes the label only.
- **Handles:** app code uses keys (`setState('walk')`). Tools, the command line
  and agents accept a key, or a label when it's unambiguous.
- **Existing projects:** today's names become the keys, labels start equal, so
  nothing visible changes.

Entities with keys and labels: characters, parts, animation states,
expressions (groups and options), shape variants and keys, behaviors and their
nodes, scenarios, scenario actors, effects and nests, project inputs, actions,
events and vars.

## Parts: data first, linked to the code

- The project's data is the source of truth: each part's shapes, place in the
  tree and pivot are saved by key, with a label.
- Each part remembers whether it's **linked** to the drawing code. Parts the
  code makes start linked.
- **Saving the drawing code redraws linked parts automatically** (matched by
  key), and the studio shows it; undo takes it back. Parts the code doesn't
  make are kept; new parts it makes are added. If a linked part's key changed
  in the code (one vanishes, one appears in the same place), rigkit asks
  whether it's the same part and records the link.
- **Editing a linked part by hand** (reshape, recolour, split), in the studio
  or by an agent, **detaches it quietly**: it shows an "edited by hand" mark
  with Reattach, which takes the code's version back.
- Renames, labels, adding parts and expressions are plain data edits: the
  patch files fold into the data.

This keeps what drawing code is good at (an agent can change line weight
everywhere in one edit) without the code and hand edits fighting, like a
design tool's component instances and overrides.

## Stages

1. **Keys and labels everywhere.** Every entity above gets its key (today's
   name) and a label. Renaming in the studio, command line and agent tools
   sets the label, so no file that refers to it changes, and a rename on one
   git branch plus an edit on the other merge cleanly. Changing a key is a
   separate, deliberate operation per kind that rewrites every reference,
   closing today's gaps (limbs, eyes, variants, shape keys, scenario clips and
   nests, behavior actors).
2. **Parts as data, linked to the code.** Redrawing updates linked parts;
   hand edits detach; `names.json` and `parts.json` fold into the data; the
   Parts tab and its assistant edit the data directly.
3. **References by key inside the project file.** Entities become rows keyed
   by key inside the `.barare`; the working copy lays out folders named by key
   for the drawing code and builds.

The runtime keeps taking keys throughout, so apps don't change.
