// Messages for the studio in plain words. The CLI, the MCP tools and the
// server's own code speak in files and commands (edits/poses.json, run
// rigkit build, draw.py --parts); the studio names what a person sees and
// presses instead. Every message the server sends the studio goes through
// plain(): errors, warnings, status rows, notes. The CLI and MCP keep the
// originals.
'use strict';

// Ordered: longer, more specific phrases first.
const RULES = [
  // A file a message starts with ("edits/parts.json: ...").
  [/^(?:[\w.-]+\/)*edits\/[\w-]+\.json:\s*/gm, ''],
  // Command hints in brackets: "(rigkit parts cat list)", "(run its draw.py --parts first)".
  [/\s*\((?:run |see |press )?(?:its |the character's )?(?:`)?(?:rigkit [^)]*|python3? [^)]*|draw\.py[^)]*|README[^)]*)\)/g, ''],
  [/;?\s*rigkit parts \S+ revert [^.;]*[.;]?/g, ''],
  [/\s*\((?:[\w.-]+\/)*edits\/[^)]*\)/g, ''],
  [/\bno rigkit\.config\.js(?: in this folder)?/g, "this folder isn't a rigkit project"],
  // Doing things.
  [/[:;,]\s*run `?rigkit build`?(?: [\w-]+)?\b/g, ': press Build'],
  [/\brun `?rigkit build`?(?: [\w-]+)?\b/g, 'press Build'],
  [/[:;,]\s*`?rigkit build`?(?: [\w-]+)?(?=$|[.;,)])/g, ': press Build'],
  [/\(?`?rigkit build`? (?:writes|copies|puts) it(?: in the app)?\)?/g, '(Build makes it)'],
  [/\(`?rigkit build`?\)/g, '(press Build)'],
  [/\brigkit build\b/g, 'Build'],
  [/\brun (?:the character's |its )?draw\.py --parts(?: first)?(?: \(rigkit draw\))?/g, 'press From drawing in the Build tab'],
  [/\b(?:re-?)?run (?:the character's |its )?draw\.py(?: first)?/g, 'press From drawing in the Build tab'],
  [/\bpress From drawing \(draw\.py --parts\)/g, 'press From drawing in the Build tab'],
  [/\brigkit project check\b/g, "the Project tab's check"],
  [/\brigkit project start \S+/g, 'Start a drawing (Project tab)'],
  [/\brigkit init\b/g, 'New project'],
  // Keys.
  [/\bset (?:OPENAI_API_KEY|GEMINI_API_KEY)(?: or (?:OPENAI_API_KEY|GEMINI_API_KEY))? in (?:the project[’']s |this project[’']s )?\.env\b/g, 'add an OpenAI or Gemini key in the Project tab'],
  [/\bOPENAI_API_KEY\b/g, 'the OpenAI key'],
  [/\bGEMINI_API_KEY\b/g, 'the Gemini key'],
  [/(?:the project[’']s |this project[’']s |a )?\.env(?: file)?\b(?! beside)/g, "the project's keys"],
  [/\.env beside rigkit\.config\.js/g, "the project's keys"],
  // Files, by what they hold.
  [/\b(?:[\w.-]+\/)*parts\/layout\.json\b/g, 'parts'],
  [/\bedits\/parts\/([\w-]+)\.svg\b/g, "$1's edited shapes"],
  [/\b(?:[\w.-]+\/)*parts\/([\w-]+)\.svg\b/g, '$1'],
  [/\bin parts\/(?= |$|\))/g, 'in the parts'],
  [/\bparts\/(?= |$|\))/g, 'the parts'],
  [/\bedits\/names\.json\b|\bnames\.json\b/g, 'renames'],
  [/\bedits\/views\.json\b|\bviews\.json\b/g, 'copied views'],
  [/\bedits\/parts\.json\b|\bparts\.json\b/g, 'part edits'],
  [/\b(?:edits\/)?pivots\.json\b/g, 'joints'],
  [/\b(?:edits\/)?poses\.json\b/g, 'animations'],
  [/\b(?:edits\/)?labels\.json\b/g, 'layer names'],
  [/\b(?:edits\/)?inputs\.json\b/g, 'inputs'],
  [/\b(?:edits\/)?expressions\.json\b/g, 'expressions'],
  [/\b(?:edits\/)?paint\.json\b/g, 'colours'],
  [/\b(?:source\/)?source\.json\b/g, "the character's images"],
  [/\breference\.json\b/g, 'reference'],
  [/\breference-([\w-]+)\.png\b/g, 'the $1 reference'],
  [/\bpreview-([\w-]+)\.png\b/g, 'the $1 preview'],
  [/\bthis rig\.json\b|\b[\w./-]*\.rig\.json\b|\brig\.json\b/g, 'the rig'],
  [/\b[\w./-]*\.rigkit\.js\b/g, 'the built art'],
  [/\b[\w./-]*\.riv\b/g, 'the Rive file'],
  [/\b(?:no |a |the )?golzar\.json inside\b/g, 'no character details inside'],
  [/(\b(?:a|the) )?\.golzar(?: file)?\b/g, '$1character package'],
  [/\brigkit\.config\.js\b/g, "the project's settings"],
  [/\b(?:[\w.-]+\/)*draw\.py\b/g, 'the drawing code'],
  [/\bviews_meta\b/g, 'view details'],
  [/\.rigkit\/trash\b/g, 'the trash'],
  [/\s{2,}/g, ' '],
];

function plain(text) {
  if (text == null) return text;
  let s = String(text);
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s.replace(/ \.(?=\s|$)/g, '.').replace(/\(\s*\)/g, '').trim();
}

// The same over a list or the message fields of status rows.
const all = (list) => (Array.isArray(list) ? list.map(plain) : list);

// The message fields of a studio reply, at any depth (file paths, commands and
// ids in other fields stay as they are).
const KEYS = new Set(['warnings', 'warning', 'notes', 'note', 'problems', 'problem', 'error', 'errors', 'why', 'changed', 'say', 'hint', 'message', 'reason', 'rigNote', 'summary']);
function deep(o, key = null) {
  if (typeof o === 'string') return key && KEYS.has(key) ? plain(o) : o;
  if (Array.isArray(o)) return o.map((x) => deep(x, key));
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, deep(v, k)]));
  return o;
}

module.exports = { plain, all, deep, RULES };
