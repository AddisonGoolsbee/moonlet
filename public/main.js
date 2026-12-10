// Keep models.js through state.js imported first and in this order: they make three.js objects, DOM nodes and listeners as they load.
import { R } from '../shared/world.js';
import './models.js';
import { hud } from './hud.js';
import './coach.js';
import './lobby.js';
import './audio.js';
import { state } from './state.js';
import { connect, send, reportFault } from './net.js';
import { runFrames } from './frames.js';
import { recovery } from './recovery.js';
import { clamp, nodeViews, avatars, roster, shots, critters, render } from './scene.js';
import { initSky, updateClouds, updateSky } from './sky.js';
import { initGhosts, updateNodes, fadeOccluders } from './planet.js';
import { initPlaces, places, updatePlaces } from './places.js';
import { initParticles, initEffects, updateRings, updateAilments, updateLevelFx, updateMotes, updateParticles, updateBars } from './effects.js';
import { initSound } from './sound.js';
import { initShots, initAim, dropStaleVolleys, updateShots, updateAim } from './shots.js';
import { initCritters, updateCritters, updateTelegraphs } from './critters.js';
import { initShip, initBlackhole, boss, ship, updateGiant, updateBlackhole, updateMeteors, updateShip, updateMoon, updatePotato, updateLava } from './events.js';
import { initTour, tour, updateTour, updateVisitors, updateCamera } from './camera.js';
import { updateQuake } from './quake.js';
import { initGuides, updatePips, updateHud } from './ui.js';
import { initInput, keys, updateTouch } from './input.js';
import { updateAvatars } from './players.js';
import { initGrapple, me, updateMe, updateZips, sendPosition } from './motion.js';

const LAG_MS = 700, LAG_TOLD_MS = 10000;
let lagToldAt = -Infinity;

// Creation order sets three.js ids, which break draw order ties, so these keep the order the client has always built its scene in.
initSky();
initGhosts();
initPlaces();
initParticles();
initSound();
initShots();
initCritters();
initEffects();
initShip();
initTour();
initGuides();
initBlackhole();
initAim();
connect();
hud.setPlaying(false);
hud.showStart();
initInput();
initGrapple();

let last = performance.now();
document.addEventListener('visibilitychange', () => { last = performance.now(); });
const canvas = document.getElementById('game');
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  reportFault('graphics-lost');
  recovery('graphics', 'Waiting for graphics to recover.');
});
canvas.addEventListener('webglcontextrestored', () => {
  recovery('graphics', null);
  reportFault('graphics-restored');
});
function tick(now) {
  if (me.playing && !document.hidden && now - last > 1500) reportFault('frame-gap', null, now - last);
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  if (!state.world) {
    updateClouds(dt, now);
    updateCamera(dt);
    updateSky(dt);
    render();
    return;
  }
  if (me.playing && now - state.snapAt > LAG_MS && now - lagToldAt > LAG_TOLD_MS) {
    lagToldAt = now;
    hud.toast('Slow connection');
  }
  if (me.playing) updateMe(dt, now);
  updateAvatars(dt);
  updateGiant();
  updateBlackhole(dt, now);
  updateNodes(dt);
  updateCritters(dt);
  updateTelegraphs();
  dropStaleVolleys(now);
  updateShots();
  updateMeteors();
  updateQuake();
  updatePlaces(now);
  updatePips(now);
  updateTouch(dt);
  updateClouds(dt, now);
  updateRings(dt);
  updateAilments(dt, performance.now());
  updateZips(now);
  updateShip(dt, now);
  updateTour(dt, now);
  updateVisitors(dt, now);
  updateHud(now);
  updateMoon(dt, now);
  updateLava();
  updateLevelFx(dt);
  updateMotes(dt);
  updateParticles(dt);
  updateCamera(dt);
  fadeOccluders(dt);
  updatePotato(dt, now);
  updateBars();
  updateAim();
  updateSky(dt);
  sendPosition(now);
  render();
}
runFrames(tick, (error) => reportFault('frame-error', error), (paused) => recovery('frame', paused ? 'Trying to restore the game.' : null));

window.__moonlet = { me, avatars, nodeViews, roster, shots, critters, boss, ship, keys, tour, places, tick, send, get R() { return R; } };
