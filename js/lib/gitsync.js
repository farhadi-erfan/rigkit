// The studio's working copy from Git, for a hosted studio with no disk of its
// own (a free-tier instance that sleeps and loses its files):
//
//   rigkit editor --repo <git url> --branch <base> [--draft-branch <name>] [--workdir <dir>]
//
// On start the project is cloned into temporary storage (and `npm ci` run if
// it has a lockfile). What the studio saves is written there, then committed
// and pushed to the draft branch (debounced, flushed when idle and on
// SIGTERM / SIGINT), and a pull request from the draft branch to the base is
// opened once and updated by every push. The base branch is never pushed to.
//
// The token: GITHUB_TOKEN (or RIGKIT_GITHUB_TOKEN) from the environment. git
// gets it as a per-command header through its environment (never in a URL or
// a config file), and it is redacted from anything printed.
//
// Also here: running rigkit verify on GitHub (dispatching the project's verify
// workflow, which calls rigkit's reusable rigkit-verify.yml, and reading its
// report artifact), and the Publish hook (a configured URL told the draft
// branch's commit and a channel).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const API = () => (process.env.RIGKIT_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
const tokenOf = () => process.env.RIGKIT_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '';
const redact = (s) => { const t = tokenOf(); let out = String(s); if (t) out = out.split(t).join('<token>'); return out.replace(/(AUTHORIZATION: basic )\S+/gi, '$1<token>').replace(/\/\/[^/@\s]*@/g, '//<credentials>@'); };

// owner/repo of a GitHub URL (https or git@), else null.
function ghRepo(url) {
  // RIGKIT_GITHUB_REPO=owner/name: the GitHub repository for the API when the remote URL doesn't say (a mirror, a test).
  const o = /^([\w.-]+)\/([\w.-]+)$/.exec(process.env.RIGKIT_GITHUB_REPO || '');
  if (o) return { owner: o[1], repo: o[2] };
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url));
  return m ? { owner: m[1], repo: m[2] } : null;
}

