import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash, around, xf, lumpy } from './geometry.js';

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
    held: [-0.7, 0.36, 0.34],
    gripR: GRIP,
    parts: [
      ['held', 'tube', 'shell', [0, 0, 0.08], [0.075, 0.075, 0.26]],
      ['held', 'tube', 'metal', [0, 0, 0.25], [0.04, 0.04, 0.1]],
      ['held', 'flare', 'accent', [0, 0, 0.34], [0.17, 0.055, 0.12]],
      ['held', 'ball', 'accent', [0, 0.09, 0.04], [0.07, 0.07, 0.07]],
      ['pack', 'tube', 'shell', [0, 0.1, -0.16], [0.16, 0.16, 0.3], [HALF, 0, 0]],
      ['pack', 'ball', 'accent', [0, 0.23, -0.16], [0.15, 0.09, 0.15]],
      ['pack', 'ball', 'accent', [0, -0.03, -0.16], [0.15, 0.09, 0.15]],
      ['pack', 'tube', 'metal', [0, 0.1, -0.16], [0.17, 0.17, 0.05], [HALF, 0, 0]],
      ['pack', 'rod', 'metal', [0, 0.3, -0.16], [0.03, 0.07, 0.03]],
      ['pack', 'ball', 'metal', [0, 0.38, -0.16], [0.05, 0.03, 0.05]],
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
      pack: this.pack,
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
const FACE_TILT = 0.35;
const FORWARD = new THREE.Vector3(0, 0, 1);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const WHITE = new THREE.Color(1, 1, 1);

const onFace = (u, e, r, out = new THREE.Vector3()) => out.set(r * Math.sin(u) * Math.cos(e), r * Math.sin(e), r * Math.cos(u) * Math.cos(e));
const faceAngle = (a, b) => Math.acos(clamp(a.dot(b), -1, 1));

function onMoon(u, e, r, roll = 0, scale = [1, 1, 1]) {
  const p = onFace(u, e, r);
  const q = new THREE.Quaternion().setFromUnitVectors(FORWARD, p.clone().normalize());
  q.multiply(new THREE.Quaternion().setFromAxisAngle(FORWARD, roll));
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3(...scale));
}

function part(geometry, color, matrix) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  geo.deleteAttribute('uv');
  if (matrix) geo.applyMatrix4(matrix);
  geo.computeVertexNormals();
  const c = new THREE.Color(color);
  const k = Array.from({ length: geo.attributes.position.count }, (_, i) => 0.94 + 0.12 * hash(Math.floor(i / 3), 17, 3, 8));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(k.flatMap((s) => [c.r * s, c.g * s, c.b * s]), 3));
  return geo;
}

const EYE_U = 0.37, EYE_E = 0.17, EYE_R = 1.3, EYE_SUNK = 3.85, EYE_OUT = 4.45, SOCKET = 0.37;
const EYES = [1, -1].map((side) => ({ side, dir: onFace(side * EYE_U, EYE_E, 1) }));
const CHEEKS = [1, -1].map((side) => onFace(side * 0.55, -0.2, 1));
const BROW_MASS = [1, -1].map((side) => onFace(side * 0.34, 0.5, 1));

const MOUTH_E = -0.5, MOUTH_U = 0.72, MOUTH_BEND = 0.2, MOUTH_STEPS = 14;
const mouthLine = (u) => MOUTH_E + MOUTH_BEND * u * u;
const lipSpan = (u) => Math.sqrt(Math.max(0, 1 - (u / MOUTH_U) ** 2));
const upperLip = (u) => mouthLine(u) + 0.02 + 0.16 * lipSpan(u);
const lowerLip = (u) => mouthLine(u) - 0.02 - 0.135 * lipSpan(u);
const inMouth = (u, e) => Math.abs(u) < MOUTH_U + 0.05 && e < upperLip(u) + 0.04 && e > lowerLip(u) - 0.16;

