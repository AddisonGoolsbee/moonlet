import * as THREE from 'three';
import { R, PLACE_SCALE, PLACES } from '../shared/world.js';
import { state } from './state.js';
import { scene, camera, clamp, Y_AXIS, tmpA, anyTangent, hash, tmpB, tmpD, tmpQ, tmpColor, tmpC, tmpM, tmpS, tmpQ2, serverNow, ground } from './scene.js';
import { toonMaterial } from './models.js';
import { propMaterial, WHITE, luckyNodes } from './planet.js';
import { ringMark, RING_RED, dropMark } from './marks.js';
import { discGeo, burst, ringEffect } from './effects.js';
import { ship } from './events.js';
import { nearness, tour, saucer, eye } from './camera.js';
import { me } from './motion.js';
import { buildPlaceGeometries } from './geometry.js';
import { fissureZone } from './quake.js';

export let placeGeos = null;
export const places = { holes: [], holeGlows: [], holeRings: [], geysers: [], zones: new Map(), swirl: [], vents: [], lavaAt: 0, steamAt: 0, sprayAt: 0 };
const LAVA_SKIRT = 0.8, LAVA_SINK = 0.15;

const SMOKE = 14, LOBES = 3, EMBERS = 70, BUBBLES = 8, SPATTER = 28;
const SMOKE_LOW = new THREE.Color('#6a4a44'), SMOKE_MID = new THREE.Color('#4b4652'), SMOKE_HIGH = new THREE.Color('#8b8894'), EMBER_HOT = new THREE.Color('#ffd35c'), EMBER_COOL = new THREE.Color('#ff5a1f');
const spatter = Array.from({ length: SPATTER }, () => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), up: new THREE.Vector3(), floor: 0, life: 0, max: 1 }));
let spatterIn = 1, spatterNext = 0;

const FLAME_MAX = 1600;

const DROPS = 240, DROP_FALL = 19, VENT = 0.72, GEYSER_VIEW = 70;
const DROP_TINTS = ['#8fe2ff', '#c9f4ff', '#ffffff'].map((hex) => new THREE.Color(hex));
const drops = Array.from({ length: DROPS }, () => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), g: null, life: 0, size: 0 }));
let dropNext = 0, dropMesh, dropsAlive = false;

let sprayGeo, sprayMaterial, jetGeo, jetMaterial, waterGeo, waterMaterial, swirlMaterial, rechargeMaterial, lavaMaterial, smokeMesh, emberMesh, spatterMesh, bubbleMesh, embers, bubbles, flameGeo, flameCore, flameBody;
export let veil;

export function initPlaces() {
  sprayGeo = new THREE.CylinderGeometry(0.62, 0.36, 1, 9, 1, true).translate(0, 0.5, 0);
  sprayMaterial = new THREE.MeshBasicMaterial({ color: '#8fe2ff', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  jetGeo = new THREE.CylinderGeometry(0.34, 0.22, 1, 7, 1).translate(0, 0.5, 0);
  jetMaterial = toonMaterial({ color: '#d8f7ff', emissive: '#3f8fa8', flatShading: true });
  waterGeo = new THREE.SphereGeometry(0.3, 9, 3, 0, Math.PI * 2, 0, Math.PI / 2);
  waterMaterial = toonMaterial({ color: '#4fd0f7', emissive: '#0b3f58', flatShading: true });
  dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), toonMaterial({ emissive: '#1d5a70', flatShading: true }), DROPS);
  dropMesh.frustumCulled = false;
  dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < DROPS; i++) {
    dropMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
    dropMesh.setColorAt(i, DROP_TINTS[0]);
  }
  scene.add(dropMesh);
  swirlMaterial = new THREE.ShaderMaterial({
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
  rechargeMaterial = new THREE.ShaderMaterial({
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
  veil = document.createElement('div');
  veil.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;opacity:0;transition:opacity .22s;background:radial-gradient(circle at 50% 55%, #7a3cff 0%, #1b0f3a 55%, #05020f 100%)';
  document.body.appendChild(veil);
  lavaMaterial = new THREE.ShaderMaterial({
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
  smokeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.93, depthWrite: false }), SMOKE * LOBES);
  emberMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.15, 0), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), EMBERS);
  spatterMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), SPATTER);
  bubbleMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshBasicMaterial({ color: '#ffb02e' }), BUBBLES);
  embers = Array.from({ length: EMBERS }, () => ({ at: null, t: Math.random(), pace: 0.32 + Math.random() * 0.22, rise: 2.4 + Math.random() * 2.6, sway: Math.random() * 6, size: 0.6 + Math.random() * 0.8, x: 0, z: 0 }));
  bubbles = Array.from({ length: BUBBLES }, () => ({ at: null, t: Math.random(), pace: 0.35 + Math.random() * 0.35, size: 0.28 + Math.random() * 0.3 }));
  for (const mesh of [smokeMesh, emberMesh, bubbleMesh, spatterMesh]) {
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  flameGeo = new THREE.LatheGeometry([[0, 0], [0.34, 0.1], [0.5, 0.36], [0.44, 0.66], [0.28, 1], [0.1, 1.38], [0, 1.6]].map(([x, y]) => new THREE.Vector2(x, y)), 7);
  flameCore = flameMesh('#ffe36a', 1, 0);
  flameBody = flameMesh('#ff5a1f', 0.62, 1);
}

