import * as THREE from 'three';
import {
  BASE_STATS, noSlows, NODE_PAD, R, PLACES, PLACE_SCALE, ABILITY, MAX_ELEVATION, SWIM, ASCEND, EVENTS, WARP, GRAVITY, arc, arcY, arcV, JUMP_GRAVITY, diveY, slowPace, paceOf, sizeOf, JUMP_COOLDOWN,
  FIRE_CEILING,
} from '../shared/world.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { state } from './state.js';
import { send } from './net.js';
import { scene, nodeViews, tmpA, clamp, avatars, ground, tmpB, tmpC, tangentize, eventOn, serverNow, screenPoint } from './scene.js';
import { places, veil, eruptGeyser } from './places.js';
import { ringGeo, burst, ringEffect, surgeBurst } from './effects.js';
import { play, sfx } from './sound.js';
import { lobTilt, predictVolley } from './shots.js';
import { boss, potato, ship, hole, holeStrength } from './events.js';
import { keys, touch } from './input.js';

export const AUTO_KEY = 'moonlet.auto';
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
  popping: false,
  diveAt: 0,
  pilot: false,
  toldSwim: false,
  score: 0,
};

let fireSeq = 0;

const moveDir = new THREE.Vector3(), rightDir = new THREE.Vector3(), nextP = new THREE.Vector3(), pullDir = new THREE.Vector3();

const zips = new Map();
const ROPE_FADE_MS = 450;
const grappleAim = new THREE.Vector3();

let lastSend = 0;

let hookGeo, hookMark;

export function initGrapple() {
  hookGeo = new THREE.ConeGeometry(0.22, 0.6, 6).rotateX(Math.PI);
  hookMark = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#8fe9ff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
  hookMark.visible = false;
  scene.add(hookMark);
}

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
export const inSprings = () => !me.air && inPlace(places.springs, PLACES.springs.radius * PLACE_SCALE);

export const moonPilot = () => me.pilot && boss.pilot === me.id;
const adrenaline = () => me.stats.adrenaline && me.hp < ABILITY.adrenaline.below * me.maxHp;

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

export function updateZips(now) {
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
  state.mouseFire = false;
}

export function ability(now) {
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
    play('stasis');
  } else if (me.stats.reflect) {
    me.abilityAt = now + ABILITY.reflect.cooldown * 1000;
    play('reflect');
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
  me.popping = false;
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

export function updateMe(dt, now) {
  if (me.warp) {
    updateWarp(dt);
    return;
  }
  const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
  const yaw = state.yawDelta + turn * 1.6 * dt;
  state.yawDelta = 0;
  if (yaw) me.c.applyAxisAngle(me.p, yaw);
  me.pitch = clamp(me.pitch + ((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * dt, 0.08, 1.25);
  tangentize(me.c, me.p);

  me.moving = false;
  if (!me.dead) {
    const dashing = now < me.dashUntil, held = state.mouseFire || keys.has('Enter') || keys.has('KeyF'), firing = held || me.auto;
    me.swimming = !me.pilot && !me.zip && (!me.air || me.popping) && state.world.height(me.p.x, me.p.y, me.p.z) < SWIM.depth + state.sea;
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
    else if (wasDiving) {
      takeOff(SWIM.pop, GRAVITY, now);
      me.popping = true;
    } else if (me.y < 0) me.y = 0;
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
    const charging = me.stats.charge === 1 && !me.pilot && state.mouseFire && ready;
    if (charging) me.charge = Math.min(1, me.charge + dt / ABILITY.charge.time);
    const release = me.charge > 0 && !state.mouseFire;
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
export function sendPosition(now, force) {
  if (!me.playing || me.dead || me.warp === 1 || (!force && now - lastSend < 66 && !me.intent && me.glideHeld === me.glideSent)) return;
  lastSend = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'm', d: [r(me.p.x), r(me.p.y), r(me.p.z), r(me.f.x), r(me.f.y), r(me.f.z), me.intent | (me.glideHeld ? 8 : 0), me.moving ? 1 : 0] });
  me.intent = 0;
  me.glideSent = me.glideHeld;
}
