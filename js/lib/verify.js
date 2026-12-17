// rigkit render and rigkit verify: frames of the built art on render.js's
// virtual clock, compared SVG against the Rive export and/or the current build
// against a saved baseline, written up as a report an agent can loop on.
//
//   rigkit render <char> [--states a,b] [--frames 0,30 | --every 10] [--view quarter] [--size 240] [--rive] [--out rigkit-render]
//   rigkit verify [char...] [--states a,b] [--every N] [--size 240]
//                 [--rive] [--baseline dir] [--save-baseline]
//                 [--threshold PCT] [--tolerance 0-255] [--out rigkit-verify] [--json]
//
// A frame's mismatch is the share of its drawn pixels (not the white page)
// whose colour differs by more than the tolerance; a frame passes at or under
// the threshold. SVG vs Rive starts after the state's blend (Rive cross-fades
// into a state; the SVG frames snap) and allows for the two renderers'
// anti-aliasing and interpolation; a baseline is the same renderer and is held
// to a much tighter default.
'use strict';
const fs = require('fs');
const path = require('path');
const { load, setupFor } = require('./config');
const R = require('./render');

const DEFAULTS = { rive: { tolerance: 48, threshold: 20 }, baseline: { tolerance: 8, threshold: 0.5 } };
const pad = (f) => String(f).padStart(4, '0');
const call = (v, o) => (typeof v === 'function' ? v(o) : v);

function plan(cfg, names, opt) {
  const chars = names.length ? names.map((n) => { const c = cfg.characters.find((x) => x.name === n); if (!c) throw new Error(`no character "${n}"`); return c; }) : cfg.characters;
  return chars.map((ch) => {
    const art = path.join(cfg.out, `${ch.name}.rigkit.js`);
    if (!fs.existsSync(art)) throw new Error(`${ch.name} isn't built (${path.relative(process.cwd(), art)}): run rigkit build`);
    const setup = setupFor(cfg, ch);
    const table = call(setup.poses, ch.options) || {};
    const all = Object.keys(setup.states);
    const states = opt.states ? String(opt.states).split(',').filter((s) => { if (!all.includes(s)) throw new Error(`${ch.name} has no state "${s}"`); return true; }) : all;
    const riv = [path.join(cfg.out, `${ch.name}.riv`), ch.riv].find((f) => f && fs.existsSync(f)) || null;
    return { ch, art, riv, blendMs: setup.blendMs != null ? setup.blendMs : 110, states: states.map((s) => ({ name: s, frames: (table[s] && table[s].frames) || 60 })) };
  });
}

// rigkit render: PNGs of chosen frames.
async function render(opt, names, { log = console.log } = {}) {
  const cfg = load(opt.config);
  const jobs = plan(cfg, names, opt);
  const out = opt.out ? path.resolve(opt.out) : path.join(cfg.root, 'rigkit-render');
  const size = +opt.size || 240;
  // Input overrides (--input facing=2): checked for every character first.
  const inputs = Object.fromEntries(jobs.map((j) => [j.ch.name, R.inputsFor(cfg, j.ch, opt.input || opt.inputs)]));
  // --view: every state played on that view (an input that picks views is set instead).
  const onView = opt.view ? Object.fromEntries(jobs.map((j) => { const v = R.forView(cfg, j.ch, String(opt.view), j.art); Object.assign(inputs[j.ch.name], v.inputs); return [j.ch.name, v]; })) : {};
  const any = Object.values(inputs).some((v) => Object.keys(v).length);
  const s = await R.open({ root: cfg.root, size, engine: opt.engine && opt.engine !== 'auto' ? opt.engine : any ? 'chromium' : opt.engine, browser: opt.browser });
  if (any && s.engine !== 'chromium') { await s.close(); throw new Error(R.RESVG_INPUTS); }
  log(`renderer: ${s.label}`);
  const written = [];
  try {
    for (const j of jobs) {
      const useRive = opt.rive && j.riv && s.engine === 'chromium';
      if (opt.rive && !j.riv) log(`${j.ch.name}: no .riv to render (rigkit build --rive makes one)`);
      if (opt.rive && j.riv && s.engine !== 'chromium') log(`${j.ch.name}: the ${s.engine} renderer draws the SVG only`);
      const v = onView[j.ch.name];
      await s.load(j.ch.name, v ? v.art : j.art, useRive && !(v && v.temp) ? j.riv : null, { cfg, ch: j.ch });
      for (const st of j.states) {
        for (const f of R.framesOf(st.frames, opt)) {
          for (const kind of useRive ? ['svg', 'rive'] : ['svg']) {
            const ins = inputs[j.ch.name];
            const png = await s.frame(j.ch.name, st.name, f, { kind, inputs: ins });
            const tag = (onView[j.ch.name] && onView[j.ch.name].temp ? `-${opt.view}` : '') + Object.entries(ins).map(([k, v]) => `-${k}${v}`).join('');
            const file = path.join(out, j.ch.name, st.name, `f${pad(f)}${tag}${kind === 'rive' ? '-rive' : ''}.png`);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, png);
            written.push(file);
          }
        }
      }
    }
  } finally { await s.close(); for (const v of Object.values(onView)) if (v.temp) fs.rmSync(v.art, { force: true }); }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'renderer.json'), JSON.stringify({ engine: s.engine, browser: s.browserName, label: s.label, size, files: written.map((f) => path.relative(out, f)) }, null, 2) + '\n');
  return { out, files: written, renderer: s.label };
}

