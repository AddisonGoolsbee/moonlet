import * as THREE from 'three';
import {
  R, makeWorld, NODE_TYPES, CRITTER_KEYS, EVENTS, SHOT_KIND, BASE_STATS, CARD_BY_ID, SHOT_ALT, DEATH_LEVEL_KEEP, sizeOf,
} from '/shared/world.js';
import { toonMaterial, buildNodeGeometries, buildCritterGeometries, Avatar, MoonBoss } from './models.js';
import { hud } from './hud.js';

const NODE_COLOR = { pine: '#3f9d4f', oak: '#6cc24a', palm: '#58b85a', bush: '#ff4d6d', rock: '#9aa3ad', iron: '#d98b5f', gold: '#ffcf3f', crystal: '#6fe9ff' };
const CRITTER_COLOR = { blob: '#35c7b0', hopper: '#ff8ad1', golem: '#8d939c', golden: '#ffd23f', shard: '#fff3a6' };
const BIOME_COLOR = { sand: '#f3e2a4', meadow: '#93d65c', forest: '#5cb04a', high: '#a59f93', snow: '#f6fbff' };
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const SWIM_DEPTH = -1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const params = new URLSearchParams(location.search);
const lite = params.has('lite');
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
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
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uTexel; uniform float uThick;
    uniform float uNear; uniform float uFar; uniform vec3 uOutline;
    varying vec2 vUv;
    // Inverse view depth is affine across a flat surface in screen space, so its Laplacian is zero on planes and spikes at silhouettes.
    float inv(vec2 uv) {
      float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
      return (uFar + uNear - z * (uFar - uNear)) / (2.0 * uNear * uFar);
    }
    void main() {
      vec3 col = texture2D(tColor, vUv).rgb;
      vec2 o = uTexel * uThick;
      float c = inv(vUv);
      float l = inv(vUv - vec2(o.x, 0.0)), r = inv(vUv + vec2(o.x, 0.0));
      float u = inv(vUv + vec2(0.0, o.y)), d = inv(vUv - vec2(0.0, o.y));
      float nearest = max(c, max(max(l, r), max(u, d)));
      float lap = abs(l + r + u + d - 4.0 * c) / nearest;
      float edge = smoothstep(0.06, 0.16, lap) * (0.4 + 0.6 * smoothstep(0.0015, 0.004, nearest));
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
}
window.addEventListener('resize', resize);
resize();

const sunDir = new THREE.Vector3(1, 0.3, 0).normalize();
const sun = new THREE.DirectionalLight('#fff3dc', 2.6);
scene.add(sun, new THREE.AmbientLight('#b4c0ff', 1.4));

const skyGroup = new THREE.Group();
scene.add(skyGroup);
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(900, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { uUp: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: sunDir }, uDay: { value: 1 } },
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uUp; uniform vec3 uSun; uniform float uDay; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float k = smoothstep(-0.15, 0.75, dot(d, uUp));
        vec3 day = mix(vec3(0.50, 0.78, 1.0), vec3(0.07, 0.33, 0.85), k);
        vec3 night = mix(vec3(0.03, 0.05, 0.16), vec3(0.006, 0.009, 0.04), k);
        vec3 dusk = mix(vec3(0.85, 0.32, 0.16), vec3(0.08, 0.07, 0.25), k);
        vec3 col = mix(mix(night, day, uDay), dusk, (1.0 - abs(uDay * 2.0 - 1.0)) * 0.45);
        float s = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.85, 0.6) * (pow(s, 700.0) * 4.0 + pow(s, 24.0) * 0.22);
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
let leaderId = 0;
let serverOffset = 0;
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

const ground = (v) => Math.max(world.height(v.x, v.y, v.z), 0);

function buildPlanet() {
  const geo = new THREE.IcosahedronGeometry(1, lite ? 28 : 44);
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
  scene.add(new THREE.Mesh(geo, toonMaterial({ vertexColors: true })));
  scene.add(new THREE.Mesh(new THREE.IcosahedronGeometry(R, 24), toonMaterial({ color: '#35a7ef', transparent: true, opacity: 0.84 })));
}

const TREES = new Set(['pine', 'oak', 'palm']);

