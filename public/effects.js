import * as THREE from 'three';
import { R, CRITTERS, critterBase, MEND } from '../shared/world.js';
import { toonMaterial } from './models.js';
import { tmpColor, tmpM, scene, ground, tmpA, tmpQ, tmpS, avatars, tmpB, tmpC, tangentize, Y_AXIS, anyTangent, tmpD, camera, critters, clamp, roster } from './scene.js';
import { hurtNodes } from './planet.js';
import { warnings, setMark, ringPulse, dropMark } from './marks.js';
import { play } from './sound.js';
import { leapShare } from './critters.js';
import { nearness, eye } from './camera.js';
import { me } from './motion.js';

const P_MAX = 420;
const particles = [];
let pNext = 0;

export const MOTE_MAX = 160, MOTE_VIEW = 70, MOTE_LIFE = 4, KNOCKOUT_MOTE_XP = 300, XP_COLOR = '#8ff0ff', LUCKY_COLOR = '#ffd84a';
const motes = [];
let moteNext = 0, moteAt = 0, moteRun = 0;

const STREAM_MAX = 140;
const streamers = [];
let streamNext = 0;
const streamSide = new THREE.Vector3(), streamFront = new THREE.Vector3();

const LEVEL_FX = { seconds: 0.8, steps: 24, turns: 11, rise: 3.4, reach: 1.15, view: 80 };
const levelFx = [];

let particleMesh, moteMesh, streamMesh;

export function initParticles() {
  particleMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.17, 0.17, 0.17), toonMaterial({}), P_MAX);
  particleMesh.frustumCulled = false;
  particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < P_MAX; i++) {
    particles.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, spin: 0, size: 1 });
    particleMesh.setColorAt(i, tmpColor.set('#ffffff'));
    particleMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
  }
  scene.add(particleMesh);
  moteMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.3), new THREE.MeshBasicMaterial(), MOTE_MAX);
  moteMesh.frustumCulled = false;
  moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < MOTE_MAX; i++) {
    motes.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, pop: 0, to: 0, size: 0 });
    moteMesh.setColorAt(i, tmpColor.set('#ffffff'));
    moteMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
  }
  scene.add(moteMesh);
  streamMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 1, 0.07), new THREE.MeshBasicMaterial({ color: '#7dffa8' }), STREAM_MAX);
  streamMesh.frustumCulled = false;
  streamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < STREAM_MAX; i++) {
    streamers.push({ a: null, turn: 0, age: 0, life: 0, reach: 0, rise: 0 });
    streamMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
  }
  scene.add(streamMesh);
}

export function healStreamer(a) {
  Object.assign(streamers[streamNext], { a, turn: Math.random() * Math.PI * 2, age: 0, life: 0.4 + Math.random() * 0.15, reach: 0.7 + Math.random() * 0.25, rise: 6 + Math.random() * 2 });
  streamNext = (streamNext + 1) % STREAM_MAX;
}

function updateStreamers(dt) {
  for (let i = 0; i < STREAM_MAX; i++) {
    const s = streamers[i];
    if (!s.a) continue;
    s.age += dt;
    if (s.age >= s.life || s.a.dead) {
      s.a = null;
      streamMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
      continue;
    }
    const { a } = s, size = a.size, turn = s.turn + s.age * 2.5;
    anyTangent(a.p, streamSide);
    streamFront.crossVectors(a.p, streamSide);
    tmpA.copy(a.av.group.position)
      .addScaledVector(a.p, (0.15 + s.age * s.rise) * size)
      .addScaledVector(streamSide, Math.cos(turn) * s.reach * size)
      .addScaledVector(streamFront, Math.sin(turn) * s.reach * size);
    tmpQ.setFromUnitVectors(Y_AXIS, a.p);
    streamMesh.setMatrixAt(i, tmpM.compose(tmpA, tmpQ, tmpS.set(1.3, 1.1 * size * Math.sin((Math.PI * s.age) / s.life), 1.3)));
  }
  streamMesh.instanceMatrix.needsUpdate = true;
}

export function burst(pos, up, color, count, speed, size = 1) {
  tmpColor.set(color);
  for (let i = 0; i < count; i++) {
    const p = particles[pNext];
    p.pos.copy(pos);
    p.vel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.5 + Math.random() * 0.6)).addScaledVector(up, speed * 0.9);
    p.life = p.max = 0.45 + Math.random() * 0.35;
    p.spin = Math.random() * 10;
    p.size = size;
    particleMesh.setColorAt(pNext, tmpColor);
    pNext = (pNext + 1) % P_MAX;
  }
  particleMesh.instanceColor.needsUpdate = true;
}

