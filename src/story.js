"use strict";
// Secret bosses, relics, the ritual and the ending.

// --- secret bosses and their relics ---------------------------------------------------------
// Five bosses guard five relics. Bring all five to the town hearth to attempt the ritual.
const relics = new Set();
const BOSSES = {
  volcano: { type: 19, scale: 3.2, hp: 45, name: 'the Dragon',          relic: "Dragon's Heartscale", site: () => zoneSites.peak },
  ice:     { type: 20, scale: 1.4, hp: 30, name: 'the Banshee',         relic: 'Frozen Veil',         site: () => zoneSites.ruin },
  desert:  { type: 11, scale: 1.5, hp: 35, name: 'the Pharaoh',         relic: 'Scarab Crown',        site: () => zoneSites.chamber },
  sky:     { type: 12, scale: 1.6, hp: 40, name: 'the Fallen Angel',    relic: 'Broken Halo',         site: () => zoneSites.keep },
  under:   { type: 22, scale: 1.7, hp: 55, name: 'the Corrupted Machine', relic: 'Sentient Core',     site: () => zoneSites.lair },
};
FIRE_WEAK.add(20);                                  // the banshee's ice burns
let boss = null, laser = 0;
function spawnBoss() {
  boss = null;
  const B = BOSSES[zone];
  if (!B || relics.has(zone)) return;
  const st = B.site();
  if (!st) return;
  const z0 = st.z !== undefined ? st.z : snailTerrain(st.x, st.y, -1e9);
  boss = { type: B.type, x: st.x, y: st.y, z: z0, heading: 0, phase: 0, scale: B.scale, hp: B.hp, maxHp: B.hp, hit: 0, fire: 0, cd: 2, cd2: 6, boss: true, home: { x: st.x, y: st.y, z: z0 }, variant: 0, awake: false };
  creatures.push(boss);
}
function bossDefeated(c) {
  const B = BOSSES[zone];
  relics.add(zone); boss = null;
  flashMsg(`You defeated ${B.name} and took the ${B.relic}. Relics: ${relics.size}/5${relics.size === 5 ? '. Return to the hearth.' : ''}`, 7);
}
function updateBoss(c, dt) {
  const B = BOSSES[zone], dP = Math.hypot(px - c.x, py - c.y), run = game.state === 'run';
  c.hit = Math.max(0, c.hit - dt); c.cd -= dt; c.cd2 -= dt;
  if (c.fire > 0) { c.fire -= dt; c.burnT = (c.burnT || 0) + dt; if (c.burnT > 1) { c.burnT = 0; c.hp -= 1; } }
  if (c.hp <= 0) { killCreature(c); return; }
  if (!c.awake && run && dP < 40) { c.awake = true; flashMsg(`${B.name[0].toUpperCase() + B.name.slice(1)} wakes`); }
  const h = c.home, face = () => { c.heading = Math.atan2(py - c.y, px - c.x); };
  c.phase += dt * 3;
  if (c.type === 19) {                               // dragon: circles the crater, breathes fire, swoops
    const a = T * 0.35;
    if (!c.awake) { c.x = h.x + Math.cos(a) * 14; c.y = h.y + Math.sin(a) * 14; c.z = h.z + 10; c.heading = a + Math.PI / 2; return; }
    if (c.swoop > 0) { c.swoop -= dt; const k = Math.min(1, dt * 2.5); c.x += (px - c.x) * k; c.y += (py - c.y) * k; c.z += (fz - c.z) * k; face();
      if (dP < 3 && c.cd <= 0) { hurtBy('arm', .3)(); hurtFlash = .7; c.cd = 2; } }
    else { c.x += ((h.x + Math.cos(a) * 16) - c.x) * dt; c.y += ((h.y + Math.sin(a) * 16) - c.y) * dt; c.z += ((h.z + 9) - c.z) * dt; face(); }
    if (c.cd2 <= 0) { c.cd2 = 12; c.swoop = 2.5; flashMsg('The dragon dives'); }
    if (c.cd <= 0 && dP < 22) {                       // fire breath: a cone of embers toward you
      c.cd = 5;
      for (let k = 0; k < 40; k++) { const t = k / 40; crumbs.push({ x: c.x + (px - c.x) * t + (Math.random() - .5) * 2 * t, y: c.y + (py - c.y) * t + (Math.random() - .5) * 2 * t, z: c.z + 2 + (fz + 1 - c.z - 2) * t, vx: 0, vy: 0, vz: 1, life: .6 + Math.random() * .4, col: Math.random() < .5 ? '#ff7a1a' : '#ffc040', s: .25 }); }
      if (lineOfSight(c.x, c.y, c.z + 2, px, py, pz)) { hurtBy('burn', .3)(); hurtFlash = .5; }
    }
  } else if (c.type === 20) {                        // banshee: drifts, vanishes and reappears, screams frost
    c.z = snailTerrain(c.x, c.y, c.z + 2) + .3; face();
    if (!c.awake) return;
    if (c.cd2 <= 0) { c.cd2 = 7; const a = Math.random() * 6.28, r = 8 + Math.random() * 4; c.x = px + Math.cos(a) * r; c.y = py + Math.sin(a) * r; teleportSound(5); }
    else { c.x += Math.cos(c.heading) * dt * 1.2; c.y += Math.sin(c.heading) * dt * 1.2; }
    if (c.cd <= 0 && dP < 16) { c.cd = 6; hurtBy('frost', .25)(); vz = 6; px += (px - c.x) / dP * 3; py += (py - c.y) / dP * 3; hurtFlash = .4; flashMsg('The banshee screams'); stunSound(); }
  } else if (c.type === 11) {                        // pharaoh: raises mummies, hurls curses
    c.z = h.z; face();
    if (!c.awake) return;
    if (dP > 3) { c.x += Math.cos(c.heading) * dt * 0.8; c.y += Math.sin(c.heading) * dt * 0.8; c.phase += dt * 2; }
    if (c.cd2 <= 0) { c.cd2 = 15; const col = colonies.find(k => k.kind === 'mummy' && Math.hypot(k.x - h.x, k.y - h.y) < 12); if (col && col.members.length < 6) { spawnBeast(col); spawnBeast(col); flashMsg('The Pharaoh raises the dead'); } }
    if (c.cd <= 0 && dP < 20) { c.cd = 3; const d3 = Math.hypot(px - c.x, py - c.y, fz + 1 - c.z - 1.6), v = 18;
      projectiles.push({ x: c.x, y: c.y, z: c.z + 1.6, vx: (px - c.x) / d3 * v, vy: (py - c.y) / d3 * v, vz: (fz + 1 - c.z - 1.6) / d3 * v + 1, life: 2.5, hurt: hurtBy('poison', .2) }); }
  } else if (c.type === 12) {                        // fallen angel: circles the floating keep, calls lightning
    const a = T * 0.4;
    c.x += ((h.x + Math.cos(a) * 10) - c.x) * dt; c.y += ((h.y + Math.sin(a) * 10) - c.y) * dt; c.z += ((h.z + 4 + Math.sin(T) * 1.5) - c.z) * dt; face();
    if (!c.awake) return;
    if (c.cd <= 0) { c.cd = 5; for (let k = 0; k < 3; k++) strikes.push({ x: px + (k ? (Math.random() - .5) * 8 : 0), y: py + (k ? (Math.random() - .5) * 8 : 0), z: fz, t: 1.4, hurt: hurtBy('burn', .3) }); }
  } else if (c.type === 22) {                        // machine: stalks you, stomps, fires its eye-laser
    c.z = snailTerrain(c.x, c.y, -1e9); face();
    if (!c.awake) return;
    if (dP > 6) { c.x += Math.cos(c.heading) * dt * 1.4; c.y += Math.sin(c.heading) * dt * 1.4; } c.phase += dt * 2;
    if (c.cd2 <= 0 && dP < 10) { c.cd2 = 6; if (grounded) { hurtBy('leg', .3)(); hurtFlash = .6; } flashMsg('The machine stomps: the ground shakes'); for (let k = 0; k < 30; k++) crumbs.push({ x: c.x + (Math.random() - .5) * 6, y: c.y + (Math.random() - .5) * 6, z: c.z + .2, vx: 0, vy: 0, vz: 3 + Math.random() * 3, life: .8, col: '#6a5f55', s: .12 }); }
    if (c.cd <= 0 && dP < 30 && lineOfSight(c.x, c.y, c.z + 5, px, py, pz)) { c.cd = 4; laser = 0.4; hurtBy('burn', .2)(); hurtFlash = .4; }
  }
  laser = Math.max(0, laser - dt);
}
function drawBossUI() {
  if (laser > 0 && boss) { const a = project(boss.x + Math.cos(boss.heading) * .7 * boss.scale, boss.y + Math.sin(boss.heading) * .7 * boss.scale, boss.z + 3.08 * boss.scale), b2 = [innerWidth / 2, innerHeight / 2]; if (a) { ctx.strokeStyle = 'rgba(255,40,60,0.9)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b2[0], b2[1] + 40); ctx.stroke(); } }
  if (!boss || !boss.awake || Math.hypot(px - boss.x, py - boss.y) > 70) return;
  const B = BOSSES[zone], w = Math.min(520, innerWidth * 0.5), x = innerWidth / 2 - w / 2, y = chh + 150;
  ctx.fillStyle = 'rgba(5,7,10,0.7)'; ctx.fillRect(x - 4, y - 22, w + 8, 36);
  ctx.fillStyle = '#5a1010'; ctx.fillRect(x, y, w, 10); ctx.fillStyle = '#e04040'; ctx.fillRect(x, y, w * Math.max(0, boss.hp / boss.maxHp), 10);
  ctx.font = FONT(); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#ffe2a8'; ctx.fillText(B.name[0].toUpperCase() + B.name.slice(1), innerWidth / 2, y - 19); ctx.textAlign = 'left';
}

// --- the ritual and the ending ----------------------------------------------------------------
// With all five relics, stand still at the hearth for three minutes while the snail comes for you.
// Moving costs you time. Your allies slow it, elf archers pin it, villagers in its path are lost.
const RITUAL_TIME = 180;
function startRitual() {
  if (relics.size < 5) { flashMsg(`The ritual needs all five relics (${relics.size}/5)`); return; }
  if (!hearthOn() || Math.hypot(px - HEARTH.x, py - HEARTH.y) > 4) { flashMsg('Begin the ritual at the town hearth'); return; }
  game.ritual = { t: 0 };
  // the snail is drawn in from the edge of town
  const a = Math.random() * Math.PI * 2; snail.x = HEARTH.x + Math.cos(a) * 45; snail.y = HEARTH.y + Math.sin(a) * 45; snail.z = snailTerrain(snail.x, snail.y, -1e9); snail.path = null; snail.stun = 0;
  if (allies.has('goblin')) for (let k = 0; k < 3; k++) { const b = a + (k - 1) * 0.3; playerTraps.push({ type: 23, x: HEARTH.x + Math.cos(b) * 12, y: HEARTH.y + Math.sin(b) * 12, z: BASE, heading: 0, phase: 0, scale: .9, variant: 0, playerTrap: true }); }
  flashMsg('The ritual begins. Stand completely still.', 5);
}
function updateRitual(dt) {
  const r = game.ritual; if (!r || game.state !== 'run') return;
  if (player.moving) { r.t = Math.max(0, r.t - dt * 3); if (!r.warned) { r.warned = true; flashMsg('You moved: the ritual slips. Stay still!'); } }
  else { r.t += dt; r.warned = false; }
  if (r.t >= RITUAL_TIME) endGame();
}
function endGame() {
  game.ritual = null; game.state = 'ended';
  snail.stun = 1e9;
  if (document.exitPointerLock) document.exitPointerLock();
}
function drawRitualUI() {
  const r = game.ritual;
  if (r) {
    const w = Math.min(560, innerWidth * 0.55), x = innerWidth / 2 - w / 2, y = innerHeight - chh * 3 - 140;
    ctx.fillStyle = 'rgba(5,7,10,0.7)'; ctx.fillRect(x - 4, y - 24, w + 8, 40);
    ctx.fillStyle = '#2a2040'; ctx.fillRect(x, y, w, 10); ctx.fillStyle = '#c8a0ff'; ctx.fillRect(x, y, w * r.t / RITUAL_TIME, 10);
    ctx.font = FONT(); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#e8d8ff';
    ctx.fillText(`The ritual: ${Math.ceil(RITUAL_TIME - r.t)} s of stillness remain`, innerWidth / 2, y - 21); ctx.textAlign = 'left';
  }
  if (relics.size && !r && game.state === 'run') {
    ctx.font = FONT(); ctx.textBaseline = 'top'; const t = `relics ${relics.size}/5${relics.size === 5 ? '  (X at the hearth: begin the ritual)' : ''}`, w = ctx.measureText(t).width;
    ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(innerWidth - w - 22, chh * 2 + 14, w + 14, chh + 6); ctx.fillStyle = '#c8a0ff'; ctx.textAlign = 'right'; ctx.fillText(t, innerWidth - 15, chh * 2 + 17); ctx.textAlign = 'left';
  }
  if (game.state === 'ended') {
    ctx.fillStyle = 'rgba(5,7,10,0.82)'; ctx.fillRect(0, 0, innerWidth, innerHeight);
    const names = villagers.map(v => v.name).slice(0, 8).join(', ');
    const lines = [['The curse of stillness is broken.', 42, '#ffffff'],
      ['For the first time in centuries you feel your heart slow. Behind you, the snail has stopped.', 22, '#e8d8ff'],
      [names ? `${names} gather around the hearth. You will grow old among them.` : 'You will grow old now, and rest.', 22, '#cfd6e0'],
      [`Day ${dayNumber()}  |  ${relics.size} relics  |  ${villagers.length} villagers  |  ${allies.size} allied species`, 20, '#ffcc66'],
      ['Thank you for playing.', 20, '#9fb4c8']];
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    lines.forEach(([t, sz, col], i) => { ctx.font = `600 ${sz}px -apple-system, "Helvetica Neue", sans-serif`; ctx.fillStyle = col; ctx.fillText(t, innerWidth / 2, innerHeight * 0.3 + i * 52); });
    ctx.textAlign = 'left';
  }
}
addEventListener('keydown', e => { if (e.code === 'KeyX' && game.state === 'run' && !game.ritual) startRitual(); });


let helpOpen = false;
addEventListener('keydown', e => { if (e.code === 'Slash' || e.code === 'F1') { helpOpen = !helpOpen; e.preventDefault(); } });
function drawHelp() {
  if (!helpOpen) return;
  panel(innerWidth / 2 - 260, innerHeight * 0.16, [
    ['Controls  (? to close)', '#ffcc66'],
    ['Mouse: look      WASD: move      Shift: sprint      Space: jump (hold to glide with feathers)'],
    ['Climb: face a wall or trunk and press Space. W/S up/down, A/D sideways, Space at the top pulls you over. Grip runs out.'],
    ['F: grappling hook (F or Space lets go)      Q: boomerang (stuns the snail; catches fire near glowstone or the hearth)'],
    ['Left / right click: break / place blocks      1-9 or wheel: choose block      B: block marker (full / outline / off)'],
    ['E: gather, or trade with whatever you look at      I: inventory and town      H: eat honey or herbs'],
    ['T: set a trap (goblin trap kits)      C: smelt sand into glass at the hearth      X: begin the ritual (all five relics, at the hearth)'],
    ['G: ASCII overlay      [ ]: render scale      P: power saver (30 fps, lower resolution)'],
    ['V: first / third person      O: photo mode (pauses; mouse orbits, wheel zooms, H hides the text)'],
    ['Swimming: Space swims up, Ctrl or Z dives'],
    ['Stand still to heal. Walk through a portal ring to travel between zones.', '#9fb4c8'],
  ], 520);
}
function startRun() {
  if (zone !== 'grass') travel('grass');
  px = C + 0.5; py = C + 45; surfaceAt(px, py, 99); fz = SG; vz = 0;
  spawnSnail(); clearTrail(); game.time = 0; game.state = 'run';
  for (const k in injury) injury[k] = 0; climb = null; stamina = STAMINA; faint = null; faintCooldown = 0; playerTraps.length = 0; projectiles.length = 0; strikes.length = 0; trailCPU.fill(0); hook = null; boom = null; pendingThrow = false; catchT = 0; lastCatchDirX = 0; lastCatchDirY = 0; throwT = 0; farTime = 0; snailStunReady = 0;
  if (swarm) { swarm.members.forEach(removeCreature); swarm = null; } nextSwarm = 150 + Math.random() * 110; gloom = 0;
  for (const col of colonies) col.alert = 0;
}
spawnSnail();
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === cv) { audioInit(); if (game.state === 'intro') game.state = 'run'; }
});
addEventListener('keydown', e => { if (e.code === 'KeyR' && game.state === 'dead') startRun(); });