function buildNodes() {
  nodeGeos = buildNodeGeometries();
  propMaterial = toonMaterial({ vertexColors: true });
  const keyOf = (n) => (n.type === 'pine' && n.snowy ? 'pineSnow' : n.type);
  const counts = {};
  for (const n of world.nodes) counts[keyOf(n)] = (counts[keyOf(n)] || 0) + 1;
  const meshes = {}, next = {};
  for (const key of Object.keys(counts)) {
    meshes[key] = new THREE.InstancedMesh(nodeGeos[key], propMaterial, counts[key]);
    meshes[key].frustumCulled = false;
    next[key] = 0;
    scene.add(meshes[key]);
  }
  const trees = world.nodes.filter((n) => TREES.has(n.type));
  const stumps = new THREE.InstancedMesh(nodeGeos.stump, propMaterial, trees.length);
  stumps.frustumCulled = false;
  scene.add(stumps);
  let stumpIndex = 0;
  for (const n of world.nodes) {
    const key = keyOf(n), dir = new THREE.Vector3(n.x, n.y, n.z);
    const view = {
      node: n,
      type: NODE_TYPES[n.type],
      tree: TREES.has(n.type),
      mesh: meshes[key],
      index: next[key]++,
      dir,
      pos: dir.clone().multiplyScalar(R + n.h - 0.1),
      quat: new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir).multiply(tmpQ.setFromAxisAngle(Y_AXIS, n.yaw)),
      scale: n.scale,
      hp: NODE_TYPES[n.type].hp,
      grow: 1,
      growTo: 1,
      wob: 0,
    };
    nodeViews.push(view);
    writeNode(view);
    if (view.tree) stumps.setMatrixAt(stumpIndex++, tmpM.compose(view.pos, view.quat, tmpS.setScalar(n.scale)));
  }
}

function writeNode(v) {
  const g = v.grow, back = 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
  const s = Math.max(0.0001, v.scale * (v.growTo === 1 ? back : g) * (1 + 0.1 * v.wob * Math.sin(v.wob * 20)));
  tmpQ2.setFromAxisAngle(tmpA.set(1, 0, 0), 0.14 * v.wob * Math.sin(v.wob * 26));
  v.mesh.setMatrixAt(v.index, tmpM.compose(v.pos, tmpQ.copy(v.quat).multiply(tmpQ2), tmpS.setScalar(s)));
  v.mesh.instanceMatrix.needsUpdate = true;
}

function setNodeHp(v, hp) {
  const was = v.hp;
  v.hp = hp;
  if (hp <= 0 && was > 0) {
    v.growTo = 0;
    burst(tmpA.copy(v.pos).addScaledVector(v.dir, 1.2), v.dir, NODE_COLOR[v.node.type], 16, 6);
    sfx.crack(nearness(v.dir));
  } else if (hp > 0 && was <= 0) {
    v.growTo = 1;
  } else {
    v.wob = 1;
  }
  liveNodes.add(v);
}

function updateNodes(dt) {
  for (const v of liveNodes) {
    v.wob = Math.max(0, v.wob - dt * 2.8);
    if (v.grow < v.growTo) v.grow = Math.min(v.growTo, v.grow + dt * 1.6);
    else if (v.grow > v.growTo) v.grow = Math.max(v.growTo, v.grow - dt * 7);
    writeNode(v);
    if (v.wob === 0 && v.grow === v.growTo) liveNodes.delete(v);
  }
}

const P_MAX = 320;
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

let audio = null;
function tone(freq, dur, type, vol, slide) {
  if (!audio || vol <= 0.004) return;
  const t = audio.currentTime, osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + dur);
}
function noise(dur, vol, cutoff) {
  if (!audio || vol <= 0.004) return;
  const t = audio.currentTime, len = Math.floor(audio.sampleRate * dur);
  const buf = audio.createBuffer(1, len, audio.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain();
  src.buffer = buf;
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  gain.gain.value = vol;
  src.connect(filter).connect(gain).connect(audio.destination);
  src.start(t);
}
const sfx = {
  fire: (v = 1) => { tone(620, 0.09, 'square', 0.05 * v, -420); noise(0.04, 0.12 * v, 2600); },
  thud: (v = 1) => { noise(0.06, 0.3 * v, 1100); tone(170, 0.07, 'triangle', 0.16 * v, -80); },
  crack: (v = 1) => { noise(0.14, 0.4 * v, 1800); tone(120, 0.14, 'triangle', 0.2 * v, -60); },
  hitmark: () => tone(1250, 0.05, 'square', 0.05, 300),
  xp: () => tone(880, 0.07, 'sine', 0.07, 420),
  hurt: () => { tone(220, 0.18, 'sawtooth', 0.14, -130); noise(0.08, 0.25, 1200); },
  level: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.16, 'triangle', 0.14, 0), i * 75)),
  card: () => { tone(700, 0.08, 'triangle', 0.12, 300); setTimeout(() => tone(1050, 0.14, 'triangle', 0.12, 0), 80); },
  boom: (v = 1) => { noise(0.5, 0.7 * v, 500); tone(70, 0.5, 'sine', 0.5 * v, -35); },
  alarm: () => [0, 260, 520].forEach((d) => setTimeout(() => tone(440, 0.2, 'sawtooth', 0.1, 220), d)),
  roar: () => { tone(95, 1.1, 'sawtooth', 0.28, -50); noise(0.9, 0.3, 400); },
  chime: () => [1175, 1568, 2093].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'sine', 0.1, 0), i * 110)),
  dead: () => tone(300, 0.5, 'sawtooth', 0.16, -250),
};

