import * as THREE from 'three';
import {
  R, CLASSES, EVENTS, SHOT_KIND, CRITTERS, critterBase, AIR_DODGE, PLAYER_HEIGHT, PLAYER_RADIUS, shotRange, ABILITY, spreadOf, shotAltitude, SHOT_ALT, LAUNCH_FADE, MAX_ELEVATION, ASCEND,
} from '../shared/world.js';
import { overlaps, altitudeOf, SHOT_STEP, clashIndex, clashKey, CLASH_CELLS, settleClash } from '../shared/shots.js';
import { hud } from './hud.js';
import { state } from './state.js';
import { tmpColor, scene, roster, shots, avatars, tmpA, critters, nodeViews, screenPoint, serverNow, tangentize, tmpB, ground, clamp, tmpC, tmpD, tmpQ, tmpM, tmpS } from './scene.js';
import { moon } from './sky.js';
import { feelNode } from './planet.js';
import { warnGround, ringFor } from './marks.js';
import { burst, ringEffect, flashEffect, ringGeo } from './effects.js';
import { play, sfx } from './sound.js';
import { leapShare } from './critters.js';
import { ship, boss } from './events.js';
import { nearness, eye } from './camera.js';
import { me, moonPilot } from './motion.js';

const SHOT_MAX = 700;
const SHOT_RIM = 0.1;
const EMBER_SPARKS = ['#ffd34a', '#ff7a2e', '#ff3b2f'];
export const LASER = '#6dff8a', MOON_ROCK = '#d3d6ec', MOON_DUST = '#bfc4e4', MOON_ROCK_LOOK = 1.3;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const RAY_MAX = 48;

const shotPos = new THREE.Vector3(), SURE = 0.75;

const DODGE_GAP_MS = 700;
let dodgeAt = 0;

export const volleys = [];
let ghostId = 0;
let bossShotAt = -Infinity;

export const shifts = new Map();
const aimDir = new THREE.Vector3(), barrelSide = new THREE.Vector3(), barrelAt = new THREE.Vector3(), barrelDir = new THREE.Vector3(), muzzle = new THREE.Vector3();
const SHOT_LEAD = 0.9 / R;

export const STOP_SLACK = 150, NODE_SLACK = 1000, LATE_MAX = 600, LATE_FADE = 0.9, FIX_MS = 160, CATCH_MS = 140, CLASH_BACK = 60, CLASH_AHEAD = 100;

const clashCells = new Map(), clashDir = new THREE.Vector3(), clashPos = new THREE.Vector3();
const lastClash = { at: -Infinity, dir: new THREE.Vector3() };
let clashFrame = 0;

const clashA = new THREE.Vector3(), clashB = new THREE.Vector3(), clashC = new THREE.Vector3(), clashD = new THREE.Vector3();

// Drawn jump height and size are exaggerated so a jump reads from straight above; the boost is small below the height where shots still hit.
export const JUMP_SHOW = { lift: 1.6, grow: 0.28, at: 1.9 };
const MOON_MOUTH = EVENTS.moon.radius + 1.5, MOON_DROP = 9;

let shotMesh, shotOutline, rayMesh;

export function initShots() {
  shotMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff' }), SHOT_MAX);
  shotMesh.frustumCulled = false;
  shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shotMesh.setColorAt(0, tmpColor.set('#ffffff'));
  shotMesh.count = 0;
  scene.add(shotMesh);
  shotOutline = new THREE.InstancedMesh(shotMesh.geometry, new THREE.MeshBasicMaterial({ color: '#1a2138', side: THREE.BackSide }), SHOT_MAX);
  shotOutline.frustumCulled = false;
  shotOutline.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shotOutline.count = 0;
  scene.add(shotOutline);
  rayMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.2, 6, 18), new THREE.MeshBasicMaterial({ color: LASER }), RAY_MAX);
  rayMesh.frustumCulled = false;
  rayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rayMesh.count = 0;
  scene.add(rayMesh);
}

const ploughs = (s) => s.kind === SHOT_KIND.boulder || s.kind === SHOT_KIND.moon || s.kind === SHOT_KIND.ember;

