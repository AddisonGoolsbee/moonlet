import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TONES = [0.12, 0.12, 0.12, 0.12, 0.5, 0.78, 1, 1];
const gradientMap = new THREE.DataTexture(
  new Uint8Array(TONES.flatMap((tone) => {
    const v = Math.round(tone * 255);
    return [v, v, v, 255];
  })),
  TONES.length,
  1,
  THREE.RGBAFormat,
);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.needsUpdate = true;

export function toonMaterial(opts) {
  return new THREE.MeshToonMaterial({ gradientMap, ...opts });
}

function hash(a, b, c, d) {
  let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(d, 2654435761);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function xf(position, rotation = [0, 0, 0], scale = [1, 1, 1]) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale),
  );
}

function merge(parts) {
  const position = [];
  const normal = [];
  const color = [];
  parts.forEach((part, p) => {
    const geo = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    geo.applyMatrix4(part.matrix);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0) pos.setY(i, 0);
    geo.computeVertexNormals();
    const nor = geo.attributes.normal;
    const base = new THREE.Color(part.color);
    for (let i = 0; i < pos.count; i += 3) {
      const degenerate = nor.getX(i) === 0 && nor.getY(i) === 0 && nor.getZ(i) === 0;
      const buried = pos.getY(i) < 1e-4 && pos.getY(i + 1) < 1e-4 && pos.getY(i + 2) < 1e-4;
      if (degenerate || buried) continue;
      const k = 0.95 + 0.1 * hash(p, i / 3, 7, 13);
      for (let j = i; j < i + 3; j++) {
        position.push(pos.getX(j), pos.getY(j), pos.getZ(j));
        normal.push(nor.getX(j), nor.getY(j), nor.getZ(j));
        color.push(base.r * k, base.g * k, base.b * k);
      }
    }
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return out;
}

const LUMP = 0.11;

function lumpy(seed) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + (hash(Math.round(x * 256), Math.round(y * 256), Math.round(z * 256), seed) * 2 - 1) * LUMP;
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  return geo;
}

const blob = (center, radii, color, seed) => ({ geo: lumpy(seed), color, matrix: xf(center, [0, 0, 0], radii) });

const onBlob = (center, radii, azimuth, elevation, reach) => [
  center[0] + radii[0] * reach * Math.cos(elevation) * Math.sin(azimuth),
  center[1] + radii[1] * reach * Math.sin(elevation),
  center[2] + radii[2] * reach * Math.cos(elevation) * Math.cos(azimuth),
];

const ball = (radius, color, position, scale = [1, 1, 1]) => ({
  geo: new THREE.IcosahedronGeometry(radius, 1),
  color,
  matrix: xf(position, [0, 0, 0], scale),
});

const spikes = (list) => list.map(([center, tilt, size, color]) => ({
  geo: new THREE.OctahedronGeometry(1, 0),
  color,
  matrix: xf(center, tilt, size),
}));

const glow = (hex, gain) => new THREE.Color(hex).multiplyScalar(gain);

const around = (count, build) => Array.from({ length: count }, (_, i) => build((i / count) * Math.PI * 2, i));

const prism = (top, bottom, height, sides, color, position, rotation = [0, 0, 0]) => ({
  geo: new THREE.CylinderGeometry(top, bottom, height, sides),
  color,
  matrix: xf(position, rotation),
});

const trunk = (top, bottom, height, color) => ({
  geo: new THREE.CylinderGeometry(top, bottom, height, 6),
  color,
  matrix: xf([0, height / 2, 0]),
});

const SNOW = '#f3f8fc';
const PINE_TIERS = [[1.15, 1.4, 0.8], [0.9, 1.2, 1.55], [0.62, 1.1, 2.4]];

function pine(greens, snowy) {
  const parts = [trunk(0.2, 0.3, 1.1, '#8a5a36')];
  PINE_TIERS.forEach(([radius, height, base], i) => {
    const turn = [0, i * 0.5, 0];
    parts.push({
      geo: new THREE.ConeGeometry(radius, height, 7),
      color: greens[i],
      matrix: xf([0, base + height / 2, 0], turn),
    });
    if (snowy && i < 2) {
      const capHeight = height * 0.7 + 0.03;
      parts.push({
        geo: new THREE.ConeGeometry(radius * 0.7 + 0.06, capHeight, 7),
        color: SNOW,
        matrix: xf([0, base + height + 0.03 - capHeight / 2, 0], turn),
      });
    }
  });
  return merge(parts);
}

function oak() {
  return merge([
    trunk(0.22, 0.32, 1.3, '#7d5233'),
    blob([0, 2.08, 0], [0.98, 0.95, 0.98], '#5cb848', 1),
    blob([0.62, 1.78, 0.25], [0.7, 0.64, 0.7], '#76cf54', 2),
    blob([-0.56, 1.7, -0.3], [0.66, 0.6, 0.66], '#479f3d', 3),
  ]);
}

const PALM_SEGMENTS = [[0.28, 0.19, 0.05, '#b98d5e'], [0.22, 0.16, 0.13, '#c99d6b'], [0.19, 0.13, 0.21, '#b98d5e']];

function palm() {
  const parts = [];
  const tip = [0, 0, 0];
  for (const [bottom, top, lean, color] of PALM_SEGMENTS) {
    parts.push({
      geo: new THREE.CylinderGeometry(top, bottom, 0.96, 6).translate(0, 0.44, 0),
      color,
      matrix: xf(tip, [0, 0, lean]),
    });
    tip[0] -= Math.sin(lean) * 0.9;
    tip[1] += Math.cos(lean) * 0.9;
  }
  for (let i = 0; i < 6; i++) {
    const long = i % 2 === 1;
    const length = long ? 1.55 : 1.3;
    parts.push({
      geo: new THREE.ConeGeometry(0.3, length, 5).translate(0, length / 2, 0),
      color: long ? '#3fb65f' : '#5acd6d',
      matrix: xf(
        [tip[0], tip[1] + 0.04, tip[2]],
        [Math.PI / 2 + (long ? 0.3 : 0.55), (i * Math.PI) / 3 + 0.2, 0, 'YXZ'],
        [1, 1, 0.3],
      ),
    });
  }
  parts.push({ geo: new THREE.IcosahedronGeometry(0.17, 0), color: '#3fb65f', matrix: xf(tip) });
  for (const [x, y, z] of [[0.15, -0.15, 0.1], [-0.11, -0.17, -0.13]]) {
    parts.push({
      geo: new THREE.IcosahedronGeometry(0.11, 0),
      color: '#6b4428',
      matrix: xf([tip[0] + x, tip[1] + y, tip[2] + z]),
    });
  }
  return merge(parts);
}

const BOULDER = [[-0.08, 0.32, 0], [0.82, 0.55, 0.74]];
const PEBBLE = [[0.6, 0.13, 0.5], [0.28, 0.21, 0.25]];
const boulder = (color, pebbleColor, seed) => [blob(...BOULDER, color, seed), blob(...PEBBLE, pebbleColor, seed + 1)];

function elder() {
  return merge([
    trunk(0.36, 0.52, 2.1, '#5c3a22'),
    blob([0, 3.3, 0], [1.62, 1.45, 1.62], '#2f7d3c', 4),
    blob([1.05, 2.75, 0.4], [1.08, 0.95, 1.08], '#3a8f46', 5),
    blob([-0.95, 2.6, -0.5], [1.0, 0.9, 1.0], '#256b34', 6),
    blob([0.1, 2.5, -1.0], [0.85, 0.75, 0.85], '#33853f', 7),
    blob([-0.2, 2.45, 1.0], [0.8, 0.7, 0.8], '#2a7438', 8),
  ]);
}

function crag() {
  return merge([
    blob([-0.1, 0.52, 0], [1.22, 0.92, 1.12], '#5f6874', 12),
    blob([0.86, 0.3, 0.66], [0.6, 0.46, 0.56], '#6c7581', 13),
    blob([-0.82, 0.24, -0.62], [0.5, 0.38, 0.5], '#535c68', 14),
  ]);
}

const CRYSTAL_SHARDS = [
  [[0, 0.85, 0], [0.08, 0, -0.06], [0.24, 0.86, 0.24], '#35d6ee'],
  [[0.32, 0.55, 0.1], [0, 0.6, -0.45], [0.19, 0.62, 0.19], '#a4f2fb'],
  [[-0.3, 0.5, 0.18], [0.2, 0.3, 0.5], [0.17, 0.55, 0.17], '#a56bff'],
  [[0.02, 0.42, -0.32], [-0.5, 0.9, 0], [0.16, 0.48, 0.16], '#58e0f2'],
];
const STAR_SHARDS = [
  [[0, 0.82, 0], [0.05, 0.3, 0.08], [0.2, 0.8, 0.2], glow('#fff3a6', 1.4)],
  [[0.3, 0.5, 0.12], [0.1, 0.9, -0.6], [0.15, 0.6, 0.15], glow('#ffffff', 1.4)],
  [[-0.32, 0.45, 0.1], [0.25, 0.2, 0.7], [0.14, 0.55, 0.14], glow('#ffe873', 1.4)],
  [[0.05, 0.42, -0.34], [-0.7, 0.5, 0.1], [0.13, 0.5, 0.13], glow('#ffffff', 1.4)],
  [[-0.05, 0.36, 0.36], [0.75, 1.2, 0], [0.12, 0.44, 0.12], glow('#fff3a6', 1.4)],
];

function crystal() {
  return merge([blob([0, 0.14, 0], [0.56, 0.28, 0.5], '#7f8896', 50), ...spikes(CRYSTAL_SHARDS)]);
}

function shard() {
  return merge([
    blob([0, 0, 0], [0.76, 0.08, 0.72], '#2a2428', 80),
    blob([0, 0.1, 0], [0.5, 0.24, 0.46], '#453a3c', 81),
    ...spikes(STAR_SHARDS),
  ]);
}

const MEGA_SHARDS = [
  [[0, 2, 0], [0.05, 0.4, 0.04], [0.55, 2, 0.55], glow('#35d6ee', 1.2)],
  [[0.75, 1.3, 0.2], [0.1, 0.9, -0.45], [0.4, 1.4, 0.4], '#a56bff'],
  [[-0.8, 1.2, -0.1], [-0.1, 0.3, 0.5], [0.38, 1.3, 0.38], '#a4f2fb'],
  [[0.1, 1, 0.85], [0.5, 1.2, 0.05], [0.33, 1.1, 0.33], '#58e0f2'],
  [[-0.2, 1.1, -0.85], [-0.5, 0.5, -0.1], [0.36, 1.2, 0.36], '#8f5cf0'],
  [[0.95, 0.5, -0.7], [-0.6, 0.2, -0.7], [0.22, 0.6, 0.22], '#a4f2fb'],
  [[-0.9, 0.45, 0.75], [0.6, 0.9, 0.7], [0.22, 0.55, 0.22], '#a56bff'],
  [[1.1, 0.4, 0.75], [0.5, 0, -0.8], [0.18, 0.5, 0.18], '#35d6ee'],
];
const OBSIDIAN_SHARDS = [
  [[0, 0.75, 0], [0.1, 0.3, 0.1], [0.56, 0.85, 0.52], '#2a2238'],
  [[0.45, 0.5, 0.22], [0.2, 1, -0.5], [0.4, 0.62, 0.4], '#3a2d52'],
  [[-0.46, 0.45, -0.15], [-0.2, 0.4, 0.55], [0.42, 0.56, 0.4], '#231c30'],
  [[0.02, 0.4, -0.5], [-0.6, 0, 0.1], [0.36, 0.52, 0.36], '#342848'],
  [[-0.15, 0.36, 0.5], [0.65, 0.7, 0.1], [0.34, 0.46, 0.32], '#2f2542'],
  [[0.2, 1.0, 0.22], [0.25, 0, -0.3], [0.03, 0.2, 0.03], glow('#ff7a1f', 2)],
  [[-0.24, 0.8, 0.2], [0.2, 0, 0.5], [0.03, 0.18, 0.03], glow('#ff7a1f', 2)],
];

function mega() {
  return merge([blob([0, 0.2, 0], [1.3, 0.45, 1.2], '#6d7691', 82), ...spikes(MEGA_SHARDS)]);
}

function obsidian() {
  return merge([
    blob([0, 0.05, 0], [0.85, 0.14, 0.8], '#1c1826', 84),
    blob([0, 0.45, 0], [0.5, 0.52, 0.46], glow('#ff7a1f', 2), 85),
    ...spikes(OBSIDIAN_SHARDS),
  ]);
}

