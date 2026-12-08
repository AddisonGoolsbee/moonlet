import * as THREE from 'three';
import {
  R, LEVEL_CAP, makeWorld, NODE_TYPES, CRITTER_KEYS, EVENTS, SHOT_KIND, BASE_STATS, CARD_BY_ID, CLASSES, PLACES, ABILITY, GRAVITY, SHOT_ALT,
  DEATH_LEVEL_KEEP, RESPAWN_MS, AIR_DODGE, PLAYER_HEIGHT, PLAYER_RADIUS, SWIM, CRITTERS, LAUNCH_FADE, MAX_ELEVATION, PROTECT_MS, JUMP_COOLDOWN, REIGN, ASCEND, sizeOf, paceOf, cardText, shotRange, shotAltitude, spreadOf, sunDirection, isNight, configureWorld,
  JUMP_GRAVITY, FIRE_CEILING, NODE_PAD, WARP, MEND, LUCKY, arc, arcY, arcV, diveY, noSlows, slowShare, slowLeft, slowPace, leapHeight, critterBase, diveScale,
} from '../shared/world.js';
import { ROOM_CODE } from '../shared/rooms.js';
import { PLAYER_ROW, PLAYER_FLAG, decodeFlags } from '../shared/protocol.js';
import { SHOT_STEP, CLASH_CELLS, clashIndex, clashKey, altitudeOf, overlaps, settleClash } from '../shared/shots.js';
import { toonMaterial, rimMaterial, rimmed, buildNodeGeometries, buildCritterGeometries, buildPlaceGeometries, Avatar, MoonBoss } from './models.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { lobby } from './lobby.js';
import { audio as sound } from './audio.js';

const NODE_COLOR = { pine: '#3f9d4f', oak: '#6cc24a', elder: '#4fa844', palm: '#58b85a', rock: '#9aa3ad', crag: '#8d96a1', crystal: '#6fe9ff', mega: '#8ff3ff', core: '#ff7a1f', obsidian: '#6a4a8c', boom: '#ff5a2e' };
const CONFETTI = ['#ff4d6d', '#ffd84a', '#5ff2d6', '#a26bff', '#6cc24a', '#ffffff'];
const CRITTER_COLOR = { blob: '#35c7b0', hopper: '#ff8ad1', spitter: '#6fc04f', golem: '#8d939c', sentinel: '#bff6ff', golden: '#ffd23f', shard: '#fff3a6', turret: '#7ad155' };
const BIOME_COLOR = { sand: '#f3e2a4', meadow: '#93d65c', forest: '#5cb04a', high: '#a59f93', snow: '#f6fbff', ash: '#4a424f', scorch: '#2b2430', cinder: '#66584c', ember: '#5c2422' };
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const SWIM_DEPTH = -1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const params = new URLSearchParams(location.search);
const roomCode = params.get('room')?.toUpperCase();
const coarse = matchMedia('(pointer: coarse)').matches;
const lite = params.has('lite') || coarse;
document.body.classList.toggle('is-touch', coarse);
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(lite ? Math.min(window.devicePixelRatio, coarse ? 1.5 : 1) : Math.min(window.devicePixelRatio, 2));
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = length( mvPosition.xyz );\n#endif';
const FOG_OFF = [1500, 2000];
const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#c6d0da', ...FOG_OFF);
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2000);

const target = new THREE.WebGLRenderTarget(1, 1, { samples: lite ? 0 : 4, type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
const post = new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: {
    tColor: { value: target.texture },
    tDepth: { value: target.depthTexture },
    uTexel: { value: new THREE.Vector2() },
    uThick: { value: 1 },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uOutline: { value: new THREE.Color('#1a2138') },
    uSat: { value: 1.3 },
    uRay: { value: new THREE.Vector2() },
    uFogNear: { value: FOG_OFF[0] },
    uFogFar: { value: FOG_OFF[1] },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uTexel; uniform float uThick;
    uniform float uNear; uniform float uFar; uniform vec3 uOutline; uniform float uSat;
    uniform vec2 uRay; uniform float uFogNear; uniform float uFogFar;
    varying vec2 vUv;
    // Inverse view depth is affine across a flat surface in screen space, so its Laplacian is zero on planes and spikes at silhouettes.
    float inv(vec2 uv) {
      float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
      return (uFar + uNear - z * (uFar - uNear)) / (2.0 * uNear * uFar);
    }
    void main() {
      vec3 col = texture2D(tColor, vUv).rgb;
      col = max(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, uSat), 0.0);
      vec2 o = uTexel * uThick;
      float c = inv(vUv);
      float l = inv(vUv - vec2(o.x, 0.0)), r = inv(vUv + vec2(o.x, 0.0));
      float u = inv(vUv + vec2(0.0, o.y)), d = inv(vUv - vec2(0.0, o.y));
      float nearest = max(c, max(max(l, r), max(u, d)));
      float lap = abs(l + r + u + d - 4.0 * c) / nearest;
      float edge = smoothstep(0.06, 0.16, lap) * (0.4 + 0.6 * smoothstep(0.0015, 0.004, nearest));
      edge *= 1.0 - smoothstep(uFogNear, uFogFar, length(vec3((vUv * 2.0 - 1.0) * uRay, 1.0)) / nearest);
      gl_FragColor = vec4(mix(col, uOutline, edge * 0.9), 1.0);
      #include <colorspace_fragment>
    }`,
});
const postScene = new THREE.Scene();
const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post);
postQuad.frustumCulled = false;
postScene.add(postQuad);

function resize() {
  const w = window.innerWidth, h = window.innerHeight, pr = renderer.getPixelRatio();
  renderer.setSize(w, h, false);
  target.setSize(w * pr, h * pr);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  post.uniforms.uTexel.value.set(1 / (w * pr), 1 / (h * pr));
  post.uniforms.uThick.value = pr * 1.4;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  post.uniforms.uRay.value.set(tan * camera.aspect, tan);
}
window.addEventListener('resize', resize);
resize();

const sunDir = new THREE.Vector3(1, 0.3, 0).normalize();
const sun = new THREE.DirectionalLight('#fff3dc', 2.6);
const ambient = new THREE.AmbientLight('#b4c0ff', 1.4);
scene.add(sun, ambient);

const skyGroup = new THREE.Group();
scene.add(skyGroup);
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(900, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { uUp: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: sunDir }, uDay: { value: 1 }, uTime: { value: 0 }, uMist: { value: 0 }, uFog: { value: scene.fog.color } },
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uUp; uniform vec3 uSun; uniform float uDay; uniform float uTime; uniform float uMist; uniform vec3 uFog; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float k = smoothstep(-0.15, 0.75, dot(d, uUp));
        vec3 day = mix(vec3(0.50, 0.78, 1.0), vec3(0.07, 0.33, 0.85), k);
        vec3 night = mix(vec3(0.03, 0.05, 0.16), vec3(0.006, 0.009, 0.04), k);
        vec3 dusk = mix(vec3(0.85, 0.32, 0.16), vec3(0.08, 0.07, 0.25), k);
        float cloud = sin(d.x * 3.1 + 1.0 + uTime * 0.02) * sin(d.y * 4.3 + 2.0) * sin(d.z * 3.7 - uTime * 0.015);
        vec3 nebula = mix(vec3(0.30, 0.05, 0.42), vec3(0.03, 0.34, 0.40), 0.5 + 0.5 * sin(d.x * 5.0 + d.z * 3.0));
        night += nebula * smoothstep(0.08, 0.6, cloud) * 0.5;
        vec3 col = mix(mix(night, day, uDay), dusk, (1.0 - abs(uDay * 2.0 - 1.0)) * 0.45);
        float s = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.85, 0.6) * (pow(s, 700.0) * 4.0 + pow(s, 24.0) * 0.22);
        col = mix(col, uFog * (1.0 + 0.12 * k + 0.05 * cloud), uMist);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }),
);
sky.renderOrder = -10;
sky.frustumCulled = false;
skyGroup.add(sky);

const starPositions = new Float32Array(1400 * 3);
for (let i = 0; i < 1400; i++) {
  const y = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = Math.sqrt(1 - y * y);
  starPositions.set([s * Math.cos(a) * 800, y * 800, s * Math.sin(a) * 800], i * 3);
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 2.2, sizeAttenuation: false, transparent: true, depthWrite: false }));
stars.frustumCulled = false;
skyGroup.add(stars);

const giant = new THREE.Mesh(new THREE.IcosahedronGeometry(70, 2), toonMaterial({ color: '#f2a65a' }));
giant.geometry.computeVertexNormals();
const giantRing = new THREE.Mesh(new THREE.RingGeometry(95, 140, 64), new THREE.MeshBasicMaterial({ color: '#ffe2b0', transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }));
giantRing.rotation.x = 1.25;
giant.add(giantRing);
giant.position.set(-520, 260, -380);
skyGroup.add(giant);

const meteorStreak = new THREE.Mesh(new THREE.BoxGeometry(26, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
meteorStreak.visible = false;
skyGroup.add(meteorStreak);
const streak = { t: 1, from: new THREE.Vector3(), dir: new THREE.Vector3(), next: 0 };

const CLOUDS = 18, PUFFS = 6;
const cloudMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: '#f6f8ff', transparent: true, opacity: 0.97, depthWrite: false }), CLOUDS * PUFFS);
cloudMesh.frustumCulled = false;
scene.add(cloudMesh);
const clouds = [];
for (let i = 0; i < CLOUDS; i++) {
  const y = Math.random() * 1.6 - 0.8, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - y * y), size = 1.7 + Math.random() * 0.6;
  clouds.push({
    dir: new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)), alt: 26 + Math.random() * 12, speed: 0.006 + Math.random() * 0.01,
    puffs: Array.from({ length: PUFFS }, (_, j) => {
      const along = (j - (PUFFS - 1) / 2) / ((PUFFS - 1) / 2), s = size * (2.9 - 1.5 * along * along + Math.random() * 0.5);
      return { x: along * 4.4 * size, z: (Math.random() - 0.5) * 1.6 * size, up: s * 0.35, s };
    }),
  });
}

function updateClouds(dt, now) {
  let n = 0;
  for (const c of clouds) {
    c.dir.applyAxisAngle(Y_AXIS, c.speed * dt);
    anyTangent(c.dir, tmpB);
    tmpD.crossVectors(tmpB, c.dir);
    tmpQ.setFromRotationMatrix(tmpM.makeBasis(tmpB, c.dir, tmpD));
    for (const puff of c.puffs) {
      tmpC.copy(c.dir).multiplyScalar(R + c.alt + puff.up).addScaledVector(tmpB, puff.x).addScaledVector(tmpD, puff.z);
      const breathe = 1 + Math.sin(now / 1400 + puff.x) * 0.04;
      cloudMesh.setMatrixAt(n++, tmpM.compose(tmpC, tmpQ, tmpS.set(puff.s * breathe, puff.s * 0.72, puff.s * breathe)));
    }
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
  if (streak.t >= 1) {
    meteorStreak.visible = false;
    if (now > streak.next && stars.material.opacity > 0.5) {
      streak.t = 0;
      streak.next = now + 2500 + Math.random() * 5000;
      streak.from.set(Math.random() - 0.5, Math.random() * 0.5 + 0.2, Math.random() - 0.5).normalize().multiplyScalar(600);
      streak.dir.set(Math.random() - 0.5, -0.3, Math.random() - 0.5).normalize();
    }
    return;
  }
  streak.t += dt * 1.8;
  meteorStreak.visible = true;
  meteorStreak.position.copy(streak.from).addScaledVector(streak.dir, streak.t * 320);
  meteorStreak.quaternion.setFromUnitVectors(tmpA.set(1, 0, 0), streak.dir);
  meteorStreak.material.opacity = Math.sin(Math.PI * Math.min(1, streak.t));
}

function softTexture(blobs) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  for (const [x, y, r, a] of blobs) {
    const fill = g.createRadialGradient(x, y, 0, x, y, r);
    fill.addColorStop(0, `rgba(255, 255, 255, ${a})`);
    fill.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = fill;
    g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

const wispTexture = softTexture(Array.from({ length: 9 }, () => {
  const a = Math.random() * Math.PI * 2, d = Math.random() * 24;
  return [64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 20 + Math.random() * 18, 0.3];
}));
const wind = new THREE.Vector3(0.8, 0.15, -0.6).normalize();
const wisps = Array.from({ length: lite ? 8 : 14 }, () => {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: wispTexture, transparent: true, opacity: 0, depthWrite: false }));
  sprite.visible = false;
  scene.add(sprite);
  return { sprite, dir: new THREE.Vector3(), drift: new THREE.Vector3(), speed: 0, lift: 0, size: 0, spin: 0, age: -1 };
});

function spawnWisp(w) {
  anyTangent(eye, tmpB);
  tmpD.crossVectors(eye, tmpB);
  const a = Math.random() * Math.PI * 2, d = (5 + Math.random() * 13) / R;
  w.dir.copy(eye).addScaledVector(tmpB, Math.cos(a) * d).addScaledVector(tmpD, Math.sin(a) * d).normalize();
  w.drift.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.8).add(wind);
  w.speed = 0.6 + Math.random() * 0.8;
  w.size = 9 + Math.random() * 6;
  w.lift = w.size * 0.5 + Math.random() * 1.5;
  w.spin = (Math.random() - 0.5) * 0.12;
  w.age = 0;
}

function updateWisps(dt, thick) {
  const on = thick > 0 && me.playing;
  for (const w of wisps) {
    w.sprite.visible = on;
    if (!on) {
      w.age = -1;
      continue;
    }
    if (w.age < 0 || w.dir.distanceTo(eye) * R > 20) spawnWisp(w);
    w.age += dt;
    w.dir.addScaledVector(tangentize(tmpA.copy(w.drift), w.dir), (w.speed * dt) / R).normalize();
    w.sprite.position.copy(w.dir).multiplyScalar(R + ground(w.dir) + w.lift);
    w.sprite.scale.setScalar(w.size);
    const m = w.sprite.material;
    m.rotation += w.spin * dt;
    m.color.copy(scene.fog.color).multiplyScalar(1.12);
    m.opacity = 0.55 * thick * Math.min(1, w.age / 2) * (1 - smooth(14, 20, w.dir.distanceTo(eye) * R)) * smooth(4, 10, camera.position.distanceTo(w.sprite.position));
  }
}

const moon = new MoonBoss();
scene.add(moon.group);

let world = null;
const nodeViews = [];
const liveNodes = new Set();
const avatars = new Map();
const roster = new Map();
const shots = new Map();
const critters = new Map();
const meteors = new Map();
let propMaterial = null;
let nodeGeos = null;
const ghosts = {};
const GHOST_MAX = 32;
let leaderId = 0;
const LAG_MS = 700, LAG_TOLD_MS = 10000;
let serverOffset = 0, snapAt = 0, lagToldAt = -Infinity;
const serverNow = () => performance.now() + serverOffset;

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpS = new THREE.Vector3();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3(), tmpD = new THREE.Vector3();
const tmpColor = new THREE.Color();

function hash(i) {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const ground = (v) => Math.max(world.height(v.x, v.y, v.z), sea);

function buildPlanet() {
  const geo = new THREE.IcosahedronGeometry(1, lite ? 36 : 58);
  const pos = geo.attributes.position, n = pos.count;
  const heights = new Float32Array(n), colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    tmpA.fromBufferAttribute(pos, i).normalize();
    heights[i] = world.height(tmpA.x, tmpA.y, tmpA.z);
    tmpA.multiplyScalar(R + heights[i]);
    pos.setXYZ(i, tmpA.x, tmpA.y, tmpA.z);
  }
  const col = new THREE.Color(), deep = new THREE.Color('#2b6a9c');
  for (let i = 0; i < n; i += 3) {
    tmpA.fromBufferAttribute(pos, i).add(tmpB.fromBufferAttribute(pos, i + 1)).add(tmpB.fromBufferAttribute(pos, i + 2)).normalize();
    const h = (heights[i] + heights[i + 1] + heights[i + 2]) / 3;
    col.set(BIOME_COLOR[world.biome(tmpA.x, tmpA.y, tmpA.z, h)]);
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

let ocean = null;
const STUMP_SCALE = { pine: 1, oak: 1, elder: 1.7, palm: 1 };

const ghostMaterial = toonMaterial({ vertexColors: true, transparent: true, depthWrite: false });
ghostMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float fade;\nvarying float vFade;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vFade;')
    .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a *= vFade;');
};

function buildNodes() {
  nodeGeos = buildNodeGeometries();
  propMaterial = toonMaterial({ vertexColors: true });
  const keyOf = (n) => (n.type === 'pine' && n.snowy ? 'pineSnow' : n.type);
  const counts = {};
  for (const n of world.nodes) counts[keyOf(n)] = (counts[keyOf(n)] || 0) + 1;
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
  const trees = world.nodes.filter((n) => n.type in STUMP_SCALE);
  const stumps = new THREE.InstancedMesh(nodeGeos.stump, propMaterial, trees.length);
  stumps.frustumCulled = false;
  scene.add(stumps);
  let stumpIndex = 0;
  for (const n of world.nodes) {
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

const STONY = new Set(['rock', 'crag', 'obsidian', 'core']);
const WHITE = new THREE.Color(1, 1, 1), GOLD = new THREE.Color(2.1, 1.6, 0.45);
const luckyNodes = new Set();

function writeNode(v) {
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

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const sightRay = new THREE.Ray(), sightTip = new THREE.Vector3(), sightHit = new THREE.Vector3(), sightBody = new THREE.Vector3();

function hidesView(v, from, to) {
  const len = from.distanceTo(to);
  sightRay.set(from, tmpD.copy(to).sub(from).divideScalar(len));
  sightTip.copy(v.pos).addScaledVector(v.dir, v.top);
  const gap = v.reach + 0.4;
  return sightRay.distanceSqToSegment(v.pos, sightTip, sightHit) < gap * gap && from.distanceTo(sightHit) < len
    && tmpD.copy(sightHit).sub(v.pos).dot(v.dir) < v.top;
}

function fadeOccluders(dt) {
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

function setLucky(v, lucky) {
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

function setNodeHp(v, hp, by, lucky) {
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

const FELT_MS = 600;

function feelNode(v) {
  const now = performance.now();
  v.felt = now - v.feltAt < FELT_MS ? v.felt + 1 : 1;
  v.feltAt = now;
  v.wob = 1;
  liveNodes.add(v);
  sfx.hitNode(v.node.type);
}

function updateNodes(dt) {
  for (const v of liveNodes) {
    v.wob = Math.max(0, v.wob - dt * 2.4);
    if (v.grow < v.growTo) v.grow = Math.min(v.growTo, v.grow + dt * 1.5);
    else if (v.grow > v.growTo) v.grow = Math.max(v.growTo, v.grow - dt * (v.tree ? 1.6 : 4.5));
    writeNode(v);
    if (v.wob === 0 && v.grow === v.growTo) liveNodes.delete(v);
  }
}

let placeGeos = null;
const places = { holes: [], holeGlows: [], holeRings: [], geysers: [], zones: new Map(), swirl: [], vents: [], lavaAt: 0, steamAt: 0, sprayAt: 0 };
const sprayGeo = new THREE.CylinderGeometry(0.16, 0.3, 1, 10, 1, true).translate(0, 0.5, 0);
const sprayMaterial = new THREE.MeshBasicMaterial({ color: '#a8ecff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });

const swirlMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  fog: true,
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
  vertexShader: `
    #include <fog_pars_vertex>
    varying vec2 vUv;
    void main() {
      vUv = uv;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    #include <fog_pars_fragment>
    uniform float uTime; varying vec2 vUv;
    void main() {
      vec2 q = vUv - 0.5;
      float r = length(q) * 2.0, a = atan(q.y, q.x);
      float arms = 0.5 + 0.5 * sin(a * 3.0 + r * 9.0 - uTime * 5.0);
      vec3 col = mix(vec3(0.05, 0.01, 0.16), mix(vec3(0.42, 0.16, 1.0), vec3(0.35, 0.95, 1.0), arms), smoothstep(0.08, 0.75, r) * arms);
      col += vec3(0.9, 0.8, 1.0) * smoothstep(0.86, 1.0, r) * 0.6;
      gl_FragColor = vec4(col, 1.0 - smoothstep(0.92, 1.0, r));
      #include <fog_fragment>
    }`,
});
const rechargeMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  uniforms: { uDone: { value: 0 } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform float uDone; varying vec2 vUv;
    void main() {
      vec2 q = vUv - 0.5;
      float t = fract(atan(q.x, q.y) / 6.2831853 + 1.0);
      gl_FragColor = t < uDone ? vec4(0.62, 0.95, 1.0, 0.95) : vec4(0.1, 0.05, 0.25, 0.6);
    }`,
});
const veil = document.createElement('div');
veil.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;opacity:0;transition:opacity .22s;background:radial-gradient(circle at 50% 55%, #7a3cff 0%, #1b0f3a 55%, #05020f 100%)';
document.body.appendChild(veil);

function placeOn(mesh, dir, lift, scale = 1) {
  mesh.position.copy(dir).multiplyScalar(R + world.height(dir.x, dir.y, dir.z) + lift);
  mesh.quaternion.setFromUnitVectors(Y_AXIS, dir);
  mesh.scale.setScalar(scale);
  scene.add(mesh);
  return mesh;
}

function flatDisc(dir, radius, altitude, color, opacity) {
  const mesh = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: false, side: THREE.DoubleSide }));
  mesh.position.copy(dir).multiplyScalar(altitude);
  mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
  mesh.scale.setScalar(radius);
  scene.add(mesh);
  return mesh;
}

