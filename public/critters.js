import * as THREE from 'three';
import { CRITTERS, CRITTER_KEYS, R, sunDirection, leapHeight, EVENTS } from '../shared/world.js';
import { rimMaterial, rimmed } from './models.js';
import { state } from './state.js';
import { tmpColor, scene, critters, tmpA, eventOn, tangentize, tmpB, tmpC, ground, clamp, smooth, tmpD, tmpQ, tmpM, tmpQ2, tmpS, roster, anyTangent, avatars, Y_AXIS, serverNow } from './scene.js';
import { sunNow } from './sky.js';
import { nodeGeos, propMaterial } from './planet.js';
import { dropMark, placeMark, setMark, ringPulse } from './marks.js';
import { buildPlaces } from './places.js';
import { burst, drift, ringEffect, effect } from './effects.js';
import { play } from './sound.js';
import { nearness, eye } from './camera.js';
import { me } from './motion.js';
import { lavaGolem } from './events.js';
import { buildCritterGeometries } from './geometry.js';

const CRITTER_MAX = 96;
const critterMeshes = {};
const critterRims = {};
const critterGlows = {};
const MAGMA = ['#ff5a14', '#ff8a24', '#ffc04a'];
const lastP = new THREE.Vector3();
const HEFT = 1.7;

const STONE_CRITTERS = new Set(['golem', 'sentinel', 'warden', 'shard', 'turret', 'lavagolem']);

const CHARGER_DASH = CRITTERS.charger.charge.speed * 0.6, DASH_LEAD_S = 0.3;

const HOP = { stride: 0.12, sprint: 0.6, slow: 0.4, fast: 0.3, push: 0.2, high: 0.95, low: 0.7, tilt: 0.55, look: 2.6 };
const tmpE = new THREE.Euler();

const telegraphs = new Map();

const RISE = { seconds: 0.75, turns: 1.5, steps: 18, reach: 1.1, view: 70, tether: 45 };
const RIM_COLOR = '#1a2138';
const rising = new Set();
const soul = new THREE.Color(), risingGlow = new THREE.Color(3, 3, 3), wispA = new THREE.Vector3(), wispB = new THREE.Vector3();

let critterRim, haloMesh;

export function initCritters() {
  critterRim = rimMaterial(0.1);
  critterRim.color.set('#ffffff');
}

const possessed = (c) => c.owner && c.key !== 'turret';
const soulOf = (owner, light) => soul.setHSL(owner.hue / 360, 0.9, light);

export const leapShare = (c) => (performance.now() - c.leapAt) / c.leapMs;

export function buildCritters() {
  const geos = { ...buildCritterGeometries(), shard: nodeGeos.shard };
  buildPlaces();
  for (const key of CRITTER_KEYS) {
    const mesh = new THREE.InstancedMesh(geos[key], propMaterial, CRITTER_MAX);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, tmpColor.set('#ffffff'));
    mesh.count = 0;
    scene.add(mesh);
    critterMeshes[key] = mesh;
    const rim = new THREE.InstancedMesh(rimmed(geos[key]), critterRim, CRITTER_MAX);
    rim.frustumCulled = false;
    rim.instanceMatrix = mesh.instanceMatrix;
    rim.count = 0;
    scene.add(rim);
    rim.setColorAt(0, tmpColor.set(RIM_COLOR));
    critterRims[key] = rim;
    if (!geos[`${key}Glow`]) continue;
    const glow = new THREE.InstancedMesh(geos[`${key}Glow`], new THREE.MeshBasicMaterial({ vertexColors: true }), CRITTER_MAX);
    glow.frustumCulled = false;
    glow.instanceMatrix = mesh.instanceMatrix;
    glow.setColorAt(0, tmpColor.set('#ffffff'));
    glow.count = 0;
    scene.add(glow);
    critterGlows[key] = glow;
  }
  haloMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.2, 6, 24).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial(), CRITTER_MAX);
  haloMesh.frustumCulled = false;
  haloMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  haloMesh.setColorAt(0, tmpColor.set('#ffffff'));
  haloMesh.count = 0;
  scene.add(haloMesh);
}

