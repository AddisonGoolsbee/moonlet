#!/usr/bin/env node
// Prints the numbers that decide fights, straight from shared/world.js, so a change can be checked against written targets before it ships.
import { CLASSES, CLASS_KEYS, CARDS, CRITTERS, NODE_TYPES, ABILITY, UNDERDOG, JUMP_GRAVITY, deriveStats, maxHpAt, shotRange, xpNeed, xpTotal, bounty } from '../shared/world.js';

const TARGETS = {
  ttkSameClass: [3, 6],
  ttkVsSprout: [2.5, 7],
  veteranEdge: [1.5, 3],
  blobPackKillsIdle: [6, 14],
  minutesToLevel10: [3, 6],
  minutesToLevel20: [10, 18],
};

function build(level) {
  const order = ['heavy', 'quick', 'skin', 'legs', 'reach', 'sling'], cards = [], count = {};
  for (let i = 0; cards.length < level - 1 && i < 200; i++) {
    const id = order[i % order.length], card = CARDS.find((c) => c.id === id);
    if ((count[id] || 0) >= card.max) continue;
    count[id] = (count[id] || 0) + 1;
    cards.push(id);
  }
  return cards;
}

function profile(cls, level) {
  const s = deriveStats(cls, build(level));
  const ramp = s.ramp ? (1 + s.ramp) / 2 : 1;
  const direct = s.damage * s.barrels * s.fireRate * ramp * (1 + s.crit) * (s.overcharge ? 1 + (ABILITY.overcharge.scale - 1) / s.overcharge : 1);
  const drones = s.drones * ((ABILITY.drone.damage * (1 + ABILITY.drone.perLevel * (level - 1)) * (1 + ABILITY.drone.burn)) / ABILITY.drone.every);
  const melee = s.stomp ? (s.stomp / Math.max(1, (2 * s.jump) / JUMP_GRAVITY)) * 0.5 : 0;
  return { cls, level, hp: maxHpAt(s, level), dps: direct + drones + melee, burst: s.damage * s.barrels, range: shotRange(s), speed: s.moveSpeed, stomp: s.stomp, resist: Math.min(s.resist, 0.5) };
}

function underdog(attacker, victim) {
  const gap = victim.level - attacker.level;
  return gap > 0 ? Math.min(UNDERDOG.max, 1 + UNDERDOG.perLevel * gap) : Math.max(UNDERDOG.min, 1 + (UNDERDOG.perLevel / 2) * gap);
}
const ttk = (a, v) => v.hp / (a.dps * (1 - v.resist) * underdog(a, v));
const flag = (value, [lo, hi]) => (value < lo ? ' LOW' : value > hi ? ' HIGH' : '');
const pad = (text, n) => String(text).padEnd(n);

for (const level of [1, 10, 20, 30]) {
  const tier = level >= 20 ? 2 : level >= 10 ? 1 : 0;
  const rows = CLASS_KEYS.filter((id) => CLASSES[id].tier === tier).map((id) => profile(id, level));
  const sprout = profile('sprout', level);
  console.log(`\nLevel ${level}: ${pad('class', 10)}${pad('hp', 6)}${pad('dps', 7)}${pad('per hit', 9)}${pad('range', 7)}${pad('speed', 7)}${pad('stomp', 7)}${pad('TTK mirror', 16)}TTK on sprout / sprout on it`);
  for (const r of rows) {
    const mirror = ttk(r, r), on = ttk(r, sprout), by = ttk(sprout, r);
    console.log(`          ${pad(r.cls, 10)}${pad(r.hp, 6)}${pad(r.dps.toFixed(0), 7)}${pad(r.burst.toFixed(0), 9)}${pad(r.range.toFixed(0), 7)}${pad(r.speed.toFixed(1), 7)}${pad(r.stomp, 7)}${pad(mirror.toFixed(1) + 's' + flag(mirror, TARGETS.ttkSameClass), 16)}${on.toFixed(1)}s${flag(on, TARGETS.ttkVsSprout)} / ${by.toFixed(1)}s${flag(by, TARGETS.ttkVsSprout)}`);
  }
}

console.log('\nVeteran edge (how many times longer the low level needs than the high level, same class, underdog rule included)');
for (const [low, high] of [[1, 10], [5, 15], [10, 20], [10, 30]]) {
  const a = profile('sprout', low), b = profile('sprout', high), edge = ttk(a, b) / ttk(b, a);
  console.log(`  level ${low} vs ${high}: ${ttk(a, b).toFixed(1)}s vs ${ttk(b, a).toFixed(1)}s, edge ${edge.toFixed(2)}x${flag(edge, TARGETS.veteranEdge)}`);
}

const fresh = profile('sprout', 1);
const pack = (3 * CRITTERS.blob.touch) / 0.8;
console.log(`\nEnemies vs a level 1 Sprout (${fresh.hp} hp, ${fresh.dps.toFixed(0)} dps)`);
console.log(`  3 blobs biting an idle player: ${(fresh.hp / pack).toFixed(1)}s to knock out${flag(fresh.hp / pack, TARGETS.blobPackKillsIdle)}; killing one blob takes ${(CRITTERS.blob.hp / fresh.dps).toFixed(1)}s`);
for (const id of ['spitter', 'golem', 'sentinel', 'warden']) {
  const c = CRITTERS[id], hurt = (c.touch ? c.touch / 0.8 : 0) + (c.shoot ? (c.shoot.damage * c.shoot.burst) / c.shoot.every : 0) + (c.slam ? c.slam.damage / c.slam.every : 0);
  console.log(`  ${pad(id, 9)} ${hurt.toFixed(0)} dps to you (${(fresh.hp / hurt).toFixed(1)}s to knock out), ${(c.hp / fresh.dps).toFixed(1)}s for you to kill, ${c.xp} xp`);
}

const xpPerMinute = (p) => {
  const mix = [['oak', 3], ['rock', 2], ['crag', 1], ['blob', 2]];
  let xp = 0, seconds = 0;
  for (const [id, n] of mix) {
    const def = NODE_TYPES[id] || CRITTERS[id];
    xp += def.xp * n;
    seconds += n * (def.hp / p.dps + 2.5);
  }
  return (xp / seconds) * 60;
};
let minutes = 0, marks = {};
for (let level = 1; level < 30; level++) {
  minutes += xpNeed(level) / xpPerMinute(profile(level >= 20 ? 'gatling' : level >= 10 ? 'sprayer' : 'sprout', level));
  if (level + 1 === 10 || level + 1 === 20 || level + 1 === 30) marks[level + 1] = minutes;
}
console.log(`\nFarming only, no fights: level 10 at ${marks[10].toFixed(1)} min${flag(marks[10], TARGETS.minutesToLevel10)}, level 20 at ${marks[20].toFixed(1)} min${flag(marks[20], TARGETS.minutesToLevel20)}, level 30 at ${marks[30].toFixed(1)} min`);
console.log(`Bounty for knocking out a level 10 / 20 / 30: ${bounty(xpTotal(10), 1)} / ${bounty(xpTotal(20), 1)} / ${bounty(xpTotal(30), 1)} xp (a level 20 needs ${xpNeed(20)} for its next level)`);
