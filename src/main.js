"use strict";
// Frame loop and boot.

let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = Math.max(last, now); T += dt;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  if (photo) {                                      // photo mode: the world holds still while you orbit
    if (useGL) { adaptRS(dt); renderGL(); }
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (!photo.hideHud) { ctx.font = FONT(); ctx.textBaseline = 'top'; ctx.textAlign = 'center'; const t = 'PHOTO MODE   mouse: orbit   wheel: zoom   H: hide this   O: exit';
      const w = ctx.measureText(t).width; ctx.fillStyle = 'rgba(5,7,10,0.6)'; ctx.fillRect(innerWidth / 2 - w / 2 - 10, 12, w + 20, chh + 8); ctx.fillStyle = '#ffe2a8'; ctx.fillText(t, innerWidth / 2, 16); ctx.textAlign = 'left'; }
    requestAnimationFrame(frame); return;
  }
  updateSkyClock(dt);
  updateViewAnims(dt);
  if (game.state === 'run') checkPortals(dt);
  if (game.state !== 'dead') update(dt);
  if (game.state === 'run') {
    game.time += dt; updateSnail(dt); updateInjuries(dt); updateBoomerang(dt); updateCreatures(dt); updateBuzz(); updateSettlement(dt);
    updateProjectiles(dt); updateHazards(dt); updateRitual(dt); updateSkyZone(dt);
    updateTeleport(dt, Math.hypot(px - snail.x, py - snail.y));
    msgT = Math.max(0, msgT - dt);
    if (snailTouches()) {
      game.state = 'dead'; clearBuilds(); game.ritual = null;
      if (game.time > game.best) { game.best = game.time; try { localStorage.setItem('asciiGate.best', String(game.best)); } catch (e) {} }
      if (document.exitPointerLock) document.exitPointerLock();
    }
  }
  const sdist = Math.hypot(px - snail.x, py - snail.y);
  audioTick(sdist); crunchTick(sdist); updateCrumbs(dt);
  if (useGL) { pickTarget(); adaptRS(dt); if (!powerSave || (psFrame++ & 1) === 0) renderGL(); } else present(dt);
  const mode = useGL ? `gpu ${Math.round(RS * 100)}%${autoRS ? ' auto' : ''} glyphs ${['off', 'subtle', 'strong'][glyphMode]}`
             : refining ? `idle ${level}x ${samples}/${MAX_SAMPLES}` : `moving ${level}x${glError ? ' (no webgl2)' : ''}`;
  hud(` ASCII GATE  ${fps.toFixed(0)}fps  x${px.toFixed(1)} y${py.toFixed(1)} z${fz.toFixed(1)}  on: ${standOn}  [${mode}]${useGL ? `  block: ${blockSel} ${BLOCKS[blockSel]}` : ''} `, 0, 235, 235, 235);
  hud(` click: look | WASD move | Space jump | F hook | Q boomerang | E use | I bag | ? all controls `, rows - 1, 170, 170, 170);
  if (useGL) { ctx.clearRect(0, 0, innerWidth, innerHeight); drawHud(); drawHotbar(); } else draw();
  drawCrumbs();
  drawProjectiles(); drawCoreUI(); drawSettlementUI(); drawBossUI(); drawRitualUI(); drawHelp();
  drawSnailUI(sdist);
  window.__ready = true;                            // tools/capture waits on this before shooting
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
