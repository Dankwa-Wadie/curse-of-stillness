"use strict";
// Teleport, injuries, grappling hook, boomerang, climbing.

// --- core loop: teleport, injuries, grappling hook, boomerang ---------------------------
// The snail never lets you get away: after you've been more than 30 m from it for a while,
// it reappears 20-30 m from you, out of sight, with a sound and a slime ripple as the tell.
const TELEPORT_RANGE = 30, TELEPORT_AFTER = [60, 90];
let farTime = 0, teleportAt = TELEPORT_AFTER[0] + Math.random() * (TELEPORT_AFTER[1] - TELEPORT_AFTER[0]);
function lineOfSight(x0, y0, z0, x1, y1, z1) {
  const d = Math.hypot(x1 - x0, y1 - y0, z1 - z0), n = Math.ceil(d / 0.35);
  for (let i = 1; i < n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, z = z0 + (z1 - z0) * t;
    if (worldSolid(x, y, z) || blockAt(x, y, z)) return false;
  }
  return true;
}
function teleportSnail() {
  let best = null;
  for (let i = 0; i < 48; i++) {
    const a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 10;
    const x = Math.min(N - 8, Math.max(8, px + Math.cos(a) * r)), y = Math.min(N - 8, Math.max(8, py + Math.sin(a) * r));
    const z = snailTerrain(x, y, -1e9);
    if (z < WATER - 0.5) continue;
    const behind = Math.cos(a - yaw) < -0.2, hidden = !lineOfSight(px, py, pz, x, y, z + 0.5);
    const score = (hidden ? 2 : 0) + (behind ? 1 : 0) + Math.random() * 0.5;
    if (!best || score > best.score) best = { x, y, z, score };
  }
  if (!best) return;
  Object.assign(snail, { x: best.x, y: best.y, z: best.z, path: null, eat: 0, eatCell: null, eatProgress: 0, climbing: false, pitch: 0 });
  snail.heading = Math.atan2(py - best.y, px - best.x);
  for (let k = 0; k < 14; k++) {                          // slime ripple: a ring of fresh trail where it lands
    const a = k / 14 * Math.PI * 2; snail.lastCell = -1; markTrail(best.x + Math.cos(a) * 1.6, best.y + Math.sin(a) * 1.6);
  }
  snail.lastCell = -1; markTrail(best.x, best.y);
  teleportSound(Math.hypot(px - best.x, py - best.y));
  teleportFlash = 1.5;
}
let teleportFlash = 0;
function updateTeleport(dt, dist) {
  if (dist > TELEPORT_RANGE) farTime += dt * (zone === 'sky' ? 1.8 : 1); else farTime = 0;   // in the sky it rides the clouds
  if (farTime > teleportAt) { teleportSnail(); farTime = 0; teleportAt = TELEPORT_AFTER[0] + Math.random() * (TELEPORT_AFTER[1] - TELEPORT_AFTER[0]); }
  teleportFlash = Math.max(0, teleportFlash - dt);
}

// Injuries: the curse means you can't die, but you can be hurt. Injuries heal only while you stand still.
const player = { moving: false, stillFor: 0 };
const injury = { leg: 0, arm: 0, poison: 0, burn: 0, frost: 0 };
const HEAL_RATE = 0.07, HEAL_DELAY = 1.0;
function fallInjury(speed) {
  injury.leg = Math.min(1, injury.leg + (speed - 12) / 10);
  if (speed > 21) injury.arm = Math.min(1, injury.arm + (speed - 21) / 8);
  hurtFlash = 0.6;
}
let hurtFlash = 0;
// Passing out: any ailment at 100% (or 250% in total) knocks you out for FAINT_TIME seconds.
// You can't act, you fall if you were climbing or hanging, and the snail keeps coming.
// You were lying still, so you heal while you're out; the ailment that did it drops back to 70%.
const FAINT_TIME = 7, FAINT_GRACE = 25;
let faint = null, faintCooldown = 0, faintBeat = 0;
const FAINT_TEXT = { leg: 'The pain in your leg is too much. You black out.', arm: 'Your arm gives way and the pain takes you. You black out.',
  poison: 'The poison takes hold. Your vision swims, then goes dark.', burn: 'The burns are too much. You collapse.', frost: 'The cold takes you. You collapse in the snow.' };
function startFaint(cause) {
  faint = { t: FAINT_TIME, cause }; hook = null; climb = null; tradeOpen = null;
  flashMsg(cause === 'frost' && swimming ? 'The freezing water takes your breath, then everything else. You black out.' : FAINT_TEXT[cause] || 'The pain is too much. You black out.', 4);
}
function updateInjuries(dt) {
  if (faint) {
    player.moving = false; faint.t -= dt; faintBeat -= dt;
    if (faintBeat <= 0 && AC) { faintBeat = 1.3; const now = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(); o.frequency.setValueAtTime(60, now); o.frequency.exponentialRampToValueAtTime(38, now + .2); g.gain.setValueAtTime(.0001, now); g.gain.linearRampToValueAtTime(.5, now + .02); g.gain.exponentialRampToValueAtTime(.001, now + .35); o.connect(g).connect(AC.destination); o.start(now); o.stop(now + .4); }
    if (faint.t <= 0) { injury[faint.cause] = Math.min(injury[faint.cause], 0.7); faint = null; faintCooldown = FAINT_GRACE; flashMsg('You come to. Everything hurts, but you\'re still here.'); }
  } else {
    faintCooldown = Math.max(0, faintCooldown - dt);
    let worst = null, total = 0;
    for (const k in injury) { total += injury[k]; if (!worst || injury[k] > injury[worst]) worst = k; }
    if (faintCooldown <= 0 && game.state === 'run' && (injury[worst] >= 0.999 || total >= 2.5)) startFaint(worst);
  }
  player.stillFor = player.moving ? 0 : player.stillFor + dt;
  const cold = zone === 'ice' && !warmHere();     // in the ice zone, frostbite only thaws by a fire
  if (player.stillFor > HEAL_DELAY) for (const k in injury) if (!(k === 'frost' && cold)) injury[k] = Math.max(0, injury[k] - HEAL_RATE * dt);
  hurtFlash = Math.max(0, hurtFlash - dt);
}
const armBroken = () => injury.arm >= 0.5;