export function drift(pos, vel, color, size) {
  const p = particles[pNext];
  p.pos.copy(pos);
  p.vel.copy(vel);
  p.life = p.max = 0.3 + Math.random() * 0.15;
  p.spin = Math.random() * 10;
  p.size = size;
  particleMesh.setColorAt(pNext, tmpColor.set(color));
  particleMesh.instanceColor.needsUpdate = true;
  pNext = (pNext + 1) % P_MAX;
}

const COMET_RATE = 160;
const COMET_COLORS = ['#fff6c2', '#ffd23a', '#ff8a1a', '#ff4a0a'];

export function cometTrail(a, dt) {
  a.cometT = (a.cometT ?? 0) + dt * COMET_RATE;
  const count = Math.min(12, Math.floor(a.cometT));
  a.cometT -= count;
  const size = a.size ?? 1;
  for (let i = 0; i < count; i++) {
    tmpA.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.4 * size).add(a.av.group.position).addScaledVector(a.p, 0.9 * size);
    tmpC.copy(a.f).multiplyScalar(-(7 + Math.random() * 7)).addScaledVector(a.p, 1.5 + Math.random() * 3);
    drift(tmpA, tmpC, COMET_COLORS[Math.floor(Math.random() * COMET_COLORS.length)], (1.5 + Math.random() * 1.2) * size);
  }
  if (Math.random() < dt * 10) flashEffect(tmpA.copy(a.av.group.position).addScaledVector(a.p, 0.9 * size).addScaledVector(a.f, -0.8 * size), 0.4 * size, 1.3 * size, 0.14, '#ff9a2e');
}

export function surgeBurst(a) {
  if (!a) return;
  ringEffect(a.p, R + ground(a.p) + 0.25, 0.6, 2.6, 0.35, '#ffe9a0', false);
  play('dash', nearness(a.p) * 0.45, 1.3);
}

export function updateParticles(dt) {
  updateStreamers(dt);
  for (let i = 0; i < P_MAX; i++) {
    const p = particles[i];
    if (p.life <= 0) continue;
    p.life -= dt;
    p.vel.addScaledVector(tmpA.copy(p.pos).normalize(), -20 * dt);
    p.pos.addScaledVector(p.vel, dt);
    const s = p.life > 0 ? (p.life / p.max) * p.size : 0;
    tmpQ.setFromAxisAngle(tmpA.set(0.6, 0.7, 0.38), p.spin + p.life * 9);
    particleMesh.setMatrixAt(i, tmpM.compose(p.pos, tmpQ, tmpS.setScalar(s)));
  }
  particleMesh.instanceMatrix.needsUpdate = true;
}

export function xpMotes(pos, up, to, xp, color = XP_COLOR) {
  const mine = to === me.id;
  if (!avatars.has(to) || (!mine && eye.distanceTo(up) * R > MOTE_VIEW)) return;
  const count = Math.ceil(Math.min(14, 2 + Math.sqrt(xp) * 0.8) * (mine ? 1 : 0.5));
  tmpColor.set(color);
  for (let i = 0; i < count; i++) {
    const m = motes[moteNext];
    m.pos.copy(pos);
    m.vel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 4).addScaledVector(up, 6 + Math.random() * 3);
    m.age = 0;
    m.pop = 0.2 + i * 0.03;
    m.to = to;
    m.size = 0.85 + Math.min(1, xp / 200) * 0.6;
    moteMesh.setColorAt(moteNext, tmpColor);
    moteNext = (moteNext + 1) % MOTE_MAX;
  }
  moteMesh.instanceColor.needsUpdate = true;
}

function moteLanded(a, chest) {
  drift(chest, tmpA.copy(a.p).multiplyScalar(2.5), '#ffffff', 0.7);
  if (a.id !== me.id) return;
  const now = performance.now();
  if (now - moteAt < 45) return;
  moteRun = now - moteAt < 500 ? Math.min(12, moteRun + 1) : 0;
  moteAt = now;
  play('xp', 0.3, 1 + moteRun * 0.05);
}