// A patch of a sphere of radius `altitude`, so a wide level surface hugs the planet instead of lifting off at its rim.
function capMesh(dir, radius, altitude, material) {
  const rings = Math.ceil(radius / 1.5), spokes = 48, spots = [altitude * dir.x, altitude * dir.y, altitude * dir.z], faces = [];
  const u = anyTangent(dir, new THREE.Vector3()), v = new THREE.Vector3().crossVectors(dir, u);
  for (let i = 1; i <= rings; i++) {
    for (let j = 0; j < spokes; j++) {
      const a = (radius * i) / rings / R, turn = (j / spokes) * Math.PI * 2;
      tmpA.copy(dir).multiplyScalar(Math.cos(a)).addScaledVector(u, Math.sin(a) * Math.cos(turn)).addScaledVector(v, Math.sin(a) * Math.sin(turn)).multiplyScalar(altitude);
      spots.push(tmpA.x, tmpA.y, tmpA.z);
    }
  }
  for (let j = 0; j < spokes; j++) {
    const next = (j + 1) % spokes;
    faces.push(0, 1 + j, 1 + next);
    for (let i = 1; i < rings; i++) {
      const a = 1 + (i - 1) * spokes, b = a + spokes;
      faces.push(a + j, b + j, b + next, a + j, b + next, a + next);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geo.setIndex(faces);
  const mesh = new THREE.Mesh(geo, material);
  scene.add(mesh);
  return mesh;
}

const lavaMaterial = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  fog: true,
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uTones: { value: ['#ffc247', '#ff8f1f', '#f45f1a', '#a8300f', '#2a1c22', '#5a2416'].map((hex) => new THREE.Color(hex)) } }]),
  vertexShader: `
    #include <fog_pars_vertex>
    uniform float uTime;
    attribute float heat;
    attribute float seed;
    varying float vHeat;
    varying float vSeed;
    void main() {
      vHeat = heat;
      vSeed = seed;
      vec3 spot = position + normalize(position) * 0.07 * sin(uTime * 1.5 + position.x * 2.1 + position.y * 1.3 + position.z * 1.7);
      vec4 mvPosition = modelViewMatrix * vec4(spot, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    #include <fog_pars_fragment>
    uniform float uTime;
    uniform vec3 uTones[6];
    varying float vHeat;
    varying float vSeed;
    void main() {
      float glow = vHeat + 0.06 * sin(uTime * (0.2 + vSeed * 0.4) + vSeed * 40.0);
      vec3 color = glow > 0.8 ? uTones[0] : glow > 0.55 ? uTones[1] : glow > 0.32 ? uTones[2] : glow > 0.16 ? uTones[3] : uTones[4];
      if (vSeed > 0.97 && vHeat > 0.45) color = uTones[5];
      gl_FragColor = vec4(color, 1.0);
      #include <fog_fragment>
    }`,
});
const LAVA_SKIRT = 0.8, LAVA_SINK = 0.15;

// The lava as one faceted sheet, like the sea: rings over the crater lake and each foot pool, strips down each river. Every face glows by how far it sits from the banks, and the dark outer faces are what the ground cuts into.
function buildLava(L) {
  const spots = [], cool = [], faces = [], vec = (p) => new THREE.Vector3(p[0], p[1], p[2]);
  const level = (p) => R + world.height(p.x, p.y, p.z) + PLACES.volcano.dig - LAVA_SINK;
  const put = (dir, altitude, edge) => {
    spots.push(dir.x * altitude, dir.y * altitude, dir.z * altitude);
    cool.push(edge);
    return cool.length - 1;
  };
  const quad = (a, b, c, d) => faces.push(a, b, c, a, c, d);
  // A pool as a jittered triangle lattice, so its facets have no centre to radiate from.
  const sheet = (center, rim, lift) => {
    const altitude = level(center) + lift, u = anyTangent(center, new THREE.Vector3()), v = new THREE.Vector3().crossVectors(center, u), n = rim.length;
    const shore = rim.map((p) => [Math.atan2(p.dot(v), p.dot(u)), Math.hypot(p.dot(u), p.dot(v)) * R]).sort((a, b) => a[0] - b[0]);
    const reachAt = (turn) => {
      let hi = shore.findIndex(([a]) => a > turn);
      if (hi < 0) hi = 0;
      const [from, near] = shore[(hi + n - 1) % n], [to, far] = shore[hi], span = (to - from + Math.PI * 2) % (Math.PI * 2);
      return near + (far - near) * (((turn - from + Math.PI * 2) % (Math.PI * 2)) / span);
    };
    const step = 0.8, rows = Math.ceil((Math.max(...shore.map(([, reach]) => reach)) + LAVA_SKIRT) / (step * 0.866)) + 1, grid = new Map();
    const at = (i, j) => {
      const key = i * 1000 + j;
      if (!grid.has(key)) {
        const x = (i + (j & 1) * 0.5 + (hash(key) - 0.5) * 0.45) * step, y = (j + (hash(key + 77) - 0.5) * 0.45) * step * 0.866, reach = Math.hypot(x, y), bank = reachAt(Math.atan2(y, x));
        const dir = new THREE.Vector3().copy(center).addScaledVector(u, x / R).addScaledVector(v, y / R).normalize(), edge = reach <= bank ? 0.75 * (reach / bank) ** 1.5 : 0.75 + 0.25 * Math.min(1, (reach - bank) / LAVA_SKIRT);
        grid.set(key, { id: put(dir, altitude, edge), out: reach - bank, dir });
        if (edge < 0.4 && hash(key + 5) < 0.5) places.vents.push({ dir, altitude, still: true });
      }
      return grid.get(key);
    };
    const face = (a, b, c) => {
      if ((a.out + b.out + c.out) / 3 < LAVA_SKIRT * 0.85) faces.push(a.id, b.id, c.id);
    };
    for (let j = -rows; j < rows; j++) {
      for (let i = -rows; i < rows; i++) {
        const lean = j & 1;
        face(at(i, j), at(i + 1, j), at(i + lean, j + 1));
        face(lean ? at(i, j) : at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
      }
    }
  };
  sheet(places.volcano, L.lake.map(vec), 0);
  for (const river of L.rivers) {
    const path = river.map((station) => ({ dir: vec(station.p), r: station.r })), pool = path.pop(), rows = [];
    path.forEach((station, i) => {
      const side = tmpB.copy(path[Math.min(path.length - 1, i + 1)].dir).sub(path[Math.max(0, i - 1)].dir).cross(station.dir).normalize(), altitude = level(station.dir) + 0.03;
      const merge = 1 - 0.85 * Math.max(0, 1 - i / 2.5);
      rows.push([[-station.r - LAVA_SKIRT, 1], [-station.r, 0.75], [-station.r * 0.4, 0.2], [station.r * 0.4, 0.2], [station.r, 0.75], [station.r + LAVA_SKIRT, 1]].map(([off, edge]) => put(tmpA.copy(station.dir).addScaledVector(side, off / R).normalize(), altitude, edge * merge)));
      if (i % 2) places.vents.push({ dir: station.dir, altitude, still: false });
    });
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < 5; j++) quad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
    const u = anyTangent(pool.dir, new THREE.Vector3()), v = new THREE.Vector3().crossVectors(pool.dir, u);
    sheet(pool.dir, Array.from({ length: 16 }, (_, i) => new THREE.Vector3().copy(pool.dir).addScaledVector(u, (Math.cos(i * Math.PI / 8) * pool.r) / R).addScaledVector(v, (Math.sin(i * Math.PI / 8) * pool.r) / R).normalize()), 0.015);
  }
  const position = new Float32Array(faces.length * 3), heat = new Float32Array(faces.length), seed = new Float32Array(faces.length);
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [faces[f], faces[f + 1], faces[f + 2]], warm = 1 - (cool[a] + cool[b] + cool[c]) / 3, roll = hash(f + 7);
    [a, b, c].forEach((v, k) => {
      position.set(spots.slice(v * 3, v * 3 + 3), (f + k) * 3);
      heat[f + k] = warm;
      seed[f + k] = roll;
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('heat', new THREE.BufferAttribute(heat, 1));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  scene.add(new THREE.Mesh(geo, lavaMaterial));
}

const SMOKE = 14, LOBES = 3, EMBERS = 70, BUBBLES = 8, SPATTER = 28;
const smokeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.93, depthWrite: false }), SMOKE * LOBES);
const emberMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.15, 0), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), EMBERS);
const spatterMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), SPATTER);
const bubbleMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshBasicMaterial({ color: '#ffb02e' }), BUBBLES);
const SMOKE_LOW = new THREE.Color('#6a4a44'), SMOKE_MID = new THREE.Color('#4b4652'), SMOKE_HIGH = new THREE.Color('#8b8894'), EMBER_HOT = new THREE.Color('#ffd35c'), EMBER_COOL = new THREE.Color('#ff5a1f');
const embers = Array.from({ length: EMBERS }, () => ({ at: null, t: Math.random(), pace: 0.32 + Math.random() * 0.22, rise: 2.4 + Math.random() * 2.6, sway: Math.random() * 6, size: 0.6 + Math.random() * 0.8, x: 0, z: 0 }));
const bubbles = Array.from({ length: BUBBLES }, () => ({ at: null, t: Math.random(), pace: 0.35 + Math.random() * 0.35, size: 0.28 + Math.random() * 0.3 }));
const spatter = Array.from({ length: SPATTER }, () => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), up: new THREE.Vector3(), floor: 0, life: 0, max: 1 }));
let spatterIn = 1, spatterNext = 0;
for (const mesh of [smokeMesh, emberMesh, bubbleMesh, spatterMesh]) {
  mesh.frustumCulled = false;
  scene.add(mesh);
}

// The volcano's own air: a smoke column that swells as it climbs, embers drifting up off the lava, and bubbles that grow on the lake and burst.
function updateVolcano(dt, t) {
  const top = R + PLACES.volcano.floor, pick = (list) => list[Math.floor(Math.random() * list.length)];
  anyTangent(places.volcano, tmpB);
  tmpD.crossVectors(places.volcano, tmpB);
  tmpQ.identity();
  for (let i = 0; i < SMOKE; i++) {
    const k = (t * 0.085 + i / SMOKE) % 1, swell = Math.min(1, k / 0.14) * Math.min(1, (1 - k) / 0.3), wide = (0.7 + 2.6 * k) * swell;
    tmpA.copy(places.volcano).multiplyScalar(top + 2.4 + k * 18).addScaledVector(tmpB, k * k * 7 + Math.sin(i * 2.4 + k * 5) * (0.4 + k * 1.6)).addScaledVector(tmpD, Math.cos(i * 1.7 + k * 4) * (0.4 + k * 1.6));
    tmpColor.lerpColors(k < 0.25 ? SMOKE_LOW : SMOKE_MID, k < 0.25 ? SMOKE_MID : SMOKE_HIGH, k < 0.25 ? k / 0.25 : (k - 0.25) / 0.75);
    for (let lobe = 0; lobe < LOBES; lobe++) {
      const turn = i * 1.9 + lobe * 2.1 + k * 1.5, size = wide * (lobe ? 0.72 : 1);
      tmpC.copy(tmpA).addScaledVector(tmpB, lobe ? Math.cos(turn) * wide * 0.7 : 0).addScaledVector(tmpD, lobe ? Math.sin(turn) * wide * 0.7 : 0).addScaledVector(places.volcano, lobe ? (lobe - 1.5) * wide * 0.5 : 0);
      smokeMesh.setMatrixAt(i * LOBES + lobe, tmpM.compose(tmpC, tmpQ, tmpS.set(size, size * 0.86, size)));
      smokeMesh.setColorAt(i * LOBES + lobe, tmpColor);
    }
  }
  embers.forEach((e, i) => {
    e.t += dt * e.pace;
    if (e.t >= 1 || !e.at) {
      e.t %= 1;
      e.at = pick(places.vents);
      e.x = (Math.random() - 0.5) * 1.2;
      e.z = (Math.random() - 0.5) * 1.2;
    }
    const drift = Math.sin(e.sway + e.t * 7) * 0.35, size = e.size * Math.sin(Math.PI * Math.sqrt(e.t));
    tmpC.copy(e.at.dir).multiplyScalar(e.at.altitude + 0.2 + e.t * e.rise).addScaledVector(tmpB, e.x + drift).addScaledVector(tmpD, e.z + Math.cos(e.sway + e.t * 5) * 0.3);
    emberMesh.setMatrixAt(i, tmpM.compose(tmpC, tmpQ2.setFromAxisAngle(places.volcano, e.sway + e.t * 9), tmpS.setScalar(size)));
    emberMesh.setColorAt(i, tmpColor.lerpColors(EMBER_HOT, EMBER_COOL, e.t));
  });
  bubbles.forEach((b, i) => {
    b.t += dt * b.pace;
    if (b.t >= 1 || !b.at) {
      if (b.at && nearness(b.at.dir) > 0) burst(tmpC.copy(b.at.dir).multiplyScalar(b.at.altitude + 0.2), b.at.dir, Math.random() < 0.5 ? '#ffb02e' : '#ff6a1f', 5, 3.2, 0.9);
      b.t %= 1;
      b.at = pick(places.vents.filter((vent) => vent.still));
    }
    const size = b.size * (0.25 + 0.75 * b.t * b.t);
    bubbleMesh.setMatrixAt(i, tmpM.compose(tmpC.copy(b.at.dir).multiplyScalar(b.at.altitude), tmpQ.setFromUnitVectors(Y_AXIS, b.at.dir), tmpS.set(size, size * (0.5 + 0.5 * b.t), size)));
  });
  tmpQ.identity();
  spatterIn -= dt;
  if (spatterIn <= 0) {
    spatterIn = 1.2 + Math.random() * 1.8;
    const from = pick(places.vents.filter((vent) => vent.still));
    for (let n = 5 + Math.floor(Math.random() * 4); n > 0; n--) {
      const blob = spatter[spatterNext = (spatterNext + 1) % SPATTER];
      blob.up.copy(from.dir);
      blob.floor = from.altitude;
      blob.pos.copy(from.dir).multiplyScalar(from.altitude + 0.1);
      blob.vel.copy(from.dir).multiplyScalar(5 + Math.random() * 4.5).addScaledVector(tmpB, (Math.random() - 0.5) * 3.4).addScaledVector(tmpD, (Math.random() - 0.5) * 3.4);
      blob.life = blob.max = 1.6;
    }
  }
  spatter.forEach((blob, i) => {
    if (blob.life > 0) {
      blob.life -= dt;
      blob.vel.addScaledVector(blob.up, -13 * dt);
      blob.pos.addScaledVector(blob.vel, dt);
      if (blob.pos.dot(blob.up) < blob.floor) blob.life = 0;
    }
    spatterMesh.setMatrixAt(i, tmpM.compose(blob.pos, tmpQ, tmpS.setScalar(blob.life > 0 ? 0.55 + 0.75 * (blob.life / blob.max) : 0)));
    spatterMesh.setColorAt(i, tmpColor.lerpColors(EMBER_COOL, EMBER_HOT, Math.max(0, blob.life / blob.max)));
  });
  for (const mesh of [smokeMesh, emberMesh, bubbleMesh, spatterMesh]) mesh.instanceMatrix.needsUpdate = true;
  smokeMesh.instanceColor.needsUpdate = emberMesh.instanceColor.needsUpdate = spatterMesh.instanceColor.needsUpdate = true;
}

function buildPlaces() {
  const geos = placeGeos = buildPlaceGeometries(), L = world.landmarks, vec = (p) => new THREE.Vector3(p[0], p[1], p[2]);
  places.crown = vec(L.crown);
  places.volcano = vec(L.volcano);
  places.springs = vec(L.springs);
  ship.mesh = new THREE.Mesh(geos.ship, propMaterial);
  ship.mesh.visible = false;
  scene.add(ship.mesh);
  tour.mesh = saucer(false);
  tour.mesh.visible = false;
  const rocks = new THREE.InstancedMesh(geos.springRock, propMaterial, L.springRim.length);
  L.springRim.forEach((p, i) => {
    const dir = vec(p), size = 0.8 + hash(i * 7) * 0.5;
    tmpQ.setFromUnitVectors(Y_AXIS, dir).multiply(tmpQ2.setFromAxisAngle(Y_AXIS, hash(i * 13) * 6));
    rocks.setMatrixAt(i, tmpM.compose(dir.multiplyScalar(R + 0.2), tmpQ, tmpS.setScalar(size)));
    rocks.setColorAt(i, i % 3 ? WHITE : tmpColor.set('#e4dac8'));
  });
  scene.add(rocks);
  capMesh(places.springs, 8.6, R + 0.09, new THREE.MeshBasicMaterial({ color: '#5ff2d6', transparent: true, opacity: 0.86, depthWrite: false }));
  ringMark(places.springs, PLACES.springs.radius, RING_GOLD, 0.09);
  buildLava(L);
  for (const p of L.holes) {
    const dir = vec(p);
    places.holes.push(dir);
    placeOn(new THREE.Mesh(geos.portal, propMaterial), dir, 0.9);
    flatDisc(dir, 1.7, R + world.height(p[0], p[1], p[2]) + 1.25, '#1b0f3a', 1);
    const swirl = new THREE.Mesh(discGeo, swirlMaterial);
    swirl.position.copy(dir).multiplyScalar(R + world.height(p[0], p[1], p[2]) + 1.34);
    swirl.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
    swirl.scale.setScalar(1.75);
    scene.add(swirl);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.85, 2.25, 48), rechargeMaterial);
    ring.position.copy(dir).multiplyScalar(R + world.height(p[0], p[1], p[2]) + 1.4);
    ring.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
    ring.visible = false;
    scene.add(ring);
    places.holeRings.push(ring);
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.5, 16, 14, 1, true), new THREE.MeshBasicMaterial({ color: '#a26bff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    glow.position.copy(dir).multiplyScalar(R + world.height(p[0], p[1], p[2]) + 9);
    glow.quaternion.setFromUnitVectors(Y_AXIS, dir);
    scene.add(glow);
    places.holeGlows.push(glow);
  }
  for (const p of L.geysers) {
    const dir = vec(p);
    placeOn(new THREE.Mesh(geos.geyser, propMaterial), dir, -0.05);
    const spray = placeOn(new THREE.Mesh(sprayGeo, sprayMaterial), dir, 0.68);
    places.geysers.push({ dir, spray, until: 0, blast: -Infinity, h: 0 });
  }
}

// Red ring means get out, gold ring means get in. White is your own blast, which never hurts you.
const RING_RED = '#ff4a2e', RING_GOLD = '#ffd84a', RING_WIDTH = 0.6;
const ringFor = (owner) => (owner === me.id ? '#ffffff' : RING_RED);
const ringPulse = () => 0.78 + Math.sin(performance.now() / 60) * 0.22;
const markPool = [], markU = new THREE.Vector3(), markV = new THREE.Vector3(), markP = new THREE.Vector3();
const MARK = {
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  fog: true,
  vertexShader: `
    #include <fog_pars_vertex>
    attribute vec2 spot; varying vec2 vUv; varying vec2 vSpot;
    void main() {
      vUv = uv;
      vSpot = spot;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    #include <fog_pars_fragment>
    uniform vec3 uColor; uniform float uFill, uGlow, uWash; varying vec2 vUv; varying vec2 vSpot;
    void main() {
      bool rim = vUv.y < 0.999, hatch = vUv.x < uFill && fract((vSpot.x + vSpot.y) * 0.5) < 0.45;
      float a = rim ? 1.0 : hatch ? 0.9 : uWash;
      if (a == 0.0) discard;
      gl_FragColor = vec4(rim && abs(vUv.y - 0.5) > 0.3 ? vec3(0.01, 0.015, 0.04) : uColor * uGlow, a);
      #include <fog_fragment>
    }`,
};

// A shape laid over the terrain from flat `spots` around its centre: an inked rim, striped as far out as `fill`. Its uv is how far out a vertex is, and 0 on the rim or 1 inside it.
function groundMark(spots, faces, uv, color, floor = -Infinity) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(spots.length * 1.5, 3));
  geo.setAttribute('spot', new THREE.Float32BufferAttribute(spots, 2));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(faces);
  const material = markPool.pop() ?? new THREE.ShaderMaterial({ ...MARK, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color() }, uFill: { value: 0 }, uGlow: { value: 1 }, uWash: { value: 0 } }]) });
  material.uniforms.uColor.value.set(color);
  material.uniforms.uWash.value = color === RING_GOLD ? 0.2 : 0;
  const mark = { mesh: new THREE.Mesh(geo, material), floor };
  mark.mesh.frustumCulled = false;
  scene.add(mark.mesh);
  setMark(mark, 0, 1);
  return mark;
}

function placeMark(mark, dir, heading) {
  const pos = mark.mesh.geometry.attributes.position, spots = mark.mesh.geometry.attributes.spot.array;
  if (heading) tangentize(markV.copy(heading), dir);
  else anyTangent(dir, markV);
  markU.crossVectors(markV, dir);
  for (let i = 0; i < pos.count; i++) {
    const x = spots[i * 2], y = spots[i * 2 + 1], d = Math.hypot(x, y), s = d ? Math.sin(d / R) / d : 0;
    markP.copy(dir).multiplyScalar(Math.cos(d / R)).addScaledVector(markU, x * s).addScaledVector(markV, y * s);
    markP.multiplyScalar(R + Math.max(ground(markP), mark.floor) + 0.3);
    pos.setXYZ(i, markP.x, markP.y, markP.z);
  }
  pos.needsUpdate = true;
}

function setMark(mark, fill, glow) {
  mark.mesh.material.uniforms.uFill.value = fill;
  mark.mesh.material.uniforms.uGlow.value = glow;
}

function dropMark(mark) {
  scene.remove(mark.mesh);
  mark.mesh.geometry.dispose();
  markPool.push(mark.mesh.material);
}

// Holds a ring on a moving spot for as long as `on` is true.
function keepMark(mark, on, dir, radius, color) {
  if (!on) {
    if (mark) dropMark(mark);
    return null;
  }
  if (!mark) return ringMark(dir, radius, color);
  placeMark(mark, dir);
  return mark;
}

