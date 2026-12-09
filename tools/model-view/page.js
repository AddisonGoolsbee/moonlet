import * as THREE from 'three';
import { Avatar } from '../../public/models.js';

const params = new URLSearchParams(location.search), classes = (params.get('cls') || 'sprout').split(',');
const VIEWS = [[0, 1.1, 4.2], [2.6, 1.3, 3.3], [4.2, 1.1, 0], [0, 1.4, -4.2], [0, 6, 0.01], [2.2, 3.4, -3.4]];
const W = 420, H = 420;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W * VIEWS.length, H * classes.length);
renderer.setScissorTest(true);
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

classes.forEach((cls, row) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#8fc7e8');
  scene.add(new THREE.HemisphereLight('#ffffff', '#5a7a4a', 1.6));
  const sun = new THREE.DirectionalLight('#fff4d6', 2.2);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(3, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#7cc46a' }));
  scene.add(ground);
  const avatar = new Avatar({ hue: Number(params.get('hue') || 28), name: cls });
  avatar.setClass(cls);
  for (let i = 0; i < 30; i++) avatar.update(1 / 30, { moving: false, recoil: 0, airborne: false, dash: false, swim: false, dive: false });
  scene.add(avatar.group);
  VIEWS.forEach((at, col) => {
    const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 100);
    camera.position.set(...at);
    camera.lookAt(0, 0.75, 0);
    renderer.setViewport(col * W, (classes.length - 1 - row) * H, W, H);
    renderer.setScissor(col * W, (classes.length - 1 - row) * H, W, H);
    renderer.render(scene, camera);
  });
});
const out = document.createElement('pre');
out.id = 'png';
out.textContent = renderer.domElement.toDataURL('image/png');
document.body.appendChild(out);
