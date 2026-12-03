// rigkit behavior runner: plays a behavior file (a state machine of routines)
// on one or more characters. No dependencies; works in the browser (a plain
// <script>, after or without rigkit.js) and in Node (require it).
//
//   const b = rigkit.behavior(doc, {
//     actors: { cat: catPuppet },                 // setState(state) is called on these
//     actions: {                                  // the project's own actions
//       run: async (args, ctx) => { await loco.run(ctx.actor, args.x); return true; },
//       sfx: (args) => sfx.play(args.sound),
//     },
//     vars: { cursorSeen: false },                // values conditions can test
//   });
//   b.on('node', (name, from) => ...);            // also 'step', 'error', 'stop'
//   b.start();  b.event('shake');  b.set('cursorSeen', true);  b.node;  b.stop();
//   (opts.random: a random() to use; opts.clock: {setTimeout, clearTimeout, now}
//   for simulated time, as `rigkit behavior run` does.)
//
// The file (rigkit-behavior 1; `rigkit check` and the studio's Behavior tab
// validate it with rigkit.behavior.validate):
//
//   { "rigkit-behavior": 1, "actors": ["cat"], "start": "offstage",
//     "vars": { "visits": 0 },
//     "nodes": { "offstage": { "priority": 0, "steps": [] },
//                "visit": { "priority": 1, "steps": [
//                    { "do": "action", "action": "enter", "actor": "cat" },
//                    { "do": "state", "actor": "cat", "state": "crouch" },
//                    { "do": "wait", "ms": [200, 400] }, ... ] } },
//     "edges": [ { "from": "offstage", "to": "visit", "on": "timer", "ms": [60000, 180000] },
//                { "from": "visit", "to": "offstage", "on": "done" },
//                { "from": "*", "to": "scared", "on": "event", "event": "shake" } ] }
//
// A node runs its steps in order, then waits. Its edges then decide what's
// next: "done" (its steps finished), "event" (the host called event(name)),
// "timer" (ms after the node started; a number or [min, max]) or "idle" (ms
// since the last event). An edge may also have "when" (conditions, all true:
// [{var, op, value}], op one of == != < <= > >=), "chance" (0..1) and "weight".
// Of the edges that pass at once, those with conditions win over those
// without (an if before its else); among the winners one is picked by weight. Edges from
// the node itself may fire while its steps are still running (that cancels
// them); edges from "*" (any node) fire only into a node of higher priority
// than the current one, like a director that lets a bigger scene interrupt.
//
// "to": "<back>" returns to what an interruption interrupted: a "*" edge into
// a higher priority remembers the node it left (a stack, so interruptions can
// nest), and an edge to "<back>" enters that node again, its steps from the
// start (or the start node, when nothing was interrupted). start, goto, stop
// and entering a node of priority 0 forget them. b.stack lists them.
//
// Steps: state {actor, state} · wait {ms} · action {action, actor?, args?,
// wait? (default true; false runs it on), as? (keep its result in a var)} ·
// join (wait for the actions run on) · set {var, value | add} · together
// {branches: [[steps], ...]} (all at once). The last awaited action's result
// is the var "result"; an event's data is the var "event". An argument may be
// {"var": name} for a var's value. A node's "exit" steps run (not awaited)
// whenever the node is left. Actions get (args, ctx): ctx.actor (the actor's
// object, from opts.actors), ctx.actorName, ctx.signal (aborted when the node
// is interrupted), ctx.behavior.
(function (g) {
  'use strict';
  const OPS = ['==', '!=', '<', '<=', '>', '>='];
  const TRIGGERS = ['done', 'event', 'timer', 'idle'];
  const STEPS = ['state', 'wait', 'action', 'join', 'set', 'together'];
  const BACK = '<back>'; // an edge target: back to the node an interruption interrupted

  const pickMs = (ms, rnd) => (Array.isArray(ms) ? ms[0] + rnd() * (ms[1] - ms[0]) : +ms || 0);
  function test(c, vars) {
    const v = vars[c.var], x = c.value;
    switch (c.op || '==') {
      case '==': return v === x;
      case '!=': return v !== x;
      case '<': return v < x;
      case '<=': return v <= x;
      case '>': return v > x;
      case '>=': return v >= x;
    }
    return false;
  }
  const argsOf = (args, vars) => {
    const out = {};
    for (const [k, v] of Object.entries(args || {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof v.var === 'string' ? vars[v.var] : v;
    return out;
  };
  class Cancelled extends Error {}

  function behavior(doc, opts = {}) {
    const rnd = opts.random || Math.random;
    const nodes = doc.nodes || {};
    const edges = doc.edges || [];
    const listeners = {};
    const emit = (k, ...a) => { for (const f of listeners[k] || []) { try { f(...a); } catch (e) { console.error(e); } } };
    const vars = { ...(doc.vars || {}), ...(opts.vars || {}) };
    const timers = new Set();
    // opts.clock: {setTimeout, clearTimeout, now} to run on another clock (a simulation, a test).
    const clock = opts.clock || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t), now: () => Date.now() };
    let cur = null, run = null, running = false, lastEvent = clock.now(), hops = 0, hopReset = null;

    const later = (ms, f) => { const t = clock.setTimeout(() => { timers.delete(t); f(); }, ms); timers.add(t); return t; };
    const clearAll = () => { for (const t of timers) clock.clearTimeout(t); timers.clear(); };
    // A "*" edge to BACK never fires (there is no node to compare); validate() reports it.
    const prio = (n) => (n === BACK ? -Infinity : (nodes[n] && +nodes[n].priority) || 0);

    // Among the edges that pass (when, chance), one by weight.
    function choose(list) {
      let ok = list.filter((e) => (!e.when || e.when.every((c) => test(c, vars))) && (e.chance == null || rnd() < e.chance));
      if (!ok.length) return null;
      // Edges whose conditions hold come first, like an if before its else.
      const cond = ok.filter((e) => e.when && e.when.length);
      if (cond.length) ok = cond;
      const total = ok.reduce((s, e) => s + (e.weight == null ? 1 : Math.max(0, +e.weight)), 0);
      let r = rnd() * total;
      for (const e of ok) { r -= e.weight == null ? 1 : Math.max(0, +e.weight); if (r <= 0) return e; }
      return ok[ok.length - 1];
    }
    // Edges of a trigger that may fire now: the node's own, else "*" ones into a higher priority.
    function candidates(kind, match) {
      const own = edges.filter((e) => e.from === cur && e.on === kind && (!match || match(e)));
      const pick = choose(own);
      if (pick) return pick;
      return choose(edges.filter((e) => e.from === '*' && e.on === kind && (!match || match(e)) && prio(e.to) > prio(cur)));
    }

    // Interruptions to come back to: a "*" edge into a higher priority pushes
    // the node it interrupted; an edge to BACK ("<back>") pops it and enters it
    // again (its steps start over), or the start node when nothing was interrupted.
    let stack = [];
    const startNode = () => doc.start || Object.keys(nodes)[0];
    function take(e) {
      if (e.to === BACK) return enter(stack.length ? stack.pop() : startNode(), e);
      if (e.from === '*' && cur && cur !== e.to) stack.push(cur);
      enter(e.to, e);
    }
    function enter(name, via) {
      if (!running) return;
      if (!(+((nodes[name] || {}).priority) || 0)) stack = []; // back at the bottom: nothing left to return to
      if (!nodes[name]) { emit('error', new Error(`no node "${name}"`)); return; }
      // Guard against a loop of empty nodes.
      hops++; if (!hopReset) hopReset = clock.setTimeout(() => { hops = 0; hopReset = null; }, 0);
      if (hops > 500) { emit('error', new Error(`behavior: more than 500 moves at once (a loop of empty nodes near "${name}")`)); return api.stop(); }
      const from = cur;
      if (run) { run.ctl.abort(); runExit(from); }
      clearAll();
      cur = name;
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : { signal: { aborted: false }, abort() { this.signal.aborted = true; } };
      const r = (run = { ctl, detached: [] });
      emit('node', name, from, via || null);
      // Timers armed for this node (and the "*" ones).
      for (const e of edges) {
        if (e.on !== 'timer' || (e.from !== name && e.from !== '*')) continue;
        later(pickMs(e.ms, rnd), () => { if (run === r && (e.from === name || prio(e.to) > prio(name)) && choose([e])) take(e); });
      }
      armIdle();
      steps(nodes[name].steps || [], r).then(() => {
        if (run !== r) return;
        r.done = true;
        const e = candidates('done');
        if (e) later(0, () => run === r && take(e));
      }, (err) => {
        if (err instanceof Cancelled || run !== r) return;
        emit('error', err);
        vars.error = String(err && err.message || err); vars.result = false;
        const e = candidates('done');
        if (e) later(0, () => run === r && take(e));
      });
    }
    function runExit(name) {
      const ex = name && nodes[name] && nodes[name].exit;
      if (!ex || !ex.length) return;
      const r = { ctl: { signal: { aborted: false } }, detached: [], exit: true };
      steps(ex, r).catch((e) => emit('error', e));
    }
    function armIdle() {
      for (const e of edges) {
        if (e.on !== 'idle' || (e.from !== cur && e.from !== '*')) continue;
        const r = run, wait = pickMs(e.ms, rnd) - (clock.now() - lastEvent);
        later(Math.max(0, wait), () => { if (run === r && clock.now() - lastEvent >= pickMs(e.ms, () => 0) - 5 && (e.from === cur || prio(e.to) > prio(cur)) && choose([e])) take(e); });
      }
    }

    const check = (r) => { if (run !== r && !r.exit) throw new Cancelled(); };
    async function steps(list, r) {
      for (const s of list) {
        check(r);
        emit('step', s, cur);
        if (s.do === 'state') {
          const a = opts.actors && opts.actors[s.actor];
          if (opts.setState) await opts.setState(s.actor, s.state);
          else if (a && a.setState) a.setState(s.state);
        } else if (s.do === 'wait') {
          if (r.exit) continue;
          await new Promise((ok) => later(pickMs(s.ms, rnd), ok));
        } else if (s.do === 'action') {
          const f = opts.actions && opts.actions[s.action];
          if (!f) { emit('error', new Error(`no handler for action "${s.action}"`)); continue; }
          const ctx = { actor: s.actor && opts.actors ? opts.actors[s.actor] : undefined, actorName: s.actor, signal: r.ctl.signal, behavior: api, node: cur };
          const p = Promise.resolve().then(() => f(argsOf(s.args, vars), ctx));
          if (s.wait === false || r.exit) { r.detached.push(p.catch((e) => emit('error', e))); continue; }
          const v = await p;
          check(r);
          vars.result = v === undefined ? true : v;
          if (s.as) vars[s.as] = vars.result;
        } else if (s.do === 'join') {
          const d = r.detached.splice(0);
          await Promise.all(d);
        } else if (s.do === 'set') {
          vars[s.var] = s.add != null ? (+vars[s.var] || 0) + +s.add : s.value;
        } else if (s.do === 'together') {
          await Promise.all((s.branches || []).map((b) => steps(b, r)));
        }
      }
    }

    const api = {
      get node() { return cur; },
      get vars() { return vars; },
      get running() { return running; },
      get busy() { return !!run && !run.done; }, // the node's steps still running
      on(k, f) { (listeners[k] = listeners[k] || []).push(f); return api; },
      off(k, f) { listeners[k] = (listeners[k] || []).filter((x) => x !== f); return api; },
      get stack() { return stack.slice(); }, // the interrupted nodes a "<back>" edge returns to, last on top
      start(node) { if (running) return api; running = true; stack = []; lastEvent = clock.now(); enter(node || startNode()); return api; },
      stop() { if (!running) return api; stack = []; running = false; if (run) run.ctl.abort(); runExit(cur); run = null; clearAll(); clock.clearTimeout(hopReset); hopReset = null; hops = 0; emit('stop', cur); cur = null; return api; },
      // A host event: moves along an "event" edge that matches (and resets idle time).
      event(name, data) {
        if (!running) return false;
        lastEvent = clock.now();
        vars.event = data === undefined ? null : data;
        const e = candidates('event', (x) => x.event === name);
        if (e) take(e); else armIdle();
        return !!e;
      },
      set(k, v) { vars[k] = v; return api; },
      get(k) { return vars[k]; },
      goto(node) { if (running) { stack = []; enter(node, null); } return api; },
    };
    return api;
  }

  // ---- validation (rigkit check, the studio) ------------------------------------
  // ctx: {states: {actor: [state names]}, actions: {name: {actor?, params: {p: {type, values?, required?}}}},
  //       events: [names] | null (any), vars: [project var names]}
  // -> {errors: [..], warnings: [..]} (strings, each naming where).
  function validate(doc, ctx = {}) {
    const errors = [], warnings = [];
    const E = (m) => errors.push(m), W = (m) => warnings.push(m);
    if (!doc || typeof doc !== 'object') return { errors: ['not a behavior object'], warnings };
    if (doc['rigkit-behavior'] !== 1) E('"rigkit-behavior": 1 is missing');
    const nodes = doc.nodes && typeof doc.nodes === 'object' ? doc.nodes : (E('no "nodes"'), {});
    const names = Object.keys(nodes);
    const actors = doc.actors || [];
    const states = ctx.states || {};
    if (!names.length) E('no nodes');
    const start = doc.start || names[0];
    if (doc.start && !nodes[doc.start]) E(`start: no node "${doc.start}"`);
    const ownVars = new Set([...Object.keys(doc.vars || {}), ...(ctx.vars || []), 'result', 'event', 'error']);
    const setVars = new Set();
    const actorOk = (where, a, need) => {
      if (a == null || a === '') { if (need) E(`${where}: which actor?`); return; }
      if (!actors.includes(a)) E(`${where}: "${a}" isn't one of this behavior's actors (${actors.join(', ') || 'none'})`);
    };
    const stepCheck = (list, where) => {
      if (!Array.isArray(list)) { E(`${where}: steps must be a list`); return; }
      list.forEach((s, i) => {
        const at = `${where} step ${i + 1}`;
        if (!s || !STEPS.includes(s.do)) { E(`${at}: unknown step "${s && s.do}" (${STEPS.join(', ')})`); return; }
        if (s.do === 'state') {
          actorOk(at, s.actor, true);
          const st = states[s.actor];
          if (!s.state) E(`${at}: which state?`);
          else if (st && !st.includes(s.state)) E(`${at}: ${s.actor} has no state "${s.state}"`);
        } else if (s.do === 'wait') {
          const ok = typeof s.ms === 'number' ? s.ms >= 0 : Array.isArray(s.ms) && s.ms.length === 2 && s.ms[0] >= 0 && s.ms[1] >= s.ms[0];
          if (!ok) E(`${at}: ms must be a number or [min, max]`);
        } else if (s.do === 'action') {
          const spec = ctx.actions && ctx.actions[s.action];
          if (!s.action) E(`${at}: which action?`);
          else if (ctx.actions && !spec) E(`${at}: unknown action "${s.action}" (the project declares ${Object.keys(ctx.actions).join(', ') || 'none'})`);
          if (spec) {
            actorOk(at, s.actor, !!spec.actor);
            const params = spec.params || {};
            for (const [k, v] of Object.entries(s.args || {})) {
              const p = params[k];
              if (!p) { E(`${at}: ${s.action} has no parameter "${k}"`); continue; }
              if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.var === 'string') { if (!ownVars.has(v.var) && !setVars.has(v.var)) W(`${at}: ${k} uses var "${v.var}", which nothing sets`); continue; }
              const t = p.type || 'any';
              const bad = (t === 'number' && typeof v !== 'number') || (t === 'string' && typeof v !== 'string') || (t === 'boolean' && typeof v !== 'boolean') || (t === 'enum' && !(p.values || []).includes(v));
              if (bad) E(`${at}: ${s.action}.${k} must be ${t === 'enum' ? `one of ${(p.values || []).join(', ')}` : `a ${t}`}`);
              else if (t === 'number' && ((p.min != null && v < p.min) || (p.max != null && v > p.max))) E(`${at}: ${s.action}.${k} must be within ${p.min ?? '-∞'}..${p.max ?? '∞'}`);
            }
            for (const [k, p] of Object.entries(params)) if (p.required && !(s.args && k in s.args)) E(`${at}: ${s.action} needs "${k}"`);
          } else if (s.actor != null) actorOk(at, s.actor, false);
          if (s.as) setVars.add(s.as);
        } else if (s.do === 'set') {
          if (!s.var) E(`${at}: which var?`); else setVars.add(s.var);
          if (s.add != null && typeof s.add !== 'number') E(`${at}: add must be a number`);
        } else if (s.do === 'together') {
          if (!Array.isArray(s.branches) || !s.branches.length) E(`${at}: together needs branches`);
          else s.branches.forEach((b, j) => stepCheck(b, `${at} branch ${j + 1}`));
        }
      });
    };
    for (const n of names) {
      const nd = nodes[n] || {};
      if (!/^[\w-]{1,40}$/.test(n)) E(`node "${n}": names are letters, digits, - and _`);
      if (nd.priority != null && typeof nd.priority !== 'number') E(`node ${n}: priority must be a number`);
      stepCheck(nd.steps || [], `node ${n}`);
      if (nd.exit) stepCheck(nd.exit, `node ${n} exit`);
    }
    const edges = Array.isArray(doc.edges) ? doc.edges : (doc.edges && E('"edges" must be a list'), []);
    const used = new Set();
    edges.forEach((e, i) => {
      const at = `edge ${i + 1} (${e.from} → ${e.to})`;
      if (e.from !== '*' && !nodes[e.from]) E(`${at}: no node "${e.from}"`);
      if (e.to === BACK) { if (e.from === '*') E(`${at}: an edge from any node can't go back (back to what?)`); }
      else if (!nodes[e.to]) E(`${at}: no node "${e.to}"`);
      if (!TRIGGERS.includes(e.on)) E(`${at}: "on" must be one of ${TRIGGERS.join(', ')}`);
      if (e.on === 'event') {
        if (!e.event) E(`${at}: which event?`);
        else if (ctx.events && !ctx.events.includes(e.event)) W(`${at}: "${e.event}" isn't one of the project's events (${ctx.events.join(', ') || 'none declared'})`);
        used.add(e.event);
      }
      if (e.on === 'timer' || e.on === 'idle') {
        const ok = typeof e.ms === 'number' ? e.ms >= 0 : Array.isArray(e.ms) && e.ms.length === 2 && e.ms[0] >= 0 && e.ms[1] >= e.ms[0];
        if (!ok) E(`${at}: ms must be a number or [min, max]`);
      }
      if (e.on === 'done' && e.from === '*') E(`${at}: "done" needs a node to come from, not *`);
      if (e.chance != null && !(e.chance >= 0 && e.chance <= 1)) E(`${at}: chance must be 0..1`);
      if (e.weight != null && !(e.weight >= 0)) E(`${at}: weight must be 0 or more`);
      for (const c of e.when || []) {
        if (!c || !c.var) E(`${at}: a condition without a var`);
        else if (!OPS.includes(c.op || '==')) E(`${at}: unknown op "${c.op}"`);
        else if (!ownVars.has(c.var) && !setVars.has(c.var)) W(`${at}: condition on "${c.var}", which nothing sets (declare it in vars, or set it in a step)`);
      }
    });
    // Reachability from the start (any "*" edge reaches its target).
    if (nodes[start]) {
      const seen = new Set([start]), todo = [start];
      for (const e of edges) if (e.from === '*' && nodes[e.to] && !seen.has(e.to)) { seen.add(e.to); todo.push(e.to); }
      while (todo.length) { const n = todo.pop(); for (const e of edges) if (e.from === n && nodes[e.to] && !seen.has(e.to)) { seen.add(e.to); todo.push(e.to); } }
      for (const n of names) if (!seen.has(n)) W(`node ${n}: unreachable from ${start}`);
    }
    // "<back>" returns to what an interruption ("*" edge) interrupted: from a
    // node no interruption leads to, it can only go to the start.
    const interrupted = new Set(), todo2 = edges.filter((e) => e.from === '*' && nodes[e.to]).map((e) => e.to);
    while (todo2.length) { const n = todo2.pop(); if (interrupted.has(n)) continue; interrupted.add(n); for (const e of edges) if (e.from === n && nodes[e.to]) todo2.push(e.to); }
    for (const e of edges) if (e.to === BACK && e.from !== '*' && nodes[e.from] && !interrupted.has(e.from)) W(`edge ${edges.indexOf(e) + 1} (${e.from} → back): no edge from any node leads to ${e.from}, so nothing is interrupted to go back to; it goes to the start node (${start})`);
    // A ring of "done" edges through nodes that never wait spins forever.
    const waits = (list) => (list || []).some((s) => s && (s.do === 'wait' || (s.do === 'action' && s.wait !== false) || s.do === 'join' || (s.do === 'together' && (s.branches || []).some(waits))));
    const fast = new Set(names.filter((n) => !waits(nodes[n].steps)));
    const ring = (n, path) => {
      for (const e of edges) {
        if (e.from !== n || e.on !== 'done' || !fast.has(e.to) || e.when || e.chance != null) continue;
        if (path.includes(e.to)) return path.slice(path.indexOf(e.to));
        const r = ring(e.to, [...path, e.to]);
        if (r) return r;
      }
      return null;
    };
    for (const n of fast) { const r = ring(n, [n]); if (r) { W(`nodes ${r.join(' → ')}: a loop of "done" edges with nothing that waits; it would spin without a pause`); break; } }
    for (const n of names) {
      const out = edges.filter((e) => e.from === n);
      if (!out.length && (nodes[n].steps || []).length) W(`node ${n}: no way out (it stays there unless a "*" edge takes over)`);
    }
    return { errors, warnings };
  }

  behavior.validate = validate;
  behavior.TRIGGERS = TRIGGERS;
  behavior.STEPS = STEPS;
  behavior.OPS = OPS;
  behavior.BACK = BACK;
  const rk = (g.rigkit = g.rigkit || {});
  rk.behavior = behavior;
  rk.behaviors = rk.behaviors || {}; // behavior modules from rigkit build: rigkit.behaviors[name]
  if (typeof module !== 'undefined' && module.exports) module.exports = behavior;
})(typeof globalThis !== 'undefined' ? globalThis : window);