function placeOn(mesh, dir, lift, scale = 1) {
  mesh.position.copy(dir).multiplyScalar(R + state.world.height(dir.x, dir.y, dir.z) + lift);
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

// The lava as one faceted sheet, like the sea: rings over the crater lake and each foot pool, strips down each river. Every face glows by how far it sits from the banks, and the dark outer faces are what the ground cuts into.
function buildLava(L) {
  const skirt = LAVA_SKIRT * PLACE_SCALE, spots = [], cool = [], faces = [], vec = (p) => new THREE.Vector3(p[0], p[1], p[2]);
  const level = (p) => R + state.world.height(p.x, p.y, p.z) + PLACES.volcano.dig * PLACE_SCALE - LAVA_SINK;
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
    const step = 0.8 * PLACE_SCALE, rows = Math.ceil((Math.max(...shore.map(([, reach]) => reach)) + skirt) / (step * 0.866)) + 1, grid = new Map();
    const at = (i, j) => {
      const key = i * 1000 + j;
      if (!grid.has(key)) {
        const x = (i + (j & 1) * 0.5 + (hash(key) - 0.5) * 0.45) * step, y = (j + (hash(key + 77) - 0.5) * 0.45) * step * 0.866, reach = Math.hypot(x, y), bank = reachAt(Math.atan2(y, x));
        const dir = new THREE.Vector3().copy(center).addScaledVector(u, x / R).addScaledVector(v, y / R).normalize(), edge = reach <= bank ? 0.75 * (reach / bank) ** 1.5 : 0.75 + 0.25 * Math.min(1, (reach - bank) / skirt);
        grid.set(key, { id: put(dir, altitude, edge), out: reach - bank, dir });
        if (edge < 0.4 && hash(key + 5) < 0.5) places.vents.push({ dir, altitude, still: true });
      }
      return grid.get(key);
    };
    const face = (a, b, c) => {
      if ((a.out + b.out + c.out) / 3 < skirt * 0.85) faces.push(a.id, b.id, c.id);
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
      rows.push([[-station.r - skirt, 1], [-station.r, 0.75], [-station.r * 0.4, 0.2], [station.r * 0.4, 0.2], [station.r, 0.75], [station.r + skirt, 1]].map(([off, edge]) => put(tmpA.copy(station.dir).addScaledVector(side, off / R).normalize(), altitude, edge * merge)));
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

// The volcano's own air: a smoke column that swells as it climbs, embers drifting up off the lava, and bubbles that grow on the lake and burst.
function updateVolcano(dt, t) {
  const top = R + PLACES.volcano.floor * PLACE_SCALE, pick = (list) => list[Math.floor(Math.random() * list.length)];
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

export function buildPlaces() {
  const geos = placeGeos = buildPlaceGeometries(), L = state.world.landmarks, vec = (p) => new THREE.Vector3(p[0], p[1], p[2]);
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
  capMesh(places.springs, 8.6 * PLACE_SCALE, R + 0.09, new THREE.MeshBasicMaterial({ color: '#5ff2d6', transparent: true, opacity: 0.86, depthWrite: false }));
  buildLava(L);
  for (const p of L.holes) {
    const dir = vec(p);
    places.holes.push(dir);
    placeOn(new THREE.Mesh(geos.portal, propMaterial), dir, 0.9);
    flatDisc(dir, 1.7, R + state.world.height(p[0], p[1], p[2]) + 1.25, '#1b0f3a', 1);
    const swirl = new THREE.Mesh(discGeo, swirlMaterial);
    swirl.position.copy(dir).multiplyScalar(R + state.world.height(p[0], p[1], p[2]) + 1.34);
    swirl.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
    swirl.scale.setScalar(1.75);
    scene.add(swirl);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.85, 2.25, 48), rechargeMaterial);
    ring.position.copy(dir).multiplyScalar(R + state.world.height(p[0], p[1], p[2]) + 1.4);
    ring.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), dir);
    ring.visible = false;
    scene.add(ring);
    places.holeRings.push(ring);
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.5, 16, 14, 1, true), new THREE.MeshBasicMaterial({ color: '#a26bff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    glow.position.copy(dir).multiplyScalar(R + state.world.height(p[0], p[1], p[2]) + 9);
    glow.quaternion.setFromUnitVectors(Y_AXIS, dir);
    scene.add(glow);
    places.holeGlows.push(glow);
  }
  for (const p of L.geysers) {
    const dir = vec(p), u = anyTangent(dir, new THREE.Vector3());
    placeOn(new THREE.Mesh(geos.geyser, propMaterial), dir, -0.05);
    const spray = placeOn(new THREE.Mesh(sprayGeo, sprayMaterial), dir, VENT - 0.05), jet = placeOn(new THREE.Mesh(jetGeo, jetMaterial), dir, VENT - 0.05);
    const water = placeOn(new THREE.Mesh(waterGeo, waterMaterial), dir, VENT - 0.06);
    places.geysers.push({ dir, u, v: new THREE.Vector3().crossVectors(dir, u), base: R + state.world.height(p[0], p[1], p[2]) - 0.05, spray, jet, water, until: 0, blast: -Infinity, h: 0, swell: 1, pulse: 0, hopIn: 0, spitIn: Math.random(), sprayIn: 0 });
  }
}
const flameMesh = (color, opacity, order) => {
  const mesh = new THREE.InstancedMesh(flameGeo, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }), FLAME_MAX);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.renderOrder = order;
  scene.add(mesh);
  return mesh;
};