export function raiseCritter(m) {
  const dir = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize(), owner = roster.get(m.by), c = critters.get(m.id);
  if (c) c.rise = 0;
  else rising.add(m.id);
  play('raise', nearness(dir));
  if (!owner || eye.distanceTo(dir) * R > RISE.view) return;
  const color = `#${soulOf(owner, 0.68).getHexString()}`, size = Math.max(0.8, CRITTERS[CRITTER_KEYS[m.k]].radius);
  const alt = R + ground(dir);
  ringEffect(dir, alt + 0.2, 0.4, 3.4 * size, 0.6, color, false);
  ringEffect(dir, alt + 0.3, 0.2, 1.8 * size, 0.4, '#ffffff', false);
  const pillar = effect('pillar', 0.6 * size, 1.1 * size, 0.8, color, false);
  pillar.position.copy(dir).multiplyScalar(alt);
  pillar.quaternion.setFromUnitVectors(Y_AXIS, dir);
  const a = avatars.get(m.by);
  if (!a || a.p.distanceTo(dir) * R > RISE.tether) return;
  const from = tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.6 * a.size), to = tmpB.copy(dir).multiplyScalar(alt + 1);
  for (let i = 0; i < 14; i++) {
    const pos = wispA.copy(from).lerp(to, i / 14);
    drift(pos, wispB.subVectors(to, pos).multiplyScalar(2.6), i % 3 ? color : '#ffffff', 0.8);
  }
}

export function applyCritters(rows) {
  const seen = new Set();
  for (const r of rows) {
    seen.add(r[0]);
    let c = critters.get(r[0]);
    if (!c) {
      c = { id: r[0], key: CRITTER_KEYS[r[1]], p: new THREE.Vector3(r[2], r[3], r[4]), f: new THREE.Vector3(r[5], r[6], r[7]), tp: new THREE.Vector3(), tf: new THREE.Vector3(), hp: r[8], owner: r[9], flash: 0, t: Math.random() * 10, grow: 0, dying: 0, spit: 0, warnAt: 0, warnMs: 0, leapAt: 0, leapMs: 0, hop: 0, sniff: 0, rise: 1, walked: 0, steps: 0 };
      if (rising.delete(c.id)) c.rise = 0;
      critters.set(c.id, c);
    }
    const at = performance.now();
    if (c.tpAt) c.speed = (c.tp.distanceTo(tmpA.set(r[2], r[3], r[4])) * R * 1000) / Math.max(1, at - c.tpAt);
    c.tpAt = at;
    c.tp.set(r[2], r[3], r[4]);
    c.tf.set(r[5], r[6], r[7]);
    if (r[8] < c.hp) {
      c.flash = 1;
      play(STONE_CRITTERS.has(c.key) ? 'hitRock' : 'hit', nearness(c.p) * 0.45);
    }
    c.hp = r[8];
  }
  for (const [id, c] of critters) if (!seen.has(id) && !c.dying) critters.delete(id);
}

