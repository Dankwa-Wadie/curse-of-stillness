"use strict";
// Grassland species, portals, settlement, native species.

// --- grassland species: ants, bees, locusts ---------------------------------------------
// Ants and bees defend their homes: they attack only if you enter their territory or hurt one of them.
// Locusts come in swarms (a darkening sky warns you), attack on sight and chew through blocks.
// Every grassland species is weak to fire.
const inventory = { chitin: 0 };   // everything you carry; I shows it
const creatures = [];
const colonies = [];
// Each zone's native life. Grassland: ant colonies in the anthills, bee colonies in hives.
// Other zones add their species in initZoneLife's per-zone section (see ZONE_LIFE).
function initZoneLife(z) {
  creatures.length = 0; colonies.length = 0;
  if (z === 'grass') {
    for (const h of anthills) colonies.push({ kind: 'ant', x: h.x, y: h.y, z: snailTerrain(h.x, h.y, -1e9), radius: 9, size: 6, members: [], alert: 0, respawn: 0 });
    for (const h of anthills) if (h.nest) { const col = { kind: 'ant', x: h.nest.x, y: h.nest.y, z: h.nest.z, radius: 7, size: Math.min(16, 2 + 2 * h.nest.chambers.length), members: [], alert: 0, respawn: 0, queen: true, nest: h.nest }; h.nest.col = col; colonies.push(col); }
    for (let b = 0; b < tType.length && colonies.filter(c => c.kind === 'bee').length < 6; b++) {   // hives hang under leafy trees
      const k = (b * 7919) % tType.length;
      if (tType[k] !== 2) continue;
      const d = Math.hypot(tX[k] - C, tY[k] - C);
      if (d < 40 || d > 220 || colonies.some(c => Math.hypot(c.x - tX[k], c.y - tY[k]) < 35)) continue;
      const g = tG[k], h = tH[k], R = tR[k], bottom = g + h * 0.72 - R * 1.25 * 0.75;
      const hive = { type: 4, x: tX[k] + 0.7, y: tY[k], z: bottom - 0.85, heading: 0, phase: 0, scale: 1.3, hp: 6, hit: 0, fire: 0, isHive: true };
      colonies.push({ kind: 'bee', x: hive.x, y: hive.y, z: hive.z, radius: 7, size: 5, members: [], alert: 0, respawn: 0, hive });
    }
  } else if (typeof ZONE_LIFE !== 'undefined' && ZONE_LIFE[z]) ZONE_LIFE[z]();
}
initZoneLife('grass');

