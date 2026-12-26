// Secrets never go into a project file, a shared character or a version, and
// a project kept as one file still reads its .env from the folder beside it.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const S = require(path.join(ROOT, 'js/lib/secrets'));
const B = require(path.join(ROOT, 'js/lib/barare'));

for (const r of ['.env', '.env.local', 'characters/pip/.env.production', 'deploy/server.pem', 'id.key', '.npmrc', 'credentials.json', 'gcloud/credentials']) assert.ok(S.isSecret(r), r);
for (const r of ['.env.example', '.env.sample', 'characters/pip/draw.py', 'rigkit.config.js', 'keyframes.json', 'environment.md', 'monkey.svg']) assert.ok(!S.isSecret(r), r);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-secrets-'));
const proj = path.join(tmp, 'proj');
fs.mkdirSync(path.join(proj, 'characters', 'pip'), { recursive: true });
fs.writeFileSync(path.join(proj, 'rigkit.config.js'), 'module.exports = { characters: [] };\n');
fs.writeFileSync(path.join(proj, '.env'), 'RIGKIT_TEST_SECRET=shh\n');
fs.writeFileSync(path.join(proj, '.env.example'), 'OPENAI_API_KEY=\n');
fs.writeFileSync(path.join(proj, 'characters', 'pip', 'draw.py'), 'print(1)\n');
fs.writeFileSync(path.join(proj, 'characters', 'pip', 'signing.pem'), 'x');
const file = path.join(proj, 'proj.barare');
B.pack(proj, file);
const p = B.open(file);
const inside = p.list().map((e) => e.path);
p.close();
assert.ok(!inside.includes('.env') && !inside.includes('characters/pip/signing.pem'), inside.join(' '));
assert.ok(inside.includes('.env.example') && inside.includes('characters/pip/draw.py'), inside.join(' '));
// The file's contents never carry the secret value either.
assert.ok(!fs.readFileSync(file).includes('shh'));

// On the working copy, the .env beside the project file is read.
process.env.RIGKIT_PROJECT_FILE = file;
delete process.env.RIGKIT_TEST_SECRET;
const G = require(path.join(ROOT, 'js/lib/generate'));
const work = path.join(proj, '.rigkit', 'work'); fs.mkdirSync(work, { recursive: true });
assert.strictEqual(G.loadEnv(work), path.join(proj, '.env'));
assert.strictEqual(process.env.RIGKIT_TEST_SECRET, 'shh');
delete process.env.RIGKIT_TEST_SECRET;
const files = require(path.join(ROOT, 'js/lib/serve')).projectEnv({ root: work, config: path.join(work, 'rigkit.config.js') });
assert.ok(files.includes(path.join(proj, '.env')), JSON.stringify(files));
delete process.env.RIGKIT_PROJECT_FILE;

fs.rmSync(tmp, { recursive: true, force: true });
console.log('secrets: ok');