const me = {
  id: 0,
  playing: false,
  dead: false,
  p: new THREE.Vector3(0, 1, 0),
  f: new THREE.Vector3(0, 0, 1),
  c: new THREE.Vector3(0, 0, 1),
  y: 0,
  vy: 0,
  pitch: 0.5,
  dist: 11,
  camDist: 11,
  moving: false,
  level: 1,
  hp: 100,
  maxHp: 100,
  stats: { ...BASE_STATS },
  offer: null,
  lastFire: 0,
  shake: 0,
  warnedSelfHit: false,
};

function tangentize(v, up) {
  return v.addScaledVector(up, -v.dot(up)).normalize();
}

function anyTangent(up, out) {
  out.crossVectors(up, Math.abs(up.y) < 0.9 ? Y_AXIS : tmpC.set(1, 0, 0));
  return out.normalize();
}

const nearness = (dir) => (me.playing ? clamp(1 - (me.p.distanceTo(dir) * R) / 30, 0, 1) : 0);

function orient(object, up, forward) {
  tmpD.crossVectors(up, forward);
  object.quaternion.setFromRotationMatrix(tmpM.makeBasis(tmpD, up, forward));
}

function addAvatar(info) {
  const av = new Avatar({ hue: info.hue, name: info.name });
  av.setTint(tmpColor.setHSL(info.hue / 360, 0.85, 0.6));
  scene.add(av.group);
  const a = { id: info.id, av, p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), tp: new THREE.Vector3(0, 1, 0), tf: new THREE.Vector3(0, 0, 1), y: 0, ty: 0, mv: 0, recoil: 0, hp: info.maxHp, dead: false, prot: false, fresh: true, size: 1 };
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
  leaderId = rows.length && rows[0].score > 0 ? rows[0].id : 0;
  for (const info of list) {
    const a = avatars.get(info.id);
    if (!a) continue;
    a.av.setName(`${info.name} · ${info.level}`);
    a.av.setCrown(info.id === leaderId);
    a.size = sizeOf(info.level);
  }
  hud.setLeaderboard(rows.map((r) => ({ id: r.id, name: r.name, level: r.level, score: r.score })), me.id);
  if (!me.playing) hud.setStatus(list.length === 1 ? '1 explorer on the planet' : `${list.length} explorers on the planet`);
}

function applySnapshot(m) {
  serverOffset += (m.now - performance.now() - serverOffset) * 0.1;
  for (const r of m.p) {
    const id = r[0];
    let a = avatars.get(id);
    if (!a) {
      const info = roster.get(id);
      if (!info) continue;
      a = addAvatar(info);
    }
    const info = roster.get(id);
    const hp = r[9], dead = (r[10] & 1) === 1, prot = (r[10] & 2) === 2;
    if (hp !== a.hp) {
      a.hp = hp;
      if (info) a.av.setHp(clamp(hp / info.maxHp, 0, 1));
    }
    if (prot !== a.prot) {
      a.prot = prot;
      a.av.setProtected(prot);
    }
    a.dead = dead;
    a.av.group.visible = !dead;
    if (id === me.id) continue;
    a.tp.set(r[1], r[2], r[3]).normalize();
    a.tf.set(r[4], r[5], r[6]);
    a.ty = r[7];
    a.mv = r[8];
    if (a.fresh) {
      a.p.copy(a.tp);
      a.f.copy(a.tf);
      a.fresh = false;
    }
  }
  applyCritters(m.c);
  applyBoss(m.b);
}

const SHOT_MAX = 700;
const shotMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff' }), SHOT_MAX);
shotMesh.frustumCulled = false;
shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
shotMesh.setColorAt(0, tmpColor.set('#ffffff'));
shotMesh.count = 0;
scene.add(shotMesh);

function shotColor(owner, kind, out) {
  if (kind === SHOT_KIND.boss) return out.set('#ff3b2f');
  const info = roster.get(owner);
  return out.setHSL((info ? info.hue : 50) / 360, 0.9, kind === SHOT_KIND.mine ? 0.35 : 0.62);
}

function addShot(r) {
  const s = {
    id: r[0], owner: r[1], p0: new THREE.Vector3(r[2], r[3], r[4]), d: new THREE.Vector3(r[5], r[6], r[7]),
    sp: r[8], rg: r[9], r: r[10], t0: r[11], kind: r[12], end: Infinity, hit: false, color: new THREE.Color(),
  };
  shotColor(s.owner, s.kind, s.color);
  shots.set(s.id, s);
  const a = avatars.get(s.owner);
  if (a) a.recoil = 1;
  if (s.owner !== me.id) {
    const v = nearness(s.p0);
    if (s.kind === SHOT_KIND.boss) sfx.thud(v * 0.5);
    else sfx.fire(v * 0.45);
  }
}

function shotImpact(s, dist, big) {
  const a = dist / R;
  tmpA.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
  const up = tmpB.copy(tmpA);
  tmpA.multiplyScalar(R + ground(tmpA) + SHOT_ALT);
  burst(tmpA, up, s.color, big ? 7 : 4, 4);
  if (boss.state === 2 && up.distanceTo(boss.dir) * R < EVENTS.moon.radius + 2) moon.flash();
}