export function updateCritters(dt) {
  const counts = {};
  let halos = 0;
  for (const key of CRITTER_KEYS) counts[key] = 0;
  const k = 1 - Math.exp(-10 * dt);
  sunDirection(Date.now(), sunNow);
  const eclipse = eventOn('eclipse');
  for (const c of critters.values()) {
    const moved = c.dying ? 0 : c.p.distanceTo(c.tp) * R;
    lastP.copy(c.p);
    if (c.dying) {
      c.dying += dt * 5;
      if (c.dying >= 1) {
        critters.delete(c.id);
        continue;
      }
    } else if (c.key === 'charger' && c.speed > CHARGER_DASH) {
      // Chase a point running ahead of the last report at the dash's own speed, so the charger glides instead of snapping to each report.
      const lead = (Math.min(DASH_LEAD_S, (performance.now() - c.tpAt + state.rtt / 2) / 1000) * CRITTERS.charger.charge.speed) / R;
      tangentize(tmpB.copy(c.tf), c.tp);
      tmpA.copy(c.tp).multiplyScalar(Math.cos(lead)).addScaledVector(tmpB, Math.sin(lead));
      c.p.lerp(tmpA, 1 - Math.exp(-24 * dt)).normalize();
      tangentize(c.f.lerp(tmpB, 1 - Math.exp(-24 * dt)), c.p);
    } else {
      c.p.lerp(c.tp, k).normalize();
      c.f.lerp(c.tf, k);
      tangentize(c.f, c.p);
    }
    c.spit = Math.max(0, c.spit - dt * 4);
    c.t += dt * (1 + Math.min(moved, 1) * 6);
    c.flash = Math.max(0, c.flash - dt * 6);
    c.grow = Math.min(1, c.grow + dt * 3);
    const i = counts[c.key];
    if (i >= CRITTER_MAX) continue;
    let hop = 0, sy = 1, pitch = 0, turn = 0, roll = 0;
    const beat = Math.sin(c.t * 4), air = Math.abs(beat);
    if (c.key === 'blob') {
      hop = air * 0.35;
      sy = 0.78 + air * 0.5;
    } else if (c.key === 'hopper' || c.key === 'golden') {
      const running = moved > HOP.stride;
      if (running || c.hop > 0) c.hop += dt / (moved > HOP.sprint ? HOP.fast : HOP.slow);
      if (c.hop >= 1) {
        c.hop = running ? c.hop - 1 : 0;
        if (nearness(c.p) > 0.3) burst(tmpC.copy(c.p).multiplyScalar(R + ground(c.p) + 0.1), c.p, '#efe6cf', 2, 1.4, 0.6);
      }
      if (c.hop > 0) {
        const crouch = clamp(c.hop / HOP.push, 0, 1), fly = clamp((c.hop - HOP.push) / (1 - HOP.push), 0, 1);
        hop = 4 * fly * (1 - fly) * (moved > HOP.sprint ? HOP.low : HOP.high);
        pitch = fly > 0 ? (1 - 2 * fly) * HOP.tilt : -crouch * 0.2;
        sy = fly > 0 ? 1.28 - 0.5 * fly * fly : 1 - 0.42 * Math.sin(crouch * Math.PI * 0.5) + 0.7 * Math.max(0, crouch - 0.7);
        c.sniff = 0;
      } else {
        c.sniff += dt;
        const look = c.sniff % HOP.look;
        sy = 1 + Math.sin(c.t * 2.2) * 0.035 - (look < 0.24 ? Math.sin((look / 0.12) * Math.PI) * 0.09 : 0);
        turn = Math.sin(Math.floor(c.sniff / HOP.look) * 2.4 + c.id) * 0.55 * smooth(0, 0.3, look);
      }
    } else if (c.key === 'golem' || c.key === 'warden') {
      hop = Math.abs(Math.sin(c.t * 2)) * 0.3;
      sy = 0.9 + Math.abs(Math.sin(c.t * 2)) * 0.18;
    } else if (c.key === 'lavagolem') {
      ({ hop, pitch, roll, sy } = lumber(c, lastP.distanceTo(c.p) * R));
    } else if (c.key === 'popper') {
      hop = air * 0.45;
      sy = 0.8 + air * 0.4;
    } else if (c.key === 'charger') {
      hop = Math.abs(Math.sin(c.t * 3)) * 0.18;
      sy = 0.92 + Math.abs(Math.sin(c.t * 3)) * 0.12;
      if (c.speed > CHARGER_DASH) pitch = -0.22;
    } else if (c.key === 'spitter' || c.key === 'turret') {
      sy = 1 + Math.sin(c.t * 2.5) * 0.08 - c.spit * 0.35;
    } else {
      hop = CRITTERS[c.key].lift + Math.sin(c.t * 2) * 0.15;
    }
    if (c.rise < 1) {
      const was = Math.floor(c.rise * RISE.steps);
      c.rise = Math.min(1, c.rise + dt / RISE.seconds);
      c.grow = 1;
      const left = (1 - c.rise) ** 3;
      hop -= left * CRITTERS[c.key].height * 1.1;
      turn += left * RISE.turns * Math.PI * 2;
      sy *= 1 + Math.sin(c.rise * Math.PI) * 0.25;
      wisps(c, was);
    }
    const flight = leapShare(c);
    if (flight > 0 && flight < 1) {
      hop = leapHeight(flight);
      sy = 1.15;
    }
    if (c.dying) sy *= 1 - c.dying * 0.8;
    const warn = performance.now() < c.warnAt + c.warnMs ? clamp((performance.now() - c.warnAt) / c.warnMs, 0, 1) : 0;
    let swell = 1;
    if (warn > 0) {
      c.flash = Math.max(c.flash, Math.sin(warn * warn * 40) > 0 ? 0.7 : 0);
      if (c.key === 'popper') swell = 1 + warn * 0.7;
      else {
        sy *= 0.8;
        hop = 0;
      }
      if (c.key === 'charger') pitch = 0.4 * warn;
    }
    tmpC.copy(c.p).multiplyScalar(R + ground(c.p) + hop);
    tmpD.crossVectors(c.p, c.f);
    if (warn > 0 && c.key === 'charger') tmpC.addScaledVector(tmpD, Math.sin(performance.now() / 18) * 0.07 * warn);
    tmpQ.setFromRotationMatrix(tmpM.makeBasis(tmpD, c.p, c.f));
    if (pitch || turn || roll) tmpQ.multiply(tmpQ2.setFromEuler(tmpE.set(-pitch, turn, roll, 'YXZ')));
    const pop = c.grow < 1 ? 1 + 3.4 * Math.pow(c.grow - 1, 3) + 2.4 * Math.pow(c.grow - 1, 2) : 1;
    const kick = c.flash * Math.min(1, (HEFT / CRITTERS[c.key].radius) ** 2);
    const g = pop * swell * (1 + kick * 0.25) * (1 + c.dying * 0.7);
    tmpS.set(g * (2 - sy), g * sy, g * (2 - sy));
    const mesh = critterMeshes[c.key];
    mesh.setMatrixAt(i, tmpM.compose(tmpC, tmpQ, tmpS));
    const owner = c.owner ? roster.get(c.owner) : null;
    if (owner) tmpColor.setHSL(owner.hue / 360, 0.8, 0.62).multiplyScalar(1.6);
    else if (c.key !== 'shard' && c.key !== 'golden' && eclipse) tmpColor.setRGB(1.7, 0.7, 0.7);
    else tmpColor.setScalar(1);
    if (c.rise < 1) tmpColor.lerp(risingGlow, 1 - c.rise);
    mesh.setColorAt(i, tmpColor.addScalar(kick * 2.5));
    critterGlows[c.key]?.setColorAt(i, tmpColor.setScalar((0.8 + Math.sin(c.t * 2.3 + c.id) * 0.12 + Math.sin(c.t * 5.1) * 0.06) * (1 - c.dying)).addScalar(kick));
    const soulful = owner && possessed(c);
    critterRims[c.key].setColorAt(i, soulful ? soulOf(owner, 0.6 + Math.sin(c.t * 1.3 + c.id) * 0.12) : tmpColor.set(RIM_COLOR));
    if (soulful && !c.dying && halos < CRITTER_MAX) {
      const def = CRITTERS[c.key], ring = Math.max(0.42, def.radius * 0.6);
      tmpC.addScaledVector(c.p, def.height * g * sy + 0.45 + Math.sin(c.t * 0.9 + c.id) * 0.12);
      tmpQ.multiply(tmpQ2.setFromEuler(tmpE.set(Math.sin(c.t * 0.7 + c.id) * 0.18, performance.now() / 500, 0)));
      haloMesh.setMatrixAt(halos, tmpM.compose(tmpC, tmpQ, tmpS.setScalar(ring * c.rise)));
      haloMesh.setColorAt(halos++, soulOf(owner, 0.78));
    }
    counts[c.key] = i + 1;
  }
  for (const key of CRITTER_KEYS) {
    const mesh = critterMeshes[key], rim = critterRims[key];
    mesh.count = rim.count = counts[key];
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    rim.instanceColor.needsUpdate = true;
    const glow = critterGlows[key];
    if (!glow) continue;
    glow.count = counts[key];
    glow.instanceColor.needsUpdate = true;
  }
  haloMesh.count = halos;
  haloMesh.instanceMatrix.needsUpdate = true;
  haloMesh.instanceColor.needsUpdate = true;
}

