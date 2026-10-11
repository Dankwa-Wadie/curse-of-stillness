"use strict";
// ASCII renderer and idle presentation.

// --- renderer ----------------------------------------------------------------
// Column state shared with carve()/shadeRow() to keep the inner loop allocation-free.
let sp = new Int16Array(256), tmp = new Int16Array(256), nsp = 0;
let hor = 0, sc = 0, cC = 0, cD = 0, cWX = 0, cWY = 0, cM = 0, cL = 0, cH = 0, cU = 0, cR = 0,
    cThr = 0, cThrU = 0, cSL = 0, cFA = 0, cMode = 0, JX = 0.5, JY = 0;

function put(idx, ch, r, g, b) {
  const f = cD < FOG_START ? 0 : Math.min(1, Math.pow((cD - FOG_START) / (MAXD - FOG_START), 1.25));
  och[idx] = ch;
  oR[idx] = r + (FOG[0] - r) * f; oG[idx] = g + (FOG[1] - g) * f; oB[idx] = b + (FOG[2] - b) * f;
}

function shadeRow(r) {
  const idx = r * cols + cC, z = pz - (r + 0.5 - hor) * cD / sc;
  let face;
  if (cMode === 0) face = cH - z < cThr ? 0 : 1;
  else face = (pz < cU && z - cU < cThrU) ? 2 : (cR - z < cThr ? 0 : 1);
  const wx = cWX, wy = cWY, m = cM;
  if (face === 0) {
    const n = hash(Math.floor(wx * 3), Math.floor(wy * 3)), L = cL, b = L * (0.75 + 0.5 * n);
    switch (m) {
      case 0: { const v = 0.85 + 0.3 * hash(Math.floor(wx / 3), Math.floor(wy / 3)); put(idx, pick(GRASS, b), 62 * v * (0.25 + L), 168 * v * (0.25 + L), 48 * v * (0.25 + L)); break; }
      case 1: put(idx, pick(ROCK, b), 130 * (0.3 + L), 124 * (0.3 + L), 112 * (0.3 + L)); break;
      case 2: put(idx, pick(SAND, b), 214 * (0.3 + L), 186 * (0.3 + L), 118 * (0.3 + L)); break;
      case 3: {
        const w = 0.5 + 0.5 * Math.sin(wx * 1.7 + T * 1.5) * Math.sin(wy * 1.3 - T * 1.1);
        put(idx, w > 0.72 ? C_TIL : w > 0.4 ? C_DASH : C_DOT, 45 + 45 * w * L, 105 + 55 * w * L, 175 + 60 * w * L); break;
      }
      case 4: {
        const fx = frac(wx), fy = frac(wy), mort = fx < 0.08 || fy < 0.08;
        put(idx, mort ? (fx < 0.08 && fy < 0.08 ? C_PLUS : C_DOT) : pick(FLAG, b),
            150 * (0.3 + L), 144 * (0.3 + L), 132 * (0.3 + L)); break;
      }
      case 6: put(idx, pick(BARK, b), 95 * (0.3 + L), 66 * (0.3 + L), 40 * (0.3 + L)); break;
      case 7: put(idx, pick(NEEDLE, b), 30 * (0.25 + L), 95 * (0.25 + L), 45 * (0.25 + L)); break;
      case 8: put(idx, pick(LEAF, b), 55 * (0.25 + L), 130 * (0.25 + L), 40 * (0.25 + L)); break;
      case 9: put(idx, pick(LEAF, b), 50 * (0.25 + L), 120 * (0.25 + L), 42 * (0.25 + L)); break;
      default: put(idx, pick(DIRT, b), 150 * (0.3 + L), 108 * (0.3 + L), 66 * (0.3 + L));
    }
  } else if (face === 1) {
    const L = cSL;
    if (m === 4) {                                    // brick face
      const u = cFA === 0 ? wy : wx, row = Math.floor(z * 2.5), bu = u * 1.2 + (row & 1) * 0.5;
      const mh = frac(z * 2.5) < 0.18, mv = frac(bu) < 0.1;
      const n = hash(Math.floor(bu), row);
      put(idx, mh ? C_US : mv ? C_BAR : pick(BRICK, L * (0.7 + 0.5 * n)),
          165 * (0.25 + L), 152 * (0.25 + L), 135 * (0.25 + L));
    } else if (m === 3) {
      put(idx, C_TIL, 45, 95, 165);
    } else if (m === 6) {                             // trunk: vertical bark
      const n = hash(Math.floor((wx + wy) * 6), Math.floor(z * 2));
      put(idx, n > 0.5 ? C_BAR : CODE('!'), 90 * (0.3 + L), 60 * (0.3 + L), 36 * (0.3 + L));
    } else if (m >= 7) {                              // canopy sides: tiers of foliage
      const n = hash(Math.floor((wx + wy) * 3), Math.floor(z * 2.5)), tier = frac(z * 0.7) < 0.2 ? 0.65 : 1;
      const base = m === 7 ? [30, 95, 45] : [55, 130, 40], v = L * tier * (0.75 + 0.5 * n);
      put(idx, pick(m === 7 ? NEEDLE : LEAF, v), base[0] * (0.25 + v), base[1] * (0.25 + v), base[2] * (0.25 + v));
    } else {                                          // natural cliff face
      const n = hash(Math.floor((cFA === 0 ? wy : wx) * 3), Math.floor(z * 3));
      put(idx, pick(ROCK, L * (0.6 + 0.6 * n)), 120 * (0.25 + L), 112 * (0.25 + L), 100 * (0.25 + L));
    }
  } else if (m >= 7) {                                // canopy underside: dark, dappled
    const n = hash(Math.floor(wx * 4), Math.floor(wy * 4));
    put(idx, n > 0.6 ? CODE('%') : CODE('#'), m === 7 ? 18 : 30, m === 7 ? 55 : 70, m === 7 ? 28 : 26);
  } else {                                            // arch underside (soffit)
    const v = frac(wx * 1.4) < 0.14;
    put(idx, v ? C_BAR : C_EQ, 95, 88, 82);
  }
}

