"use strict";
// WebGL2 renderer, sky, held items and first-person hands.

// --- GPU renderer (WebGL2) -----------------------------------------------------
// One ray per screen pixel, marched through the same world data the CPU renderer uses:
// the heightmap, structure columns, gate cells (floor + roof + arch) and trees, all uploaded
// as textures. Moving and idle look identical because every frame is full resolution.
// The ASCII grid becomes an optional overlay pass (G cycles off / subtle / strong).
// Falls back to the CPU character renderer if WebGL2 is unavailable or a shader fails.
const gcv = document.getElementById('g');
let gl = gcv.getContext('webgl2', { antialias: false, alpha: false });
let GLR = null;                           // GL resources once set up
let RS = 1;                               // render scale relative to CSS pixels; adapts to frame rate, [ ] nudge it
let autoRS = true, frameMsAvg = 16, rsHold = 0, rsSteady = 0;
const GLYPH_MODES = [0, 0.08, 0.45];
let glyphMode = 0;                        // overlay off by default; G turns it on

const VS = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;

const SCENE_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D tGround, tCell, tTreeA, tTreeB, tMax, tUpper;
uniform float uLantern;                     // 1 inside an ant nest: your lantern lights the tunnels
uniform int uZone;                          // 0 grass 1 forest 2 volcano 3 ice 4 desert 5 sky 6 underground
uniform float uMaxD;
uniform int uUnder;                         // 1 while the camera is below a water surface (swimming)
uniform vec3 uPos, uFwd, uRight, uUp, uSun;
uniform vec3 uLight, uLightCol;             // the light that casts shadows: the sun by day, the moon by night
uniform float uDay;                         // daylight 0..1
uniform vec4 uFire;                         // the town hearth: position, strength (warm point light)
uniform vec3 uSkyTop, uSkyHor;              // sky colours (per zone)
uniform vec2 uRes;
uniform float uTanH, uTime;
uniform vec4 uGate;                         // centre x, half width, spring, rise
uniform highp usampler3D tVox;               // building blocks: an atlas of 16 x 16 x VZ chunks
uniform highp usampler2D tVoxIdx;            // per 16 x 16 map chunk: its atlas slot + 1, or 0 where nothing is built
uniform vec4 uSel;                          // the block you'd break: min corner, w = 1 (0 none)
uniform vec4 uPlace;                        // where a block would go: min corner, w = 1 it can / 2 it can't (0 none)
uniform vec3 uPlaceCol;                     // colour of the selected block
uniform int uMarker;                        // 0 see-through block, 1 edges only (off: uSel and uPlace are zero)
uniform vec4 uSnail;                        // snail: x, y, ground z, heading (z < -100 = no snail)
uniform vec4 uSnail2;                       // pitch (follows slopes / climbing), eating 0..1, scale, unused
uniform vec4 uEatCell;                      // block being gnawed: min corner, w = progress 0..1 (0 = none)
uniform vec4 uEatMouth;                     // bite sphere: centre, radius
#define MAXC 24
uniform vec4 uCre[MAXC];                    // creatures near you: x, y, ground z, heading
uniform vec4 uCreB[MAXC];                   // type (1 ant, 2 bee, 3 locust, 4 hive), anim phase, scale, flags (1 hit, 2 burning)
uniform int uCreN;
#define Z0 min(uCreN, 0)
uniform float uGloom;                       // 0..1: the sky darkens while a locust swarm is coming
uniform sampler2D tTrail;                   // slime trail, one texel per map cell
uniform vec4 uHandP[2];                     // first-person hands: [0] Left (gauntlet & crossbow), [1] Right (boomerang & free)
uniform vec4 uHandR[2];                     // pitch, yaw, roll, finger curl
uniform int uHeld;                          // right hand holds: 0 nothing, 1 boomerang, 3 a block
uniform vec3 uHeldCol, uSkin, uSleeve;
uniform float uFlame;                       // 1 when the boomerang is burning
uniform float uHookSpin;                    // spinning angle of the wrist turbine spool
uniform float uHookLoaded;                  // 1 when harpoon bolt is loaded in crossbow, 0 when launched
uniform sampler2D tIce;                     // ice zone: how cracked each frozen cell is (1 = broken through, open water)
const int VZ_ = ${VZ}, VAW_ = ${VOX_AW};
const float N_ = ${N}.0, TB_ = ${TB}.0, TN_ = ${TN}.0, WATER_ = ${WATER}.0, MAXD_ = ${MAXD}.0, MAXH_ = ${MAXH}.0;
out vec4 o;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), u.x), u.y);
}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.03; a *= .5; } return s; }

float groundAt(vec2 p) {
  vec2 f = p - .5, i = floor(f), t = f - i;
  ivec2 a = clamp(ivec2(i), ivec2(0), ivec2(int(N_) - 2));
  float h00 = texelFetch(tGround, a, 0).r, h10 = texelFetch(tGround, a + ivec2(1, 0), 0).r;
  float h01 = texelFetch(tGround, a + ivec2(0, 1), 0).r, h11 = texelFetch(tGround, a + ivec2(1, 1), 0).r;
  return mix(mix(h00, h10, t.x), mix(h01, h11, t.x), t.y);
}
// Ant-nest earth (earth walls and tunnel roofs) gets a smooth top like the ground around it, instead of one flat
// step per cell, so a mound built over the nest is a mound and not a stack of crates. Mirrors nestTopAt() on the CPU.
float earthTop(ivec2 c, float self) {
  vec4 cd = texelFetch(tCell, c, 0); int k = int(cd.r + .5), m = int(cd.g + .5);
  if (k == 1) return (m == 5 || m == 15) ? cd.b : self;
  if (k == 2) return self;
  vec2 up = texelFetch(tUpper, c, 0).rg;
  if (up.r > 0.) return up.g;
  float g = texelFetch(tGround, c, 0).r;
  return g < self - 1. ? self : g;                  // the open end of the ramp: don't drag the edge down into the trench
}
float nestTop(vec2 p, float self) {
  vec2 f = p - .5, i = floor(f), t = f - i; ivec2 a = ivec2(i);
  return mix(mix(earthTop(a, self), earthTop(a + ivec2(1, 0), self), t.x), mix(earthTop(a + ivec2(0, 1), self), earthTop(a + ivec2(1, 1), self), t.x), t.y);
}
float isMound(ivec2 c) { return int(texelFetch(tCell, c, 0).g + .5) == 15 ? 1. : 0.; }
bool bareMound(vec2 p) {                          // mound earth (material 15) fades into the grass with a ragged edge
  vec2 f = p - .5, i = floor(f), t = f - i; ivec2 a = ivec2(i);
  float m = mix(mix(isMound(a), isMound(a + ivec2(1, 0)), t.x), mix(isMound(a + ivec2(0, 1)), isMound(a + ivec2(1, 1)), t.x), t.y);
  return m > .55 + .35 * (vnoise(p * 1.7) - .5);
}
float archUnder(vec2 p) { float u = clamp((p.x - uGate.x) / uGate.y, -1., 1.); return uGate.z + uGate.w * sqrt(1. - u * u); }

// Solid test. Returns material (or -1) and sets gK, the kind of surface:
// 0 terrain, 1 structure, 2 gate floor, 3 gate roof/arch, 4 trunk, 5 pine, 6 leafy, 7 bush, 8 water
int gK; vec4 gTree; float gTreeR;
bool gNest; float gNestSelf;                 // the last hit was the smoothed top of ant-nest earth (see nestTop)
uint gMask = 0u;                            // which creatures this ray is currently near (bit i = creature i)
bool gSkipGlass = false;                    // set while looking through a pane, and for shadow rays
// The snail, built from distance functions (no model): a slug body, neck, eye stalks and a shell.
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.); return length(pa - ba * h) - r; }
vec3 snailLocal(vec3 p) {                    // +x forward, +z up, origin on the ground under the snail, in unscaled units
  vec3 q = p - uSnail.xyz; float c = cos(uSnail.w), s = sin(uSnail.w);
  q = vec3(c * q.x + s * q.y, -s * q.x + c * q.y, q.z);
  float cp = cos(uSnail2.x), sp = sin(uSnail2.x);    // tilt nose-up on slopes and walls
  q = vec3(cp * q.x + sp * q.z, q.y, -sp * q.x + cp * q.z);
  return q / uSnail2.z;
}
int gSnailPart;                               // 0 body, 1 shell, 2 eyes
float snailSDF(vec3 p) {
  vec3 q = snailLocal(p);
  float bob = uSnail2.y * sin(uTime * 14.) * .05;  // head bobs while gnawing
  vec3 head = vec3(.66, 0, .32 + bob);
  float body = sdCapsule(q, vec3(-.68, 0, .13), vec3(.5, 0, .15), .16 - .06 * smoothstep(-.2, -.68, q.x));
  float neck = sdCapsule(q, vec3(.44, 0, .16), head, .12);
  float stalks = min(sdCapsule(q, head + vec3(-.02, .05, 0), vec3(.9, .16, .72 + bob), .028), sdCapsule(q, head + vec3(-.02, -.05, 0), vec3(.9, -.16, .72 + bob), .028));
  float eyes = min(length(q - vec3(.9, .16, .72 + bob)), length(q - vec3(.9, -.16, .72 + bob))) - .065;
  float soft = min(min(body, neck), stalks);
  float shell = length((q - vec3(-.24, 0, .56)) * vec3(1., 1.3, 1.)) / 1.3 - .4;
  float d = min(min(soft, shell), eyes);
  gSnailPart = d == shell ? 1 : d == eyes ? 2 : 0;
  return d * uSnail2.z;
}