function updateShots() {
  const now = serverNow();
  let n = 0;
  for (const s of shots.values()) {
    const age = (now - s.t0) / 1000;
    const mine = s.kind === SHOT_KIND.mine;
    const dist = mine ? 0 : s.sp * age;
    const done = mine ? age > 20 || s.end !== Infinity : dist >= Math.min(s.rg, s.end);
    if (done) {
      if (s.hit) shotImpact(s, mine ? 0 : s.end, true);
      shots.delete(s.id);
      continue;
    }
    if (n >= SHOT_MAX || age < 0) continue;
    const a = dist / R;
    tmpA.copy(s.p0).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
    tmpB.copy(s.p0).multiplyScalar(-Math.sin(a)).addScaledVector(s.d, Math.cos(a));
    tmpC.copy(tmpA).multiplyScalar(R + ground(tmpA) + (mine ? 0.35 : SHOT_ALT));
    tmpD.crossVectors(tmpA, tmpB);
    tmpQ.setFromRotationMatrix(tmpM.makeBasis(tmpD, tmpA, tmpB));
    const pulse = mine ? 1 + Math.sin(now / 120) * 0.15 : 1;
    tmpS.set(s.r * pulse, s.r * pulse, s.r * (mine ? pulse : 2.6));
    shotMesh.setMatrixAt(n, tmpM.compose(tmpC, tmpQ, tmpS));
    shotMesh.setColorAt(n, s.color);
    n++;
  }
  shotMesh.count = n;
  shotMesh.instanceMatrix.needsUpdate = true;
  shotMesh.instanceColor.needsUpdate = true;
}

const CRITTER_MAX = 48;
const critterMeshes = {};

function buildCritters() {
  const geos = { ...buildCritterGeometries(), shard: nodeGeos.shard };
  for (const key of CRITTER_KEYS) {
    const mesh = new THREE.InstancedMesh(geos[key], propMaterial, CRITTER_MAX);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, tmpColor.set('#ffffff'));
    mesh.count = 0;
    scene.add(mesh);
    critterMeshes[key] = mesh;
  }
}

function applyCritters(rows) {
  const seen = new Set();
  for (const r of rows) {
    seen.add(r[0]);
    let c = critters.get(r[0]);
    if (!c) {
      c = { id: r[0], key: CRITTER_KEYS[r[1]], p: new THREE.Vector3(r[2], r[3], r[4]), f: new THREE.Vector3(r[5], r[6], r[7]), tp: new THREE.Vector3(), tf: new THREE.Vector3(), hp: r[8], flash: 0, t: Math.random() * 10, grow: 0 };
      critters.set(c.id, c);
    }
    c.tp.set(r[2], r[3], r[4]);
    c.tf.set(r[5], r[6], r[7]);
    if (r[8] < c.hp) c.flash = 1;
    c.hp = r[8];
  }
  for (const id of [...critters.keys()]) if (!seen.has(id)) critters.delete(id);
}

function updateCritters(dt) {
  const counts = {};
  for (const key of CRITTER_KEYS) counts[key] = 0;
  const k = 1 - Math.exp(-10 * dt);
  for (const c of critters.values()) {
    const moved = c.p.distanceTo(c.tp) * R;
    c.p.lerp(c.tp, k).normalize();
    c.f.lerp(c.tf, k);
    tangentize(c.f, c.p);
    c.t += dt * (1 + Math.min(moved, 1) * 6);
    c.flash = Math.max(0, c.flash - dt * 6);
    c.grow = Math.min(1, c.grow + dt * 3);
    const i = counts[c.key];
    if (i >= CRITTER_MAX) continue;
    let hop = 0, sy = 1;
    if (c.key === 'blob') sy = 1 + Math.sin(c.t * 5) * 0.1;
    else if (c.key === 'hopper' || c.key === 'golden') hop = Math.abs(Math.sin(c.t * 4)) * 0.6;
    else if (c.key === 'golem') sy = 1 + Math.sin(c.t * 2) * 0.03;
    else hop = 0.15 + Math.sin(c.t * 2) * 0.12;
    tmpC.copy(c.p).multiplyScalar(R + ground(c.p) + hop);
    tmpD.crossVectors(c.p, c.f);
    tmpQ.setFromRotationMatrix(tmpM.makeBasis(tmpD, c.p, c.f));
    const g = c.grow * (1 + c.flash * 0.18);
    tmpS.set(g * (2 - sy), g * sy, g * (2 - sy));
    const mesh = critterMeshes[c.key];
    mesh.setMatrixAt(i, tmpM.compose(tmpC, tmpQ, tmpS));
    mesh.setColorAt(i, tmpColor.setScalar(1 + c.flash * 2.5));
    counts[c.key] = i + 1;
  }
  for (const key of CRITTER_KEYS) {
    const mesh = critterMeshes[key];
    mesh.count = counts[key];
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
}

const boss = { state: 0, dir: new THREE.Vector3(0, 1, 0), heading: new THREE.Vector3(1, 0, 0), hp: 0, maxHp: 1, awake: 0, hiddenUntil: 0, scale: 2.2 };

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
  if (boss.state === 3) hud.hideBoss();
  else hud.setBoss('The Moon', boss.hp, boss.maxHp);
}

