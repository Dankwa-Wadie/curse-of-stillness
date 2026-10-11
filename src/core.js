"use strict";
// World data, noise, zones, voxel building blocks.

// ---------------------------------------------------------------------------
// World: a heightmap everywhere, except gate cells. A gate cell stores a floor,
// a roof, and an arch curve, so it has two solid slabs with an open gap between.
// The renderer tracks open row-spans per screen column (not one horizon line),
// so it can see through the gap and still draw what's above and below it.
// ---------------------------------------------------------------------------
const N = 1024, C = N >> 1, BASE = 12, WATER = 8, WALL = 8;
const MAXD = 220, MAXH = 100, EYE = 1.6, HEIGHT = 1.75, STEP = 0.65, TANH = Math.tan(35 * Math.PI / 180);

const ground = new Float32Array(N * N);  // natural terrain, sampled bilinearly
const kind   = new Uint8Array(N * N);    // 0 natural, 1 structure column, 2 gate
const sH     = new Float32Array(N * N);  // structure top (nearest sampled)
const mat    = new Uint8Array(N * N);    // 0 grass 1 rock 2 sand 3 water 4 stone 5 dirt
const light  = new Float32Array(N * N);
const gid    = new Int8Array(N * N).fill(-1);
const gFloor = new Float32Array(N * N), gRoof = new Float32Array(N * N);
// Arch curve: underside = spring + rise * sqrt(1 - u^2), u across the opening.
const gates = [{ axis: 0, c: C + 0.5, hw: 3.5, spring: BASE + 3.2, rise: 3.3 }];

function archUnder(g, wx, wy) {
  let u = ((g.axis === 0 ? wx : wy) - g.c) / g.hw;
  if (u < -1) u = -1; else if (u > 1) u = 1;
  return g.spring + g.rise * Math.sqrt(1 - u * u);
}

// --- noise -----------------------------------------------------------------
function hash(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); f *= 2; a *= 0.5; } return s; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// terrain height at any point, bilinear between cells
function bilerp(x, y) {
  let fx = x - 0.5, fy = y - 0.5;
  let x0 = Math.floor(fx), y0 = Math.floor(fy); const tx = fx - x0, ty = fy - y0;
  x0 = Math.max(0, Math.min(N - 2, x0)); y0 = Math.max(0, Math.min(N - 2, y0));
  const i = y0 * N + x0;
  const a = ground[i], b = ground[i + 1], c = ground[i + N], d = ground[i + N + 1];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

// --- zones -------------------------------------------------------------------------
// Seven zones share the same 1024 x 1024 map arrays; travelling through a portal regenerates them.
// id: shader index; top/hor: sky colours; water: what fills low ground; portal: ring glow colour.
const ZONES = {
  grass:   { id: 0, name: 'Grassland',   top: [.20, .40, .80], hor: [.62, .73, .90], portal: [.45, .95, .45] },
  forest:  { id: 1, name: 'Rainforest',  top: [.16, .36, .60], hor: [.52, .68, .62], portal: [.15, .75, .25] },
  volcano: { id: 2, name: 'Volcanic',    top: [.22, .07, .05], hor: [.55, .26, .16], portal: [1.0, .40, .10] },
  ice:     { id: 3, name: 'Ice',         top: [.36, .52, .78], hor: [.84, .90, .97], portal: [.60, .88, 1.0] },
  desert:  { id: 4, name: 'Desert',      top: [.22, .45, .82], hor: [.92, .82, .62], portal: [1.0, .82, .35] },
  sky:     { id: 5, name: 'Sky',         top: [.30, .52, .96], hor: [.82, .90, 1.0], portal: [.92, .92, 1.0] },
  under:   { id: 6, name: 'Underground', top: [.0, .0, .0],    hor: [.02, .02, .03], portal: [.70, .40, 1.0] },
};
let zone = 'grass';
// The sky city's districts (offsets from the map centre), the bridges between them, the rubble path up, and the chains.
const SKY_DISTRICTS = [
  { id: 'gate',   name: 'Gate Isle',  x: 40,  y: 25,  r: 13, top: 46 },
  { id: 'market', name: 'the Market', x: -15, y: -20, r: 18, top: 52, paved: true },
  { id: 'homes',  name: 'the Homes',  x: 38,  y: -42, r: 16, top: 58 },
  { id: 'keep',   name: 'the Keep',   x: -55, y: 38,  r: 30, top: 62 },
  { id: 'lab',    name: 'the Laboratory', x: 2, y: -88, r: 14, top: 80, paved: true },
];
const SKY_BRIDGES = [['gate', 'market', true], ['market', 'keep', false], ['market', 'homes', false], ['homes', 'lab', true], ['gate', 'homes', true]];
const SKY_DEBRIS = [[80, 50, 22], [74, 44, 28], [68, 38, 34], [61, 33, 40]];
const SKY_CHAINS = [['gate', 0.4], ['market', 2.6], ['keep', 3.6]];
const upLo = new Float32Array(N * N), upHi = new Float32Array(N * N);
const iceDmg = new Uint8Array(N * N);                                    // ice zone: crack damage per frozen cell (255 = broken)   // second solid slab per cell (see generateZone)
const anthills = [], pyramids = [], zoneSites = {};
const nestOwner = new Int8Array(N * N).fill(-1);                    // which anthill's nest a tunnel or earth wall belongs to (see nest.js)
// Vegetation. One tree per TB x TB block at most, jittered inside it so canopies never
// cross into a neighbouring block; a sample only has to check its own block.
// type: 0 none, 1 pine, 2 leafy tree, 3 bush (underground: glowing crystal)
const TB = 5, TN = N / TB | 0;
const CAMP = [C - 28.5, C + 18.5];                   // underground: the dwarf mining camp, on the way to their hall
function segDist(x, y, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - ax - dx * t, y - ay - dy * t); }
const tType = new Uint8Array(TN * TN), tX = new Float32Array(TN * TN), tY = new Float32Array(TN * TN),
      tG = new Float32Array(TN * TN), tH = new Float32Array(TN * TN), tR = new Float32Array(TN * TN);