function shotColor(owner, kind, flags, out) {
  if (kind === SHOT_KIND.boss) return out.set('#ff3b2f');
  if (kind === SHOT_KIND.critter) return out.set('#b6ff5a');
  if (kind === SHOT_KIND.ember) return out.set('#ff7a2e');
  if (kind === SHOT_KIND.moon) return out.set(MOON_ROCK);
  if (kind === SHOT_KIND.ray) return out.set(LASER);
  const info = roster.get(owner);
  return out.setHSL((info ? info.hue : 50) / 360, 0.9, flags & 1 ? 0.85 : 0.62);
}

const rings = new Map();
function ringOf(key) {
  if (!rings.has(key)) rings.set(key, new Set());
  if (rings.size > 256) rings.delete(rings.keys().next().value);
  return rings.get(key);
}

export function addShot(r, confirmed) {
  const s = {
    id: r[0], owner: r[1], p0: new THREE.Vector3(r[2], r[3], r[4]), d: new THREE.Vector3(r[5], r[6], r[7]),
    sp: r[8], rg: r[9], r: r[10] * (r[13] & 1 ? 1.4 : 1), t0: r[11], kind: r[12], end: Infinity, hit: false, color: new THREE.Color(),
    strike: r[12] === SHOT_KIND.shell && (r[13] & 1) === 1 && ship.state === 3 && ship.pilot === r[1],
    lift: r[14] || 0,
    h0: r[15] || 0,
    reach: r[10], checked: 0, stop: Infinity, held: Infinity, stopAt: 0, shown: false, target: null, skip: new Set(), passed: [], blocks: null, bi: 0,
    damage: r[16], hp: r[16], splash: r[17] || 0, ring: r[18] ? ringOf(`${r[1]}.${r[18]}`) : null, ct: -Infinity, cut: 0, shift: 0, fix: null, fixAt: 0, fixMs: 0, lag: 0, lagAt: 0, dodged: false,
  };
  s.blocks = s.kind !== SHOT_KIND.shell && (s.owner > 0 || s.kind === SHOT_KIND.critter || s.kind === SHOT_KIND.ray) ? nodeBlocks(s) : [];
  if (s.kind === SHOT_KIND.shell && !s.strike && !confirmed) shellWarning(s);
  shotColor(s.owner, s.kind, r[13], s.color);
  if (s.strike) s.color.set(LASER);
  s.tint = s.color.clone();
  shots.set(s.id, s);
  const a = avatars.get(s.owner);
  if (a && !confirmed) {
    a.recoil = 1;
    if (nearness(a.p) > 0) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size).addScaledVector(s.d, 1.2 * a.size), s.d, s.color, 4, 3.2, 0.9);
  }
  if (s.kind === SHOT_KIND.critter) {
    for (const c of critters.values()) if (c.key === 'spitter' && c.p.distanceTo(s.p0) * R < 3) c.spit = 1;
  }
  if (s.kind === SHOT_KIND.ember) play('shootEmber', s.owner === me.id ? 0.5 : nearness(s.p0) * 0.4);
  else if (s.owner !== me.id) {
    const v = nearness(s.p0);
    const info = roster.get(s.owner);
    if (s.kind === SHOT_KIND.boss) {
      if (performance.now() - bossShotAt > 60) play('bossShot', v * 0.5);
      bossShotAt = performance.now();
    }
    else if (s.kind === SHOT_KIND.critter) play('spitterSpit', v * 0.7);
    else if (s.kind === SHOT_KIND.ray) play('rayGun', v * 0.7);
    else if (s.kind === SHOT_KIND.moon) play('moonRock', Math.max(0.15, v) * 0.6);
    else if (s.strike) play('laser', Math.max(0.15, v) * 0.5);
    else sfx.fire(v * 0.4, info ? info.cls : 'sprout');
  }
  return s;
}

function nodeBlocks(s) {
  const blocks = [], span = s.rg / R;
  for (const v of nodeViews) {
    const x = v.dir.dot(s.p0), y = v.dir.dot(s.d), rho = Math.hypot(x, y), chord = (s.reach + v.type.radius) / R;
    const q = (2 - chord * chord) / (2 * rho);
    if (!(q < 1)) continue;
    const w = Math.acos(q);
    let mid = Math.atan2(y, x);
    if (mid < -w) mid += Math.PI * 2;
    let first = -1, last = -1;
    for (let a = Math.max(0, mid - w); a <= Math.min(span, mid + w); a += 0.1 / R) {
      if (!overlaps(altitudeOf(s, a * R), s.reach, 0, v.type.height * v.scale)) continue;
      if (first < 0) first = a * R;
      last = a * R;
    }
    if (first >= 0 && last - first >= SHOT_STEP && last >= SHOT_STEP) blocks.push({ at: first, v });
  }
  return blocks.sort((p, q) => p.at - q.at);
}

