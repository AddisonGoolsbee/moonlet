import { ABILITY, JUMP_GRAVITY } from '../shared/world.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { audio as sound } from './audio.js';
import { state } from './state.js';
import { send } from './net.js';
import { coarse, canvas, clamp } from './scene.js';
import { play } from './sound.js';
import { startTour, leaveTour, stopKillcam, tour } from './camera.js';
import { pick, abilityState } from './ui.js';
import { me, ability, takeOff, AUTO_KEY } from './motion.js';

export const keys = new Set();
const PICK_KEYS = { Digit1: 0, Digit2: 1, Digit3: 2 };

export const touch = { on: coarse, move: null, look: null, x: 0, z: 0, turn: 0, tilt: 0 };
const touchEl = document.getElementById('touch'), moveStick = document.getElementById('stick-move'), aimStick = document.getElementById('stick-aim');
const jumpBtn = document.getElementById('touch-jump'), abilityBtn = document.getElementById('touch-ability');
const STICK_REACH = 55, TURN_RATE = 3.2, TILT_RATE = 1.6;

export function initInput() {
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => sound.unlock());
  hud.onPlay((name) => {
    if (touch.on && document.fullscreenEnabled && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => screen.orientation.lock('landscape')).catch(() => {});
    }
    if (me.playing) return;
    state.fullNote = '';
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
        state.mouseFire = true;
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
  canvas.addEventListener('touchend', touchEnd);
  canvas.addEventListener('touchcancel', touchEnd);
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
  window.addEventListener('keyup', (e) => keys.delete(e.code));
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
    if (e.button === 0) state.mouseFire = true;
    if (e.button === 2) ability(performance.now());
  });
  window.addEventListener('mouseup', () => { state.mouseFire = false; });
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    state.yawDelta -= e.movementX * 0.0026;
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
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (!tour.on) return;
    e.preventDefault();
    tour.dist = clamp(tour.dist * Math.exp(e.deltaY * 0.001), 7, 45);
  }, { passive: false });
}

export function capturePointer() {
  if (touch.on || !me.playing || me.dead || document.pointerLockElement === canvas) return;
  const lock = canvas.requestPointerLock();
  if (lock) lock.catch(() => {});
}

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
    coach.did('auto');
    coach.heard('auto');
  }
  keys.add(e.code);
}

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
      state.mouseFire = false;
    }
  }
}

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

export function updateTouch(dt) {
  const show = touch.on && me.playing && !me.dead;
  touchEl.style.display = show ? '' : 'none';
  if (!show) return;
  state.yawDelta -= touch.turn * TURN_RATE * dt;
  me.pitch = clamp(me.pitch + touch.tilt * TILT_RATE * dt, 0.08, 1.25);
  const { label } = abilityState(performance.now());
  abilityBtn.hidden = label === null;
  if (label !== null && abilityBtn.textContent !== label) abilityBtn.textContent = label;
  const jump = me.swimming ? 'Dive' : me.stats.pound && me.y > 0.6 ? 'Slam' : 'Jump';
  if (jumpBtn.textContent !== jump) jumpBtn.textContent = jump;
}
function releaseInput() {
  keys.clear();
  state.mouseFire = false;
  touch.move = touch.look = null;
  touch.x = touch.z = touch.turn = touch.tilt = 0;
  stickRelease(moveStick);
  stickRelease(aimStick);
}
const endDrag = (e) => {
  if (tour.drag?.id === e.pointerId) tour.drag = null;
};