// rigkit verify: compare, write the report. -> report (also report.json)
async function verify(opt, names, { log = console.log } = {}) {
  const cfg = load(opt.config);
  const jobs = plan(cfg, names, opt);
  // Defaults live in the project (beside rigkit.config.js); given paths are the caller's.
  const out = opt.out ? path.resolve(opt.out) : path.join(cfg.root, 'rigkit-verify');
  const baseDir = opt.baseline ? path.resolve(opt.baseline) : path.join(cfg.root, 'rigkit-baseline');
  const size = +opt.size || 240;
  const modes = [];
  if (opt['save-baseline']) modes.push('save');
  else {
    if (opt.rive) modes.push('rive');
    if (opt.baseline || fs.existsSync(baseDir) || !opt.rive) modes.push('baseline');
  }
  const t = (m) => ({ tolerance: opt.tolerance != null ? +opt.tolerance : DEFAULTS[m].tolerance, threshold: opt.threshold != null ? +opt.threshold : DEFAULTS[m].threshold });
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'sheets'), { recursive: true });
  fs.mkdirSync(path.join(out, 'diffs'), { recursive: true });
  const rel = (f) => path.relative(out, f).split(path.sep).join('/');
  const report = { tool: 'rigkit verify', generated: new Date().toISOString(), size, modes: modes.filter((m) => m !== 'save'), settings: {}, pass: true, characters: [], notes: [] };
  for (const m of report.modes) report.settings[m] = t(m);
  const s = await R.open({ root: cfg.root, size, engine: opt.engine, browser: opt.browser });
  report.renderer = { engine: s.engine, browser: s.browserName, label: s.label };
  // A baseline compares only with frames from the same renderer.
  const engineFile = path.join(baseDir, 'renderer.json');
  if (modes.includes('save')) { fs.mkdirSync(baseDir, { recursive: true }); fs.writeFileSync(engineFile, JSON.stringify({ engine: s.engine, browser: s.browserName, size }, null, 2) + '\n'); }
  else if (modes.includes('baseline') && fs.existsSync(engineFile)) {
    const was = JSON.parse(fs.readFileSync(engineFile, 'utf8'));
    if (was.engine !== s.engine) report.notes.push(`the baseline was rendered by ${was.engine}${was.browser ? ` (${was.browser})` : ''}, this run by ${s.engine}: different renderers don't match pixel for pixel; save a new baseline with --save-baseline --engine ${s.engine}, or run with --engine ${was.engine}`);
    else if (was.browser && s.browserName && was.browser.split(' ')[0] !== s.browserName.split(' ')[0]) report.notes.push(`the baseline was rendered by ${was.browser}, this run by ${s.browserName}: small differences are expected`);
    if (was.size && was.size !== size) report.notes.push(`the baseline frames are ${was.size}px wide, these ${size}px: pass --size ${was.size}`);
  }
  try {
    for (const j of jobs) {
      const cr = { name: j.ch.name, states: [] };
      const rive = modes.includes('rive') && j.riv && s.engine === 'chromium';
      if (modes.includes('rive') && !j.riv) report.notes.push(`${j.ch.name}: no .riv, so no SVG vs Rive comparison (rigkit build --rive makes one)`);
      if (modes.includes('rive') && j.riv && s.engine !== 'chromium') report.notes.push(`${j.ch.name}: the ${s.engine} renderer draws the SVG only, so no SVG vs Rive comparison`);
      await s.load(j.ch.name, j.art, rive ? j.riv : null, { cfg, ch: j.ch });
      for (const st of j.states) {
        const frames = R.framesOf(st.frames, opt);
        const sr = { state: st.name, frames: [], pass: true };
        const rows = { svg: [], rive: [], rdiff: [], base: [], bdiff: [] };
        for (const f of frames) {
          const svg = await s.frame(j.ch.name, st.name, f);
          rows.svg.push({ label: `f${f}`, png: svg });
          const fr = { frame: f };
          if (modes.includes('save')) {
            const file = path.join(baseDir, j.ch.name, st.name, `f${pad(f)}.png`);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, svg);
            fr.saved = path.relative(cfg.root, file);
          }
          if (rive) {
            const blendFrames = Math.ceil((j.blendMs / 1000) * 60);
            if (f < blendFrames) { fr.rive = { skipped: `inside the ${j.blendMs} ms blend` }; rows.rive.push({ label: `f${f} (blend)` }); rows.rdiff.push({ label: '' }); }
            else {
              const rv = await s.frame(j.ch.name, st.name, f, { kind: 'rive' });
              const c = await s.compare(svg, rv, { tolerance: report.settings.rive.tolerance });
              const pass = c.mismatch * 100 <= report.settings.rive.threshold;
              fr.rive = { mismatch: +(c.mismatch * 100).toFixed(3), pass };
              if (!pass) { const d = path.join(out, 'diffs', `${j.ch.name}-${st.name}-f${pad(f)}-rive.png`); fs.writeFileSync(d, c.diff); fr.rive.diff = rel(d); sr.pass = false; }
              rows.rive.push({ label: `f${f} ${fr.rive.mismatch}%`, png: rv, bad: !pass });
              rows.rdiff.push({ label: '', png: c.diff, bad: !pass });
            }
          }
          if (modes.includes('baseline')) {
            const file = path.join(baseDir, j.ch.name, st.name, `f${pad(f)}.png`);
            if (!fs.existsSync(file)) { fr.baseline = { missing: true }; rows.base.push({ label: `f${f} (none)` }); rows.bdiff.push({ label: '' }); }
            else {
              const b = fs.readFileSync(file);
              const c = await s.compare(b, svg, { tolerance: report.settings.baseline.tolerance });
              const pass = c.mismatch * 100 <= report.settings.baseline.threshold;
              fr.baseline = { mismatch: +(c.mismatch * 100).toFixed(3), pass };
              if (!pass) { const d = path.join(out, 'diffs', `${j.ch.name}-${st.name}-f${pad(f)}-baseline.png`); fs.writeFileSync(d, c.diff); fr.baseline.diff = rel(d); sr.pass = false; }
              rows.base.push({ label: `f${f} ${fr.baseline.mismatch}%`, png: b, bad: !pass });
              rows.bdiff.push({ label: '', png: c.diff, bad: !pass });
            }
          }
          sr.frames.push(fr);
        }
        // Frames with no baseline: a new state, or other frames than were saved. They fail unless --allow-missing.
        const missing = sr.frames.filter((x) => x.baseline && x.baseline.missing).length;
        if (missing) {
          sr.missingBaseline = missing === sr.frames.length ? 'all' : missing;
          report.notes.push(`${j.ch.name} ${st.name}: ${missing === sr.frames.length ? 'no baseline at all (a new state?)' : `${missing} frame${missing > 1 ? 's' : ''} without a baseline`}: save one with rigkit verify --save-baseline${opt['allow-missing'] ? '' : ', or pass --allow-missing'}`);
          if (!opt['allow-missing']) sr.pass = false;
        }
        sr.compared = sr.frames.filter((x) => (x.baseline && x.baseline.mismatch != null) || (x.rive && x.rive.mismatch != null)).length;
        const worst = (k) => Math.max(0, ...sr.frames.map((x) => (x[k] && x[k].mismatch) || 0));
        if (rive) sr.worstRive = worst('rive');
        if (modes.includes('baseline')) sr.worstBaseline = worst('baseline');
        // The contact sheet: the frames, and each comparison under them.
        const sheetRows = [{ label: 'build (SVG)', cells: rows.svg }];
        if (rive) sheetRows.push({ label: 'Rive', cells: rows.rive }, { label: 'SVG vs Rive', cells: rows.rdiff });
        if (modes.includes('baseline')) sheetRows.push({ label: 'baseline', cells: rows.base }, { label: 'vs baseline', cells: rows.bdiff });
        const sheet = path.join(out, 'sheets', `${j.ch.name}-${st.name}.png`);
        fs.writeFileSync(sheet, await s.sheet(`${j.ch.name} · ${st.name} (${st.frames} frames)${sr.pass ? '' : ' · MISMATCH'}`, sheetRows));
        sr.sheet = rel(sheet);
        if (!sr.pass) report.pass = false;
        cr.states.push(sr);
        log(`${sr.pass ? 'ok  ' : 'FAIL'}  ${j.ch.name} ${st.name}${rive ? `  rive worst ${sr.worstRive}%` : ''}${modes.includes('baseline') ? `  baseline worst ${sr.worstBaseline}%` : ''}${modes.includes('save') ? '  (baseline saved)' : ''}`);
      }
      report.characters.push(cr);
    }
  } finally { await s.close(); }
  if (modes.includes('save')) report.notes.push(`baseline saved to ${path.relative(cfg.root, baseDir)}: commit it, then rigkit verify compares builds against it`);
  else {
    // A run that compared nothing doesn't pass (no baseline, no --rive): it would look green having checked nothing.
    report.compared = report.characters.reduce((n, c) => n + c.states.reduce((m, st) => m + (st.compared || 0), 0), 0);
    if (!report.compared) { report.pass = false; report.nothingCompared = true; report.notes.unshift('nothing was compared: there is no baseline (rigkit verify --save-baseline) and no --rive comparison'); }
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'index.html'), html(report));
  return report;
}

function html(r) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><meta charset="utf-8"><title>rigkit verify</title><style>body{font:14px system-ui,sans-serif;margin:20px;color:#222}h2{margin:24px 0 6px}.f{color:#b3261e}.ok{color:#2f7d4f}img{max-width:100%;border:1px solid #ddd}</style>
<h1>rigkit verify: <span class="${r.pass ? 'ok' : 'f'}">${r.pass ? 'pass' : 'fail'}</span></h1>
<p>${esc(r.generated)} · ${esc(r.renderer ? r.renderer.label : '')} · ${r.modes.map((m) => `${m}: tolerance ${r.settings[m].tolerance}, threshold ${r.settings[m].threshold}%`).join(' · ') || 'baseline saved'}</p>
${r.notes.map((n) => `<p>${esc(n)}</p>`).join('')}
${r.characters.map((c) => c.states.map((s) => `<h2>${esc(c.name)} · ${esc(s.state)} <span class="${s.pass ? 'ok' : 'f'}">${s.pass ? 'ok' : 'mismatch'}</span></h2><img src="${esc(s.sheet)}" alt="${esc(c.name)} ${esc(s.state)}">`).join('')).join('')}`;
}

module.exports = { render, verify, plan, DEFAULTS };
