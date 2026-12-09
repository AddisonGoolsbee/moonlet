import * as THREE from 'three';
import { R, sunDirection } from '../shared/world.js';
import { toonMaterial, MoonBoss } from './models.js';
import { scene, lite, Y_AXIS, anyTangent, tmpB, tmpD, tmpQ, tmpM, tmpC, tmpS, tmpA, tangentize, ground, smooth, camera, clamp, eventOn, FOG_OFF, post } from './scene.js';
import { eye, focus } from './camera.js';
import { me } from './motion.js';

const sunDir = new THREE.Vector3(1, 0.3, 0).normalize();
const streak = { t: 1, from: new THREE.Vector3(), dir: new THREE.Vector3(), next: 0 };

const CLOUDS = 18, PUFFS = 6;
const clouds = [];
const wind = new THREE.Vector3(0.8, 0.15, -0.6).normalize();

export const sunNow = [0, 0, 0];

const FOG_DAY = new THREE.Color('#c6d0da'), FOG_NIGHT = new THREE.Color('#8e9bad');
let mist = 0;

let sun, ambient, skyGroup, stars, giant, meteorStreak, cloudMesh, wispTexture, wisps;
export let sky, moon;

export function initSky() {
  sun = new THREE.DirectionalLight('#fff3dc', 2.6);
  ambient = new THREE.AmbientLight('#b4c0ff', 1.4);
  scene.add(sun, ambient);
  skyGroup = new THREE.Group();
  scene.add(skyGroup);
  sky = new THREE.Mesh(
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
  stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 2.2, sizeAttenuation: false, transparent: true, depthWrite: false }));
  stars.frustumCulled = false;
  skyGroup.add(stars);
  giant = new THREE.Mesh(new THREE.IcosahedronGeometry(70, 2), toonMaterial({ color: '#f2a65a' }));
  giant.geometry.computeVertexNormals();
  const giantRing = new THREE.Mesh(new THREE.RingGeometry(95, 140, 64), new THREE.MeshBasicMaterial({ color: '#ffe2b0', transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }));
  giantRing.rotation.x = 1.25;
  giant.add(giantRing);
  giant.position.set(-520, 260, -380);
  skyGroup.add(giant);
  meteorStreak = new THREE.Mesh(new THREE.BoxGeometry(26, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
  meteorStreak.visible = false;
  skyGroup.add(meteorStreak);
  cloudMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: '#f6f8ff', transparent: true, opacity: 0.97, depthWrite: false }), CLOUDS * PUFFS);
  cloudMesh.frustumCulled = false;
  scene.add(cloudMesh);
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
  wispTexture = softTexture(Array.from({ length: 9 }, () => {
    const a = Math.random() * Math.PI * 2, d = Math.random() * 24;
    return [64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 20 + Math.random() * 18, 0.3];
  }));
  wisps = Array.from({ length: lite ? 8 : 14 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: wispTexture, transparent: true, opacity: 0, depthWrite: false }));
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, dir: new THREE.Vector3(), drift: new THREE.Vector3(), speed: 0, lift: 0, size: 0, spin: 0, age: -1 };
  });
  moon = new MoonBoss();
  scene.add(moon.group);
}

export function updateClouds(dt, now) {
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

export function softTexture(blobs) {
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

export function updateSky(dt) {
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
