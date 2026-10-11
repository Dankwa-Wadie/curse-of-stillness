"use strict";
// Screen buffers, player movement, building (aim, place, break).

// --- screen buffers ---------------------------------------------------------
const cv = document.getElementById('c'), ctx = cv.getContext('2d', { alpha: useGL });   // HUD layer over the GL canvas
let FS = 12, cw, chh, cols, rows, och, oR, oG, oB, fineReady = false;
const FONT = () => FS + 'px "Cascadia Mono", Consolas, Menlo, monospace';
function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = FONT(); cw = Math.ceil(ctx.measureText('M').width); chh = Math.ceil(FS * 1.2);  // whole pixels: no seams between cells
  cols = Math.floor(innerWidth / cw); rows = Math.floor(innerHeight / chh);
  const n = cols * rows;
  och = new Uint8Array(n); oR = new Uint8ClampedArray(n); oG = new Uint8ClampedArray(n); oB = new Uint8ClampedArray(n);
  if (fineReady) allocFine();
}
addEventListener('resize', resize); resize();

const CHS = []; for (let i = 0; i < 128; i++) CHS.push(String.fromCharCode(i));
const R = s => Array.from(s, c => c.charCodeAt(0));
const GRASS = R(".,:;+*%#"), ROCK = R(".:-=+*#%@"), SAND = R(".,:-=+"), DIRT = R(".,:-=+*"),
      FLAG = R("-=+#"), BRICK = R("=+#H%"), BARK = R(":!|I"), NEEDLE = R(".^*AM#"), LEAF = R(".o*&%@"), CODE = s => s.charCodeAt(0);
const C_US = CODE('_'), C_BAR = CODE('|'), C_DOT = CODE('.'), C_PLUS = CODE('+'), C_EQ = CODE('='),
      C_TIL = CODE('~'), C_DASH = CODE('-'), C_COL = CODE(':'), C_SP = 32;
const pick = (ramp, b) => ramp[b <= 0 ? 0 : b >= 1 ? ramp.length - 1 : (b * ramp.length) | 0];
const frac = v => v - Math.floor(v);
const FOG = [150, 178, 222], FOG_START = 45;   // blue haze, only past FOG_START

