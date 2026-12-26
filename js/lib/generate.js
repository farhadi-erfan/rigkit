// Built-in image generators for `rigkit source generate` and the editor's
// Source page. Each takes {prompt, count, reference (an image path or null),
// out (a folder), shape ('portrait' | 'landscape' | 'square')} and writes image
// files into `out` (PNG from OpenAI, JPEG from Gemini), the same contract as a
// custom command (see source.js).
//
//   openai   OpenAI's image API (GPT Image models).    key: OPENAI_API_KEY
//   gemini   Google's Gemini image models (Nano Banana). key: GEMINI_API_KEY
//   placeholder  test cards, no network, no key (templates/generate-placeholder.py)
//
// Keys come only from the environment, or from a .env file next to
// rigkit.config.js that the user creates (and git-ignores). rigkit never
// writes a key anywhere, and error messages have it redacted.
//
// Models default to the ones the providers' docs recommend for new work (as of
// rigkit 0.4.0); override with RIGKIT_OPENAI_MODEL / RIGKIT_GEMINI_MODEL or
// --model. RIGKIT_OPENAI_BASE_URL / RIGKIT_GEMINI_BASE_URL point a provider at
// another server (a proxy, or a mock in tests).
//
// Real calls cost the user money: each alternative is one image.
'use strict';
const fs = require('fs');
const path = require('path');

const PROVIDERS = {
  openai: { key: 'OPENAI_API_KEY', model: 'RIGKIT_OPENAI_MODEL', defaultModel: 'gpt-image-2.6-sunburst', max: 10, paid: true, label: 'OpenAI (GPT Image)' },
  gemini: { key: 'GEMINI_API_KEY', model: 'RIGKIT_GEMINI_MODEL', defaultModel: 'gemini-nano-banana-2.1', max: 8, paid: true, label: 'Google Gemini (Nano Banana)' },
  placeholder: { key: null, model: null, defaultModel: 'cards', max: 8, paid: false, label: 'Placeholder cards (no AI, for trying the flow)' },
};

// KEY=value lines from <dir>/.env into process.env, for names not already set.
// Only the file the user made; nothing is ever written back.
// On a project file's working copy, the .env beside the project file (it never goes into the file).
function loadEnv(dir) {
  const here = loadEnvFile(dir && path.join(dir, '.env'));
  const beside = require('./secrets').projectFolder();
  return (beside && path.resolve(beside) !== path.resolve(dir || '.') ? loadEnvFile(path.join(beside, '.env')) : null) || here;
}

// KEY=value lines from one file into process.env (names already set win).
// Used for a project's .env, `env:` in rigkit.config.js and `rigkit editor --env`.
function loadEnvFile(f) {
  if (!f || !fs.existsSync(f)) return null;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] == null) process.env[m[1]] = v;
  }
  return f;
}

// Is <dir>/.env kept out of git? (true when it isn't in a git repo at all)
function envIgnored(dir) {
  const { spawnSync } = require('child_process');
  const f = path.join(dir, '.env');
  if (!fs.existsSync(f)) return true;
  const inRepo = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, encoding: 'utf8' });
  if (inRepo.status !== 0) return true;
  return spawnSync('git', ['check-ignore', '-q', '.env'], { cwd: dir }).status === 0;
}

// Which providers can run now: [{name, label, ready, needs, model, paid}].
function available() {
  return Object.entries(PROVIDERS).map(([name, p]) => ({
    name, label: p.label, paid: p.paid,
    ready: !p.key || !!process.env[p.key],
    needs: p.key,
    model: (p.model && process.env[p.model]) || p.defaultModel,
  }));
}

function keyFor(name) {
  const p = PROVIDERS[name];
  const k = process.env[p.key];
  if (!k) {
    throw Object.assign(new Error(`${p.key} is not set, so the ${name} generator can't run. Add it in the studio (\u24d8 \u2192 Image key: it opens the page to make one and saves it to the project's git-ignored .env), or set it yourself in your shell or .env. Don't paste a key into a chat.`), { setup: 'key', provider: name });
  }
  return k;
}