const MOON_CRATERS = [];
for (let i = 0; MOON_CRATERS.length < 16; i++) {
  const y = 1 - (2 * (i + 0.5)) / 40, ring = Math.sqrt(1 - y * y), a = i * 2.39996 + hash(i, 4, 1, 7);
  const dir = new THREE.Vector3(Math.cos(a) * ring, y, Math.sin(a) * ring).normalize();
  if (faceAngle(dir, FORWARD) < 1.15 || hash(i, 9, 2, 5) < 0.35) continue;
  MOON_CRATERS.push({ dir, size: 0.18 + 0.22 * hash(i, 5, 5, 1) ** 2 });
}
for (const [u, e, size] of [[-0.6, 0.8, 0.19], [0.92, 0.62, 0.16], [-1, -0.2, 0.18], [0.2, 1, 0.15]]) {
  MOON_CRATERS.push({ dir: onFace(u, e, 1), size });
}

const STONE = new THREE.Color('#ada393'), CRATER = new THREE.Color('#978d7e'), CRATER_RIM = new THREE.Color('#bab1a2');
const SOCKET_DARK = new THREE.Color('#3a3135');

function relief(dir) {
  let radius = MOON_RADIUS * (1 + 0.012 * Math.sin(dir.x * 9 + 1) * Math.sin(dir.y * 8 + 2) * Math.sin(dir.z * 10 + 3));
  let tone = STONE;
  for (const { dir: c, size } of MOON_CRATERS) {
    const d = faceAngle(dir, c) / size;
    if (d < 1) {
      radius -= size * 0.9 * (1 - d * d);
      tone = CRATER;
    } else if (d < 1.4) {
      radius += size * 0.35 * (1 - Math.abs(d - 1.2) / 0.2);
      if (tone === STONE) tone = CRATER_RIM;
    }
  }
  for (const cheek of CHEEKS) radius += 0.32 * Math.exp(-(faceAngle(dir, cheek) ** 2) / 0.05);
  for (const brow of BROW_MASS) radius += 0.28 * Math.exp(-(faceAngle(dir, brow) ** 2) / 0.04);
  for (const { dir: eye } of EYES) {
    const d = faceAngle(dir, eye) / SOCKET;
    if (d < 1) {
      radius = Math.min(radius, MOON_RADIUS) - 0.55 * (1 - d * d);
      tone = SOCKET_DARK;
    }
  }
  const e = Math.asin(clamp(dir.y, -1, 1)), u = Math.atan2(dir.x, dir.z);
  if (dir.z > 0 && inMouth(u, e)) radius = Math.min(radius, MOON_RADIUS + 0.02);
  return { radius, tone };
}

function moonGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 12);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const color = [];
  for (let i = 0; i < pos.count; i += 3) {
    centroid.set(0, 0, 0);
    for (let j = i; j < i + 3; j++) centroid.add(v.fromBufferAttribute(pos, j));
    const { tone } = relief(centroid.normalize());
    const k = 0.96 + 0.06 * hash(i, 3, 5, 9);
    for (let j = 0; j < 3; j++) color.push(tone.r * k, tone.g * k, tone.b * k);
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.multiplyScalar(relief(v).radius);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geo;
}

const TEETH = 8;
const TOOTH = '#efe3c0', LIP = '#857c6f', CREASE = '#6c6457', NOSE = '#a69c8c';

function teethRow(upper) {
  const parts = [];
  for (let i = 0; i < TEETH; i++) {
    const u = -MOUTH_U + ((i + 0.5) * 2 * MOUTH_U) / TEETH;
    const edge = upper ? upperLip(u) : lowerLip(u);
    const tall = Math.abs(edge - mouthLine(u)) - 0.012;
    const roll = Math.atan(2 * MOUTH_BEND * u);
    const width = ((2 * MOUTH_U) / TEETH) * MOON_RADIUS * Math.cos(MOUTH_E) * 0.86;
    const middle = mouthLine(u) + (upper ? 1 : -1) * (0.006 + tall / 2);
    parts.push(part(new THREE.BoxGeometry(1, 1, 1), TOOTH, onMoon(u, middle, MOON_RADIUS + 0.1, roll, [width, tall * MOON_RADIUS, 0.36])));
  }
  return parts;
}

function lip(line) {
  const points = [];
  for (let i = 0; i <= 12; i++) {
    const u = (MOUTH_U + 0.03) * ((i / 12) * 2 - 1);
    points.push(onFace(u, line(u), MOON_RADIUS + 0.1));
  }
  return part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 30, 0.19, 6, false), LIP);
}

function crease(side, path, thick) {
  const points = path.map(([u, e]) => {
    const dir = onFace(side * u, e, 1);
    return dir.multiplyScalar(relief(dir).radius + 0.02);
  });
  return part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, thick, 5, false), CREASE);
}