export function addZone(z) {
  if (z.q) {
    places.zones.set(z.id, fissureZone(z));
    return;
  }
  const dir = new THREE.Vector3(z.p[0], z.p[1], z.p[2]).normalize();
  const goo = z.kind === 'goo';
  const zone = { dir, r: z.r, until: z.until, start: serverNow(), goo, flames: [], mesh: flatDisc(dir, z.r, R + ground(dir) + 0.22, goo ? '#7dff4a' : '#3a1408', goo ? 0.5 : 0.55), ring: null };
  if (!goo) {
    zone.ring = ringMark(dir, z.r, RING_RED);
    const u = tmpA.set(dir.y, -dir.x, 0.3).cross(dir).normalize().clone(), v = tmpB.crossVectors(dir, u).clone();
    for (let i = Math.min(24, Math.max(5, Math.round(z.r * 1.8))); i > 0; i--) {
      const a = Math.random() * Math.PI * 2, d = z.r * Math.sqrt(Math.random()) * 0.9;
      const at = dir.clone().multiplyScalar(R).addScaledVector(u, Math.cos(a) * d).addScaledVector(v, Math.sin(a) * d).normalize();
      if (state.world.height(at.x, at.y, at.z) < state.sea) continue;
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

// Water bubbles and spits droplets from a ready geyser, sinks into the vent when it fires and wells back up as it recharges.
function spout(g, n, lift, spread, up, upSpread, out, size, sizeSpread) {
  for (let k = 0; k < n; k++) {
    const d = drops[dropNext], a = Math.random() * Math.PI * 2, r = spread * Math.sqrt(Math.random()), b = a + (Math.random() - 0.5) * 1.4, push = out * (0.25 + 0.75 * Math.random());
    d.g = g;
    d.pos.copy(g.dir).multiplyScalar(g.base + lift).addScaledVector(g.u, Math.cos(a) * r).addScaledVector(g.v, Math.sin(a) * r);
    d.vel.copy(g.dir).multiplyScalar(up + Math.random() * upSpread).addScaledVector(g.u, Math.cos(b) * push).addScaledVector(g.v, Math.sin(b) * push);
    d.life = 3;
    d.size = size + Math.random() * sizeSpread;
    const roll = Math.random();
    dropMesh.setColorAt(dropNext, DROP_TINTS[roll < 0.55 ? 0 : roll < 0.85 ? 1 : 2]);
    dropNext = (dropNext + 1) % DROPS;
  }
  dropMesh.instanceColor.needsUpdate = true;
  dropsAlive = true;
}

function updateDrops(dt) {
  if (!dropsAlive) return;
  dropsAlive = false;
  for (let i = 0; i < DROPS; i++) {
    const d = drops[i];
    if (d.life <= 0) continue;
    d.life -= dt;
    d.vel.addScaledVector(d.g.dir, -DROP_FALL * dt);
    d.pos.addScaledVector(d.vel, dt);
    const along = d.pos.dot(d.g.dir), off = tmpA.copy(d.pos).addScaledVector(d.g.dir, -along).length();
    const floor = off < 0.36 ? VENT : off < 0.8 ? (VENT * (0.8 - off)) / 0.44 : 0;
    if (d.vel.dot(d.g.dir) < 0 && along - d.g.base < floor) d.life = 0;
    if (d.life <= 0) {
      dropMesh.setMatrixAt(i, tmpM.makeScale(0, 0, 0));
      continue;
    }
    dropsAlive = true;
    const speed = d.vel.length(), stretch = 1 + Math.min(0.45, speed * 0.05);
    tmpQ.setFromUnitVectors(Y_AXIS, tmpB.copy(d.vel).divideScalar(speed || 1));
    dropMesh.setMatrixAt(i, tmpM.compose(d.pos, tmpQ, tmpS.set(d.size / Math.sqrt(stretch), d.size * stretch, d.size / Math.sqrt(stretch))));
  }
  dropMesh.instanceMatrix.needsUpdate = true;
}

function updateGeysers(now, server) {
  const dt = Math.min(0.1, (now - places.sprayAt) / 1000);
  places.sprayAt = now;
  const t = now / 1000;
  places.geysers.forEach((g, i) => {
    const blasting = now - g.blast < 700, ready = server >= g.until;
    const fill = ready ? 1 : clamp(1 - (g.until - server) / (PLACES.geyser.rest * 1000), 0, 1);
    const near = camera.position.distanceTo(tmpC.copy(g.dir).multiplyScalar(g.base)) < GEYSER_VIEW;
    g.h += ((blasting ? 12 : 0) - g.h) * (1 - Math.exp(-dt * (blasting ? 26 : 5)));
    g.spray.visible = g.jet.visible = g.h > 0.05;
    if (g.spray.visible) {
      const wide = (0.55 + 0.75 * Math.min(1, g.h / 5)) * (1 + 0.08 * Math.sin(t * 31 + i));
      g.spray.scale.set(wide, g.h, wide);
      g.jet.scale.set(wide, g.h * 0.96, wide);
    }
    g.pulse = Math.max(0, g.pulse - dt * 3.5);
    const swell = blasting ? 0.05 : ready ? 0.8 + 0.12 * Math.sin(t * 7 + i) + 0.07 * Math.sin(t * 17 + i * 3) + g.pulse : 0.05 + 0.6 * fill * fill;
    g.swell += (swell - g.swell) * (1 - Math.exp(-dt * 14));
    const wideWater = 0.75 + 0.25 * fill + 0.15 * g.pulse;
    g.water.scale.set(wideWater, g.swell, wideWater);
    if (!near) return;
    const top = VENT + 0.25 * g.swell;
    if (blasting) {
      for (g.sprayIn -= dt; g.sprayIn < 0; g.sprayIn += 1 / 90) spout(g, 1, VENT + g.h * 0.85, 0.25, 1, 4, 4.5, 0.1, 0.09);
      return;
    }
    g.hopIn -= dt;
    if (g.hopIn <= 0 && (ready || fill > 0.75)) {
      g.hopIn = ready ? 0.07 + Math.random() * 0.18 : 0.12 + 0.4 * (1 - fill);
      spout(g, Math.random() < 0.3 ? 2 : 1, top - 0.04, 0.17, 2, 1.8, 0.9, 0.055, 0.035);
    }
    if (!ready) return;
    g.spitIn -= dt;
    if (g.spitIn <= 0) {
      g.spitIn = 0.5 + Math.random() * 0.75;
      g.pulse = 0.55;
      spout(g, 4 + Math.floor(Math.random() * 4), top - 0.04, 0.12, 6.5, 3.5, 1.8, 0.1, 0.07);
    }
  });
  updateDrops(dt);
}

export function eruptGeyser(g, now) {
  g.blast = now;
  g.pulse = 0;
  g.sprayIn = 0;
  if (camera.position.distanceTo(tmpC.copy(g.dir).multiplyScalar(g.base)) > GEYSER_VIEW * 1.5) return;
  spout(g, 34, VENT, 0.22, 9, 8, 3.2, 0.11, 0.09);
  spout(g, 16, VENT * 0.6, 0.5, 2, 2.5, 4.5, 0.08, 0.05);
  ringEffect(g.dir, g.base + 0.12, 0.6, 3.2, 0.45, '#c9f4ff', false);
}

export function updatePlaces(now) {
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
    if (z.drop) z.drop();
    else {
      scene.remove(z.mesh);
      z.mesh.material.dispose();
    }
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
  burst(tmpB.copy(hole).multiplyScalar(R + state.world.height(hole.x, hole.y, hole.z) + 1.5), hole, Math.random() < 0.5 ? '#a26bff' : '#5ff2ff', 2, 3.5, 0.8);
}