// Fill rows [top,bot) that are still open in this column, then remove them from the spans.
function carve(top, bot) {
  const s = Math.max(0, Math.ceil(top - 0.5)), e = Math.min(rows, Math.ceil(bot - 0.5));
  if (e <= s) return;
  let m = 0;
  for (let j = 0; j < nsp; j++) {
    const a = sp[2 * j], b = sp[2 * j + 1];
    if (b <= s || a >= e) { tmp[2 * m] = a; tmp[2 * m + 1] = b; m++; continue; }
    const lo = Math.max(a, s), hi = Math.min(b, e);
    for (let r = lo; r < hi; r++) shadeRow(r);
    if (lo > a) { tmp[2 * m] = a; tmp[2 * m + 1] = lo; m++; }
    if (hi < b) { tmp[2 * m] = hi; tmp[2 * m + 1] = b; m++; }
  }
  const t = sp; sp = tmp; tmp = t; nsp = m;
}

const SUN_AZ = Math.atan2(SY, SX), SUN_EL = Math.asin(SZ);
function sky(c, rx, ry) {
  const az = Math.atan2(ry, rx);
  for (let j = 0; j < nsp; j++) for (let r = sp[2 * j]; r < sp[2 * j + 1]; r++) {
    const idx = r * cols + c, e = (hor - (r + 0.5)) / sc;
    if (e < 0) { och[idx] = C_DOT; oR[idx] = FOG[0]; oG[idx] = FOG[1]; oB[idx] = FOG[2]; continue; }
    const t = Math.min(1, e * 1.6), el = Math.atan(e);
    let da = az - SUN_AZ; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
    const sd = Math.hypot(da * Math.cos(el), el - SUN_EL);
    let rr = FOG[0] + (52 - FOG[0]) * t, gg = FOG[1] + (104 - FOG[1]) * t, bb = FOG[2] + (205 - FOG[2]) * t;
    let ch = e < 0.08 ? C_DASH : e < 0.35 ? C_COL : C_DOT;
    const cl = vnoise(az * 5 + T * 0.03, e * 9) * 0.7 + vnoise(az * 13, e * 25) * 0.3;
    if (cl > 0.56 && e > 0.03) {                     // chunky clouds: dense core, speckled edge
      const core = (cl - 0.56) / 0.2, speck = hash(r * 7 + 1, c * 3 + ((T * 2) | 0));
      if (core > 0.5 || speck < core * 1.6) { ch = core > 0.8 ? CODE('@') : core > 0.5 ? CODE('#') : C_COL; const w = Math.min(255, 200 + core * 60); rr = w; gg = w; bb = Math.min(255, w + 8); }
    }
    if (sd < 0.035) { ch = CODE('@'); rr = 255; gg = 245; bb = 200; }
    else if (sd < 0.07) { ch = CODE('O'); rr = 255; gg = 225; bb = 150; }
    else if (sd < 0.16) { ch = CODE('*'); const k = 1 - sd / 0.16; rr += (255 - rr) * k; gg += (220 - gg) * k; bb += (150 - bb) * k; }
    och[idx] = ch; oR[idx] = rr; oG[idx] = gg; oB[idx] = bb;
  }
}

