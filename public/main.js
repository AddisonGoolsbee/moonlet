import * as THREE from 'three';
import { R, makeWorld, NODE_TYPES, UPGRADES, SWING_MS, REACH, PVP_REACH, BASE_SPEED, BOOT_SPEED, WADE_LIMIT } from '/shared/world.js';
import { toonMaterial, buildNodeGeometries, Avatar } from './models.js';
import { hud } from './hud.js';

const RES_COLOR = { wood: '#a8693d', stone: '#9aa3ad', berry: '#ff4d6d', iron: '#d98b5f', gold: '#ffcf3f', crystal: '#6fe9ff' };
const BIOME_COLOR = { sand: '#f3e2a4', meadow: '#93d65c', forest: '#5cb04a', high: '#a59f93', snow: '#f6fbff' };
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const params = new URLSearchParams(location.search);
const lite = params.has('lite');
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 2000);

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
scene.add(sun, new THREE.AmbientLight('#aab8ff', 1.1));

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
        vec3 night = mix(vec3(0.02, 0.03, 0.12), vec3(0.004, 0.006, 0.03), k);
        vec3 dusk = mix(vec3(1.0, 0.30, 0.10), vec3(0.08, 0.07, 0.25), k);
        vec3 col = mix(mix(night, day, uDay), dusk, (1.0 - abs(uDay * 2.0 - 1.0)) * 0.6);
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

const moonGeo = new THREE.IcosahedronGeometry(11, 1);
moonGeo.computeVertexNormals();
const moon = new THREE.Mesh(moonGeo, toonMaterial({ color: '#dfe2f2' }));
scene.add(moon);

let world = null;
const nodeViews = [];
const liveNodes = new Set();
const bags = new Map();
const avatars = new Map();
const roster = new Map();
let propMaterial = null;
let nodeGeos = null;

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpS = new THREE.Vector3();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();

function hash(i) {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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
    if (TREES.has(n.type)) stumps.setMatrixAt(stumpIndex++, tmpM.compose(view.pos, view.quat, tmpS.setScalar(n.scale)));
  }
}

function writeNode(v) {
  const g = v.grow, back = 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
  const s = Math.max(0.0001, v.scale * (v.growTo === 1 ? back : g) * (1 + 0.1 * v.wob * Math.sin(v.wob * 20)));
  tmpQ2.setFromAxisAngle(tmpA.set(1, 0, 0), 0.14 * v.wob * Math.sin(v.wob * 26));
  v.mesh.setMatrixAt(v.index, tmpM.compose(v.pos, tmpQ.copy(v.quat).multiply(tmpQ2), tmpS.setScalar(s)));
  v.mesh.instanceMatrix.needsUpdate = true;
}

function setNodeHp(v, hp, by) {
  const was = v.hp;
  v.hp = hp;
  if (hp <= 0 && was > 0) {
    v.growTo = 0;
    burst(tmpA.copy(v.pos).addScaledVector(v.dir, 1.2), v.dir, RES_COLOR[v.type.res], 14, 5);
  } else if (hp > 0 && was <= 0) {
    v.growTo = 1;
  } else if (by && by !== me.id) {
    v.wob = 1;
    burst(tmpA.copy(v.pos).addScaledVector(v.dir, 1.1), v.dir, RES_COLOR[v.type.res], 3, 3.5);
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

function addBag(b) {
  const dir = new THREE.Vector3(b.p[0], b.p[1], b.p[2]).normalize();
  const mesh = new THREE.Mesh(nodeGeos.bag, propMaterial);
  mesh.quaternion.setFromUnitVectors(Y_AXIS, dir);
  scene.add(mesh);
  bags.set(b.id, { mesh, dir, base: R + world.height(dir.x, dir.y, dir.z), t: Math.random() * 6 });
}

function removeBag(id) {
  const b = bags.get(id);
  if (!b) return;
  burst(b.mesh.position, b.dir, '#c9a36b', 8, 4);
  scene.remove(b.mesh);
  bags.delete(id);
}

const P_MAX = 220;
const particleMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.17, 0.17, 0.17), toonMaterial({}), P_MAX);
particleMesh.frustumCulled = false;
particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const particles = [];
const pColor = new THREE.Color();
for (let i = 0; i < P_MAX; i++) {
  particles.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, spin: 0 });
  particleMesh.setColorAt(i, pColor.set('#ffffff'));
  particleMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
}
scene.add(particleMesh);
let pNext = 0;