// --- portals: the courtyard ring in the grassland, one way home from every other zone -------------
const PORTALS_GRASS = [['forest', -12, 10], ['volcano', -14, -2], ['ice', -10, -15], ['desert', 11, -15], ['sky', 14, -2], ['under', 12, 10]];
let portals = [], portalCooldown = 0;
function placePortals() {
  portals = [];
  if (zone === 'grass') for (const [dest, dx, dy] of PORTALS_GRASS) {
    const x = C + 0.5 + dx, y = C + 0.5 + dy;
    portals.push({ dest, type: 25, x, y, z: BASE, heading: Math.atan2(HEARTH.y - y, HEARTH.x - x), phase: 0, scale: 1, variant: ZONES[dest].id });
  } else if (zone === 'sky') {
    const x = C + 0.5, y = C + 45.5;                // where the city's gate used to stand, now on the crater floor
    portals.push({ dest: 'grass', type: 25, x, y, z: snailTerrain(x, y, -1e9), heading: -Math.PI / 2, phase: 0, scale: 1, variant: 0 });
    const g = zoneSites.gateIsle;                    // and a way home from up in the city
    portals.push({ dest: 'grass', type: 25, x: g.x + 0.5, y: g.y + 4.5, z: g.z, heading: Math.PI / 2, phase: 0, scale: 1, variant: 0 });
  } else {
    const x = C + 0.5, y = C + 8.5; surfaceAt(x, y, 999);
    portals.push({ dest: 'grass', type: 25, x, y, z: snailTerrain(x, y, 999), heading: Math.PI / 2, phase: 0, scale: 1, variant: 0 });
  }
}
let grassVox = null;
function travel(dest) {
  if (zone === 'grass') { grassVox = voxSnapshot(); }
  else if (voxAny()) flashMsg('What you built here is left behind');
  voxClear();
  const from = zone;
  generateZone(dest);
  if (dest === 'grass' && grassVox) voxRestore(grassVox);
  iceDmg.fill(0);
  initZoneLife(dest); placePortals(); placeProps(); spawnBoss(); trailCPU.fill(0); projectiles.length = 0; strikes.length = 0;
  if (swarm) { swarm = null; } gloom = 0; crumbs.length = 0; hook = null; boom = null; pendingThrow = false; catchT = 0; lastCatchDirX = 0; lastCatchDirY = 0; throwT = 0; climb = null;
  // arrive in front of the portal you came through
  const back = dest === 'grass' ? portals.find(q => q.dest === from) : portals[0];
  px = back.x + Math.cos(back.heading) * 4; py = back.y + Math.sin(back.heading) * 4;
  surfaceAt(px, py, dest === 'under' || dest === 'sky' ? -1e9 : 999); fz = SG; vz = 0; yaw = back.heading; pitch = dest === 'sky' ? 0.5 : 0;
  if (GLR) uploadWorld();
  spawnSnail(); snail.path = null; farTime = 0;
  portalCooldown = 2;
  flashMsg(`${ZONES[dest].name}${ZONE_INTRO[dest] ? ': ' + ZONE_INTRO[dest] : ''}`, 5);
}
const ZONE_INTRO = {
  grass: 'home. The snail follows you everywhere.',
  forest: 'elves watch from the canopy. The snail is camouflaged in the green.',
  volcano: 'the snail is immune to lava and leaves a burning trail.',
  ice: 'bitter cold: without a fur coat you will freeze. Thin ice over deep water cracks. The snail slides fast on ice.',
  desert: 'the snail burrows through the sand.',
  sky: 'nothing here but a crater... and a shadow overhead. The city is in the sky. Find a way up.',
  under: 'the snail tunnels: it eats blocks twice as fast. Your lantern is your only light.',
};
// Sky zone extras: lore tablets and cloud shrines (props), updrafts over the crater lake, storms.
const props = [];
const LORE = {
  crater1: 'A cracked tablet: "The city of Halcyon stood here three hundred years. Then the scientist Oren lit his engine, and the ground let go."',
  crater2: 'A tablet half-buried: "He wanted to be an angel. He fed his machine the harpies first. Then he fed it us."',
  crater3: 'Scratched into stone: "The anchor chains held for a while. Some of them still hang. Climb if you must."',
  market: 'A merchant\'s ledger, carved: "Prices doubled the day the city rose. Then there was no one left to buy."',
  homes: 'A child\'s tablet: "Mother says the clouds are crying. Mother is a cloud now."',
  lab: 'Oren\'s last note: "The halo burns. I can see everything, and everything screams."',
};
function placeProps() {
  props.length = 0;
  if (zone !== 'sky') return;
  const add = (x, y, z, variant, extra) => props.push(Object.assign({ type: 26, x, y, z, heading: Math.random() * 6.28, phase: 0, scale: 1, variant }, extra));
  for (const [k, dx, dy] of [['crater1', 10, 52], ['crater2', -40, 20], ['crater3', 60, 55]]) add(C + dx, C + dy, snailTerrain(C + dx, C + dy, -1e9), 0, { lore: k });
  for (const [k, id, ox, oy] of [['market', 'market', 4, 6], ['homes', 'homes', -6, 0], ['lab', 'lab', 0, 5]]) {
    const d = SKY_DISTRICTS.find(q => q.id === id); add(C + d.x + ox, C + d.y + oy, d.top, 0, { lore: k });
  }
  const homes = SKY_DISTRICTS.find(q => q.id === 'homes');
  for (let k = 0; k < 3; k++) add(C + homes.x - 8 + k * 8, C + homes.y + 10, homes.top, 1, { shrine: true });
}
const UPDRAFTS = [[0, 12, 3.5, 54], [22, -10, 3, 62]];       // over the crater lake: ride them up with the feather glider
let storm = 0, stormT = 0;
function updateSkyZone(dt) {
  if (zone !== 'sky' || game.state !== 'run') { storm = 0; return; }
  for (const [dx, dy, r, top] of UPDRAFTS) {
    const x = C + dx, y = C + dy, d = Math.hypot(px - x, py - y);
    if (d < 25 && Math.random() < dt * 25) crumbs.push({ x: x + (Math.random() - .5) * r * 2, y: y + (Math.random() - .5) * r * 2, z: WATER + Math.random() * 6, vx: 0, vy: 0, vz: 6 + Math.random() * 3, life: 1.5, col: 'rgba(230,240,255,0.7)', s: .05 });
    if (d < r && fz < top && inventory.feathers && keys.Space) { vz = Math.max(vz, 7); fz += 0.2; swimming = false; grounded = false; }
  }
  // storms: anger the cloud people, or stray near the Laboratory, and lightning hunts you across the islands
  const lab = SKY_DISTRICTS.find(q => q.id === 'lab');
  if (!allies.has('cloud') && Math.hypot(px - C - lab.x, py - C - lab.y) < 35) storm = Math.max(storm, 5);
  if (storm > 0 && !allies.has('cloud')) {
    storm -= dt; stormT -= dt; gloom = Math.min(1, gloom + dt);
    if (stormT <= 0) { stormT = 6; strikes.push({ x: px + (Math.random() - .5) * 6, y: py + (Math.random() - .5) * 6, z: fz, t: 1.4, hurt: hurtBy('burn', .25) }); }
  } else gloom = Math.max(0, gloom - dt * 0.5);
}
function rebuildShrine(pr) {
  if (pr.variant === 2) { flashMsg('This shrine already stands'); return; }
  if ((inventory.stone || 0) < 3) { flashMsg('Rebuilding a shrine takes 3 stone'); return; }
  inventory.stone -= 3; pr.variant = 2; changeTrust('cloud', 2);
  const left = props.filter(q => q.shrine && q.variant !== 2).length;
  flashMsg(left ? `The shrine glows. The clouds grow quieter. (${left} left)` : 'The last shrine glows. The storms are over; the cloud people remember who they were.', 6);
  if (!left) { trust.cloud = 5; allies.add('cloud'); }
}
function checkPortals(dt) {
  portalCooldown = Math.max(0, portalCooldown - dt);
  if (portalCooldown > 0) return;
  for (const q of portals) {
    const dx = px - q.x, dy = py - q.y, nx = Math.cos(q.heading), ny = Math.sin(q.heading);
    const along = dx * nx + dy * ny, side = -dx * ny + dy * nx;
    if (Math.abs(along) < 0.45 && Math.abs(side) < 1.1 && fz - q.z < 2.5 && fz - q.z > -0.5) { travel(q.dest); return; }
  }
}
const SPEC = {                                     // per-species tuning
  1: { name: 'ant',    hp: 3, scale: 1.1, wander: 1.3, chase: 3.2, reach: 0.9, cd: 1.2, hurt: () => { injury.poison = Math.min(1, injury.poison + 0.07); } },
  2: { name: 'bee',    hp: 2, scale: 0.9, wander: 2.0, chase: 5.2, reach: 0.9, cd: 2.0, hurt: () => { injury.poison = Math.min(1, injury.poison + 0.1); } },
  3: { name: 'locust', hp: 2, scale: 1.2, wander: 3.0, chase: 6.5, reach: 1.1, cd: 1.5, hurt: () => { injury.leg = Math.min(1, injury.leg + 0.05); } },
};
function spawnMember(col) {
  if (col.type) { spawnBeast(col); return; }
  const type = col.kind === 'ant' ? 1 : 2, a = Math.random() * Math.PI * 2, r = 1 + Math.random() * 4;
  let x = col.x + Math.cos(a) * r, y = col.y + Math.sin(a) * r;
  if (col.nest) { const i = col.nest.tiles[Math.floor(Math.random() * col.nest.tiles.length)]; x = i % N + 0.5; y = ((i / N) | 0) + 0.5; }   // ants live all through their tunnels
  const c = { type, x, y, z: col.nest ? snailTerrain(x, y, -1e9) : type === 1 ? snailGround(x, y, col.z + 2) : col.z, heading: a, phase: Math.random() * 6, scale: SPEC[type].scale,
              hp: SPEC[type].hp, hit: 0, fire: 0, cd: 0, colony: col, wx: x, wy: y, wt: 0 };
  if (col.queen && !col.members.some(m => m.queen)) { c.queen = true; c.scale = 2.0; c.hp = 12; c.x = col.x; c.y = col.y; }   // the queen, in the middle of her hall
  col.members.push(c); creatures.push(c);
}
function removeCreature(c) {
  c.dead = true;
  const i = creatures.indexOf(c); if (i >= 0) creatures.splice(i, 1);
  if (c.colony) { const j = c.colony.members.indexOf(c); if (j >= 0) c.colony.members.splice(j, 1); }
}
function hurtCreature(c, dmg, fire) {
  c.hit = 0.15;
  if (fire) c.fire = 2.5;
  if (c.isHive) { const col = colonies.find(k => k.hive === c); if (col) { col.alert = 60; changeTrust('bee', -1); } return; }   // hives can't be destroyed, but the bees remember
  c.hp -= dmg;
  if (c.colony) { c.colony.alert = 45; changeTrust(c.colony.kind, -1); }
  if (c.type === 21) storm = 40;
  if (c.hp <= 0) killCreature(c);
}
function killCreature(c) {
  for (let i = 0; i < 10; i++) crumbs.push({ x: c.x, y: c.y, z: c.z + 0.3, vx: (Math.random() - .5) * 3, vy: (Math.random() - .5) * 3, vz: 1 + Math.random() * 2,
    life: 0.8, col: c.fire > 0 ? '#ff7a2a' : c.type === 2 ? '#e8b020' : c.type === 3 ? '#6b7a2a' : '#3a1a10', s: 0.05 });
  if (c.type === 3) { inventory.chitin++; flashMsg(`+1 chitin (${inventory.chitin})`); }
  for (const [item, pr] of DROPS[c.type] || []) if (Math.random() < pr) { inventory[item] = (inventory[item] || 0) + 1; flashMsg(`+1 ${item}`); }
  if (c.boss) bossDefeated(c);
  removeCreature(c);
}
function nearFire(x, y, z, r) {                    // glowstone and the town hearth count as fire
  if (hearthOn() && Math.hypot(x - HEARTH.x, y - HEARTH.y, z - HEARTH.z - 0.4) < r + 0.8) return true;
  for (let dz = -r; dz <= r; dz += 0.5) for (let dy = -r; dy <= r; dy += 0.5) for (let dx = -r; dx <= r; dx += 0.5) if (blockAt(x + dx, y + dy, z + dz) === 9) return true;
  return false;
}
// locust swarm events
let gloom = 0, swarm = null, nextSwarm = 150 + Math.random() * 110;
const SWARM_SIZE = 12, SWARM_WARN = 8, SWARM_LIFE = 40;
function updateSwarm(dt) {
  nextSwarm -= dt;
  const warning = !swarm && nextSwarm < SWARM_WARN;
  if (warning && !game.warnedSwarm) { game.warnedSwarm = true; flashMsg('The sky darkens... locusts are coming'); }
  if (!swarm && nextSwarm <= 0) {
    const a = Math.random() * Math.PI * 2, sx = px + Math.cos(a) * 45, sy = py + Math.sin(a) * 45;
    swarm = { t: 0, members: [] };
    for (let i = 0; i < SWARM_SIZE; i++) {
      const c = { type: 3, x: sx + (Math.random() - .5) * 8, y: sy + (Math.random() - .5) * 8, z: snailTerrain(sx, sy, -1e9) + 4 + Math.random() * 3,
                  heading: a + Math.PI, phase: Math.random() * 6, scale: SPEC[3].scale, hp: SPEC[3].hp, hit: 0, fire: 0, cd: 0, eat: 0, off: Math.random() * 6 };
      swarm.members.push(c); creatures.push(c);
    }
    game.warnedSwarm = false; nextSwarm = 180 + Math.random() * 120;
  }
  if (swarm) {
    swarm.t += dt;
    swarm.members = swarm.members.filter(c => !c.dead);
    if (!swarm.members.length || swarm.t > SWARM_LIFE + 15) { swarm.members.forEach(removeCreature); swarm = null; }
  }
  const want = swarm && swarm.t < SWARM_LIFE ? 1 : warning ? 1 - nextSwarm / SWARM_WARN : 0;
  gloom += (want - gloom) * Math.min(1, dt * 0.8);
}
// Ants chew through blocks in their way (glass stops them). Allied ants leave the town's blocks alone.
function antChew(c, dx, dy, dist, dt) {
  if (dist < 0.05) { c.chewing = false; return; }
  const ax = c.x + dx / dist * 0.55, ay = c.y + dy / dist * 0.55;
  // surface ants step up onto a single block and chew anything taller; in the tunnels any block is in the way
  const k = voxCell(ax, ay, c.z + (c.colony && c.colony.nest ? 0.3 : 0.9)), v = k ? voxGet(...k) : 0, cell = k;
  if (!v || !EAT_TIME[v] || (allies.has('ant') && Math.hypot(ax - HEARTH.x, ay - HEARTH.y) < 40)) { c.chewing = false; c.eat = 0; return; }
  c.chewing = true; c.eat = (c.eat || 0) + dt; spawnCrumbs(dt * 0.3, v, ax, ay, c.z + 0.4);
  if (c.eat > EAT_TIME[v] * 1.5) { setBlock(cell, 0); c.eat = 0; c.chewing = false; }
}
// Moving through the nest: tile to tile along the tunnels. Hunting ants follow the shortest way to you,
// the digger heads for the tunnel face, everyone else wanders the corridors.
function nestFlow(nest, goals) {
  const dist = new Map(), q = []; for (const g of goals) if (nest.set.has(g)) { dist.set(g, 0); q.push(g); }
  for (let h = 0; h < q.length; h++) { const i = q[h], d = dist.get(i); for (const o of [1, -1, N, -N]) { const j = i + o; if (nest.set.has(j) && !dist.has(j)) { dist.set(j, d + 1); q.push(j); } } }
  return dist;
}
function nestStep(c, nest, hunting) {
  const ti = Math.floor(c.y) * N + Math.floor(c.x);
  if (!nest.set.has(ti)) return [nest.x, nest.y];               // knocked out of the tunnels: head home
  let flow = null;
  const pin = nest.set.has(Math.floor(py) * N + Math.floor(px)) && pz < upHi[Math.floor(py) * N + Math.floor(px)] + 0.5;
  if (hunting && pin) {
    if (!nest.pFlow || T - nest.pFlowT > 0.4) { nest.pFlow = nestFlow(nest, [Math.floor(py) * N + Math.floor(px)]); nest.pFlowT = T; }
    flow = nest.pFlow; if (flow.get(ti) === 0) return [px, py];
  } else if (c.digger && nest.dig) {
    const [x, y] = nest.dig.list[nest.dig.k], key = x + ',' + y;
    if (nest.dFlowKey !== key) { const goals = []; for (const o of [1, -1, N, -N]) goals.push(y * N + x + o); nest.dFlow = nestFlow(nest, goals); nest.dFlowKey = key; }
    flow = nest.dFlow; if (flow.get(ti) === 0) return [x + 0.5, y + 0.5];
  }
  if (flow && flow.has(ti)) {
    let best = ti; for (const o of [1, -1, N, -N]) { const j = ti + o; if (flow.has(j) && flow.get(j) < flow.get(best)) best = j; }
    return [best % N + 0.5, ((best / N) | 0) + 0.5];
  }
  // wander: keep going the same way along the corridor, turn at junctions and dead ends
  if (c.queen) return [nest.x + Math.sin(T * 0.3) * 1.5, nest.y + Math.cos(T * 0.23) * 1.5];
  if (!c.nt || Math.hypot(c.nt[0] - c.x, c.nt[1] - c.y) < 0.25) {
    const opts = [1, -1, N, -N].filter(o => nest.set.has(ti + o)), keep = c.ndir && opts.includes(c.ndir) && Math.random() < 0.8;
    const o = keep ? c.ndir : (opts.filter(o => o !== -c.ndir)[Math.floor(Math.random() * Math.max(1, opts.length - 1))] || opts[0] || 0);
    c.ndir = o; const j = ti + o; c.nt = [j % N + 0.5, ((j / N) | 0) + 0.5];
  }
  return c.nt;
}
// What a flying insect has to stay above: the ground, walls and blocks, and over the watchtower its lookout floor
// (its walls, stair and floor are solid to them: they come over the parapet, never through the stonework).
function flierGround(x, y, z) {
  const g = snailGround(x, y, z);
  return TOWER.on && Math.abs(x - TOWER.x) < 3.5 && Math.abs(y - TOWER.y) < 3.5 ? Math.max(g, TOWER.floor) : g;
}
function updateCreatures(dt) {
  updateNests(dt);
  if (zone === 'grass' && game.state === 'run') for (const h of anthills) {
    if (!h.nest || h.nest.found || Math.hypot(px - h.nest.x, py - h.nest.y) > 4 || fz > h.nest.z + 1) continue;
    h.nest.found = true; inventory['royal jelly'] = (inventory['royal jelly'] || 0) + 1;
    flashMsg("The queen's chamber. You take a lump of royal jelly (+1). The colony won't forgive this.", 6); changeTrust('ant', -2);
  }
  if (zone === 'under' && zoneSites.camp && !game.toldCamp && game.state === 'run' && Math.hypot(px - zoneSites.camp.x, py - zoneSites.camp.y) < 12) {
    game.toldCamp = true;
    const a = Math.atan2(zoneSites.hall.y - zoneSites.camp.y, zoneSites.hall.x - zoneSites.camp.x), dirs = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
    flashMsg(`Dwarf miners: "Lost, surface-walker? Our hall is down the long tunnel to the ${dirs[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]}. Bring fruit or wood and we'll trade ore."`, 7);
  }
  if (zone === 'grass') updateSwarm(dt); else gloom = Math.max(0, gloom - dt);
  for (const col of colonies) {
    const d = Math.hypot(px - col.x, py - col.y);
    col.alert = Math.max(0, col.alert - dt);
    if (d < col.radius && game.state === 'run') col.alert = Math.max(col.alert, 12);       // you're in their territory
    if (d < 110) {
      col.respawn -= dt;
      if (col.members.length < col.size && (col.respawn <= 0 || !col.spawned)) { spawnMember(col); col.respawn = col.spawned ? 25 : 0; }
      if (col.members.length >= col.size) col.spawned = true;
    } else if (d > 150 && col.members.length) { col.members.slice().forEach(removeCreature); col.spawned = false; }
    if (col.hive) { col.hive.hit = Math.max(0, col.hive.hit - dt); col.hive.fire = Math.max(0, col.hive.fire - dt); }
  }
  for (const c of creatures.slice()) {
    if (c.boss) { updateBoss(c, dt); continue; }
    if (c.type >= 5) { updateBeast(c, dt); continue; }
    const S = SPEC[c.type];
    c.hit = Math.max(0, c.hit - dt); c.cd = Math.max(0, c.cd - dt); c.lunge = Math.max(0, (c.lunge || 0) - dt);
    if (c.fire > 0) { c.fire -= dt; c.burnT = (c.burnT || 0) + dt; if (c.burnT > 1) { c.burnT = 0; c.hp -= 1; if (c.hp <= 0) { killCreature(c); continue; } } }
    const chest = fz + 1.1;
    let tx, ty, tz, speed;
    const col = c.colony;
    const hunting = c.type === 3 ? (swarm && swarm.t < SWARM_LIFE) : (col.alert > 0 && Math.hypot(px - col.x, py - col.y) < 30 && game.state === 'run');
    if (col && col.nest && c.type === 1) {
      [tx, ty] = nestStep(c, col.nest, hunting); tz = c.z; speed = (hunting || c.digger ? S.chase : S.wander) * (c.fire > 0 ? 0.6 : 1) * (c.queen ? 0.4 : 1);
    }
    else if (c.type === 3 && !hunting) { tx = c.x + Math.cos(c.heading) * 10; ty = c.y + Math.sin(c.heading) * 10; tz = c.z + 6; speed = S.chase; }   // swarm leaving
    else if (hunting && c.type === 1) { tx = px + Math.cos(c.off || 0) * 0.6; ty = py + Math.sin(c.off || 0) * 0.6; tz = chest; speed = S.chase * (c.fire > 0 ? 0.6 : 1); }
    else if (hunting) {                              // fliers circle you at a distance and dart in to bite, instead of sitting on your face
      c.orb = (c.orb === undefined ? (c.off || Math.random() * 6.28) : c.orb) + dt * 1.1;
      const R = c.lunge > 0 ? 0.6 : 2.2 + ((c.off || 0) % 1.3);
      tx = px + Math.cos(c.orb) * R; ty = py + Math.sin(c.orb) * R; tz = chest + 0.5 + Math.sin(c.orb * 1.7) * 0.8;
      if (!(c.lunge > 0) && c.cd <= 0 && Math.random() < dt * 0.8) c.lunge = 0.6;
      speed = S.chase * (c.fire > 0 ? 0.6 : 1);
    }
    else {                                           // wander around home
      c.wt -= dt;
      if (c.wt <= 0 || Math.hypot(c.wx - c.x, c.wy - c.y) < 0.5) { const a = Math.random() * Math.PI * 2, r = Math.random() * (col.radius - 2); c.wx = col.x + Math.cos(a) * r; c.wy = col.y + Math.sin(a) * r; c.wt = 3 + Math.random() * 4; }
      tx = c.wx; ty = c.wy; tz = c.type === 2 ? col.z + Math.sin(T + c.phase) * 0.8 : c.z; speed = S.wander;
    }
    const dx = tx - c.x, dy = ty - c.y, dist = Math.hypot(dx, dy);
    if (c.type === 1 && !c.digger) antChew(c, dx, dy, dist, dt);
    let rising = false;
    if (dist > 0.05 && !c.chewing) {
      const step = Math.min(dist, speed * dt), nx = c.x + dx / dist * step, ny = c.y + dy / dist * step;
      if (c.type !== 1 && flierGround(nx, ny, c.z + 1) > c.z - 0.15) { c.z += 3 * dt; rising = true; }   // a wall in the way: fly up its face, not through it
      else { c.x = nx; c.y = ny; }
      let dh = Math.atan2(dy, dx) - c.heading; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI; c.heading += Math.max(-6 * dt, Math.min(6 * dt, dh));
    }
    const g = col && col.nest ? snailTerrain(c.x, c.y, c.z + 1) : c.type === 1 ? snailGround(c.x, c.y, c.z + 1) : flierGround(c.x, c.y, c.z + 1);
    if (c.type === 1) c.z = g;                                                            // ants walk on whatever is underfoot
    else { if (!rising) c.z += (Math.max(tz - 0.25 * c.scale, g + 0.6) - c.z) * Math.min(1, dt * 2.5); c.z = Math.max(c.z, g + 0.3); }
    c.phase += dt * (c.type === 1 ? speed * 7 : 9);
    // locusts raze blocks they fly into
    if (c.type === 3) {
      let cell = null, v = 0;
      for (const dz of [0.2, -0.4, -0.9]) { const k = voxCell(c.x, c.y, c.z + dz); if (k && voxGet(...k)) { cell = k; v = voxGet(...k); break; } }
      // stop and chew through any block it touches (just ahead, at or below it)
      if (!cell) for (const dz of [0.2, -0.4]) { const k = voxCell(c.x + Math.cos(c.heading) * 0.7, c.y + Math.sin(c.heading) * 0.7, c.z + dz); if (k && voxGet(...k)) { cell = k; v = voxGet(...k); break; } }
      if (v && hunting) { c.chewing = true; c.eat += dt; spawnCrumbs(dt * 0.3, v, c.x, c.y, c.z); if (c.eat > 0.6) { setBlock(cell, 0); c.eat = 0; c.chewing = false; } }
      else { c.eat = 0; c.chewing = false; }
      if (swarm && swarm.t > SWARM_LIFE && Math.hypot(px - c.x, py - c.y) > 80) { removeCreature(c); continue; }
    }
    // attack
    if (hunting && c.cd <= 0 && (c.type === 1 || c.lunge > 0) && game.state === 'run' && Math.hypot(px - c.x, py - c.y) < S.reach && c.z < fz + HEIGHT + 0.3 && c.z + 0.6 > fz - 0.3) {
      S.hurt(); hurtFlash = 0.5; c.cd = S.cd; buzzHit();
    }
  }
}
function visibleCreatures() {                       // the 16 nearest within 90 m (hives included) go to the shader
  const list = [];
  for (const c of creatures) list.push(c);
  for (const col of colonies) if (col.hive) list.push(col.hive);
  if (zone === 'grass') for (const v of villagers) list.push(v);
  if (viewMode === 'third' || photo) list.push(playerBody());
  for (const t of playerTraps) list.push(t);
  if (hearthOn()) list.push(HEARTH.obj);
  if (TOWER.on) { if (!TOWER.obj) TOWER.obj = { type: 28, heading: 0, phase: 0, scale: 1 }; Object.assign(TOWER.obj, { x: TOWER.x, y: TOWER.y, z: TOWER.base }); list.push(TOWER.obj); }
  if (zone === 'under' && zoneSites.camp) { const cp = zoneSites.camp; if (!cp.obj) cp.obj = { type: 24, x: cp.x, y: cp.y, z: snailTerrain(cp.x, cp.y, -1e9), heading: 0, phase: 0, scale: 1 }; list.push(cp.obj); }
  for (const q of portals) list.push(q);
  for (const q of props) list.push(q);
  const near = list.map(c => [c, (c.x - px) ** 2 + (c.y - py) ** 2]).filter(e => e[1] < (e[0].boss ? 40000 : 8100) && (e[0].boss || e[0].isPlayer || e[0].type >= 24 || e[1] + (e[0].z + 0.3 - pz) ** 2 > 0.7)).sort((a, b) => a[1] - b[1]).slice(0, 24);
  const a = new Float32Array(96), b = new Float32Array(96);
  near.forEach(([c], i) => { a.set([c.x, c.y, c.z, c.heading], i * 4); b.set([c.type, c.phase, c.scale, (c.hit > 0 ? 1 : 0) + (c.fire > 0 ? 2 : 0) + (c.variant || 0) * 4], i * 4); });
  return { a, b, n: near.length };
}
let buzzGain = null;
function buzzHit() {
  if (!AC) return;
  const now = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = 'square'; o.frequency.setValueAtTime(300, now); o.frequency.exponentialRampToValueAtTime(120, now + 0.12);
  g.gain.setValueAtTime(0.12, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 0.16);
}
function updateBuzz() {                             // a continuous drone that swells with nearby flying insects
  if (!AC) return;
  if (!buzzGain) {
    const o = AC.createOscillator(), o2 = AC.createOscillator(), f = AC.createBiquadFilter(); buzzGain = AC.createGain();
    o.type = 'sawtooth'; o.frequency.value = 190; o2.type = 'sawtooth'; o2.frequency.value = 197; f.type = 'lowpass'; f.frequency.value = 900;
    buzzGain.gain.value = 0; o.connect(f); o2.connect(f); f.connect(buzzGain).connect(AC.destination); o.start(); o2.start();
  }
  let v = 0;
  for (const c of creatures) if (c.type !== 1) v += Math.max(0, 1 - Math.hypot(px - c.x, py - c.y, pz - c.z) / 18);
  v = Math.min(1, v * 0.35 + gloom * 0.25);
  buzzGain.gain.setTargetAtTime(v * 0.05, AC.currentTime, 0.2);
}