const BOOM = [[0, 0.46, 0], [0.46, 0.44, 0.46]];
const BOOM_SPOTS = [[0.3, 0.2], [1.5, 0.45], [2.7, 0.1], [3.9, 0.5], [5.1, 0.15], [0.9, 0.95], [3.3, 1.0], [5.6, 0.8], [2.1, -0.35], [4.6, -0.3]];
const BOOM_LEAVES = [
  [[0.42, 0.05, 0.16], [0, 0.4, -1.35], [0.11, 0.24, 0.05], '#4fae4c'],
  [[-0.38, 0.05, 0.25], [0, -0.6, 1.35], [0.11, 0.24, 0.05], '#66c659'],
  [[0.08, 0.05, -0.45], [-1.35, 0, 0], [0.11, 0.24, 0.05], '#4fae4c'],
  [[0.07, 1.01, 0], [0, 0, -0.7], [0.05, 0.12, 0.025], '#66c659'],
  [[-0.07, 1.01, 0.02], [0, 0, 0.7], [0.05, 0.12, 0.025], '#4fae4c'],
  [[0, 1.08, 0], [0, 0.5, 0], [0.035, 0.07, 0.035], glow('#fff3a6', 1.8)],
];

function boom() {
  return merge([
    blob([0, 0, 0], [0.45, 0.08, 0.45], '#3f8f3f', 86),
    ball(1, '#ff4a26', BOOM[0], BOOM[1]),
    ...BOOM_SPOTS.map(([azimuth, elevation]) => ball(0.11, '#ffd91f', onBlob(...BOOM, azimuth, elevation, 0.95))),
    prism(0.05, 0.08, 0.16, 6, '#4fae4c', [0, 0.95, 0]),
    ...spikes(BOOM_LEAVES),
  ]);
}

function stump() {
  return merge([
    trunk(0.19, 0.23, 0.38, '#7a5030'),
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 0.04, 6), color: '#e2bf8c', matrix: xf([0, 0.39, 0]) },
  ]);
}

const RESOURCE_SCALE = 1.5;

export function buildNodeGeometries() {
  const geos = {
    pine: pine(['#2e8f47', '#3daa52', '#57c664'], false),
    pineSnow: pine(['#2a7a6a', '#35917c', SNOW], true),
    oak: oak(),
    palm: palm(),
    elder: elder(),
    rock: merge(boulder('#9aa3ad', '#8a939e', 10)),
    crag: crag(),
    crystal: crystal(),
    stump: stump(),
    obsidian: obsidian(),
    boom: boom(),
  };
  for (const geo of Object.values(geos)) geo.scale(RESOURCE_SCALE, RESOURCE_SCALE, RESOURCE_SCALE);
  return { ...geos, shard: shard(), mega: mega(), spire: crownSpire(), core: obsidian().scale(2.4, 2.4, 2.4) };
}

const quill = (center, radii, azimuth, elevation, size, color) => ({
  geo: new THREE.OctahedronGeometry(1, 0),
  color,
  matrix: xf(onBlob(center, radii, azimuth, elevation, 1), [Math.PI / 2 - elevation, azimuth, 0, 'YXZ'], size),
});

const angryEye = (x, y, z, size) => [
  ball(size, '#ffffff', [x, y, z]),
  ball(size * 0.52, '#1d1b26', [x * 0.9, y + size * 0.05, z + size * 0.82], [1, 1, 0.6]),
  {
    geo: new THREE.BoxGeometry(size * 1.7, size * 0.5, size * 1.3),
    color: '#3a0a3f',
    matrix: xf([x, y + size * 0.9, z + size * 0.4], [-0.3, 0, Math.sign(x) * 0.5]),
  },
];

const JELLY = [[0, 0, 0], [0.7, 1.06, 0.68]];
const JELLY_QUILLS = [
  [Math.PI, 0.2], [Math.PI, 0.75], [Math.PI, 1.25], [2.2, 0.5], [-2.2, 0.5], [1.5, 0.25],
  [-1.5, 0.25], [1.3, 0.95], [-1.3, 0.95], [0.75, 0.12], [-0.75, 0.12], [0, 1.5],
];
const JELLY_TEETH = [[-0.21, 0.37, Math.PI], [-0.07, 0.37, Math.PI], [0.07, 0.37, Math.PI], [0.21, 0.37, Math.PI], [-0.14, 0.26, 0], [0, 0.26, 0], [0.14, 0.26, 0]];

function jelly() {
  return merge([
    blob(...JELLY, '#e01fb4', 70),
    blob([0, 0, 0], [0.78, 0.34, 0.76], '#9c14a8', 71),
    { geo: new THREE.BoxGeometry(0.62, 0.22, 0.16), color: '#3a0a3f', matrix: xf(onBlob(...JELLY, 0, 0.3, 1.04)) },
    ...JELLY_TEETH.map(([x, y, flip]) => ({
      geo: new THREE.ConeGeometry(0.05, 0.11, 4),
      color: '#ffffff',
      matrix: xf([x, y, 0.77], [flip, 0, 0]),
    })),
    ...angryEye(0.3, 0.92, 0.3, 0.25),
    ...angryEye(-0.3, 0.92, 0.3, 0.25),
    ...JELLY_QUILLS.map(([azimuth, elevation]) => quill(...JELLY, azimuth, elevation, [0.08, 0.24, 0.08], '#ff8ae2')),
  ]);
}

const HOPPER = [[0, 0.42, 0], [0.31, 0.3, 0.3]];
const SPARKLES = [
  [[0.36, 0.72, 0.08], [0, 0, -0.7], [0.035, 0.17, 0.035], glow('#fff7c9', 1.6)],
  [[-0.38, 0.5, 0.1], [0.2, 0, 1.2], [0.03, 0.15, 0.03], glow('#fff7c9', 1.6)],
  [[0, 0.92, 0.02], [0, 0.6, 0], [0.035, 0.16, 0.035], glow('#fff7c9', 1.6)],
  [[0.1, 0.56, -0.36], [-1.1, 0, -0.2], [0.03, 0.15, 0.03], glow('#fff7c9', 1.6)],
];

function hopper(body, trim, sparkly) {
  return merge([
    ball(1, body, HOPPER[0], HOPPER[1]),
    ball(0.09, '#ffffff', [0, 0.36, -0.31]),
    { geo: new THREE.OctahedronGeometry(0.035, 0), color: trim, matrix: xf(onBlob(...HOPPER, 0, 0.05, 1.02)) },
    ...[1, -1].flatMap((side) => [
      ball(1, trim, [side * 0.17, 0.08, 0.1], [0.15, 0.1, 0.26]),
      ...spikes([[[side * 0.14, 0.76, -0.03], [-0.15, 0, -side * 0.22], [0.075, 0.27, 0.05], trim]]),
      ball(0.065, '#1d1b26', onBlob(...HOPPER, side * 0.5, 0.2, 0.97)),
      { geo: new THREE.OctahedronGeometry(0.024, 0), color: '#ffffff', matrix: xf(onBlob(...HOPPER, side * 0.46, 0.3, 1.16)) },
    ]),
    ...(sparkly ? spikes(SPARKLES) : []),
  ]);
}

const GOLEM_HEAD = [[0, 2.36, 0.2], [0.56, 0.46, 0.52]];
const GOLEM_ROCKS = [
  [[0, 0.75, 0], [1, 0.85, 0.85], '#8a929d'],
  [[0, 1.65, 0.05], [1.15, 0.75, 0.9], '#9aa2ad'],
  [...GOLEM_HEAD, '#a7afb9'],
  [[0, 2.53, 0.56], [0.5, 0.12, 0.2], '#7c848f'],
  [[0.98, 1.95, 0], [0.5, 0.42, 0.5], '#848c97'],
  [[-0.98, 1.95, 0], [0.5, 0.42, 0.5], '#848c97'],
  [[1.14, 1.3, 0.15], [0.36, 0.5, 0.4], '#939ba6'],
  [[-1.14, 1.3, 0.15], [0.36, 0.5, 0.4], '#939ba6'],
  [[1.14, 0.72, 0.32], [0.42, 0.4, 0.45], '#7c848f'],
  [[-1.14, 0.72, 0.32], [0.42, 0.4, 0.45], '#7c848f'],
  [[0.5, 0.28, 0.15], [0.48, 0.36, 0.55], '#7c848f'],
  [[-0.5, 0.28, 0.15], [0.48, 0.36, 0.55], '#7c848f'],
];
const GOLEM_MOSS = [
  [[0, 2.7, 0.12], [0.42, 0.14, 0.38], '#5fae48'],
  [[0.98, 2.28, 0], [0.4, 0.15, 0.4], '#6dbb50'],
  [[-1.06, 2.24, -0.1], [0.3, 0.13, 0.34], '#5fae48'],
  [[0.45, 1.78, 0.82], [0.3, 0.26, 0.14], '#559f43'],
  [[-1.2, 1.02, 0.5], [0.24, 0.2, 0.16], '#6dbb50'],
];

function golem() {
  return merge([
    ...[...GOLEM_ROCKS, ...GOLEM_MOSS].map(([center, radii, color], i) => blob(center, radii, color, 100 + i)),
    { geo: new THREE.BoxGeometry(0.74, 0.2, 0.3), color: '#30343d', matrix: xf([0, 2.36, 0.62]) },
    { geo: new THREE.BoxGeometry(0.34, 0.06, 0.16), color: '#30343d', matrix: xf([0, 2.12, 0.66]) },
    ...[1, -1].map((side) => ({
      geo: new THREE.OctahedronGeometry(0.1, 0),
      color: glow('#ff8a1f', 2.2),
      matrix: xf([side * 0.19, 2.36, 0.76], [0, Math.PI / 4, 0]),
    })),
  ]);
}

const SPITTER_BODY = [[0, 0.5, 0], [0.55, 0.6, 0.5]];
const SPITTER_HEAD = [[0, 0.86, 0.06], [0.46, 0.42, 0.44]];
const SPITTER_BODY_QUILLS = [[0.9, 0.2], [1.8, 0.2], [2.7, 0.2], [-0.9, 0.2], [-1.8, 0.2], [-2.7, 0.2], [Math.PI, 0.55]];
const SPITTER_HEAD_QUILLS = [[Math.PI, 0.6], [2.2, 0.9], [-2.2, 0.9], [1.6, 0.3], [-1.6, 0.3], [0, 1.45], [Math.PI, 1.2]];
const SPINE = '#7a2fd1';

function spitter() {
  return merge([
    blob([0, 0, 0], [0.72, 0.13, 0.68], '#7fae12', 120),
    blob(...SPITTER_BODY, '#b4e31c', 121),
    blob(...SPITTER_HEAD, '#d2f52e', 122),
    { geo: new THREE.TorusGeometry(0.25, 0.09, 5, 9), color: '#ff2d3d', matrix: xf([0, 0.84, 0.54]) },
    prism(0.24, 0.24, 0.06, 9, '#5a0a12', [0, 0.84, 0.53], [Math.PI / 2, 0, 0]),
    ...spikes(around(6, (a) => [[Math.sin(a) * 0.17, 0.84 + Math.cos(a) * 0.17, 0.58], [0, 0, -a], [0.035, 0.08, 0.035], '#ffffff'])),
    ...[1, -1].flatMap((side) => [
      blob([side * 0.6, 0.6, -0.02], [0.17, 0.3, 0.17], '#b4e31c', 123),
      blob([side * 0.46, 0.42, -0.02], [0.2, 0.13, 0.14], '#9ccc16', 124),
      ...spikes([[[side * 0.6, 0.95, -0.02], [0, 0, -side * 0.2], [0.05, 0.16, 0.05], SPINE]]),
      ...angryEye(side * 0.26, 1.3, 0.14, 0.17),
    ]),
    ...SPITTER_BODY_QUILLS.map(([azimuth, elevation]) => quill(...SPITTER_BODY, azimuth, elevation, [0.06, 0.22, 0.06], SPINE)),
    ...SPITTER_HEAD_QUILLS.map(([azimuth, elevation]) => quill(...SPITTER_HEAD, azimuth, elevation, [0.06, 0.22, 0.06], SPINE)),
  ]);
}

const HEX_TURN = [0, Math.PI / 6, 0];
const SENTINEL_SHARDS = [
  [[0.35, 0.12, 0.2], [0.3, 0, -0.9], [0.07, 0.22, 0.07], '#9eeaf7'],
  [[-0.3, 0.1, -0.25], [-0.5, 0, 1], [0.06, 0.2, 0.06], '#c9f6ff'],
  [[0.95, 1.3, 0.3], [0.2, 0, -0.3], [0.11, 0.36, 0.11], '#9eeaf7'],
  [[-0.8, 2, -0.6], [-0.2, 0, 0.25], [0.1, 0.32, 0.1], '#d8fbff'],
  [[-0.25, 2.6, 0.95], [0.3, 0, 0.1], [0.09, 0.28, 0.09], '#b79cff'],
  [[0, 2, 0.5], [0, 0, 0], [0.24, 0.11, 0.1], glow('#ff5fa8', 2)],
];

function sentinel() {
  return merge([
    blob([0, 0, 0], [0.7, 0.1, 0.7], '#3d4a66', 130),
    { geo: new THREE.ConeGeometry(0.55, 0.7, 6), color: '#7fdcf2', matrix: xf([0, 0.75, 0], [Math.PI, Math.PI / 6, 0]) },
    prism(0.42, 0.55, 1.5, 6, '#bff4ff', [0, 1.85, 0], HEX_TURN),
    { geo: new THREE.ConeGeometry(0.42, 0.65, 6), color: glow('#e9fcff', 1.2), matrix: xf([0, 2.925, 0], HEX_TURN) },
    prism(0.56, 0.6, 0.26, 6, '#17324d', [0, 2, 0], HEX_TURN),
    ...spikes(SENTINEL_SHARDS),
  ]);
}