// Grappling hook (F): fire at what you're looking at within 40 m, get pulled to it, F or Space lets go.
let hook = null;
const HOOK_RANGE = 40, HOOK_SPEED = 16;
const FIRE_WEAK = new Set([1, 2, 3, 4, 6, 7]);    // grassland species and the rainforest's tree-dwellers burn
function aimDir() { const cp = Math.cos(pitch); return [Math.cos(yaw) * cp, Math.sin(yaw) * cp, Math.sin(pitch)]; }
// Trees as the hook and climbing see them: same shapes as the renderer, without the leafy noise.
// Returns { b, part: 'trunk' | 'crown' | 'bush' } or null.
function treeShapeAt(b, x, y, z) {
  const t = tType[b]; if (!t) return null;
  const R = tR[b] * (1 - 0.35 * treeDmg[b]), g = tG[b], th = tH[b], dx = x - tX[b], dy = y - tY[b], r = Math.hypot(dx, dy);
  if (r > R + 1.6 || z < g - 0.5 || z > g + th + R) return null;
  if (t === 3) { const q = r / R; return q < 1 && z < g + th * Math.sqrt(1 - q * q) ? { b, part: 'bush' } : null; }
  if (t === 4) {
    const hz = (z - g) / th;
    if ((r < 0.6 + (0.32 - 0.6) * Math.min(1, Math.max(0, hz)) && hz < 0.9) || (z < g + 2.8 && r < 1.0)) return { b, part: 'trunk' };
    const ex = dx / R, ey = dy / R, ez = (z - (g + th * 0.9)) / (R * 0.32);
    return Math.hypot(ex, ey, ez) < 0.95 ? { b, part: 'crown' } : null;
  }
  if (t === 5) {
    const hz = Math.min(1, Math.max(0, (z - g) / th)), ba = tY[b] * 1.3, lx = Math.cos(ba) * 1.1 * hz * hz, ly = Math.sin(ba) * 1.1 * hz * hz;
    if (Math.hypot(dx - lx, dy - ly) < 0.25 && z < g + th) return { b, part: 'trunk' };
    const tx = Math.cos(ba) * 1.1, ty = Math.sin(ba) * 1.1;
    return Math.hypot(dx - tx, dy - ty) < 2.0 && Math.abs(z - (g + th - 0.45)) < 0.45 ? { b, part: 'crown' } : null;
  }
  if (r < 0.3 && z < g + th * 0.85) return { b, part: 'trunk' };
  if (t === 1) { const top = g + th, bot = g + th * 0.28; if (z > bot && z < top && r < R * (top - z) / (top - bot) * 0.8 + 0.12) return { b, part: 'crown' }; return null; }
  return Math.hypot(dx, dy, (z - (g + th * 0.72)) / 1.2) < R * 0.95 ? { b, part: 'crown' } : null;
}
function treeHit(x, y, z) {
  const bx = Math.floor(x) / TB | 0, by = Math.floor(y) / TB | 0, span = zone === 'forest' ? 1 : 0;
  const sx = (x / TB) % 1 < 0.5 ? -1 : 1, sy = (y / TB) % 1 < 0.5 ? -1 : 1;
  for (const [ox, oy] of span ? [[0, 0], [sx, 0], [0, sy], [sx, sy]] : [[0, 0]]) {
    const X = bx + ox, Y = by + oy; if (X < 0 || Y < 0 || X >= TN || Y >= TN) continue;
    const h = treeShapeAt(Y * TN + X, x, y, z); if (h) return h;
  }
  return null;
}
// Branch strength: seconds of load a crown takes before it snaps (pines are thin, rainforest giants are strong).
const BRANCH_STRENGTH = { 1: 1.6, 2: 3.2, 4: 7, 5: 3 };
function strainBranch(dt) {
  if (!hook || hook.part !== 'crown') return;
  const b = hook.tree, cap = BRANCH_STRENGTH[tType[b]] * (1 - 0.5 * treeDmg[b]);
  treeStress[b] += dt;
  if (!hook.creaked && treeStress[b] > cap * 0.75) { hook.creaked = true; creakSound(); flashMsg('The branch creaks...'); }
  if (treeStress[b] > cap) snapBranch(b);
}
function snapBranch(b) {
  treeDmg[b] = Math.min(1, treeDmg[b] + 0.34); treeStress[b] = 0;
  const z0 = tG[b] + tH[b] * 0.8;
  for (let k = 0; k < 30; k++) crumbs.push({ x: hook.x + (Math.random() - .5) * 2, y: hook.y + (Math.random() - .5) * 2, z: hook.z + (Math.random() - .5), vx: (Math.random() - .5) * 2, vy: (Math.random() - .5) * 2, vz: Math.random() * 2,
    life: 1.4 + Math.random(), col: Math.random() < 0.7 ? '#3f7a2c' : '#6a4a2a', s: 0.06 + Math.random() * 0.06 });
  hook = null; climb = null; vz = 0; crackSound();
  flashMsg('Crack! The branch snaps');
  if (GLR) { gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tTreeB); gl.texSubImage2D(gl.TEXTURE_2D, 0, b % TN, (b / TN) | 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([tType[b], tR[b], treeDmg[b], 0])); }
  if (zone === 'forest' && colonies.some(c => c.kind === 'elf' && Math.hypot(c.x - tX[b], c.y - tY[b]) < 30)) changeTrust('elf', -1);
}
function creakSound() { if (!AC) return; const now = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(90, now); o.frequency.linearRampToValueAtTime(140, now + .5); g.gain.setValueAtTime(.0001, now); g.gain.linearRampToValueAtTime(.08, now + .1); g.gain.exponentialRampToValueAtTime(.001, now + .55); o.connect(g).connect(AC.destination); o.start(now); o.stop(now + .6); }
function crackSound() { if (!AC) return; const now = AC.currentTime, n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); n.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = 900; g.gain.setValueAtTime(.4, now); g.gain.exponentialRampToValueAtTime(.001, now + .25); n.connect(f).connect(g).connect(AC.destination); n.start(now); n.stop(now + .3); }

