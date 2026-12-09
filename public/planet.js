import * as THREE from 'three';
import { R, NODE_TYPES, LUCKY } from '../shared/world.js';
import { toonMaterial } from './models.js';
import { state } from './state.js';
import { lite, tmpA, tmpB, clamp, hash, scene, Y_AXIS, tmpQ, nodeViews, tmpM, tmpS, tmpQ2, tmpD, camera } from './scene.js';
import { burst, ringEffect, xpMotes, LUCKY_COLOR, XP_COLOR } from './effects.js';
import { play, sfx, HIT } from './sound.js';
import { tour, focus, eye, nearness } from './camera.js';
import { me } from './motion.js';
import { buildNodeGeometries } from './geometry.js';

const NODE_COLOR = { pine: '#3f9d4f', oak: '#6cc24a', elder: '#4fa844', palm: '#58b85a', rock: '#9aa3ad', crag: '#8d96a1', crystal: '#6fe9ff', mega: '#8ff3ff', core: '#ff7a1f', obsidian: '#6a4a8c', boom: '#ff5a2e' };
const CONFETTI = ['#ff4d6d', '#ffd84a', '#5ff2d6', '#a26bff', '#6cc24a', '#ffffff'];
const BIOME_COLOR = { sand: '#f3e2a4', meadow: '#93d65c', forest: '#5cb04a', high: '#a59f93', snow: '#f6fbff', ash: '#4a424f', scorch: '#2b2430', cinder: '#66584c', ember: '#5c2422' };

const liveNodes = new Set();

export let propMaterial = null;
export let nodeGeos = null;
const ghosts = {};
const GHOST_MAX = 32;

export let ocean = null;
const STUMP_SCALE = { pine: 1, oak: 1, elder: 1.7, palm: 1 };

const STONY = new Set(['rock', 'crag', 'obsidian', 'core']);
export const WHITE = new THREE.Color(1, 1, 1), GOLD = new THREE.Color(2.1, 1.6, 0.45);
export const luckyNodes = new Set();

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const sightRay = new THREE.Ray(), sightTip = new THREE.Vector3(), sightHit = new THREE.Vector3(), sightBody = new THREE.Vector3();

const FELT_MS = 600;

export const hurtNodes = new Set();

let ghostMaterial;

export function initGhosts() {
  ghostMaterial = toonMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  ghostMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float fade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a *= vFade;');
  };
}

export function buildPlanet() {
  const geo = new THREE.IcosahedronGeometry(1, lite ? 36 : 58);
  const pos = geo.attributes.position, n = pos.count;
  const heights = new Float32Array(n), colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    tmpA.fromBufferAttribute(pos, i).normalize();
    heights[i] = state.world.height(tmpA.x, tmpA.y, tmpA.z);
    tmpA.multiplyScalar(R + heights[i]);
    pos.setXYZ(i, tmpA.x, tmpA.y, tmpA.z);
  }
  const col = new THREE.Color(), deep = new THREE.Color('#2b6a9c');
  for (let i = 0; i < n; i += 3) {
    tmpA.fromBufferAttribute(pos, i).add(tmpB.fromBufferAttribute(pos, i + 1)).add(tmpB.fromBufferAttribute(pos, i + 2)).normalize();
    const h = (heights[i] + heights[i + 1] + heights[i + 2]) / 3;
    col.set(BIOME_COLOR[state.world.biome(tmpA.x, tmpA.y, tmpA.z, h)]);
    if (h < 0) col.lerp(deep, clamp(-h / 1.2, 0, 1));
    const k = 0.95 + hash(i) * 0.1;
    for (let j = 0; j < 3; j++) colors.set([col.r * k, col.g * k, col.b * k], (i + j) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const normal = geo.attributes.normal, shared = new Map(), keys = [];
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    keys.push(key);
    const sum = shared.get(key) ?? shared.set(key, new THREE.Vector3()).get(key);
    sum.add(tmpA.fromBufferAttribute(normal, i));
  }
  for (let i = 0; i < n; i++) {
    tmpA.copy(shared.get(keys[i])).normalize();
    normal.setXYZ(i, tmpA.x, tmpA.y, tmpA.z);
  }
  scene.add(new THREE.Mesh(geo, toonMaterial({ vertexColors: true })));
  ocean = new THREE.Mesh(new THREE.IcosahedronGeometry(R, 30), toonMaterial({ color: '#35a7ef', transparent: true, opacity: 0.84 }));
  scene.add(ocean);
}