// --- the settlement: day and night, the hearth, villagers, gathering and trading -------------
// A day lasts 6 minutes and counts as a year for your villagers: they age, have children and die,
// while you stay the same. The town works while you're away.
const DAY = 360;
let clock = DAY * 0.3;
const skyState = { sun: [0, 0, 1], light: [0, 0, 1], lightCol: [1, .95, .84], day: 1, top: [.20, .40, .80], hor: [.62, .73, .90] };
const norm3 = v => { const l = Math.hypot(...v); return v.map(a => a / l); };
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function updateSkyClock(dt) {
  clock += dt;
  const ang = ((clock % DAY) / DAY - 0.25) * Math.PI * 2;        // 0 = sunrise, pi/2 = noon
  const sun = norm3([Math.cos(ang) * 0.8, 0.35, Math.sin(ang)]);
  skyState.sun = sun; skyState.day = smooth01(-0.12, 0.25, sun[2]);
  const s = smooth01(-0.06, 0.06, sun[2]);
  const moon = norm3([-sun[0], -sun[1], Math.max(0.15, -sun[2])]), sunL = norm3([sun[0], sun[1], Math.max(0.05, sun[2])]);
  skyState.light = s > 0.5 ? sunL : moon;
  const warm = smooth01(0, 0.35, sun[2]);
  const sc = [1.05, 0.62 + 0.36 * warm, 0.35 + 0.53 * warm].map(v => v * s), mc = [0.16, 0.2, 0.32].map(v => v * (1 - s));
  skyState.lightCol = sc.map((v, i) => v + mc[i]);
}
const timeOfDay = () => { const h = ((clock % DAY) / DAY) * 24; return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`; };
const dayNumber = () => Math.floor(clock / DAY) + 1;

const HEARTH = { x: C + 0.5, y: C + 3.5, z: BASE };
HEARTH.obj = { type: 24, x: HEARTH.x, y: HEARTH.y, z: HEARTH.z, heading: 0, phase: 0, scale: 1 };
const hearthOn = () => typeof zone === 'undefined' || zone === 'grass';
placePortals();

// villagers
const NAMES = ['Ada', 'Bram', 'Cora', 'Dov', 'Esme', 'Finn', 'Gale', 'Hana', 'Ivo', 'Juno', 'Kit', 'Lark', 'Mira', 'Nils', 'Oona', 'Pip', 'Quin', 'Rhea', 'Sol', 'Tova', 'Ulf', 'Vera', 'Wren', 'Yara', 'Zed'];
const villagers = [];
let nameIdx = 0;
// How villagers look (drawn by folkSDF in gpu.js), after the people of Kisaragi Station: each has a style (what they
// wear as an adult), hair, skin and an accent colour, fixed at birth; children take after a parent. The costume
// follows the job and age: the watchman's coat and spear, a child's tunic, an elder's headscarf and stick.
const LOOK_ARCH = { shrine: 0, watchman: 1, gatherer: 2, trader: 3, apprentice: 4, builder: 5, elder: 6, woman: 7, child: 8 };
const ADULT_STYLES = ['gatherer', 'trader', 'builder', 'woman', 'gatherer'];
function nameHash(v, k) { let h = k * 7919; for (const ch of v.name) h = Math.imul(h ^ ch.charCodeAt(0), 2654435761) >>> 0; return (h >>> 8) / 16777216; }
function villagerLook(v) {
  const arch = v.job === 'watchman' ? 'watchman' : v.age < 16 ? 'child' : v.age >= 55 ? 'elder'
             : v.style === 'apprentice' && v.age >= 21 ? 'gatherer' : v.style;
  const slight = v.style === 'shrine' || v.style === 'apprentice' || v.style === 'woman' || v.slight;
  const hair = v.style === 'shrine' ? 1 : v.style === 'woman' ? 2 : v.style === 'apprentice' ? 3 : v.hair;
  v.variant = LOOK_ARCH[arch] | hair << 4 | v.skin << 6 | v.acc << 8 | (slight ? 1 : 0) << 10;
  v.scale = arch === 'child' ? 0.55 + 0.45 * Math.min(1, v.age / 16) : arch === 'watchman' ? 1.07 : slight ? 0.97 : 1;
}
function addVillager(age, job, style) {
  const v = { type: 5, name: NAMES[nameIdx++ % NAMES.length] + (nameIdx > NAMES.length ? ' II' : ''), age, maxAge: 62 + Math.floor(Math.random() * 20), job,
              x: HEARTH.x + (Math.random() - .5) * 6, y: HEARTH.y + 3 + Math.random() * 4, z: BASE, heading: 0, phase: 0, scale: 1, variant: 0, wx: 0, wy: 0, wt: 0 };
  v.slight = nameHash(v, 1) < 0.5; v.hair = v.slight ? 1 + Math.floor(nameHash(v, 2) * 3) : nameHash(v, 2) < 0.8 ? 0 : 3;
  v.skin = Math.floor(nameHash(v, 3) * 4); v.acc = Math.floor(nameHash(v, 4) * 4);
  v.style = style || (job === 'watchman' ? 'gatherer' : ADULT_STYLES[Math.floor(nameHash(v, 5) * ADULT_STYLES.length)]);
  const adults = villagers.filter(p => p.age >= 18);
  if (job === 'child' && adults.length) {                 // takes after a parent
    const p = adults[Math.floor(Math.random() * adults.length)];
    v.skin = p.skin; if (Math.random() < 0.7) v.hair = p.hair; v.parent = p.name;
  }
  v.wx = v.x; v.wy = v.y; villagerLook(v); villagers.push(v); return v;
}
addVillager(31, 'watchman'); addVillager(24, 'gatherer', 'shrine'); addVillager(19, 'gatherer', 'apprentice');
let lastDay = dayNumber(), watchWarnedAt = -999;
const allies = new Set(), trust = {};
function changeTrust(sp, d) {
  trust[sp] = Math.max(-5, Math.min(5, (trust[sp] || 0) + d));
  if (d > 0 && trust[sp] >= 5 && !allies.has(sp) && TRADES[sp]) { allies.add(sp); flashMsg(`The ${TRADES[sp].label.toLowerCase()} are now your allies: ${TRADES[sp].ally}`); }
  if (trust[sp] < 3 && allies.has(sp)) { allies.delete(sp); flashMsg(`The ${TRADES[sp].label.toLowerCase()} no longer trust you`); }
}
function courtyardSpot() {
  for (let k = 0; k < 20; k++) {
    const x = C + 0.5 + (Math.random() - .5) * 32, y = C + (Math.random() - .5) * 34;
    if (kind[Math.floor(y) * N + Math.floor(x)] === 0 && Math.abs(x - HEARTH.x) + Math.abs(y - HEARTH.y) > 1.5) return [x, y];
  }
  return [HEARTH.x + 2, HEARTH.y + 2];
}
function updateSettlement(dt) {
  const night = skyState.day < 0.3;
  for (const v of villagers.slice()) {
    let tx = v.wx, ty = v.wy;
    // the watchman keeps watch from the top of the tower by day: in through the door, up the stair, out on the lookout
    const onWatch = v.job === 'watchman' && !night && TOWER.on && hearthOn();
    if (v.up && !onWatch) { v.up = false; v.x = TOWER.x; v.y = TOWER.y + 3.6; }   // comes back down at dusk
    if (v.up) {
      v.z = TOWER.top; v.phase = 0;
      v.heading = Math.atan2(C + 21 - v.y, C + 0.5 - v.x) + Math.sin(T * 0.25) * 0.9;   // looks out over the gate, now and then along the walls
      continue;
    }
    if (night) { const a = villagers.indexOf(v) / villagers.length * Math.PI * 2; tx = HEARTH.x + Math.cos(a) * 2.2; ty = HEARTH.y + Math.sin(a) * 2.2; }
    else if (onWatch) {
      tx = TOWER.x; ty = TOWER.y + 3.6;                 // the tower door
      if (Math.hypot(v.x - tx, v.y - ty) < 0.4) { v.up = true; v.x = TOWER.x - 1.8; v.y = TOWER.y - 0.6; continue; }   // on the lookout floor, clear of the opening
    }
    else { v.wt -= dt; if (v.wt <= 0) { [v.wx, v.wy] = courtyardSpot(); v.wt = 4 + Math.random() * 6; } }
    const dx = tx - v.x, dy = ty - v.y, d = Math.hypot(dx, dy);
    if (d > 0.3) { const st = Math.min(d, 1.4 * dt); v.x += dx / d * st; v.y += dy / d * st; v.heading = Math.atan2(dy, dx); v.phase += dt * 6; }
    else if (night) v.heading = Math.atan2(HEARTH.y - v.y, HEARTH.x - v.x);
    v.z = snailGround(v.x, v.y, BASE + 1);
    // the snail takes anyone in its way
    if (snail && game.state === 'run' && Math.hypot(v.x - snail.x, v.y - snail.y) < 1.1 && Math.abs(v.z - snail.z) < 1.5) {
      villagers.splice(villagers.indexOf(v), 1); flashMsg(`The snail took ${v.name} (${v.age})`);
    }
  }
  // the watchman calls out when the snail nears town (direction only)
  const watch = villagers.find(v => v.job === 'watchman');
  if (watch && snail && hearthOn() && Math.hypot(snail.x - HEARTH.x, snail.y - HEARTH.y) < 30 && game.time - watchWarnedAt > 40) {
    watchWarnedAt = game.time;
    const a = Math.atan2(snail.y - HEARTH.y, snail.x - HEARTH.x), dirs = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
    flashMsg(`${watch.name} the watchman: the snail is coming from the ${dirs[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]}!`);
  }
  // a new day: everyone ages a year; the old die, couples have children, gatherers bring in supplies
  const day = dayNumber();
  if (day !== lastDay) {
    lastDay = day;
    const notes = [];
    for (const v of villagers.slice()) {
      v.age++;
      if (v.job === 'child' && v.age >= 16) v.job = 'gatherer';
      villagerLook(v);
      if (v.age >= v.maxAge) { villagers.splice(villagers.indexOf(v), 1); notes.push(`${v.name} died of old age at ${v.age}`); }
    }
    if (!villagers.some(v => v.job === 'watchman')) { const a = villagers.find(v => v.job === 'gatherer'); if (a) { a.job = 'watchman'; villagerLook(a); } }
    const adults = villagers.filter(v => v.age >= 18).length, cap = 5 + allies.size * 2;
    if (adults >= 2 && villagers.length < cap && day % 2 === 0) { const c = addVillager(0, 'child'); notes.push(`${c.name} was born`); }
    const got = {};
    for (const v of villagers) if (v.job === 'gatherer') for (let k = 0; k < (allies.has('bee') ? 2 : 1); k++) { const it = ['fruit', 'wood', 'flowers'][Math.floor(Math.random() * 3)]; got[it] = (got[it] || 0) + 1; inventory[it] = (inventory[it] || 0) + 1; }
    const g = Object.entries(got).map(([k, n]) => `${n} ${k}`).join(', ');
    flashMsg(`Day ${day}. ${notes.length ? notes.join('. ') + '. ' : ''}${g ? 'Villagers gathered ' + g + '.' : ''}`, 6);
  }
}

// gathering (E): aim at a tree, grass, water, rock or sand within reach
const TREE_NAMES = ['', 'pine', 'leafy tree', 'bush', 'giant tree', 'palm'], gatherCd = new Map();
function aimInteract() {
  const [dx, dy, dz] = aimDir();
  // creatures first: anything close to the aim line within 4 m
  let best = null;
  for (const c of creatures) {
    const ox = c.x - px, oy = c.y - py, oz = c.z + 0.4 * c.scale - pz, t = ox * dx + oy * dy + oz * dz;
    if (t < 0 || t > 4.5) continue;
    const miss = Math.hypot(ox - dx * t, oy - dy * t, oz - dz * t);
    if (miss < 0.8 * c.scale && (!best || t < best.t)) best = { kind: 'creature', c, t };
  }
  for (const c of props) {
    const ox = c.x - px, oy = c.y - py, oz = c.z + 0.6 - pz, t = ox * dx + oy * dy + oz * dz;
    if (t < 0 || t > 4) continue;
    if (Math.hypot(ox - dx * t, oy - dy * t, oz - dz * t) < 0.8 && (!best || t < best.t)) best = { kind: 'prop', c, t };
  }
  if (best) return best;
  for (let t = 0.3; t < 3.5; t += 0.05) {
    const x = px + dx * t, y = py + dy * t, z = pz + dz * t, ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    const b = (iy / TB | 0) * TN + (ix / TB | 0), tt = tType[b];
    if (tt && Math.hypot(x - tX[b], y - tY[b]) < (tt === 3 ? tR[b] : Math.max(0.5, tR[b] * 0.8)) && z < tG[b] + tH[b] + 1) return { kind: 'tree', tree: b, tt };
    if (blockAt(x, y, z)) return null;
    const i = iy * N + ix, g = kind[i] === 0 ? bilerp(x, y) : -1e9;
    if (kind[i] === 0 && g < WATER && z < WATER + 0.2) return { kind: 'water' };
    if (worldSolid(x, y, z)) return kind[i] === 0 ? { kind: ['grass', 'rock', 'sand', 'water', 'stone', 'dirt'][mat[i]] || 'dirt' } : null;
  }
  return null;
}
const YIELDS = {
  1: [['wood', .7], ['seeds', .3]], 2: [['fruit', .6], ['wood', .4]], 3: [['fruit', .5]], 4: [['wood', .5], ['herbs', .3], ['seeds', .2]], 5: [['fruit', .7]],
  grass: [['flowers', .3], ['seeds', .1]], water: [['fish', .35]], rock: [['stone', .5]], sand: [['sand', .5]], dirt: [['seeds', .1]],
};
function gather(target) {
  const key = target.kind === 'tree' ? 'tree' + target.tree : target.kind;
  if ((gatherCd.get(key) || 0) > game.time) { flashMsg(target.kind === 'tree' ? 'Nothing left on this one for now' : 'You find nothing'); return; }
  gatherCd.set(key, game.time + (target.kind === 'tree' ? 20 : 1));
  let table = YIELDS[target.kind === 'tree' ? target.tt : target.kind] || [];
  if (zone === 'forest' && target.kind === 'grass') table = [['herbs', .3], ['seeds', .2]];
  if (zone === 'volcano' && target.kind === 'rock') table = [['obsidian', .35]];
  if (zone === 'under' && (target.kind === 'rock' || target.kind === 'stone')) table = [['ore', .25], ['stone', .3]];
  if (zone === 'desert' && target.kind === 'grass') table = [['sand', .6]];
  if (zone === 'ice' && target.kind === 'grass') table = [['fish', 0]];
  if (zone === 'sky' && zoneSites.market && Math.hypot(px - zoneSites.market.x, py - zoneSites.market.y) < zoneSites.market.r && fz > 40) table = [['glass', .35], ['gold', .2], ['stone', .3]];
  let r = Math.random();
  for (const [item, p] of table) { if (r < p) { inventory[item] = (inventory[item] || 0) + 1; flashMsg(`+1 ${item} (${inventory[item]})`); return; } r -= p; }
  flashMsg('You find nothing');
}

// trading: ants and bees now; more species join with the other zones
const TRADES = {
  ant: { label: 'Ants', offers: [{ give: { fruit: 2 }, get: { soil: 3 } }, { give: { flowers: 2 }, get: { soil: 2 } }],
         ally: 'town blocks are reinforced; the snail eats them twice as slowly' },
  bee: { label: 'Bees', offers: [{ give: { flowers: 3 }, get: { honey: 1 } }, { give: { fruit: 2 }, get: { wax: 1 } }],
         ally: 'villagers gather twice as much' },
};
let tradeOpen = null, invOpen = false;
const speciesOf = c => c.colony ? c.colony.kind : c.species || null;
function interact() {
  if (faint) return;
  if (tradeOpen) { tradeOpen = null; return; }
  const t = aimInteract();
  if (!t) return;
  if (t.kind === 'prop') { if (t.c.lore) flashMsg(LORE[t.c.lore], 9); else rebuildShrine(t.c); return; }
  if (t.kind === 'creature') {
    const sp = speciesOf(t.c);
    if (!sp || !TRADES[sp]) { flashMsg('They have nothing to trade'); return; }
    if ((t.c.colony && t.c.colony.alert > 0 && SPEC[t.c.type] && SPEC[t.c.type].mode === 'territorial') || (trust[sp] || 0) < -2) { flashMsg(`The ${TRADES[sp].label.toLowerCase()} won't trade with you right now`); return; }
    tradeOpen = sp; return;
  }
  gather(t);
}
function tryTrade(k) {
  const o = TRADES[tradeOpen].offers[k];
  if (!o) return;
  for (const [it, n] of Object.entries(o.give)) if ((inventory[it] || 0) < n) { flashMsg(`You need ${n} ${it}`); return; }
  for (const [it, n] of Object.entries(o.give)) inventory[it] -= n;
  for (const [it, n] of Object.entries(o.get)) inventory[it] = (inventory[it] || 0) + n;
  flashMsg(`Traded: got ${Object.entries(o.get).map(([it, n]) => n + ' ' + it).join(', ')}`);
  changeTrust(tradeOpen, 1);
}
function eatHoney() {
  const it = inventory.honey ? 'honey' : inventory.herbs ? 'herbs' : null;
  if (!it) { flashMsg('No honey or herbs'); return; }
  inventory[it]--; for (const k in injury) injury[k] = Math.max(0, injury[k] - (it === 'honey' ? 0.4 : 0.3)); flashMsg(`${it === 'honey' ? 'Honey' : 'Herbs'}: your wounds ease`);
}
addEventListener('keydown', e => {
  if (game.state === 'dead') return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyI') invOpen = !invOpen;
  if (e.code === 'KeyH') eatHoney();
  if (e.code === 'Escape') tradeOpen = null;
  if (tradeOpen && /^Digit[1-3]$/.test(e.code)) tryTrade(+e.code.slice(5) - 1);
});
function panel(x, y, lines, w) {
  ctx.font = FONT(); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const W = w || Math.max(...lines.map(l => ctx.measureText(l[0]).width)) + 24, H = lines.length * (chh + 4) + 16;
  ctx.fillStyle = 'rgba(5,7,10,0.8)'; ctx.fillRect(x, y, W, H); ctx.strokeStyle = 'rgba(255,204,102,0.5)'; ctx.strokeRect(x + .5, y + .5, W - 1, H - 1);
  lines.forEach(([t, col], i) => { ctx.fillStyle = col || '#f3f1ea'; ctx.fillText(t, x + 12, y + 8 + i * (chh + 4)); });
}
function drawSettlementUI() {
  ctx.font = FONT(); ctx.textBaseline = 'top'; ctx.textAlign = 'right';
  const town = hearthOn() ? `   town: ${villagers.length}` : '';
  const t = `Day ${dayNumber()}  ${timeOfDay()}${town}`, w = ctx.measureText(t).width;
  ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(innerWidth - w - 22, chh + 6, w + 14, chh + 6); ctx.fillStyle = '#f3f1ea'; ctx.fillText(t, innerWidth - 15, chh + 9);
  ctx.textAlign = 'left';
  // what E would do
  if (!tradeOpen && game.state === 'run') {
    const a = aimInteract();
    let hint = '';
    if (a && a.kind === 'creature') { const sp = speciesOf(a.c); hint = sp && TRADES[sp] ? `[E] trade with the ${TRADES[sp].label.toLowerCase()}` : ''; }
    else if (a && a.kind === 'prop') hint = a.c.lore ? '[E] read the tablet' : a.c.variant === 2 ? 'a rebuilt shrine' : '[E] rebuild the shrine (3 stone)';
    else if (a && a.kind === 'tree') hint = `[E] gather from the ${TREE_NAMES[a.tt]}`;
    else if (a && YIELDS[a.kind]) hint = `[E] search the ${a.kind}`;
    if (hint) { ctx.textAlign = 'center'; const hw = ctx.measureText(hint).width; ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(innerWidth / 2 - hw / 2 - 8, innerHeight / 2 + 16, hw + 16, chh + 6); ctx.fillStyle = '#ffe2a8'; ctx.fillText(hint, innerWidth / 2, innerHeight / 2 + 19); ctx.textAlign = 'left'; }
  }
  if (tradeOpen) {
    const T = TRADES[tradeOpen], tr = trust[tradeOpen] || 0;
    const lines = [[`${T.label}   trust ${'#'.repeat(Math.max(0, tr))}${'-'.repeat(5 - Math.max(0, tr))}${allies.has(tradeOpen) ? '  (allies)' : ''}`, '#ffcc66']];
    T.offers.forEach((o, k) => lines.push([`${k + 1}: give ${Object.entries(o.give).map(([i, n]) => n + ' ' + i).join(' + ')}  ->  ${Object.entries(o.get).map(([i, n]) => n + ' ' + i).join(' + ')}`]));
    lines.push([`At 5 trust they become allies: ${T.ally}`, '#9fb4c8'], ['E or Esc to close', '#9fb4c8']);
    panel(innerWidth / 2 - 300, innerHeight * 0.3, lines, 600);
  }
  if (invOpen) {
    const items = Object.entries(inventory).filter(([, n]) => n > 0);
    const lines = [['Inventory (I to close, H eats honey)', '#ffcc66'], ...(items.length ? items.map(([k, n]) => [`${k} x${n}`]) : [['empty']])];
    lines.push(['Town', '#ffcc66'], ...villagers.map(v => [`${v.name}, ${v.age}, ${v.job}`]));
    if (allies.size) lines.push(['Allies: ' + [...allies].join(', '), '#7dff9a']);
    panel(innerWidth - 330, chh * 2 + 30, lines, 310);
  }
}

