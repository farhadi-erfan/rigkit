// Render a scene page to an MP4: every frame at 24 fps, plus the sound, mixed offline.
// node scene/render.js [full.html|joke.html] [out.mp4] [extra query, e.g. cast=beans]
// Needs ffmpeg and the installed Chrome. Captions are off in the video.
const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
(async () => {
  const [page = 'full.html', out = 'boredgames-ad.mp4', extra = ''] = process.argv.slice(2);
  const FPS = 24;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-frames-'));
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });  // the stage keeps its own size (1:1) inside
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto('file://' + path.join(__dirname, page) + '?t=0&captions=0' + (extra ? '&' + extra : ''));
  await p.waitForFunction('window.ready === true');
  const spec = page.startsWith('joke') ? 'JOKE' : 'AD';
  const end = await p.evaluate(`${spec}.end`);
  const n = Math.round(end * FPS);
  for (let i = 0; i < n; i++) {
    await p.evaluate((t) => window.show(t), i / FPS);
    await p.locator('#stage').screenshot({ path: path.join(dir, `f${String(i).padStart(5, '0')}.png`) });
    if (i % 48 === 0) process.stdout.write(`frame ${i}/${n}\n`);
  }
  const wav = await p.evaluate(`Sound.renderWav(${spec}.sound, ${spec}.end)`);
  fs.writeFileSync(path.join(dir, 'sound.wav'), Buffer.from(wav, 'base64'));
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%05d.png'), '-i', path.join(dir, 'sound.wav'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('wrote', out);
})();
