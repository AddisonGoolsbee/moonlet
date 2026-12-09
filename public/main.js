import * as THREE from 'three';
import {
  R, PLACE_SCALE, LEVEL_CAP, EVENTS, BASE_STATS, PLACES, ABILITY, GRAVITY,
  SWIM, MAX_ELEVATION, JUMP_COOLDOWN, ASCEND, sizeOf, paceOf,
  JUMP_GRAVITY, FIRE_CEILING, NODE_PAD, WARP, arc, arcY, arcV, diveY, noSlows, slowShare, slowPace, diveScale,
} from '../shared/world.js';
import { ROOM_CODE } from '../shared/rooms.js';
import { Avatar } from './models.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { lobby } from './lobby.js';
import { audio as sound } from './audio.js';
import { state } from './state.js';
import { handlers } from './net.js';
import {
  scene, Y_AXIS, anyTangent, tmpB, tmpD, tmpQ, tmpC, tmpA, tangentize, ground, smooth, camera, clamp, nodeViews, tmpQ2, tmpColor, serverNow, avatars, roster, shots,
  critters, screenPoint, eventOn, orient, timed, roomCode, canvas, coarse, render,
} from './scene.js';
import { initSky, sky, updateClouds, updateSky } from './sky.js';
import { initGhosts, propMaterial, updateNodes, fadeOccluders } from './planet.js';
import { initPlaces, placeGeos, places, veil, eruptGeyser, updatePlaces } from './places.js';
import { initParticles, burst, ringEffect, initEffects, ringGeo, surgeBurst, drift, updateRings, updateAilments, updateLevelFx, updateMotes, updateParticles, updateBars } from './effects.js';
import { initSound, play, sfx } from './sound.js';
import { initShots, initAim, lobTilt, predictVolley, hopOf, JUMP_SHOW, dropStaleVolleys, updateShots, updateAim } from './shots.js';
import { initCritters, updateCritters, updateTelegraphs } from './critters.js';
import {
  initShip, initBlackhole, boss, potato, ship, hole, holeStrength, hill, giantMark, meteors, updateGiant, updateBlackhole, updateMeteors, updateShip, updateMoon, updatePotato,
} from './events.js';

const SWIM_DEPTH = -1;

initSky();

const LAG_MS = 700, LAG_TOLD_MS = 10000;
let lagToldAt = -Infinity;

initGhosts();

initPlaces();

initParticles();

initSound();

const AUTO_KEY = 'moonlet.auto';
export const me = {
  id: 0,
  playing: false,
  dead: false,
  p: new THREE.Vector3(0, 1, 0),
  f: new THREE.Vector3(0, 0, 1),
  c: new THREE.Vector3(0, 0, 1),
  y: 0,
  vy: 0,
  air: null,
  intent: 0,
  pitch: 0.5,
  dist: 20,
  camDist: 20,
  moving: false,
  level: 1,
  hp: 100,
  maxHp: 100,
  stats: { ...BASE_STATS },
  volley: 0,
  cls: 'sprout',
  offer: null,
  evo: null,
  lastFire: 0,
  heat: 0,
  shake: 0,
  abilityAt: 0,
  dashUntil: 0,
  warpAt: 0,
  auto: localStorage.getItem(AUTO_KEY) === 'on',
  healing: false,
  ascend: false,
  charge: 0,
  slows: noSlows(),
  push: null,
  zip: null,
  landAt: 0,
  hurtAt: 0,
  flow: 0,
  glideHeld: false,
  glideSent: false,
  wet: false,
  base: 0,
  pace: 1,
  warp: 0,
  warpT: 0,
  warpTo: null,
  toldHole: false,
  toldSprings: false,
  soakAt: 0,
  swimming: false,
  diving: false,
  diveUntil: 0,
  diveAt: 0,
  pilot: false,
  toldSwim: false,
  score: 0,
};
export const rank = { place: 0, above: 0, passed: null };

export const nearness = (dir) => (me.playing ? clamp(1 - (eye.distanceTo(dir) * R) / 30, 0, 1) : tour.on ? 0.7 * clamp(1 - (tour.p.distanceTo(dir) * R) / 45, 0, 1) : 0);

export function addAvatar(info) {
  const av = new Avatar({ hue: info.hue, name: info.name, tint: tmpColor.setHSL(info.hue / 360, 0.85, 0.6) });
  av.setClass(info.cls);
  av.setCrown(info.id === state.leaderId);
  scene.add(av.group);
  const a = { id: info.id, av, p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), tp: new THREE.Vector3(0, 1, 0), tf: new THREE.Vector3(0, 0, 1), y: 0, ty: 0, mv: 0, recoil: 0, hp: info.maxHp, dead: false, prot: false, fresh: true, size: 1, shown: 1, cls: info.cls, level: info.level };
  if (info.id === me.id) av.setNameVisible(false);
  avatars.set(info.id, a);
  return a;
}

export function dropAvatar(id) {
  const a = avatars.get(id);
  if (!a) return;
  scene.remove(a.av.group);
  a.av.dispose();
  avatars.delete(id);
}

initShots();

let fireSeq = 0;

initCritters();

initEffects();

initShip();

const TOUR = { altitude: 15, scale: 1.5, speed: 11, maxSpeed: 22, accel: 8, turn: 0.7, reach: 24, dist: 15, pitch: 0.4, entry: 2.5 };
export const tour = {
  on: false, id: 0, mesh: null, sentAt: 0, blend: 0, speed: 0, steer: 0, yaw: 0, pitch: 0, dist: 0, drag: null,
  p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), view: new THREE.Vector3(0, 0, 1),
  from: new THREE.Vector3(), cam: new THREE.Vector3(), look: new THREE.Vector3(), aim: new THREE.Vector3(),
};
const visitors = new Map();
const beamGeo = new THREE.ConeGeometry(2.6, 9, 20, 1, true);
const beamMaterial = new THREE.MeshBasicMaterial({ color: '#c9b6ff', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });

export function saucer(beamed) {
  const mesh = new THREE.Mesh(placeGeos.tour, propMaterial);
  if (beamed) {
    const beam = new THREE.Mesh(beamGeo, beamMaterial);
    beam.position.y = -beamGeo.parameters.height / 2;
    beam.rotation.x = Math.PI;
    mesh.add(beam);
  }
  mesh.scale.setScalar(TOUR.scale);
  scene.add(mesh);
  return mesh;
}

function placeSaucer(mesh, p, now, phase) {
  mesh.position.copy(p).multiplyScalar(R + TOUR.altitude + Math.sin(now / 420 + phase) * 0.6);
  orient(mesh, p, anyTangent(p, tmpB));
  mesh.rotateY(now / 700 + phase);
}

export function applyVisitors(rows) {
  for (const v of visitors.values()) v.seen = false;
  for (const [id, x, y, z] of rows) {
    if (id === tour.id) continue;
    let v = visitors.get(id);
    if (!v) {
      v = { mesh: saucer(true), p: new THREE.Vector3(x, y, z), tp: new THREE.Vector3() };
      visitors.set(id, v);
    }
    v.tp.set(x, y, z);
    v.seen = true;
  }
  for (const [id, v] of visitors) {
    if (v.seen) continue;
    scene.remove(v.mesh);
    visitors.delete(id);
  }
}

function updateVisitors(dt, now) {
  const k = 1 - Math.exp(-8 * dt);
  for (const [id, v] of visitors) {
    v.p.lerp(v.tp, k).normalize();
    placeSaucer(v.mesh, v.p, now, id);
  }
}

function startTour() {
  if (!state.world || me.playing || tour.on) return;
  sound.unlock();
  tour.on = true;
  tour.blend = 0;
  tour.speed = TOUR.speed;
  tour.steer = 0;
  tour.yaw = 0;
  tour.pitch = TOUR.pitch;
  tour.dist = TOUR.dist;
  tour.from.copy(camera.position);
  tour.p.copy(camera.position).normalize();
  anyTangent(tour.p, tour.f);
  tour.view.copy(tour.f);
  hud.hideStart();
  hud.setTouring(true);
}