// --- player ------------------------------------------------------------------
let px = C + 0.5, py = C + 45, fz = 0, vz = 0, yaw = -Math.PI / 2, pitch = 0.05, grounded = false, standOn = '';
let pz = 0, T = 0;
let SG = 0, SC = 0, standKind = 0;  // surfaceAt outputs: ground height, ceiling
// The fork where a climbable trunk ends: thick limbs splay out there and you can stand on it, head above the leaves.
function perchZ(b) { const t = tType[b]; return t === 4 ? tG[b] + tH[b] * 0.9 : t === 1 || t === 2 ? tG[b] + tH[b] * 0.85 : 0; }
// The watchtower (see TOWER in core.js): every step under your feet is ground and every step above is a ceiling; the
// lookout floor on top is ground too, except over the stair's opening; its railing and the central pillar are walls.
function towerStairs(x, y, feet) {
  const dx = x - TOWER.x, dy = y - TOWER.y, r = Math.hypot(dx, dy);
  if (r < STAIR_R0) { SG = feet >= TOWER.floor - STEP ? TOWER.floor : 1e9; return; }   // the newel post: a wall beside the stair, flush with the lookout floor on top
  const solidAt = (h, thick) => {                    // a slab with its top at h
    if (h <= feet + STEP) SG = Math.max(SG, h); else if (h - thick > feet) SC = Math.min(SC, h - thick); else SG = Math.max(SG, h);
  };
  const f = stairTurn(x, y), s = Math.floor(f * 16);
  for (let i = s; i < STAIR_STEPS; i += 16) solidAt(TOWER.base + (i + 1) * STAIR_RISE, 0.22);
  if (!inStairOpening(x, y)) solidAt(TOWER.floor, STAIR_SLAB);
  {                                                  // the railing along the opening's open edge, 0.95 m tall, standing on the floor
    const a = STAIR_START + STAIR_OPEN_F0 * 2 * Math.PI, along = dx * Math.cos(a) + dy * Math.sin(a), perp = -dx * Math.sin(a) + dy * Math.cos(a);
    // on the floor's side of the edge only (perp < 0), so it never hangs over the stairwell and steals headroom from the stair
    if (along > STAIR_R0 - 0.1 && perp > -0.35 && perp <= 0) {    // wide enough that a running step can't cross it
      if (feet > TOWER.floor - 0.5) SG = 1e9;          // up on the lookout: a wall, not something to climb onto
      else SC = Math.min(SC, TOWER.floor - STAIR_SLAB);   // below: just the floor's underside, like the rest of the floor
    }
  }
}
function surfaceAt(x, y, feet) {
  const ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 1 || iy < 1 || ix >= N - 1 || iy >= N - 1) { SG = 1e9; SC = 1e9; return; }
  const i = iy * N + ix, k = kind[i];
  SC = 1e9; standKind = k;
  if (k === 1) SG = onNestEarth(i) ? nestTopAt(x, y, sH[i]) : sH[i];
  else if (k === 2) {
    if (feet >= gRoof[i] - STEP) { SG = gRoof[i]; standKind = 3; }
    else { SG = gFloor[i]; SC = archUnder(gates[gid[i]], x, y); }
  } else {
    SG = bilerp(x, y);
    const ul = upLo[i], uh = upHi[i];
    if (zone === 'sky' && ul > 0) { if (feet >= ul + 0.5) SG = uh; else SC = ul; }      // on a floating island, or under one
    else if (uh > ul && ul > 0) { if (feet < ul) SC = Math.min(SC, ul); else SG = Math.max(SG, onNestEarth(i) ? nestTopAt(x, y, uh) : uh); }   // cave ceiling / chamber roof
    if (TOWER.on && Math.abs(x - TOWER.x) <= 2.5 && Math.abs(y - TOWER.y) <= 2.5) towerStairs(x, y, feet);
    if (zone === 'ice' && SG < WATER && iceDmg[i] < 255) SG = WATER;   // frozen water is walkable, until it breaks
    else if (SG < WATER - 1.2 && zone === 'volcano') SG = 1e9;   // lava blocks; water you can swim in
    const b = (iy / TB | 0) * TN + (ix / TB | 0), t = tType[b];
    if (t) {
      const r = Math.hypot(x - tX[b], y - tY[b]), pz0 = perchZ(b);
      if (pz0 && feet >= pz0 - 0.35 && feet <= pz0 + 2.5 && r < (t === 4 ? 1.3 : 0.8)) { SG = Math.max(SG, pz0); standKind = 5; }   // on the fork (ground searches from the sky skip it)
      else if (t === 3 && r < tR[b]) SG = Math.max(SG, tG[b] + tH[b]);       // bushes: something to hop onto
      else if (t !== 3 && r < (t === 4 ? 1.0 : 0.45)) SG = 1e9;           // trunks (and buttress roots) block
      else if (t === 2 && r < tR[b] && feet < tG[b] + tH[b] * 0.45) SC = tG[b] + tH[b] * 0.45;
      if (t !== 3 && r < 0.45 && standKind !== 5) standKind = 0;
    }
  }
  // building blocks in this column: tops within a step are ground, anything taller is a ceiling or a wall
  const ch = voxChunks.get(voxKey(ix, iy));
  if (ch && ch.count) for (let z = 0; z < VZ; z++) {
    if (!ch.data[voxOff(ix, iy, z)]) continue;
    const bot = VOX_Z + z, top = bot + 1;
    if (top <= feet + STEP) { if (top > SG) { SG = top; standKind = 4; } }
    else if (bot < SC) SC = bot;
  }
}
let swimming = false, breath = 20;
const BREATH = 20;
function canSwimHere(x, y) {                       // deep enough water to swim (lava and frozen lakes don't count)
  if (zone === 'volcano') return false;
  if (zone === 'ice' && iceDmg[Math.floor(y) * N + Math.floor(x)] < 255) return false;   // only where the ice has broken
  const ix = Math.floor(x), iy = Math.floor(y); if (ix < 0 || iy < 0 || ix >= N || iy >= N) return false;
  const i = iy * N + ix; if (kind[i] !== 0) return false;
  return bilerp(x, y) < WATER - 0.6;
}
const underwater = () => swimming && fz + EYE < WATER;
function canStand(x, y) {
  surfaceAt(x, y, fz);
  return SG - fz <= (swimming ? 1.9 : STEP) && SC - Math.max(SG, fz) >= HEIGHT;   // swimmers can haul out onto a bank
}
surfaceAt(px, py, 99); fz = SG;

