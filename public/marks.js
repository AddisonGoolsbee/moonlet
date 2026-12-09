import * as THREE from 'three';
import { R } from '../shared/world.js';
import { scene, tangentize, anyTangent, ground } from './scene.js';
import { me } from './motion.js';

// Red ring means get out, gold ring means get in. White is your own blast, which never hurts you.
export const RING_RED = '#ff4a2e', RING_GOLD = '#ffd84a', RING_WIDTH = 0.6;
export const ringFor = (owner) => (owner === me.id ? '#ffffff' : RING_RED);
export const ringPulse = () => 0.78 + Math.sin(performance.now() / 60) * 0.22;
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

export function placeMark(mark, dir, heading) {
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

export function setMark(mark, fill, glow) {
  mark.mesh.material.uniforms.uFill.value = fill;
  mark.mesh.material.uniforms.uGlow.value = glow;
}

export function dropMark(mark) {
  scene.remove(mark.mesh);
  mark.mesh.geometry.dispose();
  markPool.push(mark.mesh.material);
}

// Holds a ring on a moving spot for as long as `on` is true.
export function keepMark(mark, on, dir, radius, color) {
  if (!on) {
    if (mark) dropMark(mark);
    return null;
  }
  if (!mark) return ringMark(dir, radius, color);
  placeMark(mark, dir);
  return mark;
}

export function ringMark(dir, radius, color, floor) {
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

export function laneMark(half, length, color) {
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

export const warnings = [];

export function warnGround(dir, radius, seconds, color) {
  warnings.push({ mark: ringMark(dir, radius, color), t: 0, seconds });
}