function ringMark(dir, radius, color, floor) {
  const inner = radius - RING_WIDTH, rings = Math.ceil(inner), spokes = 48, spots = [0, 0], uv = [0, 1], faces = [];
  for (let i = 1; i <= rings + 1; i++) {
    const r = i > rings ? radius : (inner * i) / rings;
    for (let j = 0; j < spokes; j++) {
      const turn = (j / spokes) * Math.PI * 2;
      spots.push(r * Math.cos(turn), r * Math.sin(turn));
      uv.push(Math.min(1, i / rings), i > rings ? 0 : 1);
    }
  }
  for (let j = 0; j < spokes; j++) {
    const next = (j + 1) % spokes;
    faces.push(0, 1 + j, 1 + next);
    for (let i = 1; i <= rings; i++) {
      const a = 1 + (i - 1) * spokes, b = a + spokes;
      faces.push(a + j, b + j, b + next, a + j, b + next, a + next);
    }
  }
  const mark = groundMark(spots, faces, uv, color, floor);
  placeMark(mark, dir);
  return mark;
}

function laneMark(half, length, color) {
  const xs = [-half, RING_WIDTH - half, half - RING_WIDTH, half], ys = [0], steps = Math.ceil(length / 1.5), spots = [], uv = [], faces = [];
  for (let i = 0; i <= steps; i++) ys.push(RING_WIDTH + ((length - 2 * RING_WIDTH) * i) / steps);
  ys.push(length);
  ys.forEach((y, i) => xs.forEach((x, j) => {
    spots.push(x, y);
    uv.push(y / length, i > 0 && i < ys.length - 1 && j > 0 && j < 3 ? 1 : 0);
    if (i < ys.length - 1 && j < 3) faces.push(i * 4 + j, i * 4 + j + 4, i * 4 + j + 5, i * 4 + j, i * 4 + j + 5, i * 4 + j + 1);
  }));
  return groundMark(spots, faces, uv, color);
}

const warnings = [];

function warnGround(dir, radius, seconds, color) {
  warnings.push({ mark: ringMark(dir, radius, color), t: 0, seconds });
}

const hill = { ring: null, dir: new THREE.Vector3() };

function startHill(p) {
  endHill();
  hill.dir.set(p[0], p[1], p[2]).normalize();
  hill.ring = ringMark(hill.dir, EVENTS.hill.radius, RING_GOLD);
}

function endHill() {
  if (!hill.ring) return;
  dropMark(hill.ring);
  hill.ring = null;
}

const FLAME_MAX = 1600;
const flameGeo = new THREE.LatheGeometry([[0, 0], [0.34, 0.1], [0.5, 0.36], [0.44, 0.66], [0.28, 1], [0.1, 1.38], [0, 1.6]].map(([x, y]) => new THREE.Vector2(x, y)), 7);
const flameMesh = (color, opacity, order) => {
  const mesh = new THREE.InstancedMesh(flameGeo, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }), FLAME_MAX);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.renderOrder = order;
  scene.add(mesh);
  return mesh;
};
const flameCore = flameMesh('#ffe36a', 1, 0);
const flameBody = flameMesh('#ff5a1f', 0.62, 1);

function addZone(z) {
  const dir = new THREE.Vector3(z.p[0], z.p[1], z.p[2]).normalize();
  const goo = z.kind === 'goo';
  const zone = { dir, r: z.r, until: z.until, start: serverNow(), goo, flames: [], mesh: flatDisc(dir, z.r, R + ground(dir) + 0.22, goo ? '#7dff4a' : '#3a1408', goo ? 0.5 : 0.55), ring: null };
  if (!goo) {
    zone.ring = ringMark(dir, z.r, RING_RED);
    const u = tmpA.set(dir.y, -dir.x, 0.3).cross(dir).normalize().clone(), v = tmpB.crossVectors(dir, u).clone();
    for (let i = Math.min(24, Math.max(5, Math.round(z.r * 1.8))); i > 0; i--) {
      const a = Math.random() * Math.PI * 2, d = z.r * Math.sqrt(Math.random()) * 0.9;
      const at = dir.clone().multiplyScalar(R).addScaledVector(u, Math.cos(a) * d).addScaledVector(v, Math.sin(a) * d).normalize();
      if (world.height(at.x, at.y, at.z) < sea) continue;
      zone.flames.push({ dir: at, alt: R + ground(at) - 0.1, size: 0.7 + Math.random() * 0.7 * (1 - d / z.r) + 0.3, phase: Math.random() * 10 });
    }
  }
  places.zones.set(z.id, zone);
}

function updateFlames(server) {
  const t = server / 1000;
  let n = 0;
  for (const z of places.zones.values()) {
    if (!z.flames.length) continue;
    const fade = Math.min(1, (server - z.start) / 300, (z.until - server) / 1500);
    if (fade <= 0) continue;
    for (const f of z.flames) {
      if (n >= FLAME_MAX) break;
      const flick = 0.8 + 0.22 * Math.sin(t * 11 + f.phase) + 0.12 * Math.sin(t * 27 + f.phase * 2.3);
      const h = f.size * fade * flick, w = f.size * fade * (0.85 + 0.15 * Math.sin(t * 7 + f.phase));
      tmpQ.setFromUnitVectors(Y_AXIS, f.dir);
      tmpQ2.setFromAxisAngle(tmpC.set(Math.cos(f.phase), 0, Math.sin(f.phase)), 0.12 * Math.sin(t * 5 + f.phase));
      tmpQ.multiply(tmpQ2);
      tmpB.copy(f.dir).multiplyScalar(f.alt);
      flameBody.setMatrixAt(n, tmpM.compose(tmpB, tmpQ, tmpS.set(w, h, w)));
      flameCore.setMatrixAt(n, tmpM.compose(tmpB, tmpQ, tmpS.set(w * 0.62, h * 0.72, w * 0.62)));
      n++;
    }
  }
  flameBody.count = flameCore.count = n;
  flameBody.instanceMatrix.needsUpdate = flameCore.instanceMatrix.needsUpdate = true;
}

function updateGeysers(now, server) {
  const dt = Math.min(0.1, (now - places.sprayAt) / 1000);
  places.sprayAt = now;
  const t = now / 1000;
  places.geysers.forEach((g, i) => {
    const blasting = now - g.blast < 700;
    const flowing = server >= g.until;
    const target = blasting ? 11 : flowing ? 2.3 + 0.35 * Math.sin(t * 9 + i) + 0.2 * Math.sin(t * 23 + i * 2) : 0;
    g.h += (target - g.h) * (1 - Math.exp(-dt * (blasting ? 30 : flowing ? 6 : 4)));
    g.spray.visible = g.h > 0.03;
    if (!g.spray.visible) return;
    const wide = (blasting ? 1.6 : 1) * (1 + 0.1 * Math.sin(t * 13 + i));
    g.spray.scale.set(wide, g.h, wide);
    if (!me.playing || eye.distanceTo(g.dir) * R > 45) return;
    const top = tmpA.copy(g.dir).multiplyScalar(R + world.height(g.dir.x, g.dir.y, g.dir.z) + 0.68 + g.h);
    if (blasting) burst(top, g.dir, Math.random() < 0.5 ? '#bff3ff' : '#ffffff', 4, 7, 0.8);
    else if (Math.random() < dt * 14) burst(top, g.dir, Math.random() < 0.6 ? '#bff3ff' : '#ffffff', 1, 2.6, 0.6);
  });
}

function eruptGeyser(g, now) {
  g.blast = now;
  burst(tmpA.copy(g.dir).multiplyScalar(R + world.height(g.dir.x, g.dir.y, g.dir.z) + 0.8), g.dir, '#bff3ff', 30, 10);
}

function updatePlaces(now) {
  const t = now / 1000;
  swirlMaterial.uniforms.uTime.value = lavaMaterial.uniforms.uTime.value = t;
  updateVolcano(Math.min(0.1, t - places.lavaAt), t);
  places.lavaAt = t;
  const recharge = me.playing ? Math.max(0, me.warpAt - now) / (PLACES.hole.cooldown * 1000) : 0;
  rechargeMaterial.uniforms.uDone.value = 1 - recharge;
  for (const ring of places.holeRings) ring.visible = recharge > 0;
  for (const glow of places.holeGlows) glow.material.opacity = recharge > 0 ? 0.06 : 0.22;
  const server = serverNow();
  updateGeysers(now, server);
  updateFlames(server);
  for (const [id, z] of places.zones) {
    if (server < z.until) {
      if (z.goo && Math.random() < 0.35) {
        tmpA.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar((z.r * 2) / R).add(z.dir).normalize();
        burst(tmpB.copy(tmpA).multiplyScalar(R + ground(tmpA) + 0.3), tmpA, Math.random() < 0.5 ? '#9dff6b' : '#4fd14a', 1, 1.4);
      } else if (z.flames.length && eye.distanceTo(z.dir) * R < 60) {
        const f = z.flames[Math.floor(Math.random() * z.flames.length)];
        const tip = tmpB.copy(f.dir).multiplyScalar(f.alt + f.size * 1.3);
        if (Math.random() < 0.6) burst(tip, f.dir, Math.random() < 0.5 ? '#ffd34a' : '#ff8a2e', 1, 3.2, 0.55);
        if (Math.random() < 0.15) burst(tip, f.dir, '#4a4048', 1, 2.2, 1.3);
      }
      continue;
    }
    scene.remove(z.mesh);
    z.mesh.material.dispose();
    if (z.ring) dropMark(z.ring);
    places.zones.delete(id);
  }
  if (now < places.steamAt) return;
  places.steamAt = now + 220;
  for (const v of luckyNodes) {
    if (Math.random() < 0.25 && eye.distanceTo(v.dir) * R < 55) burst(tmpB.copy(v.pos).addScaledVector(v.dir, 1 + Math.random() * 2), v.dir, '#ffe066', 1, 1.8, 0.8);
  }
  tmpA.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.16).add(places.springs).normalize();
  burst(tmpB.copy(tmpA).multiplyScalar(R + 0.3), tmpA, '#e8fffb', 1, 1.6);
  const hole = places.holes[Math.floor(Math.random() * 2)];
  burst(tmpB.copy(hole).multiplyScalar(R + world.height(hole.x, hole.y, hole.z) + 1.5), hole, Math.random() < 0.5 ? '#a26bff' : '#5ff2ff', 2, 3.5, 0.8);
}

const P_MAX = 420;
const particleMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.17, 0.17, 0.17), toonMaterial({}), P_MAX);
particleMesh.frustumCulled = false;
particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const particles = [];
for (let i = 0; i < P_MAX; i++) {
  particles.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, spin: 0, size: 1 });
  particleMesh.setColorAt(i, tmpColor.set('#ffffff'));
  particleMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
}
scene.add(particleMesh);
let pNext = 0;

function burst(pos, up, color, count, speed, size = 1) {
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

function drift(pos, vel, color, size) {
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

function surgeBurst(a) {
  if (!a) return;
  ringEffect(a.p, R + ground(a.p) + 0.25, 0.6, 2.6, 0.35, '#ffe9a0', false);
  play('dash', nearness(a.p) * 0.45, 1.3);
}

function updateParticles(dt) {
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

const MOTE_MAX = 160, MOTE_VIEW = 70, MOTE_LIFE = 4, KNOCKOUT_MOTE_XP = 300, XP_COLOR = '#8ff0ff', LUCKY_COLOR = '#ffd84a';
const moteMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.3), new THREE.MeshBasicMaterial(), MOTE_MAX);
moteMesh.frustumCulled = false;
moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const motes = [];
for (let i = 0; i < MOTE_MAX; i++) {
  motes.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, pop: 0, to: 0, size: 0 });
  moteMesh.setColorAt(i, tmpColor.set('#ffffff'));
  moteMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
}
scene.add(moteMesh);
let moteNext = 0, moteAt = 0, moteRun = 0;

function xpMotes(pos, up, to, xp, color = XP_COLOR) {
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

function updateMotes(dt) {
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

const LEVEL_FX = { seconds: 0.8, steps: 24, turns: 11, rise: 3.4, reach: 1.15, view: 80 };
const levelFx = [];

function levelUp(a) {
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

function updateLevelFx(dt) {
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

const syncPaused = () => sound.setPaused(document.hidden || !document.hasFocus());
for (const type of ['visibilitychange', 'blur', 'focus']) window.addEventListener(type, syncPaused);
const play = (name, volume = 1, pitch = 1) => {
  if (volume > 0.03) sound.play(name, { volume: Math.min(1, volume), pitch });
};
const SHOOT = { longshot: 'shootHeavy', skywire: 'shootHeavy', orbiter: 'shootHeavy', sprayer: 'shootSpray', hedgehog: 'shootSpray', gatling: 'shootSpray', lobber: 'shootLob', gloop: 'shootGloop', bertha: 'boulder' };
const BREAK = { pine: 'breakTree', oak: 'breakTree', elder: 'breakTree', palm: 'breakTree', boom: 'breakBush', crystal: 'breakCrystal', mega: 'breakCrystal' };
const HIT = { pine: 'hitTree', oak: 'hitTree', elder: 'hitTree', palm: 'hitTree', boom: 'hitFlesh', crystal: 'hitCrystal', mega: 'hitCrystal' };
let xpAt = 0;
const sfx = {
  fire: (v, cls) => play(SHOOT[cls] || 'shoot', v),
  breakNode: (type, v) => play(BREAK[type] || 'breakRock', v),
  hitNode: (type) => play(HIT[type] || 'hitRock', 0.5),
  xp: () => {
    const now = performance.now();
    if (now - xpAt < 400) return;
    xpAt = now;
    play('xp', 0.5);
  },
};

const AUTO_KEY = 'moonlet.auto';
const me = {
  id: 0,
  playing: false,
  dead: false,
  p: new THREE.Vector3(0, 1, 0),
  f: new THREE.Vector3(0, 0, 1),
  c: new THREE.Vector3(0, 0, 1),
  y: 0,
  vy: 0,
  air: null,
  intent: 0,
  pitch: 0.5,
  dist: 20,
  camDist: 20,
  moving: false,
  level: 1,
  hp: 100,
  maxHp: 100,
  stats: { ...BASE_STATS },
  volley: 0,
  cls: 'sprout',
  offer: null,
  evo: null,
  lastFire: 0,
  heat: 0,
  shake: 0,
  abilityAt: 0,
  dashUntil: 0,
  warpAt: 0,
  auto: localStorage.getItem(AUTO_KEY) === 'on',
  healing: false,
  ascend: false,
  charge: 0,
  slows: noSlows(),
  push: null,
  zip: null,
  landAt: 0,
  hurtAt: 0,
  flow: 0,
  glideHeld: false,
  glideSent: false,
  wet: false,
  base: 0,
  pace: 1,
  warp: 0,
  warpT: 0,
  warpTo: null,
  toldHole: false,
  toldSprings: false,
  soakAt: 0,
  swimming: false,
  diving: false,
  diveUntil: 0,
  diveAt: 0,
  pilot: false,
  toldSwim: false,
  score: 0,
};
const life = { at: 0, kills: 0, score: 0 };
const rank = { place: 0, above: 0, passed: null };
let topScore = 0;
const timed = new Map();
const eventOn = (k) => timed.has(k) && serverNow() < timed.get(k).until;
let sea = 0;

function tangentize(v, up) {
  return v.addScaledVector(up, -v.dot(up)).normalize();
}

function anyTangent(up, out) {
  out.crossVectors(up, Math.abs(up.y) < 0.9 ? Y_AXIS : tmpC.set(1, 0, 0));
  return out.normalize();
}

const nearness = (dir) => (me.playing ? clamp(1 - (eye.distanceTo(dir) * R) / 30, 0, 1) : tour.on ? 0.7 * clamp(1 - (tour.p.distanceTo(dir) * R) / 45, 0, 1) : 0);

function orient(object, up, forward) {
  tmpD.crossVectors(up, forward);
  object.quaternion.setFromRotationMatrix(tmpM.makeBasis(tmpD, up, forward));
}

function addAvatar(info) {
  const av = new Avatar({ hue: info.hue, name: info.name, tint: tmpColor.setHSL(info.hue / 360, 0.85, 0.6) });
  av.setClass(info.cls);
  av.setCrown(info.id === leaderId);
  scene.add(av.group);
  const a = { id: info.id, av, p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), tp: new THREE.Vector3(0, 1, 0), tf: new THREE.Vector3(0, 0, 1), y: 0, ty: 0, mv: 0, recoil: 0, hp: info.maxHp, dead: false, prot: false, fresh: true, size: 1, shown: 1, cls: info.cls, level: info.level };
  if (info.id === me.id) av.setNameVisible(false);
  avatars.set(info.id, a);
  return a;
}

function dropAvatar(id) {
  const a = avatars.get(id);
  if (!a) return;
  scene.remove(a.av.group);
  a.av.dispose();
  avatars.delete(id);
}

function applyRoster(list) {
  roster.clear();
  for (const info of list) roster.set(info.id, info);
  for (const id of [...avatars.keys()]) if (!roster.has(id)) dropAvatar(id);
  const rows = [...list].sort((a, b) => b.score - a.score);
  for (const info of list) {
    const a = avatars.get(info.id);
    if (!a) continue;
    a.av.setName(`${info.name} · ${info.level}`);
    a.av.setCrown(info.id === leaderId);
    a.size = info.size || sizeOf(info.level);
    a.av.setStars(info.stars || 0);
    if (info.level > a.level && !a.dead) levelUp(a);
    a.level = info.level;
    if (info.cls !== a.cls) {
      a.cls = info.cls;
      a.av.setClass(info.cls);
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.5), a.p, '#ffffff', 24, 7);
    }
  }
  const alive = rows.filter((r) => !r.dead);
  hud.setLeaderboard(alive.map((r) => ({ id: r.id, name: r.name, score: r.score, hue: r.hue, stars: r.stars || 0 })), me.id);
  topScore = rows.length ? rows[0].score : 0;
  hud.setScore(me.score, topScore);
  const place = alive.findIndex((r) => r.id === me.id), old = roster.get(rank.above);
  if (old && place >= 0 && alive.indexOf(old) > place) rank.passed = { name: old.name, place: place + 1, until: performance.now() + 2600 };
  Object.assign(rank, { place: place + 1, above: place > 0 ? alive[place - 1].id : 0 });
  if (!me.playing) hud.setStatus(fullNote || (list.length === 1 ? '1 explorer on the planet' : `${list.length} explorers on the planet`));
}

function applySnapshot(m) {
  serverOffset = Math.max(m.now - performance.now(), serverOffset - 0.25);
  snapAt = performance.now();
  for (const r of m.p) {
    const id = r[PLAYER_ROW.id];
    let a = avatars.get(id);
    if (!a) {
      const info = roster.get(id);
      if (!info) continue;
      a = addAvatar(info);
    }
    const info = roster.get(id);
    const flags = decodeFlags(PLAYER_FLAG, r[PLAYER_ROW.flags]);
    const hp = r[PLAYER_ROW.hp], dead = flags.dead, prot = flags.protected;
    a.pilot = flags.pilot;
    a.healing = flags.healing;
    const shield = flags.shield ? 1 : 0;
    a.av.setChill(flags.chilled && !dead);
    const surging = flags.surging && !dead;
    a.gliding = flags.gliding && !dead;
    a.burning = flags.burning && !dead;
    if (surging && !a.surging && id !== me.id) surgeBurst(a);
    a.surging = surging;
    if (shield !== a.shield) {
      a.shield = shield;
      a.av.setShield(shield);
    }
    const stasis = flags.stasis && info ? CLASSES[info.cls].mods.stasis : 0;
    if (stasis !== a.stasis) {
      a.stasis = stasis;
      a.av.setStasis(stasis);
      if (stasis) play('stasis', nearness(a.p));
    }
    if (id === me.id) me.pilot = a.pilot;
    a.hp = hp;
    if (prot !== a.prot) {
      a.prot = prot;
      if (!prot) a.av.setFaded(false);
      else ringEffect(a.p, R + ground(a.p) + 0.3, 3.2, 0.9, PROTECT_MS / 1000, '#8ff3ff', true);
    }
    a.dead = dead;
    a.av.group.visible = !dead && !a.pilot;
    if (id === me.id) {
      if (hp < me.hp) {
        me.hurtAt = performance.now();
        me.flow = 0;
      }
      me.hp = hp;
      me.healing = a.healing;
      continue;
    }
    const p = PLAYER_ROW.p, f = PLAYER_ROW.f;
    a.tp.set(r[p], r[p + 1], r[p + 2]).normalize();
    a.tf.set(r[f], r[f + 1], r[f + 2]);
    a.ty = r[PLAYER_ROW.y];
    a.mv = r[PLAYER_ROW.mv];
    if (a.fresh) {
      a.p.copy(a.tp);
      a.f.copy(a.tf);
      a.fresh = false;
    }
  }
  if (m.sea !== undefined && m.sea !== sea) {
    sea = m.sea;
    ocean.scale.setScalar((R + sea) / R);
  }
  applyCritters(m.c);
  applyBoss(m.b);
  applyShip(m.ship);
  applyVisitors(m.v);
}

const SHOT_MAX = 700;
const shotMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff' }), SHOT_MAX);
shotMesh.frustumCulled = false;
shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
shotMesh.setColorAt(0, tmpColor.set('#ffffff'));
shotMesh.count = 0;
scene.add(shotMesh);
const shotOutline = new THREE.InstancedMesh(shotMesh.geometry, new THREE.MeshBasicMaterial({ color: '#1a2138', side: THREE.BackSide }), SHOT_MAX);
shotOutline.frustumCulled = false;
shotOutline.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
shotOutline.count = 0;
scene.add(shotOutline);
const SHOT_RIM = 0.1;
const EMBER_SPARKS = ['#ffd34a', '#ff7a2e', '#ff3b2f'];
const LASER = '#6dff8a', MOON_ROCK = '#d3d6ec', MOON_DUST = '#bfc4e4', MOON_ROCK_LOOK = 1.3;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const RAY_MAX = 48;
const rayMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.2, 6, 18), new THREE.MeshBasicMaterial({ color: LASER }), RAY_MAX);
rayMesh.frustumCulled = false;
rayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
rayMesh.count = 0;
scene.add(rayMesh);
const ploughs = (s) => s.kind === SHOT_KIND.boulder || s.kind === SHOT_KIND.moon;

