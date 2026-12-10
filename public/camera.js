import * as THREE from 'three';
import { R, LEVEL_CAP, EVENTS, overgrowth, sizeOf } from '../shared/world.js';
import { hud } from './hud.js';
import { audio as sound } from './audio.js';
import { state } from './state.js';
import { clamp, scene, orient, anyTangent, tmpB, camera, tmpD, tangentize, smooth, tmpA, Y_AXIS, eventOn, avatars, roster, critters, tmpQ, tmpQ2, ground } from './scene.js';
import { propMaterial } from './planet.js';
import { placeGeos } from './places.js';
import { giantMark, ship } from './events.js';
import { send } from './net.js';
import { keys } from './input.js';
import { me, moonPilot } from './motion.js';

const TOUR = { altitude: 15, scale: 1.5, speed: 11, maxSpeed: 22, accel: 8, turn: 0.7, reach: 24, dist: 15, pitch: 0.4, entry: 2.5 };
export const tour = {
  on: false, id: 0, mesh: null, sentAt: 0, blend: 0, speed: 0, steer: 0, yaw: 0, pitch: 0, dist: 0, drag: null,
  p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), view: new THREE.Vector3(0, 0, 1),
  from: new THREE.Vector3(), cam: new THREE.Vector3(), look: new THREE.Vector3(), aim: new THREE.Vector3(),
};
const visitors = new Map();

export const focus = new THREE.Vector3(), camPos = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0);
let attract = Math.random() * Math.PI * 2;

export const killcam = { id: 0, critter: null, watched: null, t: 0, home: new THREE.Vector3(), dir: new THREE.Vector3(), fwd: new THREE.Vector3(), spin: new THREE.Vector3(), lift: 0, dist: 0, pitch: 0 };
const watching = document.getElementById('watching');

let beamGeo, beamMaterial;

export function initTour() {
  beamGeo = new THREE.ConeGeometry(2.6, 9, 20, 1, true);
  beamMaterial = new THREE.MeshBasicMaterial({ color: '#c9b6ff', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
}

export const nearness = (dir) => (me.playing ? clamp(1 - (eye.distanceTo(dir) * R) / 30, 0, 1) : tour.on ? 0.7 * clamp(1 - (tour.p.distanceTo(dir) * R) / 45, 0, 1) : 0);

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

export function updateVisitors(dt, now) {
  const k = 1 - Math.exp(-8 * dt);
  for (const [id, v] of visitors) {
    v.p.lerp(v.tp, k).normalize();
    placeSaucer(v.mesh, v.p, now, id);
  }
}

export function startTour() {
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

export function leaveTour() {
  if (!tour.on) return;
  tour.on = false;
  tour.drag = null;
  send({ t: 'tour' });
  attract = Math.atan2(tour.p.z, tour.p.x);
  hud.setTouring(false);
  hud.showStart();
}

export function updateTour(dt, now) {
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

const zoomOf = (level, xp) => (2 / 3 + ((level - 1) / (LEVEL_CAP - 1)) ** 0.7 / 3) * Math.sqrt(1 + overgrowth(level, xp) / sizeOf(LEVEL_CAP));

function viewDistance() {
  return me.dist * zoomOf(me.level, me.xp) * (moonPilot() ? 2.2 : me.pilot ? 2.4 : me.stats.view) * (eventOn('giant') && giantMark.id === me.id ? EVENTS.giant.camera : 1);
}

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

export function updateCamera(dt) {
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
