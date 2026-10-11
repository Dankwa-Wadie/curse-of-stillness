"use strict";
// Views: first person with hands, third person, photo mode.

// --- views: first person with hands, third person (V), photo mode (O) ---------------------------
let viewMode = 'first', photo = null, walkPh = 0, throwT = 0, hookFireT = 0, placeT = 0, blockShowT = 0;
// The boomerang lives on your back. Q: reach over the shoulder and draw it (BOOM_DRAW), then the throw (0.38 s, counted
// down in throwT after the draw). After a catch: put it back (stowT counts down BOOM_STOW once the catch is over).
const BOOM_DRAW = 0.34, BOOM_STOW = 0.42;
let stowT = 0;
function boomHand() {                              // where the boomerang is: { inHand, onBack, drawK (0..1 while drawing), stowK }
  const drawK = throwT > 0.38 ? (0.38 + BOOM_DRAW - throwT) / BOOM_DRAW : -1;
  const stowK = stowT > 0 && catchT <= 0 ? 1 - stowT / BOOM_STOW : -1;
  const inHand = !boom && (drawK >= 0.5 || (throwT > 0.18 && throwT <= 0.38) || catchT > 0 || (stowK >= 0 && stowK < 0.5));
  return { inHand, onBack: !boom && !inHand && !(throwT > 0 && throwT <= 0.18), drawK, stowK };
}
// The hand's path to the back and out again: from the resting pose up over the shoulder (half out of view), then on.
const HAND_BACK = [0.30, 0.24, 0.10, 0.95, -0.30, 0.60, 0.9];
function handViaBack(from, to, k) {
  const e = t => t * t * (3 - 2 * t), a = k < 0.5 ? from : HAND_BACK, b = k < 0.5 ? HAND_BACK : to, t = e(k < 0.5 ? k * 2 : k * 2 - 1);
  return a.map((v, i) => v + (b[i] - v) * t);
}
function camClear(x0, y0, z0, dx, dy, dz, want) {   // how far the camera can pull back before it would be inside something
  let t = 0;
  for (; t < want; t += 0.1) { const x = x0 + dx * t, y = y0 + dy * t, z = z0 + dz * t; if (worldSolid(x, y, z) || blockAt(x, y, z) || treeHit(x, y, z)) break; }
  return Math.max(0.2, t - 0.35);
}
function camPose() {
  if (photo) {
    const cx = px, cy = py, cz = fz + 1.0, cp = Math.cos(photo.pitch), dx = -Math.cos(photo.yaw) * cp, dy = -Math.sin(photo.yaw) * cp, dz = -Math.sin(photo.pitch);
    const d = camClear(cx, cy, cz, dx, dy, dz, photo.dist);
    return { x: cx + dx * d, y: cy + dy * d, z: cz + dz * d, yaw: photo.yaw, pitch: photo.pitch };
  }
  if (viewMode === 'third') {                       // over the right shoulder, about head height, so you see yourself centre-left
    const sh = 0.6, ox = -Math.sin(yaw) * sh, oy = Math.cos(yaw) * sh;
    const sx = px + ox * camClear(px, py, pz - 0.1, -Math.sin(yaw), Math.cos(yaw), 0, sh) / sh, sy = py + oy * camClear(px, py, pz - 0.1, -Math.sin(yaw), Math.cos(yaw), 0, sh) / sh;
    const cp = Math.cos(pitch), dx = -Math.cos(yaw) * cp, dy = -Math.sin(yaw) * cp, dz = -Math.sin(pitch);
    const d = camClear(sx, sy, pz + 0.05, dx, dy, dz, 3.2);
    return { x: sx + dx * d, y: sy + dy * d, z: pz + 0.05 + dz * d, yaw, pitch };
  }
  let cyaw = yaw, cpitch = pitch;
  if (hook && hook.hanging && !hook.mantle) {
    const sw = Math.sin(hook.t * 2.2) * 0.012;
    cyaw += sw * 0.5;
    cpitch += Math.cos(hook.t * 2.2) * 0.008;
  }
  return { x: px, y: py, z: pz, yaw: cyaw, pitch: cpitch };
}
const PLAYER_BODY = { type: 27, isPlayer: true, scale: 1, variant: 0 };
function playerBody() {
  const pose = (faint ? 1 : 0) | (climb || (hook && hook.mantle) ? 2 : 0) | (swimming && !faint ? 4 : 0);
  const aimStep = Math.round((Math.max(-0.9, Math.min(0.9, pitch)) + 0.9) / 1.8 * 7);
  const bh = boomHand(), boomInHand = bh.inHand, boomOnBack = bh.onBack, winding = throwT > 0 && throwT <= 0.38;
  const reachBack = (bh.drawK >= 0 && bh.drawK < 0.75) || (bh.stowK >= 0 && bh.stowK < 0.75);   // the right hand over the shoulder, at the boomerang
  const speed = climb ? 0 : hook || (!grounded && !swimming) || (player.moving && (keys.ShiftLeft || keys.ShiftRight)) ? 2 : player.moving ? 1 : 0;   // how far the scarf streams out
  const p2 = pose | (winding ? 8 : 0) | (reachBack ? 8192 : 0) | (hook && !hook.mantle ? 16 : 0) | (boomInHand && !armBroken() ? 32 : 0) | (inventory['fur coat'] ? 64 : 0) | (aimStep << 7) | (speed << 10) | (boomOnBack ? 4096 : 0);
  return Object.assign(PLAYER_BODY, { x: px, y: py, z: swimming ? fz + 0.6 : fz, heading: yaw, phase: walkPh, variant: p2 * 8 });
}
function leftHandWorld() {                         // where the launcher is, for drawing the rope in third person
  const a = Math.max(-0.9, Math.min(0.9, pitch)), lx = Math.cos(a) * 0.6, ly = 0.23, lz = 1.32 + Math.sin(a) * 0.6;
  return [px + Math.cos(yaw) * lx - Math.sin(yaw) * ly, py + Math.sin(yaw) * lx + Math.cos(yaw) * ly, fz + lz];
}
// Climbing grips: each hand holds a fixed point on the wall. When the body has moved too far from a hand,
// that hand lets go and reaches to a new hold ahead of the movement; the other hand stays put.
let climbHands = null, climbLastX = 0, climbLastY = 0, climbLastZ = 0;
function climbHandsTick(dt) {
  if (!climb) { climbHands = null; return; }
  const { nx, ny } = climb, rx = ny, ry = -nx;                // rx/ry: screen-right along the wall
  const wR = Math.max(0.3, climb.reach - 0.05), bx = px - nx * wR, by = py - ny * wR;
  const top = ledgeTop(bx - nx * 0.1, by - ny * 0.1, fz + 0.9, fz + 2.1);   // a ledge edge within reach: hands go over it
  const home = (i, lz, ls) => { const side = (i ? 0.15 : -0.15) + ls; return { x: bx + rx * side, y: by + ry * side, z: top !== null ? top : fz + EYE + 0.08 + lz, top: top !== null }; };
  const mvx = px - climbLastX, mvy = py - climbLastY, mvz = fz - climbLastZ;
  climbLastX = px; climbLastY = py; climbLastZ = fz;
  if (!climbHands) { climbHands = [Object.assign(home(0, 0.12, 0), { lift: null }), Object.assign(home(1, -0.14, 0), { lift: null })]; return; }
  const sp = dt > 0 ? Math.hypot(mvx, mvy, mvz) / dt : 0;
  const lat = dt > 0 ? (mvx * rx + mvy * ry) / dt : 0, up = dt > 0 ? mvz / dt : 0;
  for (let i = 0; i < 2; i++) {
    const h = climbHands[i];
    if (h.lift) {
      h.lift.k = Math.min(1, h.lift.k + dt / 0.24);
      const e = h.lift.k * h.lift.k * (3 - 2 * h.lift.k), t = home(i, h.lift.lz, h.lift.ls), off = Math.sin(Math.PI * h.lift.k) * 0.09;
      h.x = h.lift.x0 + (t.x - h.lift.x0) * e + nx * off; h.y = h.lift.y0 + (t.y - h.lift.y0) * e + ny * off; h.z = h.lift.z0 + (t.z - h.lift.z0) * e;
      h.top = t.top; if (h.lift.k >= 1) h.lift = null;
      continue;
    }
    const hm = home(i, 0, 0), ez = h.z - hm.z, el = (h.x - hm.x) * rx + (h.y - hm.y) * ry;
    if (Math.hypot(ez, el) > 1.2) { Object.assign(h, hm); continue; }           // jumped (mantle, slip): re-grip           // jumped (mantle, slip): re-grip
    const other = climbHands[1 - i];
    const tooFar = Math.abs(ez) > 0.3 || Math.abs(el) > 0.28;
    if (tooFar && !other.lift && sp > 0.05) {
      // reach ahead of the movement: up when climbing, down when descending, sideways when shuffling
      const lz = up > 0.2 ? 0.26 : up < -0.2 ? -0.3 : (i ? -0.1 : 0.1), ls = lat > 0.2 ? 0.18 : lat < -0.2 ? -0.18 : 0;
      h.lift = { k: 0, x0: h.x, y0: h.y, z0: h.z, lz, ls };
    }
  }
}
let hookSpin = 0, mouseSwayX = 0, mouseSwayY = 0, swayVelX = 0, swayVelY = 0;