function shotColor(owner, kind, flags, out) {
  if (kind === SHOT_KIND.boss) return out.set('#ff3b2f');
  if (kind === SHOT_KIND.critter) return out.set('#b6ff5a');
  if (kind === SHOT_KIND.ember) return out.set('#ff7a2e');
  if (kind === SHOT_KIND.moon) return out.set(MOON_ROCK);
  if (kind === SHOT_KIND.ray) return out.set(LASER);
  const info = roster.get(owner);
  return out.setHSL((info ? info.hue : 50) / 360, 0.9, flags & 1 ? 0.85 : 0.62);
}

function addShot(r, confirmed) {
  const s = {
    id: r[0], owner: r[1], p0: new THREE.Vector3(r[2], r[3], r[4]), d: new THREE.Vector3(r[5], r[6], r[7]),
    sp: r[8], rg: r[9], r: r[10] * (r[13] & 1 ? 1.4 : 1), t0: r[11], kind: r[12], end: Infinity, hit: false, color: new THREE.Color(),
    strike: r[12] === SHOT_KIND.shell && (r[13] & 1) === 1 && ship.state === 3 && ship.pilot === r[1],
    lift: r[14] || 0,
    h0: r[15] || 0,
    reach: r[10], checked: 0, stop: Infinity, held: Infinity, stopAt: 0, shown: false, target: null, skip: new Set(), passed: [], blocks: null, bi: 0,
    damage: r[16], damage0: r[16], ct: -Infinity, cut: 0, shift: 0, fix: null, fixAt: 0, fixMs: 0, lag: 0, lagAt: 0, dodged: false,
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
    if (s.kind === SHOT_KIND.boss) play('sentinelZap', v * 0.5);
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

const shotPos = new THREE.Vector3(), SURE = 0.75;
const leapShare = (c) => (performance.now() - c.leapAt) / c.leapMs;

function shotAt(s, dist, out) {
  const a = dist / R;
  return out.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
}

function predictHit(s, to) {
  while (s.bi < s.blocks.length && (s.blocks[s.bi].v.hp <= 0 || s.skip.has(s.blocks[s.bi].v))) s.bi++;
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
        if (c.owner === s.owner || c.dying || s.skip.has(c) || !overlaps(alt, s.reach, base, base + def.height)) continue;
        if (shotPos.distanceTo(c.p) * R < (s.reach + def.radius) * SURE) hit = c;
      }
    }
    for (const p of avatars.values()) {
      if (p.id === s.owner || p.dead || p.prot || p.pilot || p.under || s.skip.has(p)) continue;
      if (p.y > AIR_DODGE) {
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

const DODGE_GAP_MS = 700;
let dodgeAt = 0;
function dodge(s, mine) {
  s.dodged = true;
  const now = performance.now();
  if (now - dodgeAt < DODGE_GAP_MS) return;
  dodgeAt = now;
  const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 3 * mine.size));
  hud.floater('Dodged', x, y, 'dodge');
}

const gone = (t) => (t.av ? t.dead : t.node ? t.hp <= 0 : t.p0 ? false : t.dying || critters.get(t.id) !== t);

function passTarget(s, dist) {
  if (s.target) s.skip.add(s.target);
  s.checked = Math.max(s.checked, dist);
  s.stop = Infinity;
  s.shown = false;
  s.target = null;
}

const volleys = [];
let ghostId = 0, fireSeq = 0;
const shifts = new Map();
const aimDir = new THREE.Vector3(), barrelSide = new THREE.Vector3(), barrelAt = new THREE.Vector3(), barrelDir = new THREE.Vector3(), muzzle = new THREE.Vector3();
const SHOT_LEAD = 0.9 / R;

function predictVolley(now, c, n) {
  const st = me.stats, tilt = lobTilt(), flat = Math.cos(tilt), t0 = serverNow(), v = me.volley + volleys.length + 1;
  const rg = Math.round(shotRange(st) * flat * 100) / 100;
  const sp = Math.round(st.shotSpeed * (st.lob ? ABILITY.lob.speed : flat) * (1 + ABILITY.charge.speed * c) * 100) / 100;
  const kind = st.lob ? SHOT_KIND.shell : st.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal;
  const charged = st.overcharge > 0 && v % st.overcharge === 0, h0 = Math.round(Math.max(0, me.y) * 100) / 100;
  const damage = st.damage * (charged ? ABILITY.overcharge.scale : 1) * (1 + ABILITY.charge.damage * c);
  const count = st.ring > 0 ? st.ring : 1, ids = [];
  const shoot = (origin, dir) => {
    const p0 = muzzle.copy(origin).multiplyScalar(Math.cos(SHOT_LEAD)).addScaledVector(dir, Math.sin(SHOT_LEAD)).normalize();
    const d = dir.multiplyScalar(Math.cos(SHOT_LEAD)).addScaledVector(origin, -Math.sin(SHOT_LEAD));
    ids.push(--ghostId);
    const row = [ghostId, me.id, p0.x, p0.y, p0.z, d.x, d.y, d.z, sp, rg, st.shotRadius * (1 + ABILITY.charge.size * c), t0, kind, charged || c >= 0.5 ? 1 : 0, 0, h0, damage];
    addShot(row).shift = -rtt;
  };
  for (let i = 0; i < count; i++) {
    aimDir.copy(me.c).applyAxisAngle(me.p, (i / count) * Math.PI * 2);
    barrelSide.crossVectors(me.p, aimDir);
    for (let b = 0; b < st.barrels; b++) {
      const o = ((b - (st.barrels - 1) / 2) * ABILITY.barrels.gap) / R;
      barrelAt.copy(me.p).multiplyScalar(Math.cos(o)).addScaledVector(barrelSide, Math.sin(o)).normalize();
      shoot(barrelAt, tangentize(barrelDir.copy(aimDir), barrelAt).applyAxisAngle(barrelAt, spreadOf(me.id, v, ids.length) * st.spread));
    }
  }
  if (st.rear) shoot(me.p, barrelDir.copy(me.c).negate());
  volleys.push({ ids, t0, at: now, n });
}

function dropStaleVolleys(now) {
  while (volleys.length && now - volleys[0].at > 1000) {
    for (const id of volleys.shift().ids) shots.delete(id);
  }
}

function shotImpact(s, dist, big) {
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
    play('meteorImpact', nearness(up) * 0.6);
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
  const wet = world.height(tmpB.x, tmpB.y, tmpB.z) < 0;
  tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.2);
  burst(tmpA, tmpB, wet ? '#dff4ff' : s.color, wet ? 7 : 5, wet ? 5 : 3.5, 0.9);
  if (eye.distanceTo(tmpB) * R < 24) ringEffect(tmpB, R + ground(tmpB) + 0.18, s.r * 0.6, s.r * 2.4 + 0.5, 0.3, wet ? '#ffffff' : s.color, false);
  play(wet ? 'splash' : 'splat', nearness(tmpB) * 0.5);
}

const STOP_SLACK = 150, NODE_SLACK = 1000, LATE_MAX = 600, LATE_FADE = 0.9, FIX_MS = 160, CATCH_MS = 140, CLASH_BACK = 60, CLASH_AHEAD = 100;
let rtt = 150, lateBy = 0;

const clashCells = new Map(), clashDir = new THREE.Vector3(), clashPos = new THREE.Vector3();
const lastClash = { at: -Infinity, dir: new THREE.Vector3() };
let clashFrame = 0;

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

const clashA = new THREE.Vector3(), clashB = new THREE.Vector3(), clashC = new THREE.Vector3(), clashD = new THREE.Vector3();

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

// Drawn jump height and size are exaggerated so a jump reads from straight above; the boost is small below the height where shots still hit.
const JUMP_SHOW = { lift: 1.6, grow: 0.28, at: 1.9 };
const hopOf = (y) => (y > 0 ? 1 - Math.exp(-((y / JUMP_SHOW.at) ** 2)) : 0);
const MOON_MOUTH = EVENTS.moon.radius + 1.5, MOON_DROP = 9;

function drawAlt(s, dist) {
  if (s.kind === SHOT_KIND.moon) return Math.max(shotAltitude(dist, s.rg, 0), s.r * 0.8) + MOON_MOUTH * Math.max(0, 1 - dist / MOON_DROP) ** 2;
  if (s.kind === SHOT_KIND.shell) return SHOT_ALT + (s.strike ? (1 - dist / s.rg) * EVENTS.ship.altitude : Math.sin((Math.PI * dist) / s.rg) * s.rg * ABILITY.lob.arc);
  const round = s.kind === SHOT_KIND.boulder || s.kind === SHOT_KIND.ember;
  return Math.max(shotAltitude(dist, s.rg, s.lift), round ? s.r : 0.15) + (s.h0 + JUMP_SHOW.lift * hopOf(s.h0)) * Math.max(0, 1 - dist / LAUNCH_FADE);
}

function updateShots() {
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
      if (!gone(s.target) && wall - s.stopAt + s.shift < (s.target.node ? NODE_SLACK : STOP_SLACK + lateBy)) continue;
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

const CRITTER_MAX = 96;
const sunNow = [0, 0, 0];
const critterMeshes = {};
const critterRims = {};
const critterRim = rimMaterial(0.1);

function buildCritters() {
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

const STONE_CRITTERS = new Set(['golem', 'sentinel', 'warden', 'shard', 'turret']);

function applyCritters(rows) {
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

const CHARGER_DASH = CRITTERS.charger.charge.speed * 0.6, DASH_LEAD_S = 0.3;

const HOP = { stride: 0.12, sprint: 0.6, slow: 0.4, fast: 0.3, push: 0.2, high: 0.95, low: 0.7, tilt: 0.55, look: 2.6 };
const tmpE = new THREE.Euler();

function updateCritters(dt) {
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
      const lead = (Math.min(DASH_LEAD_S, (performance.now() - c.tpAt + rtt / 2) / 1000) * CRITTERS.charger.charge.speed) / R;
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
    else if (c.key !== 'shard' && c.key !== 'golden' && (eclipse || c.p.x * sunNow[0] + c.p.y * sunNow[1] + c.p.z * sunNow[2] < -0.1)) tmpColor.setRGB(1.7, 0.7, 0.7);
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

const telegraphs = new Map();

function telegraph(c, mark, dashMs) {
  if (telegraphs.has(c.id)) dropMark(telegraphs.get(c.id).mark);
  telegraphs.set(c.id, { mark, dashMs });
}

function updateTelegraphs() {
  const now = performance.now();
  for (const [id, t] of telegraphs) {
    const c = critters.get(id), since = now - c?.warnAt;
    if (!c || c.dying || since >= c.warnMs + t.dashMs) {
      dropMark(t.mark);
      telegraphs.delete(id);
      continue;
    }
    if (since < c.warnMs) placeMark(t.mark, c.p, c.f);
    setMark(t.mark, Math.min(1, since / c.warnMs), since < c.warnMs ? ringPulse() : 1);
  }
}

const boss = { pilot: 0, state: 0, dir: new THREE.Vector3(0, 1, 0), heading: new THREE.Vector3(1, 0, 0), hp: 0, maxHp: 1, awake: 0, hiddenUntil: 0, scale: 3 };

function applyBoss(b) {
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
  else hud.setBoss(boss.pilot ? `${roster.get(boss.pilot)?.name || 'Someone'} the Moon` : 'The Moon', boss.hp, boss.maxHp);
}

function updateMoon(dt, now) {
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

let podId = 0;
const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
const ballGeo = new THREE.IcosahedronGeometry(1, 2);
const PILLAR_HEIGHT = 7;
const pillarGeo = new THREE.CylinderGeometry(0.85, 0.85, PILLAR_HEIGHT, 20, 1, true).translate(0, PILLAR_HEIGHT / 2, 0);
pillarGeo.setAttribute('color', new THREE.Float32BufferAttribute(pillarGeo.attributes.position.array.map((_, i, all) => 0.8 * (1 - all[i - (i % 3) + 1] / PILLAR_HEIGHT)), 3));
const discGeo = new THREE.CircleGeometry(1, 40);

function addMeteor(m) {
  const dir = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize();
  const base = R + ground(dir) + 0.3;
  const rock = new THREE.Mesh(m.pod ? placeGeos.pod : nodeGeos.rock, propMaterial);
  if (m.pod) rock.quaternion.setFromUnitVectors(Y_AXIS, dir);
  const radius = m.pod ? 2.5 : m.fire ? EVENTS.erupt.radius : m.big ? EVENTS.meteor.finaleRadius : EVENTS.meteor.radius;
  rock.scale.setScalar(m.pod ? 1 : m.big ? 4 : 1.2);
  scene.add(rock);
  meteors.set(m.id, { dir, base, mark: ringMark(dir, radius, RING_RED), rock, big: Boolean(m.big), pod: Boolean(m.pod), at: m.at, from: m.at - (m.pod ? 1 : m.fire ? EVENTS.erupt.warn : m.big ? EVENTS.meteor.finaleWarn : EVENTS.meteor.warn) * 1000 });
}

function updateMeteors() {
  const now = serverNow();
  for (const [id, m] of meteors) {
    const k = clamp((now - m.from) / (m.at - m.from), 0, 1);
    setMark(m.mark, k, ringPulse());
    m.rock.position.copy(m.dir).multiplyScalar(m.base + (1 - k) * (m.big ? 160 : 70));
    if (!m.pod) m.rock.rotation.set(now / 300, now / 210, 0);
    if (Math.random() < 0.5) burst(m.rock.position, m.dir, '#ff9a3d', 1, 2);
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

const rings = [];
const bolts = [];
const BOLT_KINKS = 5;
const EFFECTS = {
  ring: { geo: ringGeo, look: { side: THREE.DoubleSide } },
  flash: { geo: new THREE.IcosahedronGeometry(1, 2), look: { blending: THREE.AdditiveBlending } },
  ball: { geo: ballGeo, look: {} },
  pillar: { geo: pillarGeo, look: { blending: THREE.AdditiveBlending, vertexColors: true } },
};
const effectPool = { ring: [], flash: [], ball: [], pillar: [] };

function effect(kind, from, to, seconds, color, hold) {
  const mesh = effectPool[kind].pop() ?? new THREE.Mesh(EFFECTS[kind].geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...EFFECTS[kind].look }));
  mesh.material.color.set(color);
  mesh.material.opacity = 0.9;
  mesh.scale.setScalar(from);
  scene.add(mesh);
  rings.push({ mesh, kind, from, to, t: 0, seconds, hold });
  return mesh;
}

function ringEffect(dir, altitude, from, to, seconds, color, hold) {
  const mesh = effect('ring', from, to, seconds, color, hold);
  mesh.position.copy(dir).multiplyScalar(altitude);
  mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
}

function flashEffect(pos, from, to, seconds, color) {
  effect('flash', from, to, seconds, color, false).position.copy(pos);
}

function shellWarning(s) {
  const info = roster.get(s.owner);
  const splash = info ? CLASSES[info.cls].mods.splash || 3 : 3;
  const a = s.rg / R;
  tmpB.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
  warnGround(tmpB, splash, s.rg / s.sp, ringFor(s.owner));
}

function updateRings(dt) {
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
    b.t += dt / 0.22;
    b.mesh.material.opacity = Math.max(0, 1 - b.t) * (Math.random() < 0.3 ? 0.4 : 1);
    if (b.t < 1) continue;
    scene.remove(b.mesh);
    b.mesh.geometry.dispose();
    b.mesh.material.dispose();
    bolts.splice(i, 1);
  }
}

const BAR_MAX = 72;
const barGeo = new THREE.PlaneGeometry(1, 1);
const barBack = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: '#1a2138', transparent: true, depthWrite: false }), BAR_MAX);
const barFill = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }), BAR_MAX);
for (const mesh of [barBack, barFill]) {
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.renderOrder = 6;
  scene.add(mesh);
}
barFill.renderOrder = 7;
barFill.setColorAt(0, tmpColor.set('#ffffff'));
const hurtNodes = new Set();
const camRight = new THREE.Vector3(), camDown = new THREE.Vector3(), barDir = new THREE.Vector3();
let barCount = 0;

function drawBar(dir, altitude, frac, width, color, thick = 1) {
  if (barCount >= BAR_MAX || eye.distanceTo(dir) * R > 48) return;
  tmpC.copy(dir).multiplyScalar(altitude);
  barBack.setMatrixAt(barCount, tmpM.compose(tmpC, camera.quaternion, tmpS.set(width + 0.1 * thick, 0.24 * thick, 1)));
  tmpC.addScaledVector(camRight, -(1 - frac) * width * 0.5).addScaledVector(dir, 0.001);
  barFill.setMatrixAt(barCount, tmpM.compose(tmpC, camera.quaternion, tmpS.set(Math.max(0.02, width * frac), 0.14 * thick, 1)));
  barFill.setColorAt(barCount, tmpColor.set(color));
  barCount++;
}