const TURRET_LEAVES = [
  [[-0.2, 0.6, 0], [0, 0, 0.5], [0.2, 0.035, 0.1], '#4fae4c'],
  [[0.17, 0.52, 0.03], [0, 0.4, -0.6], [0.15, 0.03, 0.08], '#66c659'],
];

function turret() {
  return merge([
    prism(0.3, 0.22, 0.32, 8, '#d9824a', [0, 0.16, 0]),
    prism(0.34, 0.32, 0.08, 8, '#e89a62', [0, 0.34, 0]),
    prism(0.27, 0.27, 0.02, 8, '#5a3b2a', [0, 0.385, 0]),
    prism(0.045, 0.06, 0.44, 6, '#4fae4c', [0, 0.6, 0]),
    ball(0.2, '#7ed957', [0, 0.84, 0.02]),
    prism(0.11, 0.08, 0.22, 7, '#ffd23f', [0, 0.84, 0.28], [Math.PI / 2, 0, 0]),
    prism(0.075, 0.075, 0.02, 7, '#3a2a12', [0, 0.84, 0.395], [Math.PI / 2, 0, 0]),
    ball(0.04, '#1d1b26', [0.09, 0.92, 0.19]),
    ball(0.04, '#1d1b26', [-0.09, 0.92, 0.19]),
    ...spikes(TURRET_LEAVES),
  ]);
}

const ALIEN = { skin: '#7bd957', shade: '#58b743', eye: '#0b0d17', suit: '#eef1f6', pack: '#c3cad8', trim: '#7a4fe0', dark: '#3a2f6b', metal: '#9aa3b8', gun: '#e8483f', gold: '#ffd23f' };
const round = (color, position, radii, rotation) => ({ geo: new THREE.IcosahedronGeometry(1, 2), color, matrix: xf(position, rotation, radii) });
const band = (radius, tube, color, position, rotation) => ({ geo: new THREE.TorusGeometry(radius, tube, 5, 14), color, matrix: xf(position, rotation) });

function alienEye(side) {
  return [
    round(ALIEN.eye, [side * 0.46, 2.72, 0.74], [0.36, 0.52, 0.2], [-0.12, side * 0.52, -side * 0.5]),
    ball(0.09, '#ffffff', [side * 0.37, 2.98, 0.9]),
    ball(0.045, '#ffffff', [side * 0.6, 2.62, 0.84]),
  ];
}

function rayGun(x, y, z) {
  return [
    { geo: new THREE.BoxGeometry(0.13, 0.34, 0.16), color: ALIEN.dark, matrix: xf([x, y - 0.2, z - 0.08], [0.25, 0, 0]) },
    round(ALIEN.gun, [x, y, z + 0.06], [0.2, 0.2, 0.38]),
    { geo: new THREE.BoxGeometry(0.05, 0.26, 0.34), color: ALIEN.gold, matrix: xf([x, y + 0.22, z - 0.12], [-0.3, 0, 0]) },
    prism(0.06, 0.09, 0.62, 8, ALIEN.metal, [x, y, z + 0.66], [Math.PI / 2, 0, 0]),
    band(0.2, 0.05, ALIEN.gold, [x, y, z + 0.5]),
    band(0.15, 0.045, ALIEN.gold, [x, y, z + 0.68]),
    band(0.1, 0.04, ALIEN.gold, [x, y, z + 0.84]),
    ball(0.11, glow('#6dff8a', 2), [x, y, z + 1.0]),
  ];
}

function warden() {
  return merge([
    round(ALIEN.suit, [0, 1.36, 0], [0.74, 0.64, 0.6]),
    prism(0.68, 0.64, 0.16, 12, ALIEN.trim, [0, 0.96, 0]),
    { geo: new THREE.BoxGeometry(0.5, 0.34, 0.14), color: ALIEN.dark, matrix: xf([0, 1.5, 0.52], [-0.18, 0, 0]) },
    ...[['#ff5a4f', -0.14], [ALIEN.gold, 0], ['#6dff8a', 0.14]].map(([color, x]) => ball(0.055, glow(color, 1.8), [x, 1.52, 0.61])),
    band(0.5, 0.12, ALIEN.metal, [0, 1.96, 0], [Math.PI / 2, 0, 0]),
    { geo: new THREE.BoxGeometry(0.8, 0.84, 0.36), color: ALIEN.pack, matrix: xf([0, 1.5, -0.66]) },
    ...[1, -1].map((side) => prism(0.15, 0.15, 0.78, 8, ALIEN.trim, [side * 0.22, 1.52, -0.9])),
    prism(0.02, 0.02, 0.6, 5, ALIEN.metal, [0.3, 2.2, -0.74]),
    ball(0.07, glow('#ff5a4f', 2), [0.3, 2.52, -0.74]),
    round(ALIEN.skin, [0, 2.3, 0.06], [0.6, 0.52, 0.58]),
    round(ALIEN.skin, [0, 2.9, -0.02], [1.04, 0.8, 0.96]),
    round(ALIEN.shade, [0, 3.02, -0.3], [0.9, 0.7, 0.78]),
    ...alienEye(1),
    ...alienEye(-1),
    ball(0.03, ALIEN.eye, [0.07, 2.36, 0.65]),
    ball(0.03, ALIEN.eye, [-0.07, 2.36, 0.65]),
    { geo: new THREE.BoxGeometry(0.2, 0.035, 0.06), color: ALIEN.eye, matrix: xf([0, 2.14, 0.6]) },
    ...[1, -1].flatMap((side) => [
      prism(0.025, 0.035, 0.5, 5, ALIEN.shade, [side * 0.5, 3.75, -0.1], [0, 0, -side * 0.4]),
      ball(0.1, glow(ALIEN.gold, 1.7), [side * 0.6, 4, -0.1]),
      ball(0.25, ALIEN.suit, [side * 0.8, 1.66, 0]),
      prism(0.25, 0.29, 0.62, 8, ALIEN.suit, [side * 0.4, 0.62, 0]),
      prism(0.3, 0.3, 0.1, 8, ALIEN.trim, [side * 0.4, 0.36, 0]),
      round(ALIEN.dark, [side * 0.42, 0.16, 0.12], [0.34, 0.26, 0.5]),
    ]),
    prism(0.17, 0.19, 0.62, 8, ALIEN.suit, [0.98, 1.36, 0.04], [0, 0, 0.3]),
    prism(0.2, 0.2, 0.09, 8, ALIEN.trim, [1.06, 1.12, 0.04], [0, 0, 0.3]),
    ball(0.2, ALIEN.skin, [1.1, 0.96, 0.05]),
    prism(0.17, 0.19, 0.66, 8, ALIEN.suit, [-0.86, 1.56, 0.36], [Math.PI / 2 - 0.2, 0, 0]),
    prism(0.2, 0.2, 0.09, 8, ALIEN.trim, [-0.86, 1.5, 0.66], [Math.PI / 2 - 0.2, 0, 0]),
    ball(0.2, ALIEN.skin, [-0.86, 1.46, 0.8]),
    ...rayGun(-0.86, 1.68, 0.86),
  ]);
}

function popper() {
  return merge([
    ball(0.5, '#3b3446', [0, 0.5, 0]),
    ball(0.5, '#ff6a2b', [0, 0.52, 0.04], [0.92, 0.6, 0.92]),
    prism(0.12, 0.16, 0.14, 8, '#5a5266', [0, 1.02, 0]),
    { geo: new THREE.CylinderGeometry(0.025, 0.025, 0.26, 5), color: '#2a2530', matrix: xf([0.05, 1.2, 0], [0, 0, -0.4]) },
    ...spikes([[[0.11, 1.34, 0], [0, 0, 0.5], [0.09, 0.12, 0.09], glow('#ffd34a', 2)]]),
    ...angryEye(0.17, 0.62, 0.38, 0.13),
    ...angryEye(-0.17, 0.62, 0.38, 0.13),
    { geo: new THREE.BoxGeometry(0.26, 0.05, 0.05), color: '#2a2530', matrix: xf([0, 0.4, 0.47]) },
  ]);
}

function charger() {
  return merge([
    blob([0, 0.62, -0.05], [0.72, 0.55, 0.88], '#7b4a2e', 90),
    blob([0, 0.82, -0.25], [0.62, 0.42, 0.6], '#5e3621', 91),
    ball(0.36, '#8f5a3a', [0, 0.62, 0.72], [1.1, 0.95, 0.8]),
    ball(0.16, '#f0b8a0', [0, 0.52, 1.0], [1.3, 0.8, 0.6]),
    ...[1, -1].flatMap((side) => [
      { geo: new THREE.ConeGeometry(0.11, 0.6, 6), color: '#f4ecd8', matrix: xf([side * 0.36, 0.98, 0.72], [0.9, 0, -side * 0.9]) },
      ...angryEye(side * 0.18, 0.76, 0.98, 0.1),
      ball(0.16, '#3b2417', [side * 0.4, 0.14, 0.38], [1, 0.9, 1.1]),
      ball(0.16, '#3b2417', [side * 0.4, 0.14, -0.5], [1, 0.9, 1.1]),
    ]),
  ]);
}

export function buildCritterGeometries() {
  return {
    blob: jelly(),
    hopper: hopper('#ff8fc4', '#9b6bff', false),
    spitter: spitter(),
    golem: golem(),
    sentinel: sentinel(),
    golden: hopper('#ffcf33', '#ff9f1c', true),
    turret: turret(),
    warden: warden(),
    popper: popper(),
    charger: charger(),
  };
}

function portal() {
  return merge([
    {
      geo: new THREE.TorusGeometry(1.5, 0.24, 5, 14),
      color: '#6f7890',
      matrix: xf([0, 0.06, 0], [Math.PI / 2, 0, 0], [1, 1, 0.9]),
    },
    ...around(7, (a, i) => {
      const tall = 0.75 + (i % 3) * 0.2;
      return [
        blob([Math.sin(a) * 1.55, tall * 0.8, Math.cos(a) * 1.55], [0.26, tall, 0.22], i % 2 ? '#8a93a8' : '#7a8398', 150 + i),
        ...spikes([[[Math.sin(a) * 1.32, tall, Math.cos(a) * 1.32], [0, a, 0], [0.05, 0.1, 0.05], glow('#7ff3ff', 1.8)]]),
      ];
    }).flat(),
  ]);
}

function geyser() {
  return merge([
    prism(0.36, 0.8, 0.72, 9, '#b9aa98', [0, 0.36, 0]),
    prism(0.27, 0.27, 0.02, 9, '#3fbfd9', [0, 0.73, 0]),
    ...around(6, (a, i) =>
      blob([Math.sin(a) * 0.36, 0.72, Math.cos(a) * 0.36], [0.15, 0.1, 0.15], i % 2 ? '#e8e0d2' : '#cfc4b3', 160 + i)),
    ...around(5, (a, i) => blob([Math.sin(a) * 0.66, 0.05, Math.cos(a) * 0.66], [0.17, 0.15, 0.17], '#a39582', 170 + i)),
  ]);
}

function springRock() {
  return merge([blob([0, 0.06, 0], [0.5, 0.26, 0.5], '#e9e3d7', 190)]);
}

const SPIRE_SHARDS = [
  [[1.3, 1.6, 0.3], [0.1, 0.5, -0.4], [0.5, 1.9, 0.5], '#a56bff'],
  [[-1.2, 1.4, -0.5], [-0.15, 0.2, 0.42], [0.45, 1.7, 0.45], '#58e0f2'],
  [[0.2, 1.2, 1.3], [0.45, 0.9, 0.05], [0.4, 1.4, 0.4], '#c9a8ff'],
  [[-0.3, 1.1, -1.35], [-0.45, 0.3, -0.05], [0.42, 1.5, 0.42], '#35d6ee'],
];

function crownSpire() {
  return merge([
    blob([0, 0.3, 0], [2, 0.7, 1.9], '#6d7691', 180),
    prism(0.85, 1.25, 5.6, 6, glow('#7fe6f7', 1.1), [0, 2.8, 0], HEX_TURN),
    { geo: new THREE.ConeGeometry(0.85, 3.4, 6), color: glow('#d9fbff', 1.25), matrix: xf([0, 7.3, 0], HEX_TURN) },
    ...spikes(SPIRE_SHARDS),
  ]);
}

function ship(trim = '#e8483f') {
  return merge([
    prism(0.9, 0.7, 0.2, 12, '#4a5260', [0, 0.62, 0]),
    prism(2.5, 1.2, 0.5, 16, '#f6ecd4', [0, 0.95, 0]),
    prism(2.54, 2.54, 0.12, 16, trim, [0, 1.2, 0]),
    prism(1.5, 2.5, 0.45, 16, '#fbf4e2', [0, 1.425, 0]),
    prism(1.2, 1.28, 0.14, 16, trim, [0, 1.68, 0]),
    ball(1, '#9fe8ff', [0, 1.62, 0], [1.1, 0.96, 1.1]),
    ...around(10, (a) => ball(0.17, glow('#ffe27a', 1.6), [Math.sin(a) * 2.05, 1.41, Math.cos(a) * 2.05])),
    ...around(3, (a) => [
      prism(0.07, 0.07, 1.05, 6, '#4a5260', [Math.sin(a) * 1.62, 0.42, Math.cos(a) * 1.62], [-0.62, a, 0, 'YXZ']),
      prism(0.2, 0.26, 0.08, 8, trim, [Math.sin(a) * 1.93, 0.04, Math.cos(a) * 1.93]),
    ]).flat(),
  ]);
}

