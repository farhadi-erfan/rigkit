// Builds a character's Rive file: the rig tree and resolved poses -> Rive
// Markup (RML) -> (Rive CLI) .riv.
//
// What the file contains, for any runtime:
//   one artboard (config.artboard, default the character's name capitalised)
//   one state machine (config.stateMachine, default "Main")
//   a view model of the same name with one property per input:
//     state    Number   the state's position in config.states
//     <input>  Number or Boolean, as declared in config.inputs
// Layer 1 plays the state's animation, cross-fading over blendMs. Each input
// adds a layer: a blend input blends between its two poses, a toggle input
// switches its pose on and off.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Build, animationRml, num, esc } = require('./rml');
const { resolve, treeOf } = require('./states');

const OPS = { equal: 'equal', notEqual: 'notEqual', lessThan: 'lessThan', lessThanOrEqual: 'lessThanOrEqual', greaterThan: 'greaterThan', greaterThanOrEqual: 'greaterThanOrEqual' };
const NOT = { equal: 'notEqual', notEqual: 'equal', lessThan: 'greaterThanOrEqual', greaterThanOrEqual: 'lessThan', greaterThan: 'lessThanOrEqual', lessThanOrEqual: 'greaterThan' };

// Room round the character's box for squashes, leans and tails: the artboard
// is the box plus margin.x each side, margin.top above, margin.bottom below.
function frameOf(rig, margin) {
  const [w, h] = rig.box;
  const bottom = margin.bottom || 0;
  return { width: w + margin.x * 2, height: h + margin.top + bottom, left: margin.x, top: margin.top, bottom, box: [w, h] };
}