function updateBars() {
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

const CRASH_WARN_S = 5;
const ship = { state: 0, dir: new THREE.Vector3(0, 1, 0), pilot: 0, fuel: 0, mesh: null, alt: 0, rayUntil: 0, rayHot: 0, rayAt: 0, pad: null, wreck: null, scorch: null };
const deathRay = new THREE.Mesh(
  new THREE.CylinderGeometry(0.7, EVENTS.ship.ray.radius, EVENTS.ship.altitude, 24, 1, true),
  new THREE.MeshBasicMaterial({ color: LASER, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
);
deathRay.visible = false;
scene.add(deathRay);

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

function applyShip(row) {
  if (!row) {
    ship.state = 0;
    return;
  }
  ship.state = row[0];
  ship.dir.set(row[1], row[2], row[3]).normalize();
  ship.pilot = row[4];
  ship.fuel = row[5];
}

function updateShip(dt, now) {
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

const TOUR = { altitude: 15, scale: 1.5, speed: 11, maxSpeed: 22, accel: 8, turn: 0.7, reach: 24, dist: 15, pitch: 0.4, entry: 2.5 };
const tour = {
  on: false, id: 0, mesh: null, sentAt: 0, blend: 0, speed: 0, steer: 0, yaw: 0, pitch: 0, dist: 0, drag: null,
  p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), view: new THREE.Vector3(0, 0, 1),
  from: new THREE.Vector3(), cam: new THREE.Vector3(), look: new THREE.Vector3(), aim: new THREE.Vector3(),
};
const visitors = new Map();
const beamGeo = new THREE.ConeGeometry(2.6, 9, 20, 1, true);
const beamMaterial = new THREE.MeshBasicMaterial({ color: '#c9b6ff', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });

function saucer(beamed) {
  const mesh = new THREE.Mesh(placeGeos.tour, propMaterial);
  if (beamed) {
    const beam = new THREE.Mesh(beamGeo, beamMaterial);
    beam.position.y = -beamGeo.parameters.height / 2;
    beam.rotation.x = Math.PI;
    mesh.add(beam);
  }
  mesh.scale.setScalar(TOUR.scale);
  scene.add(mesh);
  return mesh;
}

function placeSaucer(mesh, p, now, phase) {
  mesh.position.copy(p).multiplyScalar(R + TOUR.altitude + Math.sin(now / 420 + phase) * 0.6);
  orient(mesh, p, anyTangent(p, tmpB));
  mesh.rotateY(now / 700 + phase);
}

function applyVisitors(rows) {
  for (const v of visitors.values()) v.seen = false;
  for (const [id, x, y, z] of rows) {
    if (id === tour.id) continue;
    let v = visitors.get(id);
    if (!v) {
      v = { mesh: saucer(true), p: new THREE.Vector3(x, y, z), tp: new THREE.Vector3() };
      visitors.set(id, v);
    }
    v.tp.set(x, y, z);
    v.seen = true;
  }
  for (const [id, v] of visitors) {
    if (v.seen) continue;
    scene.remove(v.mesh);
    visitors.delete(id);
  }
}

function updateVisitors(dt, now) {
  const k = 1 - Math.exp(-8 * dt);
  for (const [id, v] of visitors) {
    v.p.lerp(v.tp, k).normalize();
    placeSaucer(v.mesh, v.p, now, id);
  }
}

function startTour() {
  if (!world || me.playing || tour.on) return;
  sound.unlock();
  tour.on = true;
  tour.blend = 0;
  tour.speed = TOUR.speed;
  tour.steer = 0;
  tour.yaw = 0;
  tour.pitch = TOUR.pitch;
  tour.dist = TOUR.dist;
  tour.from.copy(camera.position);
  tour.p.copy(camera.position).normalize();
  anyTangent(tour.p, tour.f);
  tour.view.copy(tour.f);
  hud.hideStart();
  hud.setTouring(true);
}

function leaveTour() {
  if (!tour.on) return;
  tour.on = false;
  tour.drag = null;
  send({ t: 'tour' });
  attract = Math.atan2(tour.p.z, tour.p.x);
  hud.setTouring(false);
  hud.showStart();
}

function updateTour(dt, now) {
  tour.mesh.visible = tour.on;
  if (!tour.on) return;
  const held = (...codes) => (codes.some((c) => keys.has(c)) ? 1 : 0);
  tour.steer += (held('KeyA', 'ArrowLeft') - held('KeyD', 'ArrowRight') - tour.steer) * Math.min(1, dt * 4);
  tour.speed = clamp(tour.speed + (held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown')) * TOUR.accel * dt, 0, TOUR.maxSpeed);
  const turn = tour.steer * TOUR.turn * dt;
  tmpD.crossVectors(tour.p, tour.f);
  tour.f.multiplyScalar(Math.cos(turn)).addScaledVector(tmpD, Math.sin(turn));
  tour.p.addScaledVector(tour.f, (tour.speed * dt) / R).normalize();
  tangentize(tour.f, tour.p);
  tangentize(tour.view.lerp(tour.f, 1 - Math.exp(-3 * dt)), tour.p);
  placeSaucer(tour.mesh, tour.p, now, 0);
  if (now - tour.sentAt < 100) return;
  tour.sentAt = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'tour', d: [r(tour.p.x), r(tour.p.y), r(tour.p.z)] });
}

function tourCamera(dt) {
  tour.blend = Math.min(1, tour.blend + dt / TOUR.entry);
  const ease = smooth(0, 1, tour.blend);
  tmpD.crossVectors(tour.p, tour.view);
  tour.aim.copy(tour.view).multiplyScalar(Math.cos(tour.yaw)).addScaledVector(tmpD, Math.sin(tour.yaw));
  tour.cam.copy(tour.mesh.position).addScaledVector(tour.aim, -Math.cos(tour.pitch) * tour.dist).addScaledVector(tour.p, Math.sin(tour.pitch) * tour.dist);
  tmpA.copy(tour.p).addScaledVector(tour.aim, TOUR.reach / R).normalize();
  tour.look.copy(tmpA).multiplyScalar(R);
  camera.position.lerpVectors(tour.from, tour.cam, ease);
  camera.up.lerpVectors(Y_AXIS, tour.p, ease).normalize();
  camera.lookAt(tmpA.copy(tour.look).multiplyScalar(ease));
}

const guides = {};

const compass = document.getElementById('compass');
let compassHalf = 0;
const measureCompass = () => { compassHalf = (Math.min(300, compass.parentElement.clientWidth) - 22) / 2; };
window.addEventListener('resize', measureCompass);
measureCompass();

function makeGuide(kind, color, glyph) {
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  pillar.visible = false;
  scene.add(pillar);
  const mark = document.createElement('i');
  mark.className = 'compass__mark';
  mark.textContent = glyph;
  mark.style.background = color;
  compass.appendChild(mark);
  guides[kind] = { pillar, mark };
}
makeGuide('crown', '#ffd84a', '♛');
makeGuide('boss', '#ff7a6a', '☾');
makeGuide('ship', '#fff1d0', '▲');
makeGuide('gold', '#ffe066', '★');
makeGuide('hill', '#6dff9a', '▲');
makeGuide('blackhole', '#a26bff', '◉');
makeGuide('giant', '#ff4d6d', '◆');
makeGuide('prey', '#ff5a4f', '◎');

function guide(kind, dir, show) {
  const g = guides[kind], on = show && me.playing && !me.dead;
  g.pillar.visible = show;
  g.mark.style.visibility = on ? 'visible' : 'hidden';
  if (show) {
    g.pillar.position.copy(dir).multiplyScalar(R + ground(dir) + 36);
    g.pillar.quaternion.setFromUnitVectors(Y_AXIS, dir);
  }
  if (!on) return;
  tmpA.copy(dir).sub(me.p);
  const near = tmpA.length() * R < 9;
  tangentize(tmpA, me.p);
  tmpB.crossVectors(me.c, me.p);
  const angle = near ? 0 : Math.atan2(tmpA.dot(tmpB), tmpA.dot(me.c));
  g.mark.style.transform = `translateX(${(clamp(angle / 2.4, -1, 1) * compassHalf).toFixed(1)}px) scale(${near ? 1.25 : 1})`;
  g.mark.style.opacity = Math.abs(angle) > 2.4 ? 0.5 : 1;
}

const beam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
  new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
);
beam.visible = false;
scene.add(beam);

const holeDisk = new THREE.ShaderMaterial({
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
const MOTES = 220;
const MOTE_COLORS = ['#a26bff', '#ff9a3d', '#ffe2b0', '#7a3cff'];
const hole = { dir: new THREE.Vector3(), group: null, disk: null, rim: null, floor: null, edge: null, motes: null, seeds: [] };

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

function startBlackhole(p) {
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

function endBlackhole() {
  if (!hole.group) return;
  tmpB.copy(hole.dir);
  burst(hole.group.position, tmpB, '#ffffff', 40, 14, 1.8);
  burst(hole.group.position, tmpB, '#a26bff', 50, 10, 1.6);
  ringEffect(hole.dir, R + ground(hole.dir) + 0.3, 1, 18, 0.6, '#ffc27a', false);
  play('warpOut', Math.max(0.4, nearness(hole.dir)));
  me.shake = Math.max(me.shake, nearness(hole.dir) * 3);
}

function holeStrength() {
  const cfg = EVENTS.blackhole, left = (timed.get('blackhole').until - serverNow()) / 1000;
  return clamp(Math.min(cfg.duration - left, left) / cfg.grow, 0, 1);
}

function updateBlackhole(dt, now) {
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

const giantMark = { id: 0 };

function updateGiant() {
  const a = giantMark.id && eventOn('giant') ? avatars.get(giantMark.id) : null;
  const show = Boolean(a && !a.dead && !a.pilot);
  guide('giant', show ? a.p : me.p, show && a.id !== me.id);
}

const AIM_SEGMENTS = 22;
const aimGeo = new THREE.BufferGeometry();
aimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((AIM_SEGMENTS + 1) * 6), 3));
const aimIndex = [];
for (let i = 0; i < AIM_SEGMENTS; i++) aimIndex.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
aimGeo.setIndex(aimIndex);
const aimLine = new THREE.Mesh(aimGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }));
aimLine.frustumCulled = false;
aimLine.visible = false;
scene.add(aimLine);

const landing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
landing.visible = false;
scene.add(landing);

const laserReach = () => EVENTS.ship.laser.range + (EVENTS.ship.laser.near - EVENTS.ship.laser.range) * clamp((me.pitch - 0.3) / 0.8, 0, 1);
const lobTilt = () => (moonPilot() ? 0 : me.pilot ? Math.acos(laserReach() / EVENTS.ship.laser.range) : me.stats.lob === 1 ? clamp((me.pitch - 0.25) * 1.5, 0, MAX_ELEVATION) : 0);

function updateAim() {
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

function screenPoint(v) {
  tmpB.copy(v).project(camera);
  return [(tmpB.x * 0.5 + 0.5) * window.innerWidth, (-tmpB.y * 0.5 + 0.5) * window.innerHeight];
}

const hitFrom = { dir: new THREE.Vector3(), until: 0 };

function markAttacker(by) {
  const attacker = by > 0 ? avatars.get(by) : null;
  if (attacker) {
    hitFrom.dir.copy(attacker.p);
  } else if (by === -1) {
    let best = Infinity;
    for (const c of critters.values()) {
      const d = me.p.distanceToSquared(c.p);
      if (!c.owner && d < best) {
        best = d;
        hitFrom.dir.copy(c.p);
      }
    }
    if (best === Infinity) return;
  } else {
    return;
  }
  hitFrom.until = performance.now() + 1300;
}

function updateHitMarker(now) {
  if (now > hitFrom.until || !me.playing || me.dead) {
    hud.setPointer('swarm', 0, 0, 0, false);
    return;
  }
  tmpA.copy(hitFrom.dir).sub(me.p);
  tangentize(tmpA, me.p);
  tmpB.crossVectors(me.c, me.p);
  const angle = Math.atan2(tmpA.dot(tmpB), tmpA.dot(me.c));
  hud.setPointer('swarm', window.innerWidth / 2 + Math.sin(angle) * 120, window.innerHeight / 2 - Math.cos(angle) * 120, (angle * 180) / Math.PI, true);
}

function countCards(ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  return counts;
}

const perksOf = (counts) => [...counts].map(([id, count]) => ({ id, name: CARD_BY_ID[id].name, rarity: CARD_BY_ID[id].rarity, count }));

function applyMe(m) {
  if (m.evo && !me.evo) play('evolveOffer');
  else if (m.offer && !me.offer) play('cardOffer', 0.7);
  Object.assign(me, { level: m.level, hp: m.hp, maxHp: m.maxHp, stats: m.stats, offer: m.offer, evo: m.evo, cls: m.cls, ascend: Boolean(m.ascend), score: m.score });
  life.score = Math.max(life.score, m.score);
  hud.setHealth(m.hp, m.maxHp);
  hud.setStand(m.stand);
  hud.setLevel(m.level, m.xp, m.need, CLASSES[m.cls].name);
  hud.setScore(m.score, topScore);
  hud.setRookie(coach.rookie(m.level));
  const counts = countCards(m.cards);
  hud.setBuild(perksOf(counts));
  if (m.evo) hud.showCards(m.evo.map((id) => ({ id, name: CLASSES[id].name, desc: CLASSES[id].desc, cls: true })), m.picks);
  else if (m.offer) hud.showCards(m.offer.map((id) => ({ id, name: CARD_BY_ID[id].name, desc: cardText(id, counts.get(id) || 0), rarity: CARD_BY_ID[id].rarity })), m.picks);
  else hud.hideCards();
}

function pick(i) {
  const open = me.evo || me.offer;
  if (!me.playing || !open || i >= open.length || !hud.cardsReady()) return;
  send({ t: 'pick', i });
  play(me.evo ? 'evolve' : 'cardPick');
}

const HELD = new Set(['potato', 'giant', 'bounty']);

function setTimed(k, name, until) {
  timed.set(k, { name, until });
}

const handlers = {
  hello(m) {
    serverOffset = m.now - performance.now();
    tour.id = m.visitor;
    if (m.room) configureWorld(m.room.settings);
    lobby.setRoom(m.room);
    world = makeWorld(m.seed);
    buildPlanet();
    buildNodes();
    buildCritters();
    for (const [id, hp, lucky, ago] of m.nodes) {
      const v = nodeViews[id];
      v.hp = hp;
      v.hurtAt = performance.now() - ago;
      if (hp > 0 && hp < v.type.hp) hurtNodes.add(v);
      if (lucky) setLucky(v, true);
      if (hp <= 0) {
        v.grow = v.growTo = 0;
        writeNode(v);
      }
    }
    applyRoster(m.roster);
    for (const r of m.shots) addShot(r);
    applyCritters(m.critters);
    applyBoss(m.boss);
    for (const z of m.zones) addZone(z);
    m.geysers.forEach((until, i) => { places.geysers[i].until = until; });
    for (const rock of m.rocks) addMeteor(rock);
    for (const f of m.flights) setTimed(f.k, f.name, f.until);
    if (m.ev && !(HELD.has(m.ev.k) && !m.ev.id)) {
      setTimed(m.ev.k, m.ev.name, m.ev.until);
      if (m.ev.k === 'blackhole') startBlackhole(m.ev.p);
      if (m.ev.k === 'hill') startHill(m.ev.p);
      if (m.ev.k === 'giant') giantMark.id = m.ev.id;
      if (m.ev.k === 'potato') handlers.potato({ t: 'potato', id: m.ev.id, name: m.ev.name });
    }
    const auto = params.get('name');
    if (auto) send({ t: 'join', name: auto });
  },
  you(m) {
    me.id = m.id;
    me.volley = 0;
    me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
    anyTangent(me.p, me.f);
    me.c.copy(me.f);
    me.playing = true;
    me.dead = false;
    Object.assign(life, { at: performance.now(), kills: 0, score: 0 });
    hud.hideStart();
    hud.setPlaying(true);
    play('joinGame');
    coach.begin();
    capturePointer();
    const info = roster.get(me.id);
    if (info && !avatars.has(me.id)) addAvatar(info);
  },
  closing(m) {
    hud.toast(`This private game closes in ${Math.round(m.s / 60)} min`);
  },
  full(m) {
    fullNote = `${roomCode ? 'This private game' : 'The planet'} is full (${m.max} players). Take a tour while a spot opens.`;
    hud.setStatus(fullNote);
  },
  me: applyMe,
  s: applySnapshot,
  roster: (m) => applyRoster(m.r),
  sh(m) {
    const own = m.n !== undefined && m.s[0][1] === me.id, at = own ? volleys.findIndex((v) => v.n === m.n) : -1;
    const volley = volleys[at], ghosts = volley ? volley.ids.map((id) => shots.get(id)) : [], bounced = m.from !== undefined;
    if (own) me.volley = m.v;
    if (volley) rtt += (performance.now() - volley.at - rtt) * 0.2;
    for (const v of volleys.splice(0, at + 1)) for (const id of v.ids) shots.delete(id);
    const now = serverNow();
    const skipped = m.skip && (m.skip[0] === 'p' ? avatars.get(m.skip[1]) : m.skip[0] === 'c' ? critters.get(m.skip[1]) : nodeViews[m.skip[1]]);
    m.s.forEach((r, k) => {
      const shift = volley ? volley.t0 - r[11] : bounced ? shifts.get(m.from) || 0 : 0, g = ghosts[k];
      r[11] += shift;
      const s = addShot(r, Boolean(volley));
      if (skipped) s.skip.add(skipped);
      s.shift = shift;
      if (shift) shifts.set(s.id, shift);
      if (shifts.size > 512) shifts.delete(shifts.keys().next().value);
      const dist = Math.min(s.rg, (s.sp * (now - s.t0)) / 1000);
      if (g) {
        Object.assign(s, { checked: g.checked, stop: g.stop, held: g.held, stopAt: g.stopAt, shown: g.shown, target: g.target, skip: g.skip, passed: g.passed, ct: g.ct });
        s.damage -= g.damage0 - g.damage;
        if (dist > 0) {
          s.fix = shotAt(g, dist, new THREE.Vector3()).sub(shotAt(s, dist, tmpA));
          s.fixAt = performance.now();
          s.fixMs = FIX_MS;
        }
      } else if (bounced && dist > 0) {
        s.lag = dist;
        s.lagAt = performance.now();
      }
    });
  },
  sx(m) {
    const s = shots.get(m.id), by = m.by !== undefined && shots.get(m.by);
    if (by) by.damage = m.left;
    if (!s) return;
    s.end = m.dist;
    s.hit = m.hit;
    if (Math.abs(m.dist - s.held) < 2) lateBy = Math.max(lateBy * LATE_FADE, Math.min(LATE_MAX, performance.now() - s.stopAt + s.shift));
    if (s.shown && Math.abs(m.dist - s.stop) < 2) shots.delete(s.id);
  },
  sp(m) {
    const s = shots.get(m.id);
    if (!s) return;
    s.passed.push(m.dist);
    if (Math.abs(m.dist - s.stop) < 2) passTarget(s, m.dist);
    else if (s.checked >= m.dist) shotImpact(s, m.dist, false);
  },
  n(m) {
    setNodeHp(nodeViews[m.id], m.hp, m.by, m.l);
  },
  hurt(m) {
    const a = avatars.get(m.id);
    if (a) {
      a.av.flash();
      const chest = tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size);
      burst(chest, a.p, '#ff3b3b', Math.min(18, 5 + Math.round(m.n / 5)), 6, 1.1);
      burst(chest, a.p, '#ffffff', 4, 8, 0.7);
      if (m.by !== me.id && (m.id === me.id || eye.distanceTo(a.p) * R < 40)) {
        const [x, y] = screenPoint(tmpB.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
        if (tmpB.z < 1) hud.floater(`-${m.n}`, x + (Math.random() - 0.5) * 24, y, 'hurt');
      }
    }
    if (m.id === me.id) {
      hud.flashHurt();
      play('hurt');
      me.shake = Math.max(me.shake, 1);
      me.hurtAt = performance.now();
      me.hp = m.hp;
      me.healing = false;
      hud.setHealth(me.hp, me.maxHp);
      if (m.by !== me.id) markAttacker(m.by);
    } else if (m.by === me.id && a) {
      const [x, y] = screenPoint(tmpA.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
      if (tmpB.z < 1) hud.floater(String(m.n), x + (Math.random() - 0.5) * 24, y, m.c ? 'crit' : 'hit');
      play(m.c ? 'crit' : 'hitmarker');
    } else if (a) {
      play('hitFlesh', nearness(a.p) * 0.45);
    }
  },
  xp(m) {
    const mine = avatars.get(me.id);
    if (!mine) return;
    const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 3));
    if (m.k === 'kill') {
      life.kills++;
      hud.floater(`+${m.n}`, x, y - 30, 'crit');
      hud.knockout(m.name ? `Knocked out ${m.name}` : 'Knockout', m.n);
      play('levelUp', 0.8);
      return;
    }
    if (m.k === 'assist') {
      hud.floater(`+${m.n} assist`, x + (Math.random() - 0.5) * 40, y - 20, 'xp');
      sfx.xp();
      return;
    }
    hud.floater(`+${m.n}`, x + (Math.random() - 0.5) * 60, y, 'xp');
    if (m.k !== 'node' && m.k !== 'critter') sfx.xp();
  },
  dead(m) {
    const a = avatars.get(m.id), info = roster.get(m.id);
    if (a) {
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#ff3b3b', 10, 5);
      if (m.by > 0 && m.by !== m.id) xpMotes(tmpA, a.p, m.by, KNOCKOUT_MOTE_XP);
      a.dead = true;
      a.dieAt = performance.now();
      a.av.flash();
    }
    if (info) hud.killFeed(m.by === m.id ? `${info.name} was caught by their own shot` : `${m.byName} knocked out ${info.name}`);
    if (info && m.id !== me.id && m.by !== me.id) hud.knockout(m.by === m.id ? `${info.name} knocked themselves out` : `${m.byName} knocked out ${info.name}`);
    if (m.id === me.id) {
      me.dead = true;
      resetMotion();
      play('knockedOut');
      hud.hideCards();
      hud.clearPrompt();
      hud.setTag(null);
      document.exitPointerLock();
      const killer = m.cards && roster.get(m.by);
      hud.showDeath({
        byName: m.byName, seconds: RESPAWN_MS / 1000, tip: coach.tip({ touch: touch.on, auto: me.auto }),
        back: Math.min(me.level, Math.max(1, Math.floor(me.level * DEATH_LEVEL_KEEP) + me.stats.keep)),
        score: life.score, level: me.level, cls: CLASSES[me.cls].name, alive: Math.round((performance.now() - life.at) / 1000), kills: life.kills,
        killer: killer && { cls: CLASSES[killer.cls].name, level: killer.level, cards: perksOf(countCards(m.cards)).sort((x, y) => y.rarity - x.rarity) },
      });
      startKillcam(m.by, m.byName);
    }
  },
  spawn(m) {
    if (m.id === me.id) {
      resetMotion();
      stopKillcam();
      me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
      tangentize(me.f, me.p);
      tangentize(me.c, me.p);
      me.dead = false;
      Object.assign(life, { at: performance.now(), kills: 0, score: me.score });
      takeOff(0, GRAVITY, performance.now(), 7);
      hud.hideDeath();
      play('respawn');
      coach.begin();
      const mine = avatars.get(me.id);
      if (mine) Object.assign(mine, { dieAt: 0, dropping: true });
      capturePointer();
      return;
    }
    const a = avatars.get(m.id);
    if (a) Object.assign(a, { fresh: true, dieAt: 0, dropping: true });
  },
  cx(m) {
    const c = critters.get(m.id);
    if (!c) return;
    if (m.by) {
      burst(tmpA.copy(c.p).multiplyScalar(R + ground(c.p) + 0.8), c.p, m.by < 0 ? '#a26bff' : CRITTER_COLOR[c.key], c.key === 'golem' ? 26 : 12, 6, c.key === 'golem' ? 1.6 : 1);
      if (m.by > 0) xpMotes(tmpA, c.p, m.by, CRITTERS[c.key].xp);
      play(c.key === 'blob' ? 'blobSquish' : 'critterDie', nearness(c.p));
      c.dying = 0.01;
      return;
    }
    critters.delete(m.id);
  },
  met: addMeteor,
  zone: addZone,
  reign(m) {
    if ((m.id || 0) !== leaderId) {
      avatars.get(leaderId)?.av.setCrown(false);
      leaderId = m.id || 0;
      avatars.get(leaderId)?.av.setCrown(true);
    }
    if (!m.id) {
      Object.assign(reign, { id: 0, stage: 0, mine: false, resting: false });
      hud.setReign(null);
      return;
    }
    const mine = m.id === me.id, fresh = m.id !== reign.id;
    if (mine && (fresh || m.stage > reign.stage)) {
      banner('Your reign', [`Fill ${REIGN.stages} stars to become the Moon`, 'Hunters are coming for you', 'Meteors are aimed at you', 'Sentinels are dropping on you', 'The moon is awake. Press G to become it.'][m.stage], 'reign');
      if (m.stage > 0) play('bountyStart');
    } else if (!mine && me.playing && (fresh || m.stage > reign.stage)) {
      hud.killFeed(fresh ? `${m.name} took the crown` : `${m.name}'s reign reached stage ${m.stage}`);
    }
    Object.assign(reign, { id: m.id, stage: m.stage, mine, resting: m.moonIn > 0 && m.into >= m.step });
    hud.setReign({ name: m.name, stage: m.stage, into: m.into, step: m.step, moonIn: m.moonIn, mine });
  },
  geyser(m) {
    const g = places.geysers[m.i];
    g.until = m.until;
    if (m.by === me.id) return;
    eruptGeyser(g, performance.now());
    play('geyser', nearness(g.dir));
  },
  pod(m) {
    addMeteor({ id: `pod${podId++}`, p: m.p, at: m.at, pod: 1 });
  },
  warn(m) {
    const c = critters.get(m.id);
    if (!c) return;
    c.warnAt = performance.now();
    c.warnMs = m.ms;
    if (c.key === 'popper') telegraph(c, ringMark(c.p, CRITTERS.popper.fuse.radius + PLAYER_RADIUS, ringFor(c.owner)), 0);
    if (c.key === 'charger') telegraph(c, laneMark(CRITTERS.charger.radius + PLAYER_RADIUS, CRITTERS.charger.charge.speed * CRITTERS.charger.charge.seconds, ringFor(c.owner)), CRITTERS.charger.charge.seconds * 1000);
    play(c.key === 'popper' ? 'sentinelZap' : 'stomp', nearness(c.p) * 0.6);
  },
  zap(m) {
    const pts = m.p.map((p) => tmpB.set(p[0], p[1], p[2]).normalize().clone());
    const line = [];
    for (let i = 0; i < pts.length; i++) {
      const at = (dir) => dir.clone().multiplyScalar(R + ground(dir) + 1);
      line.push(at(pts[i]));
      if (i === pts.length - 1) break;
      for (let j = 1; j < BOLT_KINKS; j++) {
        const dir = pts[i].clone().lerp(pts[i + 1], j / BOLT_KINKS).normalize();
        line.push(at(dir).add(tmpC.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.9)));
      }
    }
    const bolt = new THREE.Line(new THREE.BufferGeometry().setFromPoints(line), new THREE.LineBasicMaterial({ color: '#fff7b0', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(bolt);
    bolts.push({ mesh: bolt, t: 0 });
    for (const dir of pts.slice(1)) {
      flashEffect(tmpA.copy(dir).multiplyScalar(R + ground(dir) + 1), 0.3, 1.2, 0.18, '#fff3a0');
      burst(tmpA, dir, '#fff7b0', 5, 6, 0.6);
    }
    play('sentinelZap', nearness(pts[0]) * (m.by === me.id ? 0.5 : 0.3), 1.6);
  },
  stand(m) {
    const a = avatars.get(m.id);
    if (!a) return;
    const at = tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.2 * a.size);
    flashEffect(at, 0.5, 3.2 * a.size, 0.4, '#ffd84a');
    ringEffect(a.p, R + ground(a.p) + 0.3, 0.6, 5, 0.6, '#ffd84a', false);
    ringEffect(a.p, R + ground(a.p) + 0.25, 0.4, 3.4, 0.8, '#ffffff', false);
    burst(at, a.p, '#ffd84a', 26, 8, 1.2);
    burst(at, a.p, '#ffffff', 10, 6, 0.8);
    a.av.cheer();
    play('respawn', nearness(a.p), 1.2);
    const [x, y] = screenPoint(tmpB.copy(a.av.group.position).addScaledVector(a.p, 3 * a.size));
    if (tmpB.z < 1) hud.floater('Last Stand!', x, y, 'stand');
    if (m.id === me.id) {
      me.shake = Math.max(me.shake, 1.2);
      hud.flashStand();
    }
  },
  leap(m) {
    const c = critters.get(m.id);
    if (!c) return;
    c.leapAt = performance.now();
    c.leapMs = m.ms;
    c.warnMs = 0;
  },
  slam(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.8, m.r, 0.45, '#ffb0a0', false);
    ringEffect(tmpB, R + ground(tmpB) + 0.3, 0.4, m.r * 0.75, 0.6, '#d9c9a0', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#8d939c', 22, 8, 1.5);
    const v = nearness(tmpB);
    play('stomp', v);
    me.shake = Math.max(me.shake, v * 2.4);
  },
  pop(m) {
    const dir = tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    if (m.big) {
      potatoBlast(dir.clone(), m.r);
      return;
    }
    const at = tmpA.copy(dir).multiplyScalar(R + ground(dir) + 0.6);
    burst(at, dir, '#ff6a2b', 26, 9, 1.3);
    burst(at, dir, '#ffd34a', 14, 6, 1);
    burst(at, dir, '#3b3446', 10, 5, 1.1);
    play('splat', nearness(dir));
  },
  slow(m) {
    me.slows[m.k] = performance.now() + m.ms;
  },
  sw(m) {
    const s = shots.get(m.id);
    if (!s) return;
    const travelled = (s.sp * (m.at - s.t0 + s.shift)) / 1000, now = serverNow(), was = shotAt(s, Math.min(s.rg, (s.sp * (now - s.t0)) / 1000), new THREE.Vector3());
    s.slowed = m.sp < s.sp || (s.slowed && m.sp === s.sp);
    s.sp = m.sp;
    s.t0 = m.at - (travelled / m.sp) * 1000 + s.shift;
    if (s.shift) {
      s.fix = was.sub(shotAt(s, Math.min(s.rg, (s.sp * (now - s.t0)) / 1000), tmpA));
      s.fixAt = performance.now();
      s.fixMs = Math.max(FIX_MS, ((s.fix.length() * R) / s.sp) * 1000);
    }
    s.color.copy(s.tint);
    if (s.slowed) s.color.lerp(SLOWED_SHOT, 0.6);
  },
  zip(m) {
    const a = avatars.get(m.id);
    if (!a || m.id === me.id) return;
    setZip(m.id, new THREE.Vector3(m.to[0], m.to[1], m.to[2]), performance.now(), m.ms);
    play('grapple', nearness(a.p));
  },
  push(m) {
    me.push = { d: new THREE.Vector3(m.d[0], m.d[1], m.d[2]), left: m.n };
  },
  boom(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.8);
    burst(tmpA, tmpB, '#ff7a2e', 44, 12, 2);
    burst(tmpA, tmpB, '#ffe066', 24, 8, 1.4);
    burst(tmpA, tmpB, '#57505c', 14, 6, 1.8);
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.8, m.r, 0.4, '#ff7a2e', false);
    const v = nearness(tmpB);
    play('boomPod', v);
    me.shake = Math.max(me.shake, v * 2.6);
  },
  stomp(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.6, m.r, 0.4, '#fff2a8', false);
    ringEffect(tmpB, R + ground(tmpB) + 0.3, 0.3, m.r * 0.7, 0.55, '#ffffff', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#d9c9a0', 18, 7);
    const v = nearness(tmpB);
    play('stompCrash', v);
    me.shake = Math.max(me.shake, v * 1.6);
  },
  thud(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 1, 9, 0.6, '#ffb0a0', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#c9b784', 26, 8, 1.6);
    const v = nearness(tmpB);
    play('stomp', v);
    me.shake = Math.max(me.shake, v * 3);
  },
  act(m) {
    me.abilityAt = performance.now() + m.cd * 1000;
  },
  air(m) {
    const now = performance.now();
    Object.assign(me, { pounding: false, landAt: now });
    if (m.dive) {
      Object.assign(me, { diving: true, diveStart: now - (SWIM.diveTime * 1000 - m.dive), diveUntil: now + m.dive, air: null });
      return;
    }
    if (me.diving) Object.assign(me, { diving: false, diveAt: now + SWIM.diveCooldown * 1000 });
    if (m.a) takeOff(m.a[1], m.a[2], now, m.a[0]);
    else Object.assign(me, { air: null, y: 0, vy: 0 });
  },
  pos(m) {
    if (me.warp || me.dead) return;
    me.zip = null;
    me.push = null;
    me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
    tangentize(me.f, me.p);
    tangentize(me.c, me.p);
  },
  potato(m) {
    potato.id = m.id;
    if (timed.has('potato') && m.name) timed.get('potato').name = m.name;
    if (!m.id) return;
    const holder = avatars.get(m.id);
    if (holder) {
      const thrower = m.from && avatars.get(m.from);
      potato.drop = !thrower;
      if (thrower) potato.start.copy(thrower.av.group.position).addScaledVector(thrower.p, 3.2 * thrower.size);
      else potato.start.copy(holder.av.group.position).addScaledVector(holder.p, 18);
      potato.tossAt = performance.now();
      potato.caught = false;
      play('potatoToss', m.id === me.id || m.from === me.id ? 0.9 : nearness(holder.p));
    }
    if (m.id === me.id) banner('You have the hot potato', 'Hit someone to pass it', 'swarm');
    else if (m.from === me.id) hud.toast(`Passed the hot potato to ${m.name}`);
    else if (!m.from) banner(`${m.name} has the hot potato`, 'Stay out of the red ring', 'swarm');
  },
  popcorn(m) {
    const dir = tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    const at = tmpA.copy(dir).multiplyScalar(R + ground(dir) + 0.8);
    burst(at, dir, '#fff6d5', 12, 6, 0.9);
    burst(at, dir, '#ffd34a', 8, 5, 0.8);
    ringEffect(dir, R + ground(dir) + 0.3, 0.3, m.r, 0.3, '#ffe08a', false);
    play('splat', nearness(dir) * 0.5);
  },
  swap(m) {
    const a = avatars.get(m.id);
    if (a) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#a26bff', 18, 6);
    if (m.id === me.id && !me.dead) {
      Object.assign(me, { zip: null, warp: 1, warpT: 0, warpTo: new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize() });
      play('warpIn');
    } else if (a) {
      a.fresh = true;
      ringEffect(tmpB.set(m.p[0], m.p[1], m.p[2]).normalize(), R + ground(tmpB) + 0.4, 0.4, 3.5, 0.5, '#a26bff', false);
    }
  },
  warp(m) {
    const a = avatars.get(m.id);
    if (a) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#a26bff', 18, 6);
    if (m.id === me.id) {
      me.warpTo = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize();
    } else if (a) {
      a.fresh = true;
      tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
      ringEffect(tmpB, R + ground(tmpB) + 0.4, 0.4, 3.5, 0.5, '#a26bff', false);
    }
  },
  ev(m) {
    const until = serverNow() + (m.dur || 0) * 1000;
    if (m.k === 'swarm') {
      setTimed('swarm', '', until);
      banner('Swarm', 'Critters are hunting everyone', 'swarm');
      play('swarmStart');
    } else if (m.k === 'gravity') {
      setTimed('gravity', '', until);
      banner('Low gravity', 'Jumps go much higher', 'gravity');
      play('gravityStart');
    } else if (m.k === 'shuffle') {
      setTimed('shuffle', '', until);
      banner('Shuffle', `Everyone swaps places in ${EVENTS.shuffle.delay} seconds`, 'swarm');
      play('warpIn');
    } else if (m.k === 'fog') {
      setTimed('fog', '', until);
      banner('Thick fog', 'You can barely see', 'eclipse');
      play('eclipseStart');
    } else if (m.k === 'potato' && m.id) {
      setTimed('potato', m.name, until);
      play('bountyStart');
    } else if (m.k === 'blackhole') {
      setTimed('blackhole', '', until);
      startBlackhole(m.p);
      banner('Black hole', 'Run from the pull', 'blackhole');
      play('moonWake');
    } else if (m.k === 'giant' && m.id) {
      setTimed('giant', m.name, until);
      giantMark.id = m.id;
      if (m.id === me.id) banner('You are the giant', `Survive ${EVENTS.giant.duration} seconds`, 'giant');
      else banner(`${m.name} is a giant`, 'Bring them down for a big prize', 'giant');
      play('bountyStart');
    } else if (m.k === 'giantdown') {
      giantMark.id = 0;
      banner('The giant fell', m.topName && m.topName !== m.byName ? `${m.byName} landed the knockout. ${m.topName} hit hardest.` : `${m.byName} brought down ${m.name}`, 'good');
      play('moonDown');
    } else if (m.k === 'giantkept') {
      giantMark.id = 0;
      banner(`${m.name} survived`, 'The giant shrinks back down, a lot richer', 'reign');
    } else if (m.k === 'eclipse') {
      setTimed('eclipse', '', until);
      banner('Eclipse', 'The whole planet is dark', 'eclipse');
      play('eclipseStart');
    } else if (m.k === 'bounty' && m.id) {
      setTimed('bounty', m.name, until);
      if (m.id === me.id) banner('Bounty on you', 'Double reward for knocking you out', 'bounty');
      else banner(`Bounty on ${m.name}`, 'Double reward for knocking them out', 'bounty');
      play('bountyStart');
    } else if (m.k === 'hill') {
      setTimed('hill', '', until);
      startHill(m.p);
      banner('King of the hill', 'Stand in the gold ring for points', 'hill');
      play('goldenChime');
    } else if (m.k === 'flood') {
      setTimed('flood', '', until);
      banner('Flood', 'Get to high ground', 'flood');
      play('swarmStart');
    } else if (m.k === 'rush') {
      setTimed('rush', '', until);
      banner('Gold rush', `Trees and rocks pay ${LUCKY.xp} times as much`, 'rush');
      play('goldenChime');
    } else if (m.k === 'erupt') {
      setTimed('erupt', '', until);
      banner('The volcano is erupting', 'Stay out of the red rings', 'erupt');
      play('meteorWarn');
      me.shake = Math.max(me.shake, 2);
    } else if (m.k === 'ascend') {
      setTimed('ascend', m.name, until);
      banner(`${m.name} has become the Moon`, 'Team up to shoot it down', 'ascend');
      play('moonWake');
      me.shake = Math.max(me.shake, 3);
    } else if (m.k === 'descend') {
      timed.delete('ascend');
      if (m.survived) banner('The Moon survived', `${m.name} held the sky and earns ${ASCEND.surviveStars} stars`, 'reign');
      else banner('The Moon has fallen', m.byName ? `${m.byName} landed the most damage on ${m.name}` : `${m.name} fell from the sky`, 'good');
      tmpC.copy(moon.group.position).normalize();
      burst(moon.group.position, tmpC, '#ffffff', 60, 14, 2.4);
      burst(moon.group.position, tmpC, '#3fe6ff', 40, 10, 2);
      play('moonDown');
      me.shake = 2.5;
      boss.hiddenUntil = performance.now() + 15000;
      moon.group.position.set(300, 90, 0);
    } else if (m.k === 'ship') {
      banner('A UFO has landed', 'Beat the alien to fly it', 'ship');
      play('shipLand');
    } else if (m.k === 'shipfly') {
      setTimed('ship', m.name, until);
      banner(`${m.name} took the UFO`, 'Keep moving. Stay out from under it', 'ship');
      play('shipBoard');
    } else if (m.k === 'shipray') {
      ship.rayUntil = until;
      ship.rayHot = serverNow() + m.warm * 1000;
      play('deathRay', Math.max(0.3, nearness(ship.dir)));
    } else if (m.k === 'shipcrash') {
      timed.delete('ship');
      tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
      tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 1);
      burst(tmpA, tmpB, '#ff7a2e', 70, 16, 2.6);
      burst(tmpA, tmpB, '#fff2a8', 40, 11, 2);
      ringEffect(tmpB, R + ground(tmpB) + 0.4, 1, EVENTS.ship.crashRadius, 0.6, '#ff7a2e', false);
      play('shipCrash', Math.max(0.4, nearness(tmpB)));
      me.shake = Math.max(me.shake, nearness(tmpB) * 4);
    } else if (m.k === 'shipgone') {
      hud.toast('The UFO left without a pilot');
    } else if (m.k === 'end') {
      timed.delete(m.what);
      if (m.what === 'hill') endHill();
      if (m.what === 'blackhole') endBlackhole();
      if (m.what === 'giant') giantMark.id = 0;
    } else if (m.k === 'meteor') {
      banner('Meteor shower', 'Stay out of the red rings', 'meteor');
      play('meteorWarn');
    } else if (m.k === 'gold') {
      banner('A golden critter is loose', 'Knock it out for a big prize', 'gold');
      play('goldenChime');
    } else if (m.k === 'moon') {
      banner('The Moon is waking up', 'Everyone shoot it', 'moon');
      play('moonWake');
    } else if (m.k === 'moondead') {
      banner('The moon is down', `${m.byName} hit it hardest`, 'good');
      tmpC.copy(moon.group.position).normalize();
      burst(moon.group.position, tmpC, '#ffffff', 60, 14, 2.4);
      burst(moon.group.position, tmpC, '#ffd84a', 40, 10, 2);
      play('moonDown');
      me.shake = 2.5;
      boss.hiddenUntil = performance.now() + 15000;
      moon.group.position.set(300, 90, 0);
    } else if (m.k === 'moongone') {
      hud.toast('The moon went back to sleep');
    }
  },
};