function burst(pos, up, color, count, speed) {
  pColor.set(color);
  for (let i = 0; i < count; i++) {
    const p = particles[pNext];
    p.pos.copy(pos);
    p.vel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.5 + Math.random() * 0.6)).addScaledVector(up, speed * 0.9);
    p.life = p.max = 0.45 + Math.random() * 0.35;
    p.spin = Math.random() * 10;
    particleMesh.setColorAt(pNext, pColor);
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
    const s = p.life > 0 ? p.life / p.max : 0;
    tmpQ.setFromAxisAngle(tmpA.set(0.6, 0.7, 0.38), p.spin + p.life * 9);
    particleMesh.setMatrixAt(i, tmpM.compose(p.pos, tmpQ, tmpS.setScalar(s)));
  }
  particleMesh.instanceMatrix.needsUpdate = true;
}

let audio = null;
function tone(freq, dur, type, vol, slide) {
  if (!audio) return;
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
  if (!audio) return;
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
  wood: (v = 1) => { noise(0.09, 0.4 * v, 900); tone(150, 0.09, 'triangle', 0.22 * v, -70); },
  berry: (v = 1) => { noise(0.06, 0.2 * v, 2500); tone(520, 0.08, 'sine', 0.1 * v, 260); },
  stone: (v = 1) => { noise(0.05, 0.3 * v, 3200); tone(430, 0.06, 'square', 0.05 * v, -180); },
  iron: (v = 1) => { noise(0.05, 0.3 * v, 4200); tone(620, 0.09, 'square', 0.05 * v, -120); },
  gold: (v = 1) => { noise(0.04, 0.2 * v, 5000); tone(880, 0.14, 'triangle', 0.1 * v, 200); },
  crystal: (v = 1) => { tone(1250, 0.16, 'sine', 0.12 * v, 700); tone(1880, 0.12, 'sine', 0.06 * v, 300); },
  whoosh: () => noise(0.1, 0.08, 1400),
  deny: () => tone(170, 0.12, 'square', 0.07, -40),
  hurt: () => { tone(220, 0.18, 'sawtooth', 0.14, -130); noise(0.08, 0.25, 1200); },
  thwack: () => { noise(0.07, 0.4, 1500); tone(240, 0.08, 'triangle', 0.2, -110); },
  bag: () => { tone(520, 0.08, 'sine', 0.12, 200); setTimeout(() => tone(780, 0.12, 'sine', 0.12, 260), 70); },
  upgrade: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.16, 'triangle', 0.14, 0), i * 75)),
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
  pitch: 0.42,
  dist: 9.5,
  swingT: -1,
  swingTarget: null,
  impact: false,
  moving: false,
  inv: null,
  tool: 0,
  boots: 0,
  armor: 0,
  hp: 100,
  maxHp: 100,
  score: 0,
  lastHit: null,
  lastDeny: 0,
  shake: 0,
};

function tangentize(v, up) {
  return v.addScaledVector(up, -v.dot(up)).normalize();
}

function anyTangent(up, out) {
  out.crossVectors(up, Math.abs(up.y) < 0.9 ? Y_AXIS : tmpC.set(1, 0, 0));
  return out.normalize();
}

function placeAvatar(group, p, f, y) {
  group.position.copy(p).multiplyScalar(R + world.height(p.x, p.y, p.z) + y);
  tmpA.crossVectors(p, f);
  group.quaternion.setFromRotationMatrix(tmpM.makeBasis(tmpA, p, f));
}

function addAvatar(info) {
  const av = new Avatar({ hue: info.hue, name: info.name });
  av.setTool(info.tool);
  scene.add(av.group);
  const a = { id: info.id, av, p: new THREE.Vector3(0, 1, 0), f: new THREE.Vector3(0, 0, 1), tp: new THREE.Vector3(0, 1, 0), tf: new THREE.Vector3(0, 0, 1), y: 0, ty: 0, mv: 0, sw: -1, swingT: -1, hp: info.maxHp, dead: false, prot: false, fresh: true };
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
  const leader = rows.length && rows[0].score > 0 ? rows[0].id : 0;
  for (const info of list) {
    const a = avatars.get(info.id);
    if (!a) continue;
    a.av.setName(info.name);
    a.av.setTool(info.tool);
    a.av.setCrown(info.id === leader);
  }
  hud.setLeaderboard(rows.map((r) => ({ id: r.id, name: r.name, score: r.score })), me.id);
  if (!me.playing) hud.setStatus(list.length === 1 ? '1 explorer on the planet' : `${list.length} explorers on the planet`);
}