// --- climbing ------------------------------------------------------------------------------
// Walk into a climbable wall and press Space (or arrive on one with the hook). W/S climb, A/D shuffle sideways,
// Space at the top pulls you over, Space anywhere else pushes you off. Grip lasts STAMINA seconds.
const STAMINA = 12;
let climb = null, stamina = STAMINA;
function climbableAt(x, y, z) {                     // is there something you can grip here?
  const v = blockAt(x, y, z);
  if (v) return v !== 3;                             // every block except glass
  const t = treeHit(x, y, z);
  if (t) return t.part === 'trunk';
  if (!worldSolid(x, y, z)) return false;
  const i = Math.floor(y) * N + Math.floor(x);
  if (zone === 'ice' && kind[i] === 0) return false; // ice and packed snow are too slick
  if (kind[i] === 0 && bilerp(x, y) < WATER && zone !== 'sky') return false;
  return true;
}
// Jump assist: a jump that comes up short of a ledge, but within arm's reach, is finished with the hands: they catch
// the edge and haul you up onto it in one go (the mantle in updateHook). It needs a flat top with room to stand, a
// grabbable edge (not glass, ice, a tree trunk or the watchtower's parapet), a working arm and a little grip.
// Steering away, or holding S alone, lets you drop instead.
let ledgeCool = 0, airT = 0;
const ASSIST_REACH = 2.35;                          // how far above your feet the hands can catch an edge, in the air
function ledgeTop(x, y, lo, hi) {                   // top of the climbable surface at (x, y) between lo and hi, with air above it
  if (climbableAt(x, y, hi + 0.15)) return null;
  for (let h = hi; h >= lo; h -= 0.08) if (climbableAt(x, y, h)) return h + 0.04;
  return null;
}
function jumpAssist(fx, fy) {
  if (hook || swimming || faint || climb || armBroken() || stamina < 1) return false;
  surfaceAt(px, py, fz); const roof = SC;                 // a roof over your head stops the pull-up
  for (const reach of [0.45, 0.75]) {
    const wx = px + fx * reach, wy = py + fy * reach;
    if (treeHit(wx, wy, fz + 1.5)) return false;          // tree trunks are climbed, not vaulted
    const top = ledgeTop(wx, wy, fz + 0.6, fz + ASSIST_REACH);
    if (top === null || top + 0.3 > roof) continue;
    const tx = px + fx * (reach + 0.5), ty = py + fy * (reach + 0.5);
    surfaceAt(tx, ty, top + 0.5);                          // somewhere to stand up there?
    if (SG > 1e8 || Math.abs(SG - top) > 0.5 || SC - SG < HEIGHT) continue;
    stamina = Math.max(0, stamina - 1);
    hook = { mantle: { x0: px, y0: py, z0: fz, x: tx, y: ty, z: SG, t: 0 }, t: 0, hanging: true }; vz = 0; grounded = false;
    if (!game.toldAssist) { game.toldAssist = true; flashMsg('Your hands catch the edge and haul you up (hold S to drop instead)'); }
    return true;
  }
  return false;
}
function startClimb(nx, ny, reach) {
  if (faint) return false;
  if (armBroken()) { flashMsg('Your arm is broken: you can\'t climb'); return false; }
  if (stamina < 1) { flashMsg('Too tired to climb'); return false; }
  climb = { nx, ny, reach: reach || 0.45 }; hook = null; vz = 0; grounded = false; return true;
}
function updateClimb(dt) {
  const { nx, ny } = climb, tx = -ny, ty = nx;      // n points out of the wall; t runs along it
  stamina -= dt * (1 + injury.arm) * (keys.KeyW || keys.KeyS || keys.KeyA || keys.KeyD ? 1 : 0.6);
  if (stamina <= 0) { stamina = 0; climb = null; flashMsg('Your grip gives out'); return; }
  const R0 = climb.reach, grip = (x, y, h) => climbableAt(x - nx * R0, y - ny * R0, fz + h);
  if (R0 > 1.5 || (!grip(px, py, 1.0) && !grip(px, py, 0.3))) { climb = null; return; }   // nothing within reach: let go
  let dz = 0, ds = 0;
  if (keys.KeyW) dz = 1.6; if (keys.KeyS) dz = -1.6; if (keys.KeyD) ds = -1.2; if (keys.KeyA) ds = 1.2;   // t runs to your left as you face the wall
  // at the top: chest-high handhold gone but feet still on the wall -> a ledge to pull onto
  const atLedge = !grip(px, py, 1.7) && (grip(px, py, 0.1) || grip(px, py, 0.6) || grip(px, py, 1.1));
  climb.grabT = Math.max(0, (climb.grabT || 0) - dt);
  if (atLedge && (keys.KeyW || keys.Space) && climb.grabT <= 0) {
    let overWall = false;
    for (const d of [0.9, 1.3, 1.7, 2.1, 2.7]) {     // the top, or over a parapet onto the floor (or stair) behind it
      const lx = px - nx * d, ly = py - ny * d; surfaceAt(lx, ly, fz + 2.5);
      if (SG > 1e8) { if (wallTopAt(lx, ly) > fz + 2.3) break; overWall = true; continue; }   // over a parapet, never through a wall
      if (SG - fz < 2.5 && SG > fz - (overWall ? 2.8 : 1.5) && SC - SG >= HEIGHT) { climb = null; hook = { mantle: { x0: px, y0: py, z0: fz, x: lx, y: ly, z: SG, t: 0 }, t: 0, hanging: true }; return; }
      break;                                          // a drop or no room: there's nowhere to pull onto
    }
    if (!climb.toldTop) { climb.toldTop = true; flashMsg('Nothing to pull yourself onto here: S to climb down, Space to let go'); }
    if (dz > 0) dz = 0;                               // stay at the top rather than climb off it
  }
  if (dz > 0 && !grip(px, py, 1.7) && !atLedge) dz = 0;
  fz = Math.max(fz + dz * dt, bilerp(px, py) - 0.5);
  if (ds) { const nxp = px + tx * ds * dt, nyp = py + ty * ds * dt; if (grip(nxp, nyp, 1.0)) { px = nxp; py = nyp; } }
  if ((dz || ds) && crumbs.length < 100 && Math.random() < dt * 8) {
    const cx = px - nx * climb.reach, cy = py - ny * climb.reach;
    crumbs.push({ x: cx + (Math.random() - .5) * .3, y: cy + (Math.random() - .5) * .3, z: fz + 1.2 + (Math.random() - .5) * .4,
                  vx: nx * .3 + (Math.random() - .5) * .2, vy: ny * .3 + (Math.random() - .5) * .2, vz: -0.3, life: 0.35, col: '#a89c8a', s: 0.035 });
  }
  surfaceAt(px, py, fz); if (fz <= SG && SG < 1e8) { fz = SG; if (dz < 0) { climb = null; grounded = true; } }   // climbed down onto the ground
}
addEventListener('keydown', e => {
  if (e.code !== 'Space' || game.state !== 'run') return;
  if (climb) {                                       // Space while climbing (not at a ledge): push off the wall
    const atLedge = !climbableAt(px - climb.nx * climb.reach, py - climb.ny * climb.reach, fz + 1.7);
    if (!atLedge) { px += climb.nx * 0.4; py += climb.ny * 0.4; vz = 5; climb = null; ledgeCool = 0.6; }
    else { px += climb.nx * 0.3; py += climb.ny * 0.3; vz = 0; climb = null; ledgeCool = 0.6; }   // let go of the ledge
    return;
  }
  if (hook || swimming) return;
  if (standKind === 5 && grounded && pitch < -0.35) {  // on a fork, looking down: climb back down the trunk
    const b = (Math.floor(py) / TB | 0) * TN + (Math.floor(px) / TB | 0);
    if (tType[b]) {
      let ox = px - tX[b], oy = py - tY[b], ol = Math.hypot(ox, oy); if (ol < 0.1) { ox = -Math.cos(yaw); oy = -Math.sin(yaw); ol = 1; }
      const reach = tType[b] === 4 ? 0.75 : 0.45; px = tX[b] + ox / ol * (reach + 0.3); py = tY[b] + oy / ol * (reach + 0.3);
      fz = perchZ(b) - 1.9; yaw = Math.atan2(-oy, -ox); if (startClimb(ox / ol, oy / ol, reach)) keys.Space = false;
      return;
    }
  }
  // facing a climbable wall? grab it
  const fx = Math.cos(yaw), fy = Math.sin(yaw);
  for (const reach of [0.6, 1.1]) {
    if (!climbableAt(px + fx * reach, py + fy * reach, fz + 1.0) || !climbableAt(px + fx * reach, py + fy * reach, fz + 1.8)) continue;
    const t = treeHit(px + fx * reach, py + fy * reach, fz + 1.0);
    if (t) { const ox = px - tX[t.b], oy = py - tY[t.b], ol = Math.hypot(ox, oy) || 1; startClimb(ox / ol, oy / ol, Math.min(1.5, Math.max(0.45, ol - 0.3))); }
    else startClimb(-fx, -fy, reach);
    break;
  }
});
function rideWyvern(c, dt) {                     // dangling under a flying wyvern until it shakes you off
  hook.rideT = (hook.rideT || 0) + dt;
  px = c.x; py = c.y; fz = c.z - 2.0 + Math.sin(hook.t * 2.2) * 0.1;
  surfaceAt(px, py, fz); if (fz < SG && SG < 1e8) fz = SG;            // skim the ground, but never 'stand' on lava
  if (hook.rideT > hook.rideMax) { hook = null; vz = 2; flashMsg('The wyvern shakes you off!'); }
}
// The wyvern the hook is actually aimed at: { c, t } (t: how far along the aim it is hit), or null.
// It has to be in front of you, and the aim line has to pass through its body: tight up close, forgiving far away.
// (A sphere test at points along the rope caught a wyvern hovering just over your head whichever way you aimed,
// e.g. right after letting go of one, so every throw went back to it.)
function hookCreature(dx, dy, dz) {
  let best = null;
  for (const c of creatures) {
    if (c.type !== 18 || c.dead) continue;
    const vx = c.x - px, vy = c.y - py, vz = c.z + 0.4 * c.scale - pz, along = vx * dx + vy * dy + vz * dz;
    if (along < 0.5) continue;                                   // beside or behind you
    const perp = Math.hypot(vx - dx * along, vy - dy * along, vz - dz * along);
    if (perp < Math.min(1.0 * c.scale, 0.3 + along * 0.1) && (!best || along < best.t)) best = { c, t: Math.max(0.5, along - perp) };
  }
  return best;
}
function fireHook() {
  if (faint) return;
  hookFireT = 0.2;
  if (armBroken()) { flashMsg('Your arm is broken: stand still to heal'); return; }
  const [dx, dy, dz] = aimDir(), aimed = hookCreature(dx, dy, dz);
  for (let t = 0.5; t < HOOK_RANGE + hookBonus; t += 0.1) {
    const x = px + dx * t, y = py + dy * t, z = pz + dz * t;
    if (aimed && t >= aimed.t) { const cre = aimed.c; hook = { x: cre.x, y: cre.y, z: cre.z, t: 0, cre }; climb = null; vz = 0; return; }   // nothing solid in between
    const th = treeHit(x, y, z);
    if (th && th.part !== 'bush') { hook = { x: x - dx * 0.2, y: y - dy * 0.2, z: z - dz * 0.2, t: 0, tree: th.b, part: th.part }; climb = null; vz = 0; return; }
    if (worldSolid(x, y, z) || blockAt(x, y, z)) {   // top: it bit into the top of something (ground, a wall top), not a face
      hook = { x: x - dx * 0.3, y: y - dy * 0.3, z: z - dz * 0.3, t: 0, top: !worldSolid(x, y, z + 0.35) && !blockAt(x, y, z + 0.35), dx, dy }; climb = null; vz = 0; return;
    }
  }
  flashMsg('Nothing to hook within 40 m');
}
// The top of the stonework at (x, y), for walls you can't stand on (the watchtower's parapet, the wall over its door):
// a pull-over may reach past one only if its top is within reach, i.e. over a parapet, never through a wall.
function wallTopAt(x, y) {
  const i = Math.floor(y) * N + Math.floor(x);
  return kind[i] === 1 ? sH[i] : upLo[i] > 0 ? upHi[i] : ground[i];
}
function hookToClimb() {                          // reaching a wall or trunk with the hook: let go of the rope and grip it
  const hx = hook.x - px, hy = hook.y - py, hl = Math.hypot(hx, hy) || 1, ux = hx / hl, uy = hy / hl;
  if (hook.part === 'crown') return;                 // you dangle from branches
  let nx = -ux, ny = -uy, reach = 0.45;
  if (hook.dx !== undefined) { const l = Math.hypot(hook.dx, hook.dy) || 1; nx = -hook.dx / l; ny = -hook.dy / l; }   // the wall is the way the hook flew
  if (hook.part === 'trunk') {                      // swing in to the trunk, then grip it
    const b = hook.tree, ox = px - tX[b], oy = py - tY[b], ol = Math.hypot(ox, oy) || 1; nx = ox / ol; ny = oy / ol;
    let edge = 0;                                    // how thick the trunk is here, on your side of it
    for (let r = 0.02; r < 1.2; r += 0.02) { const t = treeHit(tX[b] + nx * r, tY[b] + ny * r, fz + 1.0); if (t && t.part === 'trunk') edge = r; }
    if (!edge) return;                               // no trunk at this height: stay on the rope
    px = tX[b] + nx * (edge + 0.4); py = tY[b] + ny * (edge + 0.4); reach = 0.45;   // hands on the bark, just inside its edge
  }
  else {                                            // find the wall however far you hang from it, and swing in to it
    let face = -1;
    for (let r = 0.3; r <= 1.8 && face < 0; r += 0.1) if (climbableAt(px - nx * r, py - ny * r, fz + 1.0)) face = r;
    if (face < 0) return;                            // nothing to grip in front of you: stay on the rope
    px -= nx * Math.max(0, face - 0.45); py -= ny * Math.max(0, face - 0.45);
  }
  if (climbableAt(px - nx * reach, py - ny * reach, fz + 1.0)) startClimb(nx, ny, reach);
}
function arriveAtAnchor() {                      // at the anchor: pull over a ledge, land on a low top, or hang on the rope
  hook.hanging = true; hook.wHeld = !!keys.KeyW;     // (W must be pressed again to climb, not just still held from before)
  if (tryMantle()) return;
  if (hook.tree === undefined && hook.top && hook.z < fz + 1.3) {   // it bit into a top (not a face) near your level
    surfaceAt(hook.x, hook.y, hook.z + 0.6);
    if (SG <= fz + 0.8) { hook = null; vz = 0; return; }   // anchored in the ground at your level: let go and stand
    if (SG < 1e8 && SG - fz < 2.5 && SC - SG >= HEIGHT) { hook.mantle = { x0: px, y0: py, z0: fz, x: hook.x, y: hook.y, z: SG, t: 0 }; return; }   // on a raised top: pull up onto it
  }
  // otherwise you hang on the rope, for as long as you like: it holds you, your grip isn't used
  if (!game.toldHang) { game.toldHang = true; flashMsg(hook.part === 'crown' ? 'Hanging from the branches. F or Space: let go' : 'Hanging on the rope. W: climb, Space: jump off (onto a ledge in reach), F: let go'); }
}
function tryMantle() {                            // if there's a ledge just above the anchor, pull yourself up onto it
  if (hook.tree !== undefined) return false;         // trees have no ledge to pull onto
  const hx = hook.x - px, hy = hook.y - py, hl = Math.hypot(hx, hy) || 1, ux = hx / hl, uy = hy / hl;
  let overWall = false;                              // looking past a parapet: what's behind may be a little lower (the stair)
  for (const reach of [0.7, 1.2, 1.8, 2.4]) {
    const x = hook.x + ux * reach, y = hook.y + uy * reach;
    surfaceAt(x, y, hook.z + 4);
    const top = SG;
    if (top > 1e8) { if (wallTopAt(x, y) > hook.z + 1.2) break; overWall = true; continue; }   // over a parapet, never through a wall
    if (top - hook.z >= 1.6) break;                  // a wall too tall to pull onto: never look past it
    if (top - hook.z < 1.6 && top > hook.z - (overWall ? 2.6 : 1.5) && (top > fz + 0.8 || overWall) && SC - top >= HEIGHT) { hook.mantle = { x0: px, y0: py, z0: fz, x, y, z: top, t: 0 }; return true; }
  }
  return false;
}
function ropeVault() {                           // hanging on the rope by a wall: kick off it and haul yourself onto a ledge within reach
  if (!hook.hanging || hook.cre || hook.tree !== undefined || stamina < 1) return false;
  let ux = hook.x - px, uy = hook.y - py;
  if (hook.dx !== undefined) { ux = hook.dx; uy = hook.dy; }
  const ul = Math.hypot(ux, uy); if (ul < 0.01) return false; ux /= ul; uy /= ul;
  for (let d = 0.4; d <= 2.6; d += 0.3) {
    const x = px + ux * d, y = py + uy * d;
    surfaceAt(x, y, fz + 4.5);
    if (SG > 1e8 || SG - fz > 4.3) return false;     // the wall goes on up past your reach: nothing to vault onto
    if (SG - fz > 0.8 && SC - SG >= HEIGHT && !worldSolid(x, y, SG + 1.0)) {
      stamina -= 1; hook = { mantle: { x0: px, y0: py, z0: fz, x, y, z: SG, t: 0 }, t: 0, hanging: true }; return true;
    }
  }
  return false;
}
function updateHook(dt) {
  hook.t += dt; vz = 0;
  if (hook.cre) {                                   // hooked a wyvern: the anchor flies with it
    const c = hook.cre;
    if (c.dead || !creatures.includes(c)) { hook = null; return; }
    hook.x = c.x; hook.y = c.y; hook.z = c.z + 0.3 * c.scale;
    if (hook.hanging) { rideWyvern(c, dt); return; }
    if (Math.hypot(hook.x - px, hook.y - py, hook.z - (fz + 1.0)) < 1.0 + c.scale * 0.6) {
      hook.hanging = true; hook.rideMax = 8 + Math.random() * 4; c.colony && (c.colony.alert = Math.max(c.colony.alert, 15));
      flashMsg('Riding a wyvern: look to steer, F or Space to let go'); return;
    }
  }
  if (hook.hanging && !hook.mantle) {                // hanging on the rope: a fresh W climbs the wall or trunk in front of you
    if (!keys.KeyW) hook.wHeld = false;
    if (keys.KeyW && !hook.wHeld) { hook.wHeld = true; hookToClimb(); if (!hook) return; }
    strainBranch(dt); return;
  }                                 // dangling at the anchor until Space (jump off) or F (let go)
  const ex = hook.x - px, ey = hook.y - py, ez = hook.z - (fz + 1.0), d = Math.hypot(ex, ey, ez);
  if (hook.mantle) {                                // hauling yourself over the ledge
    const m = hook.mantle; m.t += dt; const k = Math.min(1, m.t / 0.45);
    px = m.x0 + (m.x - m.x0) * k; py = m.y0 + (m.y - m.y0) * k; fz = m.z0 + (m.z - m.z0) * Math.min(1, k * 1.6);
    if (k >= 1) { hook = null; vz = 0; grounded = true; }
    return;
  }
  strainBranch(dt); if (!hook) return;
  if (d < 1.2) { arriveAtAnchor(); return; }
  if (hook.t > 8) { hook = null; return; }
  const step = Math.min(d, HOOK_SPEED * dt), nx = px + ex / d * step, ny = py + ey / d * step;
  let nz = fz + ez / d * step;
  surfaceAt(nx, ny, fz);
  if (SG > nz && SG - fz <= STEP && SC - SG >= HEIGHT) nz = SG;   // the ground under you, not a wall: slide along it toward the edge
  surfaceAt(nx, ny, nz);
  if (SG - nz > STEP || SC - Math.max(SG, nz) < HEIGHT) {
    // a wall between you and the anchor: if the anchor is above, the rope drags you up the face; otherwise let go
    if (ez > 0.2) { const up = Math.min(ez, HOOK_SPEED * dt); surfaceAt(px, py, fz + up); if (SC - (fz + up) >= HEIGHT) { fz += up; return; } }
    if (hook.cre) { hook = null; flashMsg('The rope slips off the wyvern'); return; }
    arriveAtAnchor(); return;   // against a wall at the anchor: pull over if it's the top, else grab on and climb
  }
  px = nx; py = ny; fz = Math.max(nz, SG); vz = ez / d * HOOK_SPEED;
}