function gitEnv() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const t = tokenOf();
  if (t) {
    // A header for GitHub over https, passed through git's environment config.
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${t}`).toString('base64')}`;
  }
  return env;
}
const ident = () => ['-c', `user.name=${process.env.RIGKIT_GIT_NAME || 'rigkit studio'}`, '-c', `user.email=${process.env.RIGKIT_GIT_EMAIL || 'rigkit-studio@users.noreply.github.com'}`];
function git(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', maxBuffer: 64e6 });
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args[0]} failed: ${redact((r.stderr || r.stdout || '').trim().slice(-600))}`);
  return r;
}
const gitAsync = (cwd, args) => new Promise((ok, no) => {
  const p = spawn('git', args, { cwd, env: gitEnv() });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  p.on('close', (code) => (code === 0 ? ok() : no(new Error(`git ${args[0]} failed: ${redact(err.trim().slice(-600))}`))));
});

async function gh(method, p, body) {
  const t = tokenOf();
  const r = await fetch(`${API()}${p}`, { method, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'rigkit-studio', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'follow' });
  if (r.status === 204) return null;
  const text = method === 'GET' && /\/zip$/.test(p) ? null : await r.text();
  if (!r.ok) throw new Error(`GitHub ${method} ${p.split('?')[0]}: ${r.status} ${redact((text || '').slice(0, 300))}`);
  return text ? JSON.parse(text) : null;
}

// Clone (or reuse) the working copy. -> {dir, base, draft, repo}
function clone({ repo, base = 'main', draft, workdir, log = console.log }) {
  if (!repo) throw new Error('--repo <git url> is needed');
  draft = draft || process.env.RIGKIT_DRAFT_BRANCH || `rigkit-studio/${base}`;
  if (draft === base) throw new Error(`the draft branch can't be the base branch (${base}): the studio never pushes to it`);
  const dir = path.resolve(workdir || path.join(os.tmpdir(), `rigkit-studio-${crypto.createHash('sha1').update(`${repo}#${base}#${draft}`).digest('hex').slice(0, 10)}`));
  if (fs.existsSync(path.join(dir, '.git'))) {
    log(`rigkit: reusing the working copy in ${dir}`);
    git(dir, ['fetch', '--quiet', 'origin', base]);
  } else {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    log(`rigkit: cloning ${redact(repo)} (${base}) into ${dir}`);
    git(path.dirname(dir), ['clone', '--quiet', '--branch', base, '--single-branch', repo, dir]);
  }
  // Carry on from an earlier draft, if the draft branch exists; else start it from the base.
  const remoteDraft = git(dir, ['ls-remote', '--heads', 'origin', draft]).stdout.trim();
  if (remoteDraft) {
    git(dir, ['fetch', '--quiet', 'origin', `+refs/heads/${draft}:refs/remotes/origin/${draft}`]);
    git(dir, ['checkout', '--quiet', '-B', draft, `origin/${draft}`]);
  } else git(dir, ['checkout', '--quiet', '-B', draft, `origin/${base}`]);
  // The project's packages (presets come from rigkit itself), when it has a lockfile.
  if (fs.existsSync(path.join(dir, 'package-lock.json')) && !fs.existsSync(path.join(dir, 'node_modules'))) {
    log('rigkit: npm ci');
    const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm ci failed in the working copy');
  }
  return { dir, base, draft, repo };
}

// The sync loop: mark() after a write; commits and pushes after `debounceMs`
// of quiet (at most `maxWaitMs` after the first unsynced write).
function syncer({ dir, base, draft, repo, debounceMs = 15000, maxWaitMs = 60000, log = console.log }) {
  if (draft === base) throw new Error('the draft branch can\'t be the base branch');
  const gr = ghRepo(repo);
  const st = { repo: redact(repo), base, draft, state: 'clean', lastSync: null, error: null, pr: null, commit: null, pending: false };
  let timer = null, first = 0, running = null;
  st.commit = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
  const findPr = async () => {
    if (!gr || st.pr) return;
    try {
      const list = await gh('GET', `/repos/${gr.owner}/${gr.repo}/pulls?state=open&head=${encodeURIComponent(`${gr.owner}:${draft}`)}&base=${encodeURIComponent(base)}`);
      if (list && list[0]) st.pr = { number: list[0].number, url: list[0].html_url };
    } catch (e) { /* no token or no network: fine for now */ }
  };
  findPr();
  async function sync() {
    if (running) return running;
    running = (async () => {
      clearTimeout(timer); timer = null; first = 0;
      st.state = 'syncing'; st.error = null;
      try {
        git(dir, ['add', '-A']);
        const changed = git(dir, ['diff', '--cached', '--name-only']).stdout.trim().split('\n').filter(Boolean);
        if (changed.length) {
          const summary = changed.length <= 3 ? changed.join(', ') : `${changed.slice(0, 3).join(', ')} and ${changed.length - 3} more`;
          git(dir, [...ident(), 'commit', '--quiet', '-m', `studio: ${summary}`, '-m', 'Saved in the rigkit studio.']);
        }
        const head = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
        const remote = git(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${draft}`], { allowFail: true }).stdout.trim();
        if (head !== remote) {
          // Only ever the draft branch.
          await gitAsync(dir, ['push', '--quiet', 'origin', `HEAD:refs/heads/${draft}`]);
          git(dir, ['update-ref', `refs/remotes/origin/${draft}`, head]);
        }
        st.commit = head;
        if (gr && !st.pr && head !== git(dir, ['rev-parse', `origin/${base}`]).stdout.trim()) {
          await findPr();
          if (!st.pr && tokenOf()) {
            const pr = await gh('POST', `/repos/${gr.owner}/${gr.repo}/pulls`, { title: `Studio edits (${draft})`, head: draft, base, body: 'Edits saved in the rigkit studio. Each save pushes to this branch.\n\nMerge to take them into the base branch.', draft: false });
            st.pr = { number: pr.number, url: pr.html_url };
          }
        }
        st.state = st.pending ? 'pending' : 'synced';
        st.lastSync = new Date().toISOString();
      } catch (e) {
        st.state = 'error'; st.error = redact(e.message);
        log(`rigkit: sync failed: ${st.error}`);
      } finally { running = null; }
      if (st.pending) { st.pending = false; schedule(); }
    })();
    return running;
  }
  function schedule() {
    if (running) { st.pending = true; return; }
    if (!first) first = Date.now();
    st.state = 'pending';
    clearTimeout(timer);
    timer = setTimeout(sync, Math.max(0, Math.min(debounceMs, first + maxWaitMs - Date.now())));
  }
  // Flush on shutdown: a sleeping free-tier instance gets SIGTERM.
  let exiting = false;
  const flushAndExit = (sig) => {
    if (exiting) return; exiting = true;
    log(`rigkit: ${sig}: saving to ${draft} first`);
    const done = () => process.exit(0);
    (timer || st.state === 'pending' ? sync() : Promise.resolve()).then(done, done);
    setTimeout(done, 25000).unref();
  };
  const hook = () => { process.on('SIGTERM', () => flushAndExit('SIGTERM')); process.on('SIGINT', () => flushAndExit('SIGINT')); };
  return { status: () => ({ ...st }), mark: schedule, sync, hook, dir, repoUrl: repo };
}

// ---- verify on GitHub --------------------------------------------------------
// The project's verify workflow (verify.workflow in rigkit.config.js, default
// "verify.yml"; it should call rigkit-verify.yml and allow workflow_dispatch),
// run on the draft branch.
async function verifyStart({ repo, ref, workflow = 'verify.yml' }) {
  const gr = ghRepo(repo);
  if (!gr) throw new Error('verify on GitHub needs a github.com repository');
  const since = new Date(Date.now() - 5000).toISOString();
  await gh('POST', `/repos/${gr.owner}/${gr.repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { ref });
  return { workflow, ref, since };
}
// The latest run of the workflow on ref since `since`, its state, and (when done) its report.
async function verifyStatus({ repo, ref, workflow = 'verify.yml', since, extractTo }) {
  const gr = ghRepo(repo);
  const runs = await gh('GET', `/repos/${gr.owner}/${gr.repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?branch=${encodeURIComponent(ref)}&event=workflow_dispatch&per_page=5`);
  const run = (runs.workflow_runs || []).find((r) => !since || r.created_at >= since.slice(0, 19));
  if (!run) return { state: 'queued' };
  const out = { state: run.status, conclusion: run.conclusion, url: run.html_url, id: run.id };
  if (run.status !== 'completed' || !extractTo) return out;
  const arts = await gh('GET', `/repos/${gr.owner}/${gr.repo}/actions/runs/${run.id}/artifacts`);
  const art = (arts.artifacts || []).find((a) => a.name === 'rigkit-verify');
  if (!art) return { ...out, note: 'the run made no rigkit-verify artifact' };
  const t = tokenOf();
  const r = await fetch(`${API()}/repos/${gr.owner}/${gr.repo}/actions/artifacts/${art.id}/zip`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'rigkit-studio', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, redirect: 'follow' });
  if (!r.ok) return { ...out, note: `couldn't download the report (${r.status})` };
  const files = unzip(Buffer.from(await r.arrayBuffer()));
  fs.rmSync(extractTo, { recursive: true, force: true });
  for (const [name, data] of Object.entries(files)) {
    const f = path.join(extractTo, name);
    if (!f.startsWith(path.resolve(extractTo) + path.sep)) continue; // no ../ in a zip
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  }
  let report = null;
  try { report = JSON.parse(fs.readFileSync(path.join(extractTo, 'report.json'), 'utf8')); } catch (e) { /* none */ }
  return { ...out, report };
}
// A zip's files (stored or deflated), by name.
function unzip(buf) {
  const out = {};
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extra + comment;
    if (name.endsWith('/')) continue;
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(lh, lh + size);
    out[name] = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : null;
    if (!out[name]) delete out[name];
  }
  return out;
}

// ---- publish ----------------------------------------------------------------
// publish: { url, tokenEnv (default RIGKIT_PUBLISH_TOKEN), channel (default "beta") }
// in rigkit.config.js, or RIGKIT_PUBLISH_URL / RIGKIT_PUBLISH_TOKEN. -> settings or null
function publishSettings(cfg) {
  const p = (cfg && cfg.publish) || {};
  const url = process.env.RIGKIT_PUBLISH_URL || p.url;
  if (!url) return null;
  if (!/^https?:\/\//.test(url)) throw new Error('publish.url must be an http(s) URL');
  const tokenEnv = p.tokenEnv || 'RIGKIT_PUBLISH_TOKEN';
  return { url, tokenEnv, channel: p.channel || 'beta', channels: p.channels || [p.channel || 'beta'], ready: !!process.env[tokenEnv] };
}
// POST {repo, branch, commit, channel, character?} with the bearer token. -> {status, body}
async function publish(settings, payload) {
  const token = process.env[settings.tokenEnv];
  if (!token) throw new Error(`${settings.tokenEnv} isn't set: the publish hook needs its bearer token`);
  const r = await fetch(settings.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': 'rigkit-studio' }, body: JSON.stringify(payload) });
  const text = (await r.text()).slice(0, 2000).split(token).join('<token>');
  let body = text; try { body = JSON.parse(text); } catch (e) { /* text */ }
  return { ok: r.ok, status: r.status, body };
}

module.exports = { clone, syncer, ghRepo, verifyStart, verifyStatus, unzip, publishSettings, publish, redact, git };