// --- building: aim, place, break --------------------------------------------------
const REACH = 7;
// B cycles how the build marker shows: 0 a see-through block where it goes, 1 just its edges, 2 nothing. Remembered between visits.
const MARKER_MODES = ['full', 'outline', 'off'];
let markerMode = 0;
try { markerMode = Math.max(0, MARKER_MODES.indexOf(localStorage.getItem('asciiGate.marker'))); } catch (e) {}
addEventListener('keydown', e => {
  if (e.code !== 'KeyB' || e.repeat) return;
  markerMode = (markerMode + 1) % MARKER_MODES.length;
  try { localStorage.setItem('asciiGate.marker', MARKER_MODES[markerMode]); } catch (e) {}
  flashMsg(`Block marker: ${MARKER_MODES[markerMode]}`);
});
let target = null;      // { box: world min corner to outline, hitBlock, sel: [x,y,z] block hit, place: [x,y,z] empty cell }
function worldSolid(x, y, z) {                    // terrain and structures, for aiming (trees ignored)
  const ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= N || iy >= N) return z < WATER;
  const i = iy * N + ix, k = kind[i];
  if (k === 1) return z < sH[i];
  if (k === 2) return z < gFloor[i] || (z < gRoof[i] && z > archUnder(gates[gid[i]], x, y));
  const ul = upLo[i], uh = upHi[i];
  if (zone === 'sky' && ul > 0) return (z < uh && z > ul) || z < Math.max(bilerp(x, y), WATER);
  if (uh > ul && ul > 0 && z > ul && z < uh) return true;
  return z < Math.max(bilerp(x, y), WATER);
}
// What you're aiming at, and where a block would go:
//   target = { sel: block cell you'd break (or null), place: cell a block would go in (or null),
//              ok: can it go there, why: reason it can't, hitBlock }
// On a block: the cell beside the face you're looking at. On the ground: sitting on the surface where you aim
// (a block on a slope sinks into it a little rather than floating). On a wall or cliff: in front of the face.
function pickTarget() {
  const cp = Math.cos(pitch), dx = Math.cos(yaw) * cp, dy = Math.sin(yaw) * cp, dz = Math.sin(pitch), D = [dx, dy, dz], O = [px, py, pz];
  target = null;
  // blocks: walk the aim cell by cell (exact, so it can't slip past the corner of one), find the first and the face it enters
  let bT = REACH, bCell = null, bAxis = 0;
  {
    const c = [Math.floor(px), Math.floor(py), Math.floor(pz)], st = D.map(d => d > 0 ? 1 : -1), tMax = [0, 0, 0], tD = [0, 0, 0];
    for (let k = 0; k < 3; k++) { tD[k] = Math.abs(D[k]) < 1e-9 ? 1e9 : Math.abs(1 / D[k]); tMax[k] = Math.abs(D[k]) < 1e-9 ? 1e9 : ((D[k] > 0 ? c[k] + 1 : c[k]) - O[k]) / D[k]; }
    let t = 0, axis = 0;
    while (t < REACH) {
      if (t > 0 && voxGet(...c)) { bT = t; bCell = c.slice(); bAxis = axis; break; }
      axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      t = tMax[axis]; c[axis] += st[axis]; tMax[axis] += tD[axis];
    }
  }
  // terrain and structures, up to the first block
  let tp = 0.1;
  for (let t = 0.1; t < bT; t += 0.02) {
    const x = px + dx * t, y = py + dy * t, z = pz + dz * t;
    if (worldSolid(x, y, z)) {
      let lo = tp, hi = t;                             // the exact surface point
      for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (worldSolid(px + dx * m, py + dy * m, pz + dz * m)) hi = m; else lo = m; }
      const hx = px + dx * hi, hy = py + dy * hi, hz = pz + dz * hi;
      let pl;
      if (!worldSolid(hx, hy, hz + 0.35)) {           // a top: ground, a wall top, the water. The block sits on the surface at the
        const cx = Math.floor(hx) + 0.5, cy = Math.floor(hy) + 0.5;   // middle of its cell (on a steep slope: a little sunk uphill)
        let s = hz;
        if (worldSolid(cx, cy, s)) { while (s < hz + 3 && worldSolid(cx, cy, s + 0.02)) s += 0.02; }
        else { while (s > hz - 3 && !worldSolid(cx, cy, s - 0.02)) s -= 0.02; }
        pl = [Math.floor(hx), Math.floor(hy), Math.floor(s + 0.3)];
        if (voxGet(...pl)) { target = { sel: pl, place: [pl[0], pl[1], pl[2] + 1], hitBlock: true }; break; }   // aimed just under a block that sits on the ground: that block
      } else {                                         // a side: the cell in front of it
        const bx = hx - dx * 0.06, by = hy - dy * 0.06; pl = [Math.floor(bx), Math.floor(by), Math.floor(hz)];
      }
      target = { sel: null, place: pl, hitBlock: false }; break;
    }
    tp = t;
  }
  if (!target && bCell) { const pl = bCell.slice(); pl[bAxis] -= Math.sign(D[bAxis]); target = { sel: bCell, place: pl, hitBlock: true }; }
  if (!target) return;
  const c = target.place;
  target.ok = false;
  if (!voxCell(c[0] + 0.5, c[1] + 0.5, c[2] + 0.5)) target.why = c[2] >= VZ ? 'Too high to build here' : 'Can\'t build here';
  else if (voxGet(...c)) target.why = 'There\'s already a block there';
  else if (overlapsPlayer(c)) target.why = 'You\'re standing there';
  else if (worldSolid(c[0] + 0.5, c[1] + 0.5, c[2] + 0.95)) target.why = 'That spot is inside the ground';
  else target.ok = true;
}
function setBlock(c, v) {                          // put block v in cell c (0 removes it); false if there's no room for another chunk
  const key = voxKey(c[0], c[1]);
  let ch = voxChunks.get(key);
  if (!ch) {
    if (!v) return true;
    if (voxSlotsUsed >= VOX_SLOTS) return false;
    ch = { data: new Uint8Array(VCS * VCS * VZ), slot: voxSlotsUsed++, count: 0 }; voxChunks.set(key, ch);
    if (GLR) voxUploadChunk(key, ch);
  }
  const k = voxOff(...c), old = ch.data[k];
  ch.data[k] = v; ch.count += (v ? 1 : 0) - (old ? 1 : 0);
  if (GLR) {
    gl.bindTexture(gl.TEXTURE_3D, GLR.tVox);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, (ch.slot % VOX_AW) * VCS + (c[0] & 15), ((ch.slot / VOX_AW) | 0) * VCS + (c[1] & 15), c[2], 1, 1, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array([v]));
    if (v) {                                        // keep the empty-space grid conservative
      const bx = c[0] >> 3, by = c[1] >> 3, j = by * GLR.M + bx, top = c[2] + 1;
      if (top > GLR.mx[j]) {
        GLR.mx[j] = top; gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tMax);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, bx, by, 1, 1, gl.RED, gl.FLOAT, new Float32Array([top]));
      }
    }
  }
  return true;
}
function overlapsPlayer(c) {
  const x = c[0] + VOX_X, y = c[1] + VOX_Y, z = c[2] + VOX_Z, r = 0.3;
  return px + r > x && px - r < x + 1 && py + r > y && py - r < y + 1 && fz + HEIGHT > z && fz < z + 1;
}
cv.addEventListener('mousedown', e => {
  if (document.pointerLockElement !== cv || !useGL || !target || faint) return;
  if (e.button === 0 && target.hitBlock) setBlock(target.sel, 0);
  if (e.button === 2) {
    if (!target.ok) { flashMsg(target.why); return; }
    if (!setBlock(target.place, blockSel)) { flashMsg('You\'ve built in too many places: clear some blocks elsewhere first'); return; }
    placeT = 0.25; blockShowT = 1.2;
  }
});
cv.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('wheel', e => { if (!useGL) return; blockSel = ((blockSel - 1 + (e.deltaY > 0 ? 1 : -1) + 9) % 9) + 1; }, { passive: true });
function drawHotbar() {                           // nine slots above the help line; selected one raised and named
  const S = 44, G = 6, w = 9 * S + 8 * G, x0 = Math.round((innerWidth - w) / 2), y0 = innerHeight - chh - S - 14;
  ctx.font = FONT(); ctx.textBaseline = 'top';
  for (let i = 1; i <= 9; i++) {
    const x = x0 + (i - 1) * (S + G), sel = i === blockSel, y = y0 - (sel ? 6 : 0);
    ctx.fillStyle = 'rgba(5,7,10,0.65)'; ctx.fillRect(x - 3, y - 3, S + 6, S + 6);
    ctx.fillStyle = BLOCK_SWATCH[i]; ctx.fillRect(x, y, S, S);
    ctx.strokeStyle = sel ? '#ffffff' : 'rgba(255,255,255,0.25)'; ctx.lineWidth = sel ? 3 : 1; ctx.strokeRect(x - 1.5, y - 1.5, S + 3, S + 3);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(String(i), x + 4, y + 3);
  }
  const name = BLOCKS[blockSel], tw = ctx.measureText(name).width;
  ctx.fillStyle = 'rgba(5,7,10,0.65)'; ctx.fillRect(innerWidth / 2 - tw / 2 - 8, y0 - 34, tw + 16, chh + 6);
  ctx.fillStyle = '#ffffff'; ctx.fillText(name, innerWidth / 2 - tw / 2, y0 - 31);
}