function scene(rig, setup, ch) {
  const b = new Build();
  const R = resolve(rig, setup, ch.options);
  const frame = frameOf(rig, setup.margin);
  const smName = setup.stateMachine;
  const vmName = setup.viewModel || smName;

  // ---- the drawing ----
  let drawing = '';
  for (const p of [...treeOf(rig)].reverse()) drawing += b.part(p, [-setup.margin.x, -setup.margin.top], '        ');

  // ---- one animation per state (states sharing a pose entry share one) ----
  const animIds = new Map();
  let animations = '';
  for (const s of R.states) {
    if (animIds.has(s.entry)) continue;
    const id = b.id();
    animIds.set(s.entry, id);
    animations += animationRml(b, s.name, id, s.entry.frames, s.entry.loop, s.full, '        ');
  }
  const extra = (name, pose, frames = 1) => {
    const id = b.id();
    animations += animationRml(b, name, id, frames, false, pose, '        ');
    return id;
  };

  // ---- the view model ----
  const inputs = Object.entries(R.inputs);
  const vm = { id: b.id(), instance: b.id(), state: b.id() };
  for (const [name] of inputs) vm[`in:${name}`] = b.id();
  const prop = (name) => vm[`in:${name}`];
  let viewModel = `    <ViewModel defaultInstanceId="${vm.instance}" name="${esc(vmName)}" id="${vm.id}">\n`;
  viewModel += `        <ViewModelPropertyNumber name="state" id="${vm.state}"/>\n`;
  for (const [name, def] of inputs) {
    viewModel += `        <ViewModelProperty${def.type === 'boolean' ? 'Boolean' : 'Number'} name="${esc(name)}" id="${prop(name)}"/>\n`;
  }
  viewModel += `        <ViewModelInstance exports="true" name="Default" id="${vm.instance}">\n`;
  viewModel += `            <ViewModelInstanceNumber propertyValue="0" viewModelPropertyId="${vm.state}"/>\n`;
  for (const [name, def] of inputs) {
    const t = def.type === 'boolean' ? 'Boolean' : 'Number';
    viewModel += `            <ViewModelInstance${t} propertyValue="${def.default != null ? def.default : def.type === 'boolean' ? false : 0}" viewModelPropertyId="${prop(name)}"/>\n`;
  }
  viewModel += `        </ViewModelInstance>\n    </ViewModel>\n`;

  const readNumber = (id) => `<BindablePropertyNumber><DataBindContext sourcePathIds="${vm.id}-${id}" propertyKey="636"/></BindablePropertyNumber>`;
  const readBool = (id) => `<BindablePropertyBoolean><DataBindContext sourcePathIds="${vm.id}-${id}" propertyKey="634"/></BindablePropertyBoolean>`;
  const numberIs = (id, op, value) =>
    `<TransitionViewModelCondition opValue="${op}"><TransitionPropertyViewModelComparator>${readNumber(id)}</TransitionPropertyViewModelComparator><TransitionValueNumberComparator value="${value}"/></TransitionViewModelCondition>`;
  const boolIs = (id, value) =>
    `<TransitionViewModelCondition opValue="equal"><TransitionPropertyViewModelComparator>${readBool(id)}</TransitionPropertyViewModelComparator><TransitionValueBooleanComparator value="${value}"/></TransitionViewModelCondition>`;

  // ---- the state machine ----
  const smId = b.id();
  let sm = `        <StateMachine name="${esc(smName)}" id="${smId}">\n`;
  const stateIds = R.names.map(() => b.id());
  sm += `            <StateMachineLayer name="State">\n                <AnyState x="-200" y="-140">\n`;
  R.names.forEach((name, i) => {
    sm += `                    <StateTransition stateToId="${stateIds[i]}" duration="${setup.blendMs}">${numberIs(vm.state, 'equal', i)}</StateTransition>\n`;
  });
  sm += `                </AnyState>\n                <ExitState x="-200" y="-60"/>\n`;
  sm += `                <EntryState x="-200" y="20"><StateTransition stateToId="${stateIds[0]}"/></EntryState>\n`;
  R.states.forEach((s, i) => {
    sm += `                <AnimationState x="${160 + (i % 8) * 180}" y="${Math.floor(i / 8) * 90}" animationId="${animIds.get(s.entry)}" id="${stateIds[i]}"/>\n`;
  });
  sm += `            </StateMachineLayer>\n`;

  for (const [name, def] of inputs) {
    if (def.blend) {
      // A blend between two poses as the input goes from `from` to `to`.
      const [lo, hi] = def.blend.poses.map((p, i) => extra(`${name} ${i ? def.blend.to : def.blend.from}`, p));
      const id = b.id();
      sm +=
        `            <StateMachineLayer name="${esc(name)}">\n                <AnyState x="0" y="-140"/>\n                <ExitState x="200" y="-140"/>\n` +
        `                <EntryState x="0" y="0"><StateTransition stateToId="${id}"/></EntryState>\n` +
        `                <BlendState1DViewModel x="200" y="0" id="${id}">\n                    ${readNumber(prop(name))}\n` +
        `                    <BlendAnimation1D animationId="${lo}" value="${def.blend.from}"/>\n                    <BlendAnimation1D animationId="${hi}" value="${def.blend.to}"/>\n` +
        `                </BlendState1DViewModel>\n            </StateMachineLayer>\n`;
    } else if (def.views) {
      // One state per choice: its view shown (mirrored if asked), the others hidden.
      const views = Object.keys(rig.views);
      const anims = def.views.map((choice, i) => {
        const pose = {};
        for (const v of views) {
          pose[v] = { opacity: v === choice.view ? 1 : 0 };
          if (def.views.some((c) => c.view === v && c.mirror)) pose[`${v}Flip`] = { sx: v === choice.view && choice.mirror ? -1 : 1 };
        }
        return extra(`${name} ${i}`, pose);
      });
      const ids = def.views.map(() => b.id());
      const ms = def.ms != null ? def.ms : 0;
      const first = Math.max(0, Math.min(def.views.length - 1, Math.round(def.default || 0)));
      sm += `            <StateMachineLayer name="${esc(name)}">\n                <AnyState x="0" y="-140">\n`;
      ids.forEach((id, i) => {
        sm += `                    <StateTransition stateToId="${id}" duration="${ms}">${numberIs(prop(name), 'equal', i)}</StateTransition>\n`;
      });
      sm += `                </AnyState>\n                <ExitState x="200" y="-140"/>\n`;
      sm += `                <EntryState x="0" y="0"><StateTransition stateToId="${ids[first]}"/></EntryState>\n`;
      ids.forEach((id, i) => {
        sm += `                <AnimationState x="${200 + i * 180}" y="0" animationId="${anims[i]}" id="${id}"/>\n`;
      });
      sm += `            </StateMachineLayer>\n`;
    } else if (def.toggle) {
      // Two states: off (default `off` pose, usually empty) and on.
      const t = def.toggle;
      const [op, value] = t.when || ['equal', true];
      if (!OPS[op]) throw new Error(`input ${name}: unknown comparison "${op}"`);
      const offAnim = extra(`${name} off`, t.off || {});
      const onAnim = extra(`${name} on`, t.on);
      const toOn = def.type === 'boolean' ? boolIs(prop(name), value) : numberIs(prop(name), op, value);
      const toOff = def.type === 'boolean' ? boolIs(prop(name), !value) : numberIs(prop(name), NOT[op], value);
      const off = b.id();
      const on = b.id();
      const ms = t.ms != null ? t.ms : setup.blendMs;
      sm +=
        `            <StateMachineLayer name="${esc(name)}">\n                <AnyState x="0" y="-140"/>\n                <ExitState x="200" y="-140"/>\n` +
        `                <EntryState x="0" y="0"><StateTransition stateToId="${off}"/></EntryState>\n` +
        `                <AnimationState x="200" y="0" animationId="${offAnim}" id="${off}"><StateTransition stateToId="${on}" duration="${ms}">${toOn}</StateTransition></AnimationState>\n` +
        `                <AnimationState x="400" y="0" animationId="${onAnim}" id="${on}"><StateTransition stateToId="${off}" duration="${ms}">${toOff}</StateTransition></AnimationState>\n` +
        `            </StateMachineLayer>\n`;
    }
  }
  sm += `        </StateMachine>\n`;

  const styleId = b.id();
  const rml =
    `<!-- Generated by rigkit from ${esc(rig.name)}.rig.json and the project's poses. Edit those, not this. -->\n` +
    `<Rive version="1" kind="fragment">\n` +
    `    <Artboard defaultStateMachineId="${smId}" viewModelId="${vm.id}" viewModelInstanceId="${vm.instance}" styleId="${styleId}" width="${num(frame.width)}" height="${num(frame.height)}" name="${esc(ch.artboard)}" id="0:2">\n` +
    `        <LayoutComponentStyle name="Artboard Style" id="${styleId}"/>\n` +
    sm + drawing + animations +
    `    </Artboard>\n` + viewModel + `</Rive>\n`;
  return { rml, frame };
}