function leaveTour() {
  if (!tour.on) return;
  tour.on = false;
  tour.drag = null;
  send({ t: 'tour' });
  attract = Math.atan2(tour.p.z, tour.p.x);
  hud.setTouring(false);
  hud.showStart();
}

function updateTour(dt, now) {
  tour.mesh.visible = tour.on;
  if (!tour.on) return;
  const held = (...codes) => (codes.some((c) => keys.has(c)) ? 1 : 0);
  tour.steer += (held('KeyA', 'ArrowLeft') - held('KeyD', 'ArrowRight') - tour.steer) * Math.min(1, dt * 4);
  tour.speed = clamp(tour.speed + (held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown')) * TOUR.accel * dt, 0, TOUR.maxSpeed);
  const turn = tour.steer * TOUR.turn * dt;
  tmpD.crossVectors(tour.p, tour.f);
  tour.f.multiplyScalar(Math.cos(turn)).addScaledVector(tmpD, Math.sin(turn));
  tour.p.addScaledVector(tour.f, (tour.speed * dt) / R).normalize();
  tangentize(tour.f, tour.p);
  tangentize(tour.view.lerp(tour.f, 1 - Math.exp(-3 * dt)), tour.p);
  placeSaucer(tour.mesh, tour.p, now, 0);
  if (now - tour.sentAt < 100) return;
  tour.sentAt = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'tour', d: [r(tour.p.x), r(tour.p.y), r(tour.p.z)] });
}

function tourCamera(dt) {
  tour.blend = Math.min(1, tour.blend + dt / TOUR.entry);
  const ease = smooth(0, 1, tour.blend);
  tmpD.crossVectors(tour.p, tour.view);
  tour.aim.copy(tour.view).multiplyScalar(Math.cos(tour.yaw)).addScaledVector(tmpD, Math.sin(tour.yaw));
  tour.cam.copy(tour.mesh.position).addScaledVector(tour.aim, -Math.cos(tour.pitch) * tour.dist).addScaledVector(tour.p, Math.sin(tour.pitch) * tour.dist);
  tmpA.copy(tour.p).addScaledVector(tour.aim, TOUR.reach / R).normalize();
  tour.look.copy(tmpA).multiplyScalar(R);
  camera.position.lerpVectors(tour.from, tour.cam, ease);
  camera.up.lerpVectors(Y_AXIS, tour.p, ease).normalize();
  camera.lookAt(tmpA.copy(tour.look).multiplyScalar(ease));
}

const guides = {};

const compass = document.getElementById('compass');
let compassHalf = 0;
const measureCompass = () => { compassHalf = (Math.min(300, compass.parentElement.clientWidth) - 22) / 2; };
window.addEventListener('resize', measureCompass);
measureCompass();

function makeGuide(kind, color, glyph) {
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  pillar.visible = false;
  scene.add(pillar);
  const mark = document.createElement('i');
  mark.className = 'compass__mark';
  mark.textContent = glyph;
  mark.style.background = color;
  compass.appendChild(mark);
  guides[kind] = { pillar, mark };
}
makeGuide('crown', '#ffd84a', '♛');
makeGuide('boss', '#ff7a6a', '☾');
makeGuide('ship', '#fff1d0', '▲');
makeGuide('gold', '#ffe066', '★');
makeGuide('hill', '#6dff9a', '▲');
makeGuide('blackhole', '#a26bff', '◉');
makeGuide('giant', '#ff4d6d', '◆');
makeGuide('prey', '#ff5a4f', '◎');

export function guide(kind, dir, show) {
  const g = guides[kind], on = show && me.playing && !me.dead;
  g.pillar.visible = show;
  g.mark.style.visibility = on ? 'visible' : 'hidden';
  if (show) {
    g.pillar.position.copy(dir).multiplyScalar(R + ground(dir) + 36);
    g.pillar.quaternion.setFromUnitVectors(Y_AXIS, dir);
  }
  if (!on) return;
  tmpA.copy(dir).sub(me.p);
  const near = tmpA.length() * R < 9;
  tangentize(tmpA, me.p);
  tmpB.crossVectors(me.c, me.p);
  const angle = near ? 0 : Math.atan2(tmpA.dot(tmpB), tmpA.dot(me.c));
  g.mark.style.transform = `translateX(${(clamp(angle / 2.4, -1, 1) * compassHalf).toFixed(1)}px) scale(${near ? 1.25 : 1})`;
  g.mark.style.opacity = Math.abs(angle) > 2.4 ? 0.5 : 1;
}

const beam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
  new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
);
beam.visible = false;
scene.add(beam);

initBlackhole();

initAim();

const hitFrom = { dir: new THREE.Vector3(), until: 0 };

export function markAttacker(by) {
  const attacker = by > 0 ? avatars.get(by) : null;
  if (attacker) {
    hitFrom.dir.copy(attacker.p);
  } else if (by === -1) {
    let best = Infinity;
    for (const c of critters.values()) {
      const d = me.p.distanceToSquared(c.p);
      if (!c.owner && d < best) {
        best = d;
        hitFrom.dir.copy(c.p);
      }
    }
    if (best === Infinity) return;
  } else {
    return;
  }
  hitFrom.until = performance.now() + 1300;
}

function updateHitMarker(now) {
  if (now > hitFrom.until || !me.playing || me.dead) {
    hud.setPointer('swarm', 0, 0, 0, false);
    return;
  }
  tmpA.copy(hitFrom.dir).sub(me.p);
  tangentize(tmpA, me.p);
  tmpB.crossVectors(me.c, me.p);
  const angle = Math.atan2(tmpA.dot(tmpB), tmpA.dot(me.c));
  hud.setPointer('swarm', window.innerWidth / 2 + Math.sin(angle) * 120, window.innerHeight / 2 - Math.cos(angle) * 120, (angle * 180) / Math.PI, true);
}

function pick(i) {
  const open = me.evo || me.offer;
  if (!me.playing || !open || i >= open.length || !hud.cardsReady()) return;
  send({ t: 'pick', i });
  play(me.evo ? 'evolve' : 'cardPick');
}

