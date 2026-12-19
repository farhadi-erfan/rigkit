// Capture: motion from a person on camera, for the Animate tab. A webcam
// recording or a chosen video is tracked here in the page by MediaPipe's pose
// and face landmarkers (free, Apache-2.0; the code and models download once,
// then the browser keeps them), and nothing leaves the computer except to this
// studio's own server. RigCapture.open({face}) -> a take (posetake.js) or null.
(function () {
  'use strict';
  const VER = '1.5.0';
  const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VER}`;
  const POSE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
  const FACE = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';
  // The bones drawn over the picture.
  const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32], [7, 8]];
  let tracker = null; // {pose, face}, made once

  async function load(say) {
    if (tracker) return tracker;
    say('Loading the tracker (the first time downloads about 20 MB)…');
    const V = await import(`${CDN}/vision_bundle.mjs`);
    const files = await V.FilesetResolver.forVisionTasks(`${CDN}/wasm`);
    const make = async (delegate) => ({
      pose: await V.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: POSE, delegate }, runningMode: 'VIDEO', numPoses: 1 }),
      face: await V.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: FACE, delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true }),
    });
    try { tracker = await make('GPU'); } catch (e) { tracker = await make('CPU'); }
    return tracker;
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

  function draw(cv, el, fr, mirror) {
    const W = (cv.width = el.videoWidth || 640), H = (cv.height = el.videoHeight || 480);
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    if (!fr || !fr.i) return;
    const css = getComputedStyle(cv);
    g.lineWidth = Math.max(2, W / 200); g.lineCap = 'round';
    g.strokeStyle = css.getPropertyValue('--accent').trim() || 'currentColor';
    const at = (k) => [(mirror ? 1 - fr.i[k][0] : fr.i[k][0]) * W, fr.i[k][1] * H];
    g.beginPath();
    for (const [a, b] of BONES) { const p = at(a), q = at(b); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
    g.stroke();
  }

  function open({ face = true } = {}) {
    return new Promise((done) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'rk-capture';
      dlg.innerHTML = `
        <style>
          .rk-capture { width: min(760px, 94vw); border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); padding: 14px; }
          .rk-capture::backdrop { background: var(--scrim); }
          .rk-capture h3 { margin: 0 0 8px; font-size: 15px; }
          .rk-capture .stage { position: relative; background: var(--stage-bg); border-radius: 8px; overflow: hidden; aspect-ratio: 16/9; display: grid; place-items: center; }
          .rk-capture video, .rk-capture canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
          .rk-capture .mirror { transform: scaleX(-1); }
          .rk-capture .big { position: absolute; font-size: 64px; font-weight: 800; color: var(--accent); }
          .rk-capture .row { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
          .rk-capture .grow { flex: 1; }
        </style>
        <h3>Capture motion from a person</h3>
        <div class="stage"><video playsinline muted></video><canvas></canvas><div class="big" hidden></div><div class="hint msg">Use your webcam, or pick a video of a person moving.</div></div>
        <div class="row">
          <button class="b" type="button" data-k="cam">Webcam</button>
          <button class="b" type="button" data-k="file">A video…</button>
          <input type="file" accept="video/*" hidden>
          <label class="tick" title="Also capture the face: mouth, eyes and brows pick the character's expressions"><input type="checkbox" data-k="face" ${face ? 'checked' : ''}> Face too</label>
          <span class="grow"></span>
          <button class="b primary" type="button" data-k="rec" disabled>Record</button>
        </div>
        <div class="row"><span class="hint say grow" aria-live="polite">Stand back so the camera sees you from head to feet.</span>
          <button class="b" type="button" data-k="cancel">Cancel</button>
          <button class="b primary" type="button" data-k="use" disabled>Use it</button></div>`;
      document.body.appendChild(dlg);
      const $ = (s) => dlg.querySelector(s);
      const video = $('video'), cv = $('canvas'), big = $('.big'), msg = $('.msg'), say = (t) => { $('.say').textContent = t; };
      let stream = null, mode = null, take = null, rec = null, live = false, last = -1, url = null;
      const withFace = () => $('[data-k=face]').checked;
      const stamp = (ms) => { last = Math.max(last + 1, Math.round(ms)); return last; };

      function stop() {
        live = false;
        if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
        video.pause(); video.removeAttribute('src'); video.srcObject = null;
        if (url) { URL.revokeObjectURL(url); url = null; }
      }
      function finish(v) { stop(); dlg.close(); dlg.remove(); done(v); }
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
      $('[data-k=cancel]').onclick = () => finish(null);
      $('[data-k=use]').onclick = () => finish(take);

      const ready = async () => { try { await load(say); return true; } catch (e) { say(`Couldn't load the tracker: ${e.message}. It needs the internet the first time.`); return false; } };

      // Webcam: tracked live (the bones show it's working); Record keeps the frames.
      $('[data-k=cam]').onclick = async () => {
        stop(); take = null; $('[data-k=use]').disabled = true;
        if (!(await ready())) return;
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false }); } catch (e) { return say(/denied|allowed|permission/i.test(e.message) ? 'The camera wasn\'t allowed: allow it for this page in the browser, then try again.' : `No webcam: ${e.message}`); }
        mode = 'cam'; msg.hidden = true;
        video.classList.add('mirror'); video.srcObject = stream; await video.play();
        $('[data-k=rec]').disabled = false; $('[data-k=rec]').textContent = 'Record';
        say('Stand back so the camera sees you from head to feet, then Record (3 s to get ready).');
        live = true;
        const tick = () => {
          if (!live) return;
          if (video.readyState >= 2) {
            const now = performance.now();
            const fr = track(video, stamp(now), withFace() && !!rec);
            draw(cv, video, fr, true);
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
          const n = rec.frames.length, secs = n ? rec.frames[n - 1].t : 0;
          take = n > 5 ? { 'rigkit-pose': 1, fps: Math.round((n - 1) / Math.max(secs, 0.1)), width: video.videoWidth, height: video.videoHeight, source: 'webcam', frames: rec.frames.map((f) => ({ ...f, i: f.i && f.i.map(([x, y]) => [r4(1 - x), y]) })) } : null;
          rec = null; $('[data-k=rec]').textContent = 'Record again';
          const body = take ? take.frames.filter((f) => f.w).length : 0;
          say(take ? `${secs.toFixed(1)} s, a body in ${Math.round((body / n) * 100)}% of it. Use it, or record again.` : 'Too short: record again.');
          $('[data-k=use]').disabled = !take || !body;
          return;
        }
        take = null; $('[data-k=use]').disabled = true; $('[data-k=rec]').disabled = true;
        for (const n of [3, 2, 1]) { big.hidden = false; big.textContent = n; await new Promise((r) => setTimeout(r, 1000)); }
        big.hidden = true;
        rec = { on: true, frames: [], t0: null };
        $('[data-k=rec]').disabled = false; $('[data-k=rec]').textContent = 'Stop';
      };

      // A video: played through once, every frame tracked.
      $('[data-k=file]').onclick = () => $('input[type=file]').click();
      $('input[type=file]').onchange = async () => {
        const f = $('input[type=file]').files[0]; $('input[type=file]').value = '';
        if (!f) return;
        stop(); take = null; $('[data-k=use]').disabled = true; $('[data-k=rec]').disabled = true;
        if (!(await ready())) return;
        mode = 'file'; msg.hidden = true;
        video.classList.remove('mirror'); url = URL.createObjectURL(f); video.src = url;
        await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = () => no(new Error('the browser can\'t play that video')); }).catch((e) => say(e.message));
        if (!video.videoWidth) return;
        const frames = [], face = withFace();
        say(`Tracking ${f.name.replace(/\.[^.]+$/, '')}…`);
        const base = last + 1;
        // Step through it at 30 frames a second, seeking to each: every frame is
        // read, at any speed the computer manages, even in a background tab.
        const RATE = 30, dur = video.duration || 0;
        const total = Math.max(1, Math.floor(dur * RATE));
        for (let n = 0; n < total; n++) {
          if (!dlg.open) return;
          const t = n / RATE;
          await new Promise((ok) => { video.onseeked = ok; video.currentTime = Math.min(t, Math.max(0, dur - 0.001)); });
          const fr = track(video, stamp(base + t * 1000), face);
          draw(cv, video, fr, false);
          frames.push({ t: r4(t), ...fr });
          if (n % 5 === 0) say(`Tracking… ${Math.round((n / total) * 100)}%`);
        }
        if (!frames.length) return;
        const t0 = frames[0].t, secs = frames[frames.length - 1].t - t0;
        frames.forEach((x) => { x.t = r4(x.t - t0); });
        const body = frames.filter((x) => x.w).length;
        take = { 'rigkit-pose': 1, fps: RATE, width: video.videoWidth, height: video.videoHeight, source: 'video', frames };
        $('[data-k=use]').disabled = !body;
        say(body ? `${secs.toFixed(1)} s, a body in ${Math.round((body / frames.length) * 100)}% of it.` : 'No person found in that video.');
      };

      dlg.showModal();
    });
  }

  window.RigCapture = { open };
})();