const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (/^Digit[1-9]$/.test(e.code) && !tradeOpen) blockSel = +e.code.slice(5);
  if (e.code === 'KeyG') glyphMode = (glyphMode + 1) % GLYPH_MODES.length;
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') autoRS = false;
  if (e.code === 'BracketLeft') RS = Math.max(0.35, +(RS - 0.15).toFixed(2));
  if (e.code === 'BracketRight') RS = Math.min(1, +(RS + 0.15).toFixed(2));
  if (e.code === 'Equal' || e.code === 'Minus') { FS = Math.max(7, Math.min(24, FS + (e.code === 'Equal' ? -1 : 1))); resize(); }
});
addEventListener('keyup', e => { keys[e.code] = false; });
cv.addEventListener('click', () => cv.requestPointerLock && cv.requestPointerLock());
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== cv || (typeof faint !== 'undefined' && faint) || (typeof photo !== 'undefined' && photo)) return;
  const numb = 1 - 0.6 * (typeof injury !== 'undefined' ? injury.frost : 0);     // frostbite makes turning sluggish
  yaw += e.movementX * 0.0025 * numb;
  pitch = Math.max(-0.9, Math.min(0.9, pitch - e.movementY * 0.0022 * numb));
});

function update(dt) {
  if (faint) {
    surfaceAt(px, py, fz);
    swimming = canSwimHere(px, py) && fz < WATER - 0.3;
    if (swimming) fz += ((WATER - 1.5) - fz) * Math.min(1, dt * 2);          // the water holds you up
    else { vz -= 22 * dt; fz += vz * dt; if (fz <= SG && SG < 1e8) { if (vz < -12) fallInjury(-vz); fz = SG; vz = 0; grounded = true; } }
    pitch += (0.25 - pitch) * Math.min(1, dt * 2); standOn = 'unconscious'; pz = fz + 0.35; return;
  }
  if (keys.ArrowLeft) yaw -= 1.8 * dt;
  if (keys.ArrowRight) yaw += 1.8 * dt;
  if (keys.ArrowUp) pitch = Math.min(0.9, pitch + dt);
  if (keys.ArrowDown) pitch = Math.max(-0.9, pitch - dt);
  if (injury.poison > 0) { yaw += Math.sin(T * 2.3) * injury.poison * 0.9 * dt; pitch = Math.max(-0.9, Math.min(0.9, pitch + Math.sin(T * 1.7) * injury.poison * 0.4 * dt)); }
  const fx = Math.cos(yaw), fy = Math.sin(yaw), rx = -fy, ry = fx;
  let mx = 0, my = 0;
  if (keys.KeyW) { mx += fx; my += fy; } if (keys.KeyS) { mx -= fx; my -= fy; }
  if (keys.KeyD) { mx += rx; my += ry; } if (keys.KeyA) { mx -= rx; my -= ry; }
  const l = Math.hypot(mx, my);
  const hangingStill = hook && hook.hanging && !hook.mantle && !hook.cre;   // hanging from the hook, not moving: that's resting
  player.moving = l > 0 || (!hangingStill && (!grounded || !!hook));
  if (hook) { updateHook(dt); standOn = 'grappling'; pz = fz + EYE; return; }
  if (climb) { updateClimb(dt); standOn = 'climbing'; player.moving = true; pz = fz + EYE; if (climb) return; }
  if (grounded) stamina = Math.min(STAMINA, stamina + dt * 3);
  if (l > 0) {
    const leg = injury.leg, canSprint = leg < 0.3;
    const sp = (swimming ? ((keys.ShiftLeft || keys.ShiftRight) ? 4.2 : 3) : (keys.ShiftLeft || keys.ShiftRight) && canSprint ? (allies.has('deer') ? 10.8 : 9) : 4.5) * (1 - 0.55 * leg) * dt / l;
    const nx = px + mx * sp, ny = py + my * sp, rad = 0.25;
    if (canStand(nx + Math.sign(mx) * rad, py)) px = nx;
    if (canStand(px, ny + Math.sign(my) * rad)) py = ny;
  }
  surfaceAt(px, py, fz);
  swimming = canSwimHere(px, py) && fz < WATER - 0.3;
  if (swimming) {
    // float at the surface (eyes just above it), Space swims up, Ctrl dives
    const surf = WATER - 1.35, diving = keys.ControlLeft || keys.ControlRight || keys.KeyZ;
    if (keys.Space) vz = 3; else if (diving) vz = -3;
    else vz += ((surf - fz) * 2.5 - vz) * Math.min(1, dt * 3);
    fz += vz * dt; grounded = false;
    if (fz < SG && SG < 1e8) { fz = SG; vz = Math.max(0, vz); }
    if (fz + HEIGHT > SC) { fz = SC - HEIGHT; vz = Math.min(0, vz); }
    // breath: it runs out underwater; drowning can't kill you, but it hurts and drives you up
    if (fz + EYE < WATER) { breath -= dt; if (breath <= 0) { breath = 0; hurtBy('leg', 0.12 * dt)(); hurtBy('arm', 0.12 * dt)(); hurtFlash = Math.max(hurtFlash, 0.3); vz = 3; } }
    else breath = Math.min(BREATH, breath + dt * 4);
    standOn = fz + EYE < WATER ? 'diving' : 'swimming'; pz = fz + EYE; return;
  }
  breath = Math.min(BREATH, breath + dt * 4);
  const wasGrounded = grounded;
  if (grounded && keys.Space) { vz = 7.5; grounded = false; }
  vz -= 22 * dt; fz += vz * dt;
  if (fz <= SG && SG < 1e8) { if (vz < -12 && !canSwimHere(px, py)) fallInjury(-vz); fz = SG; vz = 0; grounded = true; }   // (an endless wall is never ground to land on)
  else if (wasGrounded && vz <= 0 && SG <= fz && fz - SG < 0.45 && !canSwimHere(px, py)) { fz = SG; vz = 0; grounded = true; }   // walking down a slope: keep your feet on it
  else grounded = fz - SG < 0.05;
  if (fz + HEIGHT > SC) { fz = SC - HEIGHT; vz = Math.min(0, vz); }
  ledgeCool = Math.max(0, ledgeCool - dt); airT = grounded ? 0 : airT + dt;
  if (!grounded && airT > 0.15 && vz < 2.5 && ledgeCool <= 0 && l > 0 && !(keys.KeyS && !keys.KeyW) && jumpAssist(mx / l, my / l)) { pz = fz + EYE; return; }   // came up short: the hands finish the jump
  standOn = standKind === 5 ? 'tree branch' : standKind === 4 ? 'block' : standKind === 3 ? 'gate roof' : standKind === 2 ? 'gate floor (under arch)' : standKind === 1 ? 'stone' : 'ground';
  pz = fz + EYE;
}