function riveCli() {
  if (process.env.RIGKIT_RIVE_CLI) return process.env.RIGKIT_RIVE_CLI; // another Rive CLI (or a stand-in, for tests)
  const local = path.join(os.homedir(), '.rive', 'bin', 'rive');
  return fs.existsSync(local) ? local : 'rive';
}

// Is the Rive CLI installed, and signed in? Publishing needs both, and only
// the user can sign in (`rive login`). Returns {ok, installed, who, error}.
function status() {
  const { spawnSync } = require('child_process');
  const r = spawnSync(riveCli(), ['whoami'], { encoding: 'utf8', timeout: 30000 });
  if (r.error && r.error.code === 'ENOENT') return { ok: false, installed: false, error: 'the Rive CLI is not installed' };
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  if (r.status !== 0 || /not (signed|logged) in|login required|unauthori[sz]ed/i.test(out) || !out) {
    return { ok: false, installed: true, error: out.split('\n').pop() || `rive whoami exited with ${r.status}` };
  }
  return { ok: true, installed: true, who: out.split('\n')[0] };
}

// Writes <dir>/scene.rml (+ rive.yaml); with check, verifies it and renders
// <dir>/build/<name>.png; with publish (the default for `rigkit build`),
// writes <dir>/build/<name>.riv and returns its path. publish needs the user's
// own `rive login`.
function build(rig, setup, ch, dir, { check = true, publish = false } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const yaml = path.join(dir, 'rive.yaml');
  if (!fs.existsSync(yaml)) fs.writeFileSync(yaml, `name: ${rig.name}\nlogs:\n  file: build/rive.log\n  problems: build/problems.log\n`);
  const { rml, frame } = scene(rig, setup, ch);
  fs.writeFileSync(path.join(dir, 'scene.rml'), rml);
  const hash = 'sha256:' + require('crypto').createHash('sha256').update(rml).digest('hex');
  if (!check && !publish) return { frame, scene: hash };
  execFileSync(riveCli(), [dir, '--verify'], { stdio: 'inherit' });
  execFileSync(riveCli(), [dir, '--screenshot', '--advance=1'], { stdio: 'inherit' });
  if (!publish) return { frame, scene: hash };
  // The only way the CLI writes a .riv. Its output is shown, and kept to say why it failed.
  const { spawnSync } = require('child_process');
  const r = spawnSync(riveCli(), [dir, '--publish'], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  process.stderr.write(r.stderr || '');
  if (r.status !== 0) {
    const out = `${r.stdout || ''}\n${r.stderr || ''}`;
    const allowance = out.match(/allowance used up[^\n]*|(\d+) of \1 publishes[^\n]*/i);
    if (allowance) {
      const reset = (out.match(/Resets ([^.\n]+)/) || [])[1];
      throw new Error(`the Rive CLI won't publish ${rig.name}: your Rive plan's monthly publishes are used up${reset ? ` (they reset ${reset})` : ''}. Nothing is wrong with the character. Export again after the reset, or upgrade the plan.`);
    }
    if (/not signed in|login/i.test(out)) throw new Error(`the Rive CLI could not publish ${rig.name}: it isn't signed in. Run \`rive login\` yourself (only you can), then export again.`);
    throw new Error(`the Rive CLI could not publish ${rig.name} (exit ${r.status}); its output is above.`);
  }
  const riv = path.join(dir, 'build', `${rig.name}.riv`);
  if (!fs.existsSync(riv)) throw new Error(`the Rive CLI did not produce ${riv}`);
  return { frame, riv, scene: hash };
}

module.exports = { scene, build, frameOf, riveCli, status };