// Grassland insects share one template: head, thorax, abdomen, six jointed legs, antennae, and
// wings for bees and locusts. Hives are striped ellipsoids hanging under leafy canopies.
int gCreIdx, gCrePart;
vec3 creLocal(int i, vec3 p) {
  vec4 c = uCre[i]; vec3 q = p - c.xyz; float cs = cos(c.w), sn = sin(c.w);
  return vec3(cs * q.x + sn * q.y, -sn * q.x + cs * q.y, q.z) / uCreB[i].z;
}
float sdEll(vec3 p, vec3 r) { float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.) / k1; }
float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.); }
// A flat strip of cloth from a to b: w wide (across), t thick along n.
float sdRibbon(vec3 p, vec3 a, vec3 b, vec3 n, float w, float t) {
  vec3 pa = p - a, ba = b - a; vec3 d = pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
  float dn = dot(d, n); return max(abs(dn) - t, length(d - n * dn) - w);
}
// Hair, around a head of radius r (h is relative to the head's centre, +x the way the face looks).
// 0 short and messy, 1 long and straight (a curtain to the waist, locks framing the face), 2 a bun, 3 a bob to the chin.
// The face stays clear below the fringe.
float hairSDF(vec3 h, int style, float r) {
  float d = sdEll(h - vec3(-.014, 0, .022), vec3(r * 1.08, r * 1.1, r * 1.04));
  if (style == 0) {
    d = min(d, sdEll(h - vec3(-.03, .055, .09), vec3(.06, .045, .04)));
    d = min(d, sdEll(h - vec3(-.07, -.05, .075), vec3(.06, .05, .045)));
    d = min(d, sdEll(h - vec3(-.1, .01, -.01), vec3(.05, .085, .07)));
    d = min(d, sdEll(h - vec3(.06, -.03, .07), vec3(.05, .07, .03)));          // a fringe falling to one side
  } else if (style == 1) {
    d = min(d, sdBox(h - vec3(-.075, 0, -.3), vec3(.03, r * .92, .3)) - .02);
    d = min(d, min(sdCapsule(h, vec3(.035, .085, -.01), vec3(.025, .1, -.27), .026), sdCapsule(h, vec3(.035, -.085, -.01), vec3(.025, -.1, -.27), .026)));
  } else if (style == 2) d = min(d, length(h - vec3(-.1, 0, .085)) - .055);
  else d = min(d, max(sdEll(h - vec3(-.015, 0, -.02), vec3(r * 1.14, r * 1.18, r * 1.14)), -(h.z + .1)));
  return max(d, -sdBox(h - vec3(.11, 0, -.07), vec3(.07, .074, .085)));
}
// Humanoid template: torso, hips, head, jointed arms and legs that swing with the walk phase.
// Types: 5 villager, 6 elf, 7 goblin, 8 dwarf, 9 mummy, 10 lava golem, 11 pharaoh, 12 fallen angel, 13 harpy, 20 banshee.
float humanoidSDF(vec3 q, int ty, float ph, int pose) {
  // pose bits (the player in third person): 1 lying unconscious, 2 climbing (arms up), 4 swimming (face down)
  if ((pose & 1) == 1) q = vec3(-(q.z - .22), q.y, q.x + .9);
  else if ((pose & 4) == 4) q = vec3(q.z - .3, q.y, q.x + .9);
  float sw = sin(ph) * .35, bulk = ty == 10 ? 1.6 : ty == 8 ? 1.25 : 1.;
  bool floats = ty == 20 || ty == 12;
  if (floats) q.z -= .25 + .1 * sin(ph * .5);
  float d = sdCapsule(q, vec3(0, 0, .95), vec3(0, 0, 1.33), .16 * bulk);
  d = min(d, sdEll(q - vec3(0, 0, .9), vec3(.14, .2, .12) * bulk));
  d = min(d, length(q - vec3(.02, 0, 1.6)) - .13 * (ty == 10 ? 1.3 : 1.));
  float body = d;
  if (ty == 20) d = min(d, sdCapsule(q, vec3(0, 0, .3), vec3(0, 0, .95), .22) );          // banshee: a trailing robe, no legs
  else for (int k = -1; k <= 1; k += 2) {
    float sg = float(k), s2 = sw * sg;
    vec3 hip = vec3(0, sg * .1 * bulk, .86), kn = vec3(s2 * .45, sg * .1 * bulk, .47), ft = vec3(s2 * .3 - .02, sg * .1 * bulk, .05);
    if (ty == 13) { kn.x -= .12; ft = vec3(s2 * .3 + .1, sg * .1, .05); }                  // harpy: bird legs bend backwards
    d = min(d, min(sdCapsule(q, hip, kn, .075 * bulk), sdCapsule(q, kn, ft, .065 * bulk)));
  }
  if (ty != 13) for (int k = -1; k <= 1; k += 2) {
    float sg = float(k), s2 = -sw * sg;
    vec3 sh = vec3(0, sg * .24 * bulk, 1.3), el = vec3(s2 * .3, sg * .29 * bulk, 1.02), hd = vec3(s2 * .25 + .06, sg * .28 * bulk, .78);
    if (ty == 9 || ty == 11) { el = vec3(.3, sg * .24, 1.28); hd = vec3(.6, sg * .22, 1.28); }   // mummies reach forward
    if ((pose & 2) == 2) { float c2 = sin(ph * 1.5 + sg * 1.6); el = vec3(.15, sg * .27, 1.62 + c2 * .08); hd = vec3(.25, sg * .24, 1.9 + c2 * .12); }   // climbing: reaching up
    if (ty == 6 && k == 1) { el = vec3(.3, .3, 1.25); hd = vec3(.55, .26, 1.3); }              // elf: bow arm raised
    if (ty == 20) { float rch = sin(ph * .7 + sg) * .08; el = vec3(.3, sg * .42, 1.33 + rch); hd = vec3(.78, sg * .56, 1.2 + rch); }   // banshee: arms too long, reaching
    d = min(d, min(sdCapsule(q, sh, el, .055 * bulk), sdCapsule(q, el, hd, .05 * bulk)));
  }
  gCrePart = 0;
  if (ty == 6 || ty == 7) {                              // pointed ears; goblins' are bigger
    float e = ty == 7 ? .2 : .12;
    float ears = min(sdCapsule(q, vec3(0, .11, 1.62), vec3(-.05, .11 + e, 1.7 + e * .4), .025), sdCapsule(q, vec3(0, -.11, 1.62), vec3(-.05, -.11 - e, 1.7 + e * .4), .025));
    d = min(d, ears);
  }
  if (ty == 6) { float bow = abs(length((q - vec3(.6, .3, 1.3)).xz) - .45) - .02; bow = max(bow, abs(q.y - .3) - .02); bow = max(bow, q.x - .62); if (bow < d) { d = bow; gCrePart = 1; } }
  if (ty == 8) { float beard = sdEll(q - vec3(.1, 0, 1.42), vec3(.1, .13, .2)); if (beard < d) { d = beard; gCrePart = 2; } }
  if (ty == 11) { float nemes = sdEll(q - vec3(-.02, 0, 1.68), vec3(.15, .26, .2)); if (nemes < d) { d = nemes; gCrePart = 2; } }
  if (ty == 12 || ty == 13) {                            // wings
    for (int k = -1; k <= 1; k += 2) {
      float sg = float(k), fl = sin(ph * 2.) * .4;
      vec3 w = q - vec3(-.15, sg * .55, 1.3); float ca = cos(fl), sa = sin(fl) * sg; w = vec3(w.x, ca * w.y + sa * w.z, -sa * w.y + ca * w.z);
      float wing = sdEll(w, vec3(.25, .55, .03));
      if (wing < d) { d = wing; gCrePart = 1; }
    }
  }
  if (ty == 20) { float hair = hairSDF(q - vec3(.02, 0, 1.6), 1, .13); if (hair < d) { d = hair; gCrePart = 4; } }
  if (ty == 12) { float halo = length(vec2(length(q.xy - vec2(.02, 0)) - .16, q.z - 1.86)) - .02; halo = max(halo, -(q.x + .05)); if (halo < d) { d = halo; gCrePart = 3; } }
  return d;
}
// Four-legged: 14 polar bear, 15 snow deer (rears up on its hind legs when variant & 1)
float quadSDF(vec3 q, int ty, float ph, bool upright) {
  if (upright) { vec3 h = vec3(-.5, 0, .8), r = q - h; float a = 1.1, ca = cos(a), sa = sin(a); q = vec3(ca * r.x + sa * r.z, r.y, -sa * r.x + ca * r.z) + h; }
  bool bear = ty == 14;
  float d = sdEll(q - vec3(0, 0, bear ? .95 : 1.05), bear ? vec3(.8, .42, .42) : vec3(.62, .24, .28));
  vec3 hp = bear ? vec3(.92, 0, 1.05) : vec3(.84, 0, 1.62);
  if (!bear) d = min(d, sdCapsule(q, vec3(.5, 0, 1.15), hp, .1));
  d = min(d, sdEll(q - hp, bear ? vec3(.3, .25, .25) : vec3(.22, .1, .12)));
  gCrePart = 0;
  if (bear) {
    float nose = sdEll(q - vec3(1.18, 0, .98), vec3(.14, .11, .1)); if (nose < d) { d = nose; gCrePart = 2; }
    d = min(d, min(length(q - vec3(.86, .17, 1.3)) - .07, length(q - vec3(.86, -.17, 1.3)) - .07));
  } else {
    for (int k = -1; k <= 1; k += 2) {
      float sg = float(k);
      float an = min(sdCapsule(q, hp + vec3(-.05, sg * .06, .08), hp + vec3(-.15, sg * .3, .5), .025), sdCapsule(q, hp + vec3(-.1, sg * .2, .3), hp + vec3(.05, sg * .35, .45), .02));
      if (an < d) { d = an; gCrePart = 1; }
    }
  }
  float lr = bear ? .14 : .05;
  for (int k = Z0; k < 4; k++) {
    float fx = k < 2 ? .5 : -.5, fy = (k == 0 || k == 2) ? .22 : -.22;
    if (!bear) { fx *= .9; fy *= .7; }
    float sw = sin(ph + float(k) * 1.57 + (k == 1 || k == 2 ? 3.14 : 0.)) * .2;
    d = min(d, sdCapsule(q, vec3(fx, fy, .9), vec3(fx + sw, fy, .45), lr));
    d = min(d, sdCapsule(q, vec3(fx + sw, fy, .45), vec3(fx + sw * .6, fy, .04), lr * .85));
  }
  return d;
}
// Segmented: 16 desert worm / sand shark (huge, ringed, a round mouth), 17 giant centipede
float wormSDF(vec3 q, int ty, float ph) {
  bool cent = ty == 17;
  float seg = cent ? .32 : .55, d = 1e9;
  gCrePart = 0;
  for (int k = Z0; k < 12; k++) {
    float fk = float(k), r = cent ? .16 : .6 - fk * .03;
    vec3 c = vec3(3. * seg - fk * seg, sin(ph - fk * .7) * (cent ? .2 : .35), (cent ? .18 : .25 + sin(fk * .45 - ph * .5) * .5));
    float sph = length(q - c) - r;
    if (cent) { float lg = min(sdCapsule(q, c, c + vec3(.05, .3, -.18), .025), sdCapsule(q, c, c + vec3(.05, -.3, -.18), .025)); sph = min(sph, lg); }
    d = min(d, sph);
  }
  if (!cent) { float mouth = length(q - vec3(3. * seg + .45, 0, .45)) - .32; if (mouth < d + .05) gCrePart = 2; }
  return d;
}
// Winged beasts: 18 wyvern, 19 dragon (scaled up). Body, neck, horned head, waving tail, beating bat wings.
float wyrmSDF(vec3 q, int ty, float ph) {
  float d = sdEll(q - vec3(0, 0, 1.6), vec3(.85, .38, .38));
  d = min(d, sdCapsule(q, vec3(.6, 0, 1.75), vec3(1.25, 0, 2.25), .16));
  d = min(d, sdEll(q - vec3(1.45, 0, 2.3), vec3(.32, .16, .16)));
  d = min(d, min(sdCapsule(q, vec3(1.3, .08, 2.4), vec3(1.1, .14, 2.7), .03), sdCapsule(q, vec3(1.3, -.08, 2.4), vec3(1.1, -.14, 2.7), .03)));
  vec3 t0 = vec3(-.7, 0, 1.55), t1 = vec3(-1.4, sin(ph * .7) * .3, 1.45), t2 = vec3(-2.1, sin(ph * .7 - 1.) * .5, 1.35);
  d = min(d, min(sdCapsule(q, t0, t1, .16), sdCapsule(q, t1, t2, .08)));
  d = min(d, min(sdCapsule(q, vec3(.3, .2, 1.3), vec3(.35, .25, .8), .08), sdCapsule(q, vec3(-.3, .2, 1.3), vec3(-.3, .25, .8), .08)));
  d = min(d, min(sdCapsule(q, vec3(.3, -.2, 1.3), vec3(.35, -.25, .8), .08), sdCapsule(q, vec3(-.3, -.2, 1.3), vec3(-.3, -.25, .8), .08)));
  gCrePart = 0;
  float eyes = min(length(q - vec3(1.62, .1, 2.38)), length(q - vec3(1.62, -.1, 2.38))) - .045;
  if (eyes < d) { d = eyes; gCrePart = 3; }
  for (int k = -1; k <= 1; k += 2) {
    float sg = float(k), fl = sin(ph * 1.6) * .6;
    vec3 w = q - vec3(.1, sg * .3, 1.85); float ca = cos(fl), sa = sin(fl) * sg; w = vec3(w.x, ca * w.y + sa * w.z, -sa * w.y + ca * w.z);
    float wing = max(sdEll(w - vec3(0, sg * 1.2, 0), vec3(.75, 1.3, .03)), -sdEll(w - vec3(-.6, sg * 1.5, 0), vec3(.4, .6, .5)));
    if (wing < d) { d = wing; gCrePart = 1; }
  }
  return d;
}
// 21 cloud monster: a churning knot of cloud with glowing eyes. 22 corrupted mech. 23 snare trap.
float cloudSDF(vec3 q, float ph) {
  float d = 1e9;
  for (int k = Z0; k < 5; k++) {
    float fk = float(k);
    vec3 c = vec3(sin(fk * 2.4 + ph * .5) * .4, cos(fk * 1.7 + ph * .4) * .4, .9 + sin(fk * 3.1 + ph * .6) * .3);
    d = min(d, length(q - c) - (.45 + .1 * sin(fk + ph)));
  }
  gCrePart = 0;
  float eyes = min(length(q - vec3(.5, .15, 1.0)), length(q - vec3(.5, -.15, 1.0))) - .08;
  if (eyes < d + .04) { d = min(d, eyes); gCrePart = 3; }
  return d;
}
float mechSDF(vec3 q, float ph) {
  float sw = sin(ph) * .4;
  float d = sdBox(q - vec3(0, 0, 2.2), vec3(.55, .7, .6)) - .05;
  d = min(d, sdBox(q - vec3(.1, 0, 3.05), vec3(.32, .3, .24)) - .03);
  for (int k = -1; k <= 1; k += 2) {
    float sg = float(k);
    d = min(d, sdCapsule(q, vec3(0, sg * .4, 1.65), vec3(sw * sg, sg * .45, .9), .16));
    d = min(d, sdBox(q - vec3(sw * sg, sg * .45, .45), vec3(.3, .2, .45)));
    d = min(d, sdCapsule(q, vec3(0, sg * .85, 2.6), vec3(.5, sg * 1.0, 1.9 - sw * sg * .5), .14));
    d = min(d, sdBox(q - vec3(.6, sg * 1.0, 1.7 - sw * sg * .5), vec3(.22, .18, .22)));
  }
  gCrePart = 0;
  float eye = length(q - vec3(.42, 0, 3.08)) - .1;
  if (eye < d) { d = eye; gCrePart = 3; }
  return d;
}
float trapSDF(vec3 q) {
  float ring = length(vec2(length(q.xy) - .4, q.z - .05)) - .05;
  float ang = atan(q.y, q.x), tooth = abs(fract(ang * 1.59) - .5);
  float teeth = max(abs(length(q.xy) - .38) - .04, q.z - (.08 + .2 * (.5 - tooth)));
  return min(ring, max(teeth, -q.z));
}
// 28: the watchtower's inside (TOWER in core.js), origin on the tower floor at its axis: a stone spiral stair filling
// the square inside from the central pillar to the walls (step i rises to (i + 1) * ${STAIR_RISE} over a sixteenth of a turn),
// and the flat lookout floor on top with an opening over the last steps and a railing along its open edge.
// Parts: 0 steps and floor, 1 pillar and railing.
float stairSDF(vec3 q) {
  float r = length(q.xy), sq = max(abs(q.x), abs(q.y)) - ${STAIR_HALF.toFixed(2)};
  float d = max(r - ${STAIR_R0}, max(-q.z, q.z - ${STAIR_TOP.toFixed(2)})); gCrePart = 1;
  float tf = fract((atan(q.y, q.x) - ${STAIR_START}) / 6.28318), sf = tf * 16., s = floor(sf);
  for (int j = -1; j <= 1; j++) {                       // this sixteenth of a turn and its neighbours, at the nearest step height
    float sj = s + float(j), k = floor(((q.z + .11) / ${STAIR_RISE} - 1. - sj) / 16. + .5), i = sj + 16. * k;
    if (i < 0. || i > ${STAIR_STEPS - 1}.) continue;
    float top = (i + 1.) * ${STAIR_RISE};
    vec3 e = vec3((abs(sf - sj - .5) - .5) / 16. * 6.28318 * r, max(${STAIR_R0} - r, sq), abs(q.z - top + .11) - .11);
    float ds = length(max(e, 0.)) + min(max(e.x, max(e.y, e.z)), 0.);
    if (ds < d) { d = ds; gCrePart = 0; }
  }
  {                                                       // the lookout floor, open over the last steps
    float u = fract(tf - ${STAIR_OPEN_F0}) - ${STAIR_OPEN_SPAN / 2};               // turns from the opening's middle
    float hole = (${STAIR_OPEN_SPAN / 2} - abs(u)) * 6.28318 * max(r, ${STAIR_R0});   // > 0 inside the opening
    vec3 e = vec3(max(hole, ${STAIR_R0} - r - .02), sq, abs(q.z - ${STAIR_TOP - STAIR_SLAB / 2}) - ${STAIR_SLAB / 2});
    float df = length(max(e, 0.)) + min(max(e.x, max(e.y, e.z)), 0.); if (df < d) { d = df; gCrePart = 0; }
  }
  {                                                       // the railing along the opening's open edge: posts and a rail
    float a = ${STAIR_START} + ${STAIR_OPEN_F0} * 6.28318, ca = cos(a), sa = sin(a);
    float along = q.x * ca + q.y * sa, perp = -q.x * sa + q.y * ca + .06, z = q.z - ${STAIR_TOP.toFixed(2)};   // on the floor's side of the edge
    float rail = max(max(abs(perp) - .04, abs(z - .9) - .04), max(${STAIR_R0} - along, sq));
    float pz = mod(along + .25, .5) - .25;
    float posts = max(max(length(vec2(pz, perp)) - .035, abs(z - .45) - .45), max(${STAIR_R0} - along, sq + .05));
    float dr = min(rail, posts); if (dr < d) { d = dr; gCrePart = 1; }
  }
  return d;
}
vec2 creBound(int i) {                                   // bounding sphere: centre height, radius (in scaled units)
  int ty = int(uCreB[i].x + .5); float s = uCreB[i].z;
  if (ty == 27) return ((int(uCreB[i].w) / 4) >> 3 & 5) != 0 ? vec2(.4 * s, 1.3 * s) : vec2(1.05 * s, 1.2 * s);   // the player, standing or lying
  if ((ty >= 5 && ty <= 13) || ty == 20) return vec2(1. * s, (ty == 12 || ty == 13 || ty == 20 ? 1.3 : 1.05) * s);
  if (ty == 24) return vec2(.35 * s, .8 * s);
  if (ty == 28) return vec2(${(STAIR_TOP + 1) / 2}, ${Math.hypot(STAIR_HALF * Math.SQRT2, (STAIR_TOP + 1) / 2) + 0.3});
  if (ty == 25) return vec2(1.45 * s, 1.75 * s);
  if (ty == 26) return vec2(.7 * s, .95 * s);
  if (ty == 14) return vec2(.9 * s, 1.45 * s);
  if (ty == 15) return vec2(1.2 * s, 1.9 * s);
  if (ty == 16) return vec2(.5 * s, 2.6 * s);
  if (ty == 17) return vec2(.2 * s, 2.0 * s);
  if (ty == 18 || ty == 19) return vec2(1.7 * s, 2.7 * s);
  if (ty == 21) return vec2(.9 * s, 1.35 * s);
  if (ty == 22) return vec2(2.0 * s, 2.3 * s);
  if (ty == 23) return vec2(.1 * s, .55 * s);
  return vec2(.25 * s, .75 * s);
}
// Villagers (type 5), after the commuters of Kisaragi Station, dressed for this world: a slim body, told apart
// by costume. look = arch | hair << 4 | skin << 6 | accent << 8 | slight build << 10
// arch: 0 shrine keeper, 1 watchman, 2 gatherer, 3 trader, 4 apprentice, 5 builder, 6 elder, 7 village woman, 8 child
// parts (gCrePart): 0 skin, 1 top, 2 bottom, 3 shoes, 4 hair, 5 outer layer, 6 accent, 7 wood or leather, 8 metal,
// 9 headwear, 10 legwear
vec3 folkBend(vec3 q, int arch) {                        // elders stoop: the upper body leans forward from the hips
  if (arch != 6) return q;
  float a = .24 * smoothstep(.8, 1.3, q.z), c = cos(a), sn = sin(a); vec3 r = q - vec3(0, 0, .85);
  return vec3(c * r.x - sn * r.z, r.y, sn * r.x + c * r.z) + vec3(0, 0, .85);
}
vec3 folkHead(int arch) { return vec3(.02, 0, arch == 8 ? 1.64 : 1.6); }
float folkHeadR(int arch) { return arch == 8 ? .15 : .112; }
float folkSDF(vec3 q0, float ph, int look) {
  int arch = look & 15, hs = (look >> 4) & 3; bool slight = ((look >> 10) & 1) == 1;
  vec3 q = folkBend(q0, arch);
  float sw = sin(ph) * .32, best = 1e9, dd, sh = slight ? .2 : .228; int part = 0;
  vec3 hc = folkHead(arch); float hr = folkHeadR(arch);
  // torso, hips, neck, head
  dd = min(sdCapsule(q, vec3(0, 0, .98), vec3(0, 0, 1.3), .125), sdEll(q - vec3(0, 0, 1.22), vec3(.12, sh * .85, .15))); if (dd < best) { best = dd; part = 1; }
  dd = sdEll(q - vec3(0, 0, .92), vec3(.12, slight ? .17 : .155, .12)); if (dd < best) { best = dd; part = 2; }
  dd = sdCapsule(q, vec3(.01, 0, 1.34), vec3(.02, 0, 1.5), .045); if (dd < best) { best = dd; part = 0; }
  dd = sdEll(q - hc, vec3(hr * .95, hr * .88, hr * 1.05)); if (dd < best) { best = dd; part = 0; }
  // hair, or what covers it
  if (arch == 6) {                                       // an elder's headscarf, knotted under the chin
    dd = max(sdEll(q - hc - vec3(-.015, 0, .015), vec3(hr * 1.16, hr * 1.12, hr * 1.12)), -sdBox(q - hc - vec3(.12, 0, -.04), vec3(.07, .08, .095)));
    if (dd < best) { best = dd; part = 9; }
  } else {
    dd = hairSDF(q - hc, hs, hr); if (dd < best) { best = dd; part = 4; }
    if (arch == 1) {                                     // the watchman's cap
      dd = min(max(length((q - hc - vec3(-.01, 0, 0)).xy) - .122, abs(q.z - hc.z - .085) - .045), max(length((q - hc - vec3(.07, 0, 0)).xy) - .1, abs(q.z - hc.z - .045) - .008));
      if (dd < best) { best = dd; part = 9; }
    }
    if (arch == 0) {                                     // the shrine keeper's ribbon, and a small bell on it
      dd = min(sdEll(q - hc - vec3(-.13, .045, .03), vec3(.02, .045, .03)), sdEll(q - hc - vec3(-.13, -.045, .03), vec3(.02, .045, .03)));
      dd = min(dd, sdCapsule(q, hc + vec3(-.13, .02, .0), hc + vec3(-.12, .04, -.16), .012)); if (dd < best) { best = dd; part = 6; }
      dd = length(q - hc - vec3(-.13, .04, -.17)) - .02; if (dd < best) { best = dd; part = 8; }
    }
  }
  // legs and shoes (under a long skirt they barely show)
  bool skirt = arch == 0 || arch == 4 || arch == 6 || arch == 7;
  for (int k = Z0; k < 2; k++) {
    float sg = k == 0 ? -1. : 1., s2 = sw * sg;
    vec3 hip = vec3(0, sg * .085, .88), kn = vec3(s2 * .4, sg * .085, .47), ft = vec3(s2 * .28 - .02, sg * .085, .06);
    dd = min(sdCapsule(q, hip, kn, .068), sdCapsule(q, kn, ft, .056));
    if (dd < best) { best = dd; part = skirt ? 10 : arch == 8 && q.z < .5 ? 0 : 2; }
    dd = sdBox(q - (ft + vec3(.045, 0, -.015)), vec3(.1, .045, .04)) - .015; if (dd < best) { best = dd; part = 3; }
  }
  if (skirt) {                                           // hakama, a long skirt, or the apprentice's short pleated one
    float top = .99, hem = arch == 4 ? .58 : .08, tz = clamp((top - q.z) / (top - hem), 0., 1.);
    float r = mix(.155, arch == 4 ? .23 : arch == 0 ? .3 : .25, tz) + (arch == 0 || arch == 4 ? .012 * sin(atan(q.y, q.x) * 14.) : 0.) + .03 * tz * sin(ph + 1.);
    dd = max(length(vec2(q.x - .03 * tz * sin(ph), q.y * 1.08)) - r, max(q.z - top, hem - q.z)); if (dd < best) { best = dd; part = 2; }
  }
  // arms: a spear, a stick or a hammer in the right hand for some
  for (int k = Z0; k < 2; k++) {
    float sg = k == 0 ? -1. : 1., s2 = -sw * sg;
    vec3 sh3 = vec3(0, sg * sh, 1.31), el = vec3(s2 * .27, sg * (sh + .04), 1.04), hd = vec3(s2 * .21 + .06, sg * (sh + .03), .8);
    if (k == 0 && arch == 1) { el = vec3(.12, -(sh + .06), 1.05); hd = vec3(.24, -(sh + .03), 1.13); }
    if (k == 0 && arch == 6) { el = vec3(.12, -(sh + .05), 1.02); hd = vec3(.3, -(sh + .02), .84); }
    if (k == 0 && arch == 5) { el = vec3(.08, -(sh + .08), 1.06); hd = vec3(.0, -(sh - .02), 1.36); }
    bool coatSleeve = arch == 1 || arch == 3 || arch == 5 || arch == 7;
    dd = min(sdCapsule(q, sh3, el, .048), sdCapsule(q, el, hd, .043)); if (dd < best) { best = dd; part = coatSleeve ? 5 : 1; }
    dd = length(q - hd) - .04; if (dd < best) { best = dd; part = 0; }
    if (arch == 0) { dd = sdEll(q - mix(el, hd, .55) - vec3(-.03, sg * .02, -.09), vec3(.1, .045, .19)); if (dd < best) { best = dd; part = 1; } }   // wide hanging sleeves
  }
  // the costume
  if (arch == 0) {                                       // a big bow tied at the front of the hakama
    dd = min(sdEll(q - vec3(.15, .055, .98), vec3(.03, .06, .04)), sdEll(q - vec3(.15, -.055, .98), vec3(.03, .06, .04)));
    dd = min(dd, sdCapsule(q, vec3(.16, 0, .97), vec3(.18, .02, .7), .02)); if (dd < best) { best = dd; part = 6; }
  } else if (arch == 1) {                                // a long dark wool coat, a red scarf, a spear
    float tz = clamp((1.36 - q.z) / .92, 0., 1.);
    dd = max(length(vec2(q.x - .02 * tz * sin(ph), q.y) * vec2(1., .84)) - mix(.165, .255, tz), max(q.z - 1.36, .44 - q.z)); if (dd < best) { best = dd; part = 5; }
    dd = min(length(vec2(length(q.xy) - .085, q.z - 1.39)) - .04, sdCapsule(q, vec3(.11, .05, 1.37), vec3(.15, .07, 1.06), .028)); if (dd < best) { best = dd; part = 6; }
    vec3 hp = vec3(.24, -(sh + .03), 1.13);
    dd = sdCapsule(q, vec3(hp.xy, .05), vec3(hp.xy, 1.76), .018); if (dd < best) { best = dd; part = 7; }
    dd = sdEll(q - vec3(hp.xy, 1.83), vec3(.025, .02, .08)); if (dd < best) { best = dd; part = 8; }
  } else if (arch == 2) {                                // a waistcoat, a neckerchief, a basket on the back
    dd = max(min(sdCapsule(q, vec3(0, 0, 1.), vec3(0, 0, 1.26), .133), sdEll(q - vec3(0, 0, 1.22), vec3(.128, sh * .87, .155))), -max(q.x - .05, abs(q.y) * 1.7 - (q.z - 1.1)));
    dd = max(dd, .97 - q.z); if (dd < best) { best = dd; part = 5; }
    dd = sdEll(q - vec3(.1, 0, 1.36), vec3(.04, .07, .035)); if (dd < best) { best = dd; part = 6; }
    dd = min(max(abs(length((q - vec3(-.25, 0, 0)).xy) - .12) - .014, abs(q.z - 1.1) - .16), max(length((q - vec3(-.25, 0, 0)).xy) - .12, abs(q.z - .955) - .015));
    if (dd < best) { best = dd; part = 7; }
  } else if (arch == 3) {                                // a pale travel cloak and a satchel
    float tz = clamp((1.38 - q.z) / .86, 0., 1.);
    float cr = q.z > 1.26 ? mix(.18, .12, (q.z - 1.26) / .12) : mix(.18, .25, tz);
    dd = max(abs(length(vec2(q.x + .01, q.y) * vec2(1.05, .84)) - cr) - .025, max(q.z - 1.38, .52 - q.z));
    dd = max(dd, -max(q.x - .05, abs(q.y) - .05 - tz * .05)); if (dd < best) { best = dd; part = 5; }
    dd = min(sdBox(q - vec3(.0, .2, .86), vec3(.07, .035, .07)) - .01, sdCapsule(q, vec3(.06, -.17, 1.34), vec3(.03, .2, .93), .013)); if (dd < best) { best = dd; part = 7; }
  } else if (arch == 4) {                                // a sailor collar and a bow
    dd = sdBox(q - vec3(-.08, 0, 1.3), vec3(.06, .16, .07)) - .01; if (dd < best) { best = dd; part = 5; }
    dd = min(sdEll(q - vec3(.13, .03, 1.27), vec3(.02, .035, .025)), sdEll(q - vec3(.13, -.03, 1.27), vec3(.02, .035, .025))); if (dd < best) { best = dd; part = 6; }
  } else if (arch == 5) {                                // a hooded work jacket, a bright guild sash, a hammer over the shoulder
    dd = min(sdEll(q - vec3(0, 0, 1.15), vec3(.14, sh * .94, .24)), sdEll(q - vec3(-.06, 0, 1.4), vec3(.08, .12, .06))); if (dd < best) { best = dd; part = 5; }
    dd = sdCapsule(q, vec3(.11, -.15, 1.33), vec3(.13, .15, .95), .025); if (dd < best) { best = dd; part = 6; }
    vec3 hp = vec3(.0, -(sh - .02), 1.36);
    dd = sdCapsule(q, hp, hp + vec3(-.3, 0, .18), .016); if (dd < best) { best = dd; part = 7; }
    dd = sdBox(q - hp - vec3(-.32, 0, .19), vec3(.035, .035, .07)); if (dd < best) { best = dd; part = 8; }
  } else if (arch == 6 || arch == 7) {                   // a knitted shawl (elder) or a cardigan (village woman); the elder's stick
    dd = max(sdEll(q - vec3(-.01, 0, 1.25), vec3(.155, sh + .055, .16)), -(q.z - (arch == 6 ? 1.08 : .98))); if (dd < best) { best = dd; part = 5; }
    if (arch == 6) { vec3 hp = vec3(.3, -(sh + .02), .84); dd = sdCapsule(q, hp + vec3(.02, 0, .06), vec3(hp.x + .06, hp.y, .0), .016); if (dd < best) { best = dd; part = 7; } }
  }
  gCrePart = part;
  return best;
}
// The player, the Gate Runner: Kisaragi Station's exhausted office worker, dressed for this world. Messy black hair
// with a small tied tail, a black hooded tunic (hood bunched at the neck) under an oversized navy greatcoat, wide black
// trousers wrapped at the ankle, pale thick-soled boots, a brass gate token on a blue cord, a canvas satchel, and a long
// red scarf: wrapped once, one end down the front, the long end hanging behind or streaming out with speed.
// Gear: the wrist turbine and hook launcher on the left arm, the boomerang in the right hand. With the fur coat: a fur
// parka over it all, hood up.
// pose bits: 1 lying, 2 climbing, 4 swimming, 8 throwing, 16 aiming the hook, 32 the boomerang in hand, 64 fur coat,
// 128..1023 hook aim pitch (7 steps), 1024..3072 speed (0 still, 1 walking, 2 running, falling or on the rope),
// 4096 the boomerang carried on the back, 8192 the right hand reaching over the shoulder for it
// parts (gPP): 0 skin, 1 black tunic, 2 trousers, 3 boots, 4 satchel, 5 navy coat, 6 hair, 7 boomerang, 8 launcher,
// 9 fur, 10 red scarf, 11 brass token, 12 blue cord, 13 brass turbine
int gPP;
float playerSDF(vec3 q, float ph, int pose) {
  if ((pose & 1) == 1) q = vec3(-(q.z - .22), q.y, q.x + .9);
  else if ((pose & 4) == 4) q = vec3(q.z - .3, q.y, q.x + .9);
  bool coat = (pose & 64) != 0, climbing = (pose & 2) == 2;
  float sw = sin(ph) * .35, best = 1e9, dd, speed = float((pose >> 10) & 3);
  int part = 0;
  // torso and hips: the black tunic
  dd = min(sdCapsule(q, vec3(0, 0, .98), vec3(0, 0, 1.3), .135), sdEll(q - vec3(0, 0, 1.22), vec3(.13, .2, .16))); if (dd < best) { best = dd; part = coat ? 9 : 1; }
  dd = sdEll(q - vec3(0, 0, .9), vec3(.13, .175, .12)); if (dd < best) { best = dd; part = 2; }
  // wide trousers, wrapped at the ankle, and chunky pale boots
  for (int k = Z0; k < 2; k++) {
    float sg = k == 0 ? -1. : 1., s2 = sw * sg;
    vec3 hip = vec3(0, sg * .095, .88), kn = vec3(s2 * .45, sg * .1, .47), ft = vec3(s2 * .3 - .02, sg * .1, .08);
    if (climbing) { kn = vec3(.18, sg * .12, .55 + sg * sin(ph * 1.5) * .1); ft = vec3(.1, sg * .12, .2 + sg * sin(ph * 1.5) * .1); }
    dd = min(sdCapsule(q, hip, kn, .076), sdCapsule(q, kn, ft, .066)); if (dd < best) { best = dd; part = 2; }
    dd = sdBox(q - (ft + vec3(.045, 0, -.03)), vec3(.105, .052, .05)) - .018; if (dd < best) { best = dd; part = 3; }
  }
  // the greatcoat, cut to fit: close over the chest and shoulders (the arms are its sleeves), a gentle flare to just
  // above the knee, open at the front, hem swinging with the stride; a turned-down collar
  {
    float cz = clamp((1.38 - q.z) / .8, 0., 1.), sway = (sin(ph) * .035 + speed * .025) * cz;
    float cr = q.z > 1.28 ? mix(.165, .12, (q.z - 1.28) / .1) : q.z > 1. ? .165 - (1.28 - q.z) * .02 : .159 + (1. - q.z) * .11;   // shoulders, waist, then the skirt
    vec2 cq = vec2(q.x + .005 + sway, q.y);
    dd = abs(length(cq * vec2(1.02, .76)) - cr) - .022;
    dd = max(dd, max(q.z - 1.38, .58 - q.z));
    dd = max(dd, -max(q.x - .03, abs(q.y) - .035 - cz * .07));
    dd = min(dd, length(vec2(length(q.xy * vec2(1., .82)) - .145, q.z - 1.38)) - .03);
    if (dd < best) { best = dd; part = coat ? 9 : 5; }
  }
  // head, messy black hair with a small tied tail, the hood bunched at the neck (or up, in the fur parka)
  vec3 hc = vec3(.02, 0, 1.6);
  dd = sdEll(q - hc, vec3(.112, .1, .12)); if (dd < best) { best = dd; part = 0; }
  dd = sdCapsule(q, vec3(.01, 0, 1.36), vec3(.02, 0, 1.5), .046); if (dd < best) { best = dd; part = 0; }
  if (coat) { dd = max(abs(length((q - vec3(-.01, 0, 1.62)) * vec3(1, 1, .92)) - .158) - .022, q.x - .07); if (dd < best) { best = dd; part = 9; } }
  else {
    dd = min(hairSDF(q - hc, 0, .112), sdCapsule(q, hc + vec3(-.1, 0, .0), hc + vec3(-.17, 0, -.1), .028)); if (dd < best) { best = dd; part = 6; }
    dd = sdEll(q - vec3(-.08, 0, 1.43), vec3(.07, .13, .055)); if (dd < best) { best = dd; part = 1; }
  }
  // the long red scarf: wrapped once, a short end down the front, the long end behind
  dd = length(vec2(length(q.xy * vec2(1., .9)) - .115, q.z - 1.44)) - .05;
  dd = min(dd, sdRibbon(q, vec3(.1, .05, 1.42), vec3(.15 + sw * .03, .08, 1.08), vec3(1, 0, 0), .045, .012));
  {
    float stream = climbing ? 0. : speed * .5;
    vec3 p0 = vec3(-.17, -.04, 1.42);                     // over the collar, so it hangs down the outside of the coat
    for (int k = Z0; k < 4; k++) {
      float fk = float(k), fl = sin(uTime * (6. + speed * 4.) - fk * 1.3) * (.04 + stream * .1);
      vec3 dir = normalize(mix(vec3(-.26, 0, -1.), vec3(-1., 0, .05 + fk * .06), stream) + vec3(0, fl, fl * .6));
      vec3 p1 = p0 + dir * .17;
      dd = min(dd, sdRibbon(q, p0, p1, normalize(vec3(-dir.z, 0, dir.x)), .05, .012));
      p0 = p1;
    }
  }
  if (dd < best) { best = dd; part = 10; }
  // the gate token on its blue cord, and the canvas satchel on a strap across the chest
  dd = sdBox(q - vec3(.15, .015, 1.19), vec3(.008, .028, .038)) - .004; if (dd < best) { best = dd; part = 11; }
  dd = min(sdCapsule(q, vec3(.08, .07, 1.39), vec3(.15, .02, 1.23), .007), sdCapsule(q, vec3(.08, -.06, 1.39), vec3(.15, .01, 1.23), .007)); if (dd < best) { best = dd; part = 12; }
  dd = min(sdBox(q - vec3(-.03, .27, .84), vec3(.09, .04, .085)) - .015, min(sdCapsule(q, vec3(.04, -.2, 1.36), vec3(.16, .0, 1.12), .014), sdCapsule(q, vec3(.16, .0, 1.12), vec3(.0, .26, .9), .014)));
  if (dd < best) { best = dd; part = 4; }
  if ((pose & 4096) != 0) {                                  // the boomerang slung across the back, elbow down
    dd = min(sdCapsule(q, vec3(-.28, .0, 1.02), vec3(-.27, .2, 1.27), .024), sdCapsule(q, vec3(-.28, .0, 1.02), vec3(-.27, -.21, 1.25), .024)); if (dd < best) { best = dd; part = 7; }
  }
  // arms: swinging, throwing, aiming the hook, or climbing. Coat sleeves pushed up to show the tunic's cuffs.
  float aim = float((pose >> 7) & 7) / 7. * 1.8 - .9;
  for (int k = Z0; k < 2; k++) {
    float sg = k == 0 ? -1. : 1.;                          // -1 right arm, +1 left arm (y points to your left)
    vec3 sh = vec3(0, sg * .24, 1.32), el = vec3(-sw * sg * .3, sg * .29, 1.04), hd = vec3(-sw * sg * .25 + .06, sg * .28, .8);
    if (k == 0 && (pose & 8) == 8) { el = vec3(.25, -.28, 1.42); hd = vec3(.52, -.24, 1.55); }
    if (k == 0 && (pose & 8192) != 0) { el = vec3(.12, -.3, 1.52); hd = vec3(-.14, -.16, 1.5); }   // reaching over the shoulder
    if (k == 1 && (pose & 16) == 16) { vec3 dir = vec3(cos(aim), 0, sin(aim)); el = sh + dir * .3 + vec3(0, .02, 0); hd = sh + dir * .6; }
    if (climbing) { float c2 = sin(ph * 1.5 + sg * 1.6); el = vec3(.15, sg * .27, 1.62 + c2 * .08); hd = vec3(.25, sg * .24, 1.9 + c2 * .12); }
    vec3 cuff = mix(el, hd, .72);
    dd = min(sdCapsule(q, sh, el, .058), sdCapsule(q, el, cuff, .054)); if (dd < best) { best = dd; part = coat ? 9 : 5; }
    dd = sdCapsule(q, cuff, hd, .047); if (dd < best) { best = dd; part = coat ? 9 : 1; }
    dd = length(q - hd) - .045; if (dd < best) { best = dd; part = 0; }
    vec3 fa = normalize(hd - el);
    if (k == 0 && (pose & 32) == 32 && !climbing) {         // the boomerang in the right hand
      vec3 side = normalize(cross(fa, vec3(0, 0, 1)) + vec3(0, 0, .001));
      dd = min(sdCapsule(q, hd, hd + fa * .1 + side * .13, .02), sdCapsule(q, hd, hd + fa * .1 - side * .13, .02)); if (dd < best) { best = dd; part = 7; }
    }
    if (k == 1) {                                            // the wrist turbine, and the hook launcher in the left hand
      dd = sdCapsule(q, mix(el, hd, .45), mix(el, hd, .7), .062); if (dd < best) { best = dd; part = 13; }
      if (!climbing) { dd = sdCapsule(q, hd - fa * .04, hd + fa * .2, .032); if (dd < best) { best = dd; part = 8; } }
    }
  }
  gPP = part;
  return best;
}
float creatureSDF(int i, vec3 p) {
  vec3 q = creLocal(i, p); int ty = int(uCreB[i].x + .5); float ph = uCreB[i].y, s = uCreB[i].z;
  gCrePart = 0;
  if (ty == 4) return sdEll(q, vec3(.42, .42, .6)) * s;
  if (ty == 26) {                                        // lore tablet (variant 0) or cloud shrine (1 broken, 2 rebuilt)
    int vr2 = int(uCreB[i].w) / 4;
    if (vr2 == 0) return (sdBox(q - vec3(0, 0, .65), vec3(.09, .38, .62)) - .03) * s;
    float base = sdBox(q - vec3(0, 0, .35), vec3(.32, .32, .35)) - .03;
    if (vr2 == 2) { float orb = length(q - vec3(0, 0, 1.05 + .06 * sin(uTime * 2.))) - .2; if (orb < base) { gCrePart = 3; return orb * s; } }
    else base = max(base, -(q.x + q.z - .5));
    return base * s;
  }
  if (ty == 25) {                                        // portal: a standing stone ring around a swirling disc
    vec3 r = q - vec3(0, 0, 1.5);
    float ring = length(vec2(length(r.yz) - 1.32, r.x)) - .17;
    float feet = min(length(max(abs(q - vec3(0, .9, .15)) - vec3(.25, .22, .15), 0.)), length(max(abs(q - vec3(0, -.9, .15)) - vec3(.25, .22, .15), 0.))) - .02;
    float disc = max(length(r.yz) - 1.2, abs(r.x) - .015);
    float d = min(ring, feet);
    if (disc < d) { d = disc; gCrePart = 3; }
    return d * s;
  }
  if (ty == 24) {                                        // campfire: a ring of stones, crossed logs, a flickering flame
    float logs = min(sdCapsule(q, vec3(-.45, -.2, .1), vec3(.45, .2, .1), .09), sdCapsule(q, vec3(-.45, .2, .1), vec3(.45, -.2, .1), .09));
    float ring = length(vec2(length(q.xy) - .62, q.z - .06)) - .09;
    float fl = sdEll(q - vec3(0, 0, .45 + .05 * sin(uTime * 9.)), vec3(.22, .22, .45 + .08 * sin(uTime * 13.)));
    float d = min(logs, ring);
    if (fl < d) { d = fl; gCrePart = 3; }
    return d * s;
  }
  if (ty == 28) return stairSDF(q);
  if (ty == 27) { float d = playerSDF(q, ph, (int(uCreB[i].w) / 4) >> 3); gCrePart = gPP; return d * s; }
  if (ty == 5) return folkSDF(q, ph, int(uCreB[i].w) / 4) * s;
  if ((ty >= 5 && ty <= 13) || ty == 20) return humanoidSDF(q, ty, ph, (int(uCreB[i].w) / 4) >> 3) * s;
  int vr = int(uCreB[i].w) / 4;
  if (ty == 14 || ty == 15) return quadSDF(q, ty, ph, (vr & 1) == 1) * s;
  if (ty == 16 || ty == 17) return wormSDF(q, ty, ph) * s;
  if (ty == 18 || ty == 19) return wyrmSDF(q, ty, ph) * s;
  if (ty == 21) return cloudSDF(q, ph) * s;
  if (ty == 22) return mechSDF(q, ph) * s;
  if (ty == 23) return trapSDF(q) * s;
  float head = length(q - vec3(.34, 0, .22)) - .1;
  float thor = sdEll(q - vec3(.12, 0, .22), vec3(.13, .1, .1));
  vec3 ar = ty == 1 ? vec3(.24, .16, .15) : ty == 2 ? vec3(.2, .14, .14) : vec3(.34, .1, .11);
  float abd = sdEll(q - vec3(ty == 3 ? -.28 : -.18, 0, .24), ar);
  float d = min(min(head, thor), abd);
  for (int k = Z0; k < 3; k++) {                        // six legs, walking in alternating tripods
    float fk = float(k), lx = .2 - fk * .09;
    for (int sd = -1; sd <= 1; sd += 2) {
      float sg = float(sd), sw = sin(ph + fk * 2.1 + (sg > 0. ? 0. : 3.14)) * .07;
      float reach = (ty == 3 && k == 2) ? .42 : .3;
      vec3 a = vec3(lx, sg * .06, .2), kn = vec3(lx + sw * .5, sg * reach * .7, .3);
      vec3 f = vec3(lx + sw + ((ty == 3 && k == 2) ? -.18 : 0.), sg * reach, max(0., .02 + sin(ph + fk * 2.1 + (sg > 0. ? 1.6 : 4.7)) * .04));
      if (ty == 2) { f.z = .1; kn.z = .2; f.y = sg * .16; }   // bees fly with their legs tucked
      d = min(d, min(sdCapsule(q, a, kn, .02), sdCapsule(q, kn, f, .015)));
    }
  }
  d = min(d, min(sdCapsule(q, vec3(.42, .03, .27), vec3(.56, .11, .42), .011), sdCapsule(q, vec3(.42, -.03, .27), vec3(.56, -.11, .42), .011)));
  if (ty != 1) {                                         // wings, beating
    float fl = ty == 2 ? sin(ph * 6.) * .7 : sin(ph * 3.) * .5;
    for (int sd = -1; sd <= 1; sd += 2) {
      float sg = float(sd); vec3 w = q - vec3(.04, sg * .17, .34);
      float ca = cos(fl), sa = sin(fl) * sg; w = vec3(w.x, ca * w.y + sa * w.z, -sa * w.y + ca * w.z);
      float wing = sdEll(w, ty == 2 ? vec3(.15, .18, .01) : vec3(.3, .13, .01));
      if (wing < d) { d = wing; gCrePart = 1; }
    }
  }
  return d * s;
}