// --- native species of every zone ----------------------------------------------------------
// One behaviour routine with a per-species profile:
//  territorial: leave you alone unless you enter their home or hurt one   (bears, wyverns, harpies)
//  hostile:     attack anything within aggro range                         (mummies, lava golems, centipedes, cloud monsters)
//  friendly:    never attack unless you've made them your enemies          (goblins, dwarfs)
//  skittish:    flee unless they trust you                                 (snow deer)
//  perch:       elves stay up in the canopy and shoot if you enter their trees
//  burrow:      desert worms swim under the sand and surface to strike
const hurtBy = (k, a) => () => {
  let amt = a;
  if (k === 'burn' && (inventory.scales || allies.has('wyvern'))) amt *= 0.5;
  if (k === 'frost' && inventory['fur coat']) amt *= 0.25;
  else if (k === 'frost' && (inventory.fur || allies.has('bear'))) amt *= 0.5;
  injury[k] = Math.min(1, injury[k] + amt);
};
Object.assign(SPEC, {
  6:  { name: 'elf',       mode: 'perch',       hp: 4, scale: 1,   range: 26, cd: 2.6, proj: 'arrow', hurt: hurtBy('arm', .1) },
  7:  { name: 'goblin',    mode: 'friendly',    hp: 3, scale: .75, wander: 1.4, chase: 3,   reach: 1,   cd: 1.5, hurt: hurtBy('arm', .1) },
  8:  { name: 'dwarf',     mode: 'friendly',    hp: 5, scale: .8,  wander: 1.1, chase: 2.8, reach: 1,   cd: 1.6, hurt: hurtBy('leg', .12) },
  9:  { name: 'mummy',     mode: 'hostile',     hp: 3, scale: 1,   wander: .8,  chase: 1.8, reach: 1,   cd: 1.8, aggro: 16, hurt: hurtBy('poison', .12) },
  10: { name: 'lava golem',mode: 'hostile',     hp: 6, scale: 1.3, wander: .8,  chase: 1.9, reach: 1.5, cd: 2.2, aggro: 18, hurt: hurtBy('burn', .22) },
  13: { name: 'harpy',     mode: 'territorial', hp: 3, scale: 1,   wander: 3,   chase: 7,   reach: 1.3, cd: 2,   alt: 6, hurt: hurtBy('arm', .12) },
  14: { name: 'polar bear',mode: 'territorial', hp: 6, scale: 1.2, wander: 1,   chase: 4.2, reach: 1.7, cd: 2.2, hurt: hurtBy('arm', .2) },
  15: { name: 'snow deer', mode: 'skittish',    hp: 2, scale: 1,   wander: 1.2, chase: 0,   flee: 7 },
  16: { name: 'desert worm',mode: 'burrow',     hp: 8, scale: 1.6, wander: 2,   chase: 5,   reach: 2.6, cd: 2.5, aggro: 40, hurt: hurtBy('leg', .25) },
  17: { name: 'centipede', mode: 'hostile',     hp: 4, scale: 1.2, wander: 1.5, chase: 3.6, reach: 1.3, cd: 1.6, aggro: 16, hurt: hurtBy('poison', .14) },
  18: { name: 'wyvern',    mode: 'territorial', hp: 5, scale: 1.4, wander: 4,   chase: 8,   reach: 2.2, cd: 2.5, alt: 10, hurt: hurtBy('burn', .15) },
  21: { name: 'cloud monster', mode: 'hostile', hp: 4, scale: 1.2, wander: 1.5, chase: 2.5, range: 22, cd: 4, aggro: 30, alt: 6, proj: 'lightning', keep: 10, hurt: hurtBy('burn', .25) },
  23: { name: 'trap',      mode: 'trap',        hp: 99, scale: .9 },
});
const DROPS = { 6: [['herbs', .6]], 9: [['gold', .5], ['tablets', .3]], 10: [['obsidian', .7]], 13: [['feathers', .7]], 14: [['fur', .8], ['meat', .5]],
                15: [['meat', .8], ['antler', .4]], 16: [['hide', .9]], 17: [['venom', .7]], 18: [['scales', .8], ['meat', .4]], 21: [['storm essence', .7]] };
