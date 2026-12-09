import * as THREE from 'three';
import { EVENTS, PLACE_SCALE, PLACES, R, CRITTERS } from '../shared/world.js';
import { hud } from './hud.js';
import { scene, tmpA, tmpB, tangentize, roster, ground, orient, Y_AXIS, serverNow, clamp, avatars, timed, anyTangent, tmpColor, eventOn, camera, tmpC, critters } from './scene.js';
import { moon, softTexture } from './sky.js';
import { nodeGeos, propMaterial } from './planet.js';
import { ringMark, RING_GOLD, dropMark, RING_RED, setMark, ringPulse, keepMark, ringFor } from './marks.js';
import { placeGeos } from './places.js';
import { burst, ringEffect, discGeo, effect } from './effects.js';
import { play } from './sound.js';
import { LASER } from './shots.js';
import { nearness, eye } from './camera.js';
import { guide } from './ui.js';
import { me } from './motion.js';
import { buildCritterGeometries } from './geometry.js';
import { addCrack } from './quake.js';

export const meteors = new Map();

export const hill = { ring: null, dir: new THREE.Vector3() };

export const boss = { pilot: 0, state: 0, dir: new THREE.Vector3(0, 1, 0), heading: new THREE.Vector3(1, 0, 0), hp: 0, maxHp: 1, awake: 0, hiddenUntil: 0, scale: 3 };

const CRASH_WARN_S = 5;
export const ship = { state: 0, dir: new THREE.Vector3(0, 1, 0), pilot: 0, fuel: 0, mesh: null, alt: 0, rayUntil: 0, rayHot: 0, rayAt: 0, pad: null, wreck: null, scorch: null };

let deathRay;