function render() {
  sc = (cols / 2) / TANH * (cw / chh);
  hor = rows / 2 + pitch * rows + JY;
  const fx = Math.cos(yaw), fy = Math.sin(yaw), plx = -fy * TANH, ply = fx * TANH;
  for (let c = 0; c < cols; c++) {
    const k = 2 * (c + JX) / cols - 1, rx = fx + plx * k, ry = fy + ply * k;
    cC = c; nsp = 1; sp[0] = 0; sp[1] = rows;
    let d = 0.12, dp = 0.12, pix = Math.floor(px), piy = Math.floor(py);
    while (d < MAXD && nsp > 0) {
      if (sp[2 * nsp - 1] <= hor + (pz - MAXH) * sc / d) break;  // nothing left below the tallest possible thing
      const wx = px + rx * d, wy = py + ry * d, ix = Math.floor(wx), iy = Math.floor(wy);
      const iD = sc / d, iP = sc / dp;
      cD = d; cWX = wx; cWY = wy;
      const xf = ix !== pix, yf = iy !== piy;
      cFA = xf && yf ? (Math.abs(rx) > Math.abs(ry) ? 0 : 1) : xf ? 0 : 1;
      const nx = cFA === 0 ? -Math.sign(rx) : 0, ny = cFA === 1 ? -Math.sign(ry) : 0;
      cSL = 0.22 + 0.78 * Math.max(0, nx * SX + ny * SY) / SH_ * 0.9;
      const near = (d - dp) / dp * 1.5;

      let k2 = 0, i = 0, tt = 0, tb = 0, tdx = 0, tdy = 0, tr = 0, tLt = 0, tLs = 0;
      if (ix < 0 || iy < 0 || ix >= N || iy >= N) { cH = WATER; cM = 3; cL = 0.8; }
      else {
        i = iy * N + ix; k2 = kind[i];
        if (k2 === 0) {
          cH = bilerp(wx, wy); cM = mat[i] === MAT_MOUND ? 5 : mat[i]; cL = light[i]; if (cH < WATER) { cH = WATER; cM = 3; }
          tb = (iy / TB | 0) * TN + (ix / TB | 0); tt = tType[tb];
          if (tt) {
            tdx = wx - tX[tb]; tdy = wy - tY[tb]; tr = Math.hypot(tdx, tdy) + 1e-6;
            const shade = light[i] > 0.45 ? 1 : 0.55, lat = (tdx * SX + tdy * SY) / tr;
            if (tt === 3) {                                       // bush: a dome on the ground slab
              if (tr < tR[tb]) { cH = Math.max(cH, tG[tb] + tH[tb] * Math.sqrt(1 - (tr / tR[tb]) ** 2)); cM = 9; cL = shade * (0.45 + 0.55 * SZ); cSL = shade * (0.3 + 0.7 * Math.max(0, lat * 0.8 + SZ * 0.3)); }
              tt = 0;
            } else {
              if (tr < 0.32) { cH = tG[tb] + tH[tb] * 0.8; cM = 6; cSL = 0.3 + 0.7 * Math.max(0, lat); cL = 0.4; }
              if (tr >= tR[tb]) tt = 0;
              else { tLt = shade * (0.4 + 0.6 * SZ); tLs = shade * (0.22 + 0.78 * Math.max(0, lat * (tr / tR[tb]) + SZ * 0.35)); }
            }
          }
        }
        else if (k2 === 1) { cH = sH[i]; cM = 4; cL = light[i]; }
        else { cH = gFloor[i]; cM = 5; cL = 0.22; }
      }
      // lower slab (terrain, structure, or gate floor): [-inf, cH]
      cMode = 0; cThr = Math.max(0.2, Math.abs(pz - cH) * near + 0.05);
      carve(Math.min(hor + (pz - cH) * iD, hor + (pz - cH) * iP), rows);
      // upper slab (gate only): [arch underside, roof]
      if (k2 === 2 && nsp > 0) {
        cMode = 1; cM = 4; cL = light[i]; cR = gRoof[i]; cU = archUnder(gates[gid[i]], wx, wy);
        cThr = Math.max(0.2, Math.abs(pz - cR) * near + 0.05);
        cThrU = Math.max(0.15, Math.abs(cU - pz) * near + 0.05);
        carve(Math.min(hor + (pz - cR) * iD, hor + (pz - cR) * iP),
              Math.max(hor + (pz - cU) * iD, hor + (pz - cU) * iP));
      }
      // canopy slab (trees): pine = cone, leafy tree = squashed sphere
      if (tt && nsp > 0) {
        const g = tG[tb], h = tH[tb], q = tr / tR[tb];
        if (tt === 1) { cU = g + h * 0.28 + q * h * 0.08; cR = g + h * (1 - 0.72 * q); cM = 7; }
        else { const v = Math.sqrt(1 - q * q) * tR[tb] * 1.25, zc = g + h * 0.72; cU = zc - v * 0.75; cR = zc + v; cM = 8; }
        cMode = 1; cL = tLt; cSL = tLs;
        cThr = Math.max(0.25, Math.abs(pz - cR) * near + 0.05);
        cThrU = Math.max(0.2, Math.abs(cU - pz) * near + 0.05);
        carve(Math.min(hor + (pz - cR) * iD, hor + (pz - cR) * iP),
              Math.max(hor + (pz - cU) * iD, hor + (pz - cU) * iP));
      }
      pix = ix; piy = iy; dp = d; d += 0.02 + d * 0.011;
    }
    if (nsp > 0) sky(c, rx, ry);
  }
}