Object.assign(TRADES, {
  elf:    { label: 'Elves', offers: [{ give: { seeds: 3 }, get: { herbs: 2 } }, { give: { flowers: 3, seeds: 1 }, get: { ironwood: 1 } }], ally: 'elf archers guard your town and pin the snail down when it comes near' },
  goblin: { label: 'Goblins', offers: [{ give: { glass: 1 }, get: { 'trap kit': 1 } }, { give: { gold: 1 }, get: { 'trap kit': 2 } }], ally: 'goblins whisper when the snail is close' },
  wyvern: { label: 'Wyverns', offers: [{ give: { meat: 2 }, get: { scales: 1 } }], ally: 'burns hurt you half as much' },
  bear:   { label: 'Polar bears', offers: [{ give: { fish: 2 }, get: { fur: 1 } }], ally: 'frost hurts you half as much' },
  deer:   { label: 'Snow deer', offers: [{ give: { seeds: 2 }, get: { antler: 1 } }], ally: 'you sprint faster' },
  harpy:  { label: 'Harpies', offers: [{ give: { glass: 1 }, get: { feathers: 2 } }, { give: { gold: 1 }, get: { feathers: 3 } }], ally: 'harpy scouts show you where the snail is once a minute' },
  cloud:  { label: 'Cloud people', offers: [], ally: 'the storms stop' },
  dwarf:  { label: 'Dwarfs', offers: [{ give: { fruit: 2 }, get: { ore: 1 } }, { give: { wood: 3 }, get: { ore: 2 } }, { give: { ore: 5 }, get: { 'boomerang upgrade': 1 } }], ally: 'dwarf smiths sharpen your boomerang and lengthen your hook' },
});
const KIND_OF = { 6: 'elf', 7: 'goblin', 8: 'dwarf', 9: 'mummy', 10: 'golem', 13: 'harpy', 14: 'bear', 15: 'deer', 16: 'worm', 17: 'centipede', 18: 'wyvern', 21: 'cloud' };
function addColony(type, x, y, radius, size, extra) {
  const col = Object.assign({ kind: KIND_OF[type], type, x, y, z: snailTerrain(x, y, zone === 'sky' ? 1e9 : -1e9), radius, size, members: [], alert: 0, respawn: 0 }, extra || {});
  colonies.push(col); return col;
}
function randomSpot(minR, maxR, ok, seedK) {
  for (let k = 0; k < 400; k++) {
    const a = hash(k + seedK, 31) * Math.PI * 2, r = minR + hash(k + seedK, 57) * (maxR - minR);
    const x = Math.round(C + Math.cos(a) * r) + 0.5, y = Math.round(C + Math.sin(a) * r) + 0.5, i = Math.floor(y) * N + Math.floor(x);
    if (kind[i] === 0 && ok(i, x, y) && !colonies.some(c => Math.hypot(c.x - x, c.y - y) < 30)) return [x, y];
  }
  return null;
}
const ZONE_LIFE = {
  forest() {
    for (let k = 0, n = 0; k < tType.length && n < 6; k++) {          // elf groves: three leafy giants each
      const b = (k * 7919) % tType.length;
      if (tType[b] !== 2) continue;
      const d = Math.hypot(tX[b] - C, tY[b] - C);
      if (d < 45 || d > 260 || colonies.some(c => Math.hypot(c.x - tX[b], c.y - tY[b]) < 50)) continue;
      const perches = [];
      for (let j = 0; j < tType.length && perches.length < 3; j++) if (tType[j] === 2 && Math.hypot(tX[j] - tX[b], tY[j] - tY[b]) < 14)
        perches.push([tX[j], tY[j], tG[j] + tH[j] * 0.72 + tR[j] * 1.25 - 0.1]);
      addColony(6, tX[b], tY[b], 22, perches.length, { perches }); n++;
    }
    for (let k = 0; k < 3; k++) { const sp = randomSpot(50, 220, i => mat[i] === 0, k * 101); if (sp) addColony(7, sp[0], sp[1], 10, 4, { traps: true }); }
  },
  volcano() {
    for (let k = 0; k < 6; k++) { const sp = randomSpot(50, 300, i => ground[i] > WATER && ground[i] < WATER + 3, k * 37); if (sp) addColony(10, sp[0], sp[1], 14, 2); }
    for (let k = 0; k < 3; k++) { const sp = randomSpot(60, 300, i => ground[i] > 28, k * 53 + 7); if (sp) addColony(18, sp[0], sp[1], 22, 2); }
  },
  ice() {
    for (let k = 0; k < 4; k++) { const sp = randomSpot(45, 260, i => mat[i] === 0, k * 41); if (sp) addColony(14, sp[0], sp[1], 12, 1 + (k & 1)); }
    for (let k = 0; k < 4; k++) { const sp = randomSpot(40, 260, i => mat[i] === 0, k * 43 + 900); if (sp) addColony(15, sp[0], sp[1], 14, 4); }
  },
  desert() {
    for (let k = 0; k < 3; k++) { const sp = randomSpot(70, 260, i => mat[i] === 0, k * 61); if (sp) addColony(16, sp[0], sp[1], 60, 1); }
    for (const pyr of pyramids) addColony(9, pyr.x, pyr.y + pyr.hw + 6, 26, 4);
    if (zoneSites.chamber) addColony(9, zoneSites.chamber.x, zoneSites.chamber.y + 4, 9, 3);
  },
  sky() {
    for (let k = 0; k < 5; k++) { const sp = randomSpot(50, 260, i => upLo[i] > 0, k * 71); if (sp) addColony(21, sp[0], sp[1], 25, 2); }
    for (let k = 0; k < 3; k++) { const sp = randomSpot(40, 220, i => upLo[i] > 0, k * 73 + 300); if (sp) addColony(13, sp[0], sp[1], 18, 2); }
  },
  under() {
    if (zoneSites.camp) addColony(8, zoneSites.camp.x, zoneSites.camp.y, 8, 3);
    if (zoneSites.hall) addColony(8, zoneSites.hall.x, zoneSites.hall.y, 20, 5);
    for (let k = 0; k < 6; k++) { const sp = randomSpot(40, 300, i => upLo[i] - ground[i] > 6, k * 83); if (sp) addColony(17, sp[0], sp[1], 15, 2); }
  },
};
function spawnBeast(col) {
  const S = SPEC[col.type], idx = col.members.length;
  let x, y, z, perch = null;
  if (col.perches) { perch = col.perches[idx % col.perches.length]; [x, y, z] = perch; }
  else { const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * Math.min(6, col.radius - 1); x = col.x + Math.cos(a) * r; y = col.y + Math.sin(a) * r; z = snailGround(x, y, col.z + 2) + (S.alt || 0); }
  const c = { type: col.type, x, y, z, heading: Math.random() * 6.28, phase: Math.random() * 6, scale: S.scale, hp: S.hp, hit: 0, fire: 0, cd: 1 + Math.random() * 2,
              colony: col, wx: x, wy: y, wt: 0, perch, variant: 0, under: col.type === 16 };
  col.members.push(c); creatures.push(c);
  if (col.traps && !col.trapObjs) {                  // goblins ring their camp with snares
    col.trapObjs = [];
    for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2 + 0.3, tx = col.x + Math.cos(a) * 8, ty = col.y + Math.sin(a) * 8;
      const t = { type: 23, x: tx, y: ty, z: snailGround(tx, ty, col.z + 2), heading: a, phase: 0, scale: SPEC[23].scale, hp: 99, hit: 0, fire: 0, cd: 0, colony: col, variant: 0, armed: true };
      col.trapObjs.push(t); creatures.push(t); }
  }
}
const projectiles = [], strikes = [];
function updateBeast(c, dt) {
  const S = SPEC[c.type], col = c.colony;
  c.hit = Math.max(0, c.hit - dt); c.cd = Math.max(0, c.cd - dt);
  if (c.fire > 0) { c.fire -= dt; c.burnT = (c.burnT || 0) + dt; if (c.burnT > 1) { c.burnT = 0; c.hp -= 1; if (c.hp <= 0) { killCreature(c); return; } } }
  if (S.mode === 'trap') {                          // snares: hurt anyone not allied with the goblins who steps in
    if (c.armed && !allies.has('goblin') && game.state === 'run' && Math.hypot(px - c.x, py - c.y) < 0.7 && fz < c.z + 0.5) { c.armed = false; injury.leg = Math.min(1, injury.leg + 0.3); hurtFlash = 0.6; flashMsg('A goblin snare bites your ankle'); }
    return;
  }
  if (hook && hook.cre === c && hook.hanging) {      // ridden: it flies where you look, bucking side to side
    const S2 = SPEC[c.type], want = yaw + Math.sin(T * 1.7) * 0.5, sp = S2.chase * 0.9;
    let dh = want - c.heading; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI; c.heading += Math.max(-2 * dt, Math.min(2 * dt, dh));
    c.x = Math.max(2, Math.min(N - 3, c.x + Math.cos(c.heading) * sp * dt)); c.y = Math.max(2, Math.min(N - 3, c.y + Math.sin(c.heading) * sp * dt));
    const g = snailGround(c.x, c.y, c.z + 1.5); c.z += ((g + S2.alt + 3) - c.z) * Math.min(1, dt * 1.5); c.phase += dt * 9;
    return;
  }
  const dP = Math.hypot(px - c.x, py - c.y), tr = (col && trust[col.kind]) || 0, run = game.state === 'run';
  let hunting = false, flee = false;
  if (S.mode === 'territorial') hunting = col.alert > 0 && Math.hypot(px - col.x, py - col.y) < col.radius * 2.5;
  else if (S.mode === 'hostile') hunting = (dP < S.aggro || (c.boss && dP < 60)) && !(c.type === 21 && allies.has('cloud'));
  else if (S.mode === 'friendly') hunting = tr <= -3 && dP < 20;
  else if (S.mode === 'skittish') flee = dP < 10 && tr <= 0;
  else if (S.mode === 'perch') hunting = (col.alert > 0 || dP < col.radius) && tr < 2;
  else if (S.mode === 'burrow') hunting = dP < S.aggro;
  if (!run) hunting = false;
  c.variant = (c.type === 15 && (flee || col.alert > 0)) ? 1 : 0;      // snow deer rear up when startled
  // where to go
  let tx = c.x, ty = c.y, speed = 0;
  if (S.mode === 'perch') { [tx, ty] = c.perch; if (hunting) c.heading = Math.atan2(py - c.y, px - c.x); }
  else if (hunting) { tx = px; ty = py; speed = S.chase; if (S.keep && dP < S.keep) { tx = c.x - (px - c.x); ty = c.y - (py - c.y); } }
  else if (flee) { tx = c.x - (px - c.x); ty = c.y - (py - c.y); speed = S.flee; }
  else {
    c.wt -= dt;
    if (c.wt <= 0 || Math.hypot(c.wx - c.x, c.wy - c.y) < 0.5) { const a = Math.random() * Math.PI * 2, r = Math.random() * (col.radius - 2); c.wx = col.x + Math.cos(a) * r; c.wy = col.y + Math.sin(a) * r; c.wt = 3 + Math.random() * 5; }
    tx = c.wx; ty = c.wy; speed = S.wander;
  }
  if (c.fire > 0) speed *= 0.6;
  const dx = tx - c.x, dy = ty - c.y, dist = Math.hypot(dx, dy);
  if (dist > 0.05 && speed > 0 && S.mode !== 'perch') {
    const st = Math.min(dist, speed * dt), nx = c.x + dx / dist * st, ny = c.y + dy / dist * st;
    const ng = snailGround(nx, ny, c.z + 1.5);
    if (S.alt || ng - c.z < 1.5 || c.type === 16) { c.x = nx; c.y = ny; }      // walkers can't climb walls or pillars
    let dh = Math.atan2(dy, dx) - c.heading; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI; c.heading += Math.max(-5 * dt, Math.min(5 * dt, dh));
    c.phase += dt * (S.alt ? 6 : speed * 3);
  } else c.phase += dt * (S.alt ? 6 : 0.5);
  // height: walkers on the ground, fliers cruise and dive, worms swim under the sand
  const g = snailGround(c.x, c.y, c.z + 1.5);
  if (S.mode === 'perch') c.z = c.perch[2];
  else if (S.alt) { const want = hunting && dP < 7 ? fz + 0.6 : g + S.alt + Math.sin(T + c.phase) * 0.8; c.z += (Math.max(want, g + 0.5) - c.z) * Math.min(1, dt * 2); }
  else if (c.type === 16) { c.under = !(hunting && dP < 7); c.z += ((g - (c.under ? 3.2 : 0.2)) - c.z) * Math.min(1, dt * 3); }
  else c.z = g;
  // attacks
  if (hunting && c.cd <= 0 && !S.range && dP < S.reach * c.scale && c.z < fz + HEIGHT + 0.4 && c.z + 1.6 * c.scale > fz - 0.3 && !(c.type === 16 && c.under)) {
    S.hurt(); hurtFlash = 0.5; c.cd = S.cd; buzzHit();
  }
  if (hunting && S.range && c.cd <= 0 && dP < S.range && lineOfSight(c.x, c.y, c.z + 1.4 * c.scale, px, py, pz)) {
    c.cd = S.cd;
    if (S.proj === 'arrow') {
      const sx = c.x, sy = c.y, sz = c.z + 1.35, ex = px, ey = py, ez = fz + 1.1, d3 = Math.hypot(ex - sx, ey - sy, ez - sz), v = 30;
      projectiles.push({ x: sx, y: sy, z: sz, vx: (ex - sx) / d3 * v, vy: (ey - sy) / d3 * v, vz: (ez - sz) / d3 * v + d3 * 0.12, life: 2, hurt: S.hurt });
    } else strikes.push({ x: px, y: py, z: fz, t: 1.3, hurt: S.hurt });
  }
}
function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const a = projectiles[i];
    a.vz -= 6 * dt; a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt; a.life -= dt;
    if (game.state === 'run' && Math.hypot(a.x - px, a.y - py) < 0.55 && a.z > fz && a.z < fz + HEIGHT + 0.1) { a.hurt(); hurtFlash = 0.5; projectiles.splice(i, 1); continue; }
    if (a.life <= 0 || worldSolid(a.x, a.y, a.z) || blockAt(a.x, a.y, a.z)) projectiles.splice(i, 1);
  }
  for (let i = strikes.length - 1; i >= 0; i--) {
    const s = strikes[i]; s.t -= dt;
    if (s.t <= 0) {
      if (game.state === 'run' && Math.hypot(px - s.x, py - s.y) < 2.4) { s.hurt(); hurtFlash = 0.7; }
      lightningFlash = 0.25; strikes.splice(i, 1);
    }
  }
  lightningFlash = Math.max(0, lightningFlash - dt);
}
let lightningFlash = 0;
function drawProjectiles() {
  ctx.lineCap = 'round';
  for (const a of projectiles) {
    const p0 = project(a.x, a.y, a.z), p1 = project(a.x - a.vx * 0.03, a.y - a.vy * 0.03, a.z - a.vz * 0.03);
    if (!p0 || !p1) continue;
    ctx.strokeStyle = '#d8c090'; ctx.lineWidth = Math.max(1.5, 0.03 * p0[2]); ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
  }
  for (const s of strikes) {                          // the warning ring where lightning will land
    const pts = [];
    for (let k = 0; k <= 24; k++) { const a = k / 24 * Math.PI * 2, q = project(s.x + Math.cos(a) * 2.4, s.y + Math.sin(a) * 2.4, s.z + 0.05); if (q) pts.push(q); }
    if (pts.length < 3) continue;
    ctx.strokeStyle = `rgba(255,240,120,${0.5 + 0.5 * Math.sin(s.t * 20)})`; ctx.lineWidth = 3; ctx.beginPath(); pts.forEach((q, k) => k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke();
  }
  if (lightningFlash > 0) { ctx.fillStyle = `rgba(255,255,230,${lightningFlash * 2})`; ctx.fillRect(0, 0, innerWidth, innerHeight); }
  if (snailPing > 0 && snail) { const q = project(snail.x, snail.y, snail.z + 0.6); if (q) { ctx.strokeStyle = '#ff5a4a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(q[0], q[1], 18, 0, 7); ctx.stroke(); } }
}

// items, environment hazards and allies' help
const playerTraps = [];
let snailPing = 0, pingTimer = 60, elfTimer = 0, goblinWarnAt = -99, boomDmg = 1, hookBonus = 0;
function useItemKeys(e) {
  if (game.state !== 'run') return;
  if (e.code === 'KeyT') {
    if (!inventory['trap kit']) { flashMsg('No trap kits (goblins trade them)'); return; }
    inventory['trap kit']--; const t = { type: 23, x: px, y: py, z: fz, heading: yaw, phase: 0, scale: 0.9, variant: 0, playerTrap: true }; playerTraps.push(t);
    flashMsg('Trap set: it will hold the snail for a while');
  }
  if (e.code === 'KeyC') {                         // smelt sand into glass at the hearth
    if (!hearthOn() || Math.hypot(px - HEARTH.x, py - HEARTH.y) > 5) { flashMsg('Smelt sand into glass at the town hearth'); return; }
    const made = [];
    const n = Math.floor((inventory.sand || 0) / 2); if (n) { inventory.sand -= n * 2; inventory.glass = (inventory.glass || 0) + n; made.push(`${n} glass`); }
    if (!inventory['fur coat'] && (inventory.fur || 0) >= 3) { inventory.fur -= 3; inventory['fur coat'] = 1; made.push('a fur coat (the cold can\'t reach you now)'); }
    flashMsg(made.length ? `Made ${made.join(' and ')}` : 'At the hearth: 2 sand makes glass, 3 fur makes a fur coat');
  }
}
addEventListener('keydown', useItemKeys);
function updateHazards(dt) {
  if (game.state !== 'run') return;
  const feetCell = Math.floor(py) * N + Math.floor(px);
  // lava shallows and the snail's burning trail in the volcanic zone
  if (zone === 'volcano' && fz - (bilerp(px, py)) < 0.3 && (bilerp(px, py) < WATER || trailCPU[feetCell])) hurtBy('burn', 0.25 * dt)();
  // the cold: frostbite creeps in at night on the ice
  // the cold: without a fur coat you freeze steadily (faster at night); icy water freezes you in seconds; fire thaws you
  if (zone === 'ice') {
    const inWater = swimming;
    if (warmHere()) injury.frost = Math.max(0, injury.frost - 0.06 * dt);
    else if (inWater) { injury.frost = Math.min(1, injury.frost + 0.25 * dt * (inventory['fur coat'] ? 0.7 : 1)); hurtFlash = Math.max(hurtFlash, 0.15); }
    else if (!inventory['fur coat']) hurtBy('frost', (skyState.day < 0.3 ? 0.024 : 0.012) * dt)();
    else if (skyState.day < 0.3) injury.frost = Math.min(1, injury.frost + 0.004 * dt);
    updateIce(dt);
  }
  // feathers let you glide: hold Space while falling
  if (inventory.feathers && keys.Space && vz < -3 && !grounded) vz = -3;
  // traps you set
  for (let i = playerTraps.length - 1; i >= 0; i--) { const t = playerTraps[i]; if (snail && Math.hypot(snail.x - t.x, snail.y - t.y) < 0.9) { snail.stun = 6; playerTraps.splice(i, 1); flashMsg('Your trap holds the snail'); stunSound(); } }
  // upgrades from dwarf trades
  if (inventory['boomerang upgrade']) { boomDmg = Math.min(3, boomDmg + inventory['boomerang upgrade']); inventory['boomerang upgrade'] = 0; flashMsg(`Boomerang sharpened: ${boomDmg} damage`); }
  if (allies.has('dwarf') && hookBonus === 0) { hookBonus = 20; boomDmg = Math.max(boomDmg, 2); }
  // allies
  const sd = snail ? Math.hypot(snail.x - px, snail.y - py) : 99;
  if (allies.has('harpy')) { pingTimer -= dt; if (pingTimer <= 0) { pingTimer = 60; snailPing = 3; } }
  snailPing = Math.max(0, snailPing - dt);
  if (allies.has('goblin') && sd < 18 && game.time - goblinWarnAt > 30) { goblinWarnAt = game.time; flashMsg('A goblin whispers: the snail is close'); }
  elfTimer = Math.max(0, elfTimer - dt);
  if (allies.has('elf') && hearthOn() && snail && Math.hypot(snail.x - HEARTH.x, snail.y - HEARTH.y) < 25 && elfTimer <= 0) { elfTimer = 30; snail.stun = 3; flashMsg('Elf archers pin the snail down'); }
}
const trailCPU = new Uint8Array(N * N);
// Thin ice: frozen water over deep water cracks under your weight and breaks into freezing open water.
let iceCreakAt = 0, lastIceFz = 0;
function warmHere() { return nearFire(px, py, fz + 1, 3); }
function crackIce(ix, iy, amt) {
  if (ix < 0 || iy < 0 || ix >= N || iy >= N) return;
  const i = iy * N + ix, depth = WATER - ground[i];
  if (depth < 1.5 || iceDmg[i] >= 255) return;      // thick ice near the shore holds
  const v = Math.min(255, iceDmg[i] + amt * (depth - 1.2) * 18);
  if (Math.floor(v) === iceDmg[i]) return;
  iceDmg[i] = v;
  if (GLR) { gl.bindTexture(gl.TEXTURE_2D, GLR.tex.tIce); gl.texSubImage2D(gl.TEXTURE_2D, 0, ix, iy, 1, 1, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([iceDmg[i]])); }
  if (iceDmg[i] >= 255) { iceBreakSound(); flashMsg('The ice gives way! Get out of the freezing water'); for (let k = 0; k < 20; k++) crumbs.push({ x: ix + Math.random(), y: iy + Math.random(), z: WATER, vx: (Math.random() - .5) * 3, vy: (Math.random() - .5) * 3, vz: 1 + Math.random() * 2, life: 1, col: '#dff0ff', s: .08 }); }
}
function updateIce(dt) {
  if (swimming || !grounded || fz > WATER + 0.2) { lastIceFz = fz; return; }
  const ix = Math.floor(px), iy = Math.floor(py);
  if (bilerp(px, py) >= WATER) return;
  const run = (keys.ShiftLeft || keys.ShiftRight) ? 1.6 : 1, landed = lastIceFz - fz > 0.4 ? 6 : 0;   // sprinting and jumping are hardest on it
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) crackIce(ix + dx, iy + dy, (dx || dy ? 0.4 : 1) * (dt * run + landed * 0.1));
  const i = iy * N + ix;
  if (iceDmg[i] > 120 && iceDmg[i] < 255 && game.time - iceCreakAt > 1.5) { iceCreakAt = game.time; creakSound(); if (iceDmg[i] > 180) flashMsg('The ice is cracking under you'); }
  lastIceFz = fz;
}
function iceBreakSound() { if (!AC) return; const now = AC.currentTime, n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); n.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 2500; f.Q.value = .7; g.gain.setValueAtTime(.5, now); g.gain.exponentialRampToValueAtTime(.001, now + .5); n.connect(f).connect(g).connect(AC.destination); n.start(now); n.stop(now + .3); }
function snailZoneSpeed() {                         // the environment's buff for the snail
  if (game.ritual) return Math.max(0.5, 1 - 0.06 * allies.size);   // your allies slow it during the ritual
  if (zone === 'ice') { const g = bilerp(snail.x, snail.y); return g < WATER + 0.3 ? 2.2 : 0.7; }   // slides on ice, wades through snow
  if (zone === 'desert' && snail.burrowed) return 1.5;
  return 1;
}