export function updateMotes(dt) {
  for (let i = 0; i < MOTE_MAX; i++) {
    const m = motes[i];
    if (m.size <= 0) continue;
    const a = avatars.get(m.to), up = tmpA.copy(m.pos).normalize();
    m.age += dt;
    let alt = m.pos.length();
    if (!a || a.dead || m.age > MOTE_LIFE) {
      m.size = 0;
    } else if (m.age < m.pop) {
      m.vel.addScaledVector(up, -22 * dt);
      m.pos.addScaledVector(m.vel, dt);
      alt = m.pos.length();
    } else {
      const chest = tmpB.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size);
      const gap = tmpC.subVectors(chest, m.pos), left = gap.length(), step = (14 + 110 * (m.age - m.pop)) * dt;
      if (left <= step + 0.5) {
        m.size = 0;
        moteLanded(a, chest);
      } else {
        const share = step / left;
        m.pos.addScaledVector(tangentize(gap, up), step);
        alt += (chest.length() - alt) * share;
      }
    }
    if (m.size > 0) {
      up.copy(m.pos).normalize();
      m.pos.setLength(Math.max(alt, R + ground(up) + 0.35));
    }
    tmpQ.setFromAxisAngle(tmpA.set(0.6, 0.7, 0.38), m.age * 9 + i);
    moteMesh.setMatrixAt(i, tmpM.compose(m.pos, tmpQ, tmpS.setScalar(m.size)));
  }
  moteMesh.instanceMatrix.needsUpdate = true;
}

export function levelUp(a) {
  const mine = a.id === me.id;
  play('levelUp', mine ? 1 : nearness(a.p) * 0.4);
  if (!mine && eye.distanceTo(a.p) * R > LEVEL_FX.view) return;
  const alt = R + ground(a.p);
  a.av.cheer();
  ringEffect(a.p, alt + 0.25, 0.5, 3.8 * a.size, 0.55, '#ffd84a', false);
  const pillar = effect('pillar', 0.7 * a.size, 1.3 * a.size, 0.75, '#ffe066', false);
  pillar.position.copy(a.p).multiplyScalar(alt);
  pillar.quaternion.setFromUnitVectors(Y_AXIS, a.p);
  levelFx.push({ a, t: 0 });
}

export function updateLevelFx(dt) {
  for (let i = levelFx.length - 1; i >= 0; i--) {
    const fx = levelFx[i], { a } = fx, feet = a.av.group.position, was = Math.floor(fx.t * LEVEL_FX.steps);
    fx.t += dt / LEVEL_FX.seconds;
    anyTangent(a.p, tmpD);
    tmpC.crossVectors(a.p, tmpD);
    for (let step = was; step < Math.min(LEVEL_FX.steps, Math.floor(fx.t * LEVEL_FX.steps)); step++) {
      const t = step / LEVEL_FX.steps;
      for (let side = 0; side < 2; side++) {
        const turn = t * LEVEL_FX.turns + side * Math.PI, reach = LEVEL_FX.reach * a.size;
        tmpB.copy(feet).addScaledVector(a.p, t * LEVEL_FX.rise * a.size).addScaledVector(tmpD, Math.cos(turn) * reach).addScaledVector(tmpC, Math.sin(turn) * reach);
        drift(tmpB, tmpA.copy(a.p).multiplyScalar(1.5), side ? '#ffffff' : '#ffe066', 1.1);
      }
    }
    if (fx.t < 1) continue;
    tmpB.copy(feet).addScaledVector(a.p, LEVEL_FX.rise * a.size);
    burst(tmpB, a.p, '#ffe066', 22, 6, 1.1);
    burst(tmpB, a.p, '#ffffff', 8, 8, 0.8);
    levelFx.splice(i, 1);
  }
}

const PILLAR_HEIGHT = 7;

const rings = [];
export const bolts = [];
export const BOLT_KINKS = 7;
const BOLT_S = 0.4;
const BOLT_LAYERS = [[0.6, [0.08, 0.09, 0.22, 0.6]], [0.4, [1, 0.86, 0.12, 1]], [0.15, [1, 1, 0.92, 1]]];
const effectPool = { ring: [], flash: [], ball: [], pillar: [] };

const AILMENT_S = 0.03;
let ailmentT = 0;

const BAR_MAX = 72;
const camRight = new THREE.Vector3(), camDown = new THREE.Vector3(), barDir = new THREE.Vector3();
let barCount = 0;

let ballGeo, pillarGeo, EFFECTS, barGeo, barBack, barFill;
export let ringGeo, discGeo;

