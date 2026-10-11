"use strict";
// Anthills: the nest underground and the mound on top.
// Loaded before core.js, because generateZone (in core.js) builds the nests while core.js loads.
// Nothing here runs on its own; the functions only touch core's grids when they are called.
//
// Layout follows real nests (265 excavated nests of 44 species, O'Fallon et al. 2023): an entrance shaft,
// a handful of chambers (median 5, trail-foraging species ~6) joined by tunnels into a tree; loops are rare.
// Ours: a ramp running down under the mound into an entrance chamber, then chambers branching outward,
// each a little deeper than its parent. The colony keeps digging new branches while it lives.
// The mound is the spoil: every tile dug out of the nest adds soil to the heap over the entrance,
// so a big mound means a big, old colony.

const NEST = {
  head: 2.7,          // tunnel head room (ceiling above the floor)
  rampLen: 14,        // the entrance ramp: starts at ground level beside the mound, ends past its centre
  rampOut: 8,         //   ... this far from the mound centre
  rampDepth: 3.2,
  reach: 40,          // how far from the mound the nest may spread
  box: 44,            // half-size of the area whose natural surface we remember
  maxTiles: 560,
  maxChambers: 9,     // ~6 for a trail-foraging species when mature; this leaves room to grow
  loopChance: 0.08,   // real nests have a loop about one time in ten
  spoil: 0.4,         // m^3 of mound per tile dug (scaled down: our tunnels are sized for the player)
  slope: 0.42,        // mound height / radius
  maxR: 6.5,
};
const MAT_MOUND = 15;   // bare earth of a mound: drawn as dirt all the way up (other nest earth gets a grass top)
const nestLog = [];   // per anthill: what was dug since the zone was generated, so growth survives portal trips

// The smoothed top of nest earth (earth walls, tunnel roofs), as the shader draws it (earthTop/nestTop in gpu.js).
function earthTopAt(i, self) {
  const k = kind[i];
  if (k === 1) return mat[i] === 5 || mat[i] === MAT_MOUND ? sH[i] : self;
  if (k === 2) return self;
  if (upLo[i] > 0) return upHi[i];
  return ground[i] < self - 1 ? self : ground[i];
}
function nestTopAt(x, y, self) {
  const fx = x - 0.5, fy = y - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, i = iy * N + ix;
  const a = earthTopAt(i, self), b = earthTopAt(i + 1, self), c = earthTopAt(i + N, self), d = earthTopAt(i + N + 1, self);
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}
const onNestEarth = i => zone === 'grass' && nestOwner[i] >= 0;
function nestBase(h, x, y) {                       // natural surface before the nest or the mound touched it
  const bx = x - h.bx, by = y - h.by, W = 2 * NEST.box + 1;
  return bx < 0 || by < 0 || bx >= W || by >= W ? NaN : h.base[by * W + bx];
}
function moundAt(h, x, y) {                         // mound height over cell (x, y)
  const m = h.mound; if (!m.R) return 0;
  const dx = x + 0.5 - h.x, dy = y + 0.5 - h.y, a = Math.atan2(dy, dx);
  const R = m.R * (1 + 0.1 * Math.sin(3 * a + m.p1) + 0.05 * Math.sin(5 * a + m.p2)), u = Math.hypot(dx, dy) / R;
  return u >= 1 ? 0 : m.H * (1 - u * u);
}
function moundSize(m) {                             // a paraboloid of volume V at the angle of repose: V = pi/2 * slope * R^3
  m.R = Math.min(NEST.maxR, Math.cbrt(m.V / (Math.PI / 2 * NEST.slope)));
  m.H = Math.min(0.6 * m.R, 2 * m.V / (Math.PI * m.R * m.R));
}
// Raise the ground over the mound and everything built into it: earth walls, tunnel roofs, the open end of the ramp.
function applyMound(h, upload) {
  moundSize(h.mound);
  const n = h.nest, idx = h.idx, r = Math.ceil(NEST.maxR * 1.16) + 1, cx = Math.floor(h.x), cy = Math.floor(h.y);
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    const i = y * N + x, b = nestBase(h, x, y); if (isNaN(b)) continue;
    const m = moundAt(h, x, y), surf = b + m;
    if (n && n.ramp.has(i)) {                       // ramp: roofed once there's enough earth above it, open trench otherwise
      const fl = n.ramp.get(i);
      if (surf - (fl + NEST.head) >= 0.3) { upLo[i] = fl + NEST.head; upHi[i] = surf; } else { upLo[i] = 0; upHi[i] = 0; }
    } else if (n && n.set.has(i)) upHi[i] = surf;   // tunnel or chamber: thicker roof
    else if (nestOwner[i] === idx && kind[i] === 1) { sH[i] = surf; if (!n.near.has(i)) ground[i] = surf; }
    else if (nestOwner[i] === -1 && kind[i] === 0 && !upLo[i]) { ground[i] = surf; if (m > 0.05) mat[i] = MAT_MOUND; }
    if (nestOwner[i] === idx) mat[i] = m > 0.05 ? MAT_MOUND : 5;   // earth walls, roofs and the trench under the mound show bare
  }
  if (upload) uploadCells(cx - r, cy - r, 2 * r + 1, 2 * r + 1);
}