export function shotAt(s, dist, out) {
  const a = dist / R;
  return out.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
}

function predictHit(s, to) {
  const spent = (t) => s.skip.has(t) || (s.ring !== null && s.ring.has(t));
  while (s.bi < s.blocks.length && (s.blocks[s.bi].v.hp <= 0 || spent(s.blocks[s.bi].v))) s.bi++;
  const block = s.blocks[s.bi];
  let limit = block && block.at <= to ? block.at : to, target = block && block.at <= to ? block.v : null;
  for (let t = s.checked; t < limit;) {
    t = Math.min(limit, t + 0.3);
    const a = t / R, alt = altitudeOf(s, t);
    shotPos.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
    let hit = null;
    if (s.owner > 0) {
      for (const c of critters.values()) {
        const def = CRITTERS[c.key], base = critterBase(def, leapShare(c));
        if (c.owner === s.owner || c.dying || spent(c) || !overlaps(alt, s.reach, base, base + def.height)) continue;
        if (shotPos.distanceTo(c.p) * R < (s.reach + def.radius) * SURE) hit = c;
      }
    }
    for (const p of avatars.values()) {
      if (p.id === s.owner || p.dead || p.prot || p.pilot || p.under || spent(p)) continue;
      const dashing = p.id === me.id ? performance.now() < me.dashUntil : p.dashing;
      if (dashing || (s.kind !== SHOT_KIND.boulder && p.y > AIR_DODGE)) {
        if (p.id === me.id && !s.dodged && overlaps(alt, s.reach, 0, PLAYER_HEIGHT * p.size) && shotPos.distanceTo(p.p) * R < (s.reach + PLAYER_RADIUS * p.size) * SURE) dodge(s, p);
        continue;
      }
      if (overlaps(alt, s.reach, p.y, p.y + PLAYER_HEIGHT * p.size) && shotPos.distanceTo(p.p) * R < (s.reach + PLAYER_RADIUS * p.size) * SURE) hit = p;
    }
    if (hit) {
      limit = t;
      target = hit;
    }
  }
  s.checked = Math.max(s.checked, limit);
  if (!target) return;
  if (s.ring !== null && !target.node) s.ring.add(target);
  if (ploughs(s)) {
    if (s.kind === SHOT_KIND.moon) shotImpact(s, limit, true);
    s.skip.add(target);
    return;
  }
  if (!target.av) shotImpact(s, limit, true);
  if (s.passed.some((d) => Math.abs(d - limit) < 2)) {
    s.skip.add(target);
    return;
  }
  s.stop = s.held = limit;
  s.stopAt = performance.now();
  s.target = target;
  s.shown = !target.av;
  if (target.node && s.owner === me.id) feelNode(target);
}
function dodge(s, mine) {
  s.dodged = true;
  const now = performance.now();
  if (now - dodgeAt < DODGE_GAP_MS) return;
  dodgeAt = now;
  const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 3 * mine.size));
  hud.floater('Dodged', x, y, 'dodge');
}

const gone = (t) => (t.av ? t.dead : t.node ? t.hp <= 0 : t.p0 ? false : t.dying || critters.get(t.id) !== t);

export function passTarget(s, dist) {
  if (s.target) s.skip.add(s.target);
  s.checked = Math.max(s.checked, dist);
  s.stop = Infinity;
  s.shown = false;
  s.target = null;
}