// HUD is drawn last, over everything, so it never takes part in the idle effects.
const hudLines = [];
function hud(text, row, r, g, b) { hudLines.push([text, row, `rgb(${r},${g},${b})`]); }

// --- idle presentation ---------------------------------------------------------
// Every cell is filled with its colour, and its glyph is drawn on top in a slightly
// brighter shade. While moving the glyphs stand out; once the camera rests:
//  - glyph contrast eases down to a few percent, and glyphs swap to dense characters,
//  - the view is re-rendered at 2x, then REFINE_MAX x the grid resolution,
//  - each refined frame jitters its rays inside the pixel and is averaged in,
//    which anti-aliases edges over MAX_SAMPLES frames.
// Same glyph treatment moving or idle, so the two look identical: dense characters only a few
// percent brighter than their cell, which read as solid colour rather than text.
const MOVE_CONTRAST = 1.08, IDLE_CONTRAST = 1.08, CONTRAST_EASE = 0.4;
const REFINE_DELAY = 0.15, REFINE_MAX = 4, MAX_SAMPLES = 16;
// Moving uses the same high-res colour layer as idle (MOVE_SCALE x the grid, starting at
// REFINE_MAX). The scale adapts to the frame budget, but never drops below 2.
// Idle just keeps adding jittered samples on top of the last moving frame.
const MOVE_BUDGET_MS = 16;
let MOVE_SCALE = REFINE_MAX, moveFrameMs = 0, refining = false;
function glyphsFromFine(S) {                  // ASCII characters = the fine sample at each cell's centre
  const fw = cols * S, o = (S >> 1) * fw + (S >> 1);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) och[r * cols + c] = fCh[o + r * S * fw + c * S];
}
const DENSE = R("M#@");
let idleT = 0, lastCam = '', contrast = MOVE_CONTRAST, level = 1, samples = 0;
let fCh, fR, fG, fB, accR, accG, accB;
function allocFine() {
  const n = cols * rows * REFINE_MAX * REFINE_MAX;
  fCh = new Uint8Array(n); fR = new Uint8ClampedArray(n); fG = new Uint8ClampedArray(n); fB = new Uint8ClampedArray(n);
  accR = new Float32Array(n); accG = new Float32Array(n); accB = new Float32Array(n);
  level = 1; samples = 0; lastCam = '';
}
allocFine(); fineReady = true;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