function applySnapshot(rows) {
  for (const r of rows) {
    const id = r[0];
    let a = avatars.get(id);
    if (!a) {
      const info = roster.get(id);
      if (!info) continue;
      a = addAvatar(info);
    }
    const info = roster.get(id);
    const hp = r[10], dead = (r[11] & 1) === 1, prot = (r[11] & 2) === 2;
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
    if (id === me.id) {
      if (hp !== me.hp) {
        me.hp = hp;
        hud.setHealth(me.hp, me.maxHp);
      }
      continue;
    }
    a.tp.set(r[1], r[2], r[3]).normalize();
    a.tf.set(r[4], r[5], r[6]);
    a.ty = r[7];
    a.mv = r[8];
    if (a.fresh) {
      a.p.copy(a.tp);
      a.f.copy(a.tf);
      a.fresh = false;
    } else if (r[9] !== a.sw) {
      a.swingT = 0;
    }
    a.sw = r[9];
  }
}

function screenPoint(v) {
  tmpB.copy(v).project(camera);
  return [(tmpB.x * 0.5 + 0.5) * window.innerWidth, (-tmpB.y * 0.5 + 0.5) * window.innerHeight];
}

function applyInventory(m) {
  const leveled = me.inv && (m.tool > me.tool || m.boots > me.boots || m.armor > me.armor);
  if (leveled) {
    const kind = m.tool > me.tool ? 'tool' : m.boots > me.boots ? 'boots' : 'armor';
    hud.toast(`${UPGRADES[kind].names[m[kind]]} unlocked`);
    sfx.upgrade();
  }
  Object.assign(me, { inv: m.inv, score: m.score, tool: m.tool, boots: m.boots, armor: m.armor, hp: m.hp, maxHp: m.maxHp });
  hud.setInventory(me.inv);
  hud.setUpgrades({ tool: me.tool, boots: me.boots, armor: me.armor }, me.inv);
  hud.setHealth(me.hp, me.maxHp);
  hud.setScore(me.score);
  const mine = avatars.get(me.id);
  if (mine) mine.av.setTool(me.tool);
  if (m.gain && m.gain.res && me.lastHit) {
    const [x, y] = screenPoint(tmpA.copy(me.lastHit.pos).addScaledVector(me.lastHit.dir, 2.2));
    hud.floater(`+${m.gain.n}`, x + (Math.random() - 0.5) * 30, y, m.gain.res);
  }
  if (m.gain && m.gain.bag) {
    hud.toast('Loot bag collected');
    sfx.bag();
  }
}

const handlers = {
  hello(m) {
    world = makeWorld(m.seed);
    buildPlanet();
    buildNodes();
    for (const [id, hp] of m.nodes) {
      const v = nodeViews[id];
      v.hp = hp;
      if (hp <= 0) {
        v.grow = v.growTo = 0;
        writeNode(v);
      }
    }
    for (const b of m.bags) addBag(b);
    applyRoster(m.roster);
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
  inv: applyInventory,
  s: (m) => applySnapshot(m.p),
  roster: (m) => applyRoster(m.r),
  n(m) {
    setNodeHp(nodeViews[m.id], m.hp, m.by);
  },
  hurt(m) {
    const a = avatars.get(m.id);
    if (a) a.av.flash();
    if (m.id === me.id) {
      hud.flashHurt();
      sfx.hurt();
      me.shake = 1;
    } else if (m.by === me.id && a) {
      const [x, y] = screenPoint(tmpA.copy(a.av.group.position).addScaledVector(a.p, 2.4));
      hud.floater('hit', x, y, 'bad');
    }
  },
  dead(m) {
    const a = avatars.get(m.id);
    if (a) {
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#ffffff', 18, 5);
      a.dead = true;
      a.av.group.visible = false;
    }
    if (m.id === me.id) {
      me.dead = true;
      me.swingT = -1;
      hud.showDeath(m.byName, 3.5);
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
  bag: addBag,
  bagx: (m) => removeBag(m.id),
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
  hud.showStart();
  hud.setStatus('Disconnected. Reload to rejoin.');
};

hud.setPlaying(false);
hud.showStart();
hud.onPlay((name) => {
  audio = audio || new AudioContext();
  if (!me.playing) send({ t: 'join', name });
});

function buy(kind) {
  if (!me.playing || me.dead) return;
  const cost = UPGRADES[kind].costs[me[kind]];
  if (!cost) return;
  if (Object.entries(cost).some(([res, n]) => me.inv[res] < n)) {
    hud.toast('Not enough resources yet');
    sfx.deny();
    return;
  }
  send({ t: 'up', k: kind });
}
hud.onUpgrade(buy);

const keys = new Set();
let mouseSwing = false, mouseFight = false, yawDelta = 0;
const BUY_KEYS = { Digit1: 'tool', Digit2: 'boots', Digit3: 'armor' };
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || !me.playing) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (!e.repeat && BUY_KEYS[e.code]) buy(BUY_KEYS[e.code]);
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); mouseSwing = mouseFight = false; });
canvas.addEventListener('mousedown', (e) => {
  if (!me.playing) return;
  if (document.pointerLockElement !== canvas) {
    const lock = canvas.requestPointerLock();
    if (lock) lock.catch(() => {});
  }
  if (e.button === 0) mouseSwing = true;
  if (e.button === 2) mouseFight = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseSwing = false;
  if (e.button === 2) mouseFight = false;
});
window.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  yawDelta -= e.movementX * 0.0026;
  me.pitch = clamp(me.pitch + e.movementY * 0.002, 0.08, 1.25);
});
canvas.addEventListener('wheel', (e) => { me.dist = clamp(me.dist * (1 + Math.sign(e.deltaY) * 0.08), 5, 18); }, { passive: true });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const chordUnits = (a, b) => a.distanceTo(b) * R;