// Boomerang (Q): athletic 3-phase throw, gyroscopic precession curved trajectory, and mid-air snatch catch.
let boom = null, snailStunReady = 0, pendingThrow = false, catchT = 0, lastCatchDirX = 0, lastCatchDirY = 0;
const BOOM_SPEED = 24.0, BOOM_RANGE = 22;
function boomAimPoint(x, y, z, dx, dy, dz) {      // first wall, block, tree or creature along the aim ray
  for (let t = 0.6; t < BOOM_RANGE; t += 0.25) {
    const qx = x + dx * t, qy = y + dy * t, qz = z + dz * t;
    if (worldSolid(qx, qy, qz) || blockAt(qx, qy, qz) || treeHit(qx, qy, qz)) { t = Math.max(0.6, t - 0.35); return [x + dx * t, y + dy * t, z + dz * t]; }
    for (const c of creatures) {
      if (c.dead) continue;
      const r = (c.boss ? 1.1 : c.type === 4 ? 0.6 : 0.55) * c.scale + 0.25;
      if (Math.hypot(qx - c.x, qy - c.y, qz - (c.z + (c.type >= 5 ? 1.0 : 0.25) * c.scale)) < r) return [c.x, c.y, c.z + (c.type >= 5 ? 1.0 : 0.25) * c.scale];
    }
    if (Math.hypot(qx - snail.x, qy - snail.y) < 1.0 && qz > snail.z - 0.2 && qz < snail.z + 1.4) return [qx, qy, qz];
  }
  return [x + dx * BOOM_RANGE, y + dy * BOOM_RANGE, z + dz * BOOM_RANGE];
}
function throwBoomerang() {
  if (faint) return;
  if (armBroken()) { flashMsg('Your arm is broken: stand still to heal'); return; }
  if (boom || pendingThrow || throwT > 0 || climb || swimming) return;
  throwT = 0.38 + BOOM_DRAW; // draw it off the back, then 0.38s: 0.20s windup cock + 0.18s whip snap & follow-through
  pendingThrow = true; stowT = 0;
}
function spawnBoomerang() {
  pendingThrow = false;
  if (armBroken() || faint) return;
  const [dx, dy, dz] = aimDir();
  const cam = camPose();
  const cp = Math.cos(cam.pitch);
  const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
  const r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
  const rx = px + dx * 0.72 + r[0] * 0.22;
  const ry = py + dy * 0.72 + r[1] * 0.22;
  const rz = pz - 0.12 + dz * 0.5;
  // Aim point: the first thing under the crosshair, up to BOOM_RANGE away. The outbound arc is pinned to it.
  const [ax, ay, az] = boomAimPoint(cam.x, cam.y, cam.z, dx, dy, dz);
  const ox = ax - rx, oy = ay - ry, oz = az - rz, dist = Math.hypot(ox, oy, oz);
  const bow = Math.min(2.2, dist * 0.14);            // bows out to the right, then swings back onto the aim line
  boom = {
    x: rx, y: ry, z: rz,
    vx: dx * BOOM_SPEED, vy: dy * BOOM_SPEED, vz: dz * BOOM_SPEED,
    out: { sx: rx, sy: ry, sz: rz, cx: (rx + ax) / 2 + r[0] * bow, cy: (ry + ay) / 2 + r[1] * bow, cz: (rz + az) / 2 + 0.15 * bow,
           ex: ax, ey: ay, ez: az, dur: Math.max(0.12, dist / BOOM_SPEED) },
    f: f, r: r,
    t: 0,
    back: false,
    spin: 0,
    bank: 0.38,
    fire: nearFire(px, py, fz + 1, 2.5),
    hits: new Set(),
    trail: []
  };
  throwSound();
}
function updateBoomerang(dt) {
  snailStunReady = Math.max(0, snailStunReady - dt);
  if (!boom) return;
  boom.t += dt;
  boom.spin += dt * 38; // rapid 38 rad/s spin rate

  if (!boom.trail) boom.trail = [];
  boom.trail.push({ x: boom.x, y: boom.y, z: boom.z });
  if (boom.trail.length > 24) boom.trail.shift();

  const cam = camPose();
  const dCam = Math.hypot(cam.x - boom.x, cam.y - boom.y, cam.z - boom.z);
  boomAudioTick(dCam, boom.back);

  if (!boom.back) {
    // Phase 1: out along a curve that leaves to the right and lands exactly on the aim point
    const o = boom.out, k = Math.min(1, boom.t / o.dur), m = 1 - k;
    const nx = m * m * o.sx + 2 * m * k * o.cx + k * k * o.ex, ny = m * m * o.sy + 2 * m * k * o.cy + k * k * o.ey, nz = m * m * o.sz + 2 * m * k * o.cz + k * k * o.ez;
    boom.vx = (nx - boom.x) / dt; boom.vy = (ny - boom.y) / dt; boom.vz = (nz - boom.z) / dt;
    boom.bank = 0.38 + 0.6 * k;
    if (k >= 1) boom.back = true;                   // reached the aim point this frame: turn for home
  } else {
    // Phase 2: Dynamic aerodynamically banked return glide homing into player's catch hand
    const cp = Math.cos(cam.pitch);
    const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
    const r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];

    // Hand catch target position in world space
    const tx = px + r[0] * 0.22 - u[0] * 0.06, ty = py + r[1] * 0.22 - u[1] * 0.06, tz = pz - 0.22;
    const ex = tx - boom.x, ey = ty - boom.y, ez = tz - boom.z;
    const d = Math.hypot(ex, ey, ez);

    // Snatch catch threshold: when within arm reach, catch firmly into right hand!
    if (d < 1.20) {
      const bx = boom.x - cam.x, by = boom.y - cam.y, bz = boom.z - cam.z;
      const inF = bx * f[0] + by * f[1] + bz * f[2];
      lastCatchDirX = Math.max(-1.5, Math.min(1.5, (bx * r[0] + by * r[1] + bz * r[2]) / Math.max(0.8, inF)));
      lastCatchDirY = Math.max(-1.0, Math.min(1.0, (bx * u[0] + by * u[1] + bz * u[2]) / Math.max(0.8, inF)));
      boom = null;
      catchT = 0.24; stowT = BOOM_STOW;   // then it goes back over the shoulder
      catchSound();
      return;
    }

    // Relative position in camera space
    const toBoomX = boom.x - px, toBoomY = boom.y - py, toBoomZ = boom.z - pz;
    const camFwd = toBoomX * f[0] + toBoomY * f[1] + toBoomZ * f[2];
    const camRight = toBoomX * r[0] + toBoomY * r[1] + toBoomZ * r[2];

    // Compute target velocity vector: primary goal is always homing into the catch hand (ex, ey, ez)
    let dirX = ex / d, dirY = ey / d, dirZ = ez / d;

    // When the player turns away from the throw (camFwd < 2.8m), add a strong forward-flank aerodynamic
    // circulation force that swings the trajectory wide around the player's flank into their forward field of view!
    if (camFwd < 2.8 && d > 1.4) {
      const side = camRight >= 0 ? 1.0 : -1.0;
      const fwdBoost = Math.max(0.0, Math.min(1.0, (2.8 - camFwd) / 2.8));
      dirX += (f[0] * 1.4 + r[0] * (side * 0.85)) * fwdBoost;
      dirY += (f[1] * 1.4 + r[1] * (side * 0.85)) * fwdBoost;
      dirZ += (f[2] * 1.4 + 0.15) * fwdBoost;
      const dirLen = Math.hypot(dirX, dirY, dirZ) || 1.0;
      dirX /= dirLen; dirY /= dirLen; dirZ /= dirLen;
    }

    const retSpd = 23.5;
    const targetVx = dirX * retSpd;
    const targetVy = dirY * retSpd;
    const targetVz = dirZ * retSpd;

    // Aerodynamic steer rate: responsive turning towards the curving attractor
    const steer = Math.min(1.0, dt * (d < 3.2 ? 18.0 : 11.0));
    boom.vx += (targetVx - boom.vx) * steer;
    boom.vy += (targetVy - boom.vy) * steer;
    boom.vz += (targetVz - boom.vz) * steer;

    // Aerodynamic banking: bank angle dynamically reflects centripetal turn force
    const curSpd = Math.hypot(boom.vx, boom.vy) || 1.0;
    const turnCross = (boom.vx * targetVy - boom.vy * targetVx) / (curSpd * retSpd);
    const wantBank = Math.max(-1.25, Math.min(1.25, turnCross * 2.8));
    boom.bank += (wantBank - boom.bank) * Math.min(1.0, dt * 9.0);

    if (boom.t > 5.0) { boom = null; return; }
  }

  boom.x += boom.vx * dt;
  boom.y += boom.vy * dt;
  boom.z += boom.vz * dt;

  if (!boom.back && (worldSolid(boom.x, boom.y, boom.z) || blockAt(boom.x, boom.y, boom.z) || treeHit(boom.x, boom.y, boom.z))) {
    boom.back = true; boom.vx *= -0.3; boom.vy *= -0.3;
    for (let i = 0; i < 4; i++) crumbs.push({ x: boom.x, y: boom.y, z: boom.z, vx: (Math.random() - 0.5) * 4, vy: (Math.random() - 0.5) * 4, vz: Math.random() * 3 + 1, life: 0.25, col: '#8a5a2b', s: 0.06 });
  }

  if (!boom.fire && nearFire(boom.x, boom.y, boom.z, 1.2)) {
    boom.fire = true;
    if (!game.toldFire) { game.toldFire = true; flashMsg('Boomerang on fire: grassland creatures are weak to fire'); }
  }
  if (boom.fire && Math.random() < dt * 45) {
    const spAng = boom.spin + Math.random() * 6.28;
    crumbs.push({ x: boom.x + Math.cos(spAng) * 0.45, y: boom.y + Math.sin(spAng) * 0.45, z: boom.z, vx: Math.cos(spAng) * 2.5, vy: Math.sin(spAng) * 2.5, vz: 1.2 + Math.random() * 1.5, life: 0.35, col: Math.random() < 0.6 ? '#ffb347' : '#ff5511', s: 0.08 });
  }

  for (const c of creatures) {
    if (boom.hits.has(c) || c.dead) continue;
    const r = (c.boss ? 1.1 : c.type === 4 ? 0.6 : 0.55) * c.scale;
    if (Math.hypot(boom.x - c.x, boom.y - c.y, boom.z - (c.z + (c.type >= 5 ? 1.0 : 0.25) * c.scale)) < r + 0.25) {
      boom.hits.add(c);
      hurtCreature(c, (boom.fire && FIRE_WEAK.has(c.type) ? 3 : 1) * boomDmg, boom.fire);
      boom.back = true;
      for (let i = 0; i < 5; i++) crumbs.push({ x: boom.x, y: boom.y, z: boom.z, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: Math.random() * 2 + 1, life: 0.3, col: boom.fire ? '#ff6622' : '#ffffff', s: 0.08 });
    }
  }
  if (Math.hypot(boom.x - snail.x, boom.y - snail.y) < 1.1 && boom.z > snail.z - 0.2 && boom.z < snail.z + 1.4) {
    if (snailStunReady <= 0) {
      snail.stun = 3; snailStunReady = 20;
      flashMsg('Snail stunned');
      stunSound();
    }
    boom.back = true;
  }
}
let msg = '', msgT = 0;
function flashMsg(m, secs) { msg = m; msgT = secs || Math.max(2.2, m.length / 18); }