const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${roomCode ? `?room=${encodeURIComponent(roomCode)}` : ''}`);
let fullNote = '';
const send = (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
hud.setStatus('Connecting…');
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  handlers[m.t](m);
};
ws.onclose = () => {
  me.playing = false;
  tour.on = false;
  hud.setTouring(false);
  stopKillcam();
  document.exitPointerLock();
  hud.setPlaying(false);
  hud.hideDeath();
  hud.hideCards();
  hud.showStart();
  if (roomCode && !ROOM_CODE.test(roomCode)) return lobby.gone();
  hud.setStatus('Lost the server. Reconnecting…');
  const check = () => fetch(roomCode ? `/api/rooms/${roomCode}` : '/', { cache: 'no-store' }).then((r) => {
    if (r.ok) location.reload();
    else if (roomCode && r.status === 404) {
      clearInterval(poll);
      lobby.gone();
    }
  }, () => {});
  const poll = setInterval(check, 2000);
  if (roomCode) check();
};

hud.setPlaying(false);
hud.showStart();
function capturePointer() {
  if (touch.on || !me.playing || me.dead || document.pointerLockElement === canvas) return;
  const lock = canvas.requestPointerLock();
  if (lock) lock.catch(() => {});
}

for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => sound.unlock());
hud.onPlay((name) => {
  if (touch.on && document.fullscreenEnabled && !document.fullscreenElement) {
    document.documentElement.requestFullscreen().then(() => screen.orientation.lock('landscape')).catch(() => {});
  }
  if (me.playing) return;
  fullNote = '';
  send({ t: 'join', name });
});
hud.onTour(startTour);
hud.onLeaveTour(leaveTour);
hud.onPick(pick);
hud.onRespawn(() => send({ t: 'respawn' }));
hud.onHome(() => {
  if (!me.playing || !me.dead) return;
  send({ t: 'leave' });
  stopKillcam();
  me.playing = false;
  me.dead = false;
  me.id = 0;
  hud.setPlaying(false);
  hud.hideDeath();
  hud.showStart();
});

const keys = new Set();
let mouseFire = false, yawDelta = 0;
const PICK_KEYS = { Digit1: 0, Digit2: 1, Digit3: 2 };
window.addEventListener('keydown', (e) => {
  if (tour.on) {
    if (e.code === 'Escape') return leaveTour();
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
    return;
  }
  if (e.target.tagName === 'INPUT' || !me.playing) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  press(e.code, e.repeat);
});

function press(code, repeat) {
  const e = { code, repeat };
  if (!e.repeat && e.code in PICK_KEYS) pick(PICK_KEYS[e.code]);
  if (!e.repeat && (e.code === 'ShiftLeft' || e.code === 'ShiftRight')) ability(performance.now());
  if (!e.repeat && e.code === 'Space' && me.stats.pound && me.air && me.y > 0.6 && !me.pounding && !me.pilot) {
    takeOff(-ABILITY.pound.slam, me.air.k || JUMP_GRAVITY, performance.now(), me.y);
    me.intent |= 4;
    me.pounding = true;
    play('jump', 0.8);
  }
  if (!e.repeat && e.code === 'KeyG' && me.ascend) send({ t: 'ascend' });
  if (!e.repeat && e.code === 'KeyE') {
    me.auto = !me.auto;
    localStorage.setItem(AUTO_KEY, me.auto ? 'on' : 'off');
    hud.toast(me.auto ? 'Auto fire on' : 'Auto fire off');
    coach.did('shoot');
    coach.heard('auto');
  }
  keys.add(e.code);
}

const touch = { on: coarse, move: null, look: null, x: 0, z: 0, turn: 0, tilt: 0 };
const touchEl = document.getElementById('touch'), moveStick = document.getElementById('stick-move'), aimStick = document.getElementById('stick-aim');
const jumpBtn = document.getElementById('touch-jump'), abilityBtn = document.getElementById('touch-ability');
const STICK_REACH = 55, TURN_RATE = 3.2, TILT_RATE = 1.6;

function stickRead(t, origin, el) {
  let dx = t.clientX - origin.x, dy = t.clientY - origin.y;
  const len = Math.hypot(dx, dy);
  if (len > STICK_REACH) {
    dx *= STICK_REACH / len;
    dy *= STICK_REACH / len;
  }
  el.firstElementChild.style.transform = `translate(${dx}px, ${dy}px)`;
  return len > STICK_REACH * 0.15 ? [dx / STICK_REACH, dy / STICK_REACH] : [0, 0];
}

function stickRelease(el) {
  el.firstElementChild.style.transform = '';
  el.classList.remove('is-on');
}

function touchMode() {
  if (touch.on) return;
  touch.on = true;
  document.body.classList.add('is-touch');
}

canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  touchMode();
  if (!me.playing || me.dead) return;
  for (const t of e.changedTouches) {
    if (t.clientX < innerWidth / 2 && !touch.move) {
      touch.move = { id: t.identifier, x: t.clientX, y: t.clientY };
      moveStick.classList.add('is-on');
    } else if (t.clientX >= innerWidth / 2 && !touch.look) {
      touch.look = { id: t.identifier, x: t.clientX, y: t.clientY };
      aimStick.classList.add('is-on');
      mouseFire = true;
    }
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (touch.move && t.identifier === touch.move.id) {
      const [x, y] = stickRead(t, touch.move, moveStick);
      touch.x = x;
      touch.z = -y;
    } else if (touch.look && t.identifier === touch.look.id) {
      const [x, y] = stickRead(t, touch.look, aimStick);
      touch.turn = Math.sign(x) * x * x;
      touch.tilt = y;
    }
  }
}, { passive: false });

function touchEnd(e) {
  for (const t of e.changedTouches) {
    if (touch.move && t.identifier === touch.move.id) {
      touch.move = null;
      touch.x = touch.z = 0;
      stickRelease(moveStick);
    } else if (touch.look && t.identifier === touch.look.id) {
      touch.look = null;
      touch.turn = touch.tilt = 0;
      stickRelease(aimStick);
      mouseFire = false;
    }
  }
}
canvas.addEventListener('touchend', touchEnd);
canvas.addEventListener('touchcancel', touchEnd);

function holdButton(btn, down, up) {
  btn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    btn.classList.add('is-down');
    down();
  }, { passive: false });
  const release = (e) => {
    e.preventDefault();
    btn.classList.remove('is-down');
    up();
  };
  btn.addEventListener('touchend', release);
  btn.addEventListener('touchcancel', release);
}
holdButton(jumpBtn, () => press('Space', false), () => keys.delete('Space'));
holdButton(abilityBtn, () => ability(performance.now()), () => {});
document.getElementById('prompt').addEventListener('click', () => {
  const key = document.getElementById('prompt-key').textContent;
  if (key === 'G' && me.ascend) send({ t: 'ascend' });
  else if (key === 'Space') {
    press('Space', false);
    setTimeout(() => keys.delete('Space'), 150);
  }
});
document.addEventListener('gesturestart', (e) => e.preventDefault());

function updateTouch(dt) {
  const show = touch.on && me.playing && !me.dead;
  touchEl.style.display = show ? '' : 'none';
  if (!show) return;
  yawDelta -= touch.turn * TURN_RATE * dt;
  me.pitch = clamp(me.pitch + touch.tilt * TILT_RATE * dt, 0.08, 1.25);
  const { label } = abilityState(performance.now());
  abilityBtn.hidden = label === null;
  if (label !== null && abilityBtn.textContent !== label) abilityBtn.textContent = label;
  const jump = me.swimming ? 'Dive' : me.stats.pound && me.y > 0.6 ? 'Slam' : 'Jump';
  if (jumpBtn.textContent !== jump) jumpBtn.textContent = jump;
}
window.addEventListener('keyup', (e) => keys.delete(e.code));
function releaseInput() {
  keys.clear();
  mouseFire = false;
  touch.move = touch.look = null;
  touch.x = touch.z = touch.turn = touch.tilt = 0;
  stickRelease(moveStick);
  stickRelease(aimStick);
}
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseInput();
});
canvas.addEventListener('mousedown', (e) => {
  if (!me.playing) return;
  if (document.pointerLockElement !== canvas) {
    capturePointer();
    return;
  }
  if (e.button === 0) mouseFire = true;
  if (e.button === 2) ability(performance.now());
});
window.addEventListener('mouseup', () => { mouseFire = false; });
window.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  yawDelta -= e.movementX * 0.0026;
  me.pitch = clamp(me.pitch + e.movementY * 0.002, 0.08, 1.25);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (tour.on) tour.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
window.addEventListener('pointermove', (e) => {
  if (!tour.drag || tour.drag.id !== e.pointerId) return;
  tour.yaw -= (e.clientX - tour.drag.x) * 0.005;
  tour.pitch = clamp(tour.pitch + (e.clientY - tour.drag.y) * 0.004, -0.15, 1.35);
  tour.drag.x = e.clientX;
  tour.drag.y = e.clientY;
});
const endDrag = (e) => {
  if (tour.drag?.id === e.pointerId) tour.drag = null;
};
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  if (!tour.on) return;
  e.preventDefault();
  tour.dist = clamp(tour.dist * Math.exp(e.deltaY * 0.001), 7, 45);
}, { passive: false });

const moveDir = new THREE.Vector3(), rightDir = new THREE.Vector3(), nextP = new THREE.Vector3(), pullDir = new THREE.Vector3();

function stepTo(dir, ang) {
  nextP.copy(me.p).multiplyScalar(Math.cos(ang)).addScaledVector(dir, Math.sin(ang)).normalize();
  for (const v of nodeViews) {
    if (v.hp <= 0) continue;
    const rad = (v.type.radius * v.scale + NODE_PAD) / R;
    tmpA.copy(nextP).sub(v.dir);
    const len = tmpA.length();
    if (len < rad && len > 1e-7) nextP.copy(v.dir).addScaledVector(tmpA, rad / len).normalize();
  }
  me.p.copy(nextP);
}

const inPlace = (dir, radius) => me.p.distanceTo(dir) * R < radius;

const banner = (title, subtitle, kind) => {
  if (me.playing) hud.banner(title, subtitle, kind);
};
const moonPilot = () => me.pilot && boss.pilot === me.id;
const adrenaline = () => me.stats.adrenaline && me.hp < ABILITY.adrenaline.below * me.maxHp;
const reign = { id: 0, stage: 0, mine: false, resting: false };

const SLOWED_SHOT = new THREE.Color('#bfefff');
const zips = new Map();
const ROPE_FADE_MS = 450;
const hookGeo = new THREE.ConeGeometry(0.22, 0.6, 6).rotateX(Math.PI);
const hookMark = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#8fe9ff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
hookMark.visible = false;
scene.add(hookMark);
const grappleAim = new THREE.Vector3();

function grappleTarget(out) {
  const a = (ABILITY.grapple.range * Math.cos(clamp((me.pitch - 0.25) * 1.5, 0, MAX_ELEVATION))) / R;
  out.copy(me.p).multiplyScalar(Math.cos(a)).addScaledVector(me.c, Math.sin(a)).normalize();
  return world.height(out.x, out.y, out.z) >= SWIM.depth + sea;
}

function startZip(to, now) {
  me.zip = { from: me.p.clone(), to: to.clone(), at: now, ms: ABILITY.grapple.time * 1000 };
  me.push = null;
  me.air = null;
  me.vy = 0;
  if (me.diving) Object.assign(me, { diving: false, diveAt: now + SWIM.diveCooldown * 1000 });
  setZip(me.id, to.clone(), now, me.zip.ms);
}

function setZip(id, to, at, ms) {
  const old = zips.get(id);
  if (old) dropRope(old);
  zips.set(id, { to, at, ms, landed: false });
}

function dropRope(z) {
  if (!z.rope) return;
  scene.remove(z.rope, z.hook);
  z.rope.geometry.dispose();
  z.rope.material.dispose();
  z.hook.material.dispose();
}

function zipStep(now) {
  const t = Math.min(1, (now - me.zip.at) / me.zip.ms), angle = me.zip.from.angleTo(me.zip.to);
  tmpA.crossVectors(me.zip.from, me.zip.to).normalize();
  if (angle > 1e-6) me.p.copy(me.zip.from).applyAxisAngle(tmpA, angle * t).normalize();
  me.y = 4 * ABILITY.grapple.height * t * (1 - t);
  me.vy = 0;
  me.air = null;
  me.moving = true;
  if (t < 1) return;
  me.p.copy(me.zip.to);
  me.y = 0;
  me.zip = null;
  me.landAt = now;
}

function updateZips(now) {
  for (const [id, z] of zips) {
    const a = avatars.get(id), t = (now - z.at) / z.ms, fade = (now - z.at - z.ms) / ROPE_FADE_MS;
    if (!a || a.dead || fade >= 1) {
      dropRope(z);
      zips.delete(id);
      continue;
    }
    if (t >= 1 && !z.landed) {
      z.landed = true;
      tmpA.copy(z.to).multiplyScalar(R + ground(z.to) + 0.3);
      burst(tmpA, z.to, '#d9cfb8', 16, 5, 1.1);
      ringEffect(z.to, R + ground(z.to) + 0.2, 0.4, 2.6, 0.35, '#ffffff', false);
      if (id === me.id) play('land', 0.8);
    }
    if (!z.rope) {
      z.rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#2a2f45', transparent: true }));
      z.rope.frustumCulled = false;
      z.hook = new THREE.Mesh(hookGeo, new THREE.MeshBasicMaterial({ color: '#c9d3e8', transparent: true }));
      z.hook.position.copy(z.to).multiplyScalar(R + ground(z.to) + 0.3);
      z.hook.quaternion.setFromUnitVectors(tmpB.set(0, -1, 0), tmpC.copy(z.to).negate());
      scene.add(z.rope, z.hook);
    }
    if (z.landed) {
      z.rope.material.opacity = z.hook.material.opacity = 1 - fade;
      continue;
    }
    const ends = z.rope.geometry.attributes.position;
    tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size);
    ends.setXYZ(0, tmpA.x, tmpA.y, tmpA.z);
    ends.setXYZ(1, z.hook.position.x, z.hook.position.y, z.hook.position.z);
    ends.needsUpdate = true;
  }
  hookMark.visible = me.playing && !me.dead && me.stats.grapple > 0 && !me.zip && now >= me.abilityAt;
  if (!hookMark.visible) return;
  const dry = grappleTarget(grappleAim);
  hookMark.position.copy(grappleAim).multiplyScalar(R + ground(grappleAim) + 0.3);
  hookMark.quaternion.setFromUnitVectors(tmpB.set(0, 0, 1), grappleAim);
  hookMark.scale.setScalar(0.9);
  hookMark.material.color.set(dry ? '#8fe9ff' : '#ff6a4a');
}

function resetMotion() {
  Object.assign(me, { air: null, intent: 0, zip: null, push: null, charge: 0, pounding: false, diving: false, dashUntil: 0, slows: noSlows(), warp: 0, warpTo: null });
  veil.style.opacity = '0';
  mouseFire = false;
}

function ability(now) {
  if (!me.playing || me.dead || now < me.abilityAt || me.zip) return;
  if (moonPilot()) {
    send({ t: 'act' });
    me.abilityAt = now + ASCEND.storm.every * 1000;
    play('meteorWarn');
    return;
  }
  if (me.pilot) {
    send({ t: 'act' });
    me.abilityAt = now + EVENTS.ship.ray.cooldown * 1000;
    return;
  }
  if (!(me.stats.dash || me.stats.turrets || me.stats.reflect || me.stats.grapple || me.stats.stasis)) return;
  if (inPlace(places.springs, PLACES.springs.radius) || (me.swimming && !me.stats.grapple) || me.pilot) return;
  if (me.stats.grapple) {
    if (!grappleTarget(grappleAim)) return play('uiDeny', 0.6);
    send({ t: 'act', p: [grappleAim.x, grappleAim.y, grappleAim.z].map((v) => Math.round(v * 10000) / 10000) });
    me.abilityAt = now + ABILITY.grapple.cooldown * 1000;
    startZip(grappleAim, now);
    play('grapple');
    return;
  }
  send({ t: 'act' });
  if (me.stats.stasis) {
    me.abilityAt = now + ABILITY.stasis.cooldown * 1000;
    play('sentinelZap');
  } else if (me.stats.reflect) {
    me.abilityAt = now + ABILITY.reflect.cooldown * 1000;
    play('sentinelZap');
  } else if (me.stats.dash) {
    me.abilityAt = now + ABILITY.dash.cooldown * 1000;
    me.dashUntil = now + ABILITY.dash.time * 1000;
    me.shake = Math.max(me.shake, 0.6);
    play('dash');
  } else {
    me.abilityAt = now + ABILITY.turret.cooldown * 1000;
    play('plantTurret');
  }
}

function updateWarp(dt) {
  me.warpT += dt;
  me.moving = false;
  if (me.warp === 1) {
    me.f.applyAxisAngle(me.p, dt * (6 + me.warpT * 30));
    me.y = -me.warpT * 2.2;
    if (me.warpT > 0.25) veil.style.opacity = '1';
    if (me.warpT > 1.6) {
      me.warp = 0;
      me.y = 0;
      veil.style.opacity = '0';
    } else if (me.warpT >= WARP.pop && me.warpTo) {
      me.p.copy(me.warpTo);
      tangentize(me.f, me.p);
      tangentize(me.c, me.p);
      me.warp = 2;
      me.warpT = 0;
      takeOff(WARP.hop, GRAVITY, performance.now());
      veil.style.opacity = '0';
      burst(tmpA.copy(me.p).multiplyScalar(R + ground(me.p) + 1.5), me.p, '#a26bff', 30, 8, 1.3);
      ringEffect(me.p, R + ground(me.p) + 0.4, 0.4, 4, 0.5, '#a26bff', false);
      play('warpOut');
    }
    return;
  }
  airStep(performance.now());
  if (me.warpT >= 0.5) me.warp = 0;
}

function takeOff(v, k, now, y = 0) {
  me.air = arc(y, v, k, now, eventOn('gravity'));
  me.y = y;
  me.vy = v;
}

function airStep(now) {
  me.glideHeld = me.stats.glide > 0 && keys.has('Space') && !me.pounding && !me.pilot && !me.zip;
  if (!me.air) return;
  const low = eventOn('gravity');
  if (me.air.g !== me.air.k * (low ? EVENTS.gravity.scale : 1)) me.air = arc(arcY(me.air, now), arcV(me.air, now), me.air.k, now, low);
  if (me.glideHeld && me.air.k !== 0 && arcV(me.air, now) < -ABILITY.glide.fall) {
    me.air = arc(arcY(me.air, now), -ABILITY.glide.fall, 0, now);
    play('jump', 0.4, 0.6);
  } else if (!me.glideHeld && me.air.k === 0) {
    me.air = arc(arcY(me.air, now), arcV(me.air, now), JUMP_GRAVITY, now, low);
  }
  me.y = Math.max(0, arcY(me.air, now));
  me.vy = arcV(me.air, now);
  if (me.y > 0 || me.vy > 0) return;
  me.vy = 0;
  me.air = null;
}

function updateMe(dt, now) {
  if (me.warp) {
    updateWarp(dt);
    return;
  }
  const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
  const yaw = yawDelta + turn * 1.6 * dt;
  yawDelta = 0;
  if (yaw) me.c.applyAxisAngle(me.p, yaw);
  me.pitch = clamp(me.pitch + ((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * dt, 0.08, 1.25);
  tangentize(me.c, me.p);

  me.moving = false;
  if (!me.dead) {
    const dashing = now < me.dashUntil, held = mouseFire || keys.has('Enter') || keys.has('KeyF'), firing = held || me.auto;
    me.swimming = !me.pilot && !me.zip && world.height(me.p.x, me.p.y, me.p.z) < SWIM.depth + sea;
    const wasDiving = me.diving;
    const wasSwimming = me.wet;
    me.wet = me.swimming;
    if (me.swimming && !wasSwimming) {
      burst(tmpA.copy(me.p).multiplyScalar(R + 0.2), me.p, '#dff4ff', 16, 6);
      ringEffect(me.p, R + 0.12, 0.4, 2.6, 0.45, '#ffffff', false);
      play('swimEnter');
    }
    const canDive = me.swimming && !me.diving && now >= me.diveAt && potato.id !== me.id;
    if (canDive && keys.has('Space')) {
      me.diving = true;
      me.diveStart = performance.now();
      me.air = null;
      me.intent |= 2;
      burst(tmpA.copy(me.p).multiplyScalar(R + 0.2), me.p, '#dff4ff', 12, 5);
      play('dive');
      me.diveUntil = me.diveStart + SWIM.diveTime * 1000;
    }
    if (me.diving && (!me.swimming || now >= me.diveUntil)) me.diving = false;
    if (me.ascend && !me.pilot) hud.setPrompt('G', 'Become the Moon');
    else if (canDive && !me.diving) hud.setPrompt('Space', 'Dive');
    else hud.clearPrompt();
    if (wasDiving && !me.diving) me.diveAt = now + SWIM.diveCooldown * 1000;
    if (me.diving) me.y = diveY(Math.max(0, now - me.diveStart), avatars.get(me.id).size);
    else if (wasDiving) takeOff(SWIM.pop, GRAVITY, now);
    else if (me.y < 0) me.y = 0;
    const iz = dashing ? 1 : clamp((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + touch.z, -1, 1);
    const ix = dashing ? 0 : clamp((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + touch.x, -1, 1);
    const slow = slowPace(me.slows, now);
    const stride = (me.diving ? SWIM.diveSpeed : me.swimming ? SWIM.speed : 1) * (now - me.lastFire < 300 ? 1 - (1 - me.stats.fireSlow) * (me.stats.ramp ? me.heat : 1) : 1);
    const rush = (me.charge >= 1 ? 1 + ABILITY.charge.run : 1) * (adrenaline() ? ABILITY.adrenaline.run : 1);
    const flowing = me.stats.momentum > 0 && (ix || iz) && !me.pilot && !me.zip;
    const flow = flowing ? Math.min(1, me.flow + dt / ABILITY.momentum.build) : 0;
    if (flow >= 1 && me.flow < 1) surgeBurst(avatars.get(me.id));
    me.flow = flow;
    const run = me.stats.moveSpeed * paceOf(sizeOf(me.level)) * rush * (1 + me.stats.momentum * me.flow);
    if (me.zip) {
      zipStep(now);
    } else if (ix || iz) {
      rightDir.crossVectors(me.c, me.p);
      moveDir.copy(me.c).multiplyScalar(iz).addScaledVector(rightDir, ix).normalize();
      const pace = slow * (moonPilot() ? ASCEND.speed : me.pilot ? EVENTS.ship.speed * (serverNow() < ship.rayUntil ? EVENTS.ship.ray.slow : 1) : dashing ? ABILITY.dash.speed : stride);
      me.pace = pace * (1 + me.stats.momentum * me.flow);
      stepTo(moveDir, (run * pace * dt) / R);
      coach.did('move', run * pace * dt);
      me.moving = true;
    }
    if (me.push) {
      const step = Math.min(me.push.left, dt * 18);
      me.push.left -= step;
      stepTo(tangentize(me.push.d, me.p), step / R);
      if (me.push.left <= 0) me.push = null;
    }
    if (eventOn('blackhole') && !me.pilot) {
      const gap = me.p.distanceTo(hole.dir) * R;
      stepTo(tangentize(pullDir.copy(hole.dir), me.p), Math.min(gap, run * slow * stride * EVENTS.blackhole.pull * holeStrength() * dt) / R);
    }
    tangentize(me.c, me.p);
    me.f.lerp(me.c, 1 - Math.exp(-18 * dt));
    tangentize(me.f, me.p);

    if (me.y > 0) me.landAt = now;
    else if (me.pounding) {
      me.pounding = false;
      me.shake = Math.max(me.shake, 1.4);
      ringEffect(me.p, R + ground(me.p) + 0.25, 0.6, 5, 0.4, '#ffd84a', false);
      burst(tmpA.copy(me.p).multiplyScalar(R + ground(me.p) + 0.3), me.p, '#c9b784', 22, 7);
    }
    // Flights the server mirrors start on the clock the message leaves on, so a stalled frame cannot put the prediction ahead of the server.
    const grounded = me.y === 0 && !me.air && !me.diving && !me.zip && !me.pilot;
    const spout = grounded ? places.geysers.findIndex((g) => serverNow() >= g.until && inPlace(g.dir, PLACES.geyser.radius)) : -1;
    if (spout >= 0) {
      const g = places.geysers[spout];
      g.until = serverNow() + PLACES.geyser.rest * 1000;
      eruptGeyser(g, now);
      takeOff(PLACES.geyser.launch, GRAVITY, performance.now());
      send({ t: 'geyser', i: spout });
      play('geyser');
    } else if (keys.has('Space') && grounded && !me.swimming && now - me.landAt > JUMP_COOLDOWN * 1000) {
      takeOff(me.stats.jump, JUMP_GRAVITY, performance.now());
      me.intent |= 1;
      play('jump', 0.6);
      coach.did('jump');
    }
    if (!me.toldHole && places.holes.some((h) => inPlace(h, 9))) {
      me.toldHole = true;
      hud.toast('A wormhole. Step in and you drop through the planet to the far side.');
    }
    if (now > me.warpAt && !me.pilot && places.holes.some((h) => inPlace(h, PLACES.hole.radius))) {
      me.warpAt = now + PLACES.hole.cooldown * 1000;
      me.zip = null;
      me.warp = 1;
      me.warpT = 0;
      me.warpTo = null;
      send({ t: 'warp' });
      play('warpIn');
    }
    const soaking = inPlace(places.springs, PLACES.springs.radius);
    if (!me.toldSprings && inPlace(places.springs, PLACES.springs.radius + 6)) {
      me.toldSprings = true;
      hud.toast('Hot springs. Stand in the gold ring to heal. No shooting while you soak.');
    }
    if (soaking && me.hp < me.maxHp && now >= me.soakAt) {
      me.soakAt = now + 450;
      const mine = avatars.get(me.id);
      if (mine) {
        const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 2.6 * mine.size));
        hud.floater(`+${Math.round(PLACES.springs.heal * 0.45)}`, x + (Math.random() - 0.5) * 30, y, 'heal');
        burst(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 0.6), me.p, '#6dff9a', 5, 2.4, 0.8);
      }
    }
    hud.setTag(moonPilot() ? 'Click throws moon rocks' : me.pilot ? 'Look down to aim closer' : avatars.get(me.id)?.prot ? 'Spawn shield' : soaking ? 'Hot springs: healing, no shooting' : me.diving ? 'Diving: nothing can hit you' : me.swimming ? 'Swimming: no shooting' : eventOn('eclipse') || isNight(me.p.toArray(), sunNow) ? 'Dark side: more points, more danger' : eventOn('gravity') ? 'Low gravity' : me.heat >= 1 ? 'Spun up: top fire rate, slow walk' : me.heat > 0 ? 'Spinning up' : me.auto ? 'Auto fire on' : null);
    if (me.stats.ramp && held && now - me.lastFire < 500) me.heat = Math.min(1, me.heat + dt / ABILITY.ramp.time);
    else if (!held || now - me.lastFire > 600) me.heat = 0;
    const rate = (moonPilot() ? ASCEND.rocks.rate : me.pilot ? EVENTS.ship.laser.rate : me.stats.fireRate * (me.stats.ramp ? 1 + (me.stats.ramp - 1) * me.heat : 1)) * 0.97;
    const ready = (me.pilot || !soaking) && !me.swimming && me.y < FIRE_CEILING && now - me.lastFire >= 1000 / rate;
    const charging = me.stats.charge === 1 && !me.pilot && mouseFire && ready;
    if (charging) me.charge = Math.min(1, me.charge + dt / ABILITY.charge.time);
    const release = me.charge > 0 && !mouseFire;
    const mine = avatars.get(me.id);
    if (mine) mine.av.setCharge(me.charge);
    if ((release || (firing && !charging)) && ready) {
      const c = Math.round(me.charge * 100) / 100;
      me.charge = 0;
      me.lastFire = now;
      sendPosition(now, true);
      send({ t: 'fire', d: [me.c.x, me.c.y, me.c.z].map((v) => Math.round(v * 10000) / 10000), e: Math.round(lobTilt() * 1000) / 1000, c, h: held ? 1 : 0, n: ++fireSeq });
      if (!me.pilot) predictVolley(now, c, fireSeq);
      if (moonPilot()) play('moonRock');
      else if (me.pilot) play('laser', 0.6);
      else sfx.fire(1, me.cls);
      me.shake = Math.max(me.shake, moonPilot() ? 0.5 : 0.18);
      if (held) coach.did('shoot');
    }
  }
  if (!me.zip && !me.diving) airStep(now);
}

function updateAvatars(dt) {
  const k = 1 - Math.exp(-12 * dt);
  beam.visible = false;
  for (const a of avatars.values()) {
    const mine = a.id === me.id;
    const lastY = a.y;
    if (mine) {
      a.p.copy(me.p);
      a.f.copy(me.f);
      a.y = me.y;
      a.vy = me.vy;
    } else {
      a.p.lerp(a.tp, k).normalize();
      a.f.lerp(a.tf, k);
      tangentize(a.f, a.p);
      a.y += (a.ty - a.y) * k;
      if (dt > 0) a.vy = (a.vy ?? 0) + ((a.y - lastY) / dt - (a.vy ?? 0)) * k;
    }
    a.recoil = Math.max(0, a.recoil - dt * 7);
    if (a.prot) {
      a.av.setFaded(Math.floor(performance.now() / 90) % 2 === 1);
      if (Math.random() < dt * 10) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 0.4 + Math.random() * 1.6), a.p, '#bff6ff', 1, 2.6, 0.7);
    }
    if ((mine ? me.air?.k === 0 : a.gliding) && !a.dead && Math.random() < dt * 14) {
      tmpB.copy(a.av.group.position).addScaledVector(a.p, 2.1 * a.size).addScaledVector(tmpC.crossVectors(a.p, a.f).normalize(), (Math.random() < 0.5 ? -1 : 1) * 0.9 * a.size);
      drift(tmpB, tmpC.copy(a.p).multiplyScalar(3.5).addScaledVector(a.f, -1.5), '#ffffff', 0.45);
    }
    const surge = mine ? me.flow : a.surging ? 1 : 0;
    if (surge > 0.35 && !a.dead && a.y > -0.5 && Math.random() < dt * 40 * surge) {
      tmpB.copy(a.av.group.position).addScaledVector(a.f, -0.5 * a.size).addScaledVector(a.p, (0.2 + Math.random() * 0.9) * a.size);
      drift(tmpB, tmpC.copy(a.f).multiplyScalar(-5 - Math.random() * 3).addScaledVector(a.p, 0.8), surge >= 1 ? '#ffe9a0' : '#e6f4ff', 0.55 + surge * 0.35);
    }
    if (a.healing && !a.dead && Math.random() < dt * 7) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.4 * a.size), a.p, '#6dff9a', 1, 2.4, 0.9);
    a.av.setTagZoom(clamp(camera.position.distanceTo(a.av.group.position) / 16, 0.7, 3.2));
    const high = world.height(a.p.x, a.p.y, a.p.z), wet = high < SWIM.depth + sea, floor = wet ? SWIM_DEPTH + sea : high;
    a.base = a.base === undefined ? floor : a.base + (floor - a.base) * Math.min(1, dt * 9);
    if (mine) me.base = a.base;
    const under = wet && a.y <= -0.5 * diveScale(a.size);
    if (wet && !under && Math.random() < dt * 5) burst(tmpA.copy(a.p).multiplyScalar(R + 0.15), a.p, '#dff4ff', 1, 2.2, 0.8);
    if (under !== Boolean(a.under)) {
      a.under = under;
      a.av.splash(under);
      tmpB.copy(a.p).multiplyScalar(R + a.base + 0.2);
      burst(tmpB, a.p, '#dff4ff', under ? 14 : 22, under ? 5 : 7);
      burst(tmpB, a.p, '#ffffff', 8, 4, 0.7);
      ringEffect(a.p, R + a.base + 0.12, 0.4, under ? 2.4 : 3.2, 0.5, '#ffffff', false);
      if (mine && !under) play('swimEnter', 0.8);
    }
    if (under && Math.random() < dt * 12) burst(tmpB.copy(a.p).multiplyScalar(R + a.base - 0.4), a.p, '#bfefff', 1, 2.5, 0.5);
    const up = a.y > 0.05;
    if (up !== Boolean(a.up)) {
      a.up = up;
      if (!a.dead && !wet && !a.dropping && !a.pilot) {
        ringEffect(a.p, R + floor + 0.2, 0.3 * a.size, (up ? 1.9 : 2.5) * a.size, 0.32, '#ffffff', false);
        burst(tmpB.copy(a.p).multiplyScalar(R + floor + 0.25), a.p, '#f3ead0', up ? 6 : 10, 4, 0.8);
      }
    }
    if (a.dropping && a.y <= 0.05) {
      a.dropping = false;
      ringEffect(a.p, R + ground(a.p) + 0.2, 0.4, 3.4, 0.45, '#8ff3ff', false);
      burst(tmpB.copy(a.p).multiplyScalar(R + ground(a.p) + 0.3), a.p, '#ffffff', 14, 5);
    }
    let dying = 0;
    if (a.dieAt) {
      dying = (performance.now() - a.dieAt) / 520;
      if (dying >= 1) {
        a.dieAt = 0;
        a.av.group.visible = false;
        tmpB.copy(a.av.group.position).addScaledVector(a.p, 1);
        burst(tmpB, a.p, '#ffffff', 22, 7);
        burst(tmpB, a.p, `hsl(${roster.get(a.id)?.hue ?? 45}, 80%, 62%)`, 16, 6);
        continue;
      }
      a.av.group.visible = true;
    }
    const hop = hopOf(a.y), lift = a.y + JUMP_SHOW.lift * hop;
    a.av.group.position.copy(a.p).multiplyScalar(R + a.base + lift + dying * dying * 2.2);
    orient(a.av.group, a.p, a.f);
    if (dying) a.av.group.rotateY(dying * dying * 14);
    a.shown += (a.size - a.shown) * Math.min(1, dt * 4);
    const q = a.recoil * a.recoil;
    if (mine && me.warp) a.av.group.scale.setScalar(a.size * Math.max(0.03, me.warp === 1 ? 1 - me.warpT / 0.65 : me.warpT / 0.5));
    else if (dying) a.av.group.scale.setScalar(a.shown * (dying < 0.6 ? 1 + dying * 0.6 : 1.36 * (1 - (dying - 0.6) / 0.4) + 0.01));
    else a.av.group.scale.set(a.shown * (1 + 0.1 * q), a.shown * (1 - 0.12 * q), a.shown * (1 + 0.16 * q)).multiplyScalar(1 + JUMP_SHOW.grow * hop);
    a.av.update(dt, { height: Math.max(0, lift), moving: mine ? me.moving : a.mv === 1, recoil: a.recoil, airborne: up, dash: mine && performance.now() < me.dashUntil, swim: wet && !under, dive: under, vy: a.vy ?? 0, speed: mine ? me.pace : 1, glide: mine ? me.air?.k === 0 : a.gliding });
    if (a.id === leaderId && !a.dead && !mine && a !== killcam.watched) {
      beam.visible = true;
      beam.position.copy(a.p).multiplyScalar(R + ground(a.p) + 36);
      beam.quaternion.setFromUnitVectors(Y_AXIS, a.p);
    }
  }
  const leader = avatars.get(leaderId);
  guide('crown', leader ? leader.p : me.p, Boolean(leader) && leaderId !== me.id && !leader.dead);
  guide('boss', boss.dir, (boss.state === 1 || boss.state === 2) && !moonPilot());
  let golden = null;
  for (const c of critters.values()) if (c.key === 'golden' && !c.dying) golden = c;
  guide('gold', golden ? golden.p : me.p, Boolean(golden));
  guide('hill', hill.dir, Boolean(hill.ring));
  updateHitMarker(performance.now());
}

const focus = new THREE.Vector3(), camPos = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0);
let attract = 0;

const zoomOf = (level) => 2 / 3 + ((level - 1) / (LEVEL_CAP - 1)) ** 0.7 / 3;

function viewDistance() {
  return me.dist * zoomOf(me.level) * (moonPilot() ? 2.2 : me.pilot ? 2.4 : me.stats.view) * (eventOn('giant') && giantMark.id === me.id ? EVENTS.giant.camera : 1);
}

const killcam = { id: 0, critter: null, watched: null, t: 0, home: new THREE.Vector3(), dir: new THREE.Vector3(), fwd: new THREE.Vector3(), spin: new THREE.Vector3(), lift: 0, dist: 0, pitch: 0 };
const watching = document.getElementById('watching');

function watch(id, critter, name) {
  if (killcam.watched) killcam.watched.av.setNameVisible(true);
  killcam.id = id;
  killcam.critter = critter;
  killcam.watched = id ? avatars.get(id) : null;
  killcam.t = 0;
  if (killcam.watched) killcam.watched.av.setNameVisible(false);
  watching.textContent = name ? `Watching ${name}` : '';
  watching.classList.toggle('is-on', Boolean(name));
}

function startKillcam(by, byName) {
  killcam.home.copy(me.p);
  killcam.dir.copy(me.p);
  killcam.fwd.copy(me.c);
  killcam.spin.copy(me.c);
  killcam.lift = me.base + 3.3;
  killcam.dist = me.camDist;
  killcam.pitch = me.pitch;
  if (by > 0 && by !== me.id && avatars.has(by)) return watch(by, null, roster.get(by)?.name ?? byName);
  let best = null, gap = 40 / R;
  const key = by === -1 ? byName.replace(/^an? /, '') : '';
  for (const c of critters.values()) {
    const d = c.p.distanceTo(me.p);
    if (c.key === key && !c.owner && !c.dying && d < gap) {
      best = c;
      gap = d;
    }
  }
  watch(0, best, best ? byName : '');
}

function stopKillcam() {
  watch(0, null, '');
}

function aimKillcam(dir, fwd, lift, dist, pitch, k) {
  tmpQ.setFromUnitVectors(killcam.dir, dir);
  tmpQ2.identity().slerp(tmpQ, k);
  killcam.dir.applyQuaternion(tmpQ2).normalize();
  tangentize(killcam.fwd.applyQuaternion(tmpQ2), killcam.dir);
  const turn = Math.atan2(tmpA.crossVectors(killcam.fwd, fwd).dot(killcam.dir), killcam.fwd.dot(fwd));
  killcam.fwd.applyAxisAngle(killcam.dir, turn * k);
  killcam.lift += (lift - killcam.lift) * k;
  killcam.dist += (dist - killcam.dist) * k;
  killcam.pitch += (pitch - killcam.pitch) * k;
}

function updateKillcam(dt) {
  const a = killcam.id ? avatars.get(killcam.id) : null, c = killcam.critter;
  if ((killcam.id && (!a || a.dead)) || (c && (c.dying || critters.get(c.id) !== c))) stopKillcam();
  killcam.t += dt;
  const k = 1 - Math.exp(-dt * (3 + 9 * Math.min(1, killcam.t / 1.5)));
  if (killcam.id) aimKillcam(a.p, a.f, a.base + Math.max(a.y, 0) * 0.5 + 3.3 * Math.max(1, a.shown), me.dist * Math.max(1, a.shown), 0.45, k);
  else if (killcam.critter) aimKillcam(c.p, c.f, ground(c.p) + 2.4, 13, 0.5, k);
  else aimKillcam(killcam.home, tangentize(killcam.spin.applyAxisAngle(killcam.home, dt * 0.25), killcam.home), ground(killcam.home) + 2, 16, 0.6, k);
  focus.copy(killcam.dir).multiplyScalar(R + killcam.lift);
  camPos.copy(focus).addScaledVector(killcam.fwd, -Math.cos(killcam.pitch) * killcam.dist).addScaledVector(killcam.dir, Math.sin(killcam.pitch) * killcam.dist);
  return killcam.dir;
}

function updateCamera(dt) {
  if (tour.on) return tourCamera(dt);
  if (!me.playing) {
    attract += dt * 0.07;
    camera.position.set(Math.cos(attract) * R * 2.7, R * 0.8, Math.sin(attract) * R * 2.7);
    camera.up.copy(Y_AXIS);
    camera.lookAt(0, 0, 0);
    return;
  }
  let up = me.p;
  if (me.dead) up = updateKillcam(dt);
  else {
    focus.copy(up).multiplyScalar(R + me.base + Math.max(me.y, 0) * 0.5 + 3.3 + (me.pilot ? ship.alt * 0.6 : 0));
    me.camDist += (viewDistance() - me.camDist) * Math.min(1, dt * 8);
    camPos.copy(focus).addScaledVector(me.c, -Math.cos(me.pitch) * me.camDist).addScaledVector(up, Math.sin(me.pitch) * me.camDist);
  }
  eye.copy(up);
  tmpA.copy(camPos).normalize();
  const floor = R + ground(tmpA) + 0.8;
  if (camPos.length() < floor) camPos.setLength(floor);
  if (me.shake > 0) {
    me.shake = Math.max(0, me.shake - dt * 5);
    camPos.x += (Math.random() - 0.5) * me.shake * 0.14;
    camPos.y += (Math.random() - 0.5) * me.shake * 0.14;
    camPos.z += (Math.random() - 0.5) * me.shake * 0.14;
  }
  camera.position.copy(camPos);
  camera.up.copy(up);
  camera.lookAt(focus);
  if (me.dead) camera.rotateX(-0.2);
}

const FOG_DAY = new THREE.Color('#c6d0da'), FOG_NIGHT = new THREE.Color('#8e9bad');
let mist = 0;

function updateSky(dt) {
  const t = Date.now() / 1000;
  sunDir.fromArray(sunDirection(Date.now(), sunNow));
  sun.position.copy(sunDir).multiplyScalar(200);
  tmpA.copy(camera.position).normalize();
  mist = clamp(mist + (eventOn('fog') ? dt : -dt) / 2, 0, 1);
  const thick = smooth(0, 1, mist), dark = eventOn('eclipse');
  sun.intensity += ((dark ? 0.7 : 2.6 - 1.3 * thick) - sun.intensity) * 0.05;
  ambient.intensity = 1.4 + 0.7 * thick;
  const day = dark ? 0 : smooth(-0.3, 0.3, (me.playing ? eye : tmpA).dot(sunDir));
  sky.material.uniforms.uUp.value.copy(me.playing ? eye : tmpA);
  sky.material.uniforms.uDay.value += (day - sky.material.uniforms.uDay.value) * 0.08;
  sky.material.uniforms.uTime.value = t;
  sky.material.uniforms.uMist.value = thick;
  scene.fog.color.lerpColors(FOG_NIGHT, FOG_DAY, sky.material.uniforms.uDay.value);
  const reach = me.playing ? camera.position.distanceTo(focus) : camera.position.length() - R;
  scene.fog.near = FOG_OFF[0] ** (1 - thick) * (reach + 2) ** thick;
  scene.fog.far = FOG_OFF[1] ** (1 - thick) * (reach + 13) ** thick;
  post.uniforms.uFogNear.value = scene.fog.near;
  post.uniforms.uFogFar.value = scene.fog.far;
  giant.rotation.y = t * 0.01;
  stars.material.opacity = (1 - day) * (1 - thick);
  skyGroup.position.copy(camera.position);
  updateWisps(dt, thick);
}

let lastSend = 0;
function sendPosition(now, force) {
  if (!me.playing || me.dead || me.warp === 1 || (!force && now - lastSend < 66 && !me.intent && me.glideHeld === me.glideSent)) return;
  lastSend = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'm', d: [r(me.p.x), r(me.p.y), r(me.p.z), r(me.f.x), r(me.f.y), r(me.f.z), me.intent | (me.glideHeld ? 8 : 0), me.moving ? 1 : 0] });
  me.intent = 0;
  me.glideSent = me.glideHeld;
}

function abilityState(now) {
  const label = moonPilot() ? 'Meteor storm' : me.pilot ? 'Death ray' : me.stats.dash ? 'Dash' : me.stats.turrets ? 'Plant turret' : me.stats.stasis ? 'Stasis' : me.stats.reflect ? 'Shield' : me.stats.grapple ? 'Grapple' : null;
  const span = (moonPilot() ? ASCEND.storm.every : me.pilot ? EVENTS.ship.ray.cooldown : me.stats.dash ? ABILITY.dash.cooldown : me.stats.stasis ? ABILITY.stasis.cooldown : me.stats.reflect ? ABILITY.reflect.cooldown : me.stats.grapple ? ABILITY.grapple.cooldown : ABILITY.turret.cooldown) * 1000;
  return { label: me.playing && !me.dead ? label : null, ready: clamp(1 - (me.abilityAt - now) / span, 0, 1) };
}

const pips = document.getElementById('pips'), pipJump = document.getElementById('pip-jump'), pipJumpFill = document.getElementById('pip-jump-fill');
const potato = { id: 0, mesh: null, halo: null, heated: null, pos: new THREE.Vector3(), start: new THREE.Vector3(), tossAt: -Infinity, drop: false, caught: true, beat: 0, spark: 0, count: 0, ring: null };
const potatoCount = document.getElementById('potato-count'), potatoHeat = document.getElementById('potato-heat');
const FUSE = new THREE.Vector3(0.11, 1.34, 0), SPARKS = ['#ffd34a', '#ff6a2b', '#fff6c4'];

function updatePotato(dt, now) {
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

function potatoBlast(dir, r) {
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

const pipAbility = document.getElementById('pip-ability'), pipAbilityLabel = document.getElementById('pip-ability-label');
let knownAbility = null;
const pipShown = new Map();
function pipSet(key, value, write) {
  if (pipShown.get(key) === value) return;
  pipShown.set(key, value);
  write(value);
}
function updatePips(now) {
  const mine = me.playing && !me.dead ? avatars.get(me.id) : null;
  pipSet('display', mine ? '' : 'none', (v) => { pips.style.display = v; });
  if (!mine) return;
  const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(tmpC.set(0, -1, 0).applyQuaternion(camera.quaternion), 0.55 * mine.shown));
  pipSet('left', `${x}px`, (v) => { pips.style.left = v; });
  pipSet('top', `${y + 4}px`, (v) => { pips.style.top = v; });
  const grounded = me.y === 0 && !me.pilot && !me.swimming, cooling = (now - me.landAt) / (JUMP_COOLDOWN * 1000);
  const popping = grounded && cooling >= 1 && now - me.landAt - JUMP_COOLDOWN * 1000 < 350;
  pipJump.classList.toggle('is-on', grounded && (cooling < 1 || popping));
  pipJump.classList.toggle('is-ready', popping);
  pipSet('dash', `${(clamp(cooling, 0, 1) * 100).toFixed(1)} 100`, (v) => pipJumpFill.setAttribute('stroke-dasharray', v));
  const { label, ready } = abilityState(now);
  pipAbility.classList.toggle('is-on', label !== null);
  if (label === null) return;
  if (pipAbilityLabel.textContent !== label) pipAbilityLabel.textContent = label;
  if (label !== knownAbility && !moonPilot()) {
    knownAbility = label;
    banner(`New ability: ${label}`, touch.on ? `Tap the ${label} button to use it` : 'Press Shift or right click to use it', 'reign');
  }
  pipSet('ready', ready.toFixed(3), (v) => pipAbility.style.setProperty('--p', v));
  pipAbility.classList.toggle('is-ready', ready >= 1);
}

let hudAt = 0;
function updateHud(now) {
  if (now < hudAt) return;
  hudAt = now + 100;
  const { label, ready } = abilityState(now);
  hud.setAbility(label, ready);
  sound.setMusic(!me.playing && !tour.on ? 'menu' : boss.state === 1 || boss.state === 2 ? 'boss' : eventOn('ship') ? 'ship' : eventOn('eclipse') ? 'eclipse'
    : meteors.size > 0 || eventOn('swarm') || eventOn('erupt') || eventOn('flood') || eventOn('blackhole') || eventOn('giant') || reign.mine ? 'danger' : sky.material.uniforms.uDay.value > 0.5 ? 'day' : 'night');
  const wait = me.stats.regenDelay - (now - me.hurtAt) / 1000;
  const soaking = me.playing && inPlace(places.springs, PLACES.springs.radius);
  hud.setRegen(!me.playing || me.dead || me.hp >= me.maxHp ? null : me.healing || soaking ? 'heal' : 'wait', Math.max(0, wait));
  hud.setSlowed(me.playing && !me.dead && slowShare(me.slows, now) > 0);
  hud.setBurning(Boolean(avatars.get(me.id)?.burning));
  hud.setHealth(me.hp, me.maxHp);
  const names = {
    swarm: () => 'Swarm', gravity: () => 'Low gravity', eclipse: () => 'Eclipse', bounty: (n) => `Bounty on ${n}`, ship: (n) => `${n} is flying the UFO`,
    hill: () => 'King of the hill', flood: () => 'Flood', rush: () => 'Gold rush', erupt: () => 'Eruption', ascend: (n) => `${n} is the Moon`,
    shuffle: () => 'Shuffle', fog: () => 'Fog', potato: (n) => `Hot potato: ${n}`, blackhole: () => 'Black hole', giant: (n) => `Giant: ${n}`,
  };
  const list = [];
  for (const [k, e] of timed) {
    const left = (e.until - serverNow()) / 1000;
    if (left <= 0) timed.delete(k);
    else list.push({ label: names[k](e.name), seconds: Math.ceil(left) });
  }
  hud.setEvents(list.slice(0, 3));
  hud.setCharge(me.charge > 0 ? me.charge : me.heat > 0 && !me.dead ? me.heat : null);
  const free = me.playing && !me.dead && !me.pilot && !me.offer && !me.evo;
  const lesson = coach.update(now, { active: free, touch: touch.on });
  hud.setCoach(lesson);
  const above = roster.get(rank.above), mine = roster.get(me.id);
  if (rank.passed && now > rank.passed.until) rank.passed = null;
  hud.setGoal(free ? coach.goal({
    ascend: me.ascend, mine: reign.mine, stage: reign.stage, resting: reign.resting, passed: rank.passed, place: rank.place,
    above: above && mine ? above.name : null, gap: above && mine ? above.score - mine.score + 1 : 0,
  }) : null);
  compass.classList.toggle('is-open', me.playing && !me.dead);
}

let last = performance.now();
function tick(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  if (!world) return;
  if (me.playing && now - snapAt > LAG_MS && now - lagToldAt > LAG_TOLD_MS) {
    lagToldAt = now;
    hud.toast('Slow connection');
  }
  if (me.playing) updateMe(dt, now);
  updateAvatars(dt);
  updateGiant();
  updateBlackhole(dt, now);
  updateNodes(dt);
  updateCritters(dt);
  updateTelegraphs();
  dropStaleVolleys(now);
  updateShots();
  updateMeteors();
  updatePlaces(now);
  updatePips(now);
  updateTouch(dt);
  updateClouds(dt, now);
  updateRings(dt);
  updateZips(now);
  updateShip(dt, now);
  updateTour(dt, now);
  updateVisitors(dt, now);
  updateHud(now);
  updateMoon(dt, now);
  updateLevelFx(dt);
  updateMotes(dt);
  updateParticles(dt);
  updateCamera(dt);
  fadeOccluders(dt);
  updatePotato(dt, now);
  updateBars();
  updateAim();
  updateSky(dt);
  sendPosition(now);
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(postScene, postCamera);
}
function frame(now) {
  tick(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__moonlet = { me, avatars, nodeViews, roster, shots, critters, boss, ship, keys, tour, places, tick, send, get R() { return R; } };