export function buildNodes() {
  nodeGeos = buildNodeGeometries();
  propMaterial = toonMaterial({ vertexColors: true });
  const keyOf = (n) => (n.type === 'pine' && n.snowy ? 'pineSnow' : n.type);
  const counts = {};
  for (const n of state.world.nodes) counts[keyOf(n)] = (counts[keyOf(n)] || 0) + 1;
  const meshes = {}, next = {};
  const spread = {};
  for (const key of Object.keys(counts)) {
    const pos = nodeGeos[key].attributes.position;
    spread[key] = 0;
    for (let i = 0; i < pos.count; i++) spread[key] = Math.max(spread[key], Math.hypot(pos.getX(i), pos.getZ(i)));
    meshes[key] = new THREE.InstancedMesh(nodeGeos[key], propMaterial, counts[key]);
    meshes[key].frustumCulled = false;
    next[key] = 0;
    scene.add(meshes[key]);
    const ghostGeo = nodeGeos[key].clone();
    ghostGeo.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array(GHOST_MAX), 1));
    ghosts[key] = new THREE.InstancedMesh(ghostGeo, ghostMaterial, GHOST_MAX);
    ghosts[key].frustumCulled = false;
    ghosts[key].setColorAt(0, WHITE);
    ghosts[key].count = 0;
    scene.add(ghosts[key]);
  }
  const trees = state.world.nodes.filter((n) => n.type in STUMP_SCALE);
  const stumps = new THREE.InstancedMesh(nodeGeos.stump, propMaterial, trees.length);
  stumps.frustumCulled = false;
  scene.add(stumps);
  let stumpIndex = 0;
  for (const n of state.world.nodes) {
    const key = keyOf(n), dir = new THREE.Vector3(n.x, n.y, n.z);
    const view = {
      node: n,
      type: NODE_TYPES[n.type],
      tree: n.type in STUMP_SCALE,
      mesh: meshes[key],
      ghost: ghosts[key],
      index: next[key]++,
      matrix: new THREE.Matrix4(),
      fade: 0,
      dir,
      pos: dir.clone().multiplyScalar(R + n.h - 0.1),
      quat: new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir).multiply(tmpQ.setFromAxisAngle(Y_AXIS, n.yaw)),
      scale: n.scale,
      top: NODE_TYPES[n.type].height * n.scale,
      reach: spread[key] * n.scale,
      hp: NODE_TYPES[n.type].hp,
      grow: 1,
      growTo: 1,
      wob: 0,
      lucky: false,
      mineUntil: 0,
      felt: 0,
      feltAt: 0,
    };
    nodeViews.push(view);
    view.mesh.setColorAt(view.index, WHITE);
    writeNode(view);
    if (view.tree) stumps.setMatrixAt(stumpIndex++, tmpM.compose(view.pos, view.quat, tmpS.setScalar(n.scale * STUMP_SCALE[n.type])));
  }
}

export function writeNode(v) {
  const g = v.grow, squash = 0.2 * v.wob * Math.sin(v.wob * 20);
  let wide = 1, tall = 1, tilt = 0.32 * v.wob * Math.sin(v.wob * 24);
  if (v.growTo === 1) {
    wide = tall = 1 + 3.4 * Math.pow(g - 1, 3) + 2.4 * Math.pow(g - 1, 2);
  } else if (v.tree) {
    tilt += (1 - g) * (1 - g) * 1.5;
    wide = tall = Math.min(1, g / 0.15);
  } else if (STONY.has(v.node.type)) {
    tall = g;
    wide = (1 + (1 - g) * 0.7) * Math.min(1, g / 0.12);
  } else {
    wide = tall = g * (1 + (1 - g) * 1.4);
  }
  tmpS.set(Math.max(0.0001, v.scale * wide * (1 + squash)), Math.max(0.0001, v.scale * tall * (1 - squash)), Math.max(0.0001, v.scale * wide * (1 + squash)));
  tmpQ2.setFromAxisAngle(tmpA.set(1, 0, 0), tilt);
  v.matrix.compose(v.pos, tmpQ.copy(v.quat).multiply(tmpQ2), tmpS);
  v.mesh.setMatrixAt(v.index, v.fade > 0 ? HIDDEN : v.matrix);
  v.mesh.instanceMatrix.needsUpdate = true;
}

function hidesView(v, from, to) {
  const len = from.distanceTo(to);
  sightRay.set(from, tmpD.copy(to).sub(from).divideScalar(len));
  sightTip.copy(v.pos).addScaledVector(v.dir, v.top);
  const gap = v.reach + 0.4;
  return sightRay.distanceSqToSegment(v.pos, sightTip, sightHit) < gap * gap && from.distanceTo(sightHit) < len
    && tmpD.copy(sightHit).sub(v.pos).dot(v.dir) < v.top;
}