function updateMoon(dt, now) {
  const t = Date.now() / 1000, m = t * ((Math.PI * 2) / 140);
  const landed = boss.state === 1 || boss.state === 2;
  if (landed) tmpA.copy(boss.dir).multiplyScalar(R + ground(boss.dir) + EVENTS.moon.radius + 1.5 + Math.sin(t * 1.3) * 0.4);
  else tmpA.set(Math.cos(m) * 210, Math.sin(m * 0.7) * 60, Math.sin(m) * 210);
  moon.group.visible = now >= boss.hiddenUntil;
  const k = 1 - Math.exp(-dt * (boss.state === 2 ? 5 : 1.1));
  moon.group.position.lerp(tmpA, k);
  boss.scale += ((landed ? 1 : 2.2) - boss.scale) * k;
  moon.group.scale.setScalar(boss.scale);
  boss.awake += ((landed ? 1 : 0) - boss.awake) * Math.min(1, dt * 1.6);
  moon.setAwake(boss.awake);
  tmpB.copy(moon.group.position).normalize();
  if (!landed) boss.heading.applyAxisAngle(tmpB, dt * 0.1);
  tangentize(boss.heading, tmpB);
  orient(moon.group, tmpB, boss.heading);
  moon.update(dt);
}

const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
const discGeo = new THREE.CircleGeometry(1, 40);

function addMeteor(m) {
  const dir = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize();
  const base = R + ground(dir) + 0.3;
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ff4a2e', transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
  const disc = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color: '#ff4a2e', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
  const rock = new THREE.Mesh(nodeGeos.rock, propMaterial);
  for (const mesh of [ring, disc]) {
    mesh.position.copy(dir).multiplyScalar(base);
    mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
    scene.add(mesh);
  }
  ring.scale.setScalar(EVENTS.meteor.radius);
  rock.scale.setScalar(1.6);
  scene.add(rock);
  meteors.set(m.id, { dir, base, ring, disc, rock, at: m.at, from: m.at - EVENTS.meteor.warn * 1000 });
}

function updateMeteors() {
  const now = serverNow();
  for (const [id, m] of meteors) {
    const k = clamp((now - m.from) / (m.at - m.from), 0, 1);
    m.disc.scale.setScalar(Math.max(0.01, k * EVENTS.meteor.radius));
    m.ring.material.opacity = 0.55 + Math.sin(now / 60) * 0.3;
    m.rock.position.copy(m.dir).multiplyScalar(m.base + (1 - k) * 70);
    m.rock.rotation.set(now / 300, now / 210, 0);
    if (Math.random() < 0.5) burst(m.rock.position, m.dir, '#ff9a3d', 1, 2);
    if (now < m.at) continue;
    tmpA.copy(m.dir).multiplyScalar(m.base + 0.5);
    burst(tmpA, m.dir, '#ff7a2e', 22, 9, 1.6);
    burst(tmpA, m.dir, '#8d939c', 12, 6, 1.3);
    const v = nearness(m.dir);
    sfx.boom(v);
    me.shake = Math.max(me.shake, v * 2.2);
    for (const mesh of [m.ring, m.disc]) {
      scene.remove(mesh);
      mesh.material.dispose();
    }
    scene.remove(m.rock);
    meteors.delete(id);
  }
}

const beam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
  new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
);
beam.visible = false;
scene.add(beam);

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

function updateAim() {
  aimLine.visible = me.playing && !me.dead;
  if (!aimLine.visible) return;
  const pos = aimGeo.attributes.position;
  tmpD.crossVectors(me.c, me.p);
  for (let i = 0; i <= AIM_SEGMENTS; i++) {
    const a = (1.4 + i * 0.75) / R;
    tmpA.copy(me.p).multiplyScalar(Math.cos(a)).addScaledVector(me.c, Math.sin(a));
    tmpB.copy(tmpA).multiplyScalar(R + ground(tmpA) + 0.3);
    const w = 0.07 * (1 - i / (AIM_SEGMENTS + 4));
    pos.setXYZ(i * 2, tmpB.x - tmpD.x * w, tmpB.y - tmpD.y * w, tmpB.z - tmpD.z * w);
    pos.setXYZ(i * 2 + 1, tmpB.x + tmpD.x * w, tmpB.y + tmpD.y * w, tmpB.z + tmpD.z * w);
  }
  pos.needsUpdate = true;
}

function screenPoint(v) {
  tmpB.copy(v).project(camera);
  return [(tmpB.x * 0.5 + 0.5) * window.innerWidth, (-tmpB.y * 0.5 + 0.5) * window.innerHeight];
}