const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${roomCode ? `?room=${encodeURIComponent(roomCode)}` : ''}`);
export const send = (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
hud.setStatus('Connecting…');
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  handlers[m.t](m);
};
ws.onclose = () => {
  me.playing = false;
  tour.on = false;
  hud.setTouring(false);
  stopKillcam();
  document.exitPointerLock();
  hud.setPlaying(false);
  hud.hideDeath();
  hud.hideCards();
  hud.showStart();
  if (roomCode && !ROOM_CODE.test(roomCode)) return lobby.gone();
  hud.setStatus('Lost the server. Reconnecting…');
  const check = () => fetch(roomCode ? `/api/rooms/${roomCode}` : '/', { cache: 'no-store' }).then((r) => {
    if (r.ok) location.reload();
    else if (roomCode && r.status === 404) {
      clearInterval(poll);
      lobby.gone();
    }
  }, () => {});
  const poll = setInterval(check, 2000);
  if (roomCode) check();
};

hud.setPlaying(false);
hud.showStart();
export function capturePointer() {
  if (touch.on || !me.playing || me.dead || document.pointerLockElement === canvas) return;
  const lock = canvas.requestPointerLock();
  if (lock) lock.catch(() => {});
}

for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => sound.unlock());
hud.onPlay((name) => {
  if (touch.on && document.fullscreenEnabled && !document.fullscreenElement) {
    document.documentElement.requestFullscreen().then(() => screen.orientation.lock('landscape')).catch(() => {});
  }
  if (me.playing) return;
  state.fullNote = '';
  send({ t: 'join', name });
});
hud.onTour(startTour);
hud.onLeaveTour(leaveTour);
hud.onPick(pick);
hud.onRespawn(() => send({ t: 'respawn' }));
hud.onHome(() => {
  if (!me.playing || !me.dead) return;
  send({ t: 'leave' });
  stopKillcam();
  me.playing = false;
  me.dead = false;
  me.id = 0;
  hud.setPlaying(false);
  hud.hideDeath();
  hud.showStart();
});

const keys = new Set();
let mouseFire = false, yawDelta = 0;
const PICK_KEYS = { Digit1: 0, Digit2: 1, Digit3: 2 };
window.addEventListener('keydown', (e) => {
  if (tour.on) {
    if (e.code === 'Escape') return leaveTour();
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
    return;
  }
  if (e.target.tagName === 'INPUT' || !me.playing) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  press(e.code, e.repeat);
});

function press(code, repeat) {
  const e = { code, repeat };
  if (!e.repeat && e.code in PICK_KEYS) pick(PICK_KEYS[e.code]);
  if (!e.repeat && (e.code === 'ShiftLeft' || e.code === 'ShiftRight')) ability(performance.now());
  if (!e.repeat && e.code === 'Space' && me.stats.pound && me.air && me.y > 0.6 && !me.pounding && !me.pilot) {
    takeOff(-ABILITY.pound.slam, me.air.k || JUMP_GRAVITY, performance.now(), me.y);
    me.intent |= 4;
    me.pounding = true;
    play('jump', 0.8);
  }
  if (!e.repeat && e.code === 'KeyG' && me.ascend) send({ t: 'ascend' });
  if (!e.repeat && e.code === 'KeyE') {
    me.auto = !me.auto;
    localStorage.setItem(AUTO_KEY, me.auto ? 'on' : 'off');
    hud.toast(me.auto ? 'Auto fire on' : 'Auto fire off');
    coach.did('shoot');
    coach.heard('auto');
  }
  keys.add(e.code);
}

export const touch = { on: coarse, move: null, look: null, x: 0, z: 0, turn: 0, tilt: 0 };
const touchEl = document.getElementById('touch'), moveStick = document.getElementById('stick-move'), aimStick = document.getElementById('stick-aim');
const jumpBtn = document.getElementById('touch-jump'), abilityBtn = document.getElementById('touch-ability');
const STICK_REACH = 55, TURN_RATE = 3.2, TILT_RATE = 1.6;

function stickRead(t, origin, el) {
  let dx = t.clientX - origin.x, dy = t.clientY - origin.y;
  const len = Math.hypot(dx, dy);
  if (len > STICK_REACH) {
    dx *= STICK_REACH / len;
    dy *= STICK_REACH / len;
  }
  el.firstElementChild.style.transform = `translate(${dx}px, ${dy}px)`;
  return len > STICK_REACH * 0.15 ? [dx / STICK_REACH, dy / STICK_REACH] : [0, 0];
}

function stickRelease(el) {
  el.firstElementChild.style.transform = '';
  el.classList.remove('is-on');
}

function touchMode() {
  if (touch.on) return;
  touch.on = true;
  document.body.classList.add('is-touch');
}

canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  touchMode();
  if (!me.playing || me.dead) return;
  for (const t of e.changedTouches) {
    if (t.clientX < innerWidth / 2 && !touch.move) {
      touch.move = { id: t.identifier, x: t.clientX, y: t.clientY };
      moveStick.classList.add('is-on');
    } else if (t.clientX >= innerWidth / 2 && !touch.look) {
      touch.look = { id: t.identifier, x: t.clientX, y: t.clientY };
      aimStick.classList.add('is-on');
      mouseFire = true;
    }
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (touch.move && t.identifier === touch.move.id) {
      const [x, y] = stickRead(t, touch.move, moveStick);
      touch.x = x;
      touch.z = -y;
    } else if (touch.look && t.identifier === touch.look.id) {
      const [x, y] = stickRead(t, touch.look, aimStick);
      touch.turn = Math.sign(x) * x * x;
      touch.tilt = y;
    }
  }
}, { passive: false });

function touchEnd(e) {
  for (const t of e.changedTouches) {
    if (touch.move && t.identifier === touch.move.id) {
      touch.move = null;
      touch.x = touch.z = 0;
      stickRelease(moveStick);
    } else if (touch.look && t.identifier === touch.look.id) {
      touch.look = null;
      touch.turn = touch.tilt = 0;
      stickRelease(aimStick);
      mouseFire = false;
    }
  }
}
canvas.addEventListener('touchend', touchEnd);
canvas.addEventListener('touchcancel', touchEnd);

function holdButton(btn, down, up) {
  btn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    btn.classList.add('is-down');
    down();
  }, { passive: false });
  const release = (e) => {
    e.preventDefault();
    btn.classList.remove('is-down');
    up();
  };
  btn.addEventListener('touchend', release);
  btn.addEventListener('touchcancel', release);
}
holdButton(jumpBtn, () => press('Space', false), () => keys.delete('Space'));
holdButton(abilityBtn, () => ability(performance.now()), () => {});
document.getElementById('prompt').addEventListener('click', () => {
  const key = document.getElementById('prompt-key').textContent;
  if (key === 'G' && me.ascend) send({ t: 'ascend' });
  else if (key === 'Space') {
    press('Space', false);
    setTimeout(() => keys.delete('Space'), 150);
  }
});
document.addEventListener('gesturestart', (e) => e.preventDefault());

function updateTouch(dt) {
  const show = touch.on && me.playing && !me.dead;
  touchEl.style.display = show ? '' : 'none';
  if (!show) return;
  yawDelta -= touch.turn * TURN_RATE * dt;
  me.pitch = clamp(me.pitch + touch.tilt * TILT_RATE * dt, 0.08, 1.25);
  const { label } = abilityState(performance.now());
  abilityBtn.hidden = label === null;
  if (label !== null && abilityBtn.textContent !== label) abilityBtn.textContent = label;
  const jump = me.swimming ? 'Dive' : me.stats.pound && me.y > 0.6 ? 'Slam' : 'Jump';
  if (jumpBtn.textContent !== jump) jumpBtn.textContent = jump;
}
window.addEventListener('keyup', (e) => keys.delete(e.code));
function releaseInput() {
  keys.clear();
  mouseFire = false;
  touch.move = touch.look = null;
  touch.x = touch.z = touch.turn = touch.tilt = 0;
  stickRelease(moveStick);
  stickRelease(aimStick);
}
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseInput();
});
canvas.addEventListener('mousedown', (e) => {
  if (!me.playing) return;
  if (document.pointerLockElement !== canvas) {
    capturePointer();
    return;
  }
  if (e.button === 0) mouseFire = true;
  if (e.button === 2) ability(performance.now());
});
window.addEventListener('mouseup', () => { mouseFire = false; });
window.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  yawDelta -= e.movementX * 0.0026;
  me.pitch = clamp(me.pitch + e.movementY * 0.002, 0.08, 1.25);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (tour.on) tour.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
window.addEventListener('pointermove', (e) => {
  if (!tour.drag || tour.drag.id !== e.pointerId) return;
  tour.yaw -= (e.clientX - tour.drag.x) * 0.005;
  tour.pitch = clamp(tour.pitch + (e.clientY - tour.drag.y) * 0.004, -0.15, 1.35);
  tour.drag.x = e.clientX;
  tour.drag.y = e.clientY;
});
const endDrag = (e) => {
  if (tour.drag?.id === e.pointerId) tour.drag = null;
};
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  if (!tour.on) return;
  e.preventDefault();
  tour.dist = clamp(tour.dist * Math.exp(e.deltaY * 0.001), 7, 45);
}, { passive: false });

const moveDir = new THREE.Vector3(), rightDir = new THREE.Vector3(), nextP = new THREE.Vector3(), pullDir = new THREE.Vector3();

function stepTo(dir, ang) {
  nextP.copy(me.p).multiplyScalar(Math.cos(ang)).addScaledVector(dir, Math.sin(ang)).normalize();
  for (const v of nodeViews) {
    if (v.hp <= 0) continue;
    const rad = (v.type.radius * v.scale + NODE_PAD) / R;
    tmpA.copy(nextP).sub(v.dir);
    const len = tmpA.length();
    if (len < rad && len > 1e-7) nextP.copy(v.dir).addScaledVector(tmpA, rad / len).normalize();
  }
  me.p.copy(nextP);
}

const inPlace = (dir, radius) => me.p.distanceTo(dir) * R < radius;
const inSprings = () => !me.air && inPlace(places.springs, PLACES.springs.radius * PLACE_SCALE);

export const banner = (title, subtitle, kind) => {
  if (me.playing) hud.banner(title, subtitle, kind);
};
export const moonPilot = () => me.pilot && boss.pilot === me.id;
const adrenaline = () => me.stats.adrenaline && me.hp < ABILITY.adrenaline.below * me.maxHp;
export const reign = { id: 0, stage: 0, mine: false, resting: false };

const zips = new Map();
const ROPE_FADE_MS = 450;
const hookGeo = new THREE.ConeGeometry(0.22, 0.6, 6).rotateX(Math.PI);
const hookMark = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#8fe9ff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
hookMark.visible = false;
scene.add(hookMark);
const grappleAim = new THREE.Vector3();

function grappleTarget(out) {
  const a = (ABILITY.grapple.range * Math.cos(clamp((me.pitch - 0.25) * 1.5, 0, MAX_ELEVATION))) / R;
  out.copy(me.p).multiplyScalar(Math.cos(a)).addScaledVector(me.c, Math.sin(a)).normalize();
  return state.world.height(out.x, out.y, out.z) >= SWIM.depth + state.sea;
}

function startZip(to, now) {
  me.zip = { from: me.p.clone(), to: to.clone(), at: now, ms: ABILITY.grapple.time * 1000 };
  me.push = null;
  me.air = null;
  me.vy = 0;
  if (me.diving) Object.assign(me, { diving: false, diveAt: now + SWIM.diveCooldown * 1000 });
  setZip(me.id, to.clone(), now, me.zip.ms);
}

export function setZip(id, to, at, ms) {
  const old = zips.get(id);
  if (old) dropRope(old);
  zips.set(id, { to, at, ms, landed: false });
}

function dropRope(z) {
  if (!z.rope) return;
  scene.remove(z.rope, z.hook);
  z.rope.geometry.dispose();
  z.rope.material.dispose();
  z.hook.material.dispose();
}

function zipStep(now) {
  const t = Math.min(1, (now - me.zip.at) / me.zip.ms), angle = me.zip.from.angleTo(me.zip.to);
  tmpA.crossVectors(me.zip.from, me.zip.to).normalize();
  if (angle > 1e-6) me.p.copy(me.zip.from).applyAxisAngle(tmpA, angle * t).normalize();
  me.y = 4 * ABILITY.grapple.height * t * (1 - t);
  me.vy = 0;
  me.air = null;
  me.moving = true;
  if (t < 1) return;
  me.p.copy(me.zip.to);
  me.y = 0;
  me.zip = null;
  me.landAt = now;
}

function updateZips(now) {
  for (const [id, z] of zips) {
    const a = avatars.get(id), t = (now - z.at) / z.ms, fade = (now - z.at - z.ms) / ROPE_FADE_MS;
    if (!a || a.dead || fade >= 1) {
      dropRope(z);
      zips.delete(id);
      continue;
    }
    if (t >= 1 && !z.landed) {
      z.landed = true;
      tmpA.copy(z.to).multiplyScalar(R + ground(z.to) + 0.3);
      burst(tmpA, z.to, '#d9cfb8', 16, 5, 1.1);
      ringEffect(z.to, R + ground(z.to) + 0.2, 0.4, 2.6, 0.35, '#ffffff', false);
      if (id === me.id) play('land', 0.8);
    }
    if (!z.rope) {
      z.rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#2a2f45', transparent: true }));
      z.rope.frustumCulled = false;
      z.hook = new THREE.Mesh(hookGeo, new THREE.MeshBasicMaterial({ color: '#c9d3e8', transparent: true }));
      z.hook.position.copy(z.to).multiplyScalar(R + ground(z.to) + 0.3);
      z.hook.quaternion.setFromUnitVectors(tmpB.set(0, -1, 0), tmpC.copy(z.to).negate());
      scene.add(z.rope, z.hook);
    }
    if (z.landed) {
      z.rope.material.opacity = z.hook.material.opacity = 1 - fade;
      continue;
    }
    const ends = z.rope.geometry.attributes.position;
    tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size);
    ends.setXYZ(0, tmpA.x, tmpA.y, tmpA.z);
    ends.setXYZ(1, z.hook.position.x, z.hook.position.y, z.hook.position.z);
    ends.needsUpdate = true;
  }
  hookMark.visible = me.playing && !me.dead && me.stats.grapple > 0 && !me.zip && now >= me.abilityAt;
  if (!hookMark.visible) return;
  const dry = grappleTarget(grappleAim);
  hookMark.position.copy(grappleAim).multiplyScalar(R + ground(grappleAim) + 0.3);
  hookMark.quaternion.setFromUnitVectors(tmpB.set(0, 0, 1), grappleAim);
  hookMark.scale.setScalar(0.9);
  hookMark.material.color.set(dry ? '#8fe9ff' : '#ff6a4a');
}

export function resetMotion() {
  Object.assign(me, { air: null, intent: 0, zip: null, push: null, charge: 0, pounding: false, diving: false, dashUntil: 0, slows: noSlows(), warp: 0, warpTo: null });
  veil.style.opacity = '0';
  mouseFire = false;
}

function ability(now) {
  if (!me.playing || me.dead || now < me.abilityAt || me.zip) return;
  if (moonPilot()) {
    send({ t: 'act' });
    me.abilityAt = now + ASCEND.storm.every * 1000;
    play('meteorWarn');
    return;
  }
  if (me.pilot) {
    send({ t: 'act' });
    me.abilityAt = now + EVENTS.ship.ray.cooldown * 1000;
    return;
  }
  if (!(me.stats.dash || me.stats.turrets || me.stats.reflect || me.stats.grapple || me.stats.stasis)) return;
  if (inSprings() || (me.swimming && !me.stats.grapple) || me.pilot) return;
  if (me.stats.grapple) {
    if (!grappleTarget(grappleAim)) return play('uiDeny', 0.6);
    send({ t: 'act', p: [grappleAim.x, grappleAim.y, grappleAim.z].map((v) => Math.round(v * 10000) / 10000) });
    me.abilityAt = now + ABILITY.grapple.cooldown * 1000;
    startZip(grappleAim, now);
    play('grapple');
    return;
  }
  send({ t: 'act' });
  if (me.stats.stasis) {
    me.abilityAt = now + ABILITY.stasis.cooldown * 1000;
    play('sentinelZap');
  } else if (me.stats.reflect) {
    me.abilityAt = now + ABILITY.reflect.cooldown * 1000;
    play('sentinelZap');
  } else if (me.stats.dash) {
    me.abilityAt = now + ABILITY.dash.cooldown * 1000;
    me.dashUntil = now + ABILITY.dash.time * 1000;
    me.shake = Math.max(me.shake, 0.6);
    play('dash');
  } else {
    me.abilityAt = now + ABILITY.turret.cooldown * 1000;
    play('plantTurret');
  }
}

function updateWarp(dt) {
  me.warpT += dt;
  me.moving = false;
  if (me.warp === 1) {
    me.f.applyAxisAngle(me.p, dt * (6 + me.warpT * 30));
    me.y = -me.warpT * 2.2;
    if (me.warpT > 0.25) veil.style.opacity = '1';
    if (me.warpT > 1.6) {
      me.warp = 0;
      me.y = 0;
      veil.style.opacity = '0';
    } else if (me.warpT >= WARP.pop && me.warpTo) {
      me.p.copy(me.warpTo);
      tangentize(me.f, me.p);
      tangentize(me.c, me.p);
      me.warp = 2;
      me.warpT = 0;
      takeOff(WARP.hop, GRAVITY, performance.now());
      veil.style.opacity = '0';
      burst(tmpA.copy(me.p).multiplyScalar(R + ground(me.p) + 1.5), me.p, '#a26bff', 30, 8, 1.3);
      ringEffect(me.p, R + ground(me.p) + 0.4, 0.4, 4, 0.5, '#a26bff', false);
      play('warpOut');
    }
    return;
  }
  airStep(performance.now());
  if (me.warpT >= 0.5) me.warp = 0;
}

export function takeOff(v, k, now, y = 0) {
  me.air = arc(y, v, k, now, eventOn('gravity'));
  me.y = y;
  me.vy = v;
}

function airStep(now) {
  me.glideHeld = me.stats.glide > 0 && keys.has('Space') && !me.pounding && !me.pilot && !me.zip;
  if (!me.air) return;
  const low = eventOn('gravity');
  if (me.air.g !== me.air.k * (low ? EVENTS.gravity.scale : 1)) me.air = arc(arcY(me.air, now), arcV(me.air, now), me.air.k, now, low);
  if (me.glideHeld && me.air.k !== 0 && arcV(me.air, now) < -ABILITY.glide.fall) {
    me.air = arc(arcY(me.air, now), -ABILITY.glide.fall, 0, now);
    play('jump', 0.4, 0.6);
  } else if (!me.glideHeld && me.air.k === 0) {
    me.air = arc(arcY(me.air, now), arcV(me.air, now), JUMP_GRAVITY, now, low);
  }
  me.y = Math.max(0, arcY(me.air, now));
  me.vy = arcV(me.air, now);
  if (me.y > 0 || me.vy > 0) return;
  me.vy = 0;
  me.air = null;
}

function updateMe(dt, now) {
  if (me.warp) {
    updateWarp(dt);
    return;
  }
  const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
  const yaw = yawDelta + turn * 1.6 * dt;
  yawDelta = 0;
  if (yaw) me.c.applyAxisAngle(me.p, yaw);
  me.pitch = clamp(me.pitch + ((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * dt, 0.08, 1.25);
  tangentize(me.c, me.p);

  me.moving = false;
  if (!me.dead) {
    const dashing = now < me.dashUntil, held = mouseFire || keys.has('Enter') || keys.has('KeyF'), firing = held || me.auto;
    me.swimming = !me.pilot && !me.zip && !me.air && state.world.height(me.p.x, me.p.y, me.p.z) < SWIM.depth + state.sea;
    const wasDiving = me.diving;
    const wasSwimming = me.wet;
    me.wet = me.swimming;
    if (me.swimming && !wasSwimming) {
      burst(tmpA.copy(me.p).multiplyScalar(R + 0.2), me.p, '#dff4ff', 16, 6);
      ringEffect(me.p, R + 0.12, 0.4, 2.6, 0.45, '#ffffff', false);
      play('swimEnter');
    }
    const canDive = me.swimming && !me.diving && now >= me.diveAt && potato.id !== me.id;
    if (canDive && keys.has('Space')) {
      me.diving = true;
      me.diveStart = performance.now();
      me.air = null;
      me.intent |= 2;
      burst(tmpA.copy(me.p).multiplyScalar(R + 0.2), me.p, '#dff4ff', 12, 5);
      play('dive');
      me.diveUntil = me.diveStart + SWIM.diveTime * 1000;
    }
    if (me.diving && (!me.swimming || now >= me.diveUntil)) me.diving = false;
    if (me.ascend && !me.pilot) hud.setPrompt('G', 'Become the Moon');
    else if (canDive && !me.diving) hud.setPrompt('Space', 'Dive');
    else hud.clearPrompt();
    if (wasDiving && !me.diving) me.diveAt = now + SWIM.diveCooldown * 1000;
    if (me.diving) me.y = diveY(Math.max(0, now - me.diveStart), avatars.get(me.id).size);
    else if (wasDiving) takeOff(SWIM.pop, GRAVITY, now);
    else if (me.y < 0) me.y = 0;
    const iz = dashing ? 1 : clamp((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + touch.z, -1, 1);
    const ix = dashing ? 0 : clamp((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + touch.x, -1, 1);
    const slow = slowPace(me.slows, now);
    const stride = (me.diving ? SWIM.diveSpeed : me.swimming ? SWIM.speed : 1) * (now - me.lastFire < 300 ? 1 - (1 - me.stats.fireSlow) * (me.stats.ramp ? me.heat : 1) : 1);
    const rush = (me.charge >= 1 ? 1 + ABILITY.charge.run : 1) * (adrenaline() ? ABILITY.adrenaline.run : 1);
    const flowing = me.stats.momentum > 0 && (ix || iz) && !me.pilot && !me.zip;
    const flow = flowing ? Math.min(1, me.flow + dt / ABILITY.momentum.build) : 0;
    if (flow >= 1 && me.flow < 1) surgeBurst(avatars.get(me.id));
    me.flow = flow;
    const run = me.stats.moveSpeed * paceOf(sizeOf(me.level)) * rush * (1 + me.stats.momentum * me.flow);
    if (me.zip) {
      zipStep(now);
    } else if (ix || iz) {
      rightDir.crossVectors(me.c, me.p);
      moveDir.copy(me.c).multiplyScalar(iz).addScaledVector(rightDir, ix).normalize();
      const pace = slow * (moonPilot() ? ASCEND.speed : me.pilot ? EVENTS.ship.speed * (serverNow() < ship.rayUntil ? EVENTS.ship.ray.slow : 1) : dashing ? ABILITY.dash.speed : stride);
      me.pace = pace * (1 + me.stats.momentum * me.flow);
      stepTo(moveDir, (run * pace * dt) / R);
      coach.did('move', run * pace * dt);
      me.moving = true;
    }
    if (me.push) {
      const step = Math.min(me.push.left, dt * 18);
      me.push.left -= step;
      stepTo(tangentize(me.push.d, me.p), step / R);
      if (me.push.left <= 0) me.push = null;
    }
    if (eventOn('blackhole') && !me.pilot) {
      const gap = me.p.distanceTo(hole.dir) * R;
      stepTo(tangentize(pullDir.copy(hole.dir), me.p), Math.min(gap, run * slow * stride * EVENTS.blackhole.pull * holeStrength() * dt) / R);
    }
    tangentize(me.c, me.p);
    me.f.lerp(me.c, 1 - Math.exp(-18 * dt));
    tangentize(me.f, me.p);

    if (me.y > 0) me.landAt = now;
    else if (me.pounding) {
      me.pounding = false;
      me.shake = Math.max(me.shake, 1.4);
      ringEffect(me.p, R + ground(me.p) + 0.25, 0.6, 5, 0.4, '#ffd84a', false);
      burst(tmpA.copy(me.p).multiplyScalar(R + ground(me.p) + 0.3), me.p, '#c9b784', 22, 7);
    }
    // Flights the server mirrors start on the clock the message leaves on, so a stalled frame cannot put the prediction ahead of the server.
    const grounded = me.y === 0 && !me.air && !me.diving && !me.zip && !me.pilot;
    const spout = grounded ? places.geysers.findIndex((g) => serverNow() >= g.until && inPlace(g.dir, PLACES.geyser.radius)) : -1;
    if (spout >= 0) {
      const g = places.geysers[spout];
      g.until = serverNow() + PLACES.geyser.rest * 1000;
      eruptGeyser(g, now);
      takeOff(PLACES.geyser.launch, GRAVITY, performance.now());
      send({ t: 'geyser', i: spout });
      play('geyser');
    } else if (keys.has('Space') && grounded && !me.swimming && now - me.landAt > JUMP_COOLDOWN * 1000) {
      takeOff(me.stats.jump, JUMP_GRAVITY, performance.now());
      me.intent |= 1;
      play('jump', 0.6);
      coach.did('jump');
    }
    if (!me.toldHole && places.holes.some((h) => inPlace(h, 9 * PLACE_SCALE))) {
      me.toldHole = true;
      hud.toast('A wormhole. Step in and you drop through the planet to the far side.');
    }
    if (now > me.warpAt && !me.pilot && !me.air && places.holes.some((h) => inPlace(h, PLACES.hole.radius))) {
      me.warpAt = now + PLACES.hole.cooldown * 1000;
      me.zip = null;
      me.warp = 1;
      me.warpT = 0;
      me.warpTo = null;
      send({ t: 'warp' });
      play('warpIn');
    }
    const soaking = inSprings();
    if (!me.toldSprings && inPlace(places.springs, (PLACES.springs.radius + 6) * PLACE_SCALE)) {
      me.toldSprings = true;
      hud.toast('Hot springs. Stand in the water to heal. No shooting while you soak.');
    }
    if (soaking && me.hp < me.maxHp && now >= me.soakAt) {
      me.soakAt = now + 450;
      const mine = avatars.get(me.id);
      if (mine) {
        const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 2.6 * mine.size));
        hud.floater(`+${Math.round(PLACES.springs.heal * 0.45)}`, x + (Math.random() - 0.5) * 30, y, 'heal');
        burst(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 0.6), me.p, '#6dff9a', 5, 2.4, 0.8);
      }
    }
    hud.setTag(moonPilot() ? 'Click throws moon rocks' : me.pilot ? 'Look down to aim closer' : avatars.get(me.id)?.prot ? 'Spawn shield' : soaking ? 'Hot springs: healing, no shooting' : me.diving ? 'Diving: nothing can hit you' : me.swimming ? 'Swimming: no shooting' : eventOn('gravity') ? 'Low gravity' : me.heat >= 1 ? 'Spun up: top fire rate, slow walk' : me.heat > 0 ? 'Spinning up' : me.auto ? 'Auto fire on' : null);
    if (me.stats.ramp && held && now - me.lastFire < 500) me.heat = Math.min(1, me.heat + dt / ABILITY.ramp.time);
    else if (!held || now - me.lastFire > 600) me.heat = 0;
    const rate = (moonPilot() ? ASCEND.rocks.rate : me.pilot ? EVENTS.ship.laser.rate : me.stats.fireRate * (me.stats.ramp ? 1 + (me.stats.ramp - 1) * me.heat : 1)) * 0.97;
    const ready = (me.pilot || !soaking) && !me.swimming && me.y < FIRE_CEILING && now - me.lastFire >= 1000 / rate;
    const charging = me.stats.charge === 1 && !me.pilot && mouseFire && ready;
    if (charging) me.charge = Math.min(1, me.charge + dt / ABILITY.charge.time);
    const release = me.charge > 0 && !mouseFire;
    const mine = avatars.get(me.id);
    if (mine) mine.av.setCharge(me.charge);
    if ((release || (firing && !charging)) && ready) {
      const c = Math.round(me.charge * 100) / 100;
      me.charge = 0;
      me.lastFire = now;
      sendPosition(now, true);
      send({ t: 'fire', d: [me.c.x, me.c.y, me.c.z].map((v) => Math.round(v * 10000) / 10000), e: Math.round(lobTilt() * 1000) / 1000, c, h: held ? 1 : 0, n: ++fireSeq });
      if (!me.pilot) predictVolley(now, c, fireSeq);
      if (moonPilot()) play('moonRock');
      else if (me.pilot) play('laser', 0.6);
      else sfx.fire(1, me.cls);
      me.shake = Math.max(me.shake, moonPilot() ? 0.5 : 0.18);
      if (held) coach.did('shoot');
    }
  }
  if (!me.zip && !me.diving) airStep(now);
}

function updateAvatars(dt) {
  const k = 1 - Math.exp(-12 * dt);
  beam.visible = false;
  for (const a of avatars.values()) {
    const mine = a.id === me.id;
    const lastY = a.y;
    if (mine) {
      a.p.copy(me.p);
      a.f.copy(me.f);
      a.y = me.y;
      a.vy = me.vy;
    } else {
      a.p.lerp(a.tp, k).normalize();
      a.f.lerp(a.tf, k);
      tangentize(a.f, a.p);
      a.y += (a.ty - a.y) * k;
      if (dt > 0) a.vy = (a.vy ?? 0) + ((a.y - lastY) / dt - (a.vy ?? 0)) * k;
    }
    a.recoil = Math.max(0, a.recoil - dt * 7);
    if (a.prot) {
      a.av.setFaded(Math.floor(performance.now() / 90) % 2 === 1);
      if (Math.random() < dt * 10) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 0.4 + Math.random() * 1.6), a.p, '#bff6ff', 1, 2.6, 0.7);
    }
    if ((mine ? me.air?.k === 0 : a.gliding) && !a.dead && Math.random() < dt * 14) {
      tmpB.copy(a.av.group.position).addScaledVector(a.p, 2.1 * a.size).addScaledVector(tmpC.crossVectors(a.p, a.f).normalize(), (Math.random() < 0.5 ? -1 : 1) * 0.9 * a.size);
      drift(tmpB, tmpC.copy(a.p).multiplyScalar(3.5).addScaledVector(a.f, -1.5), '#ffffff', 0.45);
    }
    const surge = mine ? me.flow : a.surging ? 1 : 0;
    if (surge > 0.35 && !a.dead && a.y > -0.5 && Math.random() < dt * 40 * surge) {
      tmpB.copy(a.av.group.position).addScaledVector(a.f, -0.5 * a.size).addScaledVector(a.p, (0.2 + Math.random() * 0.9) * a.size);
      drift(tmpB, tmpC.copy(a.f).multiplyScalar(-5 - Math.random() * 3).addScaledVector(a.p, 0.8), surge >= 1 ? '#ffe9a0' : '#e6f4ff', 0.55 + surge * 0.35);
    }
    if (a.healing && !a.dead && Math.random() < dt * 7) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.4 * a.size), a.p, '#6dff9a', 1, 2.4, 0.9);
    a.av.setTagZoom(clamp(camera.position.distanceTo(a.av.group.position) / 16, 0.7, 3.2));
    const high = state.world.height(a.p.x, a.p.y, a.p.z), wet = high < SWIM.depth + state.sea, floor = wet ? SWIM_DEPTH + state.sea : high;
    a.base = a.base === undefined ? floor : a.base + (floor - a.base) * Math.min(1, dt * 9);
    if (mine) me.base = a.base;
    const under = wet && a.y <= -0.5 * diveScale(a.size);
    if (wet && !under && Math.random() < dt * 5) burst(tmpA.copy(a.p).multiplyScalar(R + 0.15), a.p, '#dff4ff', 1, 2.2, 0.8);
    if (under !== Boolean(a.under)) {
      a.under = under;
      a.av.splash(under);
      tmpB.copy(a.p).multiplyScalar(R + a.base + 0.2);
      burst(tmpB, a.p, '#dff4ff', under ? 14 : 22, under ? 5 : 7);
      burst(tmpB, a.p, '#ffffff', 8, 4, 0.7);
      ringEffect(a.p, R + a.base + 0.12, 0.4, under ? 2.4 : 3.2, 0.5, '#ffffff', false);
      if (mine && !under) play('swimEnter', 0.8);
    }
    if (under && Math.random() < dt * 12) burst(tmpB.copy(a.p).multiplyScalar(R + a.base - 0.4), a.p, '#bfefff', 1, 2.5, 0.5);
    const up = a.y > 0.05;
    if (up !== Boolean(a.up)) {
      a.up = up;
      if (!a.dead && !wet && !a.dropping && !a.pilot) {
        ringEffect(a.p, R + floor + 0.2, 0.3 * a.size, (up ? 1.9 : 2.5) * a.size, 0.32, '#ffffff', false);
        burst(tmpB.copy(a.p).multiplyScalar(R + floor + 0.25), a.p, '#f3ead0', up ? 6 : 10, 4, 0.8);
      }
    }
    if (a.dropping && a.y <= 0.05) {
      a.dropping = false;
      ringEffect(a.p, R + ground(a.p) + 0.2, 0.4, 3.4, 0.45, '#8ff3ff', false);
      burst(tmpB.copy(a.p).multiplyScalar(R + ground(a.p) + 0.3), a.p, '#ffffff', 14, 5);
    }
    let dying = 0;
    if (a.dieAt) {
      dying = (performance.now() - a.dieAt) / 520;
      if (dying >= 1) {
        a.dieAt = 0;
        a.av.group.visible = false;
        tmpB.copy(a.av.group.position).addScaledVector(a.p, 1);
        burst(tmpB, a.p, '#ffffff', 22, 7);
        burst(tmpB, a.p, `hsl(${roster.get(a.id)?.hue ?? 45}, 80%, 62%)`, 16, 6);
        continue;
      }
      a.av.group.visible = true;
    }
    const hop = hopOf(a.y), lift = a.y + JUMP_SHOW.lift * hop;
    a.av.group.position.copy(a.p).multiplyScalar(R + a.base + lift + dying * dying * 2.2);
    orient(a.av.group, a.p, a.f);
    if (dying) a.av.group.rotateY(dying * dying * 14);
    a.shown += (a.size - a.shown) * Math.min(1, dt * 4);
    const q = a.recoil * a.recoil;
    if (mine && me.warp) a.av.group.scale.setScalar(a.size * Math.max(0.03, me.warp === 1 ? 1 - me.warpT / 0.65 : me.warpT / 0.5));
    else if (dying) a.av.group.scale.setScalar(a.shown * (dying < 0.6 ? 1 + dying * 0.6 : 1.36 * (1 - (dying - 0.6) / 0.4) + 0.01));
    else a.av.group.scale.set(a.shown * (1 + 0.1 * q), a.shown * (1 - 0.12 * q), a.shown * (1 + 0.16 * q)).multiplyScalar(1 + JUMP_SHOW.grow * hop);
    a.av.update(dt, { height: Math.max(0, lift), moving: mine ? me.moving : a.mv === 1, recoil: a.recoil, airborne: up, dash: mine && performance.now() < me.dashUntil, swim: wet && !under, dive: under, vy: a.vy ?? 0, speed: mine ? me.pace : 1, glide: mine ? me.air?.k === 0 : a.gliding });
    if (a.id === state.leaderId && !a.dead && !mine && a !== killcam.watched) {
      beam.visible = true;
      beam.position.copy(a.p).multiplyScalar(R + ground(a.p) + 36);
      beam.quaternion.setFromUnitVectors(Y_AXIS, a.p);
    }
  }
  const leader = avatars.get(state.leaderId);
  guide('crown', leader ? leader.p : me.p, Boolean(leader) && state.leaderId !== me.id && !leader.dead);
  guide('boss', boss.dir, (boss.state === 1 || boss.state === 2) && !moonPilot());
  let golden = null;
  for (const c of critters.values()) if (c.key === 'golden' && !c.dying) golden = c;
  guide('gold', golden ? golden.p : me.p, Boolean(golden));
  guide('hill', hill.dir, Boolean(hill.ring));
  updateHitMarker(performance.now());
}

export const focus = new THREE.Vector3(), camPos = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0);
let attract = 0;

const zoomOf = (level) => 2 / 3 + ((level - 1) / (LEVEL_CAP - 1)) ** 0.7 / 3;

function viewDistance() {
  return me.dist * zoomOf(me.level) * (moonPilot() ? 2.2 : me.pilot ? 2.4 : me.stats.view) * (eventOn('giant') && giantMark.id === me.id ? EVENTS.giant.camera : 1);
}

const killcam = { id: 0, critter: null, watched: null, t: 0, home: new THREE.Vector3(), dir: new THREE.Vector3(), fwd: new THREE.Vector3(), spin: new THREE.Vector3(), lift: 0, dist: 0, pitch: 0 };
const watching = document.getElementById('watching');

function watch(id, critter, name) {
  if (killcam.watched) killcam.watched.av.setNameVisible(true);
  killcam.id = id;
  killcam.critter = critter;
  killcam.watched = id ? avatars.get(id) : null;
  killcam.t = 0;
  if (killcam.watched) killcam.watched.av.setNameVisible(false);
  watching.textContent = name ? `Watching ${name}` : '';
  watching.classList.toggle('is-on', Boolean(name));
}

export function startKillcam(by, byName) {
  killcam.home.copy(me.p);
  killcam.dir.copy(me.p);
  killcam.fwd.copy(me.c);
  killcam.spin.copy(me.c);
  killcam.lift = me.base + 3.3;
  killcam.dist = me.camDist;
  killcam.pitch = me.pitch;
  if (by > 0 && by !== me.id && avatars.has(by)) return watch(by, null, roster.get(by)?.name ?? byName);
  let best = null, gap = 40 / R;
  const key = by === -1 ? byName.replace(/^an? /, '') : '';
  for (const c of critters.values()) {
    const d = c.p.distanceTo(me.p);
    if (c.key === key && !c.owner && !c.dying && d < gap) {
      best = c;
      gap = d;
    }
  }
  watch(0, best, best ? byName : '');
}

export function stopKillcam() {
  watch(0, null, '');
}

function aimKillcam(dir, fwd, lift, dist, pitch, k) {
  tmpQ.setFromUnitVectors(killcam.dir, dir);
  tmpQ2.identity().slerp(tmpQ, k);
  killcam.dir.applyQuaternion(tmpQ2).normalize();
  tangentize(killcam.fwd.applyQuaternion(tmpQ2), killcam.dir);
  const turn = Math.atan2(tmpA.crossVectors(killcam.fwd, fwd).dot(killcam.dir), killcam.fwd.dot(fwd));
  killcam.fwd.applyAxisAngle(killcam.dir, turn * k);
  killcam.lift += (lift - killcam.lift) * k;
  killcam.dist += (dist - killcam.dist) * k;
  killcam.pitch += (pitch - killcam.pitch) * k;
}

function updateKillcam(dt) {
  const a = killcam.id ? avatars.get(killcam.id) : null, c = killcam.critter;
  if ((killcam.id && (!a || a.dead)) || (c && (c.dying || critters.get(c.id) !== c))) stopKillcam();
  killcam.t += dt;
  const k = 1 - Math.exp(-dt * (3 + 9 * Math.min(1, killcam.t / 1.5)));
  if (killcam.id) aimKillcam(a.p, a.f, a.base + Math.max(a.y, 0) * 0.5 + 3.3 * Math.max(1, a.shown), me.dist * Math.max(1, a.shown), 0.45, k);
  else if (killcam.critter) aimKillcam(c.p, c.f, ground(c.p) + 2.4, 13, 0.5, k);
  else aimKillcam(killcam.home, tangentize(killcam.spin.applyAxisAngle(killcam.home, dt * 0.25), killcam.home), ground(killcam.home) + 2, 16, 0.6, k);
  focus.copy(killcam.dir).multiplyScalar(R + killcam.lift);
  camPos.copy(focus).addScaledVector(killcam.fwd, -Math.cos(killcam.pitch) * killcam.dist).addScaledVector(killcam.dir, Math.sin(killcam.pitch) * killcam.dist);
  return killcam.dir;
}

function updateCamera(dt) {
  if (tour.on) return tourCamera(dt);
  if (!me.playing) {
    attract += dt * 0.07;
    camera.position.set(Math.cos(attract) * R * 2.7, R * 0.8, Math.sin(attract) * R * 2.7);
    camera.up.copy(Y_AXIS);
    camera.lookAt(0, 0, 0);
    return;
  }
  let up = me.p;
  if (me.dead) up = updateKillcam(dt);
  else {
    focus.copy(up).multiplyScalar(R + me.base + Math.max(me.y, 0) * 0.5 + 3.3 + (me.pilot ? ship.alt * 0.6 : 0));
    me.camDist += (viewDistance() - me.camDist) * Math.min(1, dt * 8);
    camPos.copy(focus).addScaledVector(me.c, -Math.cos(me.pitch) * me.camDist).addScaledVector(up, Math.sin(me.pitch) * me.camDist);
  }
  eye.copy(up);
  tmpA.copy(camPos).normalize();
  const floor = R + ground(tmpA) + 0.8;
  if (camPos.length() < floor) camPos.setLength(floor);
  if (me.shake > 0) {
    me.shake = Math.max(0, me.shake - dt * 5);
    camPos.x += (Math.random() - 0.5) * me.shake * 0.14;
    camPos.y += (Math.random() - 0.5) * me.shake * 0.14;
    camPos.z += (Math.random() - 0.5) * me.shake * 0.14;
  }
  camera.position.copy(camPos);
  camera.up.copy(up);
  camera.lookAt(focus);
  if (me.dead) camera.rotateX(-0.2);
}

let lastSend = 0;
function sendPosition(now, force) {
  if (!me.playing || me.dead || me.warp === 1 || (!force && now - lastSend < 66 && !me.intent && me.glideHeld === me.glideSent)) return;
  lastSend = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'm', d: [r(me.p.x), r(me.p.y), r(me.p.z), r(me.f.x), r(me.f.y), r(me.f.z), me.intent | (me.glideHeld ? 8 : 0), me.moving ? 1 : 0] });
  me.intent = 0;
  me.glideSent = me.glideHeld;
}

function abilityState(now) {
  const label = moonPilot() ? 'Meteor storm' : me.pilot ? 'Death ray' : me.stats.dash ? 'Dash' : me.stats.turrets ? 'Plant turret' : me.stats.stasis ? 'Stasis' : me.stats.reflect ? 'Shield' : me.stats.grapple ? 'Grapple' : null;
  const span = (moonPilot() ? ASCEND.storm.every : me.pilot ? EVENTS.ship.ray.cooldown : me.stats.dash ? ABILITY.dash.cooldown : me.stats.stasis ? ABILITY.stasis.cooldown : me.stats.reflect ? ABILITY.reflect.cooldown : me.stats.grapple ? ABILITY.grapple.cooldown : ABILITY.turret.cooldown) * 1000;
  return { label: me.playing && !me.dead ? label : null, ready: clamp(1 - (me.abilityAt - now) / span, 0, 1) };
}

const pips = document.getElementById('pips'), pipJump = document.getElementById('pip-jump'), pipJumpFill = document.getElementById('pip-jump-fill');

const pipAbility = document.getElementById('pip-ability'), pipAbilityLabel = document.getElementById('pip-ability-label');
let knownAbility = null;
const pipShown = new Map();
function pipSet(key, value, write) {
  if (pipShown.get(key) === value) return;
  pipShown.set(key, value);
  write(value);
}
function updatePips(now) {
  const mine = me.playing && !me.dead ? avatars.get(me.id) : null;
  pipSet('display', mine ? '' : 'none', (v) => { pips.style.display = v; });
  if (!mine) return;
  const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(tmpC.set(0, -1, 0).applyQuaternion(camera.quaternion), 0.55 * mine.shown));
  pipSet('left', `${x}px`, (v) => { pips.style.left = v; });
  pipSet('top', `${y + 4}px`, (v) => { pips.style.top = v; });
  const grounded = me.y === 0 && !me.pilot && !me.swimming, cooling = (now - me.landAt) / (JUMP_COOLDOWN * 1000);
  const popping = grounded && cooling >= 1 && now - me.landAt - JUMP_COOLDOWN * 1000 < 350;
  pipJump.classList.toggle('is-on', grounded && (cooling < 1 || popping));
  pipJump.classList.toggle('is-ready', popping);
  pipSet('dash', `${(clamp(cooling, 0, 1) * 100).toFixed(1)} 100`, (v) => pipJumpFill.setAttribute('stroke-dasharray', v));
  const { label, ready } = abilityState(now);
  pipAbility.classList.toggle('is-on', label !== null);
  if (label === null) return;
  if (pipAbilityLabel.textContent !== label) pipAbilityLabel.textContent = label;
  if (label !== knownAbility && !moonPilot()) {
    knownAbility = label;
    banner(`New ability: ${label}`, touch.on ? `Tap the ${label} button to use it` : 'Press Shift or right click to use it', 'reign');
  }
  pipSet('ready', ready.toFixed(3), (v) => pipAbility.style.setProperty('--p', v));
  pipAbility.classList.toggle('is-ready', ready >= 1);
}

let hudAt = 0;
function updateHud(now) {
  if (now < hudAt) return;
  hudAt = now + 100;
  const { label, ready } = abilityState(now);
  hud.setAbility(label, ready);
  sound.setMusic(!me.playing && !tour.on ? 'menu' : boss.state === 1 || boss.state === 2 ? 'boss' : eventOn('ship') ? 'ship' : eventOn('eclipse') ? 'eclipse'
    : meteors.size > 0 || eventOn('swarm') || eventOn('erupt') || eventOn('flood') || eventOn('blackhole') || eventOn('giant') || reign.mine ? 'danger' : sky.material.uniforms.uDay.value > 0.5 ? 'day' : 'night');
  const wait = me.stats.regenDelay - (now - me.hurtAt) / 1000;
  const soaking = me.playing && inSprings();
  hud.setRegen(!me.playing || me.dead || me.hp >= me.maxHp ? null : me.healing || soaking ? 'heal' : 'wait', Math.max(0, wait));
  hud.setSlowed(me.playing && !me.dead && slowShare(me.slows, now) > 0);
  hud.setBurning(Boolean(avatars.get(me.id)?.burning));
  hud.setHealth(me.hp, me.maxHp);
  const names = {
    swarm: () => 'Swarm', gravity: () => 'Low gravity', eclipse: () => 'Eclipse', bounty: (n) => `Bounty on ${n}`, ship: (n) => `${n} is flying the UFO`,
    hill: () => 'King of the hill', flood: () => 'Flood', rush: () => 'Gold rush', erupt: () => 'Eruption', ascend: (n) => `${n} is the Moon`,
    shuffle: () => 'Shuffle', fog: () => 'Fog', potato: (n) => `Hot potato: ${n}`, blackhole: () => 'Black hole', giant: (n) => `Giant: ${n}`,
  };
  const list = [];
  for (const [k, e] of timed) {
    const left = (e.until - serverNow()) / 1000;
    if (left <= 0) timed.delete(k);
    else list.push({ label: names[k](e.name), seconds: Math.ceil(left) });
  }
  hud.setEvents(list.slice(0, 3));
  hud.setCharge(me.charge > 0 ? me.charge : me.heat > 0 && !me.dead ? me.heat : null);
  const free = me.playing && !me.dead && !me.pilot && !me.offer && !me.evo;
  const lesson = coach.update(now, { active: free, touch: touch.on });
  hud.setCoach(lesson);
  const above = roster.get(rank.above), mine = roster.get(me.id);
  if (rank.passed && now > rank.passed.until) rank.passed = null;
  hud.setGoal(free ? coach.goal({
    ascend: me.ascend, mine: reign.mine, stage: reign.stage, resting: reign.resting, passed: rank.passed, place: rank.place,
    above: above && mine ? above.name : null, gap: above && mine ? above.score - mine.score + 1 : 0,
  }) : null);
  compass.classList.toggle('is-open', me.playing && !me.dead);
}

let last = performance.now();
function tick(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  if (!state.world) return;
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
function frame(now) {
  tick(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__moonlet = { me, avatars, nodeViews, roster, shots, critters, boss, ship, keys, tour, places, tick, send, get R() { return R; } };