export function predictVolley(now, c, n) {
  const st = me.stats, tilt = lobTilt(), flat = Math.cos(tilt), t0 = serverNow(), v = me.volley + volleys.length + 1;
  const rg = Math.round(shotRange(st) * flat * 100) / 100;
  const sp = Math.round(st.shotSpeed * (st.lob ? ABILITY.lob.speed : flat) * (1 + ABILITY.charge.speed * c) * 100) / 100;
  const kind = st.lob ? SHOT_KIND.shell : st.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal;
  const charged = st.overcharge > 0 && v % st.overcharge === 0, h0 = Math.round(Math.max(0, me.y) * 100) / 100;
  const damage = st.damage * (charged ? ABILITY.overcharge.scale : 1) * (1 + ABILITY.charge.damage * c);
  const count = st.ring > 0 ? st.ring : 1, ids = [], ghostRings = Array.from({ length: st.barrels }, () => (st.ring > 0 ? new Set() : null));
  const shoot = (origin, dir, ring = null) => {
    const p0 = muzzle.copy(origin).multiplyScalar(Math.cos(SHOT_LEAD)).addScaledVector(dir, Math.sin(SHOT_LEAD)).normalize();
    const d = dir.multiplyScalar(Math.cos(SHOT_LEAD)).addScaledVector(origin, -Math.sin(SHOT_LEAD));
    ids.push(--ghostId);
    const row = [ghostId, me.id, p0.x, p0.y, p0.z, d.x, d.y, d.z, sp, rg, st.shotRadius * (1 + ABILITY.charge.size * c), t0, kind, charged || c >= 0.5 ? 1 : 0, 0, h0, damage, st.lob ? st.splash : 0, 0];
    Object.assign(addShot(row), { shift: -state.rtt, ring });
  };
  for (let i = 0; i < count; i++) {
    aimDir.copy(me.c).applyAxisAngle(me.p, (i / count) * Math.PI * 2);
    barrelSide.crossVectors(me.p, aimDir);
    for (let b = 0; b < st.barrels; b++) {
      const o = ((b - (st.barrels - 1) / 2) * ABILITY.barrels.gap) / R;
      barrelAt.copy(me.p).multiplyScalar(Math.cos(o)).addScaledVector(barrelSide, Math.sin(o)).normalize();
      shoot(barrelAt, tangentize(barrelDir.copy(aimDir), barrelAt).applyAxisAngle(barrelAt, spreadOf(me.id, v, ids.length) * st.spread), ghostRings[b]);
    }
  }
  if (st.rear) shoot(me.p, barrelDir.copy(me.c).negate());
  volleys.push({ ids, t0, at: now, n });
}

export function dropStaleVolleys(now) {
  while (volleys.length && now - volleys[0].at > 1000) {
    for (const id of volleys.shift().ids) shots.delete(id);
  }
}

export function shotImpact(s, dist, big) {
  const a = dist / R;
  tmpA.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
  const up = tmpB.copy(tmpA);
  tmpA.multiplyScalar(R + ground(tmpA) + drawAlt(s, dist));
  if (s.strike) {
    ringEffect(up, tmpA.length(), 0.4, EVENTS.ship.laser.splash, 0.2, LASER, false);
    burst(tmpA, up, LASER, 7, 6, 1.1);
    play('laserHit', nearness(up) * 0.35);
  } else if (s.kind === SHOT_KIND.shell) {
    burst(tmpA, up, s.color, 22, 8, 1.5);
    burst(tmpA, up, '#ffffff', 8, 5, 1.2);
    const info = roster.get(s.owner);
    play(info && CLASSES[info.cls].mods.goo ? 'gloopSplat' : 'shellLand', nearness(up) * 0.6);
  } else if (s.kind === SHOT_KIND.moon) {
    ringEffect(up, tmpA.length(), 0.6, 3.4, 0.3, MOON_DUST, false);
    burst(tmpA, up, MOON_ROCK, 12, 8, 1.4);
    burst(tmpA, up, '#8d939c', 6, 5, 1.2);
    play('hitRock', nearness(up) * 0.7);
    me.shake = Math.max(me.shake, nearness(up) * 0.8);
  } else {
    ringEffect(up, tmpA.length(), s.r * 0.8, s.r * 1.8 + 0.25, 0.14, s.color, false);
    burst(tmpA, up, s.color, 3, 4, 1.1);
  }
  if (boss.state === 2 && up.distanceTo(boss.dir) * R < EVENTS.moon.radius + 2) moon.flash();
}

function shotSplat(s) {
  const a = s.rg / R;
  tmpB.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
  if (me.playing && eye.distanceTo(tmpB) * R > 60) return;
  const wet = state.world.height(tmpB.x, tmpB.y, tmpB.z) < 0;
  tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.2);
  burst(tmpA, tmpB, wet ? '#dff4ff' : s.color, wet ? 7 : 5, wet ? 5 : 3.5, 0.9);
  if (eye.distanceTo(tmpB) * R < 24) ringEffect(tmpB, R + ground(tmpB) + 0.18, s.r * 0.6, s.r * 2.4 + 0.5, 0.3, wet ? '#ffffff' : s.color, false);
  play(wet ? 'splash' : 'pop', nearness(tmpB) * 0.5);
}

