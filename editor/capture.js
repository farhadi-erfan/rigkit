// Capture: motion from a person on camera, for the Animate tab. A webcam
// recording or a chosen video is tracked here in the page by MediaPipe's pose
// and face landmarkers (free, Apache-2.0; the code and models download once,
// then the browser keeps them), and nothing leaves the computer except to this
// studio's own server. A video can be trimmed (start and end) and cropped (a
// box dragged on the picture: only that part is tracked, for a shot with other
// people in it). RigCapture.open({face}) -> a take (posetake.js) or null.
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
  function draw(cv, W, H, fr, { mirror = false, box = null } = {}) {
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
          .rk-capture canvas.crop { cursor: crosshair; }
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
          <input type="range" min="0" step="0.01" value="0" aria-label="Where in the video">
          <span class="hint now">0:00.0</span>
          <label>Start <input type="number" data-k="from" min="0" step="0.1" value="0"></label><button class="b" type="button" data-k="fromHere" title="Start where the video is now">here</button>
          <label>End <input type="number" data-k="to" min="0" step="0.1"></label><button class="b" type="button" data-k="toHere" title="End where the video is now">here</button>
          <button class="b" type="button" data-k="uncrop" title="Track the whole picture" hidden>Clear the crop</button>
        </div>
        <div class="row" data-k="review" hidden>
          <button class="b" type="button" data-k="play" title="Play or pause what was captured (space)">Play</button>
          <input type="range" min="0" step="0.01" value="0" data-k="at" aria-label="Where in the capture">
          <span class="hint rnow">0:00.0</span>
          <label class="tick" title="Play it round and round"><input type="checkbox" data-k="loop" checked> Loop</label>
          <button class="b" type="button" data-k="retrim" title="Change the start, end or crop, then track again" hidden>Trim again</button>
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
      const scrub = $('input[type=range]'), fromIn = $('[data-k=from]'), toIn = $('[data-k=to]');
      let stream = null, mode = null, take = null, rec = null, live = false, last = -1, url = null, box = null, busy = false, name = 'video', recUrl = null, review = null, flip = false;
      const withFace = () => $('[data-k=face]').checked;
      const stamp = (ms) => { last = Math.max(last + 1, Math.round(ms)); return last; };
      const fit = () => { if (video.videoWidth) stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`; };

      function stop() {
        live = false; endReview();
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
        const len = take.frames.length ? take.frames[take.frames.length - 1].t : 0;
        review = { on: true, playing: false, from: r.from || 0, len, mirror: !!r.mirror, box: r.box || null, video: !!r.video, clock: 0, t0: 0 };
        $('[data-k=review]').hidden = false; $('[data-k=retrim]').hidden = !(mode === 'file' || review.video);
        if (mode === 'file') $('[data-k=trim]').hidden = true;
        const at = $('[data-k=at]'); at.max = len; at.value = 0;
        if (review.video) { video.classList.toggle('mirror', review.mirror); await seek(review.from); }
        else { video.removeAttribute('src'); video.srcObject = null; stage.style.aspectRatio = `${take.width || 16} / ${take.height || 9}`; }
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
      dlg.addEventListener('keydown', (e) => { if (e.key === ' ' && review && e.target.tagName !== 'INPUT') { e.preventDefault(); setPlaying(!review.playing); } });
      $('[data-k=retrim]').onclick = async () => {
        const t = review ? review.from : 0;
        endReview();
        if (mode === 'cam') {
          // The webcam recording, trimmed and cropped like a chosen video (shown mirrored, as it was filmed).
          mode = 'file'; name = 'webcam'; flip = true; box = null;
          const len = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (take && take.frames.length ? take.frames[take.frames.length - 1].t : 0);
          fileMode(true);
          scrub.max = len; scrub.value = 0; fromIn.value = 0; toIn.value = len.toFixed(1); toIn.max = fromIn.max = len.toFixed(1);
          $('[data-k=uncrop]').hidden = true;
        }
        $('[data-k=trim]').hidden = false; video.classList.toggle('mirror', flip);
        await seek(t); show();
        say('Set where it starts and ends, drag a box round the person to track only them, then Track again.');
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
          rec = null; $('[data-k=rec]').textContent = 'Record again';
          const body = take ? take.frames.filter((f) => f.w).length : 0, faces = take ? take.frames.filter((f) => f.f).length : 0;
          say(take ? `${secs.toFixed(1)} s: a body in ${Math.round((body / n) * 100)}%, a face in ${Math.round((faces / n) * 100)}%. Use it, Trim again to cut it or crop it, or record again.` : 'Too short: record again.');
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
      const show = () => { draw(cv, video.videoWidth, video.videoHeight, null, { box, mirror: flip }); $('.now').textContent = fmt(video.currentTime); };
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
        fit(); fileMode(true);
        scrub.max = video.duration; scrub.value = 0; fromIn.value = 0; toIn.value = video.duration.toFixed(1); toIn.max = fromIn.max = video.duration.toFixed(1);
        $('[data-k=uncrop]').hidden = true;
        await seek(Math.min(0.01, video.duration / 2)); // a paused video paints once it has seeked
        show();
        say(`${fmt(video.duration)}. Set where it starts and ends, drag a box round the person to track only them, then Track.`);
      };
      scrub.oninput = async () => { await seek(+scrub.value); show(); };
      $('[data-k=fromHere]').onclick = () => { fromIn.value = video.currentTime.toFixed(1); };
      $('[data-k=toHere]').onclick = () => { toIn.value = video.currentTime.toFixed(1); };
      // Crop: drag a box on the picture.
      let drag = null;
      const frac = (e) => { const r = cv.getBoundingClientRect(); const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); return [flip ? 1 - x : x, Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
      cv.addEventListener('pointerdown', (e) => { if (mode !== 'file' || busy) return; drag = frac(e); cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const p = frac(e);
        box = [Math.min(drag[0], p[0]), Math.min(drag[1], p[1]), Math.abs(p[0] - drag[0]), Math.abs(p[1] - drag[1])];
        show();
      });
      cv.addEventListener('pointerup', () => {
        if (!drag) return;
        drag = null;
        if (box && (box[2] < 0.05 || box[3] < 0.05)) box = null; // a click, not a box
        $('[data-k=uncrop]').hidden = !box; show();
      });
      $('[data-k=uncrop]').onclick = () => { box = null; $('[data-k=uncrop]').hidden = true; show(); };

      // Track: every frame from the start to the end, seeking to each (30 a
      // second; every frame is read even in a background tab), the crop drawn
      // into a canvas of its own and tracked.
      $('[data-k=track]').onclick = async () => {
        if (busy || mode !== 'file') return;
        if (review) { endReview(); $('[data-k=trim]').hidden = false; }
        const dur = Number.isFinite(video.duration) ? video.duration : +toIn.max || 0;
        const from = Math.max(0, +fromIn.value || 0), to = Math.min(dur, +toIn.value || dur);
        if (to - from < 0.2) return say('The end must come after the start.');
        if (!(await ready())) return;
        busy = true; take = null; $('[data-k=use]').disabled = true; $('[data-k=track]').disabled = true;
        const [bx, by, bw, bh] = box || [0, 0, 1, 1];
        const W = Math.max(2, Math.round(video.videoWidth * bw)), H = Math.max(2, Math.round(video.videoHeight * bh));
        const work = document.createElement('canvas'); work.width = W; work.height = H;
        const g = work.getContext('2d');
        const RATE = 30, total = Math.max(1, Math.floor((to - from) * RATE));
        const frames = [], face = withFace(), base = last + 1;
        for (let n = 0; n <= total; n++) {
          if (!busy) return;
          const t = Math.min(to, from + n / RATE);
          await seek(Math.min(t, dur - 0.001));
          g.drawImage(video, bx * video.videoWidth, by * video.videoHeight, W, H, 0, 0, W, H);
          const fr = track(work, stamp(base + (t - from) * 1000), face);
          draw(cv, video.videoWidth, video.videoHeight, fr, { box, mirror: flip });
          frames.push({ t: r4(t - from), ...fr });
          if (n % 5 === 0) say(`Tracking… ${Math.round((n / total) * 100)}%`);
        }
        busy = false; $('[data-k=track]').disabled = false;
        const body = frames.filter((x) => x.w).length, faces = frames.filter((x) => x.f).length;
        take = { 'rigkit-pose': 1, fps: RATE, width: W, height: H, source: flip ? 'webcam' : 'video', name, frames };
        $('[data-k=use]').disabled = !(body || faces);
        say(body || faces ? `${(to - from).toFixed(1)} s: a body in ${Math.round((body / frames.length) * 100)}%, a face in ${Math.round((faces / frames.length) * 100)}%. Play it back to check, then Use it.` : 'No person found there: try a box round them, or another part of the video.');
        if (body || faces) await startReview({ from, mirror: flip, box, video: true });
      };

      dlg.showModal();
    });
  }

  window.RigCapture = { open, load, track, URLS };
})();