// 12 creature (material 22)
// 11 snail (material 19 body, 20 shell)
// Trees. Types: 1 pine, 2 leafy, 3 bush (crystal underground), 4 emergent rainforest giant
// (buttress roots, umbrella crown, hanging vines), 5 palm (curved trunk, drooping fronds).
vec3 gCanC;                                   // centre of the canopy hit last, for its normal
// Bark limbs: n capsules from the trunk at height z0, splaying out (len) and up (rise). Angles come from the
// tree's position so every tree differs. Kept inside the tree's 5 m block (the march only looks there).
bool limbs(vec3 p, vec2 c, float z0, int n, float len, float rise, float rad, float seed) {
  if (p.z < z0 - rad - .1 || p.z > z0 + rise + rad + .1) return false;
  vec3 a = vec3(c, z0);
  for (int k = Z0; k < n; k++) {
    float an = (seed + float(k) / float(n) + .09 * sin(seed * 40. + float(k) * 3.)) * 6.2832;
    vec3 tip = vec3(c + vec2(cos(an), sin(an)) * len, z0 + rise);
    vec3 pa = p - a, ba = tip - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
    if (length(pa - ba * h) < rad * (1. - .45 * h)) return true;
  }
  return false;
}
int treeAt(ivec2 b, vec3 p) {
  if (b.x < 0 || b.y < 0 || b.x >= int(TN_) || b.y >= int(TN_)) return -1;
  vec4 tb = texelFetch(tTreeB, b, 0);
  int tt = int(tb.r + .5);
  if (tt == 0) return -1;
  vec4 ta = texelFetch(tTreeA, b, 0);
  float R = tb.g * (1. - .35 * tb.b), g = ta.z, th = ta.w;     // tb.b: broken branches shrink the crown
  vec2 dv = p.xy - ta.xy; float r = length(dv);
  if (r > R + 1.6 || p.z < g - .5 || p.z > g + th + R) return -1;
  gTree = ta; gTreeR = R;
  if (r < 2.7 && tt != 3 && tt != 5) {                  // limbs: pick the one band at this height, then a single call
    float seed = fract(ta.x * .137 + ta.y * .291), z0 = -1e9, len = 0., rise = 0., rad = 0.; int n = 0;
    float zf = tt == 4 ? g + th * .9 - .2 : g + th * .85 - .15;                         // fork you can stand on
    float zl = tt == 4 ? g + th * .62 : tt == 1 ? g + th * .28 - .15 : g + th * .72 - R * 1.05 - .1;   // lower limbs
    if (tt != 1 && p.z > zf - .5 && p.z < zf + 1.8) { z0 = zf; n = tt == 4 ? 4 : 3; len = tt == 4 ? 2.4 : 1.3; rise = tt == 4 ? 1.3 : .75; rad = tt == 4 ? .38 : .17; }
    else if (p.z > zl - .5 && p.z < zl + 2.6) { z0 = zl; seed += .31; n = tt == 4 ? 3 : tt == 1 ? 3 : 2; len = tt == 4 ? 2.5 : tt == 1 ? 1.1 : 1.6; rise = tt == 4 ? 2.2 : tt == 1 ? -.15 : .9; rad = tt == 4 ? .3 : tt == 1 ? .08 : .13; }
    if (n > 0 && r < len + rad && limbs(p, ta.xy, z0, n, len, rise, rad, seed)) { gK = 4; return 6; }
  }
  if (tt == 3) {
    float q = r / (R * (.85 + .3 * vnoise(p.xy * 3. + p.z * 2.)));
    if (q < 1. && p.z < g + th * sqrt(1. - q * q)) { gK = 7; return 9; }
    return -1;
  }
  if (tt == 4) {                                         // emergent giant
    float hz = (p.z - g) / th;
    float tr = mix(.6, .32, clamp(hz, 0., 1.));
    if (r < tr && hz < .9) { gK = 4; return 6; }
    if (p.z < g + 2.8) {                                 // buttress roots: four thin fins flaring out at the base
      float a = atan(dv.y, dv.x) * 4. / 6.2832, fin = abs(fract(a + .5) - .5) * r * 6.2832 / 4.;
      if (fin < .14 && r < 1.9 * (1. - (p.z - g) / 2.8) + .4) { gK = 4; return 6; }
    }
    vec3 cc = vec3(ta.xy, g + th * .9);
    vec3 d = (p - cc) / vec3(R, R, R * .32);
    if (length(d) < .85 + .25 * vnoise(p.xy * .9 + p.z)) { gK = 15; gCanC = cc; return 8; }
    for (int k = Z0; k < 4; k++) {                       // vines hanging from the crown
      float a = float(k) * 1.7 + ta.x;
      vec2 vp = ta.xy + vec2(cos(a), sin(a)) * R * (.45 + .1 * float(k));
      float vd = sdCapsule(p, vec3(vp, g + th * .86), vec3(vp + vec2(sin(uTime * .5 + a) * .3, 0.), g + 2. + float(k)), .06);
      if (vd < 0.) { gK = 15; gCanC = vec3(vp, p.z) - vec3(cos(a), sin(a), 0.); return 8; }
    }
    return -1;
  }
  if (tt == 5) {                                         // palm: a gently curved trunk and a crown of fronds
    float hz = clamp((p.z - g) / th, 0., 1.), ba = ta.y * 1.3;
    vec2 lean = vec2(cos(ba), sin(ba)) * 1.1 * hz * hz;
    if (length(dv - lean) < .2 - .06 * hz && p.z < g + th) { gK = 4; return 6; }
    vec3 top = vec3(ta.xy + vec2(cos(ba), sin(ba)) * 1.1, g + th);
    for (int k = Z0; k < 7; k++) {
      float a = float(k) * .898 + ta.x;
      vec2 dir = vec2(cos(a), sin(a));
      vec3 q = p - (top + vec3(dir * 1.0, -.35));
      vec3 lq = vec3(dot(q.xy, dir), dot(q.xy, vec2(-dir.y, dir.x)), q.z + .25 * dot(q.xy, dir));   // droop outward
      if (length(lq / vec3(1.25, .28, .07)) < 1.) { gK = 15; gCanC = top - vec3(0, 0, .6); return 8; }
    }
    return -1;
  }
  if (r < .3 && p.z < g + th * .85) { gK = 4; return 6; }
  if (tt == 1) {                                         // pine: stacked tiers
    float top = g + th, bot = g + th * .28;
    if (p.z > bot && p.z < top) {
      float s = (top - p.z) / (top - bot), tier = .62 + .38 * fract((top - p.z) * .55);
      if (r < R * s * tier + .12) { gK = 5; return 7; }
    }
  } else {                                               // leafy: lumpy squashed sphere
    vec3 d = vec3(dv, (p.z - (g + th * .72)) / 1.2);
    if (length(d) < R * (.82 + .3 * vnoise(p.xy * 1.7 + p.z * 1.3))) { gK = 6; return 8; }
  }
  return -1;
}