function clashCell(s, dist) {
  shotAt(s, dist, clashPos);
  const x = clashIndex(clashPos.x), y = clashIndex(clashPos.y), z = clashIndex(clashPos.z), key = clashKey(x, y, z), cell = clashCells.get(key);
  if (cell?.includes(s)) return;
  if (cell) cell.push(s);
  else clashCells.set(key, [s]);
}

function predictClashes(now) {
  clashCells.clear();
  clashFrame++;
  for (const s of shots.values()) {
    const dist = Math.min(s.rg, s.end, s.stop, (s.sp * (now - s.t0)) / 1000);
    if (s.kind === SHOT_KIND.shell || dist <= 0) continue;
    clashCell(s, dist);
    if (s.shift) clashCell(s, Math.max(0, dist + (s.sp * s.shift) / 1000));
  }
  for (const [key, group] of clashCells) {
    const gx = key % CLASH_CELLS, gy = Math.floor(key / CLASH_CELLS) % CLASH_CELLS, gz = Math.floor(key / CLASH_CELLS / CLASH_CELLS);
    for (const s of group) {
      for (let x = gx - 1; x <= gx + 1; x++) {
        for (let y = gy - 1; y <= gy + 1; y++) {
          for (let z = gz - 1; z <= gz + 1; z++) {
            const near = clashCells.get(clashKey(x, y, z));
            if (!near || x < 0 || y < 0 || z < 0 || x >= CLASH_CELLS || y >= CLASH_CELLS || z >= CLASH_CELLS) continue;
            for (const o of near) {
              if (s.cut === clashFrame) break;
              if (o.id > s.id && o.owner !== s.owner && o.cut !== clashFrame) clashPair(s, o, now);
            }
          }
        }
      }
    }
  }
  for (const s of shots.values()) s.ct = now;
}

function meet(a, b, now, ka, kb) {
  const lo = Math.max(Math.min(a.ct, b.ct), a.t0 - ka, b.t0 - kb), capA = Math.min(a.rg, a.end, a.stop), capB = Math.min(b.rg, b.end, b.stop);
  const a0 = (a.sp * (lo - a.t0 + ka)) / 1000, b0 = (b.sp * (lo - b.t0 + kb)) / 1000;
  if (lo >= now || a0 >= capA || b0 >= capB) return null;
  const a1 = Math.min(capA, (a.sp * (now - a.t0 + ka)) / 1000), b1 = Math.min(capB, (b.sp * (now - b.t0 + kb)) / 1000);
  const u = shotAt(a, a0, clashA).sub(shotAt(b, b0, clashB));
  const v = shotAt(a, a1, clashC).sub(shotAt(a, a0, clashD)).sub(shotAt(b, b1, clashD)).add(shotAt(b, b0, clashB));
  const vv = v.lengthSq(), t = vv > 0 ? clamp(-u.dot(v) / vv, 0, 1) : 0, reach = (a.reach + b.reach) / R;
  if (u.addScaledVector(v, t).lengthSq() > reach * reach) return null;
  const da = a0 + (a1 - a0) * t, db = b0 + (b1 - b0) * t;
  return Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) > a.reach + b.reach ? null : [da, db];
}

function serverClash(a, b, now) {
  const reach = (a.reach + b.reach) / R, step = (500 * (a.reach + b.reach)) / (a.sp + b.sp);
  for (let t = now - CLASH_BACK; t <= now - Math.min(a.shift, b.shift) + CLASH_AHEAD; t += step) {
    const da = (a.sp * (t - a.t0 + a.shift)) / 1000, db = (b.sp * (t - b.t0 + b.shift)) / 1000;
    if (da < 0 || db < 0 || da > Math.min(a.rg, a.end) || db > Math.min(b.rg, b.end)) continue;
    if (shotAt(a, da, clashA).distanceToSquared(shotAt(b, db, clashB)) <= reach * reach && Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) <= a.reach + b.reach) return true;
  }
  return false;
}

function clashPair(a, b, now) {
  if (a.target === b || b.target === a) return;
  const seen = meet(a, b, now, 0, 0), at = a.shift === b.shift ? seen : seen && serverClash(a, b, now) ? seen : meet(a, b, now, a.shift, b.shift);
  if (!at) return;
  const [da, db] = at, settled = settleClash(a, b, da, db);
  if (!settled) return;
  const [lost, dl, won, dw, spent] = settled;
  cancelShot(lost, dl, won);
  if (spent) cancelShot(won, dw, lost);
  shotAt(a, da, clashDir).add(shotAt(b, db, clashPos)).normalize();
  clashEffect(clashDir, (drawAlt(a, da) + drawAlt(b, db)) / 2, a, b);
}

