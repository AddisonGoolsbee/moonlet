import * as THREE from 'three';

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

const BUSH_BLOBS = [
  [[0, 0.4, 0], [0.56, 0.46, 0.56], '#4fb04c'],
  [[0.45, 0.27, 0.18], [0.4, 0.33, 0.4], '#66c659'],
  [[-0.4, 0.25, -0.22], [0.36, 0.3, 0.36], '#409a45'],
];
const BUSH_BERRIES = [[0, 0.5, 0.9], [0, 2.2, 0.6], [0, 4.0, 1.1], [0, 5.4, 0.4], [1, 1.0, 0.7], [1, 2.6, 0.35], [2, 4.4, 0.6]];

function bush() {
  return merge([
    ...BUSH_BLOBS.map(([center, radii, color], i) => blob(center, radii, color, 40 + i)),
    ...BUSH_BERRIES.map(([b, azimuth, elevation]) => ({
      geo: new THREE.IcosahedronGeometry(0.085, 0),
      color: '#e8343c',
      matrix: xf(onBlob(BUSH_BLOBS[b][0], BUSH_BLOBS[b][1], azimuth, elevation, 1.05)),
    })),
  ]);
}

const BOULDER = [[-0.08, 0.32, 0], [0.82, 0.55, 0.74]];
const PEBBLE = [[0.6, 0.13, 0.5], [0.28, 0.21, 0.25]];
const IRON_SPOTS = [[0.4, 1.0], [1.7, 0.45], [2.9, 0.75], [4.3, 0.4], [5.4, 0.7]];
const GOLD_SPOTS = [[0.9, 0.9], [2.2, 0.5], [3.4, 0.85], [4.6, 0.45], [5.7, 0.65], [0.2, 0.3]];

const boulder = (color, pebbleColor, seed) => [blob(...BOULDER, color, seed), blob(...PEBBLE, pebbleColor, seed + 1)];

function iron() {
  return merge([
    ...boulder('#7b675b', '#6c594e', 20),
    ...IRON_SPOTS.map(([azimuth, elevation], i) => ({
      geo: new THREE.BoxGeometry(0.38, 0.28, 0.32),
      color: i % 2 ? '#e67c3a' : '#c9632c',
      matrix: xf(onBlob(...BOULDER, azimuth, elevation, 1), [azimuth * 1.7, elevation * 2.3, azimuth + elevation]),
    })),
  ]);
}