function mouthGeometry() {
  const corners = [1, -1].map((side) => part(lumpy(60 + side), LIP, onMoon(side * (MOUTH_U + 0.04), mouthLine(MOUTH_U), MOON_RADIUS + 0.02, 0, [0.42, 0.36, 0.3])));
  const nose = part(lumpy(77), NOSE, onMoon(0, -0.17, MOON_RADIUS - 0.05, 0, [0.72, 0.82, 0.72]));
  const bridge = part(lumpy(78), NOSE, onMoon(0, 0.08, MOON_RADIUS - 0.15, 0, [0.36, 0.8, 0.5]));
  const knot = part(lumpy(79), '#8a8172', onMoon(0, EYE_E + 0.3, MOON_RADIUS - 0.05, 0, [0.42, 0.6, 0.4]));
  const creases = [1, -1].map((side) => crease(side, [[0.13, -0.2], [0.3, -0.27], [0.52, -0.33], [0.72, -0.37], [0.86, -0.35]], 0.1));
  const rims = EYES.map(({ dir }) => part(
    new THREE.TorusGeometry(MOON_RADIUS * Math.sin(SOCKET), 0.17, 5, 28),
    '#8f8678',
    new THREE.Matrix4().compose(dir.clone().multiplyScalar(MOON_RADIUS * Math.cos(SOCKET)), new THREE.Quaternion().setFromUnitVectors(FORWARD, dir), new THREE.Vector3(1, 1, 1)),
  ));
  return {
    upper: mergeGeometries([lip(upperLip), ...rims, ...teethRow(true), ...corners, nose, bridge, knot, ...creases]),
    jaw: mergeGeometries([lip(lowerLip), ...teethRow(false)]),
  };
}

const lipTop = new THREE.Vector3(), lipBottom = new THREE.Vector3(), lastTop = new THREE.Vector3(), lastBottom = new THREE.Vector3();
const gapCorners = [lastTop, lastBottom, lipBottom, lastTop, lipBottom, lipTop];

function shapeMouth(geometry, drop) {
  const pos = geometry.attributes.position;
  for (let i = 0; i <= MOUTH_STEPS; i++) {
    const u = (MOUTH_U + 0.02) * ((i / MOUTH_STEPS) * 2 - 1);
    onFace(u, upperLip(u), MOON_RADIUS + 0.06, lipTop);
    onFace(u, lowerLip(u), MOON_RADIUS + 0.06, lipBottom).applyAxisAngle(X_AXIS, drop);
    if (i) for (let j = 0; j < 6; j++) pos.setXYZ((i - 1) * 6 + j, gapCorners[j].x, gapCorners[j].y, gapCorners[j].z);
    lastTop.copy(lipTop);
    lastBottom.copy(lipBottom);
  }
  pos.needsUpdate = true;
}

function browGeometry(seed) {
  const geo = lumpy(seed).scale(1.5, 0.55, 0.85);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) - (pos.getX(i) ** 2) / (2 * MOON_RADIUS));
  return faceted(geo);
}