function cancelShot(s, dist, by) {
  Object.assign(s, { stop: dist, held: dist, stopAt: performance.now(), target: by, shown: true, cut: clashFrame });
}

function clashEffect(dir, alt, a, b) {
  const now = performance.now();
  if (now - lastClash.at < 90 && lastClash.dir.distanceTo(dir) * R < 2) return;
  lastClash.at = now;
  lastClash.dir.copy(dir);
  const pos = clashPos.copy(dir).multiplyScalar(R + ground(dir) + alt);
  flashEffect(pos, 0.5, 2.4, 0.2, '#ffffff');
  flashEffect(pos, 0.4, 1.5, 0.34, a.color);
  ringEffect(dir, R + ground(dir) + alt, 0.5, 3.6, 0.32, '#fff3b0', false);
  burst(pos, dir, '#ffffff', 12, 10, 1.1);
  burst(pos, dir, a.color, 8, 7);
  burst(pos, dir, b.color, 8, 7);
  play('clash', nearness(dir) * 0.8);
}
export const hopOf = (y) => (y > 0 ? 1 - Math.exp(-((y / JUMP_SHOW.at) ** 2)) : 0);

function drawAlt(s, dist) {
  if (s.kind === SHOT_KIND.moon) return Math.max(shotAltitude(dist, s.rg, 0), s.r * 0.8) + MOON_MOUTH * Math.max(0, 1 - dist / MOON_DROP) ** 2;
  if (s.kind === SHOT_KIND.shell) return SHOT_ALT + (s.strike ? (1 - dist / s.rg) * EVENTS.ship.altitude : Math.sin((Math.PI * dist) / s.rg) * s.rg * ABILITY.lob.arc);
  const round = s.kind === SHOT_KIND.boulder || s.kind === SHOT_KIND.ember;
  return Math.max(shotAltitude(dist, s.rg, s.lift), round ? s.r : 0.15) + (s.h0 + JUMP_SHOW.lift * hopOf(s.h0)) * Math.max(0, 1 - dist / LAUNCH_FADE);
}

export function updateShots() {
  const now = serverNow(), wall = performance.now();
  let n = 0, rays = 0;
  predictClashes(now);
  for (const s of shots.values()) {
    const age = (now - s.t0) / 1000;
    const shell = s.kind === SHOT_KIND.shell, round = shell || s.kind === SHOT_KIND.boulder || s.kind === SHOT_KIND.ember || s.kind === SHOT_KIND.moon;
    const dist = s.sp * age, last = Math.min(s.rg, s.end);
    if (dist >= last) {
      const fresh = (dist - last) / s.sp < 0.5;
      if (fresh && s.hit === 2 && !(s.shown && Math.abs(last - s.stop) < 2)) clashEffect(shotAt(s, last, clashDir), drawAlt(s, last), s, s);
      else if (fresh && (s.hit || shell) && !(s.shown && Math.abs(last - s.stop) < 2)) shotImpact(s, last, true);
      else if (fresh && s.end === Infinity && s.stop === Infinity) shotSplat(s);
      shots.delete(s.id);
      continue;
    }
    if (!shell && s.stop === Infinity && dist > s.checked) predictHit(s, dist);
    if (dist >= s.stop) {
      if (!gone(s.target) && wall - s.stopAt + s.shift < (s.target.node ? NODE_SLACK : STOP_SLACK + state.lateBy)) continue;
      passTarget(s, dist);
    }
    if (n >= SHOT_MAX || age < 0) continue;
    const lag = s.lag * (1 - (wall - s.lagAt) / CATCH_MS), drawn = lag > 0 ? dist - lag : dist, a = drawn / R;
    tmpA.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
    tmpB.copy(s.p0).multiplyScalar(-Math.sin(a)).addScaledVector(s.d, Math.cos(a));
    if (s.fix) {
      const k = 1 - (wall - s.fixAt) / s.fixMs;
      if (k > 0) tmpA.addScaledVector(s.fix, k).normalize();
      else s.fix = null;
    }
    tmpC.copy(tmpA).multiplyScalar(R + ground(tmpA) + drawAlt(s, drawn));
    tmpD.crossVectors(tmpA, tmpB);
    tmpQ.setFromRotationMatrix(tmpM.makeBasis(tmpD, tmpA, tmpB));
    if (s.kind === SHOT_KIND.ray) {
      const wide = s.r * (1.5 + 0.5 * Math.sin(age * 26 + s.id));
      if (rays < RAY_MAX) rayMesh.setMatrixAt(rays++, tmpM.compose(tmpC, tmpQ, tmpS.set(wide, wide, wide)));
      continue;
    }
    if (s.strike) tmpQ.setFromUnitVectors(Z_AXIS, tmpD.copy(tmpB).multiplyScalar(s.rg).addScaledVector(tmpA, -EVENTS.ship.altitude).normalize());
    const fat = s.strike ? 0.26 : shell ? 0.9 : s.kind === SHOT_KIND.moon ? s.r * MOON_ROCK_LOOK : s.r, long = s.strike ? 2.4 : fat * (round ? 1 : 1.2);
    tmpS.set(fat, fat, long);
    shotMesh.setMatrixAt(n, tmpM.compose(tmpC, tmpQ, tmpS));
    shotMesh.setColorAt(n, s.color);
    if (s.kind === SHOT_KIND.ember && Math.random() < 0.4) burst(tmpC, tmpA, EMBER_SPARKS[Math.floor(Math.random() * 3)], 1, 1.4, 0.7);
    if (s.kind === SHOT_KIND.moon && Math.random() < 0.6) burst(tmpC, tmpA, MOON_DUST, 1, 1.6, 0.9);
    const rim = SHOT_RIM + fat * 0.12;
    tmpS.set(fat + rim, fat + rim, long + rim);
    shotOutline.setMatrixAt(n, tmpM.compose(tmpC, tmpQ, tmpS));
    n++;
  }
  rayMesh.count = rays;
  rayMesh.instanceMatrix.needsUpdate = true;
  shotMesh.count = shotOutline.count = n;
  shotMesh.instanceMatrix.needsUpdate = true;
  shotOutline.instanceMatrix.needsUpdate = true;
  shotMesh.instanceColor.needsUpdate = true;
}