// The hands: where they are depends on what you're doing, how you move, and how hurt you are.
// [0] Left: AoT gauntlet bracer, spinning wire-reel turbine, compact grappling crossbow
// [1] Right: Boomerang, held block, or free hand for climbing and mantle
function handPose() {
  const off = {
    P: new Float32Array(8), R: new Float32Array(8),
    held: 0, heldCol: [0, 0, 0], skin: [.86, .66, .5], sleeve: [.3, .36, .55], flame: 0,
    hookSpin: hookSpin, hookLoaded: (hook || hookFireT > 0) ? 0.0 : 1.0
  };
  if (viewMode !== 'first' || photo || faint || game.state !== 'run') return off;

  const moving = player.moving && grounded;
  const bob = moving ? Math.sin(walkPh * 2) * 0.014 : Math.sin(T * 1.6) * 0.004;
  const sway = moving ? Math.cos(walkPh) * 0.012 : 0;
  const shake = injury.arm >= 0.5 || Math.max(...Object.values(injury)) > 0.8 ? 0.006 : 0;
  const jit = () => (Math.random() - 0.5) * shake;

  // Natural idle poses with viewmodel sway inertia
  // L: Left hand with Gauntlet & Crossbow (aligned forward towards crosshair, firm grip)
  // R: Right hand with Boomerang or relaxed open hand
  const bh = boomHand(), isHoldingBoom = bh.inHand;   // in hand only while drawing, throwing, catching or stowing it
  let L = [-0.19 + sway + mouseSwayX * 0.8, -0.16 + bob + mouseSwayY * 0.8, 0.49, -0.18 - mouseSwayY * 1.2, 0.05 - mouseSwayX * 1.5, -0.20, 0.76];
  let R = [ 0.20 + sway + mouseSwayX * 0.8, -0.16 + bob + mouseSwayY * 0.8, 0.49, -0.22 - mouseSwayY * 1.2, -0.10 - mouseSwayX * 1.5,  0.20, isHoldingBoom ? 0.65 : 0.52];

  let held = isHoldingBoom ? 1 : 0;
  if (blockShowT > 0) held = 3;

  // --- DRAW FROM THE BACK, 3-PHASE ATHLETIC THROW & MID-AIR SNATCH CATCH, STOW ---
  if (throwT > 0.38) {
    // Phase 0: reach over the right shoulder, take the boomerang off the back, bring it round to the windup
    R = handViaBack(R, [0.20 + mouseSwayX * 0.8, -0.16 + mouseSwayY * 0.8, 0.49, -0.22, -0.10, 0.20, 0.92], bh.drawK);
  } else if (throwT > 0) {
    if (throwT > 0.18) {
      // Phase 1: Athletic windup / cock arm back high (0.20s duration: 0.38 -> 0.18)
      const k = (0.38 - throwT) / 0.20;
      R = [
        0.20 + 0.07 * k + mouseSwayX * 0.8,
        -0.16 + 0.13 * k + mouseSwayY * 0.8,
        0.49 - 0.14 * k,
        -0.22 + 0.82 * k,
        -0.10 - 0.22 * k,
         0.20 + 0.68 * k,
         0.92
      ];
    } else {
      // Phase 2 & 3: Whip snap release and forward follow-through (0.18s duration: 0.18 -> 0.0)
      const kf = throwT / 0.18;
      const ext = Math.sin(kf * Math.PI * 0.5);
      R = [
        0.06 - 0.14 * (1 - ext) + mouseSwayX * 0.8,
        -0.24 - 0.06 * ext + mouseSwayY * 0.8,
        0.58 + 0.06 * ext,
        -0.62 * ext - 0.20 * (1 - ext),
         0.16 * (1 - ext),
        -0.14 * (1 - ext),
        0.22 + 0.38 * (1 - ext)
      ];
    }
  } else if (boom && boom.back) {
    // Dynamic Catch Anticipation: The open palm dynamically leads, rotates, and reaches
    // toward the incoming curve of the blade based on where it approaches in camera space!
    const cam = camPose();
    const cp = Math.cos(cam.pitch);
    const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
    const r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];

    const bx = boom.x - cam.x, by = boom.y - cam.y, bz = boom.z - cam.z;
    const inRight = bx * r[0] + by * r[1] + bz * r[2];  // lateral offset in camera space (- left, + right)
    const inUp    = bx * u[0] + by * u[1] + bz * u[2];  // vertical offset in camera space
    const inFwd   = bx * f[0] + by * f[1] + bz * f[2];  // forward distance ahead
    const d = Math.hypot(bx, by, bz);

    if (d < 4.2) {
      const reachK = Math.min(1.0, (4.2 - d) / 3.0);
      // Directional reach: if curving in from left, arm reaches across; if from right, arm swings out!
      const sideLead = Math.max(-0.24, Math.min(0.20, (inRight / Math.max(1.2, inFwd)) * 0.28));
      const vertLead = Math.max(-0.14, Math.min(0.16, (inUp / Math.max(1.2, inFwd)) * 0.22));

      R[0] += (0.17 + sideLead - R[0]) * 0.75 * reachK;
      R[1] += (-0.08 + vertLead - R[1]) * 0.75 * reachK;
      R[2] += (0.54 - R[2]) * 0.65 * reachK;
      R[3] += (-0.12 - vertLead * 1.5 - R[3]) * reachK; // tilt pitch to meet flight path
      R[4] += (-0.05 - sideLead * 1.8 - R[4]) * reachK; // yaw palm toward incoming curve
      R[5] += (0.08 + sideLead * 0.6 - R[5]) * reachK;  // roll wrist naturally
      R[6] = 0.65 * (1 - reachK) + 0.14 * reachK;       // wide open palm waiting to snatch
    }
  } else if (catchT > 0) {
    // Snatch Catch: Directional impact recoil jerk and firm clench
    const kc = catchT / 0.24;
    R[0] += (lastCatchDirX || 0) * 0.05 * kc;
    R[1] += (lastCatchDirY || 0) * 0.04 * kc;
    R[2] -= 0.048 * kc;
    R[3] += 0.18 * kc;
    R[6] = 0.92;
  } else if (bh.stowK >= 0) {
    // After the catch: back over the shoulder it goes, and the hand comes back empty
    R = handViaBack([R[0], R[1], R[2], R[3], R[4], R[5], 0.92], R, bh.stowK);
  }
  if (placeT > 0) { const k = placeT / 0.25; R[2] += 0.12 * k; R[1] += 0.03 * k; }

  // --- GRAPPLING INTERACTIONS ---
  if (hook && hook.mantle) {
    // Hauling yourself over a ledge! (2-phase mantle animation)
    const k = Math.min(1, hook.mantle.t / 0.45);
    if (k < 0.5) {
      // Phase 1: slap hands down onto the top of the ledge surface
      const t1 = k / 0.5;
      L = [-0.18, -0.03 - 0.16 * t1, 0.42 + 0.04 * t1, 1.30,  0.10, -0.10, 0.28];
      R = [ 0.18, -0.03 - 0.16 * t1, 0.42 + 0.04 * t1, 1.30, -0.10,  0.10, 0.28];
    } else {
      // Phase 2: push body up and vault over the lip
      const t2 = (k - 0.5) / 0.5;
      L = [-0.20, -0.19 + 0.06 * t2, 0.46 + 0.06 * t2, 1.30 * (1 - t2) - 0.2 * t2,  0.15, -0.15, 0.55];
      R = [ 0.20, -0.19 + 0.06 * t2, 0.46 + 0.06 * t2, 1.30 * (1 - t2) - 0.2 * t2, -0.15,  0.15, 0.55];
    }
    held = 0;
  } else if (hook) {
    if (hook.hanging) {
      // Suspended by grappling wire: natural bottom-up anatomy & pendulum sway
      const sway = Math.sin(hook.t * 2.2) * 0.016;
      const cableBuzz = Math.sin(hook.t * 38) * 0.0016;

      // Left Hand: Tension arm holding crossbow/winch, raised in front and angled up toward the anchor
      L = [
        -0.15 + sway * 0.6,
        -0.08 + cableBuzz,
        0.51,
        -0.38,  // angled upward following the cable tension
        0.08,
        -0.22,  // tilted so the top wrist turbine spool faces the player
        0.88   // firm grip on handle
      ];

      // Check if near a wall or cliff to brace against
      const cam = camPose();
      const cp = Math.cos(cam.pitch);
      const fwdX = Math.cos(cam.yaw) * cp, fwdY = Math.sin(cam.yaw) * cp;
      const nearWall = worldSolid(px + fwdX * 0.8, py + fwdY * 0.8, fz + 1.0) ||
                       blockAt(px + fwdX * 0.8, py + fwdY * 0.8, fz + 1.0);

      if (nearWall) {
        // Wall Rappel: Right hand reaches forward with open palm pressed flat against the wall
        R = [
          0.18 + sway * 0.4,
          -0.07,
          0.45,
          0.70,   // tilted forward flat against surface
          -0.12,
          0.10,
          0.20    // open splayed fingers bracing
        ];
        held = 0;
      } else {
        // Free-Air Dangle: Right arm rests naturally low near the hip for counter-balance
        R = [
          0.22 + sway,
          -0.22,
          0.47,
          -0.28,  // relaxed forward/down angle
          -0.10,
          0.20,
          isHoldingBoom ? 0.70 : 0.40
        ];
        // If holding the boomerang, held remains 1, resting ready down by the hip
      }
    } else {
      // Flying toward anchor at 16 m/s: launcher braced forward, cable vibrating, free arm swept back
      const cableBuzz = Math.sin(T * 50) * 0.0025;
      L = [-0.14, -0.06 + cableBuzz, 0.56, -0.05, 0.08, -0.15, 0.85];
      R = [ 0.24, -0.22, 0.44, -0.45, -0.20, 0.35, 0.50];
    }
  }

  // Hook firing recoil kickback
  if (hookFireT > 0) {
    const kf = hookFireT / 0.2;
    L[2] -= 0.08 * kf;
    L[1] += 0.04 * kf;
    L[3] += 0.35 * kf; // pitch up
  }

  // --- CLIMBING: hands gripping holds on the wall (planted in the world, one hand moves at a time) ---
  if (climb && climbHands) {
    held = 0;
    const cam = camPose(), cp = Math.cos(cam.pitch);
    const f = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)], r = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    const wx = -climb.nx, wy = -climb.ny;                      // into the wall
    const yawW = Math.max(-1.0, Math.min(1.0, Math.atan2(wx * r[0] + wy * r[1], wx * f[0] + wy * f[1])));
    const out = [];
    for (let i = 0; i < 2; i++) {
      const h = climbHands[i];
      // fingertips on the hold: the hand's origin sits a palm-length below and a little off the wall
      // on a ledge the fingers curl over the edge, palm down; on a wall they hook a hold, palm to the wall
      const gx = h.x + climb.nx * (h.top ? 0.13 : 0.04), gy = h.y + climb.ny * (h.top ? 0.13 : 0.04), gz = h.z - (h.top ? -0.02 : 0.11);
      const dx = gx - cam.x, dy = gy - cam.y, dz = gz - cam.z;
      let X = dx * r[0] + dy * r[1] + dz * r[2], Y = dx * u[0] + dy * u[1] + dz * u[2], Z = dx * f[0] + dy * f[1] + dz * f[2];
      // draw the hand at arm's length on the same line of sight as its hold, so it stays put on the wall as you look around;
      // when the hold is out of view the hand peeks in from the edge instead of vanishing
      if (Z < 0.12) { X = i ? 0.3 : -0.3; Y = 0.25; Z = 0.12; }
      let sx = Math.max(-0.42, Math.min(0.42, X / Z)), sy = Math.max(-0.38, Math.min(0.3, Y / Z));
      Z = 0.5; X = sx * Z; Y = sy * Z;
      const lift = h.lift ? Math.sin(Math.PI * h.lift.k) : 0;
      // palm to the wall, fingers up (pitch -pi/2 points them up; tilt a little toward the wall)
      out.push([X, Y, Z, (h.top && !h.lift ? 0.25 : -1.3) - cam.pitch + lift * 0.35, yawW, i ? -0.18 : 0.18, h.lift ? 0.15 : h.top ? 0.75 : 0.62]);
    }
    L = out[0]; R = out[1];

    // Low stamina muscle tremor
    if (stamina < 3.5) {
      const strain = (3.5 - stamina) / 3.5;
      const jf = () => (Math.random() - 0.5) * strain * 0.012;
      L[0] += jf(); L[1] += jf(); R[0] += jf(); R[1] += jf();
      L[6] = Math.max(L[6], 0.78); R[6] = Math.max(R[6], 0.78);
    }
  }

  if (swimming) { // breaststroke
    const c = Math.sin(walkPh * 1.2), sp = 0.12 + 0.16 * (c * 0.5 + 0.5);
    R = [sp, -0.13, 0.5 - 0.12 * c, 0.1, -0.5 * c, 0.4, 0.15];
    L = [-sp, -0.13, 0.5 - 0.12 * c, 0.1, 0.5 * c, -0.4, 0.15];
    held = 0;
  }

  if (injury.arm >= 0.5 && !climb && !swimming) { R[1] -= 0.09; R[3] -= 0.4; R[6] = 0.9; held = 0; } // broken arm hangs

  R[0] += jit(); R[1] += jit(); L[0] += jit(); L[1] += jit();
  off.P.set([L[0], L[1], L[2], 1, R[0], R[1], R[2], 1]);
  off.R.set([L[3], L[4], L[5], L[6], R[3], R[4], R[5], R[6]]);
  off.held = held;
  off.flame = held === 1 && nearFire(px, py, fz + 1, 2.5) ? 1 : 0;
  if (held === 3) {
    const h = BLOCK_SWATCH[blockSel];
    off.heldCol = [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
  }
  let skin = [.93, .8, .7];
  if (injury.frost > 0.2) skin = skin.map((v, i) => v + ([.75, .82, .92][i] - v) * Math.min(1, injury.frost));
  if (injury.burn > 0.2) skin = skin.map((v, i) => v + ([.85, .32, .25][i] - v) * Math.min(1, injury.burn) * 0.7);
  off.skin = skin;
  off.sleeve = inventory['fur coat'] ? [.86, .82, .74] : [.15, .19, .31];   // the navy greatcoat
  return off;
}
function updateViewAnims(dt) {
  if (player.moving || climb || swimming) walkPh += dt * (climb ? 3 : swimming ? 2.4 : (keys.ShiftLeft || keys.ShiftRight) ? 9 : 6);
  throwT = Math.max(0, throwT - dt);
  catchT = Math.max(0, catchT - dt);
  if (catchT <= 0) stowT = Math.max(0, stowT - dt);
  if (pendingThrow && throwT <= 0.18) spawnBoomerang();
  climbHandsTick(dt);
  hookFireT = Math.max(0, hookFireT - dt); placeT = Math.max(0, placeT - dt); blockShowT = Math.max(0, blockShowT - dt);

  // Animate wrist turbine spool rotation
  if (hook && !hook.hanging) hookSpin += dt * 55;
  else if (hook && hook.hanging) hookSpin += Math.sin(hook.t * 2.2) * dt * 3.5;
  else if (hookFireT > 0) hookSpin += dt * 35;
  else hookSpin += dt * 0.5;

  // Viewmodel mouse inertia damping
  mouseSwayX += (swayVelX - mouseSwayX) * Math.min(1, dt * 14);
  mouseSwayY += (swayVelY - mouseSwayY) * Math.min(1, dt * 14);
  swayVelX *= 0.82; swayVelY *= 0.82;
}
addEventListener('keydown', e => {
  if (e.code === 'KeyO') {
    if (photo) { photo = null; flashMsg('Photo mode off'); }
    else if (game.state === 'run') { photo = { yaw: yaw + Math.PI, pitch: -0.2, dist: 4, hideHud: false }; }
  }
  if (photo && e.code === 'KeyH') photo.hideHud = !photo.hideHud;
  if (/^Digit[1-9]$/.test(e.code)) blockShowT = 1.2;
});
addEventListener('wheel', e => { if (photo) photo.dist = Math.max(1.2, Math.min(14, photo.dist * (e.deltaY > 0 ? 1.1 : 0.9))); else blockShowT = 1.2; }, { passive: true });
addEventListener('mousemove', e => {
  if (document.pointerLockElement === cv) {
    swayVelX = Math.max(-0.06, Math.min(0.06, swayVelX - e.movementX * 0.00035));
    swayVelY = Math.max(-0.05, Math.min(0.05, swayVelY - e.movementY * 0.00035));
  }
  if (!photo || document.pointerLockElement !== cv) return;
  photo.yaw += e.movementX * 0.004; photo.pitch = Math.max(-1.2, Math.min(1.2, photo.pitch + e.movementY * 0.003));
});
