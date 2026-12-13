import * as THREE from 'three';
import { R, ASCEND, EVENTS, ABILITY, JUMP_COOLDOWN, SWIM, slowShare } from '../shared/world.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { audio as sound } from './audio.js';
import { scene, ground, Y_AXIS, tmpA, tangentize, tmpB, clamp, avatars, critters, screenPoint, tmpC, camera, eventOn, timed, serverNow, roster } from './scene.js';
import { sky } from './sky.js';
import { play } from './sound.js';
import { boss, meteors } from './events.js';
import { tour } from './camera.js';
import { send } from './net.js';
import { touch } from './input.js';
import { me, moonPilot, inSprings } from './motion.js';

export const rank = { place: 0, above: 0, passed: null };

const guides = {};

const compass = document.getElementById('compass');
let compassHalf = 0;

const hitFrom = { dir: new THREE.Vector3(), until: 0 };

export const reign = { id: 0, stage: 0, mine: false, resting: false };

const pips = document.getElementById('pips'), pipJump = document.getElementById('pip-jump'), pipJumpFill = document.getElementById('pip-jump-fill');
const pipDive = document.getElementById('pip-dive'), pipDiveFill = document.getElementById('pip-dive-fill');

const pipAbility = document.getElementById('pip-ability'), pipAbilityLabel = document.getElementById('pip-ability-label');
let knownAbility = null;
const pipShown = new Map();

let hudAt = 0;

export let beam;

export function initGuides() {
  window.addEventListener('resize', measureCompass);
  measureCompass();
  makeGuide('crown', '#ffd84a', '♛');
  makeGuide('boss', '#ff7a6a', '☾');
  makeGuide('ship', '#fff1d0', '▲');
  makeGuide('gold', '#ffe066', '★');
  makeGuide('hill', '#6dff9a', '▲');
  makeGuide('blackhole', '#a26bff', '◉');
  makeGuide('giant', '#ff4d6d', '◆');
  makeGuide('lava', '#ff8a24', '▼');
  makeGuide('prey', '#ff5a4f', '◎');
  beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.9, 70, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  beam.visible = false;
  scene.add(beam);
}

const measureCompass = () => { compassHalf = (Math.min(300, compass.parentElement.clientWidth) - 22) / 2; };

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

export function guide(kind, dir, show) {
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

export function markAttacker(by) {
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

export function updateHitMarker(now) {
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

export function pick(i) {
  const open = me.evo || me.offer;
  if (!me.playing || !open || i >= open.length || !hud.cardsReady()) return;
  send({ t: 'pick', i });
  play(me.evo ? 'evolve' : 'cardPick');
}

export const banner = (title, subtitle, kind) => {
  if (me.playing) hud.banner(title, subtitle, kind);
};

export function abilityState(now) {
  const label = moonPilot() ? 'Meteor storm' : me.pilot ? 'Death ray' : me.stats.dash ? 'Dash' : me.stats.turrets ? 'Plant turret' : me.stats.stasis ? 'Stasis' : me.stats.reflect ? 'Shield' : me.stats.grapple ? 'Grapple' : null;
  const span = (moonPilot() ? ASCEND.storm.every : me.pilot ? EVENTS.ship.ray.cooldown : me.stats.dash ? ABILITY.dash.cooldown : me.stats.stasis ? ABILITY.stasis.cooldown : me.stats.reflect ? ABILITY.reflect.cooldown : me.stats.grapple ? ABILITY.grapple.cooldown : ABILITY.turret.cooldown) * 1000;
  return { label: me.playing && !me.dead ? label : null, ready: clamp(1 - (me.abilityAt - now) / span, 0, 1) };
}
function pipSet(key, value, write) {
  if (pipShown.get(key) === value) return;
  pipShown.set(key, value);
  write(value);
}
export function updatePips(now) {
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
  const afloat = me.swimming && !me.diving && !me.pilot, refill = 1 - (me.diveAt - now) / (SWIM.diveCooldown * 1000);
  const surfaced = afloat && refill >= 1 && now - me.diveAt < 350;
  pipDive.classList.toggle('is-on', afloat && (refill < 1 || surfaced));
  pipDive.classList.toggle('is-ready', surfaced);
  pipSet('dive', `${(clamp(refill, 0, 1) * 100).toFixed(1)} 100`, (v) => pipDiveFill.setAttribute('stroke-dasharray', v));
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
export function updateHud(now) {
  if (now < hudAt) return;
  hudAt = now + 100;
  const { label, ready } = abilityState(now);
  hud.setAbility(label, ready);
  sound.setMusic(!me.playing && !tour.on ? 'menu' : boss.state === 1 || boss.state === 2 ? 'boss' : eventOn('ship') ? 'ship' : eventOn('eclipse') ? 'eclipse'
    : meteors.size > 0 || eventOn('swarm') || eventOn('quake') || eventOn('flood') || eventOn('blackhole') || eventOn('giant') || eventOn('lavagolem') || reign.mine ? 'danger' : sky.material.uniforms.uDay.value > 0.5 ? 'day' : 'night');
  const wait = me.stats.regenDelay - (now - me.hurtAt) / 1000;
  const soaking = me.playing && inSprings();
  hud.setRegen(!me.playing || me.dead || me.hp >= me.maxHp ? null : me.healing || soaking ? 'heal' : 'wait', clamp(1 - wait / me.stats.regenDelay, 0, 1));
  hud.setSlowed(me.playing && !me.dead && slowShare(me.slows, now) > 0);
  hud.setBurning(Boolean(avatars.get(me.id)?.burning));
  hud.setHealth(me.hp, me.maxHp);
  const names = {
    gravity: () => 'Low gravity', eclipse: () => 'Eclipse', bounty: (n) => `Bounty on ${n}`, ship: (n) => `${n} is flying the UFO`,
    hill: () => 'King of the hill', flood: () => 'Flood', rush: () => 'Gold rush', quake: () => 'Earthquake', ascend: (n) => `${n} is the Moon`,
    shuffle: () => 'Shuffle', fog: () => 'Fog', potato: (n) => `Hot potato: ${n}`, blackhole: () => 'Black hole', giant: (n) => `Giant: ${n}`,
    lavagolem: () => 'Lava golem',
  };
  const list = [];
  for (const [k, e] of timed) {
    const left = (e.until - serverNow()) / 1000;
    if (left <= 0) timed.delete(k);
    else if (Object.hasOwn(names, k)) list.push({ label: names[k](e.name), seconds: Math.ceil(left) });
  }
  hud.setEvents(list.slice(0, 3));
  hud.setCharge(me.charge > 0 ? me.charge : me.heat > 0 && !me.dead ? me.heat : null);
  const free = me.playing && !me.dead && !me.pilot && !me.offer && !me.evo;
  const lesson = coach.update(now, { active: free, touch: touch.on, auto: me.auto });
  hud.setCoach(lesson);
  const above = roster.get(rank.above), mine = roster.get(me.id);
  if (rank.passed && now > rank.passed.until) rank.passed = null;
  hud.setGoal(free ? coach.goal({
    ascend: me.ascend, mine: reign.mine, stage: reign.stage, resting: reign.resting, passed: rank.passed, place: rank.place,
    above: above && mine ? above.name : null, gap: above && mine ? above.score - mine.score + 1 : 0,
  }) : null);
  compass.classList.toggle('is-open', me.playing && !me.dead);
}