// An error from a provider, with the key taken out of anything it echoes.
function apiError(name, status, body, key) {
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = (j.error && (j.error.message || j.error.status)) || j.message || body;
  } catch (e) { /* not JSON */ }
  msg = String(msg).split(key).join('<key>').slice(0, 500);
  const hint = status === 401 || status === 403 ? ' (check the key and that it has access to image generation)'
    : status === 404 || (status === 400 && /model/i.test(msg)) ? ' (the model may not exist for this key: set the model with --model)'
    : status === 429 && /free.?tier|limit: 0/i.test(msg) ? ' (this key is on the free tier, which has no image quota for this model: enable billing for the key, or use another provider)'
    : status === 429 ? ' (rate limit or quota)' : '';
  return new Error(`${name} image request failed: HTTP ${status}: ${msg}${hint}`);
}

const SIZES = { openai: { portrait: '1024x1536', landscape: '1536x1024', square: '1024x1024' }, gemini: { portrait: '2:3', landscape: '3:2', square: '1:1' } };
const mimeOf = (f) => ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(f).toLowerCase()] || 'image/png');

async function openai({ prompt, count, reference, references, out, shape, model, quality }) {
  const refs = references && references.length ? references : reference ? [reference] : [];
  const key = keyFor('openai');
  const base = (process.env.RIGKIT_OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  model = model || process.env.RIGKIT_OPENAI_MODEL || PROVIDERS.openai.defaultModel;
  const body = { model, prompt, n: Math.min(count, PROVIDERS.openai.max), size: SIZES.openai[shape] || 'auto', output_format: 'png' };
  if (quality) body.quality = quality; // low is the cheapest
  let url = `${base}/images/generations`;
  if (refs.length) { // the edit endpoint, with the references (in order) as data URLs
    url = `${base}/images/edits`;
    body.images = refs.map((f) => ({ image_url: `data:${mimeOf(f)};base64,${fs.readFileSync(f).toString('base64')}` }));
  }
  const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw apiError('openai', r.status, text, key);
  const data = JSON.parse(text).data || [];
  const files = [];
  data.forEach((d, i) => {
    if (!d.b64_json) return;
    const f = path.join(out, `${i + 1}.png`);
    fs.writeFileSync(f, Buffer.from(d.b64_json, 'base64'));
    files.push(f);
  });
  return { files, model };
}

async function gemini({ prompt, count, reference, references, out, shape, model }) {
  const refs = references && references.length ? references : reference ? [reference] : [];
  const key = keyFor('gemini');
  const base = (process.env.RIGKIT_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  model = model || process.env.RIGKIT_GEMINI_MODEL || PROVIDERS.gemini.defaultModel;
  const parts = [{ text: prompt }];
  for (const f of refs) parts.push({ inline_data: { mime_type: mimeOf(f), data: fs.readFileSync(f).toString('base64') } });
  const body = { contents: [{ parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: SIZES.gemini[shape] || '1:1' } } };
  const files = [];
  // One image per call: the docs don't promise several per response.
  for (let i = 0; i < Math.min(count, PROVIDERS.gemini.max); i++) {
    const r = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const text = await r.text();
    if (!r.ok) throw apiError('gemini', r.status, text, key);
    const j = JSON.parse(text);
    const img = (j.candidates || []).flatMap((c) => (c.content && c.content.parts) || []).map((p) => p.inlineData || p.inline_data).find((d) => d && d.data);
    if (!img) {
      const why = (j.candidates && j.candidates[0] && j.candidates[0].finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || 'no image in the response';
      if (!files.length) throw new Error(`gemini returned no image (${why})`);
      break;
    }
    const ext = /jpe?g/.test(img.mimeType || img.mime_type || '') ? 'jpg' : /webp/.test(img.mimeType || img.mime_type || '') ? 'webp' : 'png';
    const f = path.join(out, `${i + 1}.${ext}`);
    fs.writeFileSync(f, Buffer.from(img.data, 'base64'));
    files.push(f);
  }
  return { files, model };
}

async function placeholder({ prompt, count, reference, references, out }) {
  const { spawnSync } = require('child_process');
  const r = spawnSync('python3', [path.join(__dirname, '..', '..', 'templates', 'generate-placeholder.py')], {
    encoding: 'utf8', env: { ...process.env, RIGKIT_PROMPT: prompt, RIGKIT_COUNT: String(count), RIGKIT_OUT: out, RIGKIT_REFERENCE: reference || '', RIGKIT_REFERENCES: (references || []).join('\n') },
  });
  if (r.status !== 0) throw new Error('the placeholder generator failed (needs python3 with pillow): ' + (r.stderr || '').trim().slice(-300));
  return { files: fs.readdirSync(out).sort().map((f) => path.join(out, f)), model: 'cards' };
}

const RUN = { openai, gemini, placeholder };

// The request rigkit's drawing step works best from. kind: 'biped' (front +
// side) or 'topdown' (down, up, side). description: the user's own words.
// styled: the user gave the style (style references, or their own words
// about it), so the sheet keeps only what makes it easy to draw from.
// What each view kind is called in a turnaround request.
const VIEW_WORDS = {
  front: 'a front view facing the camera', quarter: 'a three-quarter view, turned halfway to the right', side: 'a side view facing right',
  back: 'a back view', down: 'facing the camera, seen from above at a slight slant (as in a top-down 2D game)', up: 'its back, seen from above at the same slant',
  downQuarter: 'turned halfway to the right while facing the camera, seen from above at the same slant (a diagonal, as in an isometric game)',
  upQuarter: 'turned halfway to the right with its back to the camera, seen from above at the same slant (the back diagonal)',
};
const NUM = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
// kind: 'biped' (front and side), 'topdown' (down, up, side), or the project's
// views, [{name, kind}], left to right.
function turnaround(description, kind = 'biped', { styled = false } = {}) {
  const list = Array.isArray(kind) ? kind : null;
  const views = list
    ? (list.length === 1 ? `one view only: ${VIEW_WORDS[list[0].kind] || list[0].name}, the whole figure` : `${NUM[list.length] || list.length} views side by side, left to right: ${list.map((v) => VIEW_WORDS[v.kind] || v.name).join('; ')}`)
    : kind === 'topdown'
    ? 'three views side by side, left to right: facing the camera (seen from above at a slight slant, as in a top-down 2D game), its back (the same slant), and its side facing right'
    : 'two views side by side: a front view on the left and a side view facing right on the right';
  if (list) kind = list.some((v) => ['down', 'up', 'downQuarter', 'upQuarter'].includes(v.kind)) ? 'topdown' : 'biped';
  return [
    `A character turnaround sheet of ${description.trim().replace(/\.$/, '')}.`,
    `Show ${views}, with exactly the same proportions, colours and details in every view, all standing on the same baseline at the same height.`,
    styled ? 'Keep the style the description and any reference images give; a plain white background; no ground line, floor, cast shadows, text, labels or props.'
      : 'Flat colours with no shading, gradients or texture; a bold, even dark outline round every shape; a plain white background; no ground line, floor, cast shadows, text, labels or props.',
    kind === 'topdown' ? 'Arms hang slightly away from the body; feet slightly apart.' : 'Arms held a little away from the body and legs slightly apart, so every limb is clearly separate.',
    'An original character, not based on or resembling any existing character, brand or franchise.',
  ].join(' ');
}

module.exports = { PROVIDERS, RUN, available, loadEnv, loadEnvFile, envIgnored, turnaround, keyFor };