// 10 building block (material 9 + block id: 10 stone brick, 11 wood, 12 glass, 13 cobble, 14 dirt,
//    15 leaves, 16 sandstone, 17 dark planks, 18 glowstone)
int solid(vec3 p) {
  gNest = false;
  if (gMask != 0u) for (int i = Z0; i < uCreN; i++) {
    if ((gMask & (1u << uint(i))) == 0u) continue;
    vec2 bd = creBound(i); vec3 d = p - uCre[i].xyz - vec3(0, 0, bd.x); float r = bd.y;
    if (dot(d, d) < r * r && creatureSDF(i, p) < 0.) { gK = 12; gCreIdx = i; return 22; }
  }
  if (uSnail.z > -100.) { vec3 d = p - uSnail.xyz - vec3(0, 0, .2 * uSnail2.z); if (dot(d, d) < 2.3 * uSnail2.z * uSnail2.z && snailSDF(p) < 0.) { gK = 11; return 19 + gSnailPart; } }
  ivec3 vc = ivec3(floor(p));
  if (vc.z >= 0 && vc.z < VZ_ && all(greaterThanEqual(vc.xy, ivec2(0))) && all(lessThan(vc.xy, ivec2(int(N_))))) {
    uint sl = texelFetch(tVoxIdx, vc.xy >> 4, 0).r, v = 0u;
    if (sl > 0u) { int k = int(sl) - 1; v = texelFetch(tVox, ivec3((k % VAW_) * 16 + (vc.x & 15), (k / VAW_) * 16 + (vc.y & 15), vc.z), 0).r; }
    bool bitten = uEatCell.w > 0. && all(equal(ivec3(floor(p)), ivec3(uEatCell.xyz))) && length(p - uEatMouth.xyz) < uEatMouth.w;
    if (v > 0u && !(gSkipGlass && v == 3u) && !bitten) { gK = 10; return 9 + int(v); }
  }
  ivec2 c = ivec2(floor(p.xy));
  if (c.x < 0 || c.y < 0 || c.x >= int(N_) || c.y >= int(N_)) { if (uZone == 6) { gK = 13; return 1; } gK = 8; return p.z < WATER_ && uUnder == 0 ? 3 : -1; }   // caves end in rock, not sea
  vec4 cd = texelFetch(tCell, c, 0);
  int k = int(cd.r + .5);
  if (k == 1) { gK = 1; int km = int(cd.g + .5); if ((km == 5 || km == 15) && uZone == 0) { float top = nestTop(p.xy, cd.b); if (p.z >= top) return -1; gK = 0; gNest = true; gNestSelf = cd.b; return p.z > top - .35 && (km == 5 || !bareMound(p.xy)) ? 0 : 5; }   // ant-nest walls: earth, grass on top (bare under the mound, material 15)
    if (p.z >= cd.b) return -1; return km == 7 ? 23 : 4; }
  if (k == 2) {
    if (p.z < cd.a) { gK = 2; return 5; }
    if (p.z < cd.b && p.z > archUnder(p.xy)) { gK = 3; return 4; }
    return -1;
  }
  float h = groundAt(p.xy);
  vec2 up = texelFetch(tUpper, c, 0).rg;
  if (uZone == 5 && up.r > 0.) {                         // sky island: solid between its underside and its top (up.g); land below as usual
    if (p.z < up.g && p.z > up.r) { gK = 13; return p.z > up.g - 1.5 ? int(cd.g + .5) : 1; }
    if (p.z < h) { gK = 0; return 0; }
    if (p.z < WATER_ && uUnder == 0) { gK = 8; return 3; }
  } else {
    if (p.z < h) { gK = 0; int m = int(cd.g + .5); return m != 15 ? m : up.r > 0. || bareMound(p.xy) ? 5 : 0; }   // tunnel floors under a mound stay earth
    if (p.z < WATER_ && uUnder == 0) { gK = 8; return 3; }     // seen from above, water is a surface; from below it's open
    int um = int(cd.g + .5);
    if (uZone == 0 && up.r > 0. && p.z > up.r && (um == 5 || um == 15)) { float top = nestTop(p.xy, up.g); if (p.z < top) { gK = 0; gNest = true; gNestSelf = up.g; return p.z > top - .35 && (int(cd.g + .5) != 15 || !bareMound(p.xy)) ? 0 : 5; } }   // ant-nest roofs, smooth on top
    else if (up.g > up.r && up.r > 0. && p.z > up.r && p.z < up.g) { gK = 13; return int(cd.g + .5) == 4 ? 4 : 1; }   // cave ceilings, pyramid chambers, ant-nest roofs (grass on top)   // cave ceilings, pyramid chambers
  }
  ivec2 b = c / int(TB_);
  // one call site for trees (big function): own block, plus in the rainforest the three neighbours on our side
  vec2 fb = fract(p.xy / TB_);
  ivec2 sx = ivec2(fb.x < .5 ? -1 : 1, 0), sy = ivec2(0, fb.y < .5 ? -1 : 1);
  int nb = (uZone == 1 && p.z > h + 5.5) ? 4 : 1;        // below ~5.5 m only trunks exist, and trunks stay in their own block
  for (int k = Z0; k < nb; k++) { int m = treeAt(b + (k == 0 ? ivec2(0) : k == 1 ? sx : k == 2 ? sy : sx + sy), p); if (m >= 0) return m; }
  return -1;
}

// Painted faces: two eyes with a glint, brows, a small mouth; tired eyes have heavy lids. h is relative to the
// head's centre (+x the way it looks), r the head's radius.
vec3 paintFace(vec3 alb, vec3 h, float r, bool tired) {
  vec3 f = h / r;
  if (f.x < .45) return alb;
  vec3 dark = vec3(.1, .07, .07);
  for (int k = -1; k <= 1; k += 2) {
    float sk = float(k), lid = tired ? .2 : .9;
    vec2 e = vec2((f.y - sk * .38) / .16, (f.z + .08) / .22);
    if (length(e) < 1. && e.y < lid) { alb = dark; if (!tired && length(e - vec2(-.3 * sk, .35)) < .32) alb = vec3(.95); }
    if (abs(e.y - lid) < .16 && abs(e.x) < 1.15) alb = dark;
    vec2 bw = vec2((f.y - sk * .4) / .2, (f.z - .3 - (tired ? .03 : 0.)) / .045);
    if (length(bw) < 1.) alb = mix(alb, dark, .8);
  }
  if (abs(f.y) < .13 && abs(f.z + .5) < .035) alb *= .65;
  return alb;
}
vec3 sky(vec3 rd) {
  float e = max(rd.z, 0.);
  vec3 c = mix(uSkyHor, uSkyTop, pow(e, .55)) * mix(.05, 1., uDay);
  float low = clamp(1. - abs(uSun.z) * 4., 0., 1.);            // sunrise and sunset glow on the sun's side
  c += vec3(1., .45, .15) * low * pow(max(dot(normalize(vec3(rd.xy, 0.)), normalize(vec3(uSun.xy, 0.))), 0.), 3.) * (1. - e) * .6;
  float s = max(dot(rd, uSun), 0.);
  c += vec3(1., .92, .75) * (pow(s, 900.) * 4. + pow(s, 12.) * .22) * step(-.05, uSun.z);
  float m = max(dot(rd, -uSun), 0.);                             // the moon sits opposite the sun
  c += vec3(.85, .9, 1.) * smoothstep(.9994, .9997, m) * (1. - uDay);
  if (rd.z > .02) c += vec3(step(.9975, hash(floor(rd.xy / (rd.z + .3) * 260.)))) * (1. - uDay) * .9;   // stars
  if (rd.z > .005) {
    vec2 uv = rd.xy / (rd.z + .08) * .55 + uTime * .006;
    float cl = fbm(uv * 1.3), cov = smoothstep(.52, .74, cl);
    c = mix(c, vec3(.97) * (.82 + .25 * cl) * mix(.08, 1., uDay) + vec3(1., .5, .2) * low * .3, cov * smoothstep(.0, .1, rd.z) * .95);
  }
  return c;
}

