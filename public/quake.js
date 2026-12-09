import * as THREE from 'three';
import { EVENTS, R } from '../shared/world.js';
import { state } from './state.js';
import { scene, serverNow, ground, eventOn, tmpA, tmpB } from './scene.js';
import { burst, ringEffect } from './effects.js';
import { play } from './sound.js';
import { nearness, eye } from './camera.js';
import { me } from './motion.js';
import { places } from './places.js';

const LIFT = 0.18, STEP = 0.45, CROSS = 8, SPOUT = 4.6, SPOUT_S = 0.8, FAN = [-0.5, 0, 0.5], OPEN_GAP_MS = 140, BURST_GAP_MS = 180, SPLASH_VIEW = 60;
const cracks = new Map(), crackEnds = new Map(), lavaEnds = new Map();
let epoch = null, crackMaterial = null, spoutMaterial = null, lavaMaterial = null, openSoundAt = 0, burstSoundAt = 0;

const seconds = (ms) => (ms - epoch) / 1000;
const endKey = (v) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;

// Each strip of a crack knows the strip before and after it, so where two overlap at a bend only the nearer one draws.
const STRIP_VERTEX = `
  #include <fog_pars_vertex>
  attribute vec2 aLocal; attribute vec4 aSeg, aPrev, aNext;
  varying vec2 vLocal; varying vec4 vSeg, vPrev, vNext; varying vec3 vWorld;
  void main() {
    vLocal = aLocal;
    vSeg = aSeg;
    vPrev = aPrev;
    vNext = aNext;
    vWorld = position;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const STRIP_PARS = `
  #include <fog_pars_fragment>
  uniform float uTime;
  varying vec2 vLocal; varying vec4 vSeg, vPrev, vNext; varying vec3 vWorld;
  float seg(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b - a;
    return length(p - a - ab * clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0));
  }
  bool claimed(float d) {
    if (uTime >= vPrev.z && uTime < vPrev.w && seg(vLocal, vec2(0.0), vPrev.xy) < d) return true;
    return uTime >= vNext.z && uTime < vNext.w && seg(vLocal, vec2(0.0, vSeg.x), vNext.xy) < d;
  }`;

const CRACK_FRAGMENT = `${STRIP_PARS}
  uniform float uSpeed, uBurst;
  float wave(float y, float seed) { return 0.5 + 0.3 * sin(y * 3.1 + seed * 17.0) + 0.2 * sin(y * 7.3 + seed * 5.0); }
  void main() {
    float len = vSeg.x, open = vSeg.y, at = vSeg.z, seed = vSeg.w;
    float tip = min(len, (uTime - open) * uSpeed);
    if (tip <= 0.0) discard;
    float d = seg(vLocal, vec2(0.0), vec2(0.0, tip));
    if (d > uBurst || claimed(d)) discard;
    float k = clamp((uTime - open) / max(0.1, at - open), 0.0, 1.0), pulse = 0.75 + 0.25 * sin(uTime * mix(9.0, 34.0, k * k));
    float core = mix(0.1, 0.42, k) * (0.6 + 0.8 * wave(vLocal.y, seed)), crust = core + 0.14;
    vec3 col; float a;
    if (d < core) {
      col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.93, 0.55), 1.0 - d / core) * (0.85 + 0.25 * pulse);
      a = 1.0;
    } else if (d < crust) {
      col = vec3(0.09, 0.03, 0.03);
      a = 0.85;
    } else {
      bool rim = d > uBurst - 0.22, hatch = fract(dot(vWorld, vec3(0.62, 0.55, 0.58))) < 0.45;
      col = vec3(1.0, 0.29, 0.18) * pulse;
      a = rim ? 0.25 + 0.6 * k : hatch ? 0.12 + 0.55 * k : 0.06 + 0.12 * k;
    }
    gl_FragColor = vec4(col, a);
    #include <fog_fragment>
  }`;

const LAVA_FRAGMENT = `${STRIP_PARS}
  uniform float uWidth;
  uniform vec3 uTones[5];
  void main() {
    float len = vSeg.x, born = vSeg.y, until = vSeg.z, seed = vSeg.w;
    float d = seg(vLocal, vec2(0.0), vec2(0.0, len));
    float edge = uWidth * (0.82 + 0.18 * sin(dot(vWorld, vec3(1.7, 2.3, 1.9)) + seed));
    float cool = clamp((until - uTime) / 1.8, 0.0, 1.0), grow = clamp((uTime - born) / 0.25, 0.0, 1.0);
    if (d > edge * mix(0.4, 1.0, grow) || cool <= 0.0 || claimed(d)) discard;
    float heat = (1.0 - d / edge) * (0.55 + 0.45 * cool) + 0.06 * sin(uTime * 2.3 + dot(vWorld, vec3(0.9, 1.1, 1.3))) - (1.0 - cool) * 0.45;
    vec3 col = heat > 0.72 ? uTones[0] : heat > 0.5 ? uTones[1] : heat > 0.3 ? uTones[2] : heat > 0.14 ? uTones[3] : uTones[4];
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }`;

const SPOUT_VERTEX = `
  #include <fog_pars_vertex>
  uniform float uTime;
  attribute vec2 aLocal; attribute vec4 aSeg; attribute vec3 aUp;
  varying vec2 vLocal; varying float vFade;
  void main() {
    float age = uTime - aSeg.y, rise = clamp(age / 0.08, 0.0, 1.0) * clamp((${SPOUT_S.toFixed(2)} - age) / 0.5, 0.0, 1.0);
    float h = ${SPOUT.toFixed(1)} * sqrt(rise) * (0.6 + 0.4 * sin(aLocal.y * 2.3 + aSeg.w * 23.0 + aSeg.z * 2.0 + age * 9.0));
    vLocal = aLocal;
    vFade = rise;
    vec3 spot = position + aUp * aLocal.x * h;
    vec4 mvPosition = modelViewMatrix * vec4(spot, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const SPOUT_FRAGMENT = `
  #include <fog_pars_fragment>
  varying vec2 vLocal; varying float vFade;
  void main() {
    float up = vLocal.x;
    vec3 col = up < 0.3 ? vec3(1.0, 0.86, 0.42) : up < 0.55 ? vec3(1.0, 0.56, 0.12) : up < 0.8 ? vec3(0.96, 0.37, 0.1) : vec3(0.66, 0.19, 0.06);
    gl_FragColor = vec4(col, vFade * (1.0 - smoothstep(0.82, 1.0, up)));
    #include <fog_fragment>
  }`;

function makeMaterials() {
  const fogged = (extra) => THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, ...extra }]);
  crackMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: fogged({ uSpeed: { value: EVENTS.quake.speed }, uBurst: { value: EVENTS.quake.burst } }),
    vertexShader: STRIP_VERTEX, fragmentShader: CRACK_FRAGMENT,
  });
  lavaMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    uniforms: fogged({ uWidth: { value: EVENTS.quake.width }, uTones: { value: ['#ffc247', '#ff8f1f', '#f45f1a', '#a8300f', '#2a1c22'].map((hex) => new THREE.Color(hex)) } }),
    vertexShader: STRIP_VERTEX, fragmentShader: LAVA_FRAGMENT,
  });
  spoutMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
    uniforms: fogged({}), vertexShader: SPOUT_VERTEX, fragmentShader: SPOUT_FRAGMENT,
  });
}