function renderFine(S, jx, jy) {
  const c0 = cols, r0 = rows, keep = [och, oR, oG, oB];
  cols = c0 * S; rows = r0 * S; och = fCh; oR = fR; oG = fG; oB = fB; JX = jx; JY = jy;
  render();
  cols = c0; rows = r0; [och, oR, oG, oB] = keep; JX = 0.5; JY = 0;
}

function present(dt) {
  const cam = `${px.toFixed(3)},${py.toFixed(3)},${fz.toFixed(3)},${yaw.toFixed(4)},${pitch.toFixed(4)}`;
  if (cam !== lastCam) { idleT = 0; lastCam = cam; } else idleT += dt;

  if (idleT < REFINE_DELAY) {                 // moving: ASCII grid over a smoothed higher-res colour layer
    contrast = MOVE_CONTRAST; refining = false;
    const t0 = performance.now(), S = MOVE_SCALE;
    renderFine(S, 0.5, 0);
    glyphsFromFine(S);
    const n = cols * rows * S * S;
    for (let i = 0; i < n; i++) { accR[i] = fR[i]; accG[i] = fG[i]; accB[i] = fB[i]; }
    level = S; samples = 1;
    moveFrameMs += (performance.now() - t0 - moveFrameMs) * 0.15;
    if (moveFrameMs > MOVE_BUDGET_MS && MOVE_SCALE > 2) { MOVE_SCALE--; moveFrameMs = MOVE_BUDGET_MS * 0.7; }
    else if (moveFrameMs < MOVE_BUDGET_MS * 0.5 && MOVE_SCALE < REFINE_MAX) { MOVE_SCALE++; moveFrameMs = MOVE_BUDGET_MS * 0.7; }
    return;
  }
  contrast += (IDLE_CONTRAST - contrast) * Math.min(1, dt / CONTRAST_EASE);
  if (!refining && level === REFINE_MAX) refining = true;   // keep the moving frame as sample 1
  if (!refining) {
    refining = true; level = REFINE_MAX; samples = 0;
    const n = cols * rows * level * level;
    accR.fill(0, 0, n); accG.fill(0, 0, n); accB.fill(0, 0, n);
  }
  if (samples < MAX_SAMPLES) {
    const jx = samples === 0 ? 0.5 : halton(samples + 1, 2), jy = samples === 0 ? 0 : halton(samples + 1, 3) - 0.5;
    renderFine(level, jx, jy);
    const n = cols * rows * level * level;
    for (let i = 0; i < n; i++) { accR[i] += fR[i]; accG[i] += fG[i]; accB[i] += fB[i]; }
    samples++;
  }
}