// Can a tunnel floor go `dep` metres down at cell i? Its two-tile ring of earth walls must be ours or open land.
function nestCellOK(h, i, dep) {
  const x = i % N, y = (i / N) | 0, n = h.nest;
  if (Math.hypot(x + 0.5 - h.x, y + 0.5 - h.y) > NEST.reach) return false;
  if (!(nestBase(h, x, y) - WATER - 0.3 >= dep)) return false;   // floor stays above the water table
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const j = i + dy * N + dx;
    if (n.set.has(j) || nestOwner[j] === h.idx) continue;
    if (nestOwner[j] !== -1 || kind[j] !== 0 || upLo[j] || (mat[j] !== 0 && mat[j] !== 5 && mat[j] !== MAT_MOUND)) return false;
    if (!(nestBase(h, x + dx, y + dy) > WATER + 1)) return false;
  }
  const b = ((y / TB) | 0) * TN + ((x / TB) | 0);                  // tunnels go round tree trunks (earth walls can sit under them)
  if (tType[b] && tType[b] !== 3 && Math.hypot(x + 0.5 - tX[b], y + 0.5 - tY[b]) < 1.3) return false;
  return true;
}
// Keeps separate tunnels apart: no open or planned cell within two tiles of `i` except the plan's own and `allow`ed ones.
function nestClear(h, i, own, planned, allow) {
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const j = i + dy * N + dx;
    if (own.has(j) || allow(j)) continue;
    if (h.nest.set.has(j) || planned.has(j)) return false;
  }
  return true;
}
function nestPath(ax, ay, bx, by, seed) {          // a gently meandering centre line, a point every half metre
  const L = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.ceil(L * 2)), nx = -(by - ay) / L, ny = (bx - ax) / L;
  const amp = Math.min(2, L * 0.16) * (hash(seed, 3) * 2 - 1), ph = hash(seed, 5) * 6.28, pts = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, s = Math.sin(Math.PI * t), off = amp * s + 0.45 * Math.sin(t * 9 + ph) * s;
    pts.push([ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off, t]);
  }
  return pts;
}
// Plan one chamber, or one tunnel, as an ordered dig list [x, y, depth, headRoom] (every tile touches an earlier one).
// Chambers have flat floors (fl, set by their nominal depth below the ground at their centre); a tunnel's floor slopes
// evenly from one chamber's floor to the other's, going deeper only where the ground above dips.
// opts: parent chamber, r (chamber radius; 0 = dead-end gallery), dep (target depth), head, target (loop to this chamber),
// at (put the chamber right here, no tunnel), allow (cells this plan may sit next to, e.g. the ramp).
function nestPlan(h, seed, opts, planned) {
  const n = h.nest, P = opts.parent, list = [], own = new Set(), allow = opts.allow || (() => false);
  const add = (i, dep, head) => { if (own.has(i) || n.set.has(i) || planned.has(i)) return true; if (!nestCellOK(h, i, dep)) return false; own.add(i); list.push([i % N, (i / N) | 0, dep, head]); return true; };
  const baseAt = (x, y) => nestBase(h, Math.floor(x), Math.floor(y));
  const near = (c, extra) => j => Math.hypot(j % N + 0.5 - c.x, ((j / N) | 0) + 0.5 - c.y) < c.r + extra;
  let ex, ey, end = null;
  if (opts.at) { ex = opts.at.x; ey = opts.at.y; end = { x: ex, y: ey, r: opts.r, dep: opts.dep, head: opts.head || NEST.head }; end.fl = baseAt(ex, ey) - end.dep; }
  else if (opts.target) { end = opts.target; ex = end.x; ey = end.y; }
  else {
    const a = opts.ang, len = opts.len;
    ex = P.x + Math.cos(a) * (P.r * 0.8 + len); ey = P.y + Math.sin(a) * (P.r * 0.8 + len);
    if (opts.r) { end = { x: ex + Math.cos(a) * opts.r * 0.7, y: ey + Math.sin(a) * opts.r * 0.7, r: opts.r, dep: opts.dep, head: opts.head || NEST.head }; end.fl = baseAt(end.x, end.y) - end.dep; }
  }
  const sx = P.x + (ex - P.x) / Math.hypot(ex - P.x, ey - P.y) * P.r * 0.8, sy = P.y + (ey - P.y) / Math.hypot(ex - P.x, ey - P.y) * P.r * 0.8;
  if (end && isNaN(end.fl)) return null;
  const f0 = P.fl, f1 = end ? end.fl : baseAt(ex, ey) - opts.dep, mine = j => near(P, 0.6)(j) || (end && near(end, 0.6)(j)) || allow(j);   // the chambers this plan joins
  if (!opts.at) for (const [x, y, t] of nestPath(sx, sy, ex, ey, seed)) {      // the tunnel, two tiles wide
    const fl = f0 + (f1 - f0) * t;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const cx = Math.floor(x) + ox, cy = Math.floor(y) + oy;
      if (Math.hypot(cx + 0.5 - x, cy + 0.5 - y) > 0.95) continue;
      const i = cy * N + cx;
      if (!add(i, Math.max(NEST.head + 0.3, nestBase(h, cx, cy) - fl), NEST.head)) return null;
      if (own.has(i) && !nestClear(h, i, own, planned, mine)) return null;   // only new tiles need clearance
    }
  }
  if (end && !opts.target) {                       // the chamber: an irregular blob, dug from the tunnel end outward
    for (const c of n.chambers) if (Math.hypot(c.x - end.x, c.y - end.y) < c.r + end.r + 3) return null;
    const cells = [], p = hash(seed, 7) * 6.28, R = Math.ceil(end.r * 1.2);
    for (let y = Math.floor(end.y) - R; y <= Math.floor(end.y) + R; y++) for (let x = Math.floor(end.x) - R; x <= Math.floor(end.x) + R; x++) {
      const dx = x + 0.5 - end.x, dy = y + 0.5 - end.y;
      if (Math.hypot(dx, dy) < end.r * (1 + 0.16 * Math.sin(3 * Math.atan2(dy, dx) + p))) cells.push([x, y, Math.hypot(x + 0.5 - ex, y + 0.5 - ey)]);
    }
    cells.sort((a, b) => a[2] - b[2]);
    for (const [x, y] of cells) {
      const i = y * N + x;
      if (!add(i, Math.max(end.head + 0.3, nestBase(h, x, y) - end.fl), end.head)) return null;
      if (own.has(i) && !nestClear(h, i, own, planned, mine)) return null;   // only new tiles need clearance
    }
  }
  for (const i of own) planned.add(i);
  return { list, chamber: opts.target ? null : end };
}
// Dig one tile: lower the floor, roof it with the earth above, and wrap it in two tiles of earth wall.
function nestCarve(h, x, y, dep, head) {
  const n = h.nest, i = y * N + x, fl = nestBase(h, x, y) - dep, surf = nestBase(h, x, y) + moundAt(h, x, y);
  kind[i] = 0; mat[i] = 5; ground[i] = fl; upLo[i] = fl + head; upHi[i] = surf; nestOwner[i] = h.idx;
  n.set.add(i); n.tiles.push(i); n.near.delete(i);
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const j = i + dy * N + dx; if (n.set.has(j)) continue;
    const s = nestBase(h, x + dx, y + dy) + moundAt(h, x + dx, y + dy), near = Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
    if (nestOwner[j] !== h.idx) { nestOwner[j] = h.idx; kind[j] = 1; sH[j] = s; mat[j] = 5; upLo[j] = 0; ground[j] = s; }
    if (near) { n.near.add(j); ground[j] = Math.min(ground[j], fl); }   // walls facing a tunnel sit at floor height
  }
}
function buildRamp(h, d, planned, endFl) {        // cells of the entrance ramp along direction d, or null
  const [dx, dy] = d, cx = Math.floor(h.x), cy = Math.floor(h.y), list = [];
  const b0 = nestBase(h, cx - dx * NEST.rampOut, cy - dy * NEST.rampOut);   // the mouth: ground level
  for (let t = 0; t < NEST.rampLen; t++) for (let w = -1; w <= 1; w++) {
    const x = cx - dx * NEST.rampOut + dx * t - dy * w, y = cy - dy * NEST.rampOut + dy * t + dx * w, i = y * N + x, b = nestBase(h, x, y);
    const dep = b - Math.min(b, b0 + (endFl - b0) * Math.min(1, t / (NEST.rampLen - 3)));   // an even slope down to the entrance chamber
    if (!nestCellOK(h, i, dep)) return null;
    list.push([x, y, dep]); planned.add(i);
  }
  return list;
}
// Each anthill: a mound, and (where the ground allows) a nest under it. Called by generateZone for every anthill.
function buildAnthill(h, idx) {
  const W = 2 * NEST.box + 1;
  h.idx = idx; h.bx = Math.floor(h.x) - NEST.box; h.by = Math.floor(h.y) - NEST.box; h.base = new Float32Array(W * W).fill(NaN);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const gx = h.bx + x, gy = h.by + y; if (gx >= 2 && gy >= 2 && gx < N - 2 && gy < N - 2) h.base[y * W + x] = ground[gy * N + gx];
  }
  h.mound = { V: 40, R: 0, H: 0, p1: hash(idx, 41) * 6.28, p2: hash(idx, 43) * 6.28 };
  h.nest = { set: new Set(), tiles: [], near: new Set(), ramp: new Map(), chambers: [], dig: null, growT: 30 + hash(idx, 5) * 40, seedK: idx * 7919 };
  const log = nestLog[idx] || (nestLog[idx] = { tiles: [], chambers: [], seedK: null });
  let plan = null;
  for (let k = 0; k < 4 && !plan; k++) plan = planNest(h, idx * 31 + k, [[0, 1], [1, 0], [0, -1], [-1, 0]][(Math.floor(hash(idx, 9) * 4) + k) % 4]);
  if (!plan) { h.nest = null; applyMound(h, false); return; }
  const n = h.nest;
  for (const [x, y, dep] of plan.ramp) { const i = y * N + x; nestCarve(h, x, y, Math.max(dep, 0.01), NEST.head); n.ramp.set(i, nestBase(h, x, y) - dep); }
  for (const p of plan.parts) for (const [x, y, dep, head] of p.list) nestCarve(h, x, y, dep, head);
  n.chambers = plan.chambers;
  for (let k = 0; k < log.tiles.length; k += 4) nestCarve(h, log.tiles[k], log.tiles[k + 1], log.tiles[k + 2], log.tiles[k + 3]);   // what the colony dug before
  n.chambers.push(...log.chambers); if (log.seedK !== null) n.seedK = log.seedK;
  const q = n.chambers[plan.queen];
  n.x = q.x; n.y = q.y; n.z = q.fl;
  h.mound.V = n.tiles.length * NEST.spoil;
  applyMound(h, false);
}
// The young nest: ramp, entrance chamber, a chamber further in, the queen's chamber deepest, sometimes a side room.
function planNest(h, seed, d) {
  const n = h.nest, planned = new Set(), cx = Math.floor(h.x) + 0.5, cy = Math.floor(h.y) + 0.5, endT = NEST.rampLen - NEST.rampOut;
  const ex = cx + d[0] * (endT + 1.2), ey = cy + d[1] * (endT + 1.2);
  let endFl = nestBase(h, Math.floor(ex), Math.floor(ey)) - NEST.rampDepth;      // the entrance chamber's floor, and the ramp's foot:
  for (let t = NEST.rampLen - 3; t < NEST.rampLen; t++) for (let w = -1; w <= 1; w++) {   // low enough that the ramp's deep end has a roof
    const x = Math.floor(cx) - d[0] * NEST.rampOut + d[0] * t - d[1] * w, y = Math.floor(cy) - d[1] * NEST.rampOut + d[1] * t + d[0] * w;
    endFl = Math.min(endFl, nestBase(h, x, y) - NEST.head - 0.35);
  }
  if (isNaN(endFl)) return null;
  const ramp = buildRamp(h, d, planned, endFl); if (!ramp) return null;
  // the entrance chamber, opening straight off the ramp's end
  const rampSet = new Set(ramp.map(([x, y]) => y * N + x));
  const e = nestPlan(h, seed, { parent: { x: cx, y: cy, r: 1, dep: NEST.rampDepth, fl: endFl }, at: { x: ex, y: ey },
                                r: 2.2, dep: nestBase(h, Math.floor(ex), Math.floor(ey)) - endFl, allow: j => rampSet.has(j) }, planned);
  if (!e) return null;
  n.chambers = [e.chamber]; const parts = [e], base = Math.atan2(d[1], d[0]);
  const grow = (parent, r, dep, head, s) => {
    for (let k = 0; k < 24; k++) {
      const p = nestPlan(h, s * 13 + k, { parent, ang: base + (hash(s + k, 11) - 0.5) * 2.4, len: 6 + hash(s + k, 13) * 4, r, dep, head }, planned);
      if (p) { parts.push(p); n.chambers.push(p.chamber); return p.chamber; }
    }
    return null;
  };
  const c1 = grow(n.chambers[0], 2 + hash(seed, 15) * 0.6, 3.6, NEST.head, seed + 100); if (!c1) return null;
  const q = grow(c1, 3, 4.4, 3.0, seed + 200); if (!q) return null;
  if (hash(seed, 17) < 0.5) grow(hash(seed, 19) < 0.5 ? n.chambers[0] : c1, 1.8, 3.8, NEST.head, seed + 300);
  const chambers = n.chambers; n.chambers = [];
  return { ramp, parts, chambers, queen: chambers.indexOf(q) };
}
// Growth: every minute or two the colony plans a branch off one of its chambers (more often off the far ones):
// usually a tunnel to a new chamber, sometimes a dead-end gallery, rarely a loop back to another chamber.
function nestPlanGrowth(h) {
  const n = h.nest, planned = new Set(), cs = n.chambers, M = { x: h.x, y: h.y };
  for (let k = 0; k < 30; k++) {
    const s = (n.seedK += 97);
    const maxF = Math.max(...cs.map(c => Math.hypot(c.x - M.x, c.y - M.y))), outer = cs.filter(c => Math.hypot(c.x - M.x, c.y - M.y) > maxF * 0.6);
    const pool = hash(s, 22) < 0.6 ? outer : cs, P = pool[Math.floor(hash(s, 21) * pool.length)];
    if (hash(s, 24) < NEST.loopChance) {           // a loop: tunnel to another chamber nearby
      const other = cs.find(c => c !== P && Math.hypot(c.x - P.x, c.y - P.y) > 8 && Math.hypot(c.x - P.x, c.y - P.y) < 16);
      if (other) { const p = nestPlan(h, s, { parent: P, target: other }, planned); if (p && p.list.length) return p; }
      continue;
    }
    const out = Math.atan2(P.y - M.y, P.x - M.x), chamber = cs.length < NEST.maxChambers && hash(s, 25) < 0.65;
    const dep = Math.min(4.5, P.dep + 0.15 + hash(s, 26) * 0.35);
    const p = nestPlan(h, s, { parent: P, ang: out + (hash(s, 27) - 0.5) * 2.4, len: chamber ? 6 + hash(s, 28) * 5 : 4 + hash(s, 29) * 4, r: chamber ? 1.7 + hash(s, 30) * 1.1 : 0, dep }, planned);
    if (p && p.list.length) return p;
  }
  return null;
}
// Dig one planned tile at runtime: carve it, carry the spoil up onto the mound, tell the GPU, remember it.
function nestDigTile(h, x, y, dep, head) {
  if (h.nest.set.has(y * N + x)) return;
  nestCarve(h, x, y, dep, head); uploadCells(x - 2, y - 2, 5, 5);
  nestLog[h.idx].tiles.push(x, y, dep, head);
  h.mound.V += NEST.spoil; applyMound(h, true);
  const fl = ground[y * N + x];
  for (let k = 0; k < 6; k++) crumbs.push({ x: x + Math.random(), y: y + Math.random(), z: fl + 0.3, vx: (Math.random() - .5) * 2, vy: (Math.random() - .5) * 2, vz: 1 + Math.random() * 2, life: 0.6, col: '#74522f', s: 0.07 });
  const a = Math.random() * 6.28, r = h.mound.R * (0.35 + Math.random() * 0.45), sx = h.x + Math.cos(a) * r, sy = h.y + Math.sin(a) * r;   // the spoil lands on the mound
  const sz = nestBase(h, Math.floor(sx), Math.floor(sy)) + moundAt(h, Math.floor(sx), Math.floor(sy));
  for (let k = 0; k < 4; k++) crumbs.push({ x: sx, y: sy, z: sz + 0.1, vx: (Math.random() - .5) * 1.2, vy: (Math.random() - .5) * 1.2, vz: 0.8 + Math.random(), life: 0.7, col: '#6b4a28', s: 0.06 });
}
function updateNests(dt) {
  if (zone !== 'grass') return;
  for (const h of anthills) {
    const n = h.nest; if (!n) continue;
    if (!n.dig) {
      n.growT -= dt;
      if (n.growT <= 0) {
        n.growT = 90 + Math.random() * 60;          // a new branch every couple of minutes: a nest matures over about an hour
        const p = n.tiles.length < NEST.maxTiles ? nestPlanGrowth(h) : null;
        nestLog[h.idx].seedK = n.seedK;
        if (p) n.dig = { list: p.list, k: 0, chamber: p.chamber };
      }
      continue;
    }
    // an ant does the digging when the colony is out (you're nearby); otherwise the work just happens
    const col = n.col, digger = col && col.members.find(c => c.digger) || (col && col.members.find(c => !c.queen));
    const [x, y, dep, head] = n.dig.list[n.dig.k];
    const reachable = [1, -1, N, -N].some(o => n.set.has(y * N + x + o));
    if (digger && reachable) {
      digger.digger = true;
      if (Math.hypot(digger.x - x - 0.5, digger.y - y - 0.5) > 1.6) continue;  // still walking there
      digger.digT = (digger.digT || 0) + dt; digger.chewing = true;
      if (Math.random() < dt * 12) crumbs.push({ x: x + 0.5, y: y + 0.5, z: digger.z + 0.3, vx: (Math.random() - .5) * 2, vy: (Math.random() - .5) * 2, vz: 1.5, life: 0.5, col: '#74522f', s: 0.05 });
      if (digger.digT < 1.4) continue;
      digger.digT = 0; digger.chewing = false;
    }
    nestDigTile(h, x, y, dep, head);
    if (++n.dig.k >= n.dig.list.length) {
      if (n.dig.chamber) { n.chambers.push(n.dig.chamber); nestLog[h.idx].chambers.push(n.dig.chamber); if (col) col.size = Math.min(16, col.size + 2); }
      n.dig = null; if (digger) digger.digger = false;
    }
  }
}