const vec = (p) => new THREE.Vector3(p[0], p[1], p[2]).normalize();

// A strip of ground from a to b, `pad` wider on every side, whose vertices know where they sit across (x) and along (y) the crack in world units.
function stripGeometry(strip, pad, seg) {
  const { a, len, along } = strip, rows = Math.ceil((len + 2 * pad) / STEP) + 1, spots = [], local = [], faces = [];
  for (let i = 0; i < rows; i++) {
    const y = -pad + ((len + 2 * pad) * i) / (rows - 1);
    for (let j = 0; j <= CROSS; j++) {
      const x = -pad + (2 * pad * j) / CROSS;
      tmpA.copy(a).addScaledVector(along, y / R);
      tmpB.crossVectors(tmpA, along).normalize();
      tmpA.addScaledVector(tmpB, x / R).normalize();
      tmpA.multiplyScalar(R + ground(tmpA) + LIFT);
      spots.push(tmpA.x, tmpA.y, tmpA.z);
      local.push(x, y);
      if (i < rows - 1 && j < CROSS) {
        const v = i * (CROSS + 1) + j;
        faces.push(v, v + CROSS + 1, v + CROSS + 2, v, v + CROSS + 2, v + 1);
      }
    }
  }
  const n = spots.length / 3, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geo.setAttribute('aLocal', new THREE.Float32BufferAttribute(local, 2));
  geo.setAttribute('aSeg', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [len, ...seg]).flat(), 4));
  geo.setAttribute('aPrev', new THREE.Float32BufferAttribute(new Float32Array(n * 4), 4));
  geo.setAttribute('aNext', new THREE.Float32BufferAttribute(new Float32Array(n * 4), 4));
  geo.setIndex(faces);
  return geo;
}

