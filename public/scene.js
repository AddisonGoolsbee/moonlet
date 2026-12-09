import * as THREE from 'three';
import { state } from './state.js';

export const Y_AXIS = new THREE.Vector3(0, 1, 0);

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const params = new URLSearchParams(location.search);
export const roomCode = params.get('room')?.toUpperCase();
export const coarse = matchMedia('(pointer: coarse)').matches;
export const lite = params.has('lite') || coarse;
document.body.classList.toggle('is-touch', coarse);
export const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(lite ? Math.min(window.devicePixelRatio, coarse ? 1.5 : 1) : Math.min(window.devicePixelRatio, 2));
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = length( mvPosition.xyz );\n#endif';
export const FOG_OFF = [1500, 2000];
export const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#c6d0da', ...FOG_OFF);
export const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2000);

const target = new THREE.WebGLRenderTarget(1, 1, { samples: lite ? 0 : 4, type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
export const post = new THREE.ShaderMaterial({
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

export function render() {
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(postScene, postCamera);
}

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

export const nodeViews = [];

export const avatars = new Map();
export const roster = new Map();
export const shots = new Map();
export const critters = new Map();

export const serverNow = () => performance.now() + state.serverOffset;

export const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpS = new THREE.Vector3();
export const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3(), tmpD = new THREE.Vector3();
export const tmpColor = new THREE.Color();

export function hash(i) {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const ground = (v) => Math.max(state.world.height(v.x, v.y, v.z), state.sea);

export const timed = new Map();
export const eventOn = (k) => timed.has(k) && serverNow() < timed.get(k).until;

export function tangentize(v, up) {
  return v.addScaledVector(up, -v.dot(up)).normalize();
}

export function anyTangent(up, out) {
  out.crossVectors(up, Math.abs(up.y) < 0.9 ? Y_AXIS : tmpC.set(1, 0, 0));
  return out.normalize();
}

export function orient(object, up, forward) {
  tmpD.crossVectors(up, forward);
  object.quaternion.setFromRotationMatrix(tmpM.makeBasis(tmpD, up, forward));
}

export function screenPoint(v) {
  tmpB.copy(v).project(camera);
  return [(tmpB.x * 0.5 + 0.5) * window.innerWidth, (-tmpB.y * 0.5 + 0.5) * window.innerHeight];
}