const treeTop = new Float32Array(N * N);   // canopy height per cell, used only for shadows
const treeDmg = new Float32Array(TN * TN), treeStress = new Float32Array(TN * TN);   // broken branches (0..1) and current strain
function uploadCells(x0, y0, w, h) {               // send a patch of changed terrain to the GPU
  if (!GLR) return;
  const g = new Float32Array(w * h), c = new Float32Array(w * h * 4), u = new Float32Array(w * h * 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y0 + y) * N + x0 + x, k = y * w + x;
    g[k] = ground[i]; c.set([kind[i], mat[i], kind[i] === 2 ? gRoof[i] : sH[i], gFloor[i]], k * 4); u[k * 2] = upLo[i]; u[k * 2 + 1] = upHi[i];
  }
  gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tGround); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, h, gl.RED, gl.FLOAT, g);
  gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tCell); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, h, gl.RGBA, gl.FLOAT, c);
  gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tUpper); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, h, gl.RG, gl.FLOAT, u);
}
function gAt(x, y) { return ground[Math.min(N - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))]; }

// The keep is the watchtower: a door facing the courtyard, a stone spiral stair inside, and a flat lookout floor on top
// with one opening where the stair comes up (a railing along its open edge), where the watchman stands.
// The stair fills the tower's square inside, pillar to walls, so there is nowhere to fall. Step i (0..STAIR_STEPS-1)
// rises to (i + 1) * STAIR_RISE over a sixteenth of a turn. The terrain holds one floor per cell, so the stair and the
// lookout floor are their own shape: drawn by stairSDF in gpu.js, walked on through towerStairs in player.js.
const TOWER = { on: false, x: 0, y: 0, base: 0, floor: 0, top: 0 };
const STAIR_RISE = 0.3, STAIR_STEPS = 50, STAIR_R0 = 0.42, STAIR_HALF = 2.5, STAIR_START = Math.PI / 2;
const STAIR_TOP = STAIR_RISE * STAIR_STEPS, STAIR_SLAB = 0.2;                     // the lookout floor: its top, and its thickness
const STAIR_OPEN = Math.floor((STAIR_TOP - STAIR_SLAB - HEIGHT - 0.05) / STAIR_RISE) - 1;   // first step under the opening: the last one with room
// to stand under the floor, so the floor's edge clears your head as you step from it to the next (headroom is checked at your feet)
const STAIR_OPEN_F0 = (STAIR_OPEN / 16) % 1, STAIR_OPEN_SPAN = (STAIR_STEPS - STAIR_OPEN) / 16;   // the opening, in turns from STAIR_START
function stairTurn(x, y) { let f = (Math.atan2(y - TOWER.y, x - TOWER.x) - STAIR_START) / (2 * Math.PI); return f - Math.floor(f); }
function inStairOpening(x, y) { let u = stairTurn(x, y) - STAIR_OPEN_F0; u -= Math.floor(u); return u < STAIR_OPEN_SPAN; }
function buildCastle(cx, cy, base, onIsland) {   // curtain wall, arched gate, stairs and keep around (cx, cy)
  for (let y = cy - 23; y <= cy + 23; y++) for (let x = cx - 23; x <= cx + 23; x++) {
    const i = y * N + x, dx = x - cx, dy = y - cy, r = Math.max(Math.abs(dx), Math.abs(dy));
    if (onIsland) {                                  // floating castle: walls are part of the island's top surface
      if (r <= 22) { upHi[i] = base; mat[i] = r < 20 ? 5 : 4; }
      if (r >= 20 && r <= 22 && !(dy >= 20 && Math.abs(dx) <= 3)) upHi[i] = base + WALL + ((r === 22 && ((dx + dy) >> 1 & 1)) ? 1.2 : 0);
      if (Math.abs(dx) <= 3 && dy >= -12 && dy <= -6) upHi[i] = base + 16;
      continue;
    }
    if (r < 20) { ground[i] = base; mat[i] = 5; }
    if (r >= 20 && r <= 22) {
      kind[i] = 1; mat[i] = 4; sH[i] = base + WALL;
      if (r === 22 && ((dx + dy) >> 1 & 1)) sH[i] += 1.2;
    }
    if (dy >= 20 && dy <= 22 && Math.abs(dx) <= 3) { kind[i] = 2; gid[i] = 0; mat[i] = 4; gFloor[i] = base; gRoof[i] = base + WALL; ground[i] = base; }
    if (dx >= 17 && dx <= 19 && dy >= 2 && dy <= 19) { kind[i] = 1; mat[i] = 4; sH[i] = base + Math.min(WALL, dy - 1); }
    if (Math.abs(dx) <= 3 && dy >= -12 && dy <= -6) { kind[i] = 1; mat[i] = 4; sH[i] = base + 16.4 + ((Math.abs(dx) === 3 || dy === -12 || dy === -6) && ((dx + dy) & 1) ? 0.7 : 0); }
  }
  if (onIsland) return;
  Object.assign(TOWER, { on: true, x: cx + 0.5, y: cy - 8.5, base, floor: base + STAIR_TOP, top: base + STAIR_TOP });
  for (let y = cy - 11; y <= cy - 7; y++) for (let x = cx - 2; x <= cx + 2; x++) {   // hollow inside (stair and lookout floor: see above)
    const i = y * N + x; kind[i] = 0; sH[i] = 0; ground[i] = base; mat[i] = 4;
  }
  for (let x = cx - 1; x <= cx + 1; x++) {           // the door, facing the courtyard: wall above it
    const i = (cy - 6) * N + x; kind[i] = 0; sH[i] = 0; ground[i] = base; mat[i] = 4; upLo[i] = base + 2.8; upHi[i] = base + 16.4;
  }
}
function flattenSpawn(h, rad) {                  // a flat clearing at the map centre for the arrival portal
  for (let y = C - rad - 12; y <= C + rad + 12; y++) for (let x = C - rad - 12; x <= C + rad + 12; x++) {
    const i = y * N + x, r = Math.hypot(x - C, y - C), t = smooth(rad, rad + 12, r);
    ground[i] = h * (1 - t) + ground[i] * t; if (r < rad) mat[i] = 5;
  }
}
function generateZone(z) {
  zone = z;
  ground.fill(0); kind.fill(0); sH.fill(0); mat.fill(0); gid.fill(-1); gFloor.fill(0); gRoof.fill(0);
  upLo.fill(0); upHi.fill(0); treeTop.fill(0); tType.fill(0);
  anthills.length = 0; pyramids.length = 0; nestOwner.fill(-1); TOWER.on = false; for (const k in zoneSites) delete zoneSites[k];
  const seed = ZONES[z].id * 1013;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = x - C, dy = y - C, r = Math.max(Math.abs(dx), Math.abs(dy));
    const sx = x + seed, sy = y - seed;
    const ridge = 1 - Math.abs(2 * fbm(sx / 90 + 11, sy / 90 + 5) - 1);
    let h;
    if (z === 'grass') {
      h = 2 + fbm(x / 48 + 3.1, y / 48 + 7.7) * 22 + ridge * ridge * 22;
      h += smooth(0.4, 0.75, fbm(x / 260 + 40, y / 260 + 9)) * ridge * 26;
      h = BASE * (1 - smooth(30, 120, r)) + h * smooth(30, 120, r);
    } else if (z === 'forest') {                    // lush hills cut by winding rivers
      h = 10 + fbm(sx / 40, sy / 40) * 16 + ridge * 10;
      const river = Math.abs(fbm(sx / 150 + 3, sy / 150 + 8) - 0.5);
      if (river < 0.035) h = Math.min(h, 5 + river * 60);
    } else if (z === 'volcano') {                   // basalt badlands, lava rivers and one great peak
      h = 9 + fbm(sx / 50, sy / 50) * 14 + ridge * ridge * 16;
      const river = Math.abs(fbm(sx / 120 + 7, sy / 120 + 2) - 0.5);
      if (river < 0.03) h = Math.min(h, 4);
      const pr = Math.hypot(x - (C + 230), y - (C - 210));
      if (pr < 130) {                               // the dragon's peak: a cone with a crater you can drop into
        const cone = 78 * (1 - pr / 130) ** 1.3 + 10;
        h = Math.max(h, pr < 16 ? 46 : cone);
      }
    } else if (z === 'ice') {                       // snowfields, frozen lakes and crevasses
      h = 8 + fbm(sx / 70, sy / 70) * 20 + ridge * ridge * 18;
      const crev = Math.abs(fbm(sx / 60 + 1, sy / 200 + 4) - 0.5);
      if (crev < 0.012 && r > 30) h -= 9;
    } else if (z === 'desert') {                    // dunes, the odd oasis
      h = 11 + Math.sin(sx / 23 + fbm(sx / 60, sy / 60) * 6) * 2.5 + fbm(sx / 120, sy / 120) * 12;
      if (fbm(sx / 90 + 9, sy / 90 + 1) < 0.24) h = Math.min(h, 6);
    } else if (z === 'sky') {                       // land far below, a crater where the castle stood
      h = 16 + fbm(sx / 60, sy / 60) * 10;
      const cr = Math.hypot(dx, dy), bowl = 6 + 18 * (cr / 100) ** 2;          // the crater where the city stood
      h = bowl * (1 - smooth(85, 110, cr)) + h * smooth(85, 110, cr);
    } else {                                        // underground: cave floors
      h = 6 + fbm(sx / 30, sy / 30) * 8;
      const lake = fbm(sx / 80 + 21, sy / 80 + 4);
      if (lake < 0.33) h = Math.min(h, 1.5 + (lake / 0.33) * 5);       // flooded caverns: deep enough to swim and dive
    }
    const edge = Math.min(x, y, N - 1 - x, N - 1 - y);
    if (z !== 'under') h = 2 + (h - 2) * smooth(0, 70, edge);
    ground[i] = h;
    if (z === 'grass' && kind[i] === 0 && Math.abs(dx) <= 2 && dy > 22 && dy < 60) mat[i] = 5;     // the road
  }
  if (z === 'grass') buildCastle(C, C, BASE, false);
  else if (z !== 'sky' && z !== 'under') flattenSpawn(z === 'desert' ? 12 : z === 'volcano' ? 14 : 13, 14);
  // natural materials + slope
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    if (kind[i] !== 0 || mat[i] === 5 || mat[i] === 4) continue;
    const gx = (gAt(x + 1, y) - gAt(x - 1, y)) / 2, gy = (gAt(x, y + 1) - gAt(x, y - 1)) / 2;
    const slope = Math.hypot(gx, gy);
    mat[i] = ground[i] < WATER + 0.7 ? 2 : slope > (z === 'desert' ? 2 : 1.1) ? 1 : 0;
  }
  if (z === 'sky') {
    // The city was torn out of the ground. Below: a crater with its foundations. Above: its districts as islands.
    // Island cells are solid between an underside (upLo) and their top (upHi); ground is always the land below.
    const ISL = SKY_DISTRICTS;
    const raiseIsland = (cx, cy, R, top, matTop, lumpy) => {
      for (let y = Math.floor(cy - R - 1); y <= cy + R + 1; y++) for (let x = Math.floor(cx - R - 1); x <= cx + R + 1; x++) {
        const i = y * N + x, r = Math.hypot(x + .5 - cx, y + .5 - cy); if (r > R) continue;
        upHi[i] = top + (lumpy ? vnoise(x / 5, y / 5) * 1.2 : 0); upLo[i] = top - 3 - (R * 0.9) * (1 - (r / R) ** 1.6); mat[i] = matTop;
      }
    };
    for (const d of ISL) raiseIsland(C + d.x, C + d.y, d.r, d.top, d.paved ? 4 : 0, !d.paved);
    // rope bridges between districts; broken ones leave a gap you cross with the hook
    for (const [a1, b1, broken] of SKY_BRIDGES) {
      const A = ISL.find(d => d.id === a1), B = ISL.find(d => d.id === b1);
      const ax = C + A.x, ay = C + A.y, bx = C + B.x, by = C + B.y, L = Math.hypot(bx - ax, by - ay);
      for (let t = 0; t <= 1; t += 0.5 / L) {
        if (broken && Math.abs(t - 0.5) < 5 / L) continue;
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        if (Math.hypot(x - ax, y - ay) < A.r - 1 || Math.hypot(x - bx, y - by) < B.r - 1) continue;
        const top = A.top + (B.top - A.top) * t, nx = -(by - ay) / L, ny = (bx - ax) / L;
        for (let w = -1; w <= 1; w++) { const i = Math.floor(y + ny * w) * N + Math.floor(x + nx * w); upHi[i] = top; upLo[i] = top - 0.6; mat[i] = 5; }
      }
    }
    // floating rubble rising from the crater floor toward Gate Isle
    for (const [dx, dy, top] of SKY_DEBRIS) raiseIsland(C + dx, C + dy, 3.2, top, 1, false);
    // the anchor chains still hang from three districts down to the ground
    for (const [id, ang] of SKY_CHAINS) {
      const d = ISL.find(q => q.id === id), x = Math.floor(C + d.x + Math.cos(ang) * (d.r + 1)), y = Math.floor(C + d.y + Math.sin(ang) * (d.r + 1)), i = y * N + x;
      kind[i] = 1; mat[i] = 7; sH[i] = d.top - 0.3; upLo[i] = 0;
    }
    // district ruins: the Keep is the old castle; houses on Homes; a ring of pillars around the Laboratory
    const keep = ISL.find(d => d.id === 'keep'); buildCastle(C + keep.x, C + keep.y, keep.top, true);
    const homes = ISL.find(d => d.id === 'homes');
    for (let k = 0; k < 6; k++) {
      const hx = Math.floor(C + homes.x + (k % 3 - 1) * 8), hy = Math.floor(C + homes.y + (k < 3 ? -5 : 5));
      for (let y = hy - 2; y <= hy + 2; y++) for (let x = hx - 3; x <= hx + 3; x++) {
        const edge = x === hx - 3 || x === hx + 3 || y === hy - 2 || y === hy + 2, door = y === hy + 2 && x === hx;
        if (edge && !door && hash(x, y) > 0.2) { const i = y * N + x; upHi[i] += 1.6 + hash(y, x) * 1.6; mat[i] = 4; }
      }
    }
    const lab = ISL.find(d => d.id === 'lab');
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, x = Math.floor(C + lab.x + Math.cos(a) * 9), y = Math.floor(C + lab.y + Math.sin(a) * 9);
      for (let yy = y; yy <= y + 1; yy++) for (let xx = x; xx <= x + 1; xx++) { const i = yy * N + xx; upHi[i] += 4 + hash(xx, yy) * 4; mat[i] = 4; } }
    // the old foundations on the crater floor, and the fallen bell tower
    for (let y = C - 90; y <= C + 90; y++) for (let x = C - 90; x <= C + 90; x++) {
      const i = y * N + x, cr = Math.hypot(x - C, y - C);
      if (cr < 38 || cr > 85 || upLo[i] || kind[i]) continue;
      if (SKY_CHAINS.some(([id, ang]) => { const d = ISL.find(q => q.id === id); return Math.hypot(x - (C + d.x + Math.cos(ang) * (d.r + 1)), y - (C + d.y + Math.sin(ang) * (d.r + 1))) < 9; })) continue;   // room to climb
      const gx = ((x - C) % 14 + 14) % 14, gy = ((y - C) % 12 + 12) % 12;
      if ((gx === 0 || gy === 0) && hash(Math.floor((x - C) / 14), Math.floor((y - C) / 12)) > 0.35 && hash(x, y) > 0.3) { kind[i] = 1; mat[i] = 4; sH[i] = ground[i] + 0.6 + hash(y, x) * 1.6; }
    }
    for (let t = 0; t < 16; t++) { const x = C - 52 + t, y = C + 30 + Math.floor(t * 0.4), i = y * N + x; kind[i] = 1; mat[i] = 4; sH[i] = ground[i] + 2.5 - t * 0.08; }
    zoneSites.keep = { x: C + lab.x + 0.5, y: C + lab.y + 0.5, z: lab.top };         // the fallen angel waits at the Laboratory
    const gate = ISL.find(d => d.id === 'gate'); zoneSites.gateIsle = { x: C + gate.x, y: C + gate.y, z: gate.top };
    const market = ISL.find(d => d.id === 'market'); zoneSites.market = { x: C + market.x, y: C + market.y, r: market.r };
  }
  if (z === 'under') {
    // Caves: solid above a ceiling (upLo .. upHi = 1e4). Pillars where the cave pinches shut.
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, cr = Math.hypot(x - C, y - C);
      let room = 3 + fbm(x / 26 + 50, y / 26 + 20) * 18;
      const hall = Math.hypot(x - (C - 140), y - (C + 90)), lair = Math.hypot(x - (C + 220), y - (C + 200));
      if (cr < 22) room = Math.max(room, 9);
      if (hall < 45) room = Math.max(room, 14);                 // the dwarf hall
      const camp = Math.hypot(x - CAMP[0], y - CAMP[1]);
      if (camp < 11) { room = Math.max(room, 9); if (camp < 8) ground[i] = Math.max(ground[i], WATER + 0.4 - Math.max(0, camp - 6) * 0.3); }   // a dwarf mining camp near where you arrive, on a dry floor
      if (segDist(x, y, C, C, CAMP[0], CAMP[1]) < 3.5 || segDist(x, y, CAMP[0], CAMP[1], C - 140, C + 90) < 3) room = Math.max(room, 6.5);   // tunnels: arrival -> camp -> hall
      if (lair < 40) room = Math.max(room, 24);                 // the machine's lair
      if (room < 4.2 && cr > 22) { kind[i] = 1; sH[i] = 1000; mat[i] = 1; continue; }
      upLo[i] = ground[i] + room; upHi[i] = 1e4;
      if (mat[i] === 0) mat[i] = 6;                              // cave floor
    }
    flattenSpawn(8, 12);
    zoneSites.camp = { x: CAMP[0], y: CAMP[1] }; zoneSites.hall = { x: C - 140, y: C + 90 }; zoneSites.lair = { x: C + 220, y: C + 200 };
  }
  if (z === 'desert') {
    // Pyramids: stepped stone; the largest has a corridor and a burial chamber inside.
    for (const [px0, py0, hw] of [[C + 160, C - 120, 26], [C - 190, C - 60, 18], [C + 40, C + 210, 14]]) {
      const g0 = ground[py0 * N + px0];
      pyramids.push({ x: px0 + 0.5, y: py0 + 0.5, hw, base: g0 });
      for (let y = py0 - hw; y <= py0 + hw; y++) for (let x = px0 - hw; x <= px0 + hw; x++) {
        const i = y * N + x, d = Math.max(Math.abs(x - px0), Math.abs(y - py0));
        kind[i] = 1; mat[i] = 4; sH[i] = g0 + (hw - d + 1) * 1.0 - ((hw - d) % 2) * 0.0;
        ground[i] = g0;
      }
      if (hw === 26) {                                            // the corridor and chamber of the largest
        for (let y = py0 - 6; y <= py0 + hw + 1; y++) for (let x = px0 - 1; x <= px0 + 1; x++) {
          const i = y * N + x; const top = kind[i] === 1 ? sH[i] : g0 + 4; kind[i] = 0; ground[i] = g0; mat[i] = 4; upLo[i] = g0 + 3.5; upHi[i] = Math.max(top, g0 + 5);
        }
        for (let y = py0 - 8; y <= py0 + 8; y++) for (let x = px0 - 8; x <= px0 + 8; x++) {
          const i = y * N + x; kind[i] = 0; ground[i] = g0; mat[i] = 4; upLo[i] = g0 + 7; upHi[i] = sH[i] || g0 + 20;
          if (!upHi[i] || upHi[i] < g0 + 8) upHi[i] = g0 + 8 + (26 - Math.max(Math.abs(x - px0), Math.abs(y - py0)));
        }
        zoneSites.chamber = { x: px0 + 0.5, y: py0 + 0.5, z: g0 };
      }
    }
  }
  if (z === 'volcano') zoneSites.peak = { x: C + 230, y: C - 210, z: 46 };
  if (z === 'ice') zoneSites.ruin = { x: C - 220, y: C + 180 };

  if (z === 'ice') {                                // a ruined ice keep where the banshee waits
    const rx = C - 220, ry = C + 180, g0 = ground[ry * N + rx];
    for (let y = ry - 14; y <= ry + 14; y++) for (let x = rx - 14; x <= rx + 14; x++) {
      const i = y * N + x, d = Math.max(Math.abs(x - rx), Math.abs(y - ry));
      ground[i] = g0; mat[i] = 0;
      if (d >= 12 && d <= 13 && hash(x, y) > 0.25 && !(Math.abs(x - rx) <= 2 && y > ry)) { kind[i] = 1; mat[i] = 4; sH[i] = g0 + 3 + hash(y, x) * 6; }
    }
  }
  if (z === 'grass') {
    // Anthills in open grassland, 45-220 m from the castle: a mound over a nest (see nest.js). Each is an ant colony's home.
    for (let k = 0; k < 600 && anthills.length < 7; k++) {
      const a = hash(k, 77) * Math.PI * 2, r = 45 + hash(k, 91) * 175;
      const x = Math.round(C + Math.cos(a) * r), y = Math.round(C + Math.sin(a) * r), i = y * N + x;
      if (kind[i] !== 0 || mat[i] !== 0 || ground[i] < WATER + 1.5) continue;
      if (Math.abs(gAt(x + 3, y) - gAt(x - 3, y)) > 2 || Math.abs(gAt(x, y + 3) - gAt(x, y - 3)) > 2) continue;
      if (anthills.some(h => Math.hypot(h.x - x, h.y - y) < 40)) continue;
      anthills.push({ x: x + 0.5, y: y + 0.5 });
      buildAnthill(anthills[anthills.length - 1], anthills.length - 1);
    }
  }
  placeTrees(z);
}
function placeTrees(z) {
  treeDmg.fill(0); treeStress.fill(0);
  const clear = z === 'grass' ? 34 : 18;
  for (let by = 0; by < TN; by++) for (let bx = 0; bx < TN; bx++) {
    const b = by * TN + bx, r0 = hash(bx * 7 + 1 + ZONES[z].id, by * 13 + 5), r1 = hash(bx + 99, by + 3), r2 = hash(bx * 3 + 11, by * 5 + 17);
    const cx = bx * TB + 1.8 + r1 * 1.4, cy = by * TB + 1.8 + r2 * 1.4, ix = cx | 0, iy = cy | 0, i = iy * N + ix;
    const wantMat = z === 'under' ? 6 : 0;
    if (kind[i] !== 0 || mat[i] !== wantMat || upLo[i] && z !== 'sky' && z !== 'under') continue;
    if (Math.max(Math.abs(ix - C), Math.abs(iy - C)) < clear) continue;
    if (anthills.some(h => Math.hypot(h.x - cx, h.y - cy) < NEST.maxR * 1.2 + 2)) continue;   // room for the mound to grow
    if (z === 'sky' && !upLo[i]) continue;                               // trees only grow on the islands
    const forest = fbm(cx / 110 + 50 + ZONES[z].id * 17, cy / 110 + 20);
    const g = z === 'sky' ? upHi[i] : bilerp(cx, cy);
    let t = 0, H = 0, R = 0;
    if (z === 'grass' || z === 'sky') {
      if (r0 < (forest - 0.42) * 2.6) t = g > 22 || forest > 0.6 ? 1 : (r1 < 0.6 ? 1 : 2);
      else if (r0 > 0.93) t = 3; else if (r0 > 0.88) t = 2;
    } else if (z === 'forest') {                     // rainforest: almost every block holds something
      if (r0 < 0.12) t = 4; else if (r0 < 0.27) t = 5; else if (r0 < 0.80) t = 2; else if (r0 < 0.96) t = 3;
    } else if (z === 'ice') { if (r0 < (forest - 0.45) * 2) t = 1; }
    else if (z === 'volcano') { if (r0 < 0.04) t = 1; }            // a few charred trunks
    else if (z === 'desert') { if (g < WATER + 2.5 && r0 < 0.5) t = 2; else if (r0 < 0.02) t = 3; }
    else if (z === 'under') { if (r0 < 0.06) t = 3; }              // glowing crystals
    if (!t) continue;
    H = t === 1 ? 9 + r2 * 7 : t === 2 ? 6 + r2 * 3 : 0.8 + r2 * 0.5;
    R = t === 1 ? 1.4 + r1 * 0.35 : t === 2 ? 1.75 : 0.75 + r1 * 0.3;
    if (z === 'forest') {                                            // rainforest storeys: emergents, canopy, palms, ferns
      if (t === 4) { H = 25 + r2 * 7; R = 3.4 + r1 * 0.6; }
      if (t === 2) { H = 13 + r2 * 7; R = 2.2 + r1 * 0.5; }
      if (t === 5) { H = 8 + r2 * 4; R = 1.8; }
      if (t === 3) { H = 0.9 + r2 * 0.7; R = 1.1 + r1 * 0.5; }
    }
    if (z === 'under') H = 1.2 + r2 * 1.6;
    tType[b] = t; tX[b] = cx; tY[b] = cy; tG[b] = g; tH[b] = H; tR[b] = R;
    for (let y = iy - 2; y <= iy + 2; y++) for (let x = ix - 2; x <= ix + 2; x++) {
      const rr = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (rr < R) treeTop[y * N + x] = Math.max(treeTop[y * N + x], g + H * (t === 1 ? 1 - 0.75 * rr / R : 1));
    }
  }
}
generateZone('grass');

