import * as THREE from 'three';

export function hash(a, b, c, d) {
  let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(d, 2654435761);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function xf(position, rotation = [0, 0, 0], scale = [1, 1, 1]) {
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

export function lumpy(seed) {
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

export const around = (count, build) => Array.from({ length: count }, (_, i) => build((i / count) * Math.PI * 2, i));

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

const LAVA_SCALE = 2.5;
const CRUST = ['#2c2427', '#3a2f31', '#231d20', '#45383a'];
const MAGMA = ['#ff5a14', '#ff8a24', '#ffc04a', '#ffe58a'];
const LAVA_ROCKS = [
  [[0, 0.62, -0.1], [0.95, 0.5, 0.75]],
  [[0, 1.72, 0.08], [1.22, 0.72, 0.92]],
  [[0, 1.86, 0.62], [0.8, 0.5, 0.36]],
  [[0, 2.42, 0.62], [0.48, 0.38, 0.44]],
  [[0, 2.62, 0.92], [0.5, 0.11, 0.18]],
  [[1.22, 2.22, -0.02], [0.62, 0.5, 0.58]],
  [[-1.22, 2.22, -0.02], [0.62, 0.5, 0.58]],
  [[1.5, 1.5, 0.18], [0.4, 0.52, 0.42]],
  [[-1.5, 1.5, 0.18], [0.4, 0.52, 0.42]],
  [[1.56, 0.62, 0.44], [0.56, 0.52, 0.58]],
  [[-1.56, 0.62, 0.44], [0.56, 0.52, 0.58]],
  [[0.58, 0.3, 0.02], [0.48, 0.34, 0.56]],
  [[-0.58, 0.3, 0.02], [0.48, 0.34, 0.56]],
];
const LAVA_SEAMS = [
  [[0, 1.08, -0.02], [0.97, 0.17, 0.76]],
  [[0, 2.2, 0.5], [0.46, 0.2, 0.4]],
  [[1.36, 1.92, 0.08], [0.38, 0.26, 0.38]],
  [[-1.36, 1.92, 0.08], [0.38, 0.26, 0.38]],
  [[1.53, 1.02, 0.32], [0.34, 0.22, 0.36]],
  [[-1.53, 1.02, 0.32], [0.34, 0.22, 0.36]],
];
const LAVA_RIFT = [
  [[0.05, 2.08, 0.93], [0.3, 0, 0.35], [0.07, 0.26, 0.05]],
  [[-0.04, 1.82, 0.97], [0.1, 0, -0.4], [0.09, 0.22, 0.05]],
  [[0.06, 1.58, 0.9], [-0.2, 0, 0.3], [0.07, 0.22, 0.05]],
  [[0.2, 1.86, 0.93], [0.1, 0, 1.2], [0.04, 0.14, 0.04]],
];
const LAVA_SPIKES = [
  [[1.3, 2.66, -0.2], [0.3, 0, -0.5], [0.16, 0.5, 0.16]],
  [[-1.3, 2.66, -0.2], [0.3, 0, 0.5], [0.16, 0.5, 0.16]],
  [[0.5, 2.38, -0.55], [-0.6, 0, -0.3], [0.17, 0.55, 0.17]],
  [[-0.5, 2.38, -0.55], [-0.6, 0, 0.3], [0.17, 0.55, 0.17]],
  [[0, 2.0, -0.85], [-0.9, 0, 0], [0.18, 0.5, 0.18]],
  [[0.25, 2.8, 0.45], [-0.3, 0, -0.2], [0.11, 0.32, 0.11]],
  [[-0.25, 2.8, 0.45], [-0.3, 0, 0.2], [0.11, 0.32, 0.11]],
];

const vein = (center, radii, azimuth, elevation, twist, length, color) => ({
  geo: new THREE.OctahedronGeometry(1, 0),
  color,
  matrix: new THREE.Matrix4()
    .makeTranslation(...onBlob(center, radii, azimuth, elevation, 0.97))
    .multiply(new THREE.Matrix4().makeRotationY(azimuth))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 - elevation))
    .multiply(new THREE.Matrix4().makeRotationY(twist))
    .multiply(new THREE.Matrix4().makeScale(0.05, 0.09, length)),
});

function lavaGolem() {
  const veins = LAVA_ROCKS.flatMap(([center, radii], i) => Array.from({ length: Math.round(2 + radii[0] * 4) }, (_, j) => {
    const r = (k) => hash(i, j, k, 31);
    return vein(center, radii, (r(1) - 0.5) * Math.PI * 1.7, (r(2) - 0.35) * 1.2, r(3) * Math.PI, (0.18 + r(4) * 0.3) * Math.max(radii[0], radii[1]), MAGMA[Math.floor(r(5) * 3)]);
  }));
  const body = merge([
    ...LAVA_ROCKS.map(([center, radii], i) => blob(center, radii, CRUST[i % CRUST.length], 300 + i)),
    ...LAVA_SPIKES.map(([center, tilt, size], i) => ({ geo: new THREE.ConeGeometry(1, 1, 5), color: CRUST[(i + 2) % CRUST.length], matrix: xf(center, tilt, size) })),
  ]);
  const glow = merge([
    ...LAVA_SEAMS.map(([center, radii], i) => blob(center, radii, MAGMA[i % 2], 330 + i)),
    ...veins,
    ...LAVA_RIFT.map(([center, tilt, size], i) => ({ geo: new THREE.OctahedronGeometry(1, 0), color: MAGMA[i % 2 ? 3 : 2], matrix: xf(center, tilt, size) })),
    ...[1, -1].flatMap((side) => [
      { geo: new THREE.OctahedronGeometry(0.11, 0), color: MAGMA[3], matrix: xf([side * 0.2, 2.5, 1.04], [0, 0, side * 0.35], [1.4, 0.7, 0.6]) },
      ...LAVA_SPIKES.slice(0, 2).map(([center, tilt]) => ({ geo: new THREE.ConeGeometry(0.06, 0.16, 5), color: MAGMA[2], matrix: xf([center[0] * side * Math.sign(center[0]), center[1] + 0.2, center[2]], [tilt[0], 0, tilt[2] * side * Math.sign(center[0])]) })),
      ball(0.16, MAGMA[1], [side * 1.6, 0.36, 0.86]),
    ]),
    { geo: new THREE.BoxGeometry(0.4, 0.05, 0.08), color: MAGMA[2], matrix: xf([0, 2.3, 1.02]) },
  ]);
  for (const geo of [body, glow]) geo.scale(LAVA_SCALE, LAVA_SCALE, LAVA_SCALE);
  return { body, glow };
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
  const lava = lavaGolem();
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
    lavagolem: lava.body,
    lavagolemGlow: lava.glow,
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
    prism(0.29, 0.29, 0.02, 9, '#21495a', [0, 0.73, 0]),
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
