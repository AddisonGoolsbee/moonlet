import * as THREE from 'three';
import { CRITTERS, CRITTER_KEYS, R, sunDirection, leapHeight } from '../shared/world.js';
import { rimMaterial, rimmed } from './models.js';
import { state } from './state.js';
import { tmpColor, scene, critters, tmpA, eventOn, tangentize, tmpB, tmpC, ground, clamp, smooth, tmpD, tmpQ, tmpM, tmpQ2, tmpS, roster } from './scene.js';
import { sunNow } from './sky.js';
import { nodeGeos, propMaterial } from './planet.js';
import { dropMark, placeMark, setMark, ringPulse } from './marks.js';
import { buildPlaces } from './places.js';
import { burst } from './effects.js';
import { play } from './sound.js';
import { nearness } from './camera.js';
import { buildCritterGeometries } from './geometry.js';

const CRITTER_MAX = 96;
const critterMeshes = {};
const critterRims = {};

const STONE_CRITTERS = new Set(['golem', 'sentinel', 'warden', 'shard', 'turret']);

const CHARGER_DASH = CRITTERS.charger.charge.speed * 0.6, DASH_LEAD_S = 0.3;

const HOP = { stride: 0.12, sprint: 0.6, slow: 0.4, fast: 0.3, push: 0.2, high: 0.95, low: 0.7, tilt: 0.55, look: 2.6 };
const tmpE = new THREE.Euler();

const telegraphs = new Map();

let critterRim;

export function initCritters() {
  critterRim = rimMaterial(0.1);
}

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
    critterRims[key] = rim;
  }
}

export function applyCritters(rows) {
  const seen = new Set();
  for (const r of rows) {
    seen.add(r[0]);
    let c = critters.get(r[0]);
    if (!c) {
      c = { id: r[0], key: CRITTER_KEYS[r[1]], p: new THREE.Vector3(r[2], r[3], r[4]), f: new THREE.Vector3(r[5], r[6], r[7]), tp: new THREE.Vector3(), tf: new THREE.Vector3(), hp: r[8], owner: r[9], flash: 0, t: Math.random() * 10, grow: 0, dying: 0, spit: 0, warnAt: 0, warnMs: 0, leapAt: 0, leapMs: 0, hop: 0, sniff: 0 };
      critters.set(c.id, c);
    }
    const at = performance.now();
    if (c.tpAt) c.speed = (c.tp.distanceTo(tmpA.set(r[2], r[3], r[4])) * R * 1000) / Math.max(1, at - c.tpAt);
    c.tpAt = at;
    c.tp.set(r[2], r[3], r[4]);
    c.tf.set(r[5], r[6], r[7]);
    if (r[8] < c.hp) {
      c.flash = 1;
      play(STONE_CRITTERS.has(c.key) ? 'hitRock' : 'hitFlesh', nearness(c.p) * 0.45);
    }
    c.hp = r[8];
  }
  for (const [id, c] of critters) if (!seen.has(id) && !c.dying) critters.delete(id);
}

export function updateCritters(dt) {
  const counts = {};
  for (const key of CRITTER_KEYS) counts[key] = 0;
  const k = 1 - Math.exp(-10 * dt);
  sunDirection(Date.now(), sunNow);
  const eclipse = eventOn('eclipse');
  for (const c of critters.values()) {
    const moved = c.dying ? 0 : c.p.distanceTo(c.tp) * R;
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
    let hop = 0, sy = 1, pitch = 0, turn = 0;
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
    if (pitch || turn) tmpQ.multiply(tmpQ2.setFromEuler(tmpE.set(-pitch, turn, 0, 'YXZ')));
    const pop = c.grow < 1 ? 1 + 3.4 * Math.pow(c.grow - 1, 3) + 2.4 * Math.pow(c.grow - 1, 2) : 1;
    const g = pop * swell * (1 + c.flash * 0.25) * (1 + c.dying * 0.7);
    tmpS.set(g * (2 - sy), g * sy, g * (2 - sy));
    const mesh = critterMeshes[c.key];
    mesh.setMatrixAt(i, tmpM.compose(tmpC, tmpQ, tmpS));
    const owner = c.owner ? roster.get(c.owner) : null;
    if (owner) tmpColor.setHSL(owner.hue / 360, 0.8, 0.62).multiplyScalar(1.6);
    else if (c.key !== 'shard' && c.key !== 'golden' && eclipse) tmpColor.setRGB(1.7, 0.7, 0.7);
    else tmpColor.setScalar(1);
    mesh.setColorAt(i, tmpColor.addScalar(c.flash * 2.5));
    counts[c.key] = i + 1;
  }
  for (const key of CRITTER_KEYS) {
    const mesh = critterMeshes[key];
    mesh.count = critterRims[key].count = counts[key];
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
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