function project(x, y, z) {                       // world point -> screen, matching the GPU camera
  const cam = camPose(), cp = Math.cos(cam.pitch), f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)], r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], aspect = innerHeight / innerWidth;
  const d = [x - cam.x, y - cam.y, z - cam.z], zc = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (zc < 0.15) return null;
  const nx = (d[0] * r[0] + d[1] * r[1]) / (zc * TANH), ny = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (zc * TANH * aspect);
  return [(nx + 1) / 2 * innerWidth, (1 - ny) / 2 * innerHeight, innerWidth / 2 / TANH / zc];
}
function drawCoreUI() {
  // aerodynamic boomerang motion ribbon trail
  if (boom && boom.trail && boom.trail.length > 1) {
    ctx.save();
    for (let i = 1; i < boom.trail.length; i++) {
      const p0 = project(boom.trail[i - 1].x, boom.trail[i - 1].y, boom.trail[i - 1].z);
      const p1 = project(boom.trail[i].x, boom.trail[i].y, boom.trail[i].z);
      if (!p0 || !p1) continue;
      const frac = i / boom.trail.length;
      const bankGlow = Math.min(0.40, Math.abs(boom.bank || 0) * 0.35);
      const alpha = frac * (boom.fire ? 0.75 : 0.28 + bankGlow);
      ctx.strokeStyle = boom.fire ? `rgba(255, ${Math.floor(130 + frac * 80)}, 30, ${alpha})` : `rgba(215, 230, 248, ${alpha})`;
      ctx.lineWidth = Math.max(1.8, p1[2] * (0.09 + bankGlow * 0.12) * frac);
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
    }
    ctx.restore();
  }
  // grappling rope from crossbow muzzle / wrist spool to anchor
  if (hook && hook.x !== undefined) {
    const a = project(hook.x, hook.y, hook.z);
    let sx, sy;
    if (photo) {
      const h3 = project(...leftHandWorld());
      sx = h3 ? h3[0] : innerWidth * 0.38; sy = h3 ? h3[1] : innerHeight * 0.75;
    } else {
      const hp = handPose();
      const lx = hp.P[0], ly = hp.P[1], lz = hp.P[2];
      const cam = camPose(), cp = Math.cos(cam.pitch);
      const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
      const r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
      const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
      const isHanging = hook.hanging;
      const mx = lx, my = ly + (isHanging ? 0.028 : 0.012), mz = lz + (isHanging ? 0.02 : 0.20);
      const wx = cam.x + r[0] * mx + u[0] * my + f[0] * mz;
      const wy = cam.y + r[1] * mx + u[1] * my + f[1] * mz;
      const wz = cam.z + r[2] * mx + u[2] * my + f[2] * mz;
      const mp = project(wx, wy, wz);
      sx = mp ? mp[0] : innerWidth * 0.35; sy = mp ? mp[1] : innerHeight * 0.72;
    }
    let tx, ty;
    if (a) {
      tx = a[0]; ty = a[1];
    } else {
      // Anchor is behind camera or directly overhead: compute ray direction in camera space
      const cam = camPose(), cp = Math.cos(cam.pitch);
      const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
      const r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
      const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
      const hx = hook.x - cam.x, hy = hook.y - cam.y, hz = hook.z - cam.z;
      const camR = hx * r[0] + hy * r[1] + hz * r[2];
      const camU = hx * u[0] + hy * u[1] + hz * u[2];
      const ang = Math.atan2(-camU, camR);
      const dist = Math.max(innerWidth, innerHeight) * 1.5;
      tx = sx + Math.cos(ang) * dist;
      ty = sy + Math.sin(ang) * dist;
    }
    ctx.strokeStyle = '#b8c4d0'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.strokeStyle = '#5c6470'; ctx.lineWidth = 1.5; ctx.stroke(); // twisted wire cable styling
    if (a) { ctx.fillStyle = '#9aa0a6'; ctx.fillRect(a[0] - 4, a[1] - 4, 8, 8); }
  }
  // in-flight boomerang: 3D banked dual-wing aerofoil, rotor blur disc, ghost blades & fire core
  if (boom) {
    const b = project(boom.x, boom.y, boom.z);
    if (b) {
      const sz = Math.max(7, 0.40 * b[2]);
      ctx.save();
      ctx.translate(b[0], b[1]);

      // 3D Banking tilt & foreshortening
      const bank = boom.bank || 0.4;
      ctx.rotate(bank);
      const squish = Math.max(0.40, Math.cos(bank));
      ctx.scale(1.0, squish);

      // 1. Semi-transparent spinning propeller rotor blur disc
      const disc = ctx.createRadialGradient(0, 0, sz * 0.15, 0, 0, sz * 1.15);
      if (boom.fire) {
        disc.addColorStop(0.0, 'rgba(255, 200, 60, 0.55)');
        disc.addColorStop(0.5, 'rgba(255, 90, 20, 0.28)');
        disc.addColorStop(1.0, 'rgba(255, 40, 0, 0.0)');
      } else {
        disc.addColorStop(0.0, 'rgba(215, 175, 120, 0.25)');
        disc.addColorStop(0.6, 'rgba(175, 130, 80, 0.12)');
        disc.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      }
      ctx.fillStyle = disc;
      ctx.beginPath(); ctx.arc(0, 0, sz * 1.15, 0, Math.PI * 2); ctx.fill();

      // 2. Dual-wing aerofoil drawing helper
      const drawWings = (alpha, isGhost) => {
        ctx.save();
        if (isGhost) ctx.globalAlpha = alpha;
        const wThick = Math.max(2.5, sz * 0.20);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.lineWidth = wThick;

        const woodGrad = ctx.createLinearGradient(-sz, -sz * 0.4, sz, -sz * 0.4);
        if (boom.fire) {
          woodGrad.addColorStop(0.0, '#ff9933');
          woodGrad.addColorStop(0.5, '#cc4411');
          woodGrad.addColorStop(1.0, '#ff9933');
        } else {
          woodGrad.addColorStop(0.0, '#5a3518');
          woodGrad.addColorStop(0.3, '#a66d3b');
          woodGrad.addColorStop(0.5, '#4a2a12');
          woodGrad.addColorStop(0.7, '#a66d3b');
          woodGrad.addColorStop(1.0, '#5a3518');
        }
        ctx.strokeStyle = woodGrad;

        ctx.beginPath();
        ctx.moveTo(-sz * 0.95, -sz * 0.38);
        ctx.quadraticCurveTo(-sz * 0.35, sz * 0.05, 0, sz * 0.32);
        ctx.quadraticCurveTo(sz * 0.35, sz * 0.05, sz * 0.95, -sz * 0.38);
        ctx.stroke();

        if (!isGhost) {
          ctx.lineWidth = Math.max(1.0, wThick * 0.28);
          ctx.strokeStyle = boom.fire ? '#ffe082' : '#f5c882';
          ctx.beginPath();
          ctx.moveTo(-sz * 0.92, -sz * 0.38);
          ctx.quadraticCurveTo(-sz * 0.35, sz * 0.08, 0, sz * 0.35);
          ctx.quadraticCurveTo(sz * 0.35, sz * 0.08, sz * 0.92, -sz * 0.38);
          ctx.stroke();

          // Leather elbow grip wrap
          ctx.lineWidth = wThick * 1.25;
          ctx.strokeStyle = '#2b1a0e';
          ctx.beginPath();
          ctx.moveTo(-sz * 0.12, sz * 0.26);
          ctx.lineTo(sz * 0.12, sz * 0.26);
          ctx.stroke();

          // Bronze center rivet stud
          ctx.fillStyle = '#e5a83b';
          ctx.beginPath();
          ctx.arc(0, sz * 0.26, Math.max(1.5, sz * 0.08), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };

      // Ghost blades (persistence of vision motion blur)
      ctx.save(); ctx.rotate(boom.spin - 0.55); drawWings(0.12, true); ctx.restore();
      ctx.save(); ctx.rotate(boom.spin - 0.28); drawWings(0.24, true); ctx.restore();

      // Main blade
      ctx.save(); ctx.rotate(boom.spin); drawWings(1.0, false); ctx.restore();

      // Fire aura
      if (boom.fire) {
        ctx.fillStyle = 'rgba(255, 170, 40, 0.4)';
        ctx.beginPath(); ctx.arc(0, 0, sz * 0.65, 0, Math.PI * 2); ctx.fill();
      }

      ctx.restore();
    }
  }
  // injuries + healing hint, bottom left above the help line
  const lines = [];
  if (injury.leg > 0.01) lines.push(`sprained leg ${Math.round(injury.leg * 100)}%${injury.leg >= 0.3 ? ' (no sprint)' : ''}`);
  if (injury.poison > 0.01) lines.push(`poisoned ${Math.round(injury.poison * 100)}% (wobbly)`);
  if (injury.burn > 0.01) lines.push(`burned ${Math.round(injury.burn * 100)}%`);
  if (injury.frost > 0.01) lines.push(`frostbite ${Math.round(injury.frost * 100)}% (slow turning)`);
  if (injury.arm > 0.01) lines.push(`${armBroken() ? 'broken' : 'bruised'} arm ${Math.round(injury.arm * 100)}%${armBroken() ? ' (no hook or boomerang)' : ''}`);
  ctx.font = FONT(); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  if (lines.length) {
    if (injury.leg + injury.arm + injury.poison + injury.burn + injury.frost > 0.01) lines.push(player.stillFor > HEAL_DELAY ? 'healing...' : 'stand still to heal');
    if (zone === 'ice' && injury.frost > 0.01 && !warmHere()) lines.push(inventory['fur coat'] ? 'frostbite only thaws by a fire' : 'freezing: get to a fire, or make a fur coat (3 fur, C at the hearth)');
    lines.forEach((t, i) => { const y = innerHeight - chh * (lines.length - i + 2) - 70; const w = ctx.measureText(t).width;
      ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(10, y - 2, w + 12, chh + 4); ctx.fillStyle = /heal/.test(t) ? '#7dff9a' : /chitin/.test(t) ? '#ffe2a8' : '#ff8a7a'; ctx.fillText(t, 16, y); });
  }
  if (climb || stamina < STAMINA - 0.05) {           // grip stamina while climbing
    const w = 200, x = innerWidth / 2 - w / 2, y = innerHeight / 2 + 64;
    ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(x - 3, y - 3, w + 6, 12); ctx.fillStyle = stamina > 3 ? '#ffd27a' : '#ff7a6a'; ctx.fillRect(x, y, w * stamina / STAMINA, 6);
  }
  if (swimming) {                                   // swimming controls, since they're easy to forget
    ctx.font = FONT(); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; const t = 'Space: swim up    Ctrl or Z: dive';
    const w = ctx.measureText(t).width; ctx.fillStyle = 'rgba(5,7,10,0.55)'; ctx.fillRect(innerWidth / 2 - w / 2 - 8, innerHeight / 2 + 80, w + 16, chh + 6); ctx.fillStyle = '#9fd8ff'; ctx.fillText(t, innerWidth / 2, innerHeight / 2 + 83); ctx.textAlign = 'left';
  }
  if (breath < BREATH - 0.05) {                     // breath meter while diving
    const w = 200, x = innerWidth / 2 - w / 2, y = innerHeight / 2 + 50;
    ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(x - 3, y - 3, w + 6, 12); ctx.fillStyle = breath > 5 ? '#7fd4ff' : '#ff7a6a'; ctx.fillRect(x, y, w * breath / BREATH, 6);
  }
  if (injury.burn > 0.05) {                       // burns: a hot red vignette
    const g = ctx.createRadialGradient(innerWidth / 2, innerHeight / 2, innerHeight * 0.3, innerWidth / 2, innerHeight / 2, innerHeight * 0.8);
    g.addColorStop(0, 'rgba(255,60,0,0)'); g.addColorStop(1, `rgba(255,60,0,${injury.burn * 0.45})`); ctx.fillStyle = g; ctx.fillRect(0, 0, innerWidth, innerHeight);
  }
  if (injury.frost > 0.05) { ctx.fillStyle = `rgba(200,230,255,${injury.frost * 0.18})`; ctx.fillRect(0, 0, innerWidth, innerHeight); }
  if (hurtFlash > 0) { ctx.fillStyle = `rgba(200,30,20,${hurtFlash * 0.4})`; ctx.fillRect(0, 0, innerWidth, innerHeight); }
  if (faint) {                                     // fade to black, hold, fade back in
    const e = FAINT_TIME - faint.t, a = Math.min(1, e / 1.0, faint.t / 1.5) * 0.97;
    ctx.fillStyle = `rgba(0,0,0,${a})`; ctx.fillRect(0, 0, innerWidth, innerHeight);
    ctx.font = FONT(); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = `rgba(200,200,210,${a * 0.8})`;
    ctx.fillText('unconscious...', innerWidth / 2, innerHeight / 2 - 10); ctx.textAlign = 'left';
  }
  if (teleportFlash > 0) { ctx.fillStyle = `rgba(160,200,255,${teleportFlash * 0.12})`; ctx.fillRect(0, 0, innerWidth, innerHeight); }
  if (msgT > 0) { ctx.textAlign = 'center'; const w = ctx.measureText(msg).width; ctx.fillStyle = 'rgba(5,7,10,0.65)'; ctx.fillRect(innerWidth / 2 - w / 2 - 10, innerHeight * 0.62, w + 20, chh + 8); ctx.fillStyle = '#ffffff'; ctx.fillText(msg, innerWidth / 2, innerHeight * 0.62 + 4); ctx.textAlign = 'left'; }
  // crosshair
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(innerWidth / 2 - 1, innerHeight / 2 - 7, 2, 14); ctx.fillRect(innerWidth / 2 - 7, innerHeight / 2 - 1, 14, 2);
}
addEventListener('keydown', e => {
  if (game.state === 'dead') return;
  if (e.code === 'KeyF') { if (hook) { hook = null; vz = 0; } else fireHook(); }
  if (e.code === 'KeyQ') throwBoomerang();
  if (e.code === 'Space' && hook && !hook.mantle) { if (!ropeVault()) { hook = null; vz = 7.5; } }   // jump off: enough to clear a ledge right above
});