// lighting with terrain + structure + tree shadows
const SUN = (() => { const v = [0.45, 0.6, 0.48], l = Math.hypot(...v); return v.map(a => a / l); })();
const [SX, SY, SZ] = SUN, SH_ = Math.hypot(SX, SY);
function topH(i) { return kind[i] === 1 ? sH[i] : kind[i] === 2 ? gRoof[i] : upLo[i] ? Math.max(upHi[i], ground[i], WATER) : Math.max(ground[i], WATER); }
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const i = y * N + x;
  let nx = 0, ny = 0, nz = 1;
  if (kind[i] === 0) {
    nx = -(gAt(x + 1, y) - gAt(x - 1, y)) / 2; ny = -(gAt(x, y + 1) - gAt(x, y - 1)) / 2;
    const l = Math.hypot(nx, ny, 1); nx /= l; ny /= l; nz = 1 / l;
  }
  let L = Math.max(0, nx * SX + ny * SY + nz * SZ);
  const t0 = topH(i) + 0.05;
  for (let s = 0.7; s < 90; s += 0.5) {
    const cx = Math.floor(x + 0.5 + SX / SH_ * s), cy = Math.floor(y + 0.5 + SY / SH_ * s);
    if (cx < 0 || cy < 0 || cx >= N || cy >= N) break;
    const z = t0 + SZ / SH_ * s;
    if (z > MAXH) break;
    const j = cy * N + cx;
    if (topH(j) > z || treeTop[j] > z) { L *= 0.3; break; }
  }
  light[i] = 0.18 + 0.82 * L;
}