// Running-bond bricks on walls, flagstones on top. Mortar lines, per-stone tint, a little bevel.
vec3 stone(vec3 p, vec3 n, float t) {
  vec2 uv; float bw, bh;
  if (abs(n.z) > .5) { uv = p.xy; bw = 1.; bh = 1.; }
  else { uv = vec2(abs(n.x) > .5 ? p.y : p.x, p.z); bw = 1.; bh = .5; }
  float row = floor(uv.y / bh);
  uv.x += mod(row, 2.) * bw * .5;
  vec2 id = vec2(floor(uv.x / bw), row);
  vec2 f = vec2(fract(uv.x / bw) * bw, fract(uv.y / bh) * bh);
  float e = min(min(f.x, bw - f.x), min(f.y, bh - f.y));
  float fade = clamp(1.6 - t / 70., 0., 1.);             // keep far mortar from shimmering
  float mortar = (1. - smoothstep(.025, .045, e)) * fade;
  float bevel = mix(1., smoothstep(.04, .11, e) * .14 + .86, fade);
  vec3 base = vec3(.70, .66, .60) * (.84 + .24 * hash(id + 17.)) * (.94 + .12 * vnoise(uv * 11.));
  return mix(base * bevel, vec3(.40, .38, .35), mortar);
}
vec3 voussoirs(vec3 p, float t) {                        // arch underside: wedge stones around the curve
  float u = clamp((p.x - uGate.x) / uGate.y, -1., 1.), ang = acos(u) * uGate.y;
  return stone(vec3(p.y, 0., ang), vec3(0, 1, 0), t);
}

vec2 faceUV(vec3 b, vec3 n) { return abs(n.z) > .5 ? b.xy : vec2(abs(n.x) > .5 ? b.y : b.x, b.z); }
float worleyEdge(vec2 p) {                               // distance between nearest two cells: small on stone joints
  vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y), o = vec2(hash(i + g), hash(i + g + 19.7)) * .8 + .1;
    float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return d2 - d1;
}
vec3 planks(vec2 uv, vec3 tint) {                        // 4 boards per block, grain, dark seams
  float board = floor(uv.y * 4.), seam = 1. - smoothstep(.03, .07, min(fract(uv.y * 4.), 1. - fract(uv.y * 4.)) / 4.);
  float grain = vnoise(vec2(uv.x * 2.5 + board * 7.3, uv.y * 40.)) * .5 + vnoise(vec2(uv.x * 9., board * 3.1)) * .5;
  return tint * (.78 + .3 * grain) * (.9 + .2 * hash(vec2(board, floor(uv.x)))) * (1. - .45 * seam);
}
float shadow0(vec3 p);
float shadow(vec3 p) { bool k = gSkipGlass; gSkipGlass = true; float s = shadow0(p); gSkipGlass = k; return s; }   // glass lets sunlight through
float shadow0(vec3 p) {
  float t = .06;
  float en[MAXC], ex[MAXC];
  for (int i = 0; i < MAXC; i++) {
    en[i] = 1e9; ex[i] = -1.;
    if (i >= uCreN) continue;
    vec2 bd = creBound(i); vec3 oc = p - uCre[i].xyz - vec3(0, 0, bd.x);
    float bq = dot(oc, uLight), cq = dot(oc, oc) - bd.y * bd.y, disc = bq * bq - cq;
    if (disc > 0.) { en[i] = -bq - sqrt(disc); ex[i] = -bq + sqrt(disc); }
  }
  int sc[MAXC], scN = 0;
  for (int i = 0; i < MAXC; i++) if (ex[i] > 0.) sc[scN++] = i;
  float tMaxS = uZone == 1 ? 25. : 70.;
  for (int i = Z0; i < 32; i++) {
    vec3 q = p + uLight * t;
    if (q.z > MAXH_) return 1.;
    ivec2 bc = ivec2(floor(q.xy / 8.));
    float bm = (bc.x >= 0 && bc.y >= 0 && bc.x < int(N_) / 8 && bc.y < int(N_) / 8) ? texelFetch(tMax, bc, 0).r : WATER_;
    if (q.z > bm && length(q.xy - uSnail.xy) > 2.5) {    // sun rays only climb: above this block's max, nothing here can block
      vec2 bmin = vec2(bc) * 8., bmax = bmin + 8.;
      vec2 dist = mix(q.xy - bmin, bmax - q.xy, step(0., uLight.xy)) / max(abs(uLight.xy), vec2(1e-5));
      t += min(dist.x, dist.y) + .02;
    } else {
      gMask = 0u;
      for (int j = 0; j < scN; j++) { int k = sc[j]; if (t > en[k] - .1 && t < ex[k] + .1) gMask |= 1u << uint(k); }
      if (solid(q) >= 0) return 0.;
      t += length(q.xy - uSnail.xy) < 2. ? .02 : gMask != 0u ? .04 : .06 + t * .1;   // fine steps through the snail's thin shapes
    }
    if (t > tMaxS) break;
  }
  return 1.;
}

