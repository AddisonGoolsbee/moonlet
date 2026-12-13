import * as THREE from 'three';
import { SWIM, diveScale, R } from '../shared/world.js';
import { Avatar } from './models.js';
import { state } from './state.js';
import { tmpColor, scene, avatars, tangentize, tmpA, tmpB, tmpC, clamp, camera, ground, roster, orient, Y_AXIS, critters } from './scene.js';
import { burst, drift, ringEffect, healStreamer, cometTrail } from './effects.js';
import { play } from './sound.js';
import { hopOf, JUMP_SHOW } from './shots.js';
import { boss, hill } from './events.js';
import { killcam } from './camera.js';
import { beam, guide, updateHitMarker } from './ui.js';
import { me, moonPilot } from './motion.js';

const SWIM_DEPTH = -1;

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

export function updateAvatars(dt) {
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
    if (a.healing && !a.dead && a.y > -0.5 && Math.random() < dt * 7) healStreamer(a);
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
      if (mine && !under) play('surface', 0.8);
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
    const dashing = !a.dead && (mine ? performance.now() < me.dashUntil : a.dashing);
    if (dashing) cometTrail(a, dt);
    a.av.update(dt, { height: Math.max(0, lift), moving: mine ? me.moving : a.mv === 1, recoil: a.recoil, airborne: up, dash: dashing, swim: wet && !under, dive: under, vy: a.vy ?? 0, speed: mine ? me.pace : 1, glide: mine ? me.air?.k === 0 : a.gliding });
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
