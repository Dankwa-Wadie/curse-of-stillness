"use strict";
// The snail and its pathfinding.

// --- the snail -------------------------------------------------------------------
// You are immortal, except for the snail. It always crawls straight at you, never stops,
// climbs anything (walls, cliffs, glass) and eats through other blocks. If it touches you, you die.
const SNAIL_SPEED = 0.35, SNAIL_SPAWN = 60, SNAIL_SCALE = 1.4, SNAIL_TOUCH = 0.7 * 1.4;
const EAT_TIME = [0, 12, 3, 0, 8, 2, 1.5, 7, 4, 6];   // seconds per block id; 0 = can't eat (glass: it climbs instead)
let snail = null;
const game = { state: 'intro', time: 0, best: 0 };
try { game.best = +localStorage.getItem('asciiGate.best') || 0; } catch (e) {}
function blockAt(x, y, z) { const c = voxCell(x, y, z); return c ? voxGet(...c) : 0; }
function snailTerrain(x, y, z) {                    // what the snail crawls on, ignoring blocks
  const ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= N || iy >= N) return 0;
  const i = iy * N + ix, k = kind[i];
  if (k === 1) return onNestEarth(i) ? nestTopAt(x, y, sH[i]) : sH[i];
  if (k === 2) return z >= gRoof[i] - 0.5 ? gRoof[i] : gFloor[i];
  if (zone === 'sky' && upLo[i] > 0) return z >= upLo[i] ? upHi[i] : bilerp(x, y);
  if (upLo[i] > 0 && upHi[i] > upLo[i] && upHi[i] < 1e3 && z >= upLo[i]) return onNestEarth(i) ? nestTopAt(x, y, upHi[i]) : upHi[i];   // on top of a tunnel roof
  return bilerp(x, y);                               // it crawls along river beds too
}
function snailGround(x, y, z) {                     // highest support at or just below its belly
  let g = snailTerrain(x, y, z);
  const c = voxCell(x, y, 0);
  if (c) for (let k = 0; k < VZ; k++) { const top = VOX_Z + k + 1; if (top > z + 0.35) break; if (voxGet(c[0], c[1], k)) g = Math.max(g, top); }
  return g;
}
// --- snail pathfinding ---------------------------------------------------------------
// A* over map cells, where cost is crawl time measured in cells: flat ground 1 per cell (1.41 diagonal),
// climbing costs the height gained, going down is nearly free, and blocks in the way cost their eating
// time or the climb over them, whichever is quicker (glass can only be climbed).
const PATH_PAD = 24, PATH_MAX = 110, REPATH_EVERY = 1.0;
function blockChoice(x, y, g) {             // blocks at body height in this column: eat through, or climb over?
  const c = voxCell(x, y, 0);
  if (!c) return null;
  let eat = 0, any = false, top = g;
  for (const zz of [g + 0.3, g + 0.85]) {
    const k = Math.floor(zz) - VOX_Z;
    if (k < 0 || k >= VZ) continue;
    const v = voxGet(c[0], c[1], k);
    if (!v) continue;
    if (any && Math.floor(g + 0.3) === Math.floor(g + 0.85)) break;   // same block counted once
    any = true; eat += EAT_TIME[v] ? EAT_TIME[v] : Infinity;
  }
  if (!any) return null;
  let k = Math.floor(g + 0.3) - VOX_Z; while (k < VZ && (voxGet(c[0], c[1], k) || k < Math.floor(g + 0.85) - VOX_Z)) k++;
  top = VOX_Z + k;
  const eatCost = eat * SNAIL_SPEED, climbCost = (top - g) * 1.2;
  return { climb: climbCost < eatCost, top, cost: Math.min(eatCost, climbCost) };
}
let pathH, pathX, pathG, pathPar, pathClosed, pathW = 0;
function cellInfo(ix, iy, out) {            // crawl height of a cell and the extra cost of entering it
  const x = ix + 0.5, y = iy + 0.5;
  const g = snailTerrain(x, y, zone === 'sky' ? 1e9 : -1e9);   // gate cells: the floor, under the arch; sky: the island top
  const ch = blockChoice(x, y, g);
  out[0] = ch ? (ch.climb ? ch.top : g) : g; out[1] = ch ? (ch.climb ? 0 : ch.cost) : 0;
}
function findPath(sx, sy, gx, gy) {
  const d = Math.hypot(gx - sx, gy - sy);
  if (d > PATH_MAX) { gx = sx + (gx - sx) / d * PATH_MAX; gy = sy + (gy - sy) / d * PATH_MAX; }   // far away: head that way first
  const x0 = Math.max(1, Math.floor(Math.min(sx, gx)) - PATH_PAD), y0 = Math.max(1, Math.floor(Math.min(sy, gy)) - PATH_PAD);
  const x1 = Math.min(N - 2, Math.floor(Math.max(sx, gx)) + PATH_PAD), y1 = Math.min(N - 2, Math.floor(Math.max(sy, gy)) + PATH_PAD);
  const W = x1 - x0 + 1, H = y1 - y0 + 1, n = W * H;
  if (n > pathW) { pathW = n; pathH = new Float32Array(n * 2); pathG = new Float32Array(n); pathPar = new Int32Array(n); pathClosed = new Uint8Array(n); }
  pathH.fill(NaN, 0, n * 2); pathG.fill(Infinity, 0, n); pathClosed.fill(0, 0, n);
  const info = [0, 0];
  const H_ = i => { if (pathH[i * 2] !== pathH[i * 2]) { cellInfo(x0 + i % W, y0 + (i / W | 0), info); pathH[i * 2] = info[0]; pathH[i * 2 + 1] = info[1]; } return pathH[i * 2]; };
  const si = (Math.floor(sy) - y0) * W + (Math.floor(sx) - x0), gi = (Math.floor(gy) - y0) * W + (Math.floor(gx) - x0);
  const gcx = Math.floor(gx) - x0, gcy = Math.floor(gy) - y0;
  // binary heap of [f, index]
  const heapF = [], heapI = [];
  const push = (f, i) => { let k = heapF.length; heapF.push(f); heapI.push(i); while (k > 0) { const p = (k - 1) >> 1; if (heapF[p] <= f) break; heapF[k] = heapF[p]; heapI[k] = heapI[p]; k = p; } heapF[k] = f; heapI[k] = i; };
  const pop = () => { const i = heapI[0], lf = heapF.pop(), li = heapI.pop(); if (heapF.length) { let k = 0; const L = heapF.length; for (;;) { let c = 2 * k + 1; if (c >= L) break; if (c + 1 < L && heapF[c + 1] < heapF[c]) c++; if (heapF[c] >= lf) break; heapF[k] = heapF[c]; heapI[k] = heapI[c]; k = c; } heapF[k] = lf; heapI[k] = li; } return i; };
  pathG[si] = 0; pathPar[si] = -1; H_(si); push(0, si);
  let best = si, bestH = Infinity, iters = 0;
  while (heapF.length && iters++ < 60000) {
    const i = pop();
    if (pathClosed[i]) continue; pathClosed[i] = 1;
    const cx = i % W, cy = i / W | 0, hr = Math.hypot(cx - gcx, cy - gcy);
    if (hr < bestH) { bestH = hr; best = i; }
    if (i === gi) break;
    const hi = pathH[i * 2];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx; if (pathClosed[j]) continue;
      const hj = H_(j), extra = pathH[j * 2 + 1];
      if (extra === Infinity) continue;
      const step = (dx && dy ? 1.414 : 1) + Math.max(0, hj - hi) + 0.15 * Math.max(0, hi - hj) + extra;
      const ng = pathG[i] + step;
      if (ng < pathG[j]) { pathG[j] = ng; pathPar[j] = i; push(ng + Math.hypot(nx - gcx, ny - gcy), j); }
    }
  }
  const pts = [];
  for (let i = best; i !== -1 && i !== si; i = pathPar[i]) pts.push([x0 + i % W + 0.5, y0 + (i / W | 0) + 0.5]);
  return pts.reverse();
}
function snailTarget() {                    // the point the snail is crawling toward right now
  const dPlayer = Math.hypot(px - snail.x, py - snail.y);
  if (dPlayer < 2.5) return [px, py];
  if (!snail.path || snail.repath <= 0 || Math.hypot(px - snail.goal[0], py - snail.goal[1]) > 3) {
    snail.path = findPath(snail.x, snail.y, px, py); snail.goal = [px, py]; snail.repath = REPATH_EVERY; snail.wp = 0;
  }
  // skip waypoints already reached, then aim a couple of cells ahead so it doesn't zigzag cell to cell
  while (snail.wp < snail.path.length - 1 && Math.hypot(snail.path[snail.wp][0] - snail.x, snail.path[snail.wp][1] - snail.y) < 0.7) snail.wp++;
  if (!snail.path.length) return [px, py];
  return snail.path[Math.min(snail.path.length - 1, snail.wp + (snail.climbing || snail.eatCell ? 0 : 1))];
}