function shellWarning(s) {
  const a = s.rg / R;
  tmpB.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
  warnGround(tmpB, s.splash, s.rg / s.sp, ringFor(s.owner));
}

const AIM_SEGMENTS = 22;

export const SLOWED_SHOT = new THREE.Color('#bfefff');

let aimGeo, aimLine, landing;

export function initAim() {
  aimGeo = new THREE.BufferGeometry();
  aimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((AIM_SEGMENTS + 1) * 6), 3));
  const aimIndex = [];
  for (let i = 0; i < AIM_SEGMENTS; i++) aimIndex.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  aimGeo.setIndex(aimIndex);
  aimLine = new THREE.Mesh(aimGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }));
  aimLine.frustumCulled = false;
  aimLine.visible = false;
  scene.add(aimLine);
  landing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
  landing.visible = false;
  scene.add(landing);
}

const laserReach = () => EVENTS.ship.laser.range + (EVENTS.ship.laser.near - EVENTS.ship.laser.range) * clamp((me.pitch - 0.3) / 0.8, 0, 1);
export const lobTilt = () => (moonPilot() ? 0 : me.pilot ? Math.acos(laserReach() / EVENTS.ship.laser.range) : me.stats.lob === 1 ? clamp((me.pitch - 0.25) * 1.5, 0, MAX_ELEVATION) : 0);

export function updateAim() {
  aimLine.visible = false;
  landing.visible = me.playing && !me.dead && !me.stats.lap;
  if (!landing.visible) return;
  {
    const a = (moonPilot() ? ASCEND.rocks.range : me.pilot ? laserReach() : shotRange(me.stats) * Math.cos(lobTilt())) / R;
    tmpA.copy(me.p).multiplyScalar(Math.cos(a)).addScaledVector(me.c, Math.sin(a));
    landing.position.copy(tmpA).multiplyScalar(R + ground(tmpA) + 0.3);
    landing.quaternion.setFromUnitVectors(tmpB.set(0, 0, 1), tmpA);
    landing.scale.setScalar(moonPilot() ? ASCEND.rocks.radius : me.pilot ? EVENTS.ship.laser.splash : me.stats.lob ? me.stats.splash : 0.5 + me.stats.shotRadius);
    landing.material.opacity = (me.pilot && !moonPilot()) || me.stats.lob ? 0.5 : 0.28;
  }
}