export function initShip() {
  deathRay = new THREE.Mesh(
    new THREE.CylinderGeometry(0.7, EVENTS.ship.ray.radius, EVENTS.ship.altitude, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: LASER, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
  );
  deathRay.visible = false;
  scene.add(deathRay);
}

export function startHill(p) {
  endHill();
  hill.dir.set(p[0], p[1], p[2]).normalize();
  hill.ring = ringMark(hill.dir, EVENTS.hill.radius * PLACE_SCALE, RING_GOLD);
}

export function endHill() {
  if (!hill.ring) return;
  dropMark(hill.ring);
  hill.ring = null;
}

export function applyBoss(b) {
  if (!b) {
    if (boss.state) hud.hideBoss();
    boss.state = 0;
    return;
  }
  boss.state = b[0];
  tmpA.set(b[1], b[2], b[3]).normalize();
  if (tmpA.distanceToSquared(boss.dir) > 1e-10) {
    tmpB.copy(tmpA).sub(boss.dir);
    boss.heading.lerp(tangentize(tmpB, tmpA), 0.2);
  }
  boss.dir.copy(tmpA);
  boss.hp = b[4];
  boss.maxHp = b[5];
  if ((b[6] || 0) !== boss.pilot) {
    boss.pilot = b[6] || 0;
    moon.setPiloted(boss.pilot > 0);
  }
  if (boss.state === 3) hud.hideBoss();
  else hud.setBoss(boss.pilot ? `${roster.get(boss.pilot)?.name || 'Someone'} the Moon` : 'The Moon', boss.hp, boss.maxHp, 'moonface');
}

export function updateMoon(dt, now) {
  const t = Date.now() / 1000, m = t * ((Math.PI * 2) / 140);
  const landed = boss.state === 1 || boss.state === 2;
  if (landed) tmpA.copy(boss.dir).multiplyScalar(R + ground(boss.dir) + EVENTS.moon.radius + 1.5 + Math.sin(t * 1.3) * 0.4);
  else tmpA.set(Math.cos(m) * 300, Math.sin(m * 0.7) * 90, Math.sin(m) * 300);
  moon.group.visible = now >= boss.hiddenUntil;
  const k = 1 - Math.exp(-dt * (boss.state === 2 ? 5 : 1.1));
  moon.group.position.lerp(tmpA, k);
  boss.scale += ((landed ? 1 : 3) - boss.scale) * k;
  moon.group.scale.setScalar(boss.scale);
  boss.awake += ((landed ? 1 : 0) - boss.awake) * Math.min(1, dt * 1.6);
  moon.setAwake(boss.awake);
  tmpB.copy(moon.group.position).normalize();
  if (!landed) boss.heading.applyAxisAngle(tmpB, dt * 0.1);
  tangentize(boss.heading, tmpB);
  orient(moon.group, tmpB, boss.heading);
  moon.update(dt);
}

export function addMeteor(m) {
  if (m.q) return addCrack(m);
  const dir = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize();
  const base = R + ground(dir) + 0.3;
  const hurl = m.from && new THREE.Vector3(m.from[0], m.from[1], m.from[2]).normalize(), { bomb } = EVENTS.lavagolem;
  lavaRock ??= new THREE.MeshBasicMaterial({ color: '#ffb070', vertexColors: true });
  const rock = new THREE.Mesh(m.pod ? placeGeos.pod : nodeGeos.rock, hurl ? lavaRock : propMaterial);
  if (m.pod) rock.quaternion.setFromUnitVectors(Y_AXIS, dir);
  const radius = m.pod ? 2.5 : hurl ? bomb.radius : m.fire ? PLACES.volcano.spit.radius : m.big ? EVENTS.meteor.finaleRadius : EVENTS.meteor.radius;
  rock.scale.setScalar(m.pod ? 1 : m.big ? 4 : hurl ? 1.6 : 1.2);
  scene.add(rock);
  const warn = m.pod ? 1 : hurl ? bomb.warn : m.fire ? PLACES.volcano.spit.warn : m.big ? EVENTS.meteor.finaleWarn : EVENTS.meteor.warn;
  meteors.set(m.id, { dir, base, mark: ringMark(dir, radius, RING_RED), rock, big: Boolean(m.big), pod: Boolean(m.pod), hurl, at: m.at, from: m.at - warn * 1000 });
  if (hurl) play('lavaRoar', nearness(hurl));
}

const HURL_LIFT = CRITTERS.lavagolem.height, HURL_ARC = 14;
let lavaRock;

function hurlAt(m, k) {
  tmpA.copy(m.hurl).lerp(m.dir, k).normalize();
  const floor = (R + ground(m.hurl) + HURL_LIFT) * (1 - k) + m.base * k;
  m.rock.position.copy(tmpA).multiplyScalar(floor + 4 * k * (1 - k) * HURL_ARC);
}

export function updateMeteors() {
  const now = serverNow();
  for (const [id, m] of meteors) {
    const k = clamp((now - m.from) / (m.at - m.from), 0, 1);
    setMark(m.mark, k, ringPulse());
    if (m.hurl) hurlAt(m, k);
    else m.rock.position.copy(m.dir).multiplyScalar(m.base + (1 - k) * (m.big ? 160 : 70));
    if (!m.pod) m.rock.rotation.set(now / 300, now / 210, 0);
    if (Math.random() < (m.hurl ? 1 : 0.5)) burst(m.rock.position, m.dir, '#ff9a3d', m.hurl ? 2 : 1, 2);
    if (now < m.at) continue;
    if (now - m.at < 500) {
      tmpA.copy(m.dir).multiplyScalar(m.base + 0.5);
      burst(tmpA, m.dir, '#ff7a2e', m.big ? 70 : 22, m.big ? 18 : 9, m.big ? 3 : 1.6);
      burst(tmpA, m.dir, '#8d939c', m.big ? 40 : 12, m.big ? 12 : 6, m.big ? 2.4 : 1.3);
      const v = m.big ? Math.max(0.5, nearness(m.dir)) : nearness(m.dir);
      play(m.big ? 'meteorFinale' : 'meteorImpact', v);
      me.shake = Math.max(me.shake, v * (m.big ? 4 : 2.2));
    }
    dropMark(m.mark);
    scene.remove(m.rock);
    meteors.delete(id);
  }
}

function updatePrey() {
  let prey = null, best = Infinity;
  if (me.pilot && !me.dead) {
    for (const a of avatars.values()) {
      const gap = me.p.distanceToSquared(a.p);
      if (a.id === me.id || a.dead || a.pilot || gap >= best) continue;
      best = gap;
      prey = a;
    }
  }
  guide('prey', prey ? prey.p : me.p, prey !== null);
}

export function applyShip(row) {
  if (!row) {
    ship.state = 0;
    return;
  }
  ship.state = row[0];
  ship.dir.set(row[1], row[2], row[3]).normalize();
  ship.pilot = row[4];
  ship.fuel = row[5];
}

export function updateShip(dt, now) {
  ship.mesh.visible = ship.state > 0;
  guide('ship', ship.dir, ship.state === 1 || ship.state === 2);
  updatePrey();
  deathRay.visible = ship.state === 3 && serverNow() < ship.rayUntil;
  const pilot = ship.state === 3 ? avatars.get(ship.pilot) : null, server = serverNow();
  const left = pilot && timed.has('ship') ? (timed.get('ship').until - server) / 1000 : Infinity;
  ship.pad = keepMark(ship.pad, ship.state === 2, ship.dir, EVENTS.ship.board, RING_GOLD);
  ship.wreck = keepMark(ship.wreck, left <= CRASH_WARN_S, pilot?.p, EVENTS.ship.crashRadius, ringFor(ship.pilot));
  ship.scorch = keepMark(ship.scorch, Boolean(pilot) && deathRay.visible, pilot?.p, EVENTS.ship.ray.radius, ringFor(ship.pilot));
  if (ship.wreck) setMark(ship.wreck, 1 - left / CRASH_WARN_S, ringPulse());
  if (ship.scorch) setMark(ship.scorch, server < ship.rayHot ? 1 - (ship.rayHot - server) / (EVENTS.ship.ray.warm * 1000) : 0, server < ship.rayHot ? ringPulse() : 1);
  if (!ship.mesh.visible) return;
  const dir = pilot ? pilot.p : ship.dir;
  ship.alt += ((pilot ? EVENTS.ship.altitude : 0) - ship.alt) * Math.min(1, dt * 2.5);
  ship.mesh.position.copy(dir).multiplyScalar(R + ground(dir) + ship.alt + (pilot ? Math.sin(now / 300) * 0.5 : 0));
  tmpA.copy(pilot ? pilot.f : anyTangent(dir, tmpB));
  tangentize(tmpA, dir);
  orient(ship.mesh, dir, tmpA);
  ship.mesh.rotateY(now / 900);
  if (!deathRay.visible) return;
  const floor = R + ground(dir);
  deathRay.position.copy(dir).multiplyScalar(floor + ship.alt / 2);
  deathRay.quaternion.setFromUnitVectors(Y_AXIS, dir);
  const hot = serverNow() >= ship.rayHot, wide = hot ? 1 : 0.12;
  deathRay.scale.set(wide, Math.max(0.01, ship.alt / EVENTS.ship.altitude), wide);
  deathRay.material.opacity = hot ? 0.34 + Math.sin(now / 28) * 0.1 : 0.5 + Math.sin(now / 20) * 0.3;
  if (hot) burst(tmpB.copy(dir).multiplyScalar(floor + 0.4), dir, LASER, 3, 9, 1.2);
  if (now < ship.rayAt) return;
  ship.rayAt = now + 180;
  if (hot) ringEffect(dir, floor + 0.3, 0.6, EVENTS.ship.ray.radius, 0.3, LASER, false);
}

const MOTES = 220;
const MOTE_COLORS = ['#a26bff', '#ff9a3d', '#ffe2b0', '#7a3cff'];
export const hole = { dir: new THREE.Vector3(), group: null, disk: null, rim: null, floor: null, edge: null, motes: null, seeds: [] };

export const giantMark = { id: 0 };

export const lavaGolem = { id: 0, maxHp: 1, wake: 0, hp: 0, shown: false };

export function updateLava() {
  const c = critters.get(lavaGolem.id), on = Boolean(c) && !c.dying, moonUp = boss.state === 1 || boss.state === 2;
  guide('lava', on ? c.p : me.p, on);
  const show = on && !moonUp;
  if (show && (c.hp !== lavaGolem.hp || !lavaGolem.shown)) hud.setBoss('Lava golem', c.hp, lavaGolem.maxHp, 'lavaface');
  else if (!show && lavaGolem.shown && !moonUp) hud.hideBoss();
  lavaGolem.shown = show;
  lavaGolem.hp = on ? c.hp : 0;
}

export function golemBurst(p, big) {
  const dir = tmpB.set(p[0], p[1], p[2]).normalize(), at = tmpA.copy(dir).multiplyScalar(R + ground(dir) + 3);
  burst(at, dir, '#ff7a2e', big ? 80 : 30, big ? 16 : 9, big ? 2.6 : 1.8);
  burst(at, dir, '#ffc04a', big ? 40 : 14, big ? 12 : 7, 2);
  burst(at, dir, '#3a2f31', big ? 60 : 40, big ? 10 : 7, 2.2);
  if (big) ringEffect(dir, R + ground(dir) + 0.4, 1, 12, 0.7, '#ff7a2e', false);
  const near = nearness(dir);
  me.shake = Math.max(me.shake, near * (big ? 3.5 : 1.5));
  return near;
}

export const potato = { id: 0, mesh: null, halo: null, heated: null, pos: new THREE.Vector3(), start: new THREE.Vector3(), tossAt: -Infinity, drop: false, caught: true, beat: 0, spark: 0, count: 0, ring: null };
const potatoCount = document.getElementById('potato-count'), potatoHeat = document.getElementById('potato-heat');
const FUSE = new THREE.Vector3(0.11, 1.34, 0), SPARKS = ['#ffd34a', '#ff6a2b', '#fff6c4'];

let holeDisk;

export function initBlackhole() {
  holeDisk = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float uTime; varying vec2 vUv;
      void main() {
        vec2 q = vUv - 0.5;
        float r = length(q) * 2.0, a = atan(q.y, q.x);
        float arms = 0.5 + 0.5 * sin(a * 3.0 - r * 16.0 + uTime * 7.0);
        vec3 col = mix(vec3(1.0, 0.62, 0.22), vec3(0.55, 0.22, 1.0), smoothstep(0.3, 0.9, r));
        float body = smoothstep(0.24, 0.34, r) * (1.0 - smoothstep(0.7, 1.0, r));
        gl_FragColor = vec4(col * (0.7 + arms), body * (0.35 + 0.65 * arms));
      }`,
  });
}

function buildHole() {
  hole.group = new THREE.Group();
  hole.group.add(new THREE.Mesh(new THREE.SphereGeometry(1.6, 28, 18), new THREE.MeshBasicMaterial({ color: '#000000' })));
  hole.group.add(new THREE.Mesh(new THREE.SphereGeometry(2.4, 28, 18), new THREE.MeshBasicMaterial({ color: '#7a3cff', transparent: true, opacity: 0.4, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending })));
  hole.disk = new THREE.Mesh(discGeo, holeDisk);
  hole.group.add(hole.disk);
  const pos = new Float32Array(MOTES * 3), col = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i++) {
    hole.seeds.push({ a: Math.random() * Math.PI * 2, r: 2 + Math.random() * 26, y: (Math.random() - 0.3) * 6 });
    tmpColor.set(MOTE_COLORS[i % MOTE_COLORS.length]).toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  hole.motes = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  hole.motes.frustumCulled = false;
  hole.group.add(hole.motes);
  hole.rim = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: '#ffc27a', transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  hole.floor = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color: '#12051f', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  scene.add(hole.group, hole.rim, hole.floor);
}

export function startBlackhole(p) {
  if (!hole.group) buildHole();
  hole.dir.set(p[0], p[1], p[2]).normalize();
  const floor = R + ground(hole.dir);
  hole.group.position.copy(hole.dir).multiplyScalar(floor + 3.4);
  hole.group.quaternion.setFromUnitVectors(Y_AXIS, hole.dir);
  hole.floor.position.copy(hole.dir).multiplyScalar(floor + 0.2);
  hole.floor.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), hole.dir);
  if (hole.edge) dropMark(hole.edge);
  hole.edge = ringMark(hole.dir, EVENTS.blackhole.core, RING_RED);
  ringEffect(hole.dir, floor + 0.3, 1, 26, 1.2, '#a26bff', false);
  me.shake = Math.max(me.shake, nearness(hole.dir) * 2);
}

export function endBlackhole() {
  if (!hole.group) return;
  tmpB.copy(hole.dir);
  burst(hole.group.position, tmpB, '#ffffff', 40, 14, 1.8);
  burst(hole.group.position, tmpB, '#a26bff', 50, 10, 1.6);
  ringEffect(hole.dir, R + ground(hole.dir) + 0.3, 1, 18, 0.6, '#ffc27a', false);
  play('warpOut', Math.max(0.4, nearness(hole.dir)));
  me.shake = Math.max(me.shake, nearness(hole.dir) * 3);
}

export function holeStrength() {
  const cfg = EVENTS.blackhole, left = (timed.get('blackhole').until - serverNow()) / 1000;
  return clamp(Math.min(cfg.duration - left, left) / cfg.grow, 0, 1);
}

export function updateBlackhole(dt, now) {
  const on = eventOn('blackhole');
  guide('blackhole', hole.dir, on);
  if (!hole.group) return;
  for (const mesh of [hole.group, hole.rim, hole.floor]) mesh.visible = on;
  if (!on && hole.edge) {
    dropMark(hole.edge);
    hole.edge = null;
  }
  if (!on) return;
  const cfg = EVENTS.blackhole, k = holeStrength(), left = (timed.get('blackhole').until - serverNow()) / 1000;
  const s = left > cfg.duration / 2 ? 1 + 3.4 * Math.pow(k - 1, 3) + 2.4 * Math.pow(k - 1, 2) : k * k;
  const t = now / 1000;
  holeDisk.uniforms.uTime.value = t;
  hole.group.scale.setScalar(Math.max(0.001, s));
  hole.disk.scale.setScalar(7.5);
  hole.disk.rotation.set(-Math.PI / 2 + 0.25, 0, t * 1.4);
  hole.rim.position.copy(hole.group.position);
  hole.rim.quaternion.copy(camera.quaternion);
  hole.rim.scale.setScalar(Math.max(0.001, s * (1.9 + 0.08 * Math.sin(t * 9))));
  hole.floor.scale.setScalar(Math.max(0.001, cfg.core * s));
  const pos = hole.motes.geometry.attributes.position;
  hole.seeds.forEach((m, i) => {
    m.r -= dt * (1.2 + 26 / (m.r + 1));
    m.a += dt * (0.5 + 14 / (m.r + 0.5));
    m.y -= m.y * Math.min(1, dt * 1.2);
    if (m.r < 1.7) Object.assign(m, { a: Math.random() * Math.PI * 2, r: 8 + Math.random() * 20, y: (Math.random() - 0.3) * 6 });
    pos.setXYZ(i, Math.cos(m.a) * m.r, m.y, Math.sin(m.a) * m.r);
  });
  pos.needsUpdate = true;
  if (me.playing && !me.dead) me.shake = Math.max(me.shake, clamp(1 - (me.p.distanceTo(hole.dir) * R) / cfg.shake, 0, 1) * 0.7 * k);
}

export function updateGiant() {
  const a = giantMark.id && eventOn('giant') ? avatars.get(giantMark.id) : null;
  const show = Boolean(a && !a.dead && !a.pilot);
  guide('giant', show ? a.p : me.p, show && a.id !== me.id);
}

export function updatePotato(dt, now) {
  if (!potato.mesh) {
    potato.mesh = new THREE.Mesh(buildCritterGeometries().popper, propMaterial);
    potato.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTexture([[64, 64, 64, 1]]), color: '#ff3b2e', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(potato.mesh, potato.halo);
  }
  const holder = potato.id && avatars.get(potato.id);
  const on = Boolean(holder && !holder.dead && eventOn('potato')), mine = on && potato.id === me.id;
  potato.mesh.visible = potato.halo.visible = on;
  if (potato.heated && potato.heated !== holder) potato.heated.av.setHeat(0);
  potato.heated = on ? holder : null;
  potatoHeat.style.opacity = '0';
  potatoCount.style.display = 'none';
  potato.ring = keepMark(potato.ring, on, holder?.p, EVENTS.potato.near, RING_RED);
  if (!on) {
    potato.count = 0;
    return;
  }
  const left = (timed.get('potato').until - serverNow()) / 1000, u = clamp(1 - left / EVENTS.potato.duration, 0, 1);
  setMark(potato.ring, u, ringPulse());
  const before = potato.beat;
  potato.beat += dt * (1 + 7 * u * u * u);
  const pulse = Math.exp(-(potato.beat % 1) * 5), loud = mine ? 0.8 : nearness(holder.p) * 0.6;
  if (Math.floor(potato.beat) > Math.floor(before)) play('potatoTick', loud, 1 + u * 0.5);

  tmpC.copy(holder.av.group.position).addScaledVector(holder.p, 3.2 * holder.size);
  const k = Math.max(0, now - potato.tossAt) / (potato.drop ? 600 : 350);
  if (k < 1) potato.pos.lerpVectors(potato.start, tmpC, potato.drop ? k * k : k).addScaledVector(holder.p, potato.drop ? 0 : 4 * k * (1 - k) * (1.5 + potato.start.distanceTo(tmpC) * 0.25));
  else potato.pos.copy(tmpC);
  if (k >= 1 && !potato.caught) {
    potato.caught = true;
    burst(potato.pos, holder.p, '#ff6a2b', 14, 6, 0.9);
    burst(potato.pos, holder.p, '#ffd34a', 8, 5, 0.7);
    holder.av.flash();
  }
  potato.mesh.position.copy(potato.pos);
  orient(potato.mesh, holder.p, holder.f);
  if (k < 1) potato.mesh.rotateX(k * Math.PI * 4);
  potato.mesh.scale.setScalar(1.1 + 0.35 * pulse * (0.3 + 0.7 * u));
  potato.mesh.updateMatrixWorld();
  potato.spark += dt * (14 + 40 * u);
  for (; potato.spark >= 1; potato.spark--) burst(tmpA.copy(FUSE).applyMatrix4(potato.mesh.matrixWorld), holder.p, SPARKS[Math.floor(Math.random() * 3)], 1, 2 + 3 * u, 0.45);

  holder.av.setHeat((0.2 + 0.6 * u) * (0.35 + 0.65 * pulse));
  potato.halo.position.copy(holder.av.group.position).addScaledVector(holder.p, holder.size);
  potato.halo.scale.setScalar((3.2 + 1.8 * pulse * (0.4 + u)) * holder.size);
  potato.halo.material.opacity = (0.2 + 0.4 * u) * (0.4 + 0.6 * pulse);
  if (mine) potatoHeat.style.opacity = ((0.2 + 0.8 * u * u) * (0.45 + 0.55 * pulse)).toFixed(3);

  const n = left <= 5 ? Math.max(1, Math.ceil(left)) : 0;
  if (n !== potato.count && n) {
    potatoCount.textContent = n;
    potatoCount.dataset.n = n;
    potatoCount.animate([{ scale: 2.2, opacity: 0.2 }, { scale: 1, opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.34, 1.56, .64, 1)' });
    play('countdownTick', loud * 1.2, 1 + (5 - n) * 0.12);
  }
  potato.count = n;
  tmpA.copy(holder.av.group.position).addScaledVector(holder.p, 5.2 * holder.size).project(camera);
  if (!n || tmpA.z > 1) return;
  potatoCount.style.display = '';
  potatoCount.style.left = `${(tmpA.x * 0.5 + 0.5) * window.innerWidth}px`;
  potatoCount.style.top = `${(-tmpA.y * 0.5 + 0.5) * window.innerHeight}px`;
}

function fireball(pos, to, seconds, color) {
  effect('ball', 0.4, to, seconds, color, false).position.copy(pos);
}

export function potatoBlast(dir, r) {
  const g = R + ground(dir), at = dir.clone().multiplyScalar(g + 1.2);
  const v = me.playing ? clamp(1 - (eye.distanceTo(dir) * R) / 45, 0, 1) : 0;
  fireball(at, r * 0.9, 0.55, '#ffb43a');
  fireball(at, r * 0.55, 0.3, '#ffffff');
  ringEffect(dir, g + 0.3, 0.6, r * 2.6, 0.6, '#ff6a2b', false);
  ringEffect(dir, g + 0.4, 0.4, r * 1.7, 0.4, '#fff2a8', false);
  ringEffect(dir, g + 0.2, 1, r * 3.4, 1.1, '#3b3446', false);
  burst(at, dir, '#ffffff', 30, 12, 1.6);
  burst(at, dir, '#ff6a2b', 50, 16, 1.6);
  burst(at, dir, '#ffd34a', 30, 11, 1.2);
  burst(at, dir, '#3b3446', 40, 13, 2.4);
  burst(at, dir, '#5a5266', 24, 9, 2);
  me.shake = Math.max(me.shake, 5 * v);
  play('potatoBlast', Math.max(0.25, v));
}
