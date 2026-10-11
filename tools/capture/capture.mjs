// Scripted, deterministic capture of ASCII Gate: plays a scenario of timed inputs,
// screenshots every frame, and encodes a proof video plus a contact sheet.
//
//   node capture.mjs [scenario] [--seconds N] [--fps 30] [--size 1280x720] [--seed 1] [--shots-only] [--headed]
//
// The game's clock and Math.random are replaced before any game script runs, so a run
// with the same scenario and seed renders the same frames: compare before/after a change.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME = pathToFileURL(resolve(HERE, '../../index.html')).href;

// --- args ----------------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (name, def) => { const i = argv.indexOf('--' + name); return i < 0 ? def : argv[i + 1]; };
const has = name => argv.includes('--' + name);
const VALUE_FLAGS = ['--seconds', '--fps', '--size', '--seed'];
const scenarioName = argv.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1])) || 'tour';
const { default: scenario } = await import(pathToFileURL(join(HERE, 'scenarios', scenarioName + '.mjs')).href);
const fps = +flag('fps', 30), seed = +flag('seed', 1);
const seconds = +flag('seconds', scenario.seconds ?? 15);
const [W, H] = flag('size', '1280x720').split('x').map(Number);
const shotsOnly = has('shots-only');
const out = join(HERE, 'out', scenarioName), framesDir = join(out, 'frames');

// --- browser -------------------------------------------------------------------
// Prefer an installed Chrome; fall back to Playwright's cached Chrome for Testing.
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(mac)) return mac;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  for (const d of existsSync(cache) ? readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort().reverse() : []) {
    const p = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  return undefined;                                 // let playwright-core try its own lookup
}

// Headless Chrome quietly drops to a software rasterizer, which is too slow for the ray marcher.
const browser = await chromium.launch({
  executablePath: findChrome(), headless: !has('headed'),
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-unsafe-swiftshader=false', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

// Fake clock + seeded RNG, installed before the game's scripts run.
await page.addInitScript(seed => {
  let now = 0, s = seed >>> 0;
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  performance.now = () => now;
  let queue = [];
  window.requestAnimationFrame = cb => { queue.push(cb); return queue.length; };
  window.__step = (n, dt) => { for (let i = 0; i < n; i++) { now += dt * 1000; const q = queue; queue = []; for (const cb of q) cb(now); } };
}, seed);

await page.goto(GAME);
await page.evaluate(() => window.__step(1, 1 / 30));
await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });

const renderer = await page.evaluate(() => {
  if (typeof gl === 'undefined' || !gl) return 'none (no WebGL2, ASCII fallback)';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});
console.log(`renderer: ${renderer}`);
if (/swiftshader|llvmpipe|lavapipe/i.test(renderer)) console.warn('WARNING: software renderer; frames will be slow and may not match the real game');

// Start a run the way pointer lock would, pin full resolution (autoRS would read the fake clock), then let it settle.
await page.evaluate(() => { startRun(); autoRS = false; RS = 1; });
if (scenario.setup) await page.evaluate(scenario.setup);
await page.evaluate(n => window.__step(n, 1 / 30), Math.round((scenario.warmup ?? 0.5) * 30));

// --- run -----------------------------------------------------------------------
rmSync(out, { recursive: true, force: true }); mkdirSync(framesDir, { recursive: true });
const steps = [...scenario.steps].sort((a, b) => a.t - b.t);
const held = new Map();                             // key -> release time
const turns = [];                                   // { dyaw, dpitch, until } per-frame look deltas
const total = Math.round(seconds * fps);
const t0 = Date.now();
let next = 0;

for (let f = 0; f < total; f++) {
  const t = f / fps;
  for (; next < steps.length && steps[next].t <= t + 1e-9; next++) {
    const s = steps[next];
    if (s.hold) { await page.keyboard.down(s.hold); held.set(s.hold, t + (s.for ?? 1)); }
    if (s.press) await page.keyboard.press(s.press);
    if (s.turn !== undefined || s.pitch !== undefined) {
      const frames = Math.max(1, Math.round((s.over ?? 0.5) * fps));
      turns.push({ dyaw: (s.turn ?? 0) / frames, dpitch: (s.pitch ?? 0) / frames, left: frames });
    }
    if (s.run) await page.evaluate(s.run);
    if (s.shot && shotsOnly) await page.screenshot({ path: join(out, s.shot + '.png') });
  }
  for (const [k, until] of held) if (t >= until) { await page.keyboard.up(k); held.delete(k); }
  const look = turns.reduce((a, d) => (d.left-- > 0 ? [a[0] + d.dyaw, a[1] + d.dpitch] : a), [0, 0]);
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].left <= 0) turns.splice(i, 1);
  await page.evaluate(([dy, dp, dt]) => {
    yaw += dy; pitch = Math.max(-0.9, Math.min(0.9, pitch + dp));
    window.__step(1, dt);
  }, [look[0], look[1], 1 / fps]);
  if (!shotsOnly) await page.screenshot({ path: join(framesDir, `frame_${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
  if (f % fps === 0) process.stdout.write(`\r${scenarioName}: ${t.toFixed(0)}s / ${seconds}s`);
}
const state = await page.evaluate(() => ({ state: game.state, px: +px.toFixed(1), py: +py.toFixed(1), fz: +fz.toFixed(1) }));
await browser.close();
console.log(`\r${scenarioName}: ${total} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s, end state ${JSON.stringify(state)}`);

// --- encode --------------------------------------------------------------------
if (!shotsOnly) {
  const video = join(out, 'proof.mp4'), sheet = join(out, 'sheet.jpg');
  const ff = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
  ff(['-framerate', String(fps), '-i', join(framesDir, 'frame_%04d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', video]);
  const cols = 4, rowsN = Math.ceil(seconds / cols);  // one tile per second of footage
  ff(['-i', video, '-vf', `fps=1,scale=480:-1,tile=${cols}x${rowsN}`, '-frames:v', '1', sheet]);
  rmSync(framesDir, { recursive: true, force: true });
  console.log(`video: ${video}\nsheet: ${sheet}`);
}
if (errors.length) { console.log(`page errors (${errors.length}):`); for (const e of [...new Set(errors)].slice(0, 10)) console.log('  ' + e); process.exitCode = 1; }