function findTarget(fight) {
  let best = null, bestD = Infinity;
  if (fight) {
    for (const a of avatars.values()) {
      if (a.id === me.id || a.dead || a.prot) continue;
      const d = chordUnits(me.p, a.p);
      if (d < PVP_REACH && d < bestD) {
        best = { avatar: a, dir: a.p };
        bestD = d;
      }
    }
    return best;
  }
  for (const v of nodeViews) {
    if (v.hp <= 0) continue;
    const d = chordUnits(me.p, v.dir) - v.type.radius;
    if (d < REACH && d < bestD) {
      best = { view: v, dir: v.dir };
      bestD = d;
    }
  }
  return best;
}

function startSwing(fight) {
  me.swingT = 0;
  me.impact = false;
  me.swingTarget = findTarget(fight);
  send({ t: 'sw' });
  if (me.swingTarget) {
    tmpA.copy(me.swingTarget.dir).sub(me.p);
    if (tmpA.lengthSq() > 1e-10) me.f.copy(tangentize(tmpA, me.p));
  }
}

function swingImpact(now) {
  const tg = me.swingTarget;
  if (!tg) {
    sfx.whoosh();
    return;
  }
  if (tg.avatar) {
    send({ t: 'atk', p: tg.avatar.id });
    sfx.thwack();
    me.shake = 0.6;
    return;
  }
  const v = tg.view;
  if (v.hp <= 0) return;
  if (me.tool < v.type.req) {
    v.wob = 0.5;
    liveNodes.add(v);
    sfx.deny();
    if (now - me.lastDeny > 1500) {
      me.lastDeny = now;
      hud.toast(`Needs a ${UPGRADES.tool.names[v.type.req].toLowerCase()}`);
    }
    return;
  }
  send({ t: 'hit', n: v.node.id });
  me.lastHit = v;
  v.wob = 1;
  liveNodes.add(v);
  burst(tmpA.copy(v.pos).addScaledVector(v.dir, 1.1), v.dir, RES_COLOR[v.type.res], 6, 4);
  sfx[v.type.res]();
  me.shake = 0.45;
}

const moveDir = new THREE.Vector3(), rightDir = new THREE.Vector3(), nextP = new THREE.Vector3(), tryDir = new THREE.Vector3();

function stepTo(dir, ang) {
  nextP.copy(me.p).multiplyScalar(Math.cos(ang)).addScaledVector(dir, Math.sin(ang)).normalize();
  for (const v of nodeViews) {
    if (v.hp <= 0) continue;
    const rad = (v.type.radius * v.scale + 0.3) / R;
    tmpA.copy(nextP).sub(v.dir);
    const len = tmpA.length();
    if (len < rad && len > 1e-7) nextP.copy(v.dir).addScaledVector(tmpA, rad / len).normalize();
  }
  return world.height(nextP.x, nextP.y, nextP.z) >= WADE_LIMIT;
}