// First-person hands, in camera space: organic articulated fingers with smin blending,
// AoT-style spinning wire-reel turbine on the left wrist bracer, compact hand-crossbow,
// and realistic skin shading with subsurface scattering and contact AO.
mat3 rot3(vec3 a) {
  float cx = cos(a.x), sx = sin(a.x), cy = cos(a.y), sy = sin(a.y), cz = cos(a.z), sz = sin(a.z);
  return mat3(cy, 0, -sy, 0, 1, 0, sy, 0, cy) * mat3(1, 0, 0, 0, cx, sx, 0, -sx, cx) * mat3(cz, sz, 0, -sz, cz, 0, 0, 0, 1);
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float sdCyl(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// 0 skin, 1 sleeve, 2 boomerang, 3 crossbow stock, 4 block, 5 flame, 6 steel limbs/bolt, 7 brass turbine/fittings, 8 wound cable, 9 leather bracer
int gHandPart;
vec3 gHandQ;

float oneHand(vec3 q, float curl, int which) {
  float sg = which == 0 ? 1.0 : -1.0; // 0 Left Hand (Crossbow), 1 Right Hand (Free/Boomerang)
  gHandPart = 0;

  // Trapezoidal palm with contoured thenar & hypothenar padding
  float palm = sdBox(q - vec3(0.0, -0.002, 0.035), vec3(0.036, 0.013, 0.044)) - 0.012;
  float d = palm;

  // 4 Articulated Fingers (2 phalanx segments each + knuckle webbing)
  for (int k = Z0; k < 4; k++) {
    float x = sg * (0.018 - float(k) * 0.020);
    float L = k == 1 ? 0.082 : (k == 0 ? 0.074 : (k == 2 ? 0.076 : 0.062));
    float cBase = curl * (k == 0 ? 0.82 : 1.0);
    vec3 a = vec3(x, 0.002, 0.080);
    vec3 j1 = a + vec3(0.0, -cBase * L * 0.35, L * 0.55 * (1.0 - cBase * 0.25));
    vec3 b = j1 + vec3(0.0, -cBase * L * 0.65, L * 0.45 * (1.0 - cBase * 0.65));
    float fSeg = min(sdCapsule(q, a, j1, 0.0094), sdCapsule(q, j1, b, 0.0080));
    d = smin(d, fSeg, 0.011);
  }

  // Opposable Thumb (Metacarpal pad + 2 articulated bending segments)
  vec3 thBase = vec3(sg * 0.040, -0.008, 0.024);
  vec3 thMid = thBase + vec3(sg * 0.020, -0.010 - curl * 0.012, 0.028);
  vec3 thTip = thMid + vec3(sg * 0.014 - sg * curl * 0.020, -0.012 - curl * 0.028, 0.030 * (1.0 - curl * 0.35));
  float thumb = min(sdCapsule(q, thBase, thMid, 0.0120), sdCapsule(q, thMid, thTip, 0.0098));
  d = smin(d, thumb, 0.015);

  // Wrist narrowing & Forearm taper
  float wrist = sdCapsule(q, vec3(0.0, -0.004, -0.015), vec3(0.0, -0.022, -0.10), 0.026);
  float arm = sdCapsule(q, vec3(0.0, -0.022, -0.10), vec3(0.0, -0.048, -0.36), 0.033);
  d = smin(d, wrist, 0.018);
  if (arm < d) {
    d = arm;
    gHandPart = (which == 0 && q.z > -0.24) ? 9 : (q.z < -0.10 ? 1 : 0);
  }

  // Raised fabric / leather cuff rim
  float cuff = sdCapsule(q, vec3(0.0, -0.020, -0.095), vec3(0.0, -0.020, -0.105), which == 0 ? 0.036 : 0.033);
  if (cuff < d) { d = cuff; gHandPart = which == 0 ? 9 : 1; }

  // --- LEFT HAND (which == 0): AoT Forearm Turbine & Grappling Crossbow ---
  if (which == 0) {
    // Leather Gauntlet Bracer on the forearm
    float bracer = sdCapsule(q, vec3(0.0, -0.018, -0.065), vec3(0.0, -0.040, -0.22), 0.035);
    if (bracer < d) { d = bracer; gHandPart = 9; }

    // Brass Bracer Ring Straps
    float ring1 = abs(length(q.xy - vec2(0.0, -0.018)) - 0.036) - 0.003;
    float ring2 = abs(length(q.xy - vec2(0.0, -0.038)) - 0.036) - 0.003;
    if (abs(q.z - (-0.070)) < 0.006 && ring1 < d) { d = ring1; gHandPart = 7; }
    if (abs(q.z - (-0.200)) < 0.006 && ring2 < d) { d = ring2; gHandPart = 7; }

    // --- AoT Miniature Wire-Reel Turbine Spool (Mounted on top of wrist in full view) ---
    vec3 pSp = q - vec3(0.0, 0.028, -0.080);
    // Brass Spool Casing & Rim
    float spRim = sdCyl(pSp, 0.026, 0.010);
    if (spRim < d) { d = spRim; gHandPart = 7; }
    // Inner Wound Cable Coils
    float spWire = sdCyl(pSp, 0.021, 0.008);
    if (spWire < d) { d = spWire; gHandPart = 8; }
    // Spinning Turbine Spokes / Ribs
    float ang = uHookSpin;
    vec2 rotP = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * pSp.xz;
    float spokes = max(sdBox(vec3(rotP.x, pSp.y, rotP.y), vec3(0.024, 0.011, 0.0035)), length(pSp.xz) - 0.025);
    spokes = min(spokes, max(sdBox(vec3(rotP.y, pSp.y, rotP.x), vec3(0.024, 0.011, 0.0035)), length(pSp.xz) - 0.025));
    if (spokes < d) { d = spokes; gHandPart = 7; }

    // Brass Cable Roller Guide (mounted over knuckles)
    float guide = sdBox(q - vec3(0.0, 0.020, -0.020), vec3(0.009, 0.007, 0.009)) - 0.003;
    if (guide < d) { d = guide; gHandPart = 7; }

    // Taut Steel Cable feeding from wrist spool into crossbow stock
    float wire = sdCapsule(q, vec3(0.0, 0.026, -0.080), vec3(0.0, 0.015, 0.06), 0.0028);
    if (wire < d) { d = wire; gHandPart = 8; }

    // --- The Grappling Crossbow ---
    // Dark walnut / forged iron stock
    float stock = sdBox(q - vec3(0.0, 0.010, 0.11), vec3(0.015, 0.013, 0.075)) - 0.003;
    if (stock < d) { d = stock; gHandPart = 3; }

    // Recurve spring-steel bow limbs (prods)
    vec3 qLimb = vec3(abs(q.x), q.y, q.z);
    float limbs = sdCapsule(qLimb, vec3(0.0, 0.012, 0.13), vec3(0.088, 0.010, 0.165), 0.0055);
    limbs = min(limbs, sdCapsule(qLimb, vec3(0.088, 0.010, 0.165), vec3(0.105, 0.014, 0.155), 0.0042));
    if (limbs < d) { d = limbs; gHandPart = 6; }

    // Front Stirrup / Muzzle guide ring
    float stirrup = max(abs(length(q.xy - vec2(0.0, 0.010)) - 0.019) - 0.004, abs(q.z - 0.185) - 0.003);
    if (stirrup < d) { d = stirrup; gHandPart = 6; }

    // Harpoon Bolt with 3 Barbed Claws (visible when loaded, leaves muzzle when launched)
    if (uHookLoaded > 0.5) {
      vec3 hpTip = vec3(0.0, 0.010, 0.225);
      float bolt = sdCapsule(q, vec3(0.0, 0.010, 0.16), hpTip, 0.0045);
      float b1 = sdCapsule(q, hpTip, hpTip + vec3( 0.018,  0.014, -0.028), 0.0032);
      float b2 = sdCapsule(q, hpTip, hpTip + vec3(-0.018,  0.014, -0.028), 0.0032);
      float b3 = sdCapsule(q, hpTip, hpTip + vec3( 0.000, -0.022, -0.028), 0.0032);
      bolt = min(bolt, min(b1, min(b2, b3)));
      if (bolt < d) { d = bolt; gHandPart = 6; }
    }
  }

  // --- RIGHT HAND (which == 1): Boomerang & Block ---
  if (which == 1 && uHeld == 1) { // Boomerang: carved aerofoil blades + leather grip
    vec3 qb1 = rot3(vec3(0, 0,  0.52)) * (q - vec3( 0.05, -0.03, 0.09));
    vec3 qb2 = rot3(vec3(0, 0, -0.52)) * (q - vec3(-0.05, -0.03, 0.09));
    float bm = min(sdBox(qb1, vec3(0.10, 0.010, 0.020)) - 0.003, sdBox(qb2, vec3(0.10, 0.010, 0.020)) - 0.003);
    if (bm < d) { d = bm; gHandPart = 2; }
    float wrap = sdBox(q - vec3(0.0, -0.03, 0.09), vec3(0.022, 0.013, 0.024)) - 0.002;
    if (wrap < d) { d = wrap; gHandPart = 9; }
    if (uFlame > 0.5) {
      float fl = length((q - vec3(0.0, 0.05, 0.10)) * vec3(1.0, 0.6, 1.0)) - 0.055 - 0.015 * sin(uTime * 20.0);
      if (fl < d) { d = fl; gHandPart = 5; }
    }
  }
  if (which == 1 && uHeld == 3) { // Held block
    float bk = sdBox(q - vec3(0.0, -0.055, 0.085), vec3(0.054)) - 0.005;
    if (bk < d) { d = bk; gHandPart = 4; }
  }

  return d;
}

float handsSDF(vec3 pc) {
  float d = 1e9; int part = 0; vec3 bQ = vec3(0.0);
  for (int h = Z0; h < 2; h++) {
    if (uHandP[h].w < 0.5) continue;
    vec3 q = transpose(rot3(uHandR[h].xyz)) * (pc - uHandP[h].xyz);
    float hd = oneHand(q, uHandR[h].w, h);
    if (hd < d) { d = hd; part = gHandPart; bQ = q; }
  }
  gHandPart = part;
  gHandQ = bQ;
  return d;
}

bool drawHands(vec3 rd, out vec4 res) {
  vec3 rc = vec3(dot(rd, uRight), dot(rd, uUp), dot(rd, uFwd)); // ray in camera space
  bool any = false;
  for (int h = Z0; h < 2; h++) {
    if (uHandP[h].w < 0.5) continue;
    vec3 c = uHandP[h].xyz + rot3(uHandR[h].xyz) * vec3(0.0, -0.02, -0.05);
    float b = dot(c, rc), cq = dot(c, c) - 0.42 * 0.42;
    if (b * b - cq > 0.0) any = true;
  }
  if (!any) return false;

  float t = 0.02;
  for (int i = Z0; i < 40; i++) {
    float d = handsSDF(rc * t);
    if (d < 0.0006) {
      vec3 pc = rc * t, n = vec3(0.0);
      for (int k = Z0; k < 4; k++) {
        vec3 e = 0.5773 * (2.0 * vec3(float(((k + 3) >> 1) & 1), float((k >> 1) & 1), float(k & 1)) - 1.0);
        n += e * handsSDF(pc + e * 0.002);
      }
      n = normalize(n);
      handsSDF(pc);
      vec3 nw = normalize(uRight * n.x + uUp * n.y + uFwd * n.z);

      // Distinct material properties
      vec3 alb;
      float specPower = 28.0;
      float specStrength = 0.10;
      bool isMetal = false;

      if (gHandPart == 1) { // Sleeve fabric
        alb = uSleeve;
        specStrength = 0.03;
      } else if (gHandPart == 2) { // Boomerang wood
        alb = vec3(0.55, 0.36, 0.18);
        specStrength = 0.08;
      } else if (gHandPart == 3) { // Crossbow stock (dark walnut / iron)
        alb = vec3(0.26, 0.20, 0.16);
        specStrength = 0.14;
      } else if (gHandPart == 4) { // Block
        alb = uHeldCol;
        specStrength = 0.08;
      } else if (gHandPart == 5) { // Flame
        res = vec4(vec3(1.4, 0.7, 0.2), 1.0); return true;
      } else if (gHandPart == 6) { // Spring-steel limbs & harpoon claws
        alb = vec3(0.38, 0.40, 0.44);
        specStrength = 0.60;
        specPower = 60.0;
        isMetal = true;
      } else if (gHandPart == 7) { // Polished brass turbine & fittings
        alb = vec3(0.86, 0.68, 0.28);
        specStrength = 0.75;
        specPower = 50.0;
        isMetal = true;
      } else if (gHandPart == 8) { // Wound wire / cable
        alb = vec3(0.74, 0.70, 0.60);
        specStrength = 0.18;
      } else if (gHandPart == 9) { // Leather bracer & straps
        alb = vec3(0.36, 0.22, 0.13);
        specStrength = 0.08;
      } else { // 0: Organic Skin with natural color gradients
        alb = uSkin;
        // Warm rosy blush on knuckles & fingertips
        float blush = smoothstep(0.06, 0.10, gHandQ.z) * 0.26;
        alb = mix(alb, vec3(0.92, 0.42, 0.36), blush);
        // Paler, softer tone on palm side
        float pale = smoothstep(0.002, -0.015, gHandQ.y) * 0.18;
        alb = mix(alb, vec3(0.95, 0.76, 0.68), pale);
        specStrength = 0.12;
        specPower = 22.0;
      }

      // Contact Ambient Occlusion (AO)
      float ao = clamp(handsSDF(pc + n * 0.012) / 0.012, 0.35, 1.0) * clamp(handsSDF(pc + n * 0.035) / 0.035, 0.55, 1.0);

      // Lighting: Ambient + Wrapped Diffuse + Specular
      vec3 amb = mix(vec3(0.10, 0.12, 0.22), vec3(0.55, 0.64, 0.82), uDay) * (0.55 + 0.2 * nw.z);
      float diff = max(0.0, (dot(nw, uLight) + 0.25) / 1.25);
      vec3 c = alb * (amb + uLightCol * diff * 0.9) * ao;

      // Skin Subsurface Scattering (warm transmission backlight)
      if (gHandPart == 0) {
        float sss = pow(clamp(dot(-nw, uLight), 0.0, 1.0), 2.5) * pow(clamp(dot(rd, uLight), 0.0, 1.0), 2.0);
        c += vec3(0.55, 0.18, 0.07) * sss * 0.45;
      }

      if (uZone == 6 || uLantern > .5) c += alb * vec3(1.0, 0.78, 0.5) * 0.7; // lantern
      if (uFire.w > 0.0) c += alb * vec3(1.0, 0.55, 0.2) * uFire.w * 0.02 * max(0.0, 1.0 - length(uFire.xyz - uPos) / 25.0);

      // Specular highlight (colored for metals, white for dielectrics)
      vec3 specCol = isMetal ? alb : vec3(1.0);
      c += specCol * pow(max(dot(reflect(rd, nw), uLight), 0.0), specPower) * specStrength;

      if (uUnder == 1) c = mix(c * vec3(0.6, 0.9, 1.0), vec3(0.03, 0.15, 0.2), 0.3);
      res = vec4(c, 1.0);
      return true;
    }
    t += d;
    if (t > 1.25) break;
  }
  return false;
}

void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2. - 1.;
  vec3 rd = normalize(uFwd + uRight * ndc.x * uTanH + uUp * ndc.y * uTanH * uRes.y / uRes.x);
  vec3 ro = uPos;
  vec4 hc; if (drawHands(rd, hc)) { o = hc; return; }
  float t = .05, tp = .05; int hit = -1;
  // where this ray passes the snail's bounding sphere: there we step by its distance field so it can't be missed
  float sEnter = 1e9, sExit = -1.;
  float cEnter[MAXC], cExit[MAXC];                       // the same guard for every creature
  for (int i = 0; i < MAXC; i++) {
    cEnter[i] = 1e9; cExit[i] = -1.;
    if (i >= uCreN) continue;
    vec2 bd = creBound(i); vec3 oc = ro - uCre[i].xyz - vec3(0, 0, bd.x); float r = bd.y + .03;
    float bq = dot(oc, rd), cq = dot(oc, oc) - r * r, disc = bq * bq - cq;
    if (disc > 0.) { cEnter[i] = -bq - sqrt(disc); cExit[i] = -bq + sqrt(disc); }
  }
  int cand[MAXC], candN = 0;                              // only the creatures this ray passes near (usually none)
  for (int i = 0; i < MAXC; i++) if (cExit[i] > 0.) cand[candN++] = i;
  if (uSnail.z > -100.) {
    vec3 sc = uSnail.xyz + vec3(0, 0, .2 * uSnail2.z), oc = ro - sc; float sr = 1.52 * uSnail2.z;
    float bq = dot(oc, rd), cq = dot(oc, oc) - sr * sr, disc = bq * bq - cq;
    if (disc > 0.) { sEnter = -bq - sqrt(disc); sExit = -bq + sqrt(disc); }
  }
  // see-through glass: the first pane records its reflection, then the ray carries on behind it
  bool thruGlass = false; vec3 glassRefl = vec3(0); float glassFr = 0.;
  for (int pass = Z0; pass < 2; pass++) {
  hit = -1;
  bool surfBelow = false;
  for (int i = 0; i < 1000; i++) {
    vec3 p = ro + rd * t;
    if (t > uMaxD || (p.z > MAXH_ && rd.z >= 0.)) break;
    if (uUnder == 1 && p.z > WATER_) { hit = 3; surfBelow = true; break; }   // looking up at the surface from underwater
    gMask = 0u;
    for (int j = 0; j < candN; j++) { int k = cand[j]; if (t > cEnter[k] - .05 && t < cExit[k] + .05) gMask |= 1u << uint(k); }
    int m = solid(p);
    if (m >= 0) { hit = m; break; }
    tp = t;
    float st0 = uZone == 1 ? .025 + t * .012 : .015 + t * .0075, st = st0;
    // empty-space skipping with an 8x8-cell max-height grid
    ivec2 bc = ivec2(floor(p.xy / 8.));
    float bm = (bc.x >= 0 && bc.y >= 0 && bc.x < int(N_) / 8 && bc.y < int(N_) / 8) ? texelFetch(tMax, bc, 0).r : WATER_;
    if (p.z > bm + .05 && length(p.xy - uSnail.xy) > 2.5) {   // never skip over the snail
      vec2 bmin = vec2(bc) * 8., bmax = bmin + 8.;
      vec2 dist = mix(p.xy - bmin, bmax - p.xy, step(0., rd.xy)) / max(abs(rd.xy), vec2(1e-5));
      float vert = rd.z < 0. ? (p.z - bm) / -rd.z : 1e9;
      st = max(st, min(min(dist.x, dist.y) + .02, vert));
    }
    // the snail is too small for the skipping grid: never jump past its bounding sphere, and inside it
    // step by its distance field so even the thin stalks are hit
    if (t < sEnter) st = min(st, max(sEnter - t, .002));
    else if (t < sExit) st = min(st, clamp(snailSDF(p) * .9, .003, st0));
    for (int j = 0; j < candN; j++) {
      int i = cand[j];
      if (t < cEnter[i]) st = min(st, max(cEnter[i] - t, .002));
      else if (t < cExit[i]) st = min(st, clamp(creatureSDF(i, p) * .9, .002, st0));
    }
    t += st;
  }
  if (surfBelow) {
    float ts = (WATER_ - ro.z) / max(rd.z, 1e-4); vec3 sp = ro + rd * ts;
    vec3 c = vec3(.30, .58, .66) * (.7 + .3 * vnoise(sp.xy * 1.3 + uTime * .6)) * mix(.15, 1., uDay);
    c = mix(c, vec3(.03, .15, .2) * mix(.2, 1., uDay), 1. - exp(-ts / 9.));
    o = vec4(c, 1.); return;
  }
  if (hit >= 0) for (int i = Z0; i < 8; i++) { float mt = (t + tp) * .5; if (solid(ro + rd * mt) >= 0) t = mt; else tp = mt; }
  if (hit == 12 && pass == 0) {
    vec3 gb = ro + rd * t, ga = ro + rd * tp, d = abs(floor(gb) - floor(ga));
    vec3 gn = d.x > .5 ? vec3(-sign(rd.x), 0, 0) : d.y > .5 ? vec3(0, -sign(rd.y), 0) : vec3(0, 0, -sign(rd.z));
    vec3 q = fract(gb), e3 = min(q, 1. - q) + abs(gn) * 9.;
    if (min(e3.x, min(e3.y, e3.z)) > .075) {               // the pane, not the frame: look through it
      vec3 rf = reflect(rd, gn);
      glassFr = .08 + .55 * pow(1. - max(dot(-rd, gn), 0.), 4.);
      glassRefl = sky(rf) + vec3(1., .9, .7) * pow(max(dot(rf, uSun), 0.), 300.) * 2.;
      thruGlass = true; gSkipGlass = true; tp = t; t += .01;
      continue;
    }
  }
  break;
  }
  vec3 col;
  if (hit < 0 && uUnder == 1) { o = vec4(vec3(.03, .15, .2) * mix(.2, 1., uDay), 1.); return; }
  if (hit < 0 && uZone == 1 && rd.z < .25) { o = vec4(uSkyHor * mix(.05, 1., uDay), 1.); return; }   // the haze swallows the jungle's horizon
  if (hit < 0) { col = uZone == 6 ? uSkyHor : sky(rd) * (1. - .5 * uGloom); if (thruGlass) col = mix(col * vec3(.86, .95, .97), glassRefl, glassFr); o = vec4(col, 1.); return; }
  vec3 b = ro + rd * t, a = ro + rd * tp;
  hit = solid(b);
  for (int i = Z0; i < 4 && hit < 0; i++) { t += .0015; b = ro + rd * t; hit = solid(b); }   // the refined point can round back outside a surface (map coords are ~500: float steps are ~6e-5)
  int k = gK; vec4 tr = gTree; bool nestHit = gNest; float nestSelf = gNestSelf;

  // surface normal
  vec3 n;
  if (k == 0 && nestHit && b.z > nestTop(b.xy, nestSelf) - .2) {   // top of nest earth: slope of the smoothed surface
    vec2 e = vec2(.25, 0.);
    n = normalize(vec3(nestTop(b.xy - e.xy, nestSelf) - nestTop(b.xy + e.xy, nestSelf), nestTop(b.xy - e.yx, nestSelf) - nestTop(b.xy + e.yx, nestSelf), .5));
  } else if (k == 0) {
    vec2 e = vec2(.25, 0.);
    n = normalize(vec3(groundAt(b.xy - e.xy) - groundAt(b.xy + e.xy), groundAt(b.xy - e.yx) - groundAt(b.xy + e.yx), .5));
  } else if (k == 8) n = vec3(0, 0, 1);
  else if (k == 4) n = normalize(vec3(b.xy - tr.xy, 0.));
  else if (k == 5) n = normalize(vec3(normalize(b.xy - tr.xy + 1e-4), .65));
  else if (k == 6) n = normalize(vec3(b.xy - tr.xy, (b.z - (tr.z + tr.w * .72)) / 1.2));
  else if (k == 7) n = normalize(vec3(b.xy - tr.xy, b.z - tr.z + .2));
  else if (k == 15) n = normalize((b - gCanC) * vec3(1, 1, 2.5));
  else if (k == 12) {                                     // creature: gradient of its distance field
    int ci = gCreIdx; n = vec3(0);
    for (int k = Z0; k < 4; k++) { vec3 e = .5773 * (2. * vec3(float(((k + 3) >> 1) & 1), float((k >> 1) & 1), float(k & 1)) - 1.); n += e * creatureSDF(ci, b + e * .006); }
    n = normalize(n);
    int fty = int(uCreB[ci].x + .5);
    if ((fty >= 5 && fty <= 13) || fty == 20 || fty == 27) {   // people are faceted, low-poly style
      float cs = cos(uCre[ci].w), sn = sin(uCre[ci].w);
      vec3 ln = normalize(floor(vec3(cs * n.x + sn * n.y, -sn * n.x + cs * n.y, n.z) * 1.7 + .5));
      n = vec3(cs * ln.x - sn * ln.y, sn * ln.x + cs * ln.y, ln.z);
    }
    creatureSDF(ci, b);                                    // restore which part was hit
  }
  else if (k == 11) {                                     // snail: gradient of its distance field
    n = vec3(0);
    for (int k = Z0; k < 4; k++) { vec3 e = .5773 * (2. * vec3(float(((k + 3) >> 1) & 1), float((k >> 1) & 1), float(k & 1)) - 1.); n += e * snailSDF(b + e * .01); }
    n = normalize(n);
  }
  else if (k == 10) {                                     // block: the face we crossed into it through
    vec3 d = abs(floor(b) - floor(a));
    n = d.x > .5 ? vec3(-sign(rd.x), 0, 0) : d.y > .5 ? vec3(0, -sign(rd.y), 0) : vec3(0, 0, -sign(rd.z));
  }
  else if (k == 3 && b.z - archUnder(b.xy) < .06 && a.z < b.z + .5) {
    // arch underside: exact normal from the curve z = spring + rise * sqrt(1 - u^2)
    float u = clamp((b.x - uGate.x) / uGate.y, -.995, .995);
    float dzdx = -uGate.w * u / (sqrt(1. - u * u) * uGate.y);
    n = normalize(vec3(dzdx, 0., -1.));
    k = 9;                                                  // marks: use voussoir texture
  } else {
    n = vec3(0, -sign(rd.y), 0);
    for (int k = Z0; k < 2; k++) {                       // which face did we cross? (one solid() call site)
      if (k == 1 && floor(a.x) == floor(b.x)) break;
      if (solid(k == 0 ? vec3(b.xy, a.z) : vec3(a.x, b.y, b.z)) < 0) { n = k == 0 ? vec3(0, 0, a.z > b.z ? 1. : -1.) : vec3(-sign(rd.x), 0, 0); break; }
    }
  }

  // albedo
  vec3 alb;
  float pn = vnoise(b.xy * 3.1 + b.z * 1.7) * .6 + vnoise(b.xy * 9.3 - b.z * 2.3) * .4;   // smooth grain, no squares
  if (hit == 4) alb = k == 9 ? voussoirs(b, t) : stone(b, n, t);
  else if (hit == 0) {
    vec3 g0 = uZone == 1 ? vec3(.13, .44, .12) : uZone == 2 ? vec3(.17, .15, .14) : uZone == 3 ? vec3(.88, .92, .97)
            : uZone == 4 ? vec3(.86, .72, .46) : uZone == 6 ? vec3(.30, .27, .24) : vec3(.25, .60, .17);
    alb = g0 * (.8 + .35 * vnoise(b.xy / 4.)) * (.9 + .2 * pn);
    if (uZone == 4) alb *= .92 + .1 * sin(b.x * 2.2 + vnoise(b.xy * .3) * 6.);      // dune ripples
  }
  else if (hit == 1) {
    vec3 r0 = uZone == 2 ? vec3(.12, .1, .1) : uZone == 3 ? vec3(.55, .72, .88) : uZone == 4 ? vec3(.72, .55, .35) : uZone == 6 ? vec3(.36, .33, .3) : vec3(.50, .48, .44);
    alb = r0 * (.85 + .3 * pn);
  }
  else if (hit == 6 + 0 && false) alb = vec3(0);
  else if (hit == 2) alb = (uZone == 2 ? vec3(.2, .16, .14) : uZone == 3 ? vec3(.8, .86, .92) : vec3(.80, .70, .45)) * (.92 + .16 * pn);
  else if (hit == 5) alb = vec3(.52, .39, .25) * (.88 + .24 * pn);
  else if (hit == 6) alb = vec3(.36, .24, .15) * (.75 + .4 * vnoise(vec2(atan(b.y - tr.y, b.x - tr.x) * 6., b.z * 1.5)));
  else if (hit == 7) {
    alb = (uZone == 2 ? vec3(.08, .07, .07) : vec3(.10, .32, .16)) * (.7 + .6 * vnoise(b.xy * 4.3 + b.z * 3.1));
    if (uZone == 3) alb = mix(alb, vec3(.92, .95, 1.), smoothstep(.2, .7, n.z + vnoise(b.xy * 6.) * .3));    // snow on the boughs
  }
  else if (hit == 8 && k == 15 && uZone == 1) alb = vec3(.06, .3, .08) * (.65 + .7 * vnoise(b.xy * 2.7 + b.z * 1.9));
  else if (hit == 8) alb = (uZone == 1 ? vec3(.08, .36, .1) : uZone == 4 ? vec3(.3, .5, .15) : vec3(.20, .46, .14)) * (.7 + .6 * vnoise(b.xy * 3.3 + b.z * 2.7));
  else if (hit == 9) alb = uZone == 6 ? mix(vec3(.3, .7, 1.), vec3(.8, .4, 1.), vnoise(b.xy * 2.)) : uZone == 4 ? vec3(.5, .42, .22) * (.8 + .4 * pn) : vec3(.18, .42, .15) * (.8 + .4 * pn);
  else if (hit == 10) alb = stone(b, n, t);
  else if (hit == 23) {                                    // hanging anchor chain: dark iron links
    float link = fract(b.z * 1.4), ring = smoothstep(.12, .2, abs(link - .5));
    alb = vec3(.2, .2, .22) * (.55 + .6 * ring) * (.85 + .3 * vnoise(b.xy * 9. + b.z));
  }
  else if (hit == 11) alb = planks(faceUV(b, n), vec3(.62, .42, .23));
  else if (hit == 12) alb = vec3(.75, .88, .92);
  else if (hit == 13) {                                   // cobblestone: irregular stones, dark joints
    vec2 uv = faceUV(b, n) * 3.2; float e = worleyEdge(uv);
    alb = mix(vec3(.24, .23, .22), vec3(.56, .54, .51) * (.8 + .35 * hash(floor(uv + .5))) * (.9 + .2 * vnoise(uv * 3.)), smoothstep(.04, .12, e));
  }
  else if (hit == 14) { vec2 uv = faceUV(b, n); alb = vec3(.47, .33, .2) * (.75 + .3 * vnoise(uv * 7.) + .15 * vnoise(uv * 23.)); }
  else if (hit == 15) {                                   // leaves: clumps with dark gaps
    vec2 uv = faceUV(b, n) * 6.; float c = vnoise(uv) * .6 + vnoise(uv * 2.7) * .4;
    alb = vec3(.18, .44, .14) * mix(.35, 1.15, smoothstep(.3, .6, c));
  }
  else if (hit == 16) {                                   // sandstone: smooth top, layered sides
    vec2 uv = faceUV(b, n);
    float bands = abs(n.z) > .5 ? 1. : .9 + .1 * sin(uv.y * 25. + vnoise(uv * 4.) * 3.);
    alb = vec3(.86, .76, .53) * bands * (.92 + .1 * vnoise(uv * 12.));
  }
  else if (hit == 17) alb = planks(faceUV(b, n), vec3(.34, .21, .11));
  else if (hit == 18) {                                   // glowstone: warm cells
    vec2 uv = faceUV(b, n) * 3.; float e = worleyEdge(uv);
    alb = mix(vec3(.75, .45, .15), vec3(1., .86, .5), smoothstep(.05, .25, e));
  }
  else alb = vec3(.5);
  if (hit == 20) {                                        // shell: a spiral of brown and cream bands
    vec3 q = snailLocal(b) - vec3(-.12, 0, .56);
    float ang = atan(q.z, q.x) / 6.2832, r = length(q.xz);
    float band = fract(ang + r * 3.2 + abs(q.y) * 1.5);
    alb = mix(vec3(.42, .24, .12), vec3(.86, .72, .48), smoothstep(.35, .5, band) * (1. - smoothstep(.85, .98, band)));
    alb *= .85 + .2 * vnoise(q.xz * 18.);
    if (uZone == 1) alb = mix(alb, vec3(.12, .38, .1) * (.8 + .4 * vnoise(q.xz * 9.)), .75);   // camouflaged in the rainforest
  }
  else if (hit == 19 && uZone == 1) alb = vec3(.18, .4, .14) * (.85 + .2 * vnoise(b.xy * 30.));
  else if (hit == 19) alb = vec3(.66, .62, .55) * (.85 + .2 * vnoise(b.xy * 30.));
  else if (hit == 21) alb = vec3(.05, .05, .06);
  else if (hit == 22) {
    int ci = gCreIdx, ty = int(uCreB[ci].x + .5); vec3 q = creLocal(ci, b);
    int variant = int(uCreB[ci].w) / 4;
    if (ty == 5) {                                        // villagers: colours by costume (see folkSDF)
      int arch = variant & 15, acc = (variant >> 8) & 3;
      vec3 skin = vec3[4](vec3(.95, .82, .72), vec3(.88, .7, .56), vec3(.72, .52, .38), vec3(.5, .34, .24))[(variant >> 6) & 3];
      vec3 accC = vec3[4](vec3(.2, .35, .62), vec3(.6, .16, .12), vec3(.3, .46, .26), vec3(.62, .5, .2))[acc];
      vec3 top = vec3[9](vec3(.93, .93, .9), vec3(.85, .85, .82), vec3(.88, .88, .85), vec3(.85, .83, .78), vec3(.92, .92, .9), vec3(.2, .2, .22), vec3(.62, .56, .5), vec3(.92, .9, .86), accC * 1.25)[arch];
      vec3 bottom = vec3[9](vec3(.72, .08, .08), vec3(.1, .1, .13), vec3(.13, .15, .22), vec3(.25, .22, .2), vec3(.12, .16, .32), vec3(.2, .18, .15), vec3(.32, .24, .2), vec3(.4, .47, .34), vec3(.6, .5, .35))[arch];
      vec3 outer = vec3[9](top, vec3(.12, .13, .18), vec3(.32, .22, .14), vec3(.82, .78, .68), vec3(.12, .16, .32), vec3(.27, .3, .34), vec3(.74, .67, .55), vec3(.84, .8, .74), top)[arch];
      vec3 accent = vec3[9](vec3(.82, .1, .1), vec3(.72, .1, .1), accC, vec3(.2, .15, .1), vec3(.75, .12, .12), vec3(.95, .62, .12), accC, accC, accC)[arch];
      int pp = gCrePart;
      alb = pp == 0 ? skin : pp == 1 ? top : pp == 2 ? bottom : pp == 3 ? (arch == 0 ? vec3(.9, .88, .84) : arch == 8 ? vec3(.5, .35, .2) : vec3(.1, .09, .09))
          : pp == 4 ? (acc == 3 ? vec3(.22, .13, .07) : vec3(.05, .045, .06)) : pp == 5 ? outer : pp == 6 ? accent : pp == 7 ? vec3(.45, .3, .17) : pp == 8 ? vec3(.72, .62, .38)
          : pp == 9 ? (arch == 6 ? vec3(.55, .45, .6) : vec3(.12, .13, .18)) : (arch == 0 ? vec3(.92, .92, .9) : arch == 7 ? skin : vec3(.09, .09, .11));
      if (pp == 5 && arch == 6) alb *= .85 + .2 * step(.5, fract((q.z + q.y) * 18.));          // knitted
      if (pp == 1 || pp == 2 || pp == 5) alb *= .92 + .12 * vnoise(q.yz * 12.);
      if (pp == 0) alb = paintFace(alb, folkBend(q, arch) - folkHead(arch), folkHeadR(arch), false);
    } else if ((ty >= 5 && ty <= 13) || ty == 20) {
      vec3 skin = ty == 6 ? vec3(.75, .82, .6) : ty == 7 ? vec3(.45, .62, .3) : ty == 10 ? vec3(.18, .12, .1) : ty == 20 ? vec3(.8, .88, .95) : ty == 9 || ty == 11 ? vec3(.82, .76, .6) : vec3(.86, .66, .5);
      vec3 shirt = ty == 5 ? vec3[8](vec3(.6, .2, .2), vec3(.2, .35, .6), vec3(.3, .5, .25), vec3(.55, .45, .25), vec3(.45, .3, .55), vec3(.7, .6, .3), vec3(.3, .55, .55), vec3(.5, .5, .5))[variant & 7]
                 : ty == 6 ? vec3(.2, .42, .18) : ty == 7 ? vec3(.45, .32, .2) : ty == 8 ? vec3(.5, .3, .15) : ty == 11 ? vec3(.85, .7, .2) : ty == 12 ? vec3(.9, .9, .95) : ty == 13 ? vec3(.5, .4, .35) : ty == 20 ? vec3(.5, .52, .57) : skin;
      vec3 legs = ty == 5 ? vec3(.3, .25, .2) : shirt * .7;
      alb = q.z > 1.45 ? skin : q.z > .85 ? shirt : legs;
      if (ty == 9 || ty == 11) alb *= .85 + .2 * step(.5, fract(q.z * 14. + q.x * 3.));      // bandage wraps
      if (ty == 10) alb = mix(alb, vec3(1., .4, .05), smoothstep(.75, .95, vnoise(q.xz * 9. + uTime * .5)));   // lava cracks
      if (gCrePart == 1) alb = ty == 6 ? vec3(.45, .3, .15) : ty == 12 ? vec3(.95) : vec3(.55, .45, .35);
      if (gCrePart == 2) alb = ty == 8 ? vec3(.7, .45, .2) : vec3(.15, .3, .7) * (.7 + .4 * step(.5, fract(q.z * 16.)));
      if (gCrePart == 3) alb = vec3(1., .9, .5);
      if (gCrePart == 4) alb = vec3(.04, .04, .05);                                      // hair
    } else if (ty == 14) alb = gCrePart == 2 ? vec3(.05) : vec3(.93, .93, .88) * (.9 + .1 * vnoise(q.xz * 9.));
    else if (ty == 15) alb = gCrePart == 1 ? vec3(.85, .8, .7) : q.z < .95 ? vec3(.85, .8, .72) : vec3(.55, .38, .22);
    else if (ty == 16) alb = gCrePart == 2 ? vec3(.12, .04, .04) : vec3(.75, .6, .38) * (.8 + .25 * step(.5, fract(q.x * 2.))) ;
    else if (ty == 17) alb = vec3(.38, .1, .06) * (.8 + .3 * step(.5, fract(q.x * 3.1)));
    else if (ty == 18 || ty == 19) {
      vec3 sc = ty == 19 ? vec3(.55, .08, .05) : vec3(.33, .44, .2);
      alb = gCrePart == 1 ? sc * .6 : gCrePart == 3 ? vec3(1., .8, .2) : sc * (.8 + .3 * vnoise(q.xz * 7.));
    }
    else if (ty == 21) alb = gCrePart == 3 ? vec3(1., .95, .4) : vec3(.72, .75, .82) * (.85 + .2 * vnoise(q.xz * 4. + uTime * .3));
    else if (ty == 22) alb = gCrePart == 3 ? vec3(1., .1, .2) : vec3(.42, .4, .38) * (.8 + .25 * step(.5, fract(q.z * 3.))) + vec3(.2, 0, .3) * smoothstep(.8, .95, vnoise(q.xz * 5. + uTime));
    else if (ty == 23) alb = vec3(.3, .3, .33);
    else if (ty == 27) {                                  // the Gate Runner (see playerSDF)
      int pp = gCrePart, pose = variant >> 3;
      if ((pose & 1) == 1) q = vec3(-(q.z - .22), q.y, q.x + .9); else if ((pose & 4) == 4) q = vec3(q.z - .3, q.y, q.x + .9);
      alb = pp == 0 ? vec3(.93, .8, .7) : pp == 1 ? vec3(.075, .075, .085) : pp == 2 ? vec3(.065, .065, .075) * (q.z < .24 ? 1.9 : 1.) : pp == 3 ? vec3(.84, .82, .78)
          : pp == 4 ? vec3(.74, .68, .55) : pp == 5 ? vec3(.13, .16, .27) : pp == 6 ? vec3(.05, .045, .06) : pp == 7 ? vec3(.55, .36, .18)
          : pp == 8 ? vec3(.32, .32, .35) : pp == 9 ? vec3(.88, .85, .78) * (.85 + .2 * vnoise(q.xz * 22.)) : pp == 10 ? vec3(.72, .08, .08)
          : pp == 11 ? vec3(.82, .64, .3) : pp == 12 ? vec3(.15, .3, .7) : vec3(.75, .58, .28);
      if (pp == 1 || pp == 5 || pp == 10) alb *= .9 + .15 * vnoise(q.yz * 14.);
      if (pp == 0) alb = paintFace(alb, q - vec3(.02, 0, 1.6), .112, true);
    }
    else if (ty == 28) {                                  // the watchtower's stair: worn stone steps, a darker pillar
      float st = floor(fract((atan(q.y, q.x) - 1.5708) / 6.28318) * 16.);   // by step round the turn (not by height: tops sit on turn boundaries)
      alb = gCrePart == 1 ? vec3(.42, .4, .38) : vec3(.6, .57, .52) * (.85 + .2 * hash(vec2(st, 3.))) * (.9 + .15 * vnoise(q.xy * 6.));
      if (gCrePart == 0 && q.z > ${(STAIR_TOP - STAIR_SLAB - 0.05).toFixed(2)}) alb = vec3(.58, .55, .5) * (.9 + .15 * vnoise(q.xy * 3.));   // the lookout floor: one even stone surface
    }
    else if (ty == 26) alb = gCrePart == 3 ? vec3(.7, .85, 1.) : vec3(.58, .56, .52) * (.85 + .3 * vnoise(q.yz * 7.));
    else if (ty == 25) {
      vec3 zc = vec3[7](vec3(.45, .95, .45), vec3(.15, .75, .25), vec3(1., .4, .1), vec3(.6, .88, 1.), vec3(1., .82, .35), vec3(.92, .92, 1.), vec3(.7, .4, 1.))[variant % 7];
      if (gCrePart == 3) {
        vec2 r = q.yz - vec2(0, 1.5); float ang = atan(r.y, r.x), rad = length(r);
        float sw = .5 + .5 * sin(ang * 3. + rad * 7. - uTime * 3.);
        alb = mix(zc, vec3(1.), sw * .5 * (1. - rad / 1.2));
      } else alb = vec3(.5, .48, .45) * (.85 + .3 * vnoise(q.yz * 6.));
    } else if (ty == 24) {
      alb = gCrePart == 3 ? vec3(1., .6, .15) : length(q.xy) > .5 ? vec3(.45, .43, .4) : vec3(.35, .22, .12);
    } else if (ty == 4) {                                        // hive: papery rings and a dark entrance
      alb = mix(vec3(.62, .42, .16), vec3(.88, .68, .3), smoothstep(.3, .6, fract(q.z * 6.)));
      if (q.x > .3 && abs(q.z + .1) < .1 && abs(q.y) < .1) alb = vec3(.05);
    } else if (gCrePart == 1) alb = ty == 2 ? vec3(.85, .9, .95) : vec3(.55, .45, .3);
    else if (ty == 1) alb = vec3(.16, .07, .05) * (q.x > .25 ? .6 : 1.);
    else if (ty == 2) alb = q.x < -.02 ? mix(vec3(.06), vec3(.92, .68, .1), step(.5, fract(q.x * 9.))) : vec3(.55, .4, .12);
    else alb = vec3(.42, .5, .18) * (.85 + .3 * step(.5, fract(q.x * 7.)));
  }
  if (k == 10 && uEatCell.w > 0. && all(equal(floor(b), uEatCell.xyz))) {   // gnawing: cracks spread, the bite rim darkens
    float cr = worleyEdge(faceUV(b, n) * 4.);
    alb *= 1. - .6 * (1. - smoothstep(.0, .04 + .05 * uEatCell.w, cr)) * smoothstep(.0, .25, uEatCell.w);
    alb *= mix(.35, 1., smoothstep(.0, .15, length(b - uEatMouth.xyz) - uEatMouth.w));
  }
  if (k == 10) {                                          // a thin dark rim on every block edge
    vec3 q = fract(b);
    vec3 e3 = min(q, 1. - q) + abs(n) * 9.;                // ignore the axis we're facing along
    float e = min(e3.x, min(e3.y, e3.z));
    alb *= mix(.72, 1., smoothstep(.0, .035 + t * .0008, e));
  }

  float sh = (uZone == 6 || t > (uZone == 1 ? 45. : 90.)) ? (uZone == 6 ? 0. : 1.) : shadow(a + n * .03);                       // start outside the surface, not inside it
  float lam = max(dot(n, uLight), 0.);
  vec3 amb = mix(vec3(.10, .12, .22), vec3(.55, .64, .82), uDay) * (.48 + .14 * n.z);
  vec3 fireL = vec3(0);                                    // warm light from the town hearth
  if (uFire.w > 0.) { vec3 fv = uFire.xyz - b; float fd = dot(fv, fv); fireL = vec3(1., .55, .2) * uFire.w * max(dot(n, normalize(fv)), 0.) / (1. + fd * .04); }
  if (uZone == 6 || uLantern > .5) { vec3 lv = ro + vec3(0, 0, -.3) - b; float ld = dot(lv, lv); fireL += vec3(1., .78, .5) * 2.4 * max(dot(n, normalize(lv)), 0.) / (1. + ld * .05); amb *= .25; }   // your lantern
  if (uZone == 2) amb = mix(amb, vec3(.5, .2, .12), .5);
  if (hit == 3 && uZone == 2) {                          // lava: molten, glowing, slowly churning
    float lv = vnoise(b.xy * .6 + uTime * .15) * .6 + vnoise(b.xy * 2.1 - uTime * .3) * .4;
    col = mix(vec3(.6, .08, .02), vec3(1.4, .7, .15), smoothstep(.35, .8, lv));
  } else if (hit == 3 && uZone == 3 && texelFetch(tIce, ivec2(floor(b.xy)), 0).r < .99) {   // frozen water: pale, glassy, cracking under you
    vec3 rf = reflect(rd, vec3(0, 0, 1));
    col = mix(vec3(.62, .78, .9) * (amb + uLightCol * .8 * sh), sky(rf), .25) * (.9 + .1 * vnoise(b.xy * 3.));
    float ck = texture(tIce, b.xy / N_).r;
    if (ck > .02) { float e = worleyEdge(b.xy * 1.6); col = mix(col, vec3(.25, .35, .45), (1. - smoothstep(.0, .02 + ck * .09, e)) * .85); }
    float thin = clamp((WATER_ - groundAt(b.xy) - 1.5) / 4., 0., 1.);                        // deep water under thin ice shows darker
    col *= 1. - .25 * thin;
  } else if (hit == 3) {                                        // water: sky reflection + fresnel + sun glint
    vec3 wn = normalize(vec3(sin(b.x * 1.7 + uTime * 1.5) * .05 + sin(b.y * 2.3 - uTime) * .04,
                             sin(b.y * 1.3 - uTime * 1.1) * .05 + sin(b.x * 2.9 + uTime * .7) * .03, 1.));
    vec3 rf = reflect(rd, wn);
    float fr = .15 + .85 * pow(1. - max(dot(-rd, wn), 0.), 4.);
    col = mix(vec3(.07, .20, .30) * mix(.2, 1., uDay), sky(rf), fr) * (.6 + .4 * sh) + uLightCol * pow(max(dot(rf, uLight), 0.), 200.) * 2. * sh;
  } else if (hit == 12) {                                // glass frame (the pane itself is see-through, handled in the march)
    col = vec3(.80, .90, .94) * (amb + uLightCol * lam * (.5 + .5 * sh) + fireL);
  } else if (hit == 18 || (hit == 9 && uZone == 6)) col = alb * 1.25;   // glowstone and cave crystals glow from within
  else col = alb * (amb + uLightCol * lam * sh + fireL);
  if (hit == 22) {
    float fl = uCreB[gCreIdx].w;
    int cty = int(uCreB[gCreIdx].x + .5);
    if (((cty == 19 || cty == 21 || cty == 22 || cty == 26) && gCrePart == 3) || (cty == 25 && gCrePart == 3) || (cty == 24 && gCrePart == 3) || (cty == 12 && gCrePart == 3) || cty == 10) col = max(col, alb * (cty == 10 ? .55 : 1.6));   // flames, halos and lava glow
    if (cty <= 3) col += vec3(1.) * pow(max(dot(reflect(rd, n), uSun), 0.), 40.) * .4 * sh;   // chitin shine
    if (mod(fl, 2.) >= 1.) col = mix(col, vec3(1.), .6);                                       // just hit
    if (mod(fl, 4.) >= 2.) col = mix(col, vec3(1., .45, .1) * (1.2 + .5 * sin(uTime * 30. + b.x * 9.)), .65);   // on fire
  }
  if (hit >= 19 && hit <= 21) col += vec3(1., .95, .85) * pow(max(dot(reflect(rd, n), uSun), 0.), hit == 20 ? 60. : 30.) * (hit == 20 ? .25 : .55) * sh;   // wet sheen
  if (n.z > .5 && k != 11) {                              // slime trail: a silvery glistening streak on the ground
    float tv = smoothstep(.2, .55, texture(tTrail, b.xy / N_).r);
    if (tv > 0.) {
      col = mix(col, col * 1.05 + vec3(.13, .15, .17), tv * .6);
      col += vec3(1.) * pow(max(dot(reflect(rd, n), uSun), 0.), 40.) * .6 * tv * sh;
    }
  }
  if (uSel.w > 0.) {                                      // outline the block you'd break
    vec3 q = b - uSel.xyz;
    if (all(greaterThan(q, vec3(-.03))) && all(lessThan(q, vec3(1.03)))) {
      vec3 e3 = min(abs(q), abs(1. - q)); float w = .03 + t * .0015;
      vec3 s3 = step(e3, vec3(w));
      if (s3.x + s3.y + s3.z > 1.5) col = mix(col, vec3(1.), .8);
    }
  }
  if (uPlace.w > 0.) {                                    // a see-through ghost of the block where it would go (red: it can't)
    vec3 iv = 1. / rd, t0 = (uPlace.xyz - ro) * iv, t1 = (uPlace.xyz + 1. - ro) * iv, tn = min(t0, t1), tf = max(t0, t1);
    float ta = max(max(tn.x, tn.y), tn.z), tb = min(min(tf.x, tf.y), tf.z);
    if (ta < tb && tb > 0. && ta < t) {                  // the ray passes through the cell before it hits anything
      bool ok = uPlace.w < 1.5;
      vec3 gc = ok ? uPlaceCol : vec3(1., .25, .2);
      if (uMarker == 0) col = mix(col, gc * (.75 + .25 * uDay) + .08, ok ? .38 : .3);
      vec3 q = ro + rd * max(ta, 0.) - uPlace.xyz, e3 = min(abs(q), abs(1. - q));
      if (ta > 0. && (step(e3.x, .035) + step(e3.y, .035) + step(e3.z, .035)) > 1.5) col = mix(col, ok ? vec3(1.) : vec3(1., .35, .3), .85);   // its edges
    }
  }

  float f = t < 45. ? 0. : 1. - exp(-(t - 45.) / 120.);
  if (uZone == 6) f = clamp((t - 18.) / 55., 0., 1.);
  if (uZone == 1) f = clamp((t - 18.) / 50., 0., 1.);                          // jungle haze: you can't see far through it anyway                       // the dark swallows everything past the lantern
  col = mix(col, uSkyHor * (uZone == 6 ? 1. : mix(.05, 1., uDay)), clamp(f, 0., 1.));
  if (thruGlass) col = mix(col * vec3(.86, .95, .97), glassRefl, glassFr);
  col *= 1. - .4 * uGloom;
  if (uUnder == 1) col = mix(col * vec3(.6, .9, 1.), vec3(.03, .15, .2) * mix(.2, 1., uDay), 1. - exp(-t / 9.));   // murky underwater haze
  o = vec4(col, 1.);
}`;

const POST_FS = `#version 300 es
precision highp float;
uniform sampler2D tScene, tFont;
uniform vec2 uRes, uCell;
uniform float uGlyph;
out vec4 o;
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec3 c = texture(tScene, fc / uRes).rgb;
  if (uGlyph > 0.) {                                     // ASCII overlay: one glyph per cell, chosen by the cell's brightness
    vec2 cell = floor(fc / uCell);
    vec3 cs = texture(tScene, (cell + .5) * uCell / uRes).rgb;
    float gi = floor(clamp(dot(cs, vec3(.3, .59, .11)), 0., .999) * 10.);
    vec2 l = fract(fc / uCell); l.y = 1. - l.y;
    float mask = texture(tFont, vec2((gi + l.x) / 10., l.y)).r;
    c *= 1. + mask * uGlyph;
  }
  o = vec4(c, 1.);
}`;

function glProgram(fs) {
  const mk = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
  return { p, u };
}
function glTex(w, h, ifmt, fmt, type, data, filter) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
  const f = filter || gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
function glSetup() {
  const scene = glProgram(SCENE_FS), post = glProgram(POST_FS);
  const tVox = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, tVox);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8UI, VOX_AW * VCS, VOX_SLOTS / VOX_AW * VCS, VZ, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
  for (const pn of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, pn, gl.NEAREST);
  const tVoxIdx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tVoxIdx);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, VCN, VCN, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, null);
  for (const pn of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, pn, gl.NEAREST);
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  GLR = { scene, post, tex: {}, tVox, tVoxIdx, mx: null, M: N / 8, fbo: gl.createFramebuffer(), sceneTex: null, w: 0, h: 0, font: null, fontKey: '' };
  uploadWorld();
}
function uploadWorld() {                         // (re)send the current zone's map to the GPU
  const cell = new Float32Array(N * N * 4), up = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) {
    cell[i * 4] = kind[i]; cell[i * 4 + 1] = mat[i];
    cell[i * 4 + 2] = kind[i] === 2 ? gRoof[i] : sH[i]; cell[i * 4 + 3] = gFloor[i];
    up[i * 2] = upLo[i]; up[i * 2 + 1] = upHi[i];
  }
  const ta = new Float32Array(TN * TN * 4), tb = new Float32Array(TN * TN * 4);
  for (let b = 0; b < TN * TN; b++) { ta.set([tX[b], tY[b], tG[b], tH[b]], b * 4); tb.set([tType[b], tR[b], treeDmg[b], 0], b * 4); }
  const M = N / 8, mx = new Float32Array(M * M).fill(WATER);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const j = (y >> 3) * M + (x >> 3); mx[j] = Math.max(mx[j], topH(y * N + x));
  }
  for (let b = 0; b < TN * TN; b++) if (tType[b]) {               // trees: generous bound so canopies are never skipped
    const top = tG[b] + tH[b] + tR[b] * 1.6 + 0.5, r = tR[b] + 1;
    for (let y = Math.floor(tY[b] - r); y <= tY[b] + r; y++) for (let x = Math.floor(tX[b] - r); x <= tX[b] + r; x++) {
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      const j = (y >> 3) * M + (x >> 3); mx[j] = Math.max(mx[j], top);
    }
  }
  for (const [key, ch] of voxChunks) {                           // building blocks raise the empty-space bound too
    const x0 = (key % VCN) * VCS, y0 = ((key / VCN) | 0) * VCS;
    for (let z = 0; z < VZ; z++) for (let y = 0; y < VCS; y++) for (let x = 0; x < VCS; x++) if (ch.data[(z * VCS + y) * VCS + x]) {
      const j = ((y0 + y) >> 3) * M + ((x0 + x) >> 3); mx[j] = Math.max(mx[j], z + 1);
    }
  }
  for (const k in GLR.tex) if (k !== 'tTrail') gl.deleteTexture(GLR.tex[k]);
  Object.assign(GLR.tex, {
    tGround: glTex(N, N, gl.R32F, gl.RED, gl.FLOAT, ground),
    tCell: glTex(N, N, gl.RGBA32F, gl.RGBA, gl.FLOAT, cell),
    tUpper: glTex(N, N, gl.RG32F, gl.RG, gl.FLOAT, up),
    tTreeA: glTex(TN, TN, gl.RGBA32F, gl.RGBA, gl.FLOAT, ta),
    tTreeB: glTex(TN, TN, gl.RGBA32F, gl.RGBA, gl.FLOAT, tb),
    tMax: glTex(M, M, gl.R32F, gl.RED, gl.FLOAT, mx),
  });
  if (GLR.tex.tIce) gl.deleteTexture(GLR.tex.tIce);
  GLR.tex.tIce = glTex(N, N, gl.R8, gl.RED, gl.UNSIGNED_BYTE, iceDmg, gl.LINEAR);
  if (!GLR.tex.tTrail) GLR.tex.tTrail = glTex(N, N, gl.R8, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(N * N), gl.LINEAR);
  else { gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tTrail); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(N * N)); }
  voxUploadAll();
  GLR.mx = mx; GLR.M = M;
}
function voxUploadChunk(key, ch) {               // one chunk into its atlas slot, and the index entry pointing at it
  gl.bindTexture(gl.TEXTURE_3D, GLR.tVox);
  gl.texSubImage3D(gl.TEXTURE_3D, 0, (ch.slot % VOX_AW) * VCS, ((ch.slot / VOX_AW) | 0) * VCS, 0, VCS, VCS, VZ, gl.RED_INTEGER, gl.UNSIGNED_BYTE, ch.data);
  gl.bindTexture(gl.TEXTURE_2D, GLR.tVoxIdx);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, key % VCN, (key / VCN) | 0, 1, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array([ch.slot + 1]));
}
function voxUploadAll() {                        // after a zone change or a wipe: a fresh index, then every chunk
  gl.bindTexture(gl.TEXTURE_2D, GLR.tVoxIdx);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, VCN, VCN, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(VCN * VCN));
  for (const [key, ch] of voxChunks) voxUploadChunk(key, ch);
}
function glFont(cwPx, chPx) {                    // ASCII ramp atlas, rebuilt when the cell size changes
  const key = cwPx + 'x' + chPx;
  if (GLR.fontKey === key) return;
  const RAMP = ' .:-=+*#%@', c = document.createElement('canvas'); c.width = cwPx * 10; c.height = chPx;
  const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#fff'; x.textBaseline = 'top'; x.font = Math.max(4, Math.round(FS * dprNow() * RS)) + 'px "Cascadia Mono", Consolas, Menlo, monospace';
  for (let i = 0; i < 10; i++) x.fillText(RAMP[i], i * cwPx, 0);
  if (GLR.font) gl.deleteTexture(GLR.font);
  GLR.font = glTex(c.width, c.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c, gl.LINEAR);
  GLR.fontKey = key;
}
const dprNow = () => 1;   // GL renders in CSS pixels; Retina at full density is 4x the work for little visible gain
function glResize() {
  const w = Math.max(1, Math.round(innerWidth * dprNow() * RS)), h = Math.max(1, Math.round(innerHeight * dprNow() * RS));
  if (gcv.width !== w || gcv.height !== h) { gcv.width = w; gcv.height = h; }
  if (GLR.w !== w || GLR.h !== h) {
    if (GLR.sceneTex) gl.deleteTexture(GLR.sceneTex);
    GLR.sceneTex = glTex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, GLR.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, GLR.sceneTex, 0);
    GLR.w = w; GLR.h = h;
  }
}
let powerSave = false, psFrame = 0;
addEventListener('keydown', e => { if (e.code === 'KeyP') { powerSave = !powerSave; flashMsg(powerSave ? 'Power saver on: 30 fps, lower resolution' : 'Power saver off'); if (powerSave) RS = Math.min(RS, 0.7); } });
function adaptRS(dt) {
  if (powerSave) { RS = Math.min(RS, 0.7); if (dt * 1000 > 40 && RS > 0.4) RS = Math.max(0.4, RS - 0.05); return; }
  if (!autoRS) return;
  // frames are capped at the display rate (~16.7 ms at 60 Hz), so holding that rate steadily is the signal to try more
  frameMsAvg += (dt * 1000 - frameMsAvg) * 0.05;
  rsHold = Math.max(0, rsHold - dt); rsSteady = frameMsAvg < 17.8 ? rsSteady + dt : 0;
  if (frameMsAvg > 20 && RS > 0.4) { RS = Math.max(0.4, RS - 0.05); frameMsAvg = 16.7; rsHold = 6; rsSteady = 0; }
  else if (rsSteady > 2 && rsHold <= 0 && RS < 1) { RS = Math.min(1, RS + 0.05); rsSteady = 0; }
}
function renderGL() {
  glResize();
  const { scene, post, tex } = GLR, w = GLR.w, h = GLR.h;
  const cam = camPose(), cp = Math.cos(cam.pitch), fwd = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
  const right = [-Math.sin(cam.yaw), Math.cos(cam.yaw), 0];
  const up = [fwd[1] * right[2] - fwd[2] * right[1], fwd[2] * right[0] - fwd[0] * right[2], fwd[0] * right[1] - fwd[1] * right[0]];

  gl.bindFramebuffer(gl.FRAMEBUFFER, GLR.fbo); gl.viewport(0, 0, w, h);
  gl.useProgram(scene.p);
  let unit = 0;
  for (const name in tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex[name]); gl.uniform1i(scene.u[name], unit++); }
  gl.uniform3f(scene.u.uPos, cam.x, cam.y, cam.z); gl.uniform3fv(scene.u.uFwd, fwd);
  const hp = handPose();
  gl.uniform4fv(scene.u['uHandP[0]'], hp.P); gl.uniform4fv(scene.u['uHandR[0]'], hp.R); gl.uniform1i(scene.u.uHeld, hp.held);
  gl.uniform3fv(scene.u.uHeldCol, hp.heldCol); gl.uniform3fv(scene.u.uSkin, hp.skin); gl.uniform3fv(scene.u.uSleeve, hp.sleeve); gl.uniform1f(scene.u.uFlame, hp.flame);
  gl.uniform1f(scene.u.uHookSpin, hp.hookSpin); gl.uniform1f(scene.u.uHookLoaded, hp.hookLoaded);
  gl.uniform3fv(scene.u.uRight, right); gl.uniform3fv(scene.u.uUp, up);
  gl.uniform3fv(scene.u.uSun, skyState.sun); gl.uniform2f(scene.u.uRes, w, h);
  gl.uniform3fv(scene.u.uLight, skyState.light); gl.uniform3fv(scene.u.uLightCol, skyState.lightCol); gl.uniform1f(scene.u.uDay, skyState.day);
  if (zone === 'under' && zoneSites.camp && zoneSites.camp.obj) { const cp = zoneSites.camp.obj; gl.uniform4f(scene.u.uFire, cp.x, cp.y, cp.z + 0.6, 5 + Math.sin(T * 9) * 0.4); }   // the camp fire, flickering
  else gl.uniform4f(scene.u.uFire, HEARTH.x, HEARTH.y, HEARTH.z + 0.6, hearthOn() ? 5 * (1 - skyState.day * 0.75) : 0);
  gl.uniform3fv(scene.u.uSkyTop, ZONES[zone].top); gl.uniform3fv(scene.u.uSkyHor, ZONES[zone].hor);
  gl.uniform1i(scene.u.uUnder, underwater() ? 1 : 0);
  { const i = Math.floor(py) * N + Math.floor(px); gl.uniform1f(scene.u.uLantern, zone === 'grass' && upLo[i] > 0 && pz < upLo[i] ? 1 : 0); }
  gl.uniform1i(scene.u.uZone, ZONES[zone].id); gl.uniform1f(scene.u.uMaxD, zone === 'under' ? 75 : zone === 'forest' ? 70 : MAXD);
  gl.uniform1f(scene.u.uTanH, TANH); gl.uniform1f(scene.u.uTime, T);
  const g = gates[0]; gl.uniform4f(scene.u.uGate, g.c, g.hw, g.spring, g.rise);
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_3D, GLR.tVox); gl.uniform1i(scene.u.tVox, unit++);
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, GLR.tVoxIdx); gl.uniform1i(scene.u.tVoxIdx, unit++);
  if (snail) {
    const up = Math.max(0, Math.sin(snail.pitch)) * (snail.pitch > 0.7 ? 1 : 0), hx = Math.cos(snail.heading), hy = Math.sin(snail.heading);
    const off = snail.wallDist * up - 0.02;
    gl.uniform4f(scene.u.uSnail, snail.x + hx * off, snail.y + hy * off, snail.z + 0.03 + 0.7 * SNAIL_SCALE * up - (snail.burrowed ? 3 : 0), snail.heading);
    gl.uniform4f(scene.u.uSnail2, snail.pitch, snail.eatCell ? 1 : 0, SNAIL_SCALE, 0);
    const e = snail.eatCell;
    gl.uniform4f(scene.u.uEatCell, e ? e[0] + VOX_X : 0, e ? e[1] + VOX_Y : 0, e ? e[2] + VOX_Z : 0, e ? Math.max(0.001, snail.eatProgress) : 0);
    gl.uniform4f(scene.u.uEatMouth, snail.mouth[0], snail.mouth[1], snail.mouth[2], 0.12 + snail.eatProgress * 0.9);
  } else gl.uniform4f(scene.u.uSnail, 0, 0, -1000, 0);
  const cr = visibleCreatures();
  gl.uniform4fv(scene.u['uCre[0]'], cr.a); gl.uniform4fv(scene.u['uCreB[0]'], cr.b); gl.uniform1i(scene.u.uCreN, cr.n);
  gl.uniform1f(scene.u.uGloom, gloom);
  gl.uniform1i(scene.u.uMarker, markerMode);
  if (target && target.hitBlock && markerMode < 2) gl.uniform4f(scene.u.uSel, target.sel[0], target.sel[1], target.sel[2], 1); else gl.uniform4f(scene.u.uSel, 0, 0, 0, 0);
  if (target && target.place && markerMode < 2) {
    gl.uniform4f(scene.u.uPlace, target.place[0], target.place[1], target.place[2], target.ok ? 1 : 2);
    const hcol = BLOCK_SWATCH[blockSel]; gl.uniform3f(scene.u.uPlaceCol, parseInt(hcol.slice(1, 3), 16) / 255, parseInt(hcol.slice(3, 5), 16) / 255, parseInt(hcol.slice(5, 7), 16) / 255);
  } else gl.uniform4f(scene.u.uPlace, 0, 0, 0, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
  gl.useProgram(post.p);
  const cwPx = Math.max(2, Math.round(cw * dprNow() * RS)), chPx = Math.max(3, Math.round(chh * dprNow() * RS));
  glFont(cwPx, chPx);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, GLR.sceneTex); gl.uniform1i(post.u.tScene, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, GLR.font); gl.uniform1i(post.u.tFont, 1);
  gl.uniform2f(post.u.uRes, w, h); gl.uniform2f(post.u.uCell, cwPx, chPx); gl.uniform1f(post.u.uGlyph, GLYPH_MODES[glyphMode]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
let glError = '';
if (gl) { try { glSetup(); } catch (e) { glError = String(e.message || e); console.error(e); gl = null; GLR = null; } }
const useGL = !!GLR;
if (!useGL) gcv.style.display = 'none';