function pod() {
  return merge([
    prism(0.8, 0.5, 0.5, 10, '#3a3636', [0, 0.25, 0]),
    prism(0.8, 0.8, 1.5, 10, '#8d96a6', [0, 1.25, 0]),
    prism(0.83, 0.83, 0.14, 10, '#ff8a2e', [0, 1.95, 0]),
    { geo: new THREE.ConeGeometry(0.8, 1, 10), color: '#a9b1bf', matrix: xf([0, 2.5, 0]) },
    { geo: new THREE.ConeGeometry(0.34, 0.44, 10), color: '#3a3636', matrix: xf([0, 2.8, 0]) },
    { geo: new THREE.BoxGeometry(0.56, 0.8, 0.1), color: '#c3cad6', matrix: xf([0, 1.2, 0.76]) },
    { geo: new THREE.BoxGeometry(0.3, 0.22, 0.06), color: glow('#7fe6f7', 1.4), matrix: xf([0, 1.36, 0.81]) },
    blob([0.5, 0.6, -0.5], [0.3, 0.36, 0.3], '#57504c', 200),
    blob([-0.62, 1.5, 0.2], [0.24, 0.3, 0.3], '#57504c', 201),
    ...around(3, (a) => ({
      geo: new THREE.BoxGeometry(0.1, 1.2, 0.7),
      color: '#5d6675',
      matrix: xf([Math.sin(a + 1) * 1.02, 0.52, Math.cos(a + 1) * 1.02], [-0.4, a + 1, 0, 'YXZ']),
    })),
  ]);
}

export function buildPlaceGeometries() {
  return {
    portal: portal(),
    geyser: geyser(),
    springRock: springRock(),
    crownSpire: crownSpire(),
    ship: ship(),
    tour: ship('#8a5cff'),
    pod: pod(),
  };
}

const SHADOW_SIZE = 32;
const shadowData = new Uint8Array(SHADOW_SIZE * SHADOW_SIZE * 4);
for (let y = 0; y < SHADOW_SIZE; y++) {
  for (let x = 0; x < SHADOW_SIZE; x++) {
    const a = Math.max(0, 1 - Math.hypot(x + 0.5 - SHADOW_SIZE / 2, y + 0.5 - SHADOW_SIZE / 2) / (SHADOW_SIZE / 2));
    shadowData[(y * SHADOW_SIZE + x) * 4 + 3] = Math.round(255 * a * a * (3 - 2 * a));
  }
}
const shadowMap = new THREE.DataTexture(shadowData, SHADOW_SIZE, SHADOW_SIZE, THREE.RGBAFormat);
shadowMap.minFilter = THREE.LinearFilter;
shadowMap.magFilter = THREE.LinearFilter;
shadowMap.needsUpdate = true;

const HALF = Math.PI / 2;