function pointAt(kind, dir, show) {
  if (!(show && me.playing && me.p.distanceTo(dir) * R > 14)) {
    hud.setPointer(kind, 0, 0, 0, false);
    return;
  }
  tmpA.copy(dir).sub(me.p);
  tangentize(tmpA, me.p);
  tmpB.crossVectors(me.c, me.p);
  const angle = Math.atan2(tmpA.dot(tmpB), tmpA.dot(me.c));
  const w = window.innerWidth, h = window.innerHeight;
  hud.setPointer(kind, w / 2 + Math.sin(angle) * w * 0.3, h / 2 - Math.cos(angle) * h * 0.34, (angle * 180) / Math.PI, true);
}

function applyMe(m) {
  const leveled = m.level > me.level;
  Object.assign(me, { level: m.level, hp: m.hp, maxHp: m.maxHp, stats: m.stats, offer: m.offer });
  hud.setHealth(m.hp, m.maxHp);
  hud.setXp(m.level, m.xp, m.need);
  const counts = new Map();
  for (const id of m.cards) counts.set(id, (counts.get(id) || 0) + 1);
  hud.setBuild([...counts].map(([id, count]) => ({ id, name: CARD_BY_ID[id].name, rarity: CARD_BY_ID[id].rarity, count })));
  if (m.offer) hud.showCards(m.offer.map((id) => ({ id, name: CARD_BY_ID[id].name, desc: CARD_BY_ID[id].desc, rarity: CARD_BY_ID[id].rarity })));
  else hud.hideCards();
  if (leveled) {
    sfx.level();
    const mine = avatars.get(me.id);
    if (mine) burst(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 1.5), me.p, '#ffe066', 20, 6);
  }
}

function pick(i) {
  if (!me.offer || !me.playing) return;
  send({ t: 'pick', i });
  sfx.card();
}

const handlers = {
  hello(m) {
    serverOffset = m.now - performance.now();
    world = makeWorld(m.seed);
    buildPlanet();
    buildNodes();
    buildCritters();
    for (const [id, hp] of m.nodes) {
      const v = nodeViews[id];
      v.hp = hp;
      if (hp <= 0) {
        v.grow = v.growTo = 0;
        writeNode(v);
      }
    }
    applyRoster(m.roster);
    for (const r of m.shots) addShot(r);
    applyCritters(m.critters);
    applyBoss(m.boss);
    const auto = params.get('name');
    if (auto) send({ t: 'join', name: auto });
  },
  you(m) {
    me.id = m.id;
    me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
    anyTangent(me.p, me.f);
    me.c.copy(me.f);
    me.playing = true;
    me.dead = false;
    hud.hideStart();
    hud.setPlaying(true);
    const info = roster.get(me.id);
    if (info && !avatars.has(me.id)) addAvatar(info);
  },
  me: applyMe,
  s: applySnapshot,
  roster: (m) => applyRoster(m.r),
  sh(m) {
    for (const r of m.s) addShot(r);
  },
  sx(m) {
    const s = shots.get(m.id);
    if (!s) return;
    s.end = m.dist;
    s.hit = m.hit === 1;
  },
  sp(m) {
    const s = shots.get(m.id);
    if (s) shotImpact(s, m.dist, false);
  },
  n(m) {
    setNodeHp(nodeViews[m.id], m.hp);
  },
  hurt(m) {
    const a = avatars.get(m.id);
    if (a) a.av.flash();
    if (m.id === me.id) {
      hud.flashHurt();
      sfx.hurt();
      me.shake = Math.max(me.shake, 1);
      if (m.by === me.id && !me.warnedSelfHit) {
        me.warnedSelfHit = true;
        hud.toast('That was your own shot, back from a lap of the planet');
      }
    } else if (m.by === me.id && a) {
      const [x, y] = screenPoint(tmpA.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
      hud.floater(String(m.n), x + (Math.random() - 0.5) * 24, y, 'hit');
      sfx.hitmark();
    }
  },
  xp(m) {
    const mine = avatars.get(me.id);
    if (!mine) return;
    const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 3));
    hud.floater(`+${m.n} xp`, x + (Math.random() - 0.5) * 60, y, 'xp');
    sfx.xp();
  },
  dead(m) {
    const a = avatars.get(m.id), info = roster.get(m.id);
    if (a) {
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#ffffff', 20, 6);
      a.dead = true;
      a.av.group.visible = false;
    }
    if (info) hud.killFeed(m.by === m.id ? `${info.name} was caught by their own shot` : `${m.byName} knocked out ${info.name}`);
    if (m.id === me.id) {
      me.dead = true;
      sfx.dead();
      hud.hideCards();
      hud.showDeath(m.byName, 3.5, Math.max(1, Math.floor(me.level * DEATH_LEVEL_KEEP)));
    }
  },
  spawn(m) {
    if (m.id === me.id) {
      me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
      tangentize(me.f, me.p);
      tangentize(me.c, me.p);
      me.dead = false;
      hud.hideDeath();
      return;
    }
    const a = avatars.get(m.id);
    if (a) a.fresh = true;
  },
  cx(m) {
    const c = critters.get(m.id);
    if (!c) return;
    if (m.by) {
      burst(tmpA.copy(c.p).multiplyScalar(R + ground(c.p) + 0.8), c.p, CRITTER_COLOR[c.key], c.key === 'golem' ? 26 : 12, 6, c.key === 'golem' ? 1.6 : 1);
      sfx.crack(nearness(c.p) * 0.8);
    }
    critters.delete(m.id);
  },
  met: addMeteor,
  ev(m) {
    if (m.k === 'meteor') {
      hud.banner('Meteor shower', 'Stay out of the red rings', 'meteor');
      sfx.alarm();
    } else if (m.k === 'gold') {
      hud.banner('Something golden is loose', 'Catch it for a huge payout', 'gold');
      sfx.chime();
    } else if (m.k === 'moon') {
      hud.banner('The moon is waking up', 'It is coming down. Everyone shoot it.', 'moon');
      sfx.roar();
    } else if (m.k === 'moondead') {
      hud.banner('The moon is down', `${m.byName} hit it hardest`, 'good');
      tmpC.copy(moon.group.position).normalize();
      burst(moon.group.position, tmpC, '#ffffff', 60, 14, 2.4);
      burst(moon.group.position, tmpC, '#ffd84a', 40, 10, 2);
      sfx.boom(1);
      me.shake = 2.5;
      boss.hiddenUntil = performance.now() + 15000;
      moon.group.position.set(210, 60, 0);
    } else if (m.k === 'moongone') {
      hud.toast('The moon went back to sleep');
    }
  },
};