function lumber(c, walked) {
  const def = CRITTERS.lavagolem, cfg = EVENTS.lavagolem, flight = leapShare(c);
  const climbing = c.id === lavaGolem.id ? clamp(1 - (lavaGolem.wake - serverNow()) / (cfg.climb * 1000), 0, 1) : 1;
  if (climbing < 1) return climb(c, climbing);
  if (!(flight > 0 && flight < 1)) c.walked += walked;
  const phase = (c.walked / cfg.stride) * Math.PI, sway = Math.sin(phase);
  if (Math.floor(c.walked / cfg.stride) !== c.steps) {
    c.steps = Math.floor(c.walked / cfg.stride);
    footfall(c, c.steps % 2 ? 1 : -1, def);
  }
  return { hop: Math.abs(sway) * 0.4, pitch: -0.08 - Math.abs(sway) * 0.04, roll: sway * 0.07, sy: 1 + Math.sin(c.t * 1.4) * 0.015 };
}

function climb(c, share) {
  const def = CRITTERS.lavagolem, near = nearness(c.p);
  if (near > 0 && Math.random() < 0.5) {
    const a = Math.random() * Math.PI * 2, side = anyTangent(c.p, tmpA), fore = tmpB.crossVectors(c.p, side);
    tmpC.copy(c.p).multiplyScalar(R + ground(c.p) + 0.2).addScaledVector(side, Math.cos(a) * def.radius).addScaledVector(fore, Math.sin(a) * def.radius);
    burst(tmpC, c.p, MAGMA[Math.floor(Math.random() * 3)], 3, 7, 1.2);
  }
  me.shake = Math.max(me.shake, near * 1.2 * (1 - share));
  const rise = smooth(0, 1, share);
  return { hop: -(1 - rise) * def.height * 1.05, pitch: -0.5 * (1 - rise), roll: Math.sin(share * 9) * 0.08 * (1 - rise), sy: 1 };
}