// --- building blocks (voxels) -------------------------------------------------
// A true-3D layer on top of the heightmap: one-unit blocks anywhere on the map, from z = 0 up to VZ.
// Stored sparsely in VCS x VCS x VZ chunks, made the first time you build in one; the GPU keeps them in a 3D atlas
// of VOX_SLOTS chunks plus a map-wide index saying which chunk sits where (see voxAt in gpu.js).
// Cell coords are world coords (VOX_X/Y/Z are 0): cell [x, y, z] is the block from (x, y, z) to (x+1, y+1, z+1).
// 0 empty, then the hotbar: 1 stone brick, 2 wood planks, 3 glass, 4 cobblestone, 5 dirt, 6 leaves,
// 7 sandstone, 8 dark planks, 9 glowstone.
const VCS = 16, VZ = 128, VX = N, VY = N, VOX_X = 0, VOX_Y = 0, VOX_Z = 0, VCN = N / VCS, VOX_SLOTS = 256, VOX_AW = 16;
const voxChunks = new Map();                               // chunk index (cy * VCN + cx) -> { data, slot, count }
let voxSlotsUsed = 0;
const BLOCKS = ['', 'stone brick', 'wood planks', 'glass', 'cobblestone', 'dirt', 'leaves', 'sandstone', 'dark planks', 'glowstone'];
const BLOCK_SWATCH = ['', '#b4ab9c', '#a06c3a', '#bfe0ea', '#8d8a85', '#74522f', '#3f7a2c', '#d9c08a', '#55361c', '#ffd77a'];
let blockSel = 1;
const voxKey = (x, y) => (y >> 4) * VCN + (x >> 4), voxOff = (x, y, z) => (z * VCS + (y & 15)) * VCS + (x & 15);
function voxGet(x, y, z) {                                 // block id in cell (x, y, z), 0 for none
  if (x < 0 || y < 0 || z < 0 || x >= VX || y >= VY || z >= VZ) return 0;
  const ch = voxChunks.get(voxKey(x, y));
  return ch ? ch.data[voxOff(x, y, z)] : 0;
}
function voxCell(wx, wy, wz) {                             // cell coords of a world point, or null off the map / too high
  const x = Math.floor(wx) - VOX_X, y = Math.floor(wy) - VOX_Y, z = Math.floor(wz) - VOX_Z;
  return x < 0 || y < 0 || z < 0 || x >= VX || y >= VY || z >= VZ ? null : [x, y, z];
}
const voxAny = () => [...voxChunks.values()].some(ch => ch.count > 0);
function voxClear() { voxChunks.clear(); voxSlotsUsed = 0; }
function voxSnapshot() {                                   // what's built here, to bring back later (the grassland, across portal trips)
  const m = new Map(); for (const [k, ch] of voxChunks) if (ch.count) m.set(k, { data: ch.data.slice(), slot: 0, count: ch.count }); return m;
}
function voxRestore(m) { voxClear(); for (const [k, ch] of m) voxChunks.set(k, { data: ch.data.slice(), slot: voxSlotsUsed++, count: ch.count }); }
// Builds only last for the current run: every session starts with just the castle, terrain and trees.
try { localStorage.removeItem('asciiGate.voxels.v1'); } catch (e) {}   // drop builds saved by earlier versions