export function fadeOccluders(dt) {
  for (const g of Object.values(ghosts)) g.count = 0;
  const active = me.playing && !tour.on;
  sightBody.copy(focus).addScaledVector(eye, -2.3);
  const near = (camera.position.distanceTo(focus) + 6) / R;
  for (const v of nodeViews) {
    const hit = active && v.hp > 0 && v.dir.distanceTo(eye) < near
      && (hidesView(v, camera.position, focus) || hidesView(v, camera.position, sightBody));
    const fade = clamp(v.fade + (hit ? dt : -dt) * 5, 0, 1);
    const swap = (fade > 0) !== (v.fade > 0);
    v.fade = fade;
    if (swap) writeNode(v);
    if (fade === 0 || v.ghost.count >= GHOST_MAX) continue;
    const i = v.ghost.count++;
    v.ghost.setMatrixAt(i, v.matrix);
    v.ghost.setColorAt(i, v.lucky ? GOLD : WHITE);
    v.ghost.geometry.attributes.fade.setX(i, 1 - 0.7 * fade);
  }
  for (const g of Object.values(ghosts)) {
    if (!g.count) continue;
    g.instanceMatrix.needsUpdate = true;
    g.instanceColor.needsUpdate = true;
    g.geometry.attributes.fade.needsUpdate = true;
  }
}

export function setLucky(v, lucky) {
  v.lucky = lucky;
  if (lucky) luckyNodes.add(v);
  else luckyNodes.delete(v);
  v.mesh.setColorAt(v.index, lucky ? GOLD : WHITE);
  v.mesh.instanceColor.needsUpdate = true;
}

function breakNode(v) {
  const at = tmpA.copy(v.pos).addScaledVector(v.dir, 1.2), near = nearness(v.dir), type = v.node.type;
  if (v.tree) {
    burst(at, v.dir, NODE_COLOR[type], 18, 6);
    burst(at, v.dir, '#8a5a3b', 8, 4, 1.4);
  } else if (STONY.has(type)) {
    burst(at, v.dir, '#8d939c', 14, 6, 1.8);
    burst(at, v.dir, NODE_COLOR[type], 10, 7);
  } else if (type === 'crystal' || type === 'mega') {
    burst(at, v.dir, NODE_COLOR[type], type === 'mega' ? 50 : 26, 9, 1.2);
    burst(at, v.dir, '#ffffff', 12, 6);
    ringEffect(v.dir, R + v.node.h + 0.3, 0.5, type === 'mega' ? 6 : 3, 0.35, '#bff6ff', false);
  } else {
    burst(at, v.dir, type === 'boom' ? '#ff5a2e' : '#4fae4a', 14, 5);
    burst(at, v.dir, '#ff4d6d', 7, 6, 0.8);
  }
  if (v.lucky) {
    for (const color of CONFETTI) burst(at, v.dir, color, 7, 9, 1.1);
    ringEffect(v.dir, R + v.node.h + 0.3, 0.5, 5, 0.5, '#ffd84a', false);
    play('luckyBreak', near);
    setLucky(v, false);
  }
  sfx.breakNode(type, near);
  if (near > 0.5) me.shake = Math.max(me.shake, 0.5);
}

export function setNodeHp(v, hp, by, lucky) {
  const was = v.hp;
  v.hp = hp;
  if (hp <= 0 && was > 0) {
    v.growTo = 0;
    if (by > 0) xpMotes(tmpA.copy(v.pos).addScaledVector(v.dir, v.type.height * v.scale * 0.8), v.dir, by, v.type.xp * (v.lucky ? LUCKY.xp : 1), v.lucky ? LUCKY_COLOR : XP_COLOR);
    breakNode(v);
  } else if (hp > 0 && was <= 0) {
    v.growTo = 1;
    setLucky(v, lucky === 1);
  } else {
    const felt = by === me.id && v.felt > 0 && performance.now() - v.feltAt < FELT_MS;
    if (felt) v.felt--;
    else v.wob = 1;
    if (by === me.id) {
      v.mineUntil = performance.now() + 4000;
      if (!felt) sfx.hitNode(v.node.type);
    } else {
      play(HIT[v.node.type] || 'hitRock', nearness(v.dir) * 0.35);
    }
    v.hurtAt = performance.now();
    hurtNodes.add(v);
  }
  liveNodes.add(v);
}

export function feelNode(v) {
  const now = performance.now();
  v.felt = now - v.feltAt < FELT_MS ? v.felt + 1 : 1;
  v.feltAt = now;
  v.wob = 1;
  liveNodes.add(v);
  sfx.hitNode(v.node.type);
}

export function updateNodes(dt) {
  for (const v of liveNodes) {
    v.wob = Math.max(0, v.wob - dt * 2.4);
    if (v.grow < v.growTo) v.grow = Math.min(v.growTo, v.grow + dt * 1.5);
    else if (v.grow > v.growTo) v.grow = Math.max(v.growTo, v.grow - dt * (v.tree ? 1.6 : 4.5));
    writeNode(v);
    if (v.wob === 0 && v.grow === v.growTo) liveNodes.delete(v);
  }
}