function updateMe(dt, now) {
  const turn = (keys.has('ArrowLeft') || keys.has('KeyQ') ? 1 : 0) - (keys.has('ArrowRight') || keys.has('KeyE') ? 1 : 0);
  const yaw = yawDelta + turn * 2.4 * dt;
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
      const speed = BASE_SPEED * (1 + BOOT_SPEED * me.boots) * (me.swingT >= 0 ? 0.35 : 1);
      const ang = (speed * dt) / R;
      let ok = stepTo(moveDir, ang);
      for (const side of [1, -1]) {
        if (ok) break;
        ok = stepTo(tryDir.copy(moveDir).applyAxisAngle(me.p, side * 1.05), ang * 0.6);
      }
      if (ok) me.p.copy(nextP);
      me.moving = true;
      if (!(me.swingT >= 0 && me.swingTarget)) {
        if (me.f.dot(moveDir) < -0.9) me.f.addScaledVector(rightDir, 0.25);
        me.f.lerp(moveDir, 1 - Math.exp(-14 * dt));
      }
    }
    tangentize(me.c, me.p);
    tangentize(me.f, me.p);

    if (keys.has('Space') && me.y === 0) me.vy = 7.5;
    const fight = mouseFight || keys.has('KeyR');
    if ((fight || mouseSwing || keys.has('KeyF')) && me.swingT < 0) startSwing(fight);
  }
  if (me.y > 0 || me.vy > 0) {
    me.vy -= 22 * dt;
    me.y = Math.max(0, me.y + me.vy * dt);
    if (me.y === 0) me.vy = 0;
  }
  if (me.swingT >= 0) {
    me.swingT += dt * 1000;
    if (!me.impact && me.swingT >= SWING_MS * 0.6) {
      me.impact = true;
      swingImpact(now);
    }
    if (me.swingT >= SWING_MS) me.swingT = -1;
  }
}

function updateAvatars(dt) {
  const k = 1 - Math.exp(-12 * dt);
  for (const a of avatars.values()) {
    if (a.id === me.id) {
      a.p.copy(me.p);
      a.f.copy(me.f);
      placeAvatar(a.av.group, me.p, me.f, me.y);
      a.av.update(dt, { moving: me.moving, swing: me.swingT < 0 ? -1 : me.swingT / SWING_MS });
      continue;
    }
    a.p.lerp(a.tp, k).normalize();
    a.f.lerp(a.tf, k);
    tangentize(a.f, a.p);
    a.y += (a.ty - a.y) * k;
    if (a.swingT >= 0) {
      a.swingT += dt * 1000;
      if (a.swingT >= SWING_MS) a.swingT = -1;
    }
    placeAvatar(a.av.group, a.p, a.f, a.y);
    a.av.update(dt, { moving: a.mv === 1, swing: a.swingT < 0 ? -1 : a.swingT / SWING_MS });
  }
}

const focus = new THREE.Vector3(), camPos = new THREE.Vector3();
let attract = 0;

function updateCamera(dt) {
  if (!me.playing) {
    attract += dt * 0.07;
    camera.position.set(Math.cos(attract) * R * 2.7, R * 0.8, Math.sin(attract) * R * 2.7);
    camera.up.copy(Y_AXIS);
    camera.lookAt(0, 0, 0);
    return;
  }
  const up = me.p;
  focus.copy(up).multiplyScalar(R + world.height(up.x, up.y, up.z) + me.y * 0.5 + 1.7);
  camPos.copy(focus).addScaledVector(me.c, -Math.cos(me.pitch) * me.dist).addScaledVector(up, Math.sin(me.pitch) * me.dist);
  tmpA.copy(camPos).normalize();
  const floor = R + Math.max(world.height(tmpA.x, tmpA.y, tmpA.z), 0) + 0.8;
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
  const m = t * ((Math.PI * 2) / 140);
  moon.position.set(Math.cos(m) * 210, Math.sin(m * 0.7) * 60, Math.sin(m) * 210);
  moon.rotation.y = m * 0.5;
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
  if (world) {
    if (me.playing) updateMe(dt, now);
    updateAvatars(dt);
    updateNodes(dt);
    updateParticles(dt);
    for (const b of bags.values()) {
      b.t += dt;
      b.mesh.position.copy(b.dir).multiplyScalar(b.base + 0.15 + Math.sin(b.t * 3) * 0.12);
    }
    updateCamera(dt);
    updateSky();
    sendPosition(now);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
  }
}
function frame(now) {
  tick(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__moonlet = { me, avatars, nodeViews, roster, keys, tick };
