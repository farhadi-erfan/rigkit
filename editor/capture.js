// Capture: motion from a person on camera, for the Animate tab. A webcam
// recording or a chosen video is tracked here in the page by MediaPipe's pose
// and face landmarkers (free, Apache-2.0; the code and models download once,
// then the browser keeps them), and nothing leaves the computer except to this
// studio's own server. A video can be trimmed (two ends on a
// timeline) and cropped (a box on the picture, moved and resized by its edges, or
// fitted to the person: only that part is tracked, for a shot with other people
// in it). A trim alone cuts what was tracked; a new crop tracks again. RigCapture.open({face}) -> a take (posetake.js) or null.
// rigkit capture (videotrack.js) runs the same load() and track() headless.
(function () {
  'use strict';
  const VER = '1.5.0';
  const URLS = {
    cdn: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VER}`,
    pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
    face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
  };
  // The bones drawn over the picture.
  const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32], [7, 8]];
  // The crop box's grips: where each sits on the box, 0..1.
  const GRIPS = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
  let tracker = null; // {pose, face}, made once

  // urls: where the tracker comes from (rigkit capture serves its cached copy); delegates: tried in order.
  async function load(say, { urls = URLS, delegates = ['GPU', 'CPU'] } = {}) {
    if (tracker) return tracker;
    if (say) say('Loading the tracker (the first time downloads about 20 MB)…');
    const V = await import(`${urls.cdn}/vision_bundle.mjs`);
    const files = await V.FilesetResolver.forVisionTasks(`${urls.cdn}/wasm`);
    const make = async (delegate) => ({
      pose: await V.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: urls.pose, delegate }, runningMode: 'VIDEO', numPoses: 1 }),
      face: await V.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: urls.face, delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true }),
    });
    let err = null;
    for (const d of delegates) { try { tracker = await make(d); return tracker; } catch (e) { err = e; } }
    throw err;
  }

  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  // One picture's tracking: body (world and picture positions) and the face's scores.
  function track(el, ms, withFace) {
    const p = tracker.pose.detectForVideo(el, ms);
    const fr = {};
    if (p.worldLandmarks && p.worldLandmarks[0]) {
      fr.w = p.worldLandmarks[0].map((l) => [r4(l.x), r4(l.y), r4(l.z), r4(l.visibility == null ? 1 : l.visibility)]);
      fr.i = p.landmarks[0].map((l) => [r4(l.x), r4(l.y)]);
    }
    if (withFace) {
      const f = tracker.face.detectForVideo(el, ms);
      const cats = f.faceBlendshapes && f.faceBlendshapes[0] && f.faceBlendshapes[0].categories;
      if (cats) { fr.f = {}; for (const c of cats) if (c.score > 0.02 && c.categoryName !== '_neutral') fr.f[c.categoryName] = r4(c.score); }
    }
    return fr;
  }

  // The overlay: the crop box (outside it dimmed) and the bones. box: [x, y, w, h] as fractions.
  function draw(cv, W, H, fr, { mirror = false, box = null, grips = 0 } = {}) {
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const css = getComputedStyle(cv);
    const accent = css.getPropertyValue('--blue').trim() || 'currentColor'; // tracking: sky blue
    const [bx, by, bw, bh] = box || [0, 0, 1, 1];
    if (box) {
      const sx = mirror ? 1 - bx - bw : bx; // the box is in the camera's picture; shown mirrored
      g.fillStyle = css.getPropertyValue('--scrim').trim() || 'gray';
      g.beginPath(); g.rect(0, 0, W, H); g.rect(sx * W, by * H, bw * W, bh * H); g.fill('evenodd');
      g.strokeStyle = accent; g.lineWidth = 2; g.setLineDash([8, 6]); g.strokeRect(sx * W, by * H, bw * W, bh * H); g.setLineDash([]);
      // Grips to resize it by (grips: how big, in the picture's pixels).
      if (grips) for (const [x, y] of GRIPS) { g.fillStyle = css.getPropertyValue('--panel').trim() || 'white'; g.beginPath(); g.rect((sx + (mirror ? 1 - x : x) * bw) * W - grips / 2, (by + y * bh) * H - grips / 2, grips, grips); g.fill(); g.stroke(); }
    }
    if (!fr || !fr.i) return;
    g.lineWidth = Math.max(2, W / 200); g.lineCap = 'round'; g.strokeStyle = accent;
    // Picture positions are within the box.
    const at = (k) => { const x = bx + fr.i[k][0] * bw, y = by + fr.i[k][1] * bh; return [(mirror ? 1 - x : x) * W, y * H]; };
    g.beginPath();
    for (const [a, b] of BONES) { const p = at(a), q = at(b); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
    g.stroke();
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

  function open({ face = true, body = true } = {}) {
    return new Promise((done) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'rk-capture';
      dlg.innerHTML = `
        <style>
          .rk-capture { width: min(780px, 94vw); border: 1px solid var(--line); border-radius: 14px; background: var(--panel); color: var(--ink); padding: 16px 18px; box-shadow: 0 24px 64px var(--shadow); }
          .rk-capture::backdrop { background: var(--scrim); }
          .rk-capture .cbar { display: flex; align-items: center; gap: 8px; margin: -4px -6px 10px 0; }
          .rk-capture h3 { margin: 0; font-size: 15px; font-weight: 700; flex: 1; }
          .rk-capture .wx { border: 0; background: none; color: var(--faint); font-size: 18px; line-height: 1; cursor: pointer; width: 28px; height: 28px; border-radius: 7px; }
          .rk-capture .wx:hover { color: var(--ink); background: var(--hover); }
          .rk-capture .msg { max-width: 40ch; text-align: center; }
          .rk-capture .stage { position: relative; background: var(--stage-bg); border-radius: 10px; overflow: hidden; aspect-ratio: 16/9; max-height: 56vh; margin: 0 auto; display: grid; place-items: center; }
          .rk-capture video, .rk-capture canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
          .rk-capture canvas.crop { cursor: crosshair; touch-action: none; }
          .rk-capture .tl { position: relative; flex: 1 1 100%; height: 46px; border-radius: 8px; background: var(--stage-bg); touch-action: none; cursor: pointer; user-select: none; }
          .rk-capture .tl canvas { border-radius: 8px; }
          .rk-capture .tl .off { position: absolute; top: 0; bottom: 0; background: var(--scrim); pointer-events: none; }
          .rk-capture .tl .edge { position: absolute; top: -3px; bottom: -3px; width: 12px; margin-left: -6px; border-radius: 4px; background: var(--blue); cursor: ew-resize; }
          .rk-capture .tl .edge::after { content: ''; position: absolute; left: 5px; top: 30%; bottom: 30%; width: 2px; background: var(--panel); }
          .rk-capture .tl .ph { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; background: var(--accent); pointer-events: none; }
          .rk-capture .mirror { transform: scaleX(-1); }
          .rk-capture .big { position: absolute; font-size: 64px; font-weight: 800; color: var(--accent); }
          .rk-capture .row { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
          .rk-capture .grow { flex: 1; }
          .rk-capture [hidden] { display: none !important; }
          .rk-capture input[type=range] { flex: 1; min-width: 160px; }
          .rk-capture input[type=number] { width: 70px; }
        </style>
        <div class="cbar"><h3>Capture motion from a person</h3><button class="wx" type="button" data-k="x" aria-label="Close" title="Close (Esc)">×</button></div>
        <div class="stage"><video playsinline muted></video><canvas></canvas><div class="big" hidden></div><div class="hint msg">Use your webcam, or pick a video of a person moving.</div></div>
        <div class="row" data-k="trim" hidden>
          <div class="tl"><canvas></canvas><div class="off" data-e="l"></div><div class="off" data-e="r"></div><div class="ph"></div>
            <div class="edge" data-e="from" role="slider" tabindex="0" aria-label="Start"></div><div class="edge" data-e="to" role="slider" tabindex="0" aria-label="End"></div></div>
          <button class="b" type="button" data-k="playSpan" title="Play from the start to the end you set (space)">Play</button>
          <span class="hint now">0:00.0</span>
          <label title="Where it starts (I sets it to where the video is)">Start <input type="number" data-k="from" min="0" step="0.1" value="0"></label>
          <label title="Where it ends (O sets it to where the video is)">End <input type="number" data-k="to" min="0" step="0.1"></label>
          <span class="hint span"></span>
          <span class="grow"></span>
          <button class="b" type="button" data-k="fit" title="Find the person and put the crop box round everywhere they go">Fit to the person</button>
          <button class="b" type="button" data-k="uncrop" title="Track the whole picture" hidden>Clear the crop</button>
        </div>
        <div class="row" data-k="review" hidden>
          <button class="b" type="button" data-k="play" title="Play or pause what was captured (space)">Play</button>
          <input type="range" min="0" step="0.01" value="0" data-k="at" aria-label="Where in the capture">
          <span class="hint rnow">0:00.0</span>
          <label class="tick" title="Play it round and round"><input type="checkbox" data-k="loop" checked> Loop</label>
          <button class="b" type="button" data-k="retrim" title="Change the start, end or crop, and track again only if the crop changed" hidden>Trim or crop</button>
        </div>
        <div class="row">
          <button class="b" type="button" data-k="cam">Webcam</button>
          <button class="b" type="button" data-k="file">A video…</button>
          <input type="file" accept="video/*" hidden>
          <label class="tick" title="Also capture the face: mouth, eyes and brows pick the character's expressions and move its key shapes (a mouth's ah, ee, oo, oh, m and f follow your lips)"><input type="checkbox" data-k="face" ${face ? 'checked' : ''}> Face too</label>
          <label class="tick" title="Also capture the body. Off: only the face is used (lip sync and expressions), the body keeps its own motion"><input type="checkbox" data-k="body" ${body ? 'checked' : ''}> Body</label>
          <span class="grow"></span>
          <button class="b primary" type="button" data-k="rec" disabled>Record</button>
          <button class="b primary" type="button" data-k="track" hidden>Track</button>
        </div>
        <div class="row"><span class="hint say grow" aria-live="polite">Show as much of yourself as you can: parts the camera doesn't see keep their own motion.</span>
          <button class="b" type="button" data-k="cancel">Cancel</button>
          <button class="b primary" type="button" data-k="use" disabled>Use it</button></div>`;
      document.body.appendChild(dlg);
      const $ = (s) => dlg.querySelector(s);
      const video = $('video'), cv = $('canvas'), big = $('.big'), msg = $('.msg'), stage = $('.stage'), say = (t) => { $('.say').textContent = t; };
      const tl = $('.tl'), fromIn = $('[data-k=from]'), toIn = $('[data-k=to]');
      let stream = null, mode = null, take = null, rec = null, live = false, last = -1, url = null, box = null, busy = false, name = 'video', recUrl = null, review = null, flip = false, len = 0, tracked = null, spanOn = false, thumbs = 0;
      const withFace = () => $('[data-k=face]').checked;
      const stamp = (ms) => { last = Math.max(last + 1, Math.round(ms)); return last; };
      // The stage takes the picture's own shape (a tall video too), so the overlay lies on it exactly.
      const shape = (w, h) => { stage.style.aspectRatio = `${w} / ${h}`; stage.style.width = `min(100%, ${((56 * w) / h).toFixed(2)}vh)`; };
      const fit = () => { if (video.videoWidth) shape(video.videoWidth, video.videoHeight); };

      function stop() {
        live = false; spanOn = false; thumbs++; tracked = null; endReview();
        if (recUrl) { URL.revokeObjectURL(recUrl); recUrl = null; }
        if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
        video.pause(); video.removeAttribute('src'); video.srcObject = null;
        if (url) { URL.revokeObjectURL(url); url = null; }
      }
      function finish(v) { busy = false; stop(); dlg.close(); dlg.remove(); done(v); }
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
      $('[data-k=cancel]').onclick = () => finish(null);
      $('[data-k=x]').onclick = () => finish(null);
      // Face only (lip sync): the body's points are left out of the take.
      $('[data-k=use]').onclick = () => finish(take && !$('[data-k=body]').checked ? { ...take, frames: take.frames.map(({ w, i, ...f }) => f) } : take);
      $('[data-k=body]').onchange = (e) => { if (!e.target.checked) $('[data-k=face]').checked = true; };
      $('[data-k=face]').addEventListener('change', (e) => { if (!e.target.checked) $('[data-k=body]').checked = true; });
      const fileMode = (on) => { $('[data-k=trim]').hidden = !on; $('[data-k=track]').hidden = !on; $('[data-k=rec]').hidden = on; cv.classList.toggle('crop', on); };

      // Review: what was captured, played back (the recording or the video, the
      // bones over it), with play, pause and scrubbing, instead of the live camera.
      // r: {from, to, mirror, box}: the span of the video it came from.
      function endReview() {
        if (!review) return;
        review.on = false; review = null;
        $('[data-k=review]').hidden = true; video.pause(); video.loop = false;
      }
      const frameAt = (sec) => {
        const fs = take ? take.frames : [];
        if (!fs.length) return null;
        let lo = 0, hi = fs.length - 1;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fs[m].t <= sec) lo = m; else hi = m - 1; }
        return fs[lo];
      };
      const reviewTime = () => review.clock;
      function paintReview() {
        const sec = Math.max(0, Math.min(review.len, reviewTime()));
        const W = video.videoWidth || take.width || 1280, H = video.videoHeight || take.height || 720;
        draw(cv, W, H, frameAt(sec), { mirror: review.mirror, box: review.box });
        $('[data-k=at]').value = sec; $('.rnow').textContent = `${fmt(sec)} / ${fmt(review.len)}`;
      }
      async function startReview(r) {
        endReview();
        const long = take.frames.length ? take.frames[take.frames.length - 1].t : 0;
        spanOn = false;
        review = { on: true, playing: false, from: r.from || 0, len: long, mirror: !!r.mirror, box: r.box || null, video: !!r.video, clock: 0, t0: 0 };
        $('[data-k=review]').hidden = false; $('[data-k=retrim]').hidden = !(mode === 'file' || review.video);
        if (mode === 'file') { $('[data-k=trim]').hidden = true; $('[data-k=track]').hidden = true; }
        const at = $('[data-k=at]'); at.max = long; at.value = 0;
        if (review.video) { video.classList.toggle('mirror', review.mirror); await seek(review.from); }
        else { video.removeAttribute('src'); video.srcObject = null; shape(take.width || 16, take.height || 9); }
        paintReview(); setPlaying(true);
        const R = review;
        const tick = (ms) => {
          if (!R.on) return;
          // Its own clock (a browser may not play the video by itself); the video follows it.
          if (R.playing) {
            R.clock = (ms - R.t0) / 1000;
            if (R.clock >= R.len) {
              if ($('[data-k=loop]').checked) { R.t0 = ms; R.clock = 0; }
              else { R.clock = R.len; setPlaying(false); }
            }
            if (R.video && !video.seeking && (video.paused || Math.abs(video.currentTime - (R.from + R.clock)) > 0.25)) video.currentTime = R.from + R.clock;
          }
          paintReview();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
      function setPlaying(on) {
        if (!review) return;
        review.playing = on;
        $('[data-k=play]').textContent = on ? 'Pause' : 'Play';
        if (on) {
          if (review.clock >= review.len - 0.02) review.clock = 0;
          review.t0 = performance.now() - review.clock * 1000;
          if (review.video) { video.currentTime = review.from + review.clock; video.play().catch(() => {}); }
        } else if (review.video) video.pause();
      }
      $('[data-k=play]').onclick = () => setPlaying(!(review && review.playing));
      $('[data-k=at]').oninput = async (e) => {
        if (!review) return;
        setPlaying(false);
        const sec = +e.target.value;
        review.clock = sec;
        if (review.video) await seek(review.from + sec);
        paintReview();
      };
      dlg.addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return;
        if (e.key === ' ' && review) { e.preventDefault(); return setPlaying(!review.playing); }
        if (mode !== 'file' || busy || review) return;
        const k = e.key.toLowerCase();
        if (k === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); playSpan(!spanOn); }
        else if (k === 'i' && !e.metaKey && !e.ctrlKey) setEdge('from', video.currentTime);
        else if (k === 'o' && !e.metaKey && !e.ctrlKey) setEdge('to', video.currentTime);
        else if ((k === 'arrowleft' || k === 'arrowright') && !e.target.classList.contains('edge')) { e.preventDefault(); go(video.currentTime + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)); } });
      $('[data-k=retrim]').onclick = async () => {
        const t = review ? review.from : 0;
        endReview();
        if (mode === 'cam') {
          // The webcam recording, trimmed and cropped like a chosen video (shown mirrored, as it was filmed).
          mode = 'file'; name = 'webcam'; flip = true; box = null;
          fileMode(true);
          setLength(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (take && take.frames.length ? take.frames[take.frames.length - 1].t : 0));
          $('[data-k=uncrop]').hidden = true;
        }
        $('[data-k=trim]').hidden = false; $('[data-k=track]').hidden = false; video.classList.toggle('mirror', flip);
        await seek(t); show();
        say('Drag the two ends to trim it. Drag a box on the picture, or Fit to the person, to track only them.');
      };

      const ready = async () => { try { await load(say); return true; } catch (e) { say(`Couldn't load the tracker: ${e.message}. It needs the internet the first time.`); return false; } };

      // Webcam: tracked live (the bones show it's working); Record keeps the frames.
      $('[data-k=cam]').onclick = async () => {
        if (busy) return;
        stop(); take = null; box = null; flip = false; $('[data-k=use]').disabled = true; fileMode(false);
        if (!(await ready())) return;
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false }); } catch (e) { return say(/denied|allowed|permission/i.test(e.message) ? 'The camera wasn\'t allowed: allow it for this page in the browser, then try again.' : `No webcam: ${e.message}`); }
        mode = 'cam'; msg.hidden = true;
        video.classList.add('mirror'); video.srcObject = stream; await video.play(); fit();
        $('[data-k=rec]').disabled = false; $('[data-k=rec]').textContent = 'Record';
        say('Show as much of yourself as you can (parts the camera doesn\'t see keep their own motion), then Record: 3 s to get ready.');
        live = true;
        const tick = () => {
          if (!live) return;
          if (video.readyState >= 2) {
            const now = performance.now();
            const fr = track(video, stamp(now), withFace() && !!rec);
            draw(cv, video.videoWidth, video.videoHeight, fr, { mirror: true });
            if (rec && rec.on) { if (rec.t0 == null) rec.t0 = now; rec.frames.push({ t: r4((now - rec.t0) / 1000), ...fr }); say(`Recording: ${((now - rec.t0) / 1000).toFixed(1)} s`); }
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      };
      $('[data-k=rec]').onclick = async () => {
        if (mode !== 'cam') return;
        if (rec && rec.on) { // stop
          rec.on = false;
          const r0 = rec;
          const blob = r0.mr ? await new Promise((ok) => { r0.mr.onstop = () => ok(new Blob(r0.chunks, { type: r0.mr.mimeType || 'video/webm' })); r0.mr.stop(); }) : null;
          const n = rec.frames.length, secs = n ? rec.frames[n - 1].t : 0;
          // The picture was shown mirrored; the take keeps it as the camera saw it.
          take = n > 5 ? { 'rigkit-pose': 1, fps: Math.round((n - 1) / Math.max(secs, 0.1)), width: video.videoWidth, height: video.videoHeight, source: 'webcam', frames: rec.frames } : null;
          tracked = take && { take, from: 0, to: secs, box: null, face: withFace() };
          rec = null; $('[data-k=rec]').textContent = 'Record again';
          const body = take ? take.frames.filter((f) => f.w).length : 0, faces = take ? take.frames.filter((f) => f.f).length : 0;
          say(take ? `${secs.toFixed(1)} s: a body in ${Math.round((body / n) * 100)}%, a face in ${Math.round((faces / n) * 100)}%. Use it, Trim or crop it, or record again.` : 'Too short: record again.');
          $('[data-k=use]').disabled = !take || !(body || faces);
          if (take) {
            // The camera is done: play back what was recorded.
            live = false;
            if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
            video.srcObject = null;
            let played = false;
            if (blob && blob.size) {
              recUrl = URL.createObjectURL(blob); video.src = recUrl;
              played = await new Promise((ok) => { video.onloadeddata = () => ok(true); video.onerror = () => ok(false); setTimeout(() => ok(false), 4000); });
              // A recording doesn't know its length until it has been read to the end.
              if (played && !Number.isFinite(video.duration)) { await seek(1e7); video.currentTime = 0; }
            }
            await startReview({ from: 0, mirror: true, video: played });
            $('[data-k=rec]').textContent = 'Record again';
          }
          return;
        }
        if (!stream) { await $('[data-k=cam]').onclick(); if (!stream) return; }
        take = null; $('[data-k=use]').disabled = true; $('[data-k=rec]').disabled = true;
        for (const n of [3, 2, 1]) { big.hidden = false; big.textContent = n; await new Promise((r) => setTimeout(r, 1000)); }
        big.hidden = true;
        rec = { on: true, frames: [], t0: null, chunks: [], mr: null };
        // The picture is recorded too, to play back with the bones once it's done.
        try {
          const mr = new MediaRecorder(stream, { mimeType: ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '' });
          mr.ondataavailable = (e) => { if (e.data && e.data.size) rec.chunks.push(e.data); };
          mr.start(250); rec.mr = mr;
        } catch (e) { rec.mr = null; }
        $('[data-k=rec]').disabled = false; $('[data-k=rec]').textContent = 'Stop';
      };

      // A video: shown paused; scrub, set the start and end, drag a box to crop; Track.
      const show = () => {
        const r = cv.getBoundingClientRect();
        draw(cv, video.videoWidth, video.videoHeight, null, { box, mirror: flip, grips: (10 * video.videoWidth) / (r.width || video.videoWidth) });
        paintTl();
      };
      const pct = (t) => `${len ? Math.max(0, Math.min(100, (t / len) * 100)) : 0}%`;
      const from = () => Math.max(0, Math.min(len, +fromIn.value || 0)), to = () => Math.max(0, Math.min(len, toIn.value === '' ? len : +toIn.value));
      // A trim alone cuts what was tracked already; a new crop has to be tracked.
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const cuts = () => !!tracked && same(tracked.box, box) && (tracked.face || !withFace()) && from() >= tracked.from - 0.05 && to() <= tracked.to + 0.05;
      function paintTl() {
        const a = from(), b = to();
        tl.querySelector('[data-e=from]').style.left = pct(a); tl.querySelector('[data-e=to]').style.left = pct(b);
        const l = tl.querySelector('[data-e=l]'), rr = tl.querySelector('[data-e=r]');
        l.style.left = 0; l.style.width = pct(a); rr.style.left = pct(b); rr.style.right = 0;
        for (const [e, v] of [['from', a], ['to', b]]) { const h = tl.querySelector(`[data-e=${e}]`); h.setAttribute('aria-valuemin', 0); h.setAttribute('aria-valuemax', len.toFixed(1)); h.setAttribute('aria-valuenow', v.toFixed(1)); }
        tl.querySelector('.ph').style.left = pct(video.currentTime);
        $('.now').textContent = fmt(video.currentTime);
        $('.span').textContent = `${Math.max(0, b - a).toFixed(1)} s${box ? `, ${Math.round(box[2] * 100)}% × ${Math.round(box[3] * 100)}% of the picture` : ''}`;
        $('[data-k=uncrop]').hidden = !box;
        $('[data-k=track]').textContent = cuts() ? 'Trim' : 'Track';
      }
      async function go(t) { playSpan(false); await seek(Math.max(0, Math.min(len - 0.001, t))); show(); }
      function setEdge(e, t) {
        const gap = 0.2;
        const v = e === 'from' ? Math.max(0, Math.min(to() - gap, t)) : Math.min(len, Math.max(from() + gap, t));
        (e === 'from' ? fromIn : toIn).value = (Math.round(v * 100) / 100).toString();
        paintTl();
        return v;
      }
      function setLength(n) {
        len = n; fromIn.value = 0; toIn.value = Math.floor(n * 100) / 100; toIn.max = fromIn.max = n.toFixed(2);
        paintTl(); strip();
      }
      // Pictures along the timeline, read with a second player so the first stays put.
      async function strip() {
        const my = ++thumbs, c = tl.querySelector('canvas'), g = c.getContext('2d');
        const H = 92, W = Math.max(200, Math.round(tl.getBoundingClientRect().width * 2) || 1400);
        c.width = W; c.height = H;
        const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = video.src;
        const wait = (ev, ms) => new Promise((ok) => { v[`on${ev}`] = () => ok(true); setTimeout(() => ok(false), ms); });
        if (await wait('loadeddata', 5000) && v.videoWidth) {
          const w = (H * v.videoWidth) / v.videoHeight, n = Math.ceil(W / w);
          for (let i = 0; i < n && my === thumbs; i++) {
            const got = wait('seeked', 2000); v.currentTime = Math.min(len - 0.01, ((i + 0.5) * w / W) * len);
            if (!(await got) || my !== thumbs) break;
            g.save(); if (flip) { g.translate(i * w + w, 0); g.scale(-1, 1); g.drawImage(v, 0, 0, w, H); } else g.drawImage(v, i * w, 0, w, H); g.restore();
          }
        }
        v.removeAttribute('src'); v.load();
      }
      function playSpan(on) {
        if (on === spanOn) return;
        spanOn = on; $('[data-k=playSpan]').textContent = on ? 'Pause' : 'Play';
        if (!on) return video.pause();
        if (video.currentTime < from() || video.currentTime >= to() - 0.05) video.currentTime = from();
        video.play().catch(() => {});
        const tick = () => {
          if (!spanOn) return;
          if (!video.seeking && (video.currentTime >= to() || video.ended)) { video.currentTime = from(); if (video.paused) video.play().catch(() => {}); }
          show(); requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
      $('[data-k=playSpan]').onclick = () => playSpan(!spanOn);
      // Drag an end, or anywhere else to move through the video.
      let grab = null;
      const timeAt = (e) => { const r = tl.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len; };
      let want = null, going = false;
      const chase = async (t) => { want = t; if (going) return; going = true; while (want != null) { const x = want; want = null; await seek(Math.min(len - 0.001, x)); show(); } going = false; };
      const slide = (e) => { const t = timeAt(e); chase(grab === 'ph' ? t : setEdge(grab, t)); };
      tl.addEventListener('pointerdown', (e) => { if (busy) return; playSpan(false); grab = e.target.classList.contains('edge') ? e.target.dataset.e : 'ph'; tl.setPointerCapture(e.pointerId); if (grab === 'ph') slide(e); });
      tl.addEventListener('pointermove', (e) => { if (grab) slide(e); });
      for (const ev of ['pointerup', 'pointercancel']) tl.addEventListener(ev, () => { grab = null; });
      tl.addEventListener('keydown', (e) => {
        const k = e.target.dataset.e; if (!k || !/^Arrow(Left|Right)$/.test(e.key)) return;
        e.preventDefault(); chase(setEdge(k, (k === 'from' ? from() : to()) + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)));
      });
      fromIn.onchange = () => chase(setEdge('from', +fromIn.value || 0));
      toIn.onchange = () => chase(setEdge('to', +toIn.value || len));
      $('[data-k=face]').addEventListener('change', () => { if (mode === 'file' && !review) paintTl(); });
      const seek = (t) => new Promise((ok) => { if (Math.abs(video.currentTime - t) < 1e-4) return ok(); video.onseeked = () => ok(); video.currentTime = t; });
      $('[data-k=file]').onclick = () => { if (!busy) $('input[type=file]').click(); };
      $('input[type=file]').onchange = async () => {
        const f = $('input[type=file]').files[0]; $('input[type=file]').value = '';
        if (!f) return;
        stop(); take = null; box = null; flip = false; $('[data-k=use]').disabled = true; $('[data-k=rec]').disabled = true;
        mode = 'file'; msg.hidden = true; name = f.name.replace(/\.[^.]+$/, '');
        video.classList.remove('mirror'); url = URL.createObjectURL(f); video.src = url;
        const ok = await new Promise((res) => { video.onloadeddata = () => res(true); video.onerror = () => res(false); });
        if (!ok || !video.videoWidth) return say('The browser can\'t play that video.');
        fit(); fileMode(true); setLength(video.duration);
        await seek(Math.min(0.01, video.duration / 2)); // a paused video paints once it has seeked
        show();
        say(`${fmt(video.duration)}. Drag the two ends to trim it. If other people are in it, drag a box round the person or Fit to the person. Then Track.`);
      };
      // Crop: drag a new box on the picture; drag inside it to move it, its
      // edges and corners to resize it. at: [x, y] in the box, 0..1 (null: elsewhere).
      let drag = null;
      const frac = (e, clamp = true) => { const r = cv.getBoundingClientRect(), c = clamp ? (v) => Math.min(1, Math.max(0, v)) : (v) => v; const x = c((e.clientX - r.left) / r.width); return [flip ? 1 - x : x, c((e.clientY - r.top) / r.height)]; };
      const hit = (e) => {
        if (!box) return null;
        const r = cv.getBoundingClientRect(), p = frac(e, false), nx = 12 / r.width, ny = 12 / r.height, [x, y, w, h] = box;
        if (p[0] < x - nx || p[0] > x + w + nx || p[1] < y - ny || p[1] > y + h + ny) return null;
        const side = (v, a, b, n) => (Math.abs(v - a) <= n ? 0 : Math.abs(v - b) <= n ? 1 : 0.5);
        const at = [side(p[0], x, x + w, nx), side(p[1], y, y + h, ny)];
        return at[0] === 0.5 && at[1] === 0.5 ? 'move' : at;
      };
      const cursor = (h) => (!h ? 'crosshair' : h === 'move' ? 'move' : h[0] === 0.5 ? 'ns-resize' : h[1] === 0.5 ? 'ew-resize' : (h[0] === h[1]) !== flip ? 'nwse-resize' : 'nesw-resize');
      const SMALL = 0.05;
      cv.addEventListener('pointerdown', (e) => { if (mode !== 'file' || busy || review) return; playSpan(false); drag = { how: hit(e), at: frac(e), was: box }; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => {
        if (mode !== 'file' || busy || review) { cv.style.cursor = ''; return; }
        if (!drag) { cv.style.cursor = cursor(hit(e)); return; }
        const p = frac(e), d = [p[0] - drag.at[0], p[1] - drag.at[1]];
        if (!drag.how) box = [Math.min(drag.at[0], p[0]), Math.min(drag.at[1], p[1]), Math.abs(d[0]), Math.abs(d[1])];
        else if (drag.how === 'move') box = [Math.max(0, Math.min(1 - drag.was[2], drag.was[0] + d[0])), Math.max(0, Math.min(1 - drag.was[3], drag.was[1] + d[1])), drag.was[2], drag.was[3]];
        else {
          const b = [drag.was[0], drag.was[1], drag.was[0] + drag.was[2], drag.was[1] + drag.was[3]];
          for (const i of [0, 1]) {
            if (drag.how[i] === 0) b[i] = Math.max(0, Math.min(b[i + 2] - SMALL, b[i] + d[i]));
            if (drag.how[i] === 1) b[i + 2] = Math.min(1, Math.max(b[i] + SMALL, b[i + 2] + d[i]));
          }
          box = [b[0], b[1], b[2] - b[0], b[3] - b[1]];
        }
        show();
      });
      for (const ev of ['pointerup', 'pointercancel']) cv.addEventListener(ev, () => {
        if (!drag) return;
        if (!drag.how && box && (box[2] < SMALL || box[3] < SMALL)) box = drag.was; // a click, not a box
        drag = null; show();
      });
      $('[data-k=uncrop]').onclick = () => { box = null; show(); };
      // Fit: the box round everywhere the person goes in the part kept, from what
      // was tracked already or a look at a dozen moments of it.
      $('[data-k=fit]').onclick = async () => {
        if (busy) return;
        playSpan(false);
        const b = [1, 1, 0, 0]; let found = 0;
        const put = (fr, [bx, by, bw, bh]) => {
          if (!fr || !fr.i || !fr.w) return;
          let any = false;
          fr.i.forEach((p, k) => { if (fr.w[k][3] < 0.5) return; any = true; const x = bx + p[0] * bw, y = by + p[1] * bh; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
          if (any) found++;
        };
        if (tracked && from() >= tracked.from - 0.05 && to() <= tracked.to + 0.05) {
          for (const fr of tracked.take.frames) if (fr.t + tracked.from >= from() && fr.t + tracked.from <= to()) put(fr, tracked.box || [0, 0, 1, 1]);
        } else {
          if (!(await ready())) return;
          busy = true; const was = video.currentTime;
          for (let i = 0; i < 12 && busy; i++) { say(`Looking for the person… ${Math.round((i / 12) * 100)}%`); await seek(Math.min(len - 0.001, from() + ((i + 0.5) / 12) * (to() - from()))); put(track(video, stamp(last + 400), false), [0, 0, 1, 1]); }
          if (!busy) return;
          busy = false; await seek(was);
        }
        if (!found) return say('Nobody found there: drag a box round the person yourself.');
        // Room round them: the points are joints, so hair, hands and feet stick out past them.
        const mx = Math.max(0.03, (b[2] - b[0]) * 0.15), my = Math.max(0.03, (b[3] - b[1]) * 0.12);
        const x0 = Math.max(0, b[0] - mx), y0 = Math.max(0, b[1] - my), x1 = Math.min(1, b[2] + mx), y1 = Math.min(1, b[3] + my);
        box = [x0, y0, x1 - x0, y1 - y0].map(r4);
        show(); say('That\'s everywhere they go in the part kept. Drag the box or its edges to change it, then Track.');
      };

      // Track: every frame from the start to the end, seeking to each (30 a
      // second; every frame is read even in a background tab), the crop drawn
      // into a canvas of its own and tracked.
      $('[data-k=track]').onclick = async () => {
        if (busy || mode !== 'file') return;
        if (review) { endReview(); $('[data-k=trim]').hidden = false; }
        playSpan(false);
        const dur = len, a = from(), b = to();
        if (b - a < 0.2) return say('The end must come after the start.');
        if (cuts()) {
          const t0 = a - tracked.from, t1 = b - tracked.from;
          const kept = tracked.take.frames.filter((f) => f.t >= t0 - 1e-3 && f.t <= t1 + 1e-3);
          if (kept.length < 3) return say('Too short: move the ends apart.');
          take = { ...tracked.take, frames: kept.map(({ f, ...x }) => ({ ...x, ...(f && withFace() ? { f } : {}), t: r4(x.t - kept[0].t) })) };
          $('[data-k=use]').disabled = !take.frames.some((x) => x.w || x.f);
          say(`${(b - a).toFixed(1)} s kept. Play it back to check, then Use it.`);
          return startReview({ from: tracked.from + kept[0].t, mirror: flip, box, video: true });
        }
        if (!(await ready())) return;
        busy = true; take = null; $('[data-k=use]').disabled = true; $('[data-k=track]').disabled = true;
        const [bx, by, bw, bh] = box || [0, 0, 1, 1];
        const W = Math.max(2, Math.round(video.videoWidth * bw)), H = Math.max(2, Math.round(video.videoHeight * bh));
        const work = document.createElement('canvas'); work.width = W; work.height = H;
        const g = work.getContext('2d');
        const RATE = 30, total = Math.max(1, Math.floor((b - a) * RATE));
        const frames = [], face = withFace(), base = last + 1;
        for (let n = 0; n <= total; n++) {
          if (!busy) return;
          const t = Math.min(b, a + n / RATE);
          await seek(Math.min(t, dur - 0.001));
          g.drawImage(video, bx * video.videoWidth, by * video.videoHeight, W, H, 0, 0, W, H);
          const fr = track(work, stamp(base + (t - a) * 1000), face);
          draw(cv, video.videoWidth, video.videoHeight, fr, { box, mirror: flip });
          frames.push({ t: r4(t - a), ...fr });
          if (n % 5 === 0) say(`Tracking… ${Math.round((n / total) * 100)}%`);
        }
        busy = false; $('[data-k=track]').disabled = false;
        const body = frames.filter((x) => x.w).length, faces = frames.filter((x) => x.f).length;
        take = { 'rigkit-pose': 1, fps: RATE, width: W, height: H, source: flip ? 'webcam' : 'video', name, frames };
        tracked = { take, from: a, to: b, box: box && box.slice(), face };
        $('[data-k=use]').disabled = !(body || faces);
        say(body || faces ? `${(b - a).toFixed(1)} s: a body in ${Math.round((body / frames.length) * 100)}%, a face in ${Math.round((faces / frames.length) * 100)}%. Play it back to check, then Use it.` : 'No person found there: try a box round them, or another part of the video.');
        if (body || faces) await startReview({ from: a, mirror: flip, box, video: true });
      };

      dlg.showModal();
    });
  }

  window.RigCapture = { open, load, track, URLS };
})();