const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
const send = (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
hud.setStatus('Connecting…');
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  handlers[m.t](m);
};
ws.onclose = () => {
  me.playing = false;
  hud.setPlaying(false);
  hud.hideDeath();
  hud.hideCards();
  hud.showStart();
  hud.setStatus('Disconnected. Reload to rejoin.');
};

hud.setPlaying(false);
hud.showStart();
hud.onPlay((name) => {
  audio = audio || new AudioContext();
  if (!me.playing) send({ t: 'join', name });
});
hud.onPick(pick);

const keys = new Set();
let mouseFire = false, yawDelta = 0;
const PICK_KEYS = { Digit1: 0, Digit2: 1, Digit3: 2 };
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || !me.playing) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (!e.repeat && e.code in PICK_KEYS) pick(PICK_KEYS[e.code]);
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); mouseFire = false; });
canvas.addEventListener('mousedown', (e) => {
  if (!me.playing) return;
  if (document.pointerLockElement !== canvas) {
    const lock = canvas.requestPointerLock();
    if (lock) lock.catch(() => {});
  }
  if (e.button === 0) mouseFire = true;
});
window.addEventListener('mouseup', () => { mouseFire = false; });
window.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  yawDelta -= e.movementX * 0.0026;
  me.pitch = clamp(me.pitch + e.movementY * 0.002, 0.08, 1.25);
});
canvas.addEventListener('wheel', (e) => { me.dist = clamp(me.dist * (1 + Math.sign(e.deltaY) * 0.08), 6, 20); }, { passive: true });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const moveDir = new THREE.Vector3(), rightDir = new THREE.Vector3(), nextP = new THREE.Vector3();

function stepTo(dir, ang) {
  nextP.copy(me.p).multiplyScalar(Math.cos(ang)).addScaledVector(dir, Math.sin(ang)).normalize();
  for (const v of nodeViews) {
    if (v.hp <= 0) continue;
    const rad = (v.type.radius * v.scale + 0.3) / R;
    tmpA.copy(nextP).sub(v.dir);
    const len = tmpA.length();
    if (len < rad && len > 1e-7) nextP.copy(v.dir).addScaledVector(tmpA, rad / len).normalize();
  }
  me.p.copy(nextP);
}