function markTrail(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  if (!GLR || ix < 0 || iy < 0 || ix >= N || iy >= N || (snail.lastCell === iy * N + ix)) return;
  snail.lastCell = iy * N + ix; trailCPU[iy * N + ix] = 1;
  gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tTrail);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, ix, iy, 1, 1, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
}
function clearTrail() {
  if (!GLR) return;
  gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tTrail);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(N * N));
}
function spawnSnail() {
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2;
    const x = Math.min(N - 8, Math.max(8, px + Math.cos(a) * SNAIL_SPAWN)), y = Math.min(N - 8, Math.max(8, py + Math.sin(a) * SNAIL_SPAWN));
    const z = snailTerrain(x, y, 999);
    if (z < WATER && tries < 39) continue;          // prefer starting on dry land
    snail = { x, y, z, heading: a + Math.PI, eat: 0, lastCell: -1, climbing: false, pitch: 0, wallDist: 0, eatCell: null, eatProgress: 0, mouth: [x, y, z] };
    return;
  }
}
function updateSnail(dt) {
  if (snail.stun > 0) { snail.stun -= dt; return; }       // knocked out by the boomerang
  snail.repath = (snail.repath || 0) - dt;
  const tgt = snailTarget();
  const dx = tgt[0] - snail.x, dy = tgt[1] - snail.y, dist = Math.hypot(dx, dy);
  if (dist < 0.05) return;
  // turn smoothly toward you
  let dh = Math.atan2(dy, dx) - snail.heading; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI;
  snail.heading += Math.max(-1.5 * dt, Math.min(1.5 * dt, dh));
  const ux = dx / dist, uy = dy / dist, step = SNAIL_SPEED * dt * snailZoneSpeed();
  if (zone === 'desert') {                          // it burrows through the sand when it's not right on top of you
    const far = Math.hypot(px - snail.x, py - snail.y) > 12;
    if (snail.burrowed && !far) { for (let k = 0; k < 20; k++) crumbs.push({ x: snail.x, y: snail.y, z: snail.z + .3, vx: (Math.random() - .5) * 4, vy: (Math.random() - .5) * 4, vz: 2 + Math.random() * 3, life: 1, col: '#d8b878', s: .08 }); flashMsg('The sand erupts: the snail surfaces'); }
    snail.burrowed = far;
  } else snail.burrowed = false;
  const hx = Math.cos(snail.heading), hy = Math.sin(snail.heading);
  snail.mouth = [snail.x + hx * 0.8 * SNAIL_SCALE, snail.y + hy * 0.8 * SNAIL_SCALE, snail.z + 0.35 * SNAIL_SCALE];
  // tilt with the ground under it; nose up while climbing
  const L = 0.6 * SNAIL_SCALE;
  const slope = (snailTerrain(snail.x + hx * L, snail.y + hy * L, snail.z) - snailTerrain(snail.x - hx * L, snail.y - hy * L, snail.z)) / (2 * L);
  const wantPitch = snail.climbing ? Math.PI / 2 : Math.max(-0.6, Math.min(0.6, Math.atan(slope)));
  snail.pitch += (wantPitch - snail.pitch) * Math.min(1, dt * 4);
  if (snail.climbing) {                       // how far ahead the wall face is, so the body can lie flat against it
    let w = 0;
    while (w < 1.2 * SNAIL_SCALE && !blockAt(snail.x + hx * w, snail.y + hy * w, snail.z + 0.05) &&
           snailGround(snail.x + hx * w, snail.y + hy * w, snail.z) <= snail.z + 0.05) w += 0.04;
    snail.wallDist = w;
  }
  // a block in the way at body height: eat it, or climb it if it's glass
  const reach = 0.65 * SNAIL_SCALE, ax = snail.x + ux * reach, ay = snail.y + uy * reach;
  let bz = snail.z + 0.3, ahead = snail.burrowed ? 0 : blockAt(ax, ay, bz);
  if (!ahead) { bz = snail.z + 0.85; ahead = blockAt(ax, ay, bz); }   // also at head height: it can't squeeze under
  if (ahead) {
    const choice = blockChoice(ax, ay, snail.climbing ? snail.z : snailTerrain(ax, ay, snail.z));
    if (EAT_TIME[ahead] && !(choice && choice.climb)) {
      const cell = voxCell(ax, ay, bz);
      snail.eat += dt; snail.climbing = false; snail.eatCell = cell; const eatT = eatTime(ahead, ax, ay); snail.eatProgress = Math.min(1, snail.eat / eatT);
      snail.mouth = [ax, ay, bz];
      spawnCrumbs(dt, ahead, ax, ay, bz);
      if (snail.eat >= eatT) { setBlock(cell, 0); snail.eat = 0; snail.eatCell = null; snail.eatProgress = 0; }
    } else { snail.z += step; snail.climbing = true; snail.eatCell = null; snail.eatProgress = 0; }
    return;
  }
  snail.eat = 0; snail.eatCell = null; snail.eatProgress = 0;
  const nx = snail.x + ux * step, ny = snail.y + uy * step;
  const g = Math.max(snailGround(nx, ny, snail.z), snailGround(nx + ux * 0.65 * SNAIL_SCALE, ny + uy * 0.65 * SNAIL_SCALE, snail.z));   // footing under its front half too
  if (g > snail.z + 0.3) { snail.z = Math.min(g, snail.z + step); snail.climbing = true; return; }   // a wall or cliff: crawl up it
  snail.climbing = false;
  snail.x = nx; snail.y = ny;
  snail.z = g < snail.z ? Math.max(g, snail.z - 6 * dt) : g;
  markTrail(snail.x, snail.y);
}
// crumbs flicked off the block while it gnaws, drawn as small squares on the HUD layer
const crumbs = [];
function spawnCrumbs(dt, id, x, y, z) {
  let n = dt * 30;
  while (n > 0 && crumbs.length < 160) {
    if (n < 1 && Math.random() > n) break;
    n--;
    const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.2;
    crumbs.push({ x: x + (Math.random() - 0.5) * 0.3, y: y + (Math.random() - 0.5) * 0.3, z, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 1 + Math.random() * 2,
                  life: 0.6 + Math.random() * 0.6, col: BLOCK_SWATCH[id], s: 0.03 + Math.random() * 0.04 });
  }
}
function updateCrumbs(dt) {
  for (let i = crumbs.length - 1; i >= 0; i--) {
    const c = crumbs[i];
    c.vz -= 12 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.life -= dt;
    const g = snailGround(c.x, c.y, c.z + 0.1);
    if (c.z < g) { c.z = g; c.vz *= -0.25; c.vx *= 0.5; c.vy *= 0.5; }
    if (c.life <= 0) crumbs.splice(i, 1);
  }
}
function drawCrumbs() {
  if (!crumbs.length) return;
  const cp = Math.cos(pitch), f = [Math.cos(yaw) * cp, Math.sin(yaw) * cp, Math.sin(pitch)], r = [-Math.sin(yaw), Math.cos(yaw), 0];
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], aspect = innerHeight / innerWidth;
  for (const c of crumbs) {
    const q = project(c.x, c.y, c.z); if (!q) continue;
    const sx = q[0], sy = q[1], sz = Math.max(1.5, c.s * q[2]);
    ctx.globalAlpha = Math.min(1, c.life * 3); ctx.fillStyle = c.col; ctx.fillRect(sx - sz / 2, sy - sz / 2, sz, sz);
  }
  ctx.globalAlpha = 1;
}
let nextCrunch = 0;
function crunchTick(dist) {
  if (!AC || !snail.eatCell || dist > 30 || game.state !== 'run') return;
  const now = AC.currentTime; if (now < nextCrunch) return;
  nextCrunch = now + 0.12 + Math.random() * 0.12;
  const n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(), v = 0.22 * (1 - dist / 30);
  n.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 1800 + Math.random() * 1800; f.Q.value = 1.5;
  g.gain.setValueAtTime(v, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
  n.connect(f).connect(g).connect(AC.destination); n.start(now); n.stop(now + 0.07);
}
function clearBuilds() {                     // death wipes every placed block; the castle and terrain aren't blocks, so they stay
  voxClear();
  if (GLR) voxUploadAll();
  crumbs.length = 0; target = null; grassVox = null;
}
function eatTime(id, x, y) {                     // allied ants reinforce blocks near the town
  let t = EAT_TIME[id];
  if (allies.has('ant') && hearthOn() && Math.hypot(x - HEARTH.x, y - HEARTH.y) < 40) t *= 2;
  if (typeof zone !== 'undefined' && zone === 'under') t *= 0.5;          // underground the snail tunnels: eats twice as fast
  return t;
}
function snailTouches() {
  return Math.hypot(px - snail.x, py - snail.y) < SNAIL_TOUCH + 0.25 && fz < snail.z + 0.95 && fz + HEIGHT > snail.z;
}