function spoutGeometry(c, born) {
  const rows = Math.ceil(c.len / STEP) + 1, spots = [], ups = [], local = [], segs = [], faces = [];
  FAN.forEach((tilt, sheet) => {
    for (let i = 0; i < rows; i++) {
      tmpA.copy(c.a).lerp(c.b, i / (rows - 1)).normalize();
      tmpB.copy(tmpA).multiplyScalar(Math.cos(tilt)).addScaledVector(c.side, Math.sin(tilt));
      tmpA.multiplyScalar(R + ground(tmpA) + 0.1);
      for (let up = 0; up <= 1; up++) {
        spots.push(tmpA.x, tmpA.y, tmpA.z);
        ups.push(tmpB.x, tmpB.y, tmpB.z);
        local.push(up, (c.len * i) / (rows - 1));
        segs.push(c.len, born, sheet, c.seed);
      }
      const v = (sheet * rows + i) * 2;
      if (i < rows - 1) faces.push(v, v + 2, v + 3, v, v + 3, v + 1);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geo.setAttribute('aUp', new THREE.Float32BufferAttribute(ups, 3));
  geo.setAttribute('aLocal', new THREE.Float32BufferAttribute(local, 2));
  geo.setAttribute('aSeg', new THREE.Float32BufferAttribute(segs, 4));
  geo.setIndex(faces);
  return geo;
}

function ready() {
  if (!crackMaterial) makeMaterials();
  epoch ??= serverNow();
}

function strip(p, q, from, until) {
  const a = vec(p), b = vec(q), along = new THREE.Vector3().subVectors(b, a).normalize();
  return { a, b, along, side: new THREE.Vector3().crossVectors(a, along).normalize(), len: a.distanceTo(b) * R, from, until, mesh: null, prev: null, next: null };
}

// The far end of a neighbouring strip in this strip's own across and along units, and when that neighbour is on the ground.
function tell(s, name, other, far) {
  tmpA.subVectors(far, s.a);
  const attr = s.mesh.geometry.attributes[name], row = [tmpA.dot(s.side) * R, tmpA.dot(s.along) * R, other.from, other.until];
  for (let i = 0; i < attr.count; i++) attr.array.set(row, i * 4);
  attr.needsUpdate = true;
}

function join(s, ends) {
  const before = ends.get(`>${endKey(s.a)}`), after = ends.get(`<${endKey(s.b)}`);
  if (before && !before.next) {
    before.next = s;
    s.prev = before;
    tell(s, 'aPrev', before, before.a);
    tell(before, 'aNext', s, s.b);
  }
  if (after && !after.prev) {
    after.prev = s;
    s.next = after;
    tell(s, 'aNext', after, after.b);
    tell(after, 'aPrev', s, s.a);
  }
  ends.set(`>${endKey(s.b)}`, s);
  ends.set(`<${endKey(s.a)}`, s);
}

function part(s, ends) {
  for (const key of [`>${endKey(s.b)}`, `<${endKey(s.a)}`]) if (ends.get(key) === s) ends.delete(key);
  scene.remove(s.mesh);
  s.mesh.geometry.dispose();
}

export function addCrack(m) {
  ready();
  const s = strip(m.p, m.q, seconds(m.o), seconds(m.at)), seed = (m.id * 0.618) % 1;
  s.mesh = new THREE.Mesh(stripGeometry(s, EVENTS.quake.burst, [s.from, s.until, seed]), crackMaterial);
  s.mesh.frustumCulled = false;
  scene.add(s.mesh);
  join(s, crackEnds);
  cracks.set(m.id, Object.assign(s, { mid: s.a.clone().add(s.b).normalize(), open: m.o, at: m.at, seed, opened: false, spout: null }));
}

export function fissureZone(z) {
  ready();
  const start = serverNow(), s = strip(z.p, z.q, seconds(start), seconds(z.until)), seed = (z.id * 0.381) % 1;
  s.mesh = new THREE.Mesh(stripGeometry(s, z.r, [s.from, s.until, seed]), lavaMaterial);
  s.mesh.frustumCulled = false;
  scene.add(s.mesh);
  join(s, lavaEnds);
  const flames = [];
  for (let i = Math.max(1, Math.round(s.len / 1.4)); i > 0; i--) {
    const at = s.a.clone().lerp(s.b, Math.random()).normalize();
    if (state.world.height(at.x, at.y, at.z) < state.sea) continue;
    flames.push({ dir: at, alt: R + ground(at) - 0.1, size: 0.45 + Math.random() * 0.5, phase: Math.random() * 10 });
  }
  return { dir: s.a.clone().add(s.b).normalize(), r: z.r, until: z.until, start, goo: false, flames, mesh: s.mesh, ring: null, drop: () => part(s, lavaEnds) };
}

function spout(c, now) {
  c.spout = new THREE.Mesh(spoutGeometry(c, seconds(now)), spoutMaterial);
  c.spout.frustumCulled = false;
  scene.add(c.spout);
  if (eye.distanceTo(c.mid) * R > SPLASH_VIEW) return;
  for (let i = 0; i < 5; i++) {
    tmpA.copy(c.a).lerp(c.b, (i + Math.random()) / 5).normalize();
    tmpB.copy(tmpA).multiplyScalar(R + ground(tmpA) + 0.3);
    burst(tmpB, tmpA, Math.random() < 0.5 ? '#ffb43a' : '#ff5a1f', 6, 13, 1.5);
    burst(tmpB, tmpA, '#3b3446', 2, 8, 1.8);
  }
}

export function startQuake() {
  ready();
  play('quakeRumble');
  me.shake = Math.max(me.shake, 2.5);
  const top = R + ground(places.volcano);
  ringEffect(places.volcano, top + 0.5, 2, 30, 1.4, '#ff7a2e', false);
  burst(tmpA.copy(places.volcano).multiplyScalar(top + 2), places.volcano, '#ff8a2e', 40, 14, 1.8);
  burst(tmpA, places.volcano, '#4b4652', 30, 10, 2.4);
}

export function updateQuake() {
  if (!crackMaterial) return;
  const now = serverNow(), t = seconds(now);
  crackMaterial.uniforms.uTime.value = lavaMaterial.uniforms.uTime.value = spoutMaterial.uniforms.uTime.value = t;
  if (eventOn('quake') && me.playing && !me.dead) me.shake = Math.max(me.shake, 0.3);
  for (const [id, c] of cracks) {
    if (!c.opened && now >= c.open) {
      c.opened = true;
      const v = nearness(c.mid);
      if (v > 0.05 && now - openSoundAt > OPEN_GAP_MS) {
        openSoundAt = now;
        play('crackOpen', v);
      }
    }
    if (!c.spout && now >= c.at) {
      part(c, crackEnds);
      spout(c, now);
      const v = nearness(c.mid);
      me.shake = Math.max(me.shake, v * 1.6);
      if (v > 0.05 && now - burstSoundAt > BURST_GAP_MS) {
        burstSoundAt = now;
        play('lavaBurst', v);
      }
    }
    if (!c.spout || now < c.at + SPOUT_S * 1000) continue;
    scene.remove(c.spout);
    c.spout.geometry.dispose();
    cracks.delete(id);
  }
}