function updateMe(dt, now) {
  const turn = (keys.has('ArrowLeft') || keys.has('KeyQ') ? 1 : 0) - (keys.has('ArrowRight') || keys.has('KeyE') ? 1 : 0);
  const yaw = yawDelta + turn * 1.6 * dt;
  yawDelta = 0;
  if (yaw) me.c.applyAxisAngle(me.p, yaw);
  me.pitch = clamp(me.pitch + ((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * dt, 0.08, 1.25);
  tangentize(me.c, me.p);

  me.moving = false;
  if (!me.dead) {
    const iz = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const ix = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    if (ix || iz) {
      rightDir.crossVectors(me.c, me.p);
      moveDir.copy(me.c).multiplyScalar(iz).addScaledVector(rightDir, ix).normalize();
      const swimming = world.height(me.p.x, me.p.y, me.p.z) < -0.3;
      stepTo(moveDir, (me.stats.moveSpeed * (swimming ? 0.6 : 1) * dt) / R);
      me.moving = true;
    }
    tangentize(me.c, me.p);
    me.f.lerp(me.c, 1 - Math.exp(-18 * dt));
    tangentize(me.f, me.p);

    if (keys.has('Space') && me.y === 0) me.vy = me.stats.jump;
    if ((mouseFire || keys.has('KeyF')) && now - me.lastFire >= 1000 / me.stats.fireRate) {
      me.lastFire = now;
      send({ t: 'fire', d: [me.c.x, me.c.y, me.c.z].map((v) => Math.round(v * 10000) / 10000) });
      sfx.fire();
      me.shake = Math.max(me.shake, 0.18);
    }
  }
  if (me.y > 0 || me.vy > 0) {
    me.vy -= 22 * dt;
    me.y = Math.max(0, me.y + me.vy * dt);
    if (me.y === 0) me.vy = 0;
  }
}

function updateAvatars(dt) {
  const k = 1 - Math.exp(-12 * dt);
  beam.visible = false;
  for (const a of avatars.values()) {
    const mine = a.id === me.id;
    if (mine) {
      a.p.copy(me.p);
      a.f.copy(me.f);
      a.y = me.y;
    } else {
      a.p.lerp(a.tp, k).normalize();
      a.f.lerp(a.tf, k);
      tangentize(a.f, a.p);
      a.y += (a.ty - a.y) * k;
    }
    a.recoil = Math.max(0, a.recoil - dt * 7);
    a.av.group.position.copy(a.p).multiplyScalar(R + Math.max(world.height(a.p.x, a.p.y, a.p.z), SWIM_DEPTH) + a.y);
    orient(a.av.group, a.p, a.f);
    a.av.group.scale.setScalar(a.av.group.scale.x + (a.size - a.av.group.scale.x) * Math.min(1, dt * 4));
    a.av.update(dt, { moving: mine ? me.moving : a.mv === 1, recoil: a.recoil });
    if (a.id === leaderId && !a.dead && !mine) {
      beam.visible = true;
      beam.position.copy(a.p).multiplyScalar(R + ground(a.p) + 36);
      beam.quaternion.setFromUnitVectors(Y_AXIS, a.p);
    }
  }
  const leader = avatars.get(leaderId);
  pointAt('crown', leader ? leader.p : me.p, Boolean(leader) && leaderId !== me.id && !leader.dead);
  pointAt('boss', boss.dir, boss.state === 1 || boss.state === 2);
}

const focus = new THREE.Vector3(), camPos = new THREE.Vector3();
let attract = 0;

function clearDistance() {
  let limit = me.dist;
  const cp = Math.cos(me.pitch);
  rightDir.crossVectors(me.c, me.p);
  for (const v of nodeViews) {
    if (v.hp <= 0 || !v.tree) continue;
    tmpA.copy(v.dir).sub(me.p);
    const back = -tmpA.dot(me.c) * R, side = Math.abs(tmpA.dot(rightDir)) * R;
    if (back > 0.6 && back < cp * me.dist + 0.5 && side < 1.5) limit = Math.min(limit, Math.max(4, (back - 0.9) / cp));
  }
  return limit;
}

function updateCamera(dt) {
  if (!me.playing) {
    attract += dt * 0.07;
    camera.position.set(Math.cos(attract) * R * 2.7, R * 0.8, Math.sin(attract) * R * 2.7);
    camera.up.copy(Y_AXIS);
    camera.lookAt(0, 0, 0);
    return;
  }
  const up = me.p;
  me.camDist += (clearDistance() - me.camDist) * Math.min(1, dt * 8);
  focus.copy(up).multiplyScalar(R + Math.max(world.height(up.x, up.y, up.z), SWIM_DEPTH) + me.y * 0.5 + 3.3);
  camPos.copy(focus).addScaledVector(me.c, -Math.cos(me.pitch) * me.camDist).addScaledVector(up, Math.sin(me.pitch) * me.camDist);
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
}

function updateSky() {
  const t = Date.now() / 1000;
  const a = t * ((Math.PI * 2) / 360);
  sunDir.set(Math.cos(a), 0.3, Math.sin(a)).normalize();
  sun.position.copy(sunDir).multiplyScalar(200);
  tmpA.copy(camera.position).normalize();
  const day = smooth(-0.3, 0.3, (me.playing ? me.p : tmpA).dot(sunDir));
  sky.material.uniforms.uUp.value.copy(me.playing ? me.p : tmpA);
  sky.material.uniforms.uDay.value = day;
  stars.material.opacity = 1 - day;
  skyGroup.position.copy(camera.position);
}

let lastSend = 0;
function sendPosition(now) {
  if (!me.playing || me.dead || now - lastSend < 66) return;
  lastSend = now;
  const r = (v) => Math.round(v * 10000) / 10000;
  send({ t: 'm', d: [r(me.p.x), r(me.p.y), r(me.p.z), r(me.f.x), r(me.f.y), r(me.f.z), r(me.y), me.moving ? 1 : 0] });
}

let last = performance.now();
function tick(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  if (!world) return;
  if (me.playing) updateMe(dt, now);
  updateAvatars(dt);
  updateNodes(dt);
  updateCritters(dt);
  updateShots();
  updateMeteors();
  updateMoon(dt, now);
  updateParticles(dt);
  updateCamera(dt);
  updateAim();
  updateSky();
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

window.__moonlet = { me, avatars, nodeViews, roster, shots, critters, boss, keys, tick };