export function initEffects() {
  ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  ballGeo = new THREE.IcosahedronGeometry(1, 2);
  pillarGeo = new THREE.CylinderGeometry(0.85, 0.85, PILLAR_HEIGHT, 20, 1, true).translate(0, PILLAR_HEIGHT / 2, 0);
  pillarGeo.setAttribute('color', new THREE.Float32BufferAttribute(pillarGeo.attributes.position.array.map((_, i, all) => 0.8 * (1 - all[i - (i % 3) + 1] / PILLAR_HEIGHT)), 3));
  discGeo = new THREE.CircleGeometry(1, 40);
  EFFECTS = {
    ring: { geo: ringGeo, look: { side: THREE.DoubleSide } },
    flash: { geo: new THREE.IcosahedronGeometry(1, 2), look: { blending: THREE.AdditiveBlending } },
    ball: { geo: ballGeo, look: {} },
    pillar: { geo: pillarGeo, look: { blending: THREE.AdditiveBlending, vertexColors: true } },
  };
  barGeo = new THREE.PlaneGeometry(1, 1);
  barBack = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: '#1a2138', transparent: true, depthWrite: false }), BAR_MAX);
  barFill = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }), BAR_MAX);
  for (const mesh of [barBack, barFill]) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.renderOrder = 6;
    scene.add(mesh);
  }
  barFill.renderOrder = 7;
  barFill.setColorAt(0, tmpColor.set('#ffffff'));
}

export function effect(kind, from, to, seconds, color, hold) {
  const mesh = effectPool[kind].pop() ?? new THREE.Mesh(EFFECTS[kind].geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...EFFECTS[kind].look }));
  mesh.material.color.set(color);
  mesh.material.opacity = 0.9;
  mesh.scale.setScalar(from);
  scene.add(mesh);
  rings.push({ mesh, kind, from, to, t: 0, seconds, hold });
  return mesh;
}

export function ringEffect(dir, altitude, from, to, seconds, color, hold) {
  const mesh = effect('ring', from, to, seconds, color, hold);
  mesh.position.copy(dir).multiplyScalar(altitude);
  mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
}

export function flashEffect(pos, from, to, seconds, color) {
  effect('flash', from, to, seconds, color, false).position.copy(pos);
}

// A lightning bolt as ribbons turned to face the camera: a dark rim, a yellow body and a white core.
export function boltMesh(line) {
  const n = line.length, spots = [], tints = [], faces = [];
  BOLT_LAYERS.forEach(([half, tint], layer) => {
    for (let i = 0; i < n; i++) {
      const along = tmpA.subVectors(line[Math.min(n - 1, i + 1)], line[Math.max(0, i - 1)]);
      const side = tmpC.subVectors(camera.position, line[i]).cross(along).normalize().multiplyScalar(i === 0 || i === n - 1 ? half * 0.4 : half);
      spots.push(line[i].x + side.x, line[i].y + side.y, line[i].z + side.z, line[i].x - side.x, line[i].y - side.y, line[i].z - side.z);
      tints.push(...tint, ...tint);
      const v = (layer * n + i) * 2;
      if (i < n - 1) faces.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tints, 4));
  geo.setIndex(faces);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
}

export function updateRings(dt) {
  for (let i = warnings.length - 1; i >= 0; i--) {
    const w = warnings[i];
    w.t += dt / w.seconds;
    setMark(w.mark, w.t, ringPulse());
    if (w.t < 1) continue;
    dropMark(w.mark);
    warnings.splice(i, 1);
  }
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.t += dt / r.seconds;
    const k = Math.min(1, r.t);
    r.mesh.scale.setScalar(r.from + (r.to - r.from) * (1 - (1 - k) * (1 - k)));
    r.mesh.material.opacity = r.hold ? 0.45 + Math.sin(r.t * 40) * 0.25 : 0.9 * (1 - k);
    if (r.t < 1) continue;
    scene.remove(r.mesh);
    effectPool[r.kind].push(r.mesh);
    rings.splice(i, 1);
  }
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    b.t += dt / BOLT_S;
    b.mesh.material.opacity = Math.min(1, 2 - 2 * b.t) * (Math.random() < 0.25 ? 0.5 : 1);
    if (b.t < 1) continue;
    scene.remove(b.mesh);
    b.mesh.geometry.dispose();
    b.mesh.material.dispose();
    bolts.splice(i, 1);
  }
}