const facets = (geometry, low) => {
  const geo = geometry.toNonIndexed();
  const count = geo.attributes.position.count;
  const color = [];
  for (let i = 0; i < count; i++) {
    const k = low + (1 - low) * hash(Math.floor(i / 3), 11, 5, 2);
    color.push(k, k, k);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geo;
};

export function rimmed(geo) {
  const { position, normal } = geo.attributes;
  const sums = new Map();
  const keys = [];
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) * 1e3)},${Math.round(position.getY(i) * 1e3)},${Math.round(position.getZ(i) * 1e3)}`;
    if (!sums.has(key)) sums.set(key, new THREE.Vector3());
    sums.get(key).add(n.fromBufferAttribute(normal, i));
    keys.push(key);
  }
  const rim = new Float32Array(position.count * 3);
  keys.forEach((key, i) => n.copy(sums.get(key)).normalize().toArray(rim, i * 3));
  geo.setAttribute('rim', new THREE.BufferAttribute(rim, 3));
  return geo;
}

const rainbowGem = new THREE.OctahedronGeometry(1, 0);
rainbowGem.setAttribute('color', new THREE.Float32BufferAttribute(
  Array.from({ length: 24 }, (_, i) => new THREE.Color().setHSL(Math.floor(i / 3) / 8, 0.85, 0.72, THREE.SRGBColorSpace).toArray()).flat(),
  3,
));

const SHAPES = {
  gem: rainbowGem,
  timeDome: new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, HALF),
  timeRim: new THREE.TorusGeometry(1, 0.012, 4, 64).rotateX(HALF),
  wardDisc: facets(new THREE.SphereGeometry(1.67, 6, 2, 0, Math.PI * 2, 0, 0.5).rotateX(HALF).translate(0, 0, -1.5), 0.45),
  ball: new THREE.SphereGeometry(1, 20, 14),
  tube: new THREE.CylinderGeometry(1, 1, 1, 14).rotateX(HALF),
  flare: new THREE.CylinderGeometry(1, 0.45, 1, 14).rotateX(HALF),
  cone: new THREE.ConeGeometry(1, 1, 12).rotateX(HALF).translate(0, 0, 0.5),
  rod: new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0),
  ring: new THREE.TorusGeometry(1, 0.3, 8, 20),
  box: new THREE.BoxGeometry(1, 1, 1),
  crownRing: new THREE.TorusGeometry(0.2, 0.035, 8, 24).rotateX(HALF),
  crownPoint: new THREE.ConeGeometry(0.05, 0.15, 8).translate(0, 0.085, 0),
  shadow: new THREE.CircleGeometry(0.62, 24).rotateX(-HALF),
  bubble: new THREE.SphereGeometry(1.25, 24, 16),
  canopy: new THREE.SphereGeometry(1, 16, 5, 0, Math.PI * 2, 0, 1.05),
};
for (const key of ['gem', 'ball', 'tube', 'flare', 'cone', 'rod', 'ring', 'box', 'crownRing', 'crownPoint', 'canopy']) rimmed(SHAPES[key]);
const turned = new THREE.Matrix3();

function paint(shape, color, unlit, matrix) {
  const src = SHAPES[shape];
  const count = src.attributes.position.count;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', src.attributes.position.clone());
  geo.setAttribute('normal', src.attributes.normal.clone());
  geo.setAttribute('rim', src.attributes.rim.clone());
  geo.setAttribute('color', color ? new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [color.r, color.g, color.b]).flat(), 3) : src.attributes.color.clone());
  geo.setAttribute('unlit', new THREE.Float32BufferAttribute(new Float32Array(count).fill(unlit ? 1 : 0), 1));
  geo.setIndex(src.index ? src.index.clone() : Array.from({ length: count }, (_, i) => i));
  if (matrix) {
    geo.applyMatrix4(matrix);
    geo.attributes.rim.applyNormalMatrix(turned.getNormalMatrix(matrix));
  }
  return geo;
}

const GRIP = new THREE.Vector3(0, -0.02, 0);
const SHOULDER_GRIP = new THREE.Vector3(0.1, -0.14, 0);
const STAFF_GRIP = new THREE.Vector3(0, 0.16, 0);
const GUARD_GRIP = new THREE.Vector3(-0.05, 0, -0.06);

const RIFLE = [
  ['held', 'box', 'wood', [0, -0.02, -0.14], [0.07, 0.11, 0.2]],
  ['held', 'tube', 'shell', [0, 0, 0.12], [0.055, 0.055, 0.4]],
  ['held', 'tube', 'metal', [0, 0, 0.66], [0.035, 0.035, 0.7]],
  ['held', 'ring', 'accent', [0, 0, 1], [0.05, 0.05, 0.05]],
  ['held', 'tube', 'metal', [0, 0.1, 0.16], [0.042, 0.042, 0.24]],
  ['held', 'ring', 'accent', [0, 0.1, 0.29], [0.04, 0.04, 0.04]],
];
const FISTS = ['armR', 'armL'].flatMap((arm) => [
  [arm, 'ball', 'red', [0, -0.3, 0], [0.2, 0.2, 0.2]],
  [arm, 'tube', 'shell', [0, -0.14, 0], [0.12, 0.12, 0.06], [HALF, 0, 0]],
]);
const STAFF = [['held', 'rod', 'wood', [0, -0.36, 0], [0.035, 1.3, 0.035]]];
const QUILLS = around(8, (a) => a + Math.PI / 8).flatMap((a) => [
  ['body', 'tube', 'metal', [Math.sin(a) * 0.6, 0.74, Math.cos(a) * 0.6], [0.06, 0.06, 0.24], [0, a, 0]],
  ['body', 'ring', 'accent', [Math.sin(a) * 0.72, 0.74, Math.cos(a) * 0.72], [0.06, 0.06, 0.06], [0, a, 0]],
]);
const BARRELS = around(6, (a) => ['spin', 'tube', 'metal', [Math.sin(a) * 0.07, Math.cos(a) * 0.07, 0.32], [0.026, 0.026, 0.5]]);
const ROCKETS = [1, -1].flatMap((side) => [
  ['body', 'tube', 'shell', [side * 0.22, 0.52, -0.62], [0.1, 0.1, 0.4], [HALF, 0, 0]],
  ['body', 'cone', 'red', [side * 0.22, 0.72, -0.62], [0.1, 0.1, 0.16], [-HALF, 0, 0]],
  ['body', 'flare', 'metal', [side * 0.22, 0.28, -0.62], [0.12, 0.12, 0.1], [HALF, 0, 0]],
  ['body', 'cone', 'fire', [side * 0.22, 0.26, -0.62], [0.08, 0.08, 0.2], [HALF, 0, 0]],
]);
const SPRING = [
  ...[0.09, 0.19, 0.29, 0.39].map((y) => ['spring', 'ring', 'metal', [0, y, 0], [0.14, 0.14, 0.12], [HALF, 0, 0]]),
  ['spring', 'rod', 'dark', [0, 0, 0], [0.04, 0.46, 0.04]],
  ['spring', 'ball', 'dark', [0, 0.03, 0], [0.09, 0.045, 0.09]],
  ['spring', 'tube', 'red', [0, 0.46, 0], [0.34, 0.34, 0.05], [HALF, 0, 0]],
  ['held', 'rod', 'metal', [0, -0.38, -0.39], [0.035, 0.55, 0.035], [0.8, 0, 0]],
  ['held', 'tube', 'metal', [0, 0, 0], [0.035, 0.035, 1], [0, HALF, 0]],
  ['held', 'ball', 'red', [0.5, 0, 0], [0.07, 0.07, 0.07]],
  ['held', 'ball', 'red', [-0.5, 0, 0], [0.07, 0.07, 0.07]],
  ['head', 'cone', 'red', [0, 0.47, 0.26], [0.12, 0.12, 0.34], [-1.07, 0, 0]],
  ['head', 'ring', 'metal', [0, 0.47, 0.26], [0.12, 0.12, 0.09], [-1.07, 0, 0]],
];

const PISTOL = [
  ['held', 'tube', 'shell', [0, 0, 0.06], [0.06, 0.06, 0.2]],
  ['held', 'tube', 'metal', [0, 0, 0.2], [0.035, 0.035, 0.1]],
  ['held', 'ring', 'accent', [0, 0, 0.25], [0.045, 0.045, 0.045]],
];

const gear = (spec) => ({
  held: [0, 0, 0],
  muzzle: [0, 0.4, 0.8],
  guard: null,
  tilt: 0,
  lift: 0,
  bounce: 0,
  flies: 0,
  spin: [0, 0],
  gripR: null,
  gripL: null,
  ...spec,
});

const GEAR = {
  sprout: gear({
    muzzle: [0, 0, 0.42],
    held: [-0.7, 0.36, 0.34],
    gripR: GRIP,
    parts: [
      ['held', 'tube', 'shell', [0, 0, 0.08], [0.075, 0.075, 0.26]],
      ['held', 'tube', 'metal', [0, 0, 0.27], [0.045, 0.045, 0.14]],
      ['held', 'ring', 'accent', [0, 0, 0.34], [0.055, 0.055, 0.055]],
      ['held', 'ball', 'accent', [0, 0.09, 0.04], [0.07, 0.07, 0.07]],
    ],
  }),
  longshot: gear({ muzzle: [0, 0, 1.08], held: [-0.7, 0.36, 0.3], gripR: GRIP, parts: RIFLE }),
  skywire: gear({
    muzzle: [0, 0, 1.08],
    held: [-0.7, 0.36, 0.3],
    gripR: GRIP,
    parts: [
      ...RIFLE,
      ['held', 'tube', 'dark', [0, -0.11, 0.3], [0.05, 0.05, 0.32]],
      ['held', 'cone', 'metal', [0, -0.11, 0.5], [0.06, 0.06, 0.12]],
      ['held', 'cone', 'accent', [0.05, -0.11, 0.47], [0.02, 0.02, 0.08], [0, 0.6, 0]],
      ['held', 'cone', 'accent', [-0.05, -0.11, 0.47], [0.02, 0.02, 0.08], [0, -0.6, 0]],
      ['body', 'tube', 'dark', [0, 0.5, -0.64], [0.19, 0.19, 0.18], [0, HALF, 0]],
      ['body', 'ring', 'wood', [0, 0.5, -0.64], [0.17, 0.17, 0.22], [0, HALF, 0]],
    ],
  }),
  orbiter: gear({
    muzzle: [0, 0, 1.08],
    held: [-0.7, 0.36, 0.3],
    gripR: GRIP,
    spin: [2.5, 14],
    parts: [
      ...RIFLE,
      ['spin', 'ring', 'accent', [0, 0, 0.72], [0.17, 0.17, 0.1]],
      ['spin', 'ball', 'shell', [0.17, 0, 0.72], [0.08, 0.08, 0.035]],
      ['spin', 'ball', 'lamp', [-0.17, 0, 0.72], [0.04, 0.04, 0.04]],
    ],
  }),
  sprayer: gear({
    muzzle: [0, 0, 0.44],
    held: [-0.72, 0.36, 0.36],
    gripR: GRIP,
    parts: [
      ['held', 'tube', 'shell', [0, 0, 0.06], [0.09, 0.09, 0.24]],
      ['held', 'flare', 'metal', [0, 0, 0.27], [0.15, 0.15, 0.2]],
      ['held', 'ring', 'accent', [0, 0, 0.37], [0.14, 0.14, 0.1]],
      ['held', 'ball', 'accent', [0, 0.19, 0.04], [0.13, 0.15, 0.13]],
      ['held', 'rod', 'metal', [0, 0.04, 0.04], [0.04, 0.08, 0.04]],
    ],
  }),
  hedgehog: gear({
    parts: QUILLS,
  }),
  gatling: gear({
    muzzle: [0, 0, 0.58],
    held: [-0.76, 0.34, 0.32],
    gripR: GRIP,
    spin: [0, 34],
    parts: [
      ['held', 'tube', 'shell', [0, 0, 0.02], [0.13, 0.13, 0.2]],
      ['held', 'ball', 'accent', [0, -0.16, 0.02], [0.11, 0.11, 0.08]],
      ...BARRELS,
      ['spin', 'tube', 'dark', [0, 0, 0.2], [0.105, 0.105, 0.04]],
      ['spin', 'tube', 'accent', [0, 0, 0.5], [0.11, 0.11, 0.04]],
    ],
  }),
  bruiser: gear({
    parts: [
      ...FISTS,
      ...[1, -1].flatMap((side) => [
        ['body', 'ball', 'metal', [side * 0.44, 0.88, 0], [0.2, 0.1, 0.2], [0, 0, -side * 0.85]],
        ['body', 'cone', 'accent', [side * 0.49, 0.94, 0], [0.07, 0.07, 0.17], [0, side * HALF, side * 0.72, 'ZYX']],
      ]),
    ],
  }),
  comet: gear({ parts: [...FISTS, ...ROCKETS] }),
  pogo: gear({
    muzzle: [0, 0.12, 0.3],
    held: [0, 0.1, 0.54],
    gripR: new THREE.Vector3(-0.42, 0, 0),
    gripL: new THREE.Vector3(0.42, 0, 0),
    lift: 0.48,
    bounce: 0.34,
    parts: SPRING,
  }),
  keeper: gear({
    muzzle: [0, 1.05, 0.14],
    held: [-0.74, 0.22, 0.16],
    gripR: STAFF_GRIP,
    flies: 3,
    parts: [
      ...STAFF,
      ['held', 'tube', 'metal', [0, 0.93, 0], [0.08, 0.08, 0.03], [HALF, 0, 0]],
      ['held', 'ball', 'lamp', [0, 1.03, 0], [0.09, 0.1, 0.09]],
      ['held', 'cone', 'metal', [0, 1.12, 0], [0.12, 0.12, 0.11], [-HALF, 0, 0]],
    ],
  }),
  shepherd: gear({
    muzzle: [0, 0.98, 0.3],
    held: [-0.74, 0.22, 0.16],
    gripR: STAFF_GRIP,
    flies: 3,
    parts: [
      ...STAFF,
      ['held', 'ring', 'wood', [0, 0.98, 0.13], [0.13, 0.13, 0.09], [0, HALF, 0]],
      ['held', 'ball', 'accent', [0, 0.84, 0.26], [0.055, 0.055, 0.055]],
    ],
  }),
  gardener: gear({
    muzzle: [0, 0.2, 0.46],
    held: [-0.74, 0.34, 0.36],
    gripR: new THREE.Vector3(0, 0.02, -0.18),
    flies: 4,
    parts: [
      ['held', 'tube', 'shell', [0, 0, 0], [0.13, 0.13, 0.2], [HALF, 0, 0]],
      ['held', 'tube', 'accent', [0, 0.05, 0.24], [0.03, 0.03, 0.3], [-0.6, 0, 0]],
      ['held', 'flare', 'shell', [0, 0.15, 0.38], [0.075, 0.075, 0.06], [-0.6, 0, 0]],
      ['held', 'ring', 'metal', [0, 0.02, -0.15], [0.09, 0.09, 0.07], [0, HALF, 0]],
    ],
  }),
  lobber: gear({
    muzzle: [0, 0, 0.34],
    held: [-0.62, 0.82, 0],
    tilt: -0.6,
    gripR: SHOULDER_GRIP,
    parts: [
      ['held', 'tube', 'metal', [0, 0, 0.05], [0.11, 0.11, 0.44]],
      ['held', 'ring', 'accent', [0, 0, 0.27], [0.11, 0.11, 0.11]],
      ['held', 'ball', 'dark', [0, 0, -0.17], [0.11, 0.11, 0.07]],
    ],
  }),
  gloop: gear({
    muzzle: [0, 0, 0.62],
    held: [-0.66, 0.82, -0.05],
    tilt: -0.85,
    gripR: SHOULDER_GRIP,
    parts: [
      ['held', 'tube', 'metal', [0, 0, 0.15], [0.15, 0.15, 0.8]],
      ['held', 'ring', 'accent', [0, 0, 0.55], [0.15, 0.15, 0.15]],
      ['held', 'tube', 'dark', [0, 0, -0.27], [0.21, 0.21, 0.05]],
      ['held', 'rod', 'dark', [0, -0.04, 0.34], [0.02, 0.55, 0.02], [-2.59, 0, 0.32]],
      ['held', 'rod', 'dark', [0, -0.04, 0.34], [0.02, 0.55, 0.02], [-2.59, 0, -0.32]],
    ],
  }),
  bertha: gear({
    muzzle: [0, 0, 0.84],
    held: [-0.7, 0.8, -0.1],
    tilt: -0.4,
    gripR: new THREE.Vector3(0.2, -0.16, 0),
    parts: [
      ['held', 'tube', 'metal', [0, 0, 0.2], [0.22, 0.22, 1.1]],
      ['held', 'ring', 'accent', [0, 0, 0.75], [0.23, 0.23, 0.2]],
      ['held', 'tube', 'dark', [0, 0, 0.1], [0.235, 0.235, 0.08]],
      ['held', 'tube', 'dark', [0, 0, 0.45], [0.235, 0.235, 0.06]],
      ['held', 'ball', 'dark', [0, 0, -0.35], [0.24, 0.24, 0.2]],
    ],
  }),
  mirror: gear({
    held: [-0.7, 0.36, 0.34],
    muzzle: [0, 0, 0.32],
    gripR: GRIP,
    guard: [0.68, 0.36, 0.3],
    parts: [
      ...PISTOL,
      ['guard', 'tube', 'glass', [0, 0, 0], [0.3, 0.3, 0.04]],
      ['guard', 'ring', 'metal', [0, 0, 0], [0.3, 0.3, 0.14]],
      ['guard', 'ball', 'accent', [0, 0, 0.03], [0.08, 0.08, 0.04]],
    ],
  }),
  prism: gear({
    held: [-0.7, 0.36, 0.34],
    muzzle: [0, 0, 0.32],
    gripR: GRIP,
    guard: [0.7, 0.36, 0.3],
    parts: [
      ...PISTOL,
      ['guard', 'gem', 'rainbow', [0, 0, 0], [0.42, 0.42, 0.1]],
      ['guard', 'ball', 'accent', [0, 0, 0.07], [0.06, 0.06, 0.04]],
      ['head', 'gem', 'rainbow', [0, 0.64, 0.1], [0.13, 0.24, 0.13], [0.2, 0, 0]],
    ],
  }),
  stasis: gear({
    held: [-0.7, 0.36, 0.34],
    muzzle: [0, 0, 0.32],
    gripR: GRIP,
    guard: [0.72, 0.4, 0.32],
    parts: [
      ...PISTOL,
      ['guard', 'tube', 'glass', [0, 0, 0], [0.32, 0.32, 0.05]],
      ['guard', 'ring', 'metal', [0, 0, 0], [0.32, 0.32, 0.16]],
      ['guard', 'box', 'dark', [0, 0.12, 0.04], [0.03, 0.22, 0.02]],
      ['guard', 'box', 'dark', [0.07, 0, 0.04], [0.16, 0.03, 0.02]],
      ['body', 'cone', 'glass', [0, 0.68, -0.72], [0.17, 0.17, 0.18], [HALF, 0, 0]],
      ['body', 'cone', 'glass', [0, 0.32, -0.72], [0.17, 0.17, 0.18], [-HALF, 0, 0]],
      ['body', 'ball', 'lamp', [0, 0.5, -0.72], [0.06, 0.06, 0.06]],
      ['body', 'tube', 'metal', [0, 0.69, -0.72], [0.19, 0.19, 0.04], [HALF, 0, 0]],
      ['body', 'tube', 'metal', [0, 0.31, -0.72], [0.19, 0.19, 0.04], [HALF, 0, 0]],
    ],
  }),
};

const HIP = 0.3;
const WAIST = 0.5;
const BELLY = 0.47;
const GIRTH = [0.6, 0.57, 0.58];
const ARM_LENGTH = 0.27;
const EYE_YAW = 0.4;
const EYE_PITCH = -0.08;
const ACCENT = '#ff8a2e';
const TONE = Object.fromEntries(Object.entries({
  shell: '#f6f7fb', ink: '#1c2547', metal: '#5b6685', dark: '#2a2f45', wood: '#a8713d', red: '#ff5a4f', gold: '#ffd23f',
  shine: '#ffffff', lamp: '#ffe27a', fire: '#ff9a2e', spark: '#fff6c4', glass: '#dff6ff',
}).map(([key, hex]) => [key, new THREE.Color(hex)]));
const UNLIT = new Set(['ink', 'shine', 'lamp', 'fire', 'spark']);
const SHINE = xf([-0.3, 0.42, 0.86], [0, 0, 0], [0.3, 0.2, 0.34]);
const EYE_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 0, 0.5), 0.5);
const FLY_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 1.05, 0), 1.6);

// Toon shading with an unlit attribute, so one material draws a whole avatar pivot, glowing parts included.
function skinMaterial() {
  const material = toonMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\nattribute float unlit;\nvarying float vUnlit;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvUnlit = unlit;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying float vUnlit;')
      .replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, diffuseColor.rgb, vUnlit);\n#include <opaque_fragment>');
  };
  return material;
}
const SKIN = skinMaterial();

export function rimMaterial(width) {
  const material = new THREE.MeshBasicMaterial({ color: '#1a2138', side: THREE.BackSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = { value: width };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 rim;\nuniform float uRim;')
      .replace('#include <project_vertex>', `
        mat4 toView = modelViewMatrix;
        #ifdef USE_INSTANCING
          toView = toView * instanceMatrix;
        #endif
        vec4 mvPosition = toView * vec4(transformed, 1.0);
        mvPosition.xyz += normalize(mat3(toView) * rim) * uRim;
        gl_Position = projectionMatrix * mvPosition;`);
  };
  return material;
}
const RIM = rimMaterial(0.09);
const SHADOW = new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity: 0.5, depthWrite: false });
const BUBBLE = new THREE.MeshBasicMaterial({ color: '#d6f4ff', transparent: true, opacity: 0.12, depthWrite: false });
const placed = new THREE.Matrix4();
const eyeAt = new THREE.Vector3();
const eyeSize = new THREE.Vector3();
const eyeTurn = new THREE.Quaternion();
const eyeAngle = new THREE.Euler(0, 0, 0, 'YXZ');
const WARD = new THREE.Color('#8fe9ff');
const CHILL = new THREE.Color('#5fc8ff');
const TIME = new THREE.Color('#a9e4ff');
const DOWN = new THREE.Vector3(0, -1, 0);
const TAG_WIDTH = 512;
const TAG_HEIGHT = 192;
const TAG_SIZE = 3;
const TAG_CLEAR = 0.98;
const { lerp, smoothstep, clamp } = THREE.MathUtils;

const reach = new THREE.Vector3();
const ahead = new THREE.Vector3();
const above = new THREE.Vector3();
const veer = new THREE.Vector3();

const settle = (s, target, stiffness, damping, h) => {
  s.v += ((target - s.x) * stiffness - s.v * damping) * h;
  s.x += s.v * h;
};
const SPRINGS = ['squash', 'kick', 'punch', 'pitch', 'pack', 'sag', 'yaw', 'look', 'nod', 'wobble', 'ward'];

function hold(arm, held, grip) {
  reach.copy(grip).applyEuler(held.rotation).add(held.position).sub(arm.position);
  const length = reach.length();
  arm.quaternion.setFromUnitVectors(DOWN, reach.divideScalar(length));
  arm.scale.y = length / ARM_LENGTH;
}

function swing(arm, x, z) {
  arm.rotation.set(x, 0, z);
  arm.scale.y = 1;
}

export class Avatar {
  constructor({ hue, name, tint = ACCENT }) {
    this.group = new THREE.Group();
    this.figure = new THREE.Group();
    this.group.add(this.figure);
    this.skin = SKIN;
    this.calm = 0;
    this.statics = new Map();
    this.baked = new Map();
    this.rims = new Map();
    this.geared = new Set();
    this.flames = [];
    this.name = name;
    this.faded = false;
    this.time = 0;
    this.phase = 0;
    this.walk = 0;
    this.air = 0;
    this.rush = 0;
    this.wet = 0;
    this.deep = 0;
    this.hurt = 0;
    this.heat = 0;
    this.glowing = false;
    this.blink = 0;
    this.blinkIn = 2;
    this.s = Object.fromEntries(SPRINGS.map((key) => [key, { x: 0, v: 0 }]));
    this.gait = 0;
    this.wind = 0;
    this.squint = 0;
    this.joy = -1;
    this.side = 1;
    this.airTime = 0;
    this.fall = 0;
    this.lastRecoil = 0;
    this.wasAir = false;
    this.wasMoving = false;
    this.lookIn = 4;
    this.lookDir = 0;
    this.heading = new THREE.Vector3(0, 0, 1);
    this.stars = 0;
    this.charge = 0;
    this.charged = 0;
    this.chill = 0;
    this.shield = 0;
    this.guardUp = 0;
    this.wardHit = 0;
    this.glide = 0;

    const accent = new THREE.Color(tint);
    this.palette = { ...TONE, suit: new THREE.Color(`hsl(${hue}, 70%, 58%)`), accent, rainbow: null };
    const pivot = (parent, x, y, z) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };
    const put = (parent, shape, key, position, scale, rotation = [0, 0, 0]) => {
      if (!this.statics.has(parent)) this.statics.set(parent, []);
      this.statics.get(parent).push([shape, key, xf(position, rotation, scale)]);
    };

    this.shadow = new THREE.Mesh(SHAPES.shadow, SHADOW);
    this.shadow.position.y = 0.03;
    this.figure.add(this.shadow);

    this.spring = pivot(this.figure, 0, 0, 0);
    this.rise = pivot(this.figure, 0, 0, 0);

    this.legL = pivot(this.rise, 0.22, HIP, 0);
    this.legR = pivot(this.rise, -0.22, HIP, 0);
    for (const leg of [this.legL, this.legR]) put(leg, 'ball', 'shell', [0, -0.18, 0.08], [0.15, 0.12, 0.2]);

    this.body = pivot(this.rise, 0, HIP, 0);
    this.pack = pivot(this.body, 0, BELLY, -0.5);
    put(this.pack, 'ball', 'shell', [0, 0.12, -0.06], [0.15, 0.15, 0.15]);

    this.head = pivot(this.body, 0, BELLY, 0);
    put(this.head, 'ball', 'suit', [0, 0, 0], GIRTH);
    this.eyes = new THREE.InstancedMesh(mergeGeometries([paint('ball', this.palette.ink, true), paint('ball', this.palette.shine, true, SHINE)]), this.skin, 2);
    this.eyes.boundingSphere = EYE_BOUNDS;
    this.head.add(this.eyes);

    this.crown = pivot(this.head, 0, 0.49, 0);
    this.crown.scale.setScalar(1.5);
    this.crown.rotation.set(-0.08, 0, 0.06);
    this.crown.visible = false;
    put(this.crown, 'crownRing', 'gold', [0, 0, 0], [1, 1, 1]);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      put(this.crown, 'crownPoint', 'gold', [Math.sin(a) * 0.2, 0, Math.cos(a) * 0.2], [1, 1, 1]);
    }

    this.armL = pivot(this.body, 0.46, BELLY - 0.02, 0.3);
    this.armR = pivot(this.body, -0.46, BELLY - 0.02, 0.3);
    for (const arm of [this.armL, this.armR]) {
      put(arm, 'ball', 'suit', [0, -0.12, 0], [0.09, 0.16, 0.09]);
      put(arm, 'ball', 'shell', [0, -ARM_LENGTH, 0], [0.125, 0.125, 0.125]);
    }

    this.glider = pivot(this.pack, 0, 0, 0.5);
    put(this.glider, 'canopy', 'suit', [0, 1.45, 0], [0.9, 0.36, 0.7]);
    put(this.glider, 'canopy', 'shell', [0, 1.43, 0], [0.92, 0.17, 0.72]);
    for (const side of [1, -1]) put(this.glider, 'rod', 'dark', [side * 0.05, 0, 0], [0.02, 1.62, 0.02], [0, 0, -side * 0.5]);
    this.glider.scale.setScalar(0);
    this.glider.visible = false;

    this.held = pivot(this.body, 0, 0, 0);
    this.spin = pivot(this.held, 0, 0, 0);
    this.orb = this.solo(this.held, 'ball', 'spark', [0, 0, 0], [1, 1, 1]);
    this.guard = pivot(this.body, 0, 0, 0);
    this.flies = pivot(this.body, 0, 0, 0);
    this.swarm = new THREE.InstancedMesh(paint('ball', this.palette.lamp, true), this.skin, 4);
    this.swarm.boundingSphere = FLY_BOUNDS;
    this.flies.add(this.swarm);

    this.bubble = new THREE.Mesh(SHAPES.bubble, BUBBLE);
    this.bubble.position.y = 0.85;
    this.bubble.visible = false;
    this.figure.add(this.bubble);

    this.timeMaterial = new THREE.MeshBasicMaterial({ color: TIME, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    this.timeRim = new THREE.MeshBasicMaterial({ color: TIME, transparent: true, opacity: 0.6, depthWrite: false });
    this.dome = new THREE.Group();
    this.timeShell = new THREE.Mesh(SHAPES.timeDome, this.timeMaterial);
    this.dome.add(this.timeShell, new THREE.Mesh(SHAPES.timeRim, this.timeRim));
    this.dome.visible = false;
    this.timeRadius = 0;
    this.group.add(this.dome);

    const ward = { color: WARD, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    this.wardMaterial = new THREE.MeshBasicMaterial({ ...ward, opacity: 0.4 });
    this.disc = new THREE.Mesh(SHAPES.wardDisc, this.wardMaterial);
    this.disc.position.set(0, 0.8, 0.85);
    this.figure.add(this.disc);
    this.setShield(0);

    const canvas = document.createElement('canvas');
    canvas.width = TAG_WIDTH;
    canvas.height = TAG_HEIGHT;
    this.tagContext = canvas.getContext('2d');
    this.tagTexture = new THREE.CanvasTexture(canvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tagTexture, transparent: true, depthWrite: false }),
    );
    this.tagZoom = 1;
    this.figure.add(this.tag);
    this.drawTag();
    this.setClass('sprout');
  }

  drawTag() {
    const ctx = this.tagContext;
    ctx.clearRect(0, 0, TAG_WIDTH, TAG_HEIGHT);
    ctx.font = '800 56px ui-rounded, "Arial Rounded MT Bold", "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#1b2233';
    ctx.strokeText(this.name, TAG_WIDTH / 2, 150, TAG_WIDTH - 32);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.name, TAG_WIDTH / 2, 150, TAG_WIDTH - 32);
    ctx.lineWidth = 8;
    for (let i = 0; i < this.stars; i++) {
      const offset = i - (this.stars - 1) / 2;
      const cx = TAG_WIDTH / 2 + offset * 54;
      const cy = 66 + offset * offset * 4;
      ctx.beginPath();
      for (let point = 0; point < 10; point++) {
        const radius = point % 2 ? 10 : 23;
        const a = (point * Math.PI) / 5;
        ctx.lineTo(cx + Math.sin(a) * radius, cy - Math.cos(a) * radius);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = '#ffd23f';
      ctx.fill();
    }
    this.tagTexture.needsUpdate = true;
  }

  solo(pivot, shape, key, position, scale, rotation = [0, 0, 0]) {
    const mesh = new THREE.Mesh(paint(shape, this.palette[key], UNLIT.has(key)), this.skin);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.rotation.set(...rotation);
    pivot.add(mesh);
    return mesh;
  }

  bake(pivot, parts) {
    const old = this.baked.get(pivot);
    if (old) {
      old.removeFromParent();
      this.rims.get(pivot).removeFromParent();
      old.geometry.dispose();
      this.baked.delete(pivot);
      this.rims.delete(pivot);
    }
    if (!parts.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(parts.map(([shape, key, matrix]) => paint(shape, this.palette[key], UNLIT.has(key), matrix))), this.skin);
    const rim = new THREE.Mesh(mesh.geometry, RIM);
    rim.visible = !this.faded;
    pivot.add(mesh, rim);
    this.baked.set(pivot, mesh);
    this.rims.set(pivot, rim);
  }

  swap(to) {
    const from = this.skin;
    this.figure.traverse((o) => {
      if (o.material === from) o.material = to;
    });
    this.skin = to;
  }

  own() {
    if (this.skin === SKIN) this.swap(skinMaterial());
  }

  release() {
    const own = this.skin;
    this.swap(SKIN);
    own.dispose();
  }

  setClass(classId) {
    const spec = GEAR[classId];
    if (this.spec) this.joy = 0;
    const anchors = {
      held: this.held,
      spin: this.spin,
      body: this.body,
      head: this.head,
      armR: this.armR,
      armL: this.armL,
      spring: this.spring,
      guard: this.guard,
    };
    this.spec = spec;
    for (const [flame] of this.flames) {
      flame.removeFromParent();
      flame.geometry.dispose();
    }
    this.flames = [];
    const gear = new Map();
    for (const [anchor, shape, key, position, scale, rotation = [0, 0, 0]] of spec.parts) {
      const pivot = anchors[anchor];
      if (key === 'fire') {
        const flame = this.solo(pivot, shape, key, position, scale, rotation);
        this.flames.push([flame, flame.scale.z]);
        continue;
      }
      if (!gear.has(pivot)) gear.set(pivot, []);
      gear.get(pivot).push([shape, key, xf(position, rotation, scale)]);
    }
    for (const pivot of new Set([...this.statics.keys(), ...this.geared, ...gear.keys()])) {
      if (this.baked.has(pivot) && !this.geared.has(pivot) && !gear.has(pivot)) continue;
      this.bake(pivot, [...(this.statics.get(pivot) ?? []), ...(gear.get(pivot) ?? [])]);
    }
    this.geared = new Set(gear.keys());
    this.swarm.count = spec.flies;
    this.swarm.visible = spec.flies > 0;
    this.spin.rotation.z = 0;
    this.orb.position.set(...spec.muzzle);
    this.update(0, { moving: false, recoil: 0, airborne: false, dash: false, swim: false, dive: false });
  }

  setFaded(on) {
    if (on === this.faded) return;
    this.faded = on;
    for (const rim of this.rims.values()) rim.visible = !on;
    if (on) this.own();
    this.skin.transparent = on;
    this.skin.opacity = on ? 0.35 : 1;
    this.skin.depthWrite = !on;
    this.skin.needsUpdate = true;
  }

  setName(name) {
    if (name === this.name) return;
    this.name = name;
    this.drawTag();
  }

  setNameVisible(visible) {
    this.tag.visible = visible;
  }

  setTagZoom(zoom) {
    this.tagZoom = zoom;
  }

  setStars(n) {
    if (n === this.stars) return;
    this.stars = n;
    this.drawTag();
  }

  setCharge(frac) {
    this.charge = frac;
  }

  setChill(on) {
    this.chill = on ? 1 : 0;
  }

  setStasis(radius) {
    this.timeRadius = radius;
    this.dome.visible = radius > 0;
  }

  setShield(mode) {
    this.shield = mode;
    this.disc.visible = mode > 0;
    this.s.ward.x = 0.4;
    this.s.ward.v = 0;
  }

  shieldHit() {
    this.wardHit = 1;
  }

  setCrown(on) {
    this.crown.visible = on;
  }

  setProtected(on) {
    this.bubble.visible = on;
  }

  splash(down) {
    if (down) {
      this.s.squash.v += 9;
      return;
    }
    this.s.squash.v -= 10;
    this.s.wobble.v += 18;
    this.s.nod.v -= 8;
  }

  cheer() {
    this.joy = 0;
  }

  setHeat(heat) {
    this.heat = heat;
  }

  flash() {
    this.hurt = 1;
    this.s.wobble.v += 14 * (Math.random() < 0.5 ? -1 : 1);
    this.s.nod.v += 10;
    this.s.squash.v -= 4.5;
  }

  update(dt, { moving, recoil, airborne, dash, swim, dive, vy = 0, speed = 1, glide = false, height = 0 }) {
    const spec = this.spec;
    const s = this.s;
    const h = Math.min(dt, 0.05);
    const t = (this.time += dt);
    const ease = 1 - Math.exp(-dt * 12);
    const pace = moving ? speed : 0;
    this.phase += dt * 13 * pace;
    this.walk += ((moving ? 1 : 0) - this.walk) * ease;
    this.gait += (pace - this.gait) * ease;
    this.air += ((airborne ? 1 : 0) - this.air) * (1 - Math.exp(-dt * 24));
    this.rush += ((dash ? 1 : 0) - this.rush) * ease;
    this.wet += ((swim ? 1 : 0) - this.wet) * ease;
    this.deep += ((dive ? 1 : 0) - this.deep) * ease;

    if (recoil > this.lastRecoil + 0.25) this.wind = 0.045;
    this.lastRecoil = recoil;
    const winding = this.wind > 0;
    if (winding) {
      this.wind -= dt;
      if (this.wind <= 0) {
        s.kick.v += 36 * Math.max(0, 1 - s.kick.x);
        s.squash.v -= 4 * Math.max(0, 1 + 3 * s.squash.x);
        s.punch.v += 34;
        s.nod.v += 8;
        s.pack.v += 9;
        this.squint = 1;
        this.side = -this.side;
      }
    }
    if (airborne !== this.wasAir) {
      this.wasAir = airborne;
      this.airTime = 0;
      if (airborne) {
        const launch = clamp(vy / 16, 0.4, 1.4);
        s.squash.x = Math.min(s.squash.x, -0.24);
        s.squash.v += 26 * launch;
        s.pack.v += 7 * launch;
        s.nod.v -= 6 * launch;
      } else {
        const impact = clamp(this.fall / 18, 0.35, 1.5);
        s.squash.x = Math.min(s.squash.x, -0.12);
        s.squash.v -= 20 * impact;
        s.nod.v += 10 * impact;
        s.pack.v -= 11 * impact;
        s.sag.v -= 18 * impact;
        s.wobble.v += 3 * impact * (Math.random() < 0.5 ? -1 : 1);
      }
      this.fall = 0;
    }
    if (airborne) this.fall = Math.max(this.fall, -vy);
    if (moving !== this.wasMoving) {
      this.wasMoving = moving;
      s.sag.v += moving ? -6 : 8;
      s.pack.v += moving ? -6 : 8;
    }
    this.airTime += dt;

    let leap = 0;
    if (this.joy >= 0) {
      this.joy += dt;
      const u = (this.joy - 0.14) / 0.42;
      if (u >= 1) {
        this.joy = -1;
        s.squash.v -= 9;
        s.pack.v -= 10;
      } else if (u > 0) {
        leap = 4 * u * (1 - u);
      }
    }
    const happy = this.joy >= 0;

    this.lookIn -= dt;
    if (this.lookIn < 0) {
      this.lookDir = this.lookDir ? 0 : (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.3);
      this.lookIn = this.lookDir ? 0.8 + Math.random() : 3 + Math.random() * 5;
    }
    const glance = this.lookDir * (1 - this.walk);

    ahead.set(0, 0, 1).applyQuaternion(this.group.quaternion);
    above.set(0, 1, 0).applyQuaternion(this.group.quaternion);
    const turned = clamp(Math.atan2(veer.crossVectors(this.heading, ahead).dot(above), this.heading.dot(ahead)), -0.4, 0.4);
    this.heading.copy(ahead);
    s.yaw.x = clamp(s.yaw.x - turned, -0.7, 0.7);

    const grounded = (1 - this.air) * (1 - this.wet) * (1 - this.deep);
    const stride = Math.sin(this.phase) * this.walk * grounded;
    const step = (1 - Math.abs(Math.sin(this.phase))) * this.walk * grounded;
    const breath = Math.sin(t * 2.2) * (1 - this.walk);
    const lean = Math.max(this.rush * 0.75, this.wet * 0.9, this.deep * 1.45);

    const crouch = happy && leap === 0 ? -0.32 : 0;
    const rising = clamp(vy / 14, -1, 1);
    const apex = Math.exp(-vy * vy * 0.05);
    const soar = airborne ? clamp(Math.abs(vy) * 0.018, 0, 0.3) - 0.08 * apex : 0;
    settle(s.squash, crouch + soar + leap * 0.2 - (winding ? 0.06 : 0), 300, 14, h);
    settle(s.kick, winding ? -0.2 : 0, 220, 16, h);
    settle(s.punch, winding ? -0.35 : 0, 420, 16, h);
    settle(s.pitch, this.gait * 0.14 * grounded, 140, 10, h);
    settle(s.pack, -s.pitch.x * 1.5, 150, 7, h);
    settle(s.sag, 0, 110, 9, h);
    settle(s.yaw, 0, 120, 12, h);
    settle(s.look, glance, 70, 12, h);
    settle(s.nod, 0, 160, 9, h);
    settle(s.wobble, 0, 260, 9, h);
    settle(s.ward, 1, 200, 14, h);
    this.charged += (this.charge - this.charged) * ease;
    this.guardUp += ((this.shield === 1 ? 1 : 0) - this.guardUp) * ease;

    const beat = (t * (1.9 + 0.7 * this.walk)) % 1;
    const hop = 4 * beat * (1 - beat) * spec.bounce * (0.45 + 0.55 * this.walk) * grounded;
    const press = Math.max(0, 1 - 5 * Math.min(beat, 1 - beat)) * grounded;
    const coil = 1 - 0.5 * press + this.air * (0.12 + 0.25 * Math.max(0, rising)) + hop * 0.4;
    this.spring.position.y = hop;
    this.spring.scale.set(1 + 0.25 * press, coil, 1 + 0.25 * press);

    const footfall = (0.2 * step - 0.11 * this.walk * grounded) * Math.min(this.gait, 1.3);
    const q = clamp(s.squash.x + footfall + breath * 0.02 + (hop * 0.3 - press * 0.5) * spec.bounce, -0.5, 0.6);
    const wide = 1 / Math.sqrt(1 + q);
    this.rise.scale.set(wide, 1 + q, wide);
    this.rise.position.set(
      0,
      hop + leap * 0.5 + spec.lift * coil + WAIST * (1 - Math.cos(lean)),
      -WAIST * Math.sin(lean) - s.kick.x * 0.22,
    );
    this.rise.position.x = Math.sin(t * 55) * 0.012 * this.charged * this.charged;
    this.rise.rotation.set(lean + s.pitch.x - s.kick.x * 0.35 - this.charged * 0.28 - this.air * 0.16 * rising, s.yaw.x, stride * 0.14 + s.wobble.x);

    const reach = clamp(-vy / 14, 0, 1);
    const tuck = this.air * (1.1 * (1 - reach) + 0.25 * reach);
    const kick = lerp(lerp(stride - tuck - this.air * 0.18 * (1 - reach), 0.25 + 0.5 * Math.sin(t * 11), this.wet), 0.25 * Math.sin(t * 14), this.deep);
    this.legL.rotation.x = kick;
    this.legR.rotation.x = lerp(-stride - tuck + this.air * 0.18 * (1 - reach), 0.5 - kick, Math.max(this.wet, this.deep));

    this.body.position.y = HIP + step * 0.09 + breath * 0.012 + this.air * 0.04;
    this.body.scale.set(1 - breath * 0.015, 1 + breath * 0.03, 1 - breath * 0.015);
    this.head.position.y = BELLY - s.nod.x * 0.04;
    this.head.rotation.set(
      -lean * 0.65 - s.pitch.x * 0.6 + s.kick.x * 0.2 + s.nod.x * 0.35 + breath * 0.025,
      s.look.x - s.yaw.x * 1.3,
      -stride * 0.08 - s.wobble.x * 0.6,
    );
    this.pack.rotation.set(s.pack.x * 0.5, 0, Math.sin(this.phase - 0.9) * this.walk * grounded * 0.16 - s.wobble.x);

    if (this.blink > 0) {
      this.blink = Math.max(0, this.blink - dt / 0.16);
    } else {
      this.blinkIn -= dt;
      if (this.blinkIn < 0) {
        this.blink = 1;
        this.blinkIn = 1.5 + Math.random() * 3.5;
      }
    }
    this.squint = Math.max(0, this.squint - dt * 3.2);
    const narrow = Math.max(this.squint, 0.7 * this.hurt, happy ? 0.5 : 0);
    const lids = (1 - 0.9 * Math.sin(Math.PI * this.blink)) * (1 - 0.8 * narrow) * (1 + 0.15 * this.air - 0.3 * this.rush);
    eyeSize.set(0.115 * (1 + 0.3 * narrow), 0.2 * lids, 0.04);
    for (let i = 0; i < 2; i++) {
      const yaw = (i ? -EYE_YAW : EYE_YAW) + glance * 0.1;
      eyeAt.set(Math.sin(yaw) * Math.cos(EYE_PITCH) * GIRTH[0], Math.sin(EYE_PITCH) * GIRTH[1], Math.cos(yaw) * Math.cos(EYE_PITCH) * GIRTH[2]).multiplyScalar(1.015);
      this.eyes.setMatrixAt(i, placed.compose(eyeAt, eyeTurn.setFromEuler(eyeAngle.set(-EYE_PITCH, yaw, 0)), eyeSize));
    }
    this.eyes.instanceMatrix.needsUpdate = true;
    this.head.scale.setScalar(1 + 0.1 * this.charged);

    const thrust = s.punch.x * 0.3;
    this.held.position.set(
      spec.held[0],
      spec.held[1] + s.sag.x * 0.06 - Math.sin(spec.tilt) * thrust,
      spec.held[2] + Math.cos(spec.tilt) * thrust,
    );
    this.held.rotation.set(
      spec.tilt + s.sag.x * 0.25 - Math.max(0, -s.punch.x) * 0.6,
      0,
      Math.sin(this.phase - 1.1) * this.walk * grounded * 0.1,
    );
    this.spin.rotation.z += dt * (spec.spin[0] + spec.spin[1] * recoil);
    this.orb.visible = this.charged > 0.01;
    this.orb.scale.setScalar((0.03 + 0.22 * this.charged) * (1 + 0.08 * Math.sin(t * 30)));

    if (spec.guard) {
      this.guard.position.set(
        lerp(spec.guard[0], 0.16, this.guardUp),
        spec.guard[1] + s.sag.x * 0.05 + this.guardUp * 0.08,
        lerp(spec.guard[2], 0.8, this.guardUp) - s.kick.x * 0.04,
      );
      this.guard.rotation.set(s.sag.x * 0.2, 0.4 * (1 - this.guardUp), Math.sin(this.phase - 1.3) * this.walk * grounded * 0.08);
    }

    const afloat = Math.max(this.wet, this.deep);
    const jab = clamp(s.punch.x, -0.4, 1.2);
    const splay = lerp(lerp(0.7 + this.air * 0.8 + Math.max(0, -q) * 1.4 + leap * 1.3, 0.5, this.wet), 0.12, this.deep);
    const paddle = (side) => lerp(
      lerp(
        side * stride - 0.5 - jab * (side === this.side ? 1.5 : 0.35) - this.air * 0.6 - leap * 1.2,
        -1.9 + 0.9 * Math.sin(t * 6 + side * HALF),
        this.wet,
      ),
      -2.9,
      this.deep,
    );
    if (spec.gripR && afloat < 0.5) hold(this.armR, this.held, spec.gripR);
    else swing(this.armR, paddle(1), -splay);
    if (spec.guard && afloat < 0.5) hold(this.armL, this.guard, GUARD_GRIP);
    else if (spec.gripL && afloat < 0.5) hold(this.armL, this.held, spec.gripL);
    else swing(this.armL, paddle(-1), splay);

    const opening = glide && this.glide < 0.05;
    this.glide += ((glide ? 1 : 0) - this.glide) * (1 - Math.exp(-dt * (glide ? 10 : 16)));
    if (opening) s.pack.v += 8;
    this.glider.visible = this.glide > 0.02;
    if (this.glider.visible) {
      const pop = this.glide * (1 + 0.25 * Math.sin(this.glide * Math.PI));
      this.glider.scale.set(pop, this.glide, pop);
      this.glider.rotation.set(-0.15 + 0.06 * Math.sin(t * 3.1), 0, 0.14 * Math.sin(t * 2.2));
    }

    this.wardHit = Math.max(0, this.wardHit - dt * 4);
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    const swell = s.ward.x * (1 + 0.03 * pulse + 0.12 * this.wardHit);
    this.wardMaterial.color.copy(WARD).lerp(WHITE, this.wardHit);
    this.wardMaterial.opacity = 0.32 + 0.12 * pulse + 0.45 * this.wardHit;
    this.disc.rotation.z = t * 0.7;
    this.disc.scale.setScalar(swell);

    for (const [flame, length] of this.flames) flame.scale.z = length * (0.6 + 0.25 * Math.sin(t * 40) + this.rush * 2.4);
    this.flies.rotation.y = t * 2.4;
    for (let i = 0; i < spec.flies; i++) {
      const a = (i / spec.flies) * Math.PI * 2;
      placed.makeScale(0.17, 0.17, 0.17).setPosition(Math.sin(a) * 1.15, 1.05 + 0.3 * Math.sin(t * 3 + i * 2), Math.cos(a) * 1.15);
      this.swarm.setMatrixAt(i, placed);
    }
    if (spec.flies) this.swarm.instanceMatrix.needsUpdate = true;

    const level = this.group.scale.y;
    const drop = height / level;
    this.shadow.position.y = 0.03 - drop;
    this.shadow.scale.setScalar(1 / (1 + 0.12 * drop));
    const zoom = this.tagZoom / level;
    this.tag.scale.set(TAG_SIZE * zoom, ((TAG_SIZE * TAG_HEIGHT) / TAG_WIDTH) * zoom, 1);
    this.tag.position.y = HIP + BELLY + spec.lift;
    this.tag.center.y = -((TAG_CLEAR / zoom + 0.075) * TAG_WIDTH) / (TAG_SIZE * TAG_HEIGHT);

    if (this.bubble.visible) this.bubble.scale.setScalar(1 + Math.sin(t * 3) * 0.03);
    if (this.dome.visible) {
      const ripple = 1 + 0.025 * Math.sin(t * 2.2);
      this.dome.scale.set((this.timeRadius * ripple) / level, (this.timeRadius * (2 - ripple)) / level, (this.timeRadius * ripple) / level);
      this.timeShell.rotation.y = t * 0.25;
      this.timeMaterial.opacity = 0.12 + 0.06 * Math.sin(t * 3.1);
    }

    const glowing = this.hurt > 0 || this.heat > 0 || this.chill > 0;
    if (glowing) this.own();
    if (glowing || this.glowing) {
      this.hurt = Math.max(0, this.hurt - dt * 2.5);
      const white = Math.max(0, (this.hurt - 0.7) / 0.3);
      if (this.hurt > 0 || this.heat > 0) this.skin.emissive.setRGB(Math.min(1, this.hurt * 1.1 + this.heat), white * 0.9 + this.heat * 0.1, white * 0.9);
      else if (this.chill > 0) this.skin.emissive.copy(CHILL).multiplyScalar(0.35 + 0.1 * pulse);
      else this.skin.emissive.setRGB(0, 0, 0);
    }
    this.glowing = glowing;
    if (this.skin !== SKIN) {
      this.calm = glowing || this.faded ? 0 : this.calm + dt;
      if (this.calm > 0.5) this.release();
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.figure.traverse((o) => {
      if (o.material === this.skin) o.geometry.dispose();
    });
    this.eyes.dispose();
    this.swarm.dispose();
    if (this.skin !== SKIN) this.skin.dispose();
    this.wardMaterial.dispose();
    this.timeMaterial.dispose();
    this.timeRim.dispose();
    this.tag.material.dispose();
    this.tagTexture.dispose();
  }
}

const MOON_RADIUS = 5;
const MOON_CRATERS = [
  [0.3, 0.9, 0.25, 0.3],
  [-0.7, 0.55, 0.4, 0.22],
  [0.85, 0.15, -0.5, 0.26],
  [-0.2, -0.25, -0.95, 0.3],
  [-0.85, -0.5, -0.1, 0.2],
  [0.9, -0.4, 0.2, 0.17],
  [0.2, -0.6, -0.8, 0.19],
  [0.7, 0.45, 0.6, 0.15],
  [-0.5, 0.25, 0.85, 0.16],
  [0.1, 0.5, -0.85, 0.2],
];

function moonGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 7);
  const pos = geo.attributes.position;
  const craters = MOON_CRATERS.map(([x, y, z, size]) => ({ dir: new THREE.Vector3(x, y, z).normalize(), size }));
  const pale = new THREE.Color('#dfe2f2');
  const dusk = new THREE.Color('#b0b5d1');
  const v = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const color = [];
  for (let i = 0; i < pos.count; i += 3) {
    centroid.set(0, 0, 0);
    for (let j = i; j < i + 3; j++) centroid.add(v.fromBufferAttribute(pos, j));
    centroid.normalize();
    const base = craters.some((crater) => centroid.angleTo(crater.dir) < crater.size) ? dusk : pale;
    const k = 0.97 + 0.06 * hash(i, 3, 5, 9);
    for (let j = 0; j < 3; j++) color.push(base.r * k, base.g * k, base.b * k);
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let radius = MOON_RADIUS * (1 + 0.012 * Math.sin(v.x * 9 + 1) * Math.sin(v.y * 8 + 2) * Math.sin(v.z * 10 + 3));
    for (const crater of craters) {
      const d = v.angleTo(crater.dir) / crater.size;
      if (d < 1) radius -= 0.14 * (1 - d * d);
    }
    v.multiplyScalar(radius);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geo;
}

const MOUTH_STEPS = 12;

function shapeMouth(geometry, open) {
  const pos = geometry.attributes.position;
  const radius = MOON_RADIUS + 0.12;
  const rim = [];
  for (let i = 0; i <= MOUTH_STEPS; i++) {
    const u = (i / MOUTH_STEPS) * 2 - 1;
    const middle = (i % 2 ? 0.05 : -0.05) - 0.07 * u * u;
    const half = (0.012 + 0.055 * Math.sqrt(1 - u * u)) * open;
    rim.push([middle + half, middle - half].map((elevation) => [
      radius * Math.sin(u * 0.42) * Math.cos(elevation),
      radius * Math.sin(elevation),
      radius * Math.cos(u * 0.42) * Math.cos(elevation),
    ]));
  }
  for (let i = 0; i < MOUTH_STEPS; i++) {
    const [a, b] = rim[i];
    const [c, d] = rim[i + 1];
    [a, b, d, a, d, c].forEach((p, j) => pos.setXYZ(i * 6 + j, ...p));
  }
  pos.needsUpdate = true;
}

const EYE_RADIUS = 2.1;
const EYE_SUNK = 2.55;
const EYE_OUT = 3.6;
const LID_ARC = 1.14;
const FORWARD = new THREE.Vector3(0, 0, 1);
const WHITE = new THREE.Color(1, 1, 1);
const tilt = new THREE.Quaternion();
const IRIS = new THREE.Color('#ff5a1f');
const IRIS_GLOW = new THREE.Color('#c43a00');
const PILOT_IRIS = new THREE.Color('#3fe6ff');
const PILOT_GLOW = new THREE.Color('#0aa6d6');

const faceted = (geometry) => {
  geometry.computeVertexNormals();
  return geometry;
};

export class MoonBoss {
  constructor() {
    this.group = new THREE.Group();
    this.geometries = [];
    this.toon = [];
    this.flat = [];
    this.awake = 0;
    this.time = 0;
    this.hit = 0;
    this.rage = 0;
    this.piloted = false;
    this.pilot = 0;
    this.blink = 0;
    this.blinkIn = 3;

    const lit = (opts, glowColor = '#000000') => {
      const material = toonMaterial(opts);
      material.emissive.set(glowColor);
      this.toon.push({ material, glow: new THREE.Color(glowColor) });
      return material;
    };
    const flat = (color) => {
      const material = new THREE.MeshBasicMaterial({ color });
      this.flat.push(material);
      return material;
    };
    const mesh = (parent, geometry, material) => {
      this.geometries.push(geometry);
      const m = new THREE.Mesh(geometry, material);
      parent.add(m);
      return m;
    };
    const cap = (lift, angle) =>
      new THREE.SphereGeometry(EYE_RADIUS + lift, 28, 6, 0, Math.PI * 2, 0, angle).rotateX(Math.PI / 2);
    const lid = (phiStart) =>
      faceted(new THREE.SphereGeometry(EYE_RADIUS + 0.1, 5, 10, phiStart, LID_ARC).rotateZ(-Math.PI / 2).toNonIndexed());

    mesh(this.group, moonGeometry(), lit({ vertexColors: true }));

    this.face = new THREE.Group();
    this.face.rotation.x = Math.PI / 4;
    this.group.add(this.face);

    this.eye = new THREE.Group();
    this.face.add(this.eye);
    mesh(this.eye, new THREE.SphereGeometry(EYE_RADIUS, 32, 20), lit({ color: '#fdf8ee' }));

    this.gaze = new THREE.Group();
    this.eye.add(this.gaze);
    mesh(this.gaze, cap(0.02, 0.56), lit({ color: '#8f1d0a' }));
    mesh(this.gaze, cap(0.04, 0.47), lit({ color: IRIS }, IRIS_GLOW));
    this.iris = this.toon[this.toon.length - 1];
    this.pupil = mesh(this.gaze, cap(0.06, 0.2), flat('#190c12'));
    mesh(this.gaze, cap(0.08, 0.06), flat('#ffffff')).rotation.set(-0.15, 0.17, 0);

    const lidSkin = lit({ color: '#cdd1e6' });
    this.lidUp = mesh(this.eye, lid(Math.PI / 2 - LID_ARC), lidSkin);
    this.lidDown = mesh(this.eye, lid(Math.PI / 2), lidSkin);

    const browRock = lit({ color: '#b0b5d1' });
    this.brows = [1, -1].map((side) => {
      const brow = mesh(this.face, faceted(lumpy(90 + side)), browRock);
      brow.scale.set(1.35, 0.4, 0.55);
      return brow;
    });

    const jaw = new THREE.Group();
    jaw.rotation.x = 0.66;
    this.face.add(jaw);
    const crack = new THREE.BufferGeometry();
    crack.setAttribute('position', new THREE.Float32BufferAttribute(MOUTH_STEPS * 18, 3));
    this.mouth = mesh(jaw, crack, flat('#22141f'));

    this.pose();
  }

  pose() {
    const a = this.awake;
    const t = this.time;
    const rise = smoothstep(a, 0, 0.4);
    const open = smoothstep(a, 0.3, 1) * (1 - Math.sin(Math.PI * this.blink));

    this.face.visible = a > 0;
    this.eye.position.z = lerp(EYE_SUNK, EYE_OUT, rise);
    this.lidUp.rotation.x = -(0.62 - 0.22 * this.pilot) * open;
    this.iris.material.color.copy(IRIS).lerp(PILOT_IRIS, this.pilot);
    this.iris.glow.copy(IRIS_GLOW).lerp(PILOT_GLOW, this.pilot);
    this.lidDown.rotation.x = 0.5 * open;
    this.gaze.rotation.set(
      0.1 + 0.16 * Math.sin(t * 0.53 + 2) + 0.06 * Math.sin(t * 1.7),
      0.3 * Math.sin(t * 0.37) + 0.1 * Math.sin(t * 1.3 + 1),
      0,
    );
    this.pupil.scale.setScalar(1 - 0.45 * this.hit).setZ(1);

    this.brows.forEach((brow, i) => {
      const side = i ? -1 : 1;
      const elevation = lerp(0.66, 0.57, a) - 0.05 * this.rage + this.pilot * (i ? 0.02 : 0.1);
      brow.position
        .set(Math.sin(side * 0.29) * Math.cos(elevation), Math.sin(elevation), Math.cos(side * 0.29) * Math.cos(elevation));
      brow.quaternion
        .setFromUnitVectors(FORWARD, brow.position)
        .multiply(tilt.setFromAxisAngle(FORWARD, side * lerp(0.3 + 0.3 * a + 0.35 * this.rage, -0.15, this.pilot)));
      brow.position.multiplyScalar(lerp(4.1, MOON_RADIUS + 0.12, rise));
    });

    this.mouth.position.z = -0.4 * (1 - rise);
    shapeMouth(this.mouth.geometry, (0.2 + 0.8 * smoothstep(a, 0.4, 1)) * (1 + 0.15 * Math.sin(t * 2.3)) + 0.6 * this.hit);
  }

  setAwake(a) {
    this.awake = a;
    this.pose();
  }

  setPiloted(on) {
    this.piloted = on;
  }

  flash() {
    this.hit = 1;
    this.rage = 1;
  }

  update(dt) {
    this.time += dt;
    this.hit = Math.max(0, this.hit - dt * 3);
    this.rage = Math.max(0, this.rage - dt * 0.4);
    this.pilot += ((this.piloted ? 1 : 0) - this.pilot) * (1 - Math.exp(-dt * 6));
    if (this.blink > 0) {
      this.blink = Math.max(0, this.blink - dt / 0.24);
    } else if (this.awake > 0.5) {
      this.blinkIn -= dt;
      if (this.blinkIn < 0) {
        this.blink = 1;
        this.blinkIn = 2.5 + Math.random() * 4;
      }
    }
    for (const { material, glow: base } of this.toon) material.emissive.copy(base).lerp(WHITE, this.hit * 0.8);
    this.pose();
  }

  dispose() {
    this.group.removeFromParent();
    for (const geometry of this.geometries) geometry.dispose();
    for (const { material } of this.toon) material.dispose();
    for (const material of this.flat) material.dispose();
  }
}