const LID_ARC = 1.14;
const IRIS = new THREE.Color('#ffa01c');
const IRIS_GLOW = new THREE.Color('#d24f00');
const PILOT_IRIS = new THREE.Color('#3fe6ff');
const PILOT_GLOW = new THREE.Color('#0aa6d6');
const tilt = new THREE.Quaternion();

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
      if (!this.geometries.includes(geometry)) this.geometries.push(geometry);
      const m = new THREE.Mesh(geometry, material);
      parent.add(m);
      return m;
    };
    const cap = (lift, angle, rings) =>
      new THREE.SphereGeometry(EYE_R + lift, 24, rings, 0, Math.PI * 2, 0, angle).rotateX(Math.PI / 2);
    const lid = (phiStart) =>
      faceted(new THREE.SphereGeometry(EYE_R + 0.12, 6, 10, phiStart, LID_ARC).rotateZ(-Math.PI / 2).toNonIndexed());

    this.face = new THREE.Group();
    this.face.rotation.x = FACE_TILT;
    this.group.add(this.face);

    const stone = lit({ vertexColors: true });
    mesh(this.face, moonGeometry(), stone);
    const { upper, jaw } = mouthGeometry();
    mesh(this.face, upper, stone);
    this.jaw = mesh(this.face, jaw, stone);
    const gap = new THREE.BufferGeometry();
    gap.setAttribute('position', new THREE.Float32BufferAttribute(MOUTH_STEPS * 18, 3));
    gap.boundingSphere = new THREE.Sphere(new THREE.Vector3(), MOON_RADIUS + 1);
    this.gap = mesh(this.face, gap, flat('#1c1216'));

    const ball = new THREE.SphereGeometry(EYE_R, 24, 14);
    const white = lit({ color: '#f6eedb' }, '#4a4234');
    const veins = lit({ color: '#8a1a0a' });
    const iris = lit({ color: IRIS }, IRIS_GLOW);
    this.iris = this.toon[this.toon.length - 1];
    const pupil = flat('#140a0c');
    const glint = flat('#ffffff');
    const lidSkin = lit({ color: '#a39a8b' });
    const shapes = { ring: cap(0.02, 0.64, 4), iris: cap(0.04, 0.58, 4), pupil: cap(0.06, 0.15, 1), glint: cap(0.08, 0.05, 1), up: lid(Math.PI / 2 - LID_ARC), down: lid(Math.PI / 2) };
    this.eyes = EYES.map(({ side, dir }) => {
      const eye = new THREE.Group();
      eye.quaternion.setFromUnitVectors(FORWARD, dir);
      this.face.add(eye);
      mesh(eye, ball, white);
      const gaze = new THREE.Group();
      eye.add(gaze);
      mesh(gaze, shapes.ring, veins);
      mesh(gaze, shapes.iris, iris);
      const dot = mesh(gaze, shapes.pupil, pupil);
      mesh(gaze, shapes.glint, glint).rotation.set(-0.2, 0.2, 0);
      const lids = new THREE.Group();
      lids.rotation.z = side * 0.32;
      eye.add(lids);
      return { side, dir, eye, gaze, pupil: dot, up: mesh(lids, shapes.up, lidSkin), down: mesh(lids, shapes.down, lidSkin) };
    });

    const browRock = lit({ color: '#8a8172' });
    this.brows = [1, -1].map((side) => {
      return mesh(this.face, browGeometry(90 + side), browRock);
    });

    this.pose();
  }

  pose() {
    const a = this.awake;
    const t = this.time;
    const rise = smoothstep(a, 0, 0.4);
    const open = smoothstep(a, 0.3, 1) * (1 - Math.sin(Math.PI * this.blink));

    this.iris.material.color.copy(IRIS).lerp(PILOT_IRIS, this.pilot);
    this.iris.glow.copy(IRIS_GLOW).lerp(PILOT_GLOW, this.pilot);
    const gx = 0.08 + 0.12 * Math.sin(t * 0.53 + 2) + 0.05 * Math.sin(t * 1.7);
    const gy = 0.22 * Math.sin(t * 0.37) + 0.08 * Math.sin(t * 1.3 + 1);
    for (const eye of this.eyes) {
      eye.eye.position.copy(eye.dir).multiplyScalar(lerp(EYE_SUNK, EYE_OUT, rise));
      eye.up.rotation.x = -(0.66 - 0.2 * this.rage + 0.12 * this.pilot) * open;
      eye.down.rotation.x = 0.78 * open;
      eye.gaze.rotation.set(gx, gy, 0);
      eye.pupil.scale.setScalar(1 - 0.4 * this.hit).setZ(1);
    }

    this.brows.forEach((brow, i) => {
      const side = i ? -1 : 1;
      onFace(side * 0.33, EYE_E + lerp(0.36, 0.3, a) - 0.05 * this.rage + this.pilot * 0.06, 1, brow.position);
      brow.quaternion
        .setFromUnitVectors(FORWARD, brow.position)
        .multiply(tilt.setFromAxisAngle(FORWARD, side * lerp(0.3 + 0.2 * a + 0.25 * this.rage, -0.1, this.pilot)));
      brow.position.multiplyScalar(lerp(4.6, MOON_RADIUS + 0.12, rise));
    });

    const drop = 0.012 + 0.1 * this.hit + 0.03 * this.rage * (0.5 + 0.5 * Math.sin(t * 31));
    this.jaw.rotation.set(drop, 0.01 * a * Math.sin(t * 1.9), 0);
    shapeMouth(this.gap.geometry, drop);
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