export function updateAilments(dt, now) {
  ailmentT += dt;
  const puffs = Math.min(4, Math.floor(ailmentT / AILMENT_S));
  if (!puffs) return;
  ailmentT -= puffs * AILMENT_S;
  const flare = (dir, top, width, burning, chilled) => {
    if (!burning && !chilled) return;
    tmpB.copy(dir).normalize();
    for (let i = 0; i < puffs; i++) {
      tmpA.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(width).addScaledVector(tmpB, R + ground(tmpB) + top * (0.2 + Math.random() * 0.7));
      if (burning) drift(tmpA, tmpC.copy(tmpB).multiplyScalar(6 + Math.random() * 4), Math.random() < 0.5 ? '#ff5a14' : '#ffc23a', 2.8);
      if (chilled) drift(tmpA, tmpC.copy(tmpB).multiplyScalar(3 + Math.random() * 3), Math.random() < 0.5 ? '#9fdcff' : '#ffffff', 2.2);
    }
    if (Math.random() < puffs * AILMENT_S * 4) flashEffect(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + top * 0.5), width * 0.4, width * 0.9, 0.25, burning ? '#ff7a2e' : '#9fdcff');
  };
  for (const c of critters.values()) {
    if (!(c.burnUntil > now) && !(c.chillUntil > now)) continue;
    const def = CRITTERS[c.key];
    flare(c.p, critterBase(def, leapShare(c)) + def.height, 2 * def.radius, c.burnUntil > now, c.chillUntil > now);
  }
  for (const a of avatars.values()) if (a.burning && !a.dead) flare(a.p, a.y + 1.6 * a.size, 1.2 * a.size, true, false);
}

function drawBar(dir, altitude, frac, width, color, thick = 1) {
  if (barCount >= BAR_MAX || eye.distanceTo(dir) * R > 48) return;
  tmpC.copy(dir).multiplyScalar(altitude);
  barBack.setMatrixAt(barCount, tmpM.compose(tmpC, camera.quaternion, tmpS.set(width + 0.1 * thick, 0.24 * thick, 1)));
  tmpC.addScaledVector(camRight, -(1 - frac) * width * 0.5).addScaledVector(dir, 0.001);
  barFill.setMatrixAt(barCount, tmpM.compose(tmpC, camera.quaternion, tmpS.set(Math.max(0.02, width * frac), 0.14 * thick, 1)));
  barFill.setColorAt(barCount, tmpColor.set(color));
  barCount++;
}

export function updateBars() {
  barCount = 0;
  camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const now = performance.now();
  for (const c of critters.values()) {
    const def = CRITTERS[c.key], max = def.hp, away = eye.distanceTo(c.p) * R;
    if (c.key === 'shard' || c.key === 'golden' || c.dying || away > 34) continue;
    const hostile = !c.owner && (def.touch > 0 || def.shoot);
    if (c.hp >= max && !(hostile && away < 22)) continue;
    drawBar(c.p, R + ground(c.p) + critterBase(def, leapShare(c)) + def.height + 0.9, clamp(c.hp / max, 0, 1), 0.9 + def.radius, c.owner === me.id ? '#5fe08a' : c.owner ? '#ffd84a' : '#ff4d6d');
  }
  for (const v of hurtNodes) {
    const mended = v.type.hp * MEND.rate * Math.max(0, (now - v.hurtAt) / 1000 - MEND.delay);
    if (v.hp <= 0 || v.hp + mended >= v.type.hp) {
      hurtNodes.delete(v);
      continue;
    }
    if (now < v.mineUntil || eye.distanceTo(v.dir) * R < 30) drawBar(v.dir, R + v.node.h + v.type.height * v.scale + 0.6, (v.hp + mended) / v.type.hp, 1.1, '#ffd84a');
  }
  camDown.set(0, -1, 0).applyQuaternion(camera.quaternion);
  for (const a of avatars.values()) {
    const info = roster.get(a.id);
    if (!info || a.id === me.id || a.dead || a.pilot || a.under || a.hp >= info.maxHp) continue;
    barDir.copy(a.p).addScaledVector(tangentize(tmpD.copy(camDown), a.p), (0.9 * a.size) / R).normalize();
    const frac = clamp(a.hp / info.maxHp, 0, 1);
    drawBar(barDir, R + Math.max(a.base, ground(barDir)) + 0.3, frac, 1.5 * a.size, frac > 0.6 ? '#7fe283' : frac > 0.3 ? '#ffcf3f' : '#ff4d6d', 1.5);
  }
  barBack.count = barFill.count = barCount;
  barBack.instanceMatrix.needsUpdate = barFill.instanceMatrix.needsUpdate = true;
  barFill.instanceColor.needsUpdate = true;
}
