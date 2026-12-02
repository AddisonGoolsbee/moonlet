import * as THREE from 'three';

export const TOOL_COLORS = ['#b9824a', '#87909b', '#e3e9f0', '#ffcf33', '#5fe3f5'];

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

const SHARDS = [
  [[0, 0.85, 0], [0.08, 0, -0.06], [0.24, 0.86, 0.24], '#35d6ee'],
  [[0.32, 0.55, 0.1], [0, 0.6, -0.45], [0.19, 0.62, 0.19], '#a4f2fb'],
  [[-0.3, 0.5, 0.18], [0.2, 0.3, 0.5], [0.17, 0.55, 0.17], '#a56bff'],
  [[0.02, 0.42, -0.32], [-0.5, 0.9, 0], [0.16, 0.48, 0.16], '#58e0f2'],
];

function crystal() {
  return merge([
    blob([0, 0.14, 0], [0.56, 0.28, 0.5], '#7f8896', 50),
    ...SHARDS.map(([center, tilt, size, color]) => ({
      geo: new THREE.OctahedronGeometry(1, 0),
      color,
      matrix: xf(center, tilt, size),
    })),
  ]);
}

function stump() {
  return merge([
    trunk(0.19, 0.23, 0.38, '#7a5030'),
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 0.04, 6), color: '#e2bf8c', matrix: xf([0, 0.39, 0]) },
  ]);
}

function bag() {
  return merge([
    blob([0, 0.31, 0], [0.42, 0.36, 0.42], '#d4aa6c', 60),
    { geo: new THREE.CylinderGeometry(0.11, 0.31, 0.3, 7), color: '#d4aa6c', matrix: xf([0, 0.58, 0]) },
    { geo: new THREE.CylinderGeometry(0.135, 0.135, 0.07, 7), color: '#8a5a32', matrix: xf([0, 0.735, 0]) },
    { geo: new THREE.CylinderGeometry(0.2, 0.1, 0.15, 7), color: '#dfb97e', matrix: xf([0, 0.835, 0]) },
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
    bag: bag(),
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
  handle: new THREE.CylinderGeometry(0.035, 0.04, 0.8, 8).rotateX(Math.PI / 2).translate(0, 0, 0.22),
  pickTip: new THREE.ConeGeometry(0.07, 0.32, 8).translate(0, 0.16, 0),
  crownRing: new THREE.TorusGeometry(0.2, 0.035, 8, 24).rotateX(Math.PI / 2),
  crownPoint: new THREE.ConeGeometry(0.05, 0.15, 8).translate(0, 0.085, 0),
  shadow: new THREE.CircleGeometry(0.62, 24).rotateX(-Math.PI / 2),
  bubble: new THREE.SphereGeometry(1.25, 24, 16),
};

const HAIR = ['#5b3a26', '#2e2a2f', '#c98b3d', '#8f4a2c', '#ecc66b'];
const HIP = 0.705;
const REST_ARM = -0.45;
const REST_WRIST = 0.2;
const RAISED_ARM = -2.7;
const RAISED_WRIST = -0.35;
const STRIKE_ARM = -0.8;
const STRIKE_WRIST = 0.8;
const TAG_WIDTH = 512;
const TAG_HEIGHT = 128;

const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);

function swingPose(swing) {
  if (swing < 0) return { arm: REST_ARM, wrist: REST_WRIST, lean: 0, free: 1 };
  const free = 1 - Math.sin(Math.PI * swing);
  if (swing < 0.35) {
    const t = easeOut(swing / 0.35);
    return { arm: lerp(REST_ARM, RAISED_ARM, t), wrist: lerp(REST_WRIST, RAISED_WRIST, t), lean: -0.12 * t, free };
  }
  if (swing < 0.6) {
    const t = ((swing - 0.35) / 0.25) ** 3;
    return { arm: lerp(RAISED_ARM, STRIKE_ARM, t), wrist: lerp(RAISED_WRIST, STRIKE_WRIST, t), lean: lerp(-0.12, 0.24, t), free };
  }
  const u = (swing - 0.6) / 0.4;
  const t = easeOut(u);
  return {
    arm: lerp(STRIKE_ARM, REST_ARM, t) - 0.18 * Math.sin(Math.PI * u) * (1 - u),
    wrist: lerp(STRIKE_WRIST, REST_WRIST, t),
    lean: 0.24 * (1 - t),
    free,
  };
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
    this.pickHead = mat(TOOL_COLORS[0]);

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
    this.armL.rotation.z = 0.15;
    this.armR = pivot(this.body, -0.42, 0.565, 0);
    this.armR.rotation.z = -0.15;
    for (const arm of [this.armL, this.armR]) {
      mesh(arm, PARTS.arm, shirt);
      mesh(arm, PARTS.hand, skin);
    }

    this.pick = pivot(this.armR, 0, -0.5, 0);
    mesh(this.pick, PARTS.handle, mat('#8a5a34'));
    mesh(this.pick, PARTS.pickTip, this.pickHead, 0, 0, 0.58).rotation.x = -0.25;
    mesh(this.pick, PARTS.pickTip, this.pickHead, 0, 0, 0.58).rotation.x = Math.PI + 0.25;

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
    this.tag.scale.set(3, (3 * TAG_HEIGHT) / TAG_WIDTH, 1);
    this.tag.position.y = 2.55;
    this.group.add(this.tag);
    this.drawTag();
    this.update(0, { moving: false, swing: -1 });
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

  setTool(tier) {
    this.pickHead.color.set(TOOL_COLORS[tier]);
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

  update(dt, { moving, swing }) {
    this.time += dt;
    if (moving) this.phase += dt * 10;
    this.walk += ((moving ? 1 : 0) - this.walk) * (1 - Math.exp(-dt * 12));

    const stride = Math.sin(this.phase) * this.walk;
    const breath = Math.sin(this.time * 2.2) * (1 - this.walk);
    const pose = swingPose(swing);

    this.legL.rotation.x = stride * 0.8;
    this.legR.rotation.x = -stride * 0.8;
    this.armL.rotation.x = -stride * 0.7 + breath * 0.04;
    this.armR.rotation.x = pose.arm + (stride * 0.4 + breath * 0.03) * pose.free;
    this.pick.rotation.x = pose.wrist;
    this.body.position.y = HIP + Math.abs(Math.sin(this.phase)) * 0.06 * this.walk + breath * 0.012;
    this.body.rotation.x = pose.lean + this.walk * 0.06;
    this.body.scale.y = 1 + breath * 0.012;
    this.head.rotation.x = -pose.lean * 0.5 + breath * 0.02;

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