function gold() {
  return merge([
    ...boulder('#939ca8', '#848d99', 30),
    ...GOLD_SPOTS.map(([azimuth, elevation], i) => ({
      geo: new THREE.OctahedronGeometry(0.21 - (i % 3) * 0.03, 0),
      color: i % 2 ? '#ffdd55' : '#ffc21f',
      matrix: xf(onBlob(...BOULDER, azimuth, elevation, 1), [azimuth, elevation * 2, 0]),
    })),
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

function stump() {
  return merge([
    trunk(0.19, 0.23, 0.38, '#7a5030'),
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 0.04, 6), color: '#e2bf8c', matrix: xf([0, 0.39, 0]) },
  ]);
}

export function buildNodeGeometries() {
  return {
    pine: pine(['#2e8f47', '#3daa52', '#57c664'], false),
    pineSnow: pine(['#2a7a6a', '#35917c', SNOW], true),
    oak: oak(),
    palm: palm(),
    bush: bush(),
    rock: merge(boulder('#9aa3ad', '#8a939e', 10)),
    iron: iron(),
    gold: gold(),
    crystal: crystal(),
    stump: stump(),
    shard: shard(),
  };
}

const JELLY = [[0, 0, 0], [0.7, 1.06, 0.68]];

function jelly() {
  return merge([
    blob(...JELLY, '#2fc7b4', 70),
    blob([0, 0, 0], [0.78, 0.34, 0.76], '#1fa594', 71),
    { geo: new THREE.BoxGeometry(0.36, 0.08, 0.16), color: '#0e3f3a', matrix: xf(onBlob(...JELLY, 0, 0.2, 1.06)) },
    ...[1, -1].flatMap((side) => [
      ball(0.2, '#ffffff', onBlob(...JELLY, side * 0.42, 0.58, 0.9)),
      ball(0.1, '#1d1b26', [side * 0.19, 0.49, 0.64], [1, 1, 0.6]),
      {
        geo: new THREE.BoxGeometry(0.42, 0.11, 0.22),
        color: '#127267',
        matrix: xf([side * 0.25, 0.7, 0.55], [-0.35, 0, side * 0.45]),
      },
      { geo: new THREE.ConeGeometry(0.045, 0.13, 4), color: '#ffffff', matrix: xf([side * 0.1, 0.27, 0.77]) },
    ]),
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

export function buildCritterGeometries() {
  return {
    blob: jelly(),
    hopper: hopper('#ff8fc4', '#9b6bff', false),
    golem: golem(),
    golden: hopper('#ffcf33', '#ff9f1c', true),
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

const PARTS = {
  torso: new THREE.CapsuleGeometry(0.34, 0.24, 8, 20),
  pack: new THREE.BoxGeometry(0.44, 0.5, 0.24),
  head: new THREE.SphereGeometry(0.36, 24, 18),
  hair: new THREE.SphereGeometry(0.378, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
  eye: new THREE.SphereGeometry(0.05, 12, 10),
  arm: new THREE.CapsuleGeometry(0.115, 0.32, 6, 14).translate(0, -0.22, 0),
  hand: new THREE.SphereGeometry(0.125, 14, 12).translate(0, -0.5, 0),
  leg: new THREE.CapsuleGeometry(0.15, 0.38, 6, 14).translate(0, -0.31, 0),
  shoe: new THREE.SphereGeometry(0.17, 14, 12).scale(1.05, 0.62, 1.45).translate(0, -0.6, 0.07),
  blasterBody: new THREE.CapsuleGeometry(0.12, 0.26, 6, 14).rotateX(Math.PI / 2).translate(0, 0, 0.14),
  blasterBarrel: new THREE.CylinderGeometry(0.095, 0.095, 0.24, 14).rotateX(Math.PI / 2).translate(0, 0, 0.44),
  blasterRing: new THREE.TorusGeometry(0.1, 0.04, 8, 18).translate(0, 0, 0.56),
  blasterDrum: new THREE.CylinderGeometry(0.14, 0.14, 0.2, 16).rotateZ(Math.PI / 2).translate(0, 0.13, 0.12),
  blasterGrip: new THREE.CapsuleGeometry(0.05, 0.1, 4, 8).rotateX(0.3).translate(0, -0.16, 0.02),
  crownRing: new THREE.TorusGeometry(0.2, 0.035, 8, 24).rotateX(Math.PI / 2),
  crownPoint: new THREE.ConeGeometry(0.05, 0.15, 8).translate(0, 0.085, 0),
  shadow: new THREE.CircleGeometry(0.62, 24).rotateX(-Math.PI / 2),
  bubble: new THREE.SphereGeometry(1.25, 24, 16),
};

const HAIR = ['#5b3a26', '#2e2a2f', '#c98b3d', '#8f4a2c', '#ecc66b'];
const HIP = 0.705;
const ARM_LENGTH = 0.5;
const BLASTER_ACCENT = '#ff8a2e';
const GRIP_R = new THREE.Vector3(-0.15, -0.06, 0.02);
const GRIP_L = new THREE.Vector3(0.15, -0.06, 0.06);
const DOWN = new THREE.Vector3(0, -1, 0);
const TAG_WIDTH = 512;
const TAG_HEIGHT = 128;
const TAG_SIZE = 3;

const reach = new THREE.Vector3();

function hold(arm, blaster, grip) {
  reach.copy(grip).applyEuler(blaster.rotation).add(blaster.position).sub(arm.position);
  const length = reach.length();
  arm.quaternion.setFromUnitVectors(DOWN, reach.divideScalar(length));
  arm.scale.y = length / ARM_LENGTH;
}

export class Avatar {
  constructor({ hue, name }) {
    this.group = new THREE.Group();
    this.toon = [];
    this.name = name;
    this.hp = 1;
    this.time = 0;
    this.phase = 0;
    this.walk = 0;
    this.hurt = 0;

    const mat = (color) => {
      const material = toonMaterial({ color });
      this.toon.push(material);
      return material;
    };
    const mesh = (parent, geometry, material, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const pivot = (parent, x, y, z) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };

    const shirt = mat(`hsl(${hue}, 65%, 55%)`);
    const skin = mat('#ffcc9c');
    const pants = mat('#3b4568');
    const boots = mat('#6b4630');
    const dark = mat('#1d1b26');
    const crownGold = mat('#ffd23f');
    const metal = mat('#4a5573');
    this.accent = mat(BLASTER_ACCENT);

    this.shadow = mesh(
      this.group,
      PARTS.shadow,
      new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity: 0.5, depthWrite: false }),
      0,
      0.03,
      0,
    );

    this.legL = pivot(this.group, 0.17, HIP, 0);
    this.legR = pivot(this.group, -0.17, HIP, 0);
    for (const leg of [this.legL, this.legR]) {
      mesh(leg, PARTS.leg, pants);
      mesh(leg, PARTS.shoe, boots);
    }

    this.body = pivot(this.group, 0, HIP, 0);
    mesh(this.body, PARTS.torso, shirt, 0, 0.295, 0).scale.z = 0.88;
    mesh(this.body, PARTS.pack, mat('#9a6a3e'), 0, 0.31, -0.36);

    this.head = pivot(this.body, 0, 0.815, 0);
    mesh(this.head, PARTS.head, skin);
    mesh(this.head, PARTS.hair, mat(HAIR[hue % HAIR.length])).rotation.x = -0.4;
    for (const x of [0.125, -0.125]) mesh(this.head, PARTS.eye, dark, x, -0.02, 0.33).scale.set(1, 1.3, 0.6);

    this.crown = pivot(this.head, 0, 0.33, 0);
    this.crown.rotation.set(-0.12, 0, 0.1);
    this.crown.visible = false;
    mesh(this.crown, PARTS.crownRing, crownGold);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      mesh(this.crown, PARTS.crownPoint, crownGold, Math.sin(a) * 0.2, 0, Math.cos(a) * 0.2);
    }

    this.armL = pivot(this.body, 0.42, 0.565, 0);
    this.armR = pivot(this.body, -0.42, 0.565, 0);
    for (const arm of [this.armL, this.armR]) {
      mesh(arm, PARTS.arm, shirt);
      mesh(arm, PARTS.hand, skin);
    }

    this.blaster = pivot(this.body, 0, 0.4, 0.42);
    mesh(this.blaster, PARTS.blasterBody, mat('#eef1f7'));
    mesh(this.blaster, PARTS.blasterBarrel, metal);
    mesh(this.blaster, PARTS.blasterGrip, metal);
    mesh(this.blaster, PARTS.blasterRing, this.accent);
    mesh(this.blaster, PARTS.blasterDrum, this.accent);

    this.bubble = mesh(
      this.group,
      PARTS.bubble,
      new THREE.MeshBasicMaterial({ color: '#d6f4ff', transparent: true, opacity: 0.12, depthWrite: false }),
      0,
      0.95,
      0,
    );
    this.bubble.visible = false;

    const canvas = document.createElement('canvas');
    canvas.width = TAG_WIDTH;
    canvas.height = TAG_HEIGHT;
    this.tagContext = canvas.getContext('2d');
    this.tagTexture = new THREE.CanvasTexture(canvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tagTexture, transparent: true, depthWrite: false }),
    );
    this.group.add(this.tag);
    this.drawTag();
    this.update(0, { moving: false, recoil: 0 });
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
    ctx.strokeText(this.name, TAG_WIDTH / 2, 50, TAG_WIDTH - 32);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.name, TAG_WIDTH / 2, 50, TAG_WIDTH - 32);
    if (this.hp < 1) {
      const width = 220;
      const x = (TAG_WIDTH - width) / 2;
      ctx.fillStyle = '#1b2233';
      ctx.beginPath();
      ctx.roundRect(x - 5, 89, width + 10, 30, 15);
      ctx.fill();
      ctx.fillStyle = this.hp > 0.5 ? '#5fe36a' : this.hp > 0.25 ? '#ffc93c' : '#ff5a5a';
      ctx.beginPath();
      ctx.roundRect(x, 94, width * this.hp, 20, 10);
      ctx.fill();
    }
    this.tagTexture.needsUpdate = true;
  }

  setTint(color) {
    this.accent.color.set(color === null ? BLASTER_ACCENT : color);
  }

  setName(name) {
    if (name === this.name) return;
    this.name = name;
    this.drawTag();
  }

  setHp(frac) {
    if (frac === this.hp) return;
    this.hp = frac;
    this.drawTag();
  }

  setNameVisible(visible) {
    this.tag.visible = visible;
  }

  setCrown(on) {
    this.crown.visible = on;
  }

  setProtected(on) {
    this.bubble.visible = on;
  }

  flash() {
    this.hurt = 1;
  }

  update(dt, { moving, recoil }) {
    this.time += dt;
    if (moving) this.phase += dt * 10;
    this.walk += ((moving ? 1 : 0) - this.walk) * (1 - Math.exp(-dt * 12));

    const stride = Math.sin(this.phase) * this.walk;
    const breath = Math.sin(this.time * 2.2) * (1 - this.walk);

    this.legL.rotation.x = stride * 0.8;
    this.legR.rotation.x = -stride * 0.8;
    this.body.position.y = HIP + Math.abs(Math.sin(this.phase)) * 0.06 * this.walk + breath * 0.012;
    this.body.rotation.x = this.walk * 0.06 - recoil * 0.1;
    this.body.scale.y = 1 + breath * 0.012;
    this.head.rotation.x = recoil * 0.08 + breath * 0.02;

    this.blaster.position.set(stride * 0.03, 0.4 + breath * 0.008 + recoil * 0.05, 0.42 - recoil * 0.11);
    this.blaster.rotation.set(-recoil * 0.38, stride * 0.08, 0);
    hold(this.armR, this.blaster, GRIP_R);
    hold(this.armL, this.blaster, GRIP_L);

    const level = this.group.scale.y;
    this.tag.scale.set(TAG_SIZE / level, (TAG_SIZE * TAG_HEIGHT) / TAG_WIDTH / level, 1);
    this.tag.position.y = 2.1 + 0.45 / level;

    if (this.bubble.visible) this.bubble.scale.setScalar(1 + Math.sin(this.time * 3) * 0.03);

    if (this.hurt > 0) {
      this.hurt = Math.max(0, this.hurt - dt * 4);
      for (const material of this.toon) material.emissive.setRGB(this.hurt * 0.85, 0, 0);
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const material of this.toon) material.dispose();
    this.shadow.material.dispose();
    this.bubble.material.dispose();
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

const faceted = (geometry) => {
  geometry.computeVertexNormals();
  return geometry;
};

const { lerp, smoothstep } = THREE.MathUtils;

export class MoonBoss {
  constructor() {
    this.group = new THREE.Group();
    this.geometries = [];
    this.toon = [];
    this.flat = [];
    this.awake = 0;
    this.time = 0;
    this.hit = 0;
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
    mesh(this.gaze, cap(0.04, 0.47), lit({ color: '#ff5a1f' }, '#c43a00'));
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
    this.lidUp.rotation.x = -0.62 * open;
    this.lidDown.rotation.x = 0.5 * open;
    this.gaze.rotation.set(
      0.1 + 0.16 * Math.sin(t * 0.53 + 2) + 0.06 * Math.sin(t * 1.7),
      0.3 * Math.sin(t * 0.37) + 0.1 * Math.sin(t * 1.3 + 1),
      0,
    );
    this.pupil.scale.setScalar(1 - 0.45 * this.hit).setZ(1);

    this.brows.forEach((brow, i) => {
      const side = i ? -1 : 1;
      const elevation = lerp(0.66, 0.57, a);
      brow.position
        .set(Math.sin(side * 0.29) * Math.cos(elevation), Math.sin(elevation), Math.cos(side * 0.29) * Math.cos(elevation));
      brow.quaternion
        .setFromUnitVectors(FORWARD, brow.position)
        .multiply(tilt.setFromAxisAngle(FORWARD, side * (0.3 + 0.3 * a)));
      brow.position.multiplyScalar(lerp(4.1, MOON_RADIUS + 0.12, rise));
    });

    this.mouth.position.z = -0.4 * (1 - rise);
    shapeMouth(this.mouth.geometry, (0.2 + 0.8 * smoothstep(a, 0.4, 1)) * (1 + 0.15 * Math.sin(t * 2.3)) + 0.6 * this.hit);
  }

  setAwake(a) {
    this.awake = a;
    this.pose();
  }

  flash() {
    this.hit = 1;
  }

  update(dt) {
    this.time += dt;
    this.hit = Math.max(0, this.hit - dt * 3);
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