// Bucket glyphs by quantized colour so fillStyle changes ~a few hundred times, not per glyph.
const base = document.createElement('canvas'), bctx = base.getContext('2d');
let baseImg = null;
const counts = new Int32Array(4096), order = [];
let gR = new Uint8ClampedArray(0), gG = gR, gB = gR;
function draw() {
  const n = cols * rows, S = level, bw = cols * S, bh = rows * S;
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, innerWidth, innerHeight);
  if (gR.length !== n) { gR = new Uint8ClampedArray(n); gG = new Uint8ClampedArray(n); gB = new Uint8ClampedArray(n); }

  // base layer: one pixel per cell (moving) or per refined sample (idle), hard edges
  if (base.width !== bw || base.height !== bh) { base.width = bw; base.height = bh; baseImg = bctx.createImageData(bw, bh); }
  const d = baseImg.data;
  if (S === 1) {
    for (let i = 0, j = 0; i < n; i++, j += 4) { d[j] = oR[i]; d[j + 1] = oG[i]; d[j + 2] = oB[i]; d[j + 3] = 255; }
    gR.set(oR); gG.set(oG); gB.set(oB);
  } else {
    const inv = 1 / samples;
    for (let i = 0, j = 0; i < bw * bh; i++, j += 4) { d[j] = accR[i] * inv; d[j + 1] = accG[i] * inv; d[j + 2] = accB[i] * inv; d[j + 3] = 255; }
    // glyph colour per cell = average of the refined pixels under it, so glyphs stay in register
    const inv2 = inv / (S * S);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let sr = 0, sg = 0, sb = 0;
      for (let y = 0; y < S; y++) { let k = (r * S + y) * bw + c * S; for (let x = 0; x < S; x++, k++) { sr += accR[k]; sg += accG[k]; sb += accB[k]; } }
      const i = r * cols + c; gR[i] = sr * inv2; gG[i] = sg * inv2; gB[i] = sb * inv2;
    }
  }
  bctx.putImageData(baseImg, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(base, 0, 0, bw, bh, 0, 0, cols * cw, rows * chh);

  // glyph layer: a touch brighter than the cell; denser characters once idle
  ctx.font = FONT(); ctx.textBaseline = 'top';
  const keysArr = new Int16Array(n), dense = true, k0 = contrast, k1 = (contrast - 1) * 10;
  counts.fill(0);
  for (let i = 0; i < n; i++) {
    const r = gR[i] * k0 + k1, g = gG[i] * k0 + k1, b = gB[i] * k0 + k1;
    const k = (Math.min(255, r) >> 4) << 8 | (Math.min(255, g) >> 4) << 4 | (Math.min(255, b) >> 4);
    keysArr[i] = k; counts[k]++;
  }
  const start = new Int32Array(4097);
  for (let k = 0; k < 4096; k++) start[k + 1] = start[k] + counts[k];
  const pos = start.slice(0, 4096); order.length = n;
  for (let i = 0; i < n; i++) order[pos[keysArr[i]]++] = i;
  for (let k = 0; k < 4096; k++) {
    if (start[k] === start[k + 1]) continue;
    ctx.fillStyle = `rgb(${(k >> 8) * 17},${(k >> 4 & 15) * 17},${(k & 15) * 17})`;
    for (let j = start[k]; j < start[k + 1]; j++) {
      const i = order[j];
      let ch = och[i];
      if (ch === C_SP) continue;
      if (dense) { const l = (gR[i] + gG[i] + gB[i]) / 765; ch = DENSE[l < 0.33 ? 0 : l < 0.66 ? 1 : 2]; }
      ctx.fillText(CHS[ch], (i % cols) * cw, ((i / cols) | 0) * chh);
    }
  }

  drawHud();
}
function drawHud() {
  ctx.font = FONT(); ctx.textBaseline = 'top';
  for (const [text, row, col] of hudLines) {
    ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(0, row * chh, Math.min(text.length, cols) * cw, chh);
    ctx.fillStyle = col; ctx.fillText(text.slice(0, cols), 0, row * chh);
  }
  hudLines.length = 0;
}