// Proximity sound, made in the browser: a heartbeat thump that speeds up and grows louder as it nears,
// with a wet squelch when it's very close.
let AC = null, nextBeat = 0, noiseBuf = null;
function audioInit() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.3, AC.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch (e) { AC = null; }
}
function audioTick(dist) {
  if (!AC || game.state !== 'run') return;
  const vol = Math.max(0, 1 - dist / 15);   // only when it's close: you feel it, you don't read it
  const now = AC.currentTime;
  if (vol <= 0 || now < nextBeat) return;
  nextBeat = now + 0.35 + Math.min(1, dist / 15) * 1.1;
  const o = AC.createOscillator(), g = AC.createGain();
  o.frequency.setValueAtTime(72, now); o.frequency.exponentialRampToValueAtTime(42, now + 0.18);
  g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.55 * vol, now + 0.01); g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 0.3);
  if (dist < 12) {
    const n = AC.createBufferSource(), f = AC.createBiquadFilter(), ng = AC.createGain();
    n.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.setValueAtTime(1400, now); f.frequency.exponentialRampToValueAtTime(500, now + 0.2); f.Q.value = 3;
    ng.gain.setValueAtTime(0.0001, now + 0.12); ng.gain.linearRampToValueAtTime(0.25 * (1 - dist / 12), now + 0.16); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    n.connect(f).connect(ng).connect(AC.destination); n.start(now + 0.12); n.stop(now + 0.36);
  }
}
function teleportSound(dist) {                   // a low, wet swell from where it reappears
  if (!AC) return;
  const now = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(), v = 0.35 * Math.max(0.3, 1 - dist / 40);
  o.type = 'sine'; o.frequency.setValueAtTime(220, now); o.frequency.exponentialRampToValueAtTime(55, now + 1.2);
  g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(v, now + 0.25); g.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 1.5);
}
function stunSound() {
  if (!AC) return;
  const now = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(900, now); o.frequency.exponentialRampToValueAtTime(300, now + 0.3);
  g.gain.setValueAtTime(0.2, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 0.4);
}
function throwSound() {
  if (!AC) return;
  const now = AC.currentTime;
  if (noiseBuf) {
    const n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
    n.buffer = noiseBuf; f.type = 'bandpass'; f.Q.value = 2.4;
    f.frequency.setValueAtTime(450, now);
    f.frequency.exponentialRampToValueAtTime(2400, now + 0.08);
    f.frequency.exponentialRampToValueAtTime(500, now + 0.17);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    n.connect(f).connect(g).connect(AC.destination);
    n.start(now); n.stop(now + 0.19);
  }
  const o = AC.createOscillator(), og = AC.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(280, now); o.frequency.exponentialRampToValueAtTime(110, now + 0.15);
  og.gain.setValueAtTime(0.001, now); og.gain.linearRampToValueAtTime(0.20, now + 0.03); og.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
  o.connect(og).connect(AC.destination); o.start(now); o.stop(now + 0.17);
}
function catchSound() {
  if (!AC) return;
  const now = AC.currentTime;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(230, now); o.frequency.exponentialRampToValueAtTime(65, now + 0.07);
  g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(0.38, now + 0.006); g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 0.10);
  if (noiseBuf) {
    const n = AC.createBufferSource(), f = AC.createBiquadFilter(), ng = AC.createGain();
    n.buffer = noiseBuf; f.type = 'bandpass'; f.Q.value = 3.5;
    f.frequency.setValueAtTime(2500, now);
    ng.gain.setValueAtTime(0.25, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    n.connect(f).connect(ng).connect(AC.destination);
    n.start(now); n.stop(now + 0.035);
  }
}
let nextBoomFlutter = 0;
function boomAudioTick(dist, isReturning) {
  if (!AC) return;
  const now = AC.currentTime;
  if (now < nextBoomFlutter) return;
  nextBoomFlutter = now + 0.08;
  const vol = Math.max(0, 1 - dist / 24) * 0.12;
  if (vol <= 0.005) return;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle';
  const baseFreq = isReturning ? 190 : 135;
  o.frequency.setValueAtTime(baseFreq, now); o.frequency.exponentialRampToValueAtTime(baseFreq * 0.75, now + 0.065);
  g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(vol, now + 0.012); g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
  o.connect(g).connect(AC.destination); o.start(now); o.stop(now + 0.075);
}
const mmss = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function drawSnailUI(dist) {
  // compass arrow under the status line: points at the snail relative to where you face
  const rel = Math.atan2(snail.y - py, snail.x - px) - yaw, cx = innerWidth / 2, cy = chh + 46, near = false;   // direction only, never distance
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(rel); ctx.fillStyle = near ? '#ff5a4a' : '#ffcc66';
  ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(10, 8); ctx.lineTo(0, 2); ctx.lineTo(-10, 8); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = FONT(); ctx.textBaseline = 'top'; ctx.textAlign = 'center';
  const info = `${snail.stun > 0 ? 'snail stunned   ' : ''}survived ${mmss(game.time)}   best ${mmss(game.best)}`;
  const w = ctx.measureText(info).width;
  ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(cx - w / 2 - 8, cy + 36, w + 16, chh + 6);
  ctx.fillStyle = near ? '#ff8a7a' : '#f3f1ea'; ctx.fillText(info, cx, cy + 39);
  // intro and death screens
  const big = (lines) => {
    ctx.fillStyle = 'rgba(5,7,10,0.55)'; ctx.fillRect(0, innerHeight / 2 - 90, innerWidth, 180);
    lines.forEach(([txt, size, col], i) => { ctx.font = `600 ${size}px -apple-system, "Helvetica Neue", sans-serif`; ctx.fillStyle = col; ctx.fillText(txt, cx, innerHeight / 2 - 70 + i * 56); });
  };
  if (game.state === 'intro') big([['You are immortal.', 40, '#ffffff'], ['Except for the snail. If it touches you, you die.', 26, '#ffcc66'], ['Click to begin', 22, '#cfd6e0']]);
  if (game.state === 'dead') big([['The snail got you.', 40, '#ff8a7a'], [`You survived ${mmss(game.time)}  |  best ${mmss(game.best)}`, 26, '#ffffff'], ['Everything you built is gone. Press R to run again.', 22, '#cfd6e0']]);
  ctx.textAlign = 'left';
}