function footfall(c, side, def) {
  const near = nearness(c.p);
  if (near <= 0) return;
  tmpD.crossVectors(c.p, c.f).normalize();
  tmpC.copy(c.p).multiplyScalar(R + ground(c.p) + 0.2).addScaledVector(tmpD, side * def.radius * 0.45);
  burst(tmpC, c.p, '#3a2f31', 8, 4, 1.4);
  burst(tmpC, c.p, MAGMA[1], 6, 6, 0.9);
  play('lavaStep', near * 0.6);
  me.shake = Math.max(me.shake, near * 1.4);
}

function wisps(c, was) {
  const owner = roster.get(c.owner);
  if (!owner || eye.distanceTo(c.p) * R > RISE.view) return;
  const def = CRITTERS[c.key], feet = tmpA.copy(c.p).multiplyScalar(R + ground(c.p)), color = `#${soulOf(owner, 0.7).getHexString()}`;
  anyTangent(c.p, wispA);
  wispB.crossVectors(c.p, wispA);
  for (let step = was; step < Math.floor(c.rise * RISE.steps); step++) {
    const t = step / RISE.steps, reach = RISE.reach * Math.max(1, def.radius) * (1 - t * 0.5);
    for (let side = 0; side < 2; side++) {
      const spin = t * Math.PI * 5 + side * Math.PI;
      tmpB.copy(feet).addScaledVector(c.p, t * def.height * 1.4).addScaledVector(wispA, Math.cos(spin) * reach).addScaledVector(wispB, Math.sin(spin) * reach);
      drift(tmpB, tmpC.copy(c.p).multiplyScalar(2), side ? '#ffffff' : color, 0.9);
    }
  }
  if (c.rise === 1) burst(tmpB.copy(feet).addScaledVector(c.p, def.height), c.p, color, 14, 5, 0.9);
}

export function telegraph(c, mark, dashMs, landing = false) {
  if (telegraphs.has(c.id)) dropMark(telegraphs.get(c.id).mark);
  telegraphs.set(c.id, { mark, dashMs, landing });
}

export function updateTelegraphs() {
  const now = performance.now();
  for (const [id, t] of telegraphs) {
    const c = critters.get(id), since = now - c?.warnAt, fillMs = c?.warnMs + (t.landing ? t.dashMs : 0);
    if (!c || c.dying || since >= c.warnMs + t.dashMs) {
      dropMark(t.mark);
      telegraphs.delete(id);
      continue;
    }
    if (!t.landing && since < c.warnMs) placeMark(t.mark, c.p, c.f);
    setMark(t.mark, Math.min(1, since / fillMs), since < fillMs ? ringPulse() : 1);
  }
}
