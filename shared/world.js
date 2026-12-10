import alea from 'alea';
import { createNoise3D } from 'simplex-noise';
export let R = 54;
export let PLACE_SCALE = 1;
export const SEA_FLOOR = -1.6;
export const TICK_MS = 50;
export const SHOT_ALT = 1.0;
export const JUMP_DODGE = 1.8;
export const PLAYER_RADIUS = 0.7;
export const LEVEL_CAP = 30;
export const EVOLVE_LEVELS = [10, 20];
export const POPULATION = 10;
export const PROTECT_MS = 3000;
export const UNDERDOG = { perLevel: 0.015, max: 1.5, min: 0.8 };
export const REIGN = {
  steps: [4000, 6000, 9000, 13000],
  stages: 4,
  hunters: { every: 18, blobs: [0, 4, 5, 6, 8], poppers: [0, 2, 3, 4, 5], spitters: [0, 2, 3, 4, 5], chargers: [0, 0, 1, 2, 3], golems: [0, 0, 0, 1, 2], near: 22 },
  barrage: { every: 4, rocks: [0, 0, 1, 2, 3], spread: 7, escape: 1.5 },
  pods: { every: 30, count: [0, 0, 0, 1, 2], gap: [14, 20], life: 40 },
  giant: 0.15,
};
export const ASCEND = {
  duration: 75, cooldown: 900, hp: 1950, hpPerPlayer: 250, speed: 2.4, ringEvery: 2.2, ringShots: 14, xp: 2500, starHp: 0.05, maxStars: 5, surviveStars: 2,
  rocks: { rate: 1.2, speed: 22, range: 48, radius: 0.9, damage: 180 },
  storm: { every: 8, near: 7, rocks: 2, reach: Infinity },
};
export const SPAWN_CLEARANCE = 18;
export const RESPAWN_MS = 3500;
export const DEATH_LEVEL_KEEP = 0.5;
export const RARITY_WEIGHTS = [0.7, 0.24, 0.06];
export const RARITY_NAMES = ['common', 'uncommon', 'rare'];
export let DAY_SECONDS = 360;
export const GRAVITY = 22;
export const JUMP_GRAVITY = 60.8;
export const FIRE_CEILING = 7;
export const NODE_PAD = 0.3;
export const WARP = { pop: 0.65, hop: 10 };
export const JUMP_COOLDOWN = 0.65;
export const AIR_DODGE = 0.25;
export const STOMP_RADIUS = 4.5;
export const STOMP_FALLOFF = 0.6;
export const STOMP_HOP = 0.6;
export const MAX_ELEVATION = 1.45;
export const PLAYER_HEIGHT = 1.9;
export const LAUNCH_FADE = 8;
export const SWIM = { depth: -0.02, speed: 0.6, diveSpeed: 0.35, diveTime: 2, diveCooldown: 3, diveDepth: -1, hop: 0.6, hopMs: 280, sink: 7, pop: 5.5 };
export const LUCKY = { chance: 0.06, xp: 5 };

export const xpNeed = (level) => Math.round(36 * Math.pow(1.13, level - 1));
export const xpTotal = (level) => {
  let sum = 0;
  for (let i = 1; i < level; i++) sum += xpNeed(i);
  return sum;
};
export const bounty = (score, multiplier) => Math.round(20 + Math.min(score, xpTotal(LEVEL_CAP)) * multiplier);
export const maxHpAt = (stats, level) => Math.round(stats.maxHp * (1 + 0.025 * (level - 1)));
export const sizeOf = (level) => 1 + 0.03 * (level - 1);
export const paceOf = (size) => 1.45 / Math.sqrt(size);
export const paceAt = (level) => paceOf(sizeOf(level)) * (1 - 0.1 * (Math.max(0, level - 20) / 10) ** 2);
export const OVERGROW = { max: 1.8, xp: 50000 };
export const overgrowth = (level, xp) => (level < LEVEL_CAP ? 0 : OVERGROW.max * (1 - Math.exp(-xp / OVERGROW.xp)));

// A vertical flight that started at ms `t` from height `y` with speed `v`, falling at `k` (scaled down in low gravity).
export const arc = (y, v, k, t, low) => ({ y, v, k, g: k * (low ? EVENTS.gravity.scale : 1), t });
export const arcY = (a, t) => {
  const s = (t - a.t) / 1000;
  return a.y + s * (a.v - (a.g * s) / 2);
};
export const arcV = (a, t) => a.v - (a.g * (t - a.t)) / 1000;
export const arcLeft = (a, t) => (a.g ? (a.v + Math.sqrt(a.v * a.v + 2 * a.g * Math.max(0, a.y))) / a.g : Math.max(0, a.y) / -a.v) - (t - a.t) / 1000;
export const diveScale = (size) => 2 * size - 1;
export const diveY = (ms, size) => (ms < SWIM.hopMs ? Math.sin((ms / SWIM.hopMs) * Math.PI) * SWIM.hop : Math.max(SWIM.diveDepth, ((SWIM.hopMs - ms) / 1000) * SWIM.sink) * diveScale(size));

export function sunDirection(ms, out) {
  const a = (ms / 1000) * ((Math.PI * 2) / DAY_SECONDS), len = Math.sqrt(1.09);
  out[0] = Math.cos(a) / len;
  out[1] = 0.3 / len;
  out[2] = Math.sin(a) / len;
  return out;
}

export const MEND = { delay: 8, rate: 0.08 };

export const NODE_TYPES = {
  pine: { hp: 30, xp: 9, respawn: 25, radius: 0.75, height: 5.25 },
  oak: { hp: 30, xp: 9, respawn: 25, radius: 0.825, height: 4.5 },
  palm: { hp: 24, xp: 9, respawn: 25, radius: 0.6, height: 4.2 },
  rock: { hp: 45, xp: 12, respawn: 30, radius: 1.275, height: 1.35 },
  elder: { hp: 105, xp: 30, respawn: 50, radius: 1.3, height: 7.1 },
  crag: { hp: 170, xp: 48, respawn: 60, radius: 1.8, height: 2.2 },
  crystal: { hp: 160, xp: 50, respawn: 80, radius: 1.05, height: 2.55 },
  mega: { hp: 600, xp: 130, respawn: 120, radius: 1.5, height: 4.0 },
  spire: { hp: 2400, xp: 900, respawn: 180, radius: 1.6, height: 9.0 },
  boom: { hp: 26, xp: 10, respawn: 40, radius: 0.9, height: 1.65, blast: { radius: 5, damage: 110, chain: 150 } },
  obsidian: { hp: 150, xp: 90, respawn: 90, radius: 1.5, height: 2.4 },
  core: { hp: 450, xp: 320, respawn: 150, radius: 1.7, height: 3.8 },
};

export const CRITTERS = {
  blob: { hp: 68, speed: 4.4, radius: 0.8, height: 1.3, touch: 8, xp: 12, sense: 13, count: 24 },
  hopper: { hp: 30, speed: 9.5, radius: 0.4, height: 1.0, touch: 0, xp: 100, sense: 15, count: 14 },
  spitter: { hp: 82, speed: 2.6, radius: 0.7, height: 1.6, touch: 0, xp: 24, sense: 20, count: 6, shoot: { every: 1.6, damage: 24, speed: 13, range: 17, radius: 0.45, burst: 1 } },
  golem: { hp: 480, speed: 3.4, radius: 1.5, height: 2.9, touch: 36, xp: 220, sense: 18, count: 6, slam: { reach: 4.5, wind: 0.75, radius: 5, damage: 57, knock: 6, every: 3.2, leap: { near: 7, far: 12, span: 8, wind: 0.75, seconds: 0.75, every: 9 } } },
  sentinel: { hp: 1050, speed: 0, radius: 1.0, height: 3.3, lift: 0.9, touch: 0, xp: 300, sense: 26, count: 0, respawn: 90, shoot: { every: 1.3, damage: 25, speed: 22, range: 28, radius: 0.5, burst: 3 } },
  golden: { hp: 120, speed: 10, radius: 0.45, height: 1.1, touch: 0, xp: 400, sense: 18, count: 0 },
  shard: { hp: 60, speed: 0, radius: 0.75, height: 1.6, lift: 0.15, touch: 0, xp: 150, sense: 0, count: 0 },
  warden: { hp: 650, speed: 3.4, radius: 1.7, height: 3.3, touch: 45, xp: 400, sense: 22, count: 0, shoot: { every: 1.2, damage: 38, speed: 20, range: 24, radius: 0.6, burst: 3 } },
  turret: { hp: 65, speed: 0, radius: 0.4, height: 1.0, touch: 0, xp: 20, sense: 16, count: 0, shoot: { every: 0.7, damage: 0.265, speed: 26, range: 16, radius: 0.35, burst: 1 } },
  popper: { hp: 40, speed: 6, radius: 0.6, height: 1.1, touch: 0, xp: 18, sense: 16, count: 8, fuse: { range: 2.4, seconds: 0.8, radius: 3.6, damage: 60 } },
  charger: { hp: 180, speed: 3, radius: 1.0, height: 1.3, touch: 0, xp: 45, sense: 18, count: 6, charge: { range: 11, wind: 0.7, speed: 18, seconds: 0.75, damage: 55, knock: 6, every: 3.5 } },
  lavagolem: { name: 'the lava golem', hp: 4200, speed: 7.5, radius: 3.2, height: 7.6, touch: 80, xp: 1200, sense: 400, count: 0, slam: { reach: 6.5, wind: 0.8, radius: 8, damage: 110, knock: 9, every: 2.8, leap: { near: 10, far: 22, span: 13, wind: 0.8, seconds: 0.9, every: 4 } } },
};
export const CRITTER_KEYS = Object.keys(CRITTERS);
export const LEAP_RISE = 5;
export const leapHeight = (share) => (share > 0 && share < 1 ? Math.sin(share * Math.PI) * LEAP_RISE : 0);
export const critterBase = (def, leapShare) => (def.lift ?? 0) + leapHeight(leapShare);
export const ENRAGE = { speed: 1.35, touch: 1.5, sense: 1.4 };

export const ABILITY = {
  goo: { seconds: 3, radius: 3.2, dps: 12.9, slow: 0.299 },
  dash: { time: 0.45, speed: 3.6, cooldown: 5.6, slam: 49.1, sear: 17.6, burn: 0.5, reach: 1.2 },
  turret: { cooldown: 6, life: 40 },
  ramp: { time: 3 },
  minion: { life: 59.3 },
  drone: { every: 3.6, range: 20, speed: 10, radius: 0.75, damage: 20.6, perLevel: 0.025, burn: 1.5, pierce: 99 },
  split: { count: 3, damage: 0.3, range: 12, angle: 0.5, shard: 0.5 },
  blast: { damage: 0.4 },
  barrels: { gap: 0.5 },
  lob: { speed: 0.8, arc: 0.22 },
  overcharge: { scale: 2 },
  reflect: { cooldown: 7 },
  grapple: { range: 30, time: 0.6, height: 4, cooldown: 9.59 },
  stasis: { seconds: 3.5, cooldown: 8.71, slow: 0.2 },
  charge: { time: 1, damage: 1, size: 0.6, speed: 1, run: 0.2 },
  adrenaline: { below: 0.3, run: 1.3 },
  glass: { damage: 0.4, taken: 0.2 },
  chain: { damage: 0.4, range: 5 },
  lastStand: { protect: 0.5 },
  momentum: { build: 2, run: 0.3 },
  glide: { fall: 2.5 },
  execute: { below: 0.35 },
  pound: { slam: 28 },
  burn: { seconds: 3, ticks: 6 },
  slow: { by: 0.3 },
};

const SLOW_FLOOR = 0.2;
const SLOW_SHARE = { frost: () => ABILITY.slow.by, goo: () => ABILITY.goo.slow, stasis: () => 1 - ABILITY.stasis.slow };
export const noSlows = () => ({ frost: 0, goo: 0, stasis: 0 });

export function slowShare(slows, now) {
  let share = 0;
  for (const k in SLOW_SHARE) if (now < slows[k]) share = Math.max(share, SLOW_SHARE[k]());
  return share;
}

export function slowLeft(slows, now) {
  const share = slowShare(slows, now);
  let left = 0;
  for (const k in SLOW_SHARE) if (now < slows[k] && SLOW_SHARE[k]() === share) left = Math.max(left, slows[k] - now);
  return left;
}

export const slowPace = (slows, now) => Math.max(SLOW_FLOOR, 1 - slowShare(slows, now));

export const PLACES = {
  crown: { radius: 12, megas: 10, megaRing: [5.5, 10.5], sentinelRing: [9.8, 12.2], crystals: 12 },
  volcano: {
    radius: 19.5, rim: 10, crater: 8, floor: 2.6, lip: 5.2, jag: 1.6, breach: 0.3, dig: 0.55, bank: 0.9, lavaDps: 100, obsidian: 11,
    lake: { r: 4, lobes: [[2, 0.7], [3, 0.5]] }, river: { count: [2, 3], width: [1, 1.4], mouth: 0.7, step: 0.9, swing: 0.1, pool: 2.5 },
    lair: { ring: 6.9, chargers: 3, golems: 1, respawn: 45 }, spit: { every: 3, near: 3.5, warn: 1.2, radius: 4, damage: 90 },
  },
  springs: { radius: 5.5, heal: 14 },
  hole: { radius: 1.4, mound: 6, cooldown: 4, safe: 1 },
  geyser: { radius: 1.3, launch: 27, count: 6, rest: 5 },
};

export const EVENTS = {
  firstDelay: 60,
  gap: 90,
  cycle: ['meteor', 'hill', 'swarm', 'rush', 'ship', 'flood', 'gold', 'gravity', 'quake', 'moon', 'eclipse', 'bounty', 'shuffle', 'fog', 'potato', 'blackhole', 'giant', 'lavagolem'],
  shuffle: { duration: 4, delay: 3 },
  fog: { duration: 35 },
  potato: { duration: 30, near: 6, blast: 140, pass: 1.2 },
  blackhole: { duration: 30, grow: 2.5, near: 14, pull: 0.5, core: 3, dps: 90, shake: 25 },
  lavagolem: { duration: 75, climb: 3.5, stride: 3.4, print: 2.4, burn: 6, bomb: { every: 1.6, count: 3, spread: 2.5, near: 6, far: 32, warn: 1.4, radius: 4.5, damage: 90, burn: 2.5 } },
  giant: { duration: 40, scale: 2.5, damage: 3, hp: 1.75, xp: 700, survive: 900, camera: 1.6 },
  meteor: { duration: 22, every: 0.2, warn: 1.3, radius: 5.5, damage: 130, burn: 10, burnDps: 45, finaleWarn: 6, finaleRadius: 13, finaleDamage: 700, gentle: { below: 5, share: 0.3 } },
  swarm: { power: 34, near: [4, 8], rage: 15, haste: 1.5, fury: 1.6, life: 90, mix: { popper: [0.3, 1], spitter: [0.3, 1.5], charger: [0.3, 2.5], golem: [0.08, 6] } },
  gold: { life: 45 },
  gravity: { duration: 30, scale: 0.35 },
  moon: { duration: 110, descend: 6, radius: 5, hp: 1950, hpPerPlayer: 400, ringEvery: 2.5, ringShots: 16, shotSpeed: 15, shotRange: 70, shotDamage: 45, shotRadius: 0.75, rockEvery: 1.5, storm: { every: 10, near: 7, rocks: 2, reach: 60 }, speed: 1.6, xp: 1500 },
  eclipse: { duration: 40, xp: 2 },
  bounty: { duration: 45, multiplier: 2 },
  hill: { duration: 45, radius: 14, every: 2, xp: 50, share: 0.08 },
  flood: { duration: 35, rise: 1.4, swell: 5 },
  rush: { duration: 25 },
  quake: { duration: 26, delay: 1.5, stop: 4, every: 5.5, speed: 45, step: 3.4, zig: 0.6, past: 14, reach: 240, burst: 2.4, width: 0.9, warn: 0.9, damage: 150, burn: 6, burnDps: 120 },
  ship: { wait: 360, board: 3, fuel: 60, crashRadius: 9, crashDamage: 220, altitude: 16, speed: 1.8, laser: { rate: 5, range: 24, near: 1.5, delay: 0.25, splash: 1, damage: 18 }, ray: { warm: 0.4, seconds: 3, radius: 4.5, dps: 100, every: 0.25, cooldown: 9, slow: 0.5 } },
};

export const SHOT_KIND = { normal: 0, shell: 1, boss: 2, critter: 3, boulder: 4, ember: 5, moon: 6, ray: 7 };

export const BASE_STATS = {
  damage: 26.4, fireRate: 1.68, shotSpeed: 28, range: 23, shotRadius: 0.38, pierce: 0, barrels: 1, rear: 0, split: 0, blast: 0,
  maxHp: 200, regenDelay: 15, regenRate: 0.15, moveSpeed: 7.5, jump: 16.7, view: 1,
  stomp: 0, stompBoost: 1, fragile: 1, pound: 0, execute: 0, adrenaline: 0, lifesteal: 0, xpGain: 1, resist: 0, crit: 0, keep: 0, overcharge: 0,
  reflect: 0, prism: 0, stasis: 0, charge: 0, burn: 0, slow: 0, knock: 0, chain: 0, lastStand: 0, momentum: 0, glide: 0,
  spread: 0, ring: 0, ramp: 0, fireSlow: 1, dash: 0, drones: 0, raise: 0, goo: 0, turrets: 0, lob: 0, splash: 0, lap: 0, grapple: 0, boulder: 0,
};
const MULTIPLIED = new Set(['damage', 'fireRate', 'shotSpeed', 'range', 'shotRadius', 'maxHp', 'moveSpeed', 'jump', 'view']);

// An evolution starts from the class it grew out of: its mods apply on top of that class's, so it keeps everything the class had unless a number here says otherwise.
export const CLASSES = {
  sprout: { name: 'Sprout', tier: 0, from: null, desc: 'A plain pea shooter.', mods: {} },
  longshot: { name: 'Longshot', tier: 1, from: 'sprout', desc: 'Slow, heavy shots that fly far. You see farther.', mods: { maxHp: 0.889, damage: 2.87, fireRate: 0.42, shotSpeed: 2.2, range: 1.92, view: 1.35, pierce: 1 } },
  skywire: { name: 'Skywire', tier: 2, from: 'longshot', desc: 'Right mouse or Shift: grapple to where you aim and zip there. Heavy shots that fly far.', mods: { maxHp: 1.35, fireRate: 1.17, grapple: 1 } },
  orbiter: { name: 'Orbiter', tier: 2, from: 'longshot', desc: 'Heavier shots that fly a full lap of the planet and pass through 2 targets.', bans: ['reach'], mods: { maxHp: 1, damage: 1.14, shotSpeed: 0.91, lap: 1, pierce: 2 } },
  sprayer: { name: 'Sprayer', tier: 1, from: 'sprout', desc: 'A fast, loose stream of small shots.', mods: { maxHp: 1.3, damage: 0.942, fireRate: 2.2, range: 0.8, spread: 0.0638 } },
  hedgehog: { name: 'Hedgehog', tier: 2, from: 'sprayer', desc: 'Fires harder shots in 8 directions at once.', mods: { maxHp: 1.45, damage: 1.31, fireRate: 0.606, shotSpeed: 0.843, spread: 0, ring: 8 } },
  gatling: { name: 'Gatling', tier: 2, from: 'sprayer', desc: 'Hold fire to spin up: fire rate climbs, but you walk slower. Let go for a steady pace.', bans: ['charge'], mods: { maxHp: 1.4, damage: 0.889, fireRate: 0.625, range: 1.125, spread: 0.16, ramp: 2.5, fireSlow: 0.6 } },
  bruiser: { name: 'Bruiser', tier: 1, from: 'sprout', desc: 'Tough and fast, with a short gun. Jump on things: your landing hits everything nearby.', mods: { maxHp: 1.27, moveSpeed: 1.09, damage: 0.792, range: 0.6, jump: 1.3, stomp: 38.3 } },
  comet: { name: 'Comet', tier: 2, from: 'bruiser', desc: 'Right mouse or Shift: a blazing dash. Shots pass through you, you burn what you touch, and it ends in a shockwave.', mods: { maxHp: 1, damage: 1.2, dash: 1 } },
  pogo: { name: 'Pogo', tier: 2, from: 'bruiser', desc: 'Leap sky-high. Shots pass under you and your landing shakes the ground.', mods: { maxHp: 1.04, damage: 1.72, jump: 2, stomp: 76 } },
  keeper: { name: 'Keeper', tier: 1, from: 'sprout', desc: 'Three fireflies circle you. Their slow fireballs pass through everything and set it on fire. They rest while you swim.', mods: { maxHp: 1.18, damage: 0.75, drones: 3 } },
  shepherd: { name: 'Shepherd', tier: 2, from: 'keeper', desc: 'Critters you knock out get back up and fight for you, up to 20.', mods: { maxHp: 1.2, damage: 1.03, raise: 20 } },
  gardener: { name: 'Gardener', tier: 2, from: 'keeper', desc: 'Right mouse or Shift: plant a turret sprout, up to 3. A fourth firefly joins you.', mods: { maxHp: 1.08, damage: 1.05, drones: 4, turrets: 3 } },
  mirror: { name: 'Mirror', tier: 1, from: 'sprout', desc: 'Right mouse or Shift: a shield that bounces shots straight back for 2.5 seconds.', mods: { damage: 1.25, reflect: 2.06, maxHp: 1.35 } },
  prism: { name: 'Prism', tier: 2, from: 'mirror', desc: 'Every shot your shield bounces splits into three.', mods: { damage: 1.12, maxHp: 1.25, prism: 1 } },
  stasis: { name: 'Stasis', tier: 2, from: 'mirror', desc: 'Right mouse or Shift: freeze time around you for 3.5 seconds and raise a shield that bounces shots back for 2.5 seconds. Enemy shots and enemies inside crawl.', mods: { damage: 1.12, maxHp: 1.35, stasis: 7.22 } },
  lobber: { name: 'Lobber', tier: 1, from: 'sprout', desc: 'Lobs slow shells over everything. They hit hard where they burst. Tilt the camera to choose where.', bans: ['drill', 'blast', 'big'], mods: { maxHp: 0.862, damage: 3.02, fireRate: 0.324, range: 0.9, lob: 1, splash: 2.78 } },
  gloop: { name: 'Gloop', tier: 2, from: 'lobber', desc: 'Your shells also leave a sticky puddle for 3 seconds. Enemies in it are slowed and take damage.', bans: ['drill', 'blast', 'big'], mods: { maxHp: 1.2, range: 1.055, splash: 3, goo: 1 } },
  bertha: { name: 'Bertha', tier: 2, from: 'lobber', desc: 'Trades shells for one enormous rolling boulder that flattens everything in its path. Only a high jump clears it.', bans: ['drill'], mods: { maxHp: 1.06, damage: 2.15, fireRate: 0.528, shotRadius: 5.67, shotSpeed: 0.7, range: 1.33, pierce: 99, boulder: 1, lob: 0, splash: 0 } },
};
export const CLASS_KEYS = Object.keys(CLASSES);
export const evolutionsOf = (classId) => CLASS_KEYS.filter((id) => CLASSES[id].from === classId);
export function classForLevel(classId, level) {
  let id = classId;
  while (CLASSES[id].tier > 0 && level < EVOLVE_LEVELS[CLASSES[id].tier - 1]) id = CLASSES[id].from;
  return id;
}

const pct = (v) => `${Math.round(v * 100)}%`;
export const CARDS = [
  { id: 'heavy', name: 'Heavy Rounds', rarity: 0, max: 5, base: 0.12, step: 0.02, text: (v) => `+${pct(v)} damage, stomps included`, apply: (s, v) => { s.damage *= 1 + v; s.stompBoost *= 1 + v; } },
  { id: 'quick', name: 'Quick Hands', rarity: 0, max: 5, base: 0.12, step: 0.02, text: (v) => `+${pct(v)} fire rate`, apply: (s, v) => { s.fireRate *= 1 + v; } },
  { id: 'legs', name: 'Long Legs', rarity: 0, max: 4, base: 0.08, step: 0.02, text: (v) => `+${pct(v)} run speed`, apply: (s, v) => { s.moveSpeed *= 1 + v; } },
  { id: 'skin', name: 'Thick Skin', rarity: 0, max: 5, base: 0.15, step: 0.02, text: (v) => `+${pct(v)} max health`, apply: (s, v) => { s.maxHp *= 1 + v; } },
  { id: 'sling', name: 'Slingshot', rarity: 0, max: 4, base: 0.12, step: 0.02, text: (v) => `+${pct(v)} shot speed`, apply: (s, v) => { s.shotSpeed *= 1 + v; } },
  { id: 'reach', name: 'Long Reach', rarity: 0, max: 4, base: 0.12, step: 0.02, text: (v) => `+${pct(v)} range`, apply: (s, v) => { s.range *= 1 + v; } },
  { id: 'spring', name: 'Spring Heels', rarity: 0, max: 3, base: 0.15, step: 0.03, text: (v) => `Jump ${pct((1 + v) ** 2 - 1)} higher`, apply: (s, v) => { s.jump *= 1 + v; } },
  { id: 'wind', name: 'Second Wind', rarity: 0, max: 4, base: 2.25, step: 0.25, text: (v) => `Healing starts ${v.toFixed(1)} s sooner`, apply: (s, v) => { s.regenDelay -= v; } },
  { id: 'big', name: 'Big Shot', rarity: 1, max: 2, base: 0.5, step: 0.2, text: (v) => `Shots ${pct(v)} bigger`, apply: (s, v) => { s.shotRadius *= 1 + v; } },
  { id: 'twin', name: 'Twin Barrels', rarity: 2, max: 1, base: 0, step: 0, text: () => 'Fire 2 shots side by side, each 30% weaker', apply: (s) => { s.barrels += 1; s.damage *= 0.7; } },
  { id: 'rear', name: 'Rear Guard', rarity: 2, max: 1, base: 0, step: 0, text: () => 'Also fire a shot backward', apply: (s) => { s.rear = 1; } },
  { id: 'drill', name: 'Drill Tip', rarity: 1, max: 2, base: 0, step: 0, text: () => 'Shots pass through one more target', apply: (s) => { s.pierce += 1; } },
  { id: 'scholar', name: 'Stargazer', rarity: 1, max: 2, base: 0.2, step: 0.05, text: (v) => `+${pct(v)} points`, apply: (s, v) => { s.xpGain += v; } },
  { id: 'pound', name: 'Ground Pound', rarity: 1, max: 1, base: 0, step: 0, text: () => 'Press Space in the air to slam down and stomp for 45', apply: (s) => { s.stomp += 45; s.pound = 1; } },
  { id: 'ember', name: 'Ember Rounds', rarity: 1, max: 2, base: 0.15, step: 0.05, text: (v) => `Hits burn for ${pct(v)} extra damage over 3 s`, apply: (s, v) => { s.burn += v; } },
  { id: 'frost', name: 'Frost Rounds', rarity: 1, max: 2, base: 1, step: 0.5, text: (v) => `Hits slow the target by ${pct(ABILITY.slow.by)} for ${v} s`, apply: (s, v) => { s.slow += v; } },
  { id: 'bumper', name: 'Bumper', rarity: 1, max: 2, base: 2.5, step: 0.5, text: (v) => `Hits shove the target ${v} units back`, apply: (s, v) => { s.knock += v; } },
  { id: 'charge', name: 'Charge Shot', rarity: 2, max: 1, base: 0, step: 0, text: () => `Hold fire to charge: up to double damage and speed, ${pct(ABILITY.charge.size)} bigger. Fully charged, you run ${pct(ABILITY.charge.run)} faster`, apply: (s) => { s.charge = 1; } },
  { id: 'splitter', name: 'Splitter', rarity: 2, max: 1, base: 0, step: 0, text: () => 'Shots burst into 3 on their first hit', apply: (s) => { s.split = 1; } },
  { id: 'blast', name: 'Popcorn Rounds', rarity: 2, max: 1, base: 0, step: 0, text: () => 'Shots burst on impact, hurting everything within 2.5', apply: (s) => { s.blast = 2.5; } },
  { id: 'lucky', name: 'Lucky Shot', rarity: 2, max: 2, base: 0.2, step: 0.05, text: (v) => `${pct(v)} of your shots deal double damage`, apply: (s, v) => { s.crit += v; } },
  { id: 'execute', name: 'Executioner', rarity: 1, max: 1, base: 0, step: 0, text: () => '+50% damage to anything under 35% health', apply: (s) => { s.execute = 0.5; } },
  { id: 'glass', name: 'Glass Cannon', rarity: 2, max: 1, base: 0, step: 0, text: () => `Deal ${pct(ABILITY.glass.damage)} more damage, but take ${pct(ABILITY.glass.taken)} more`, apply: (s) => { s.damage *= 1 + ABILITY.glass.damage; s.stompBoost *= 1 + ABILITY.glass.damage; s.fragile *= 1 + ABILITY.glass.taken; } },
  { id: 'chain', name: 'Chain Spark', rarity: 2, max: 2, base: 0, step: 0, text: () => `A shot's first hit sparks to one more target nearby for ${pct(ABILITY.chain.damage)} damage`, apply: (s) => { s.chain += 1; } },
  { id: 'stand', name: 'Last Stand', rarity: 2, max: 1, base: 0, step: 0, text: () => `A killing blow leaves you at 1 health, protected for ${ABILITY.lastStand.protect} s. Healing recharges it`, apply: (s) => { s.lastStand = 1; } },
  { id: 'momentum', name: 'Momentum', rarity: 1, max: 1, base: 0, step: 0, text: () => `Keep running to build up to ${pct(ABILITY.momentum.run)} speed over ${ABILITY.momentum.build} s. Getting hit resets it`, apply: (s) => { s.momentum = ABILITY.momentum.run; } },
  { id: 'glide', name: 'Glider', rarity: 1, max: 1, base: 0, step: 0, text: () => 'Hold Space while falling to open a glider and drift down slowly', apply: (s) => { s.glide = 1; } },
  { id: 'adrenaline', name: 'Adrenaline', rarity: 2, max: 1, base: 0, step: 0, text: () => `Under ${pct(ABILITY.adrenaline.below)} health you run ${pct(ABILITY.adrenaline.run - 1)} faster`, apply: (s) => { s.adrenaline = 1; } },
];
const REGEN_FLOOR = 7.5;
export const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c]));
const cardValue = (card, copy) => card.base - card.step * (copy - 1);
export const cardText = (id, owned) => CARD_BY_ID[id].text(cardValue(CARD_BY_ID[id], owned + 1));

export function lineage(classId) {
  const line = [classId];
  while (CLASSES[line[0]].from) line.unshift(CLASSES[line[0]].from);
  return line;
}

const bare = new Map();
export function classStats(classId) {
  if (!bare.has(classId)) bare.set(classId, deriveStats(classId, []));
  return bare.get(classId);
}

export function deriveStats(classId, cardIds) {
  const s = { ...BASE_STATS };
  for (const id of lineage(classId)) for (const [key, value] of Object.entries(CLASSES[id].mods)) s[key] = MULTIPLIED.has(key) ? s[key] * value : value;
  const copies = {};
  for (const id of cardIds) {
    copies[id] = (copies[id] || 0) + 1;
    CARD_BY_ID[id].apply(s, cardValue(CARD_BY_ID[id], copies[id]));
  }
  s.maxHp = Math.round(s.maxHp);
  s.regenDelay = Math.max(REGEN_FLOOR, s.regenDelay);
  return s;
}

export const shotRange = (stats) => (stats.lap ? 2 * Math.PI * R : stats.range);

// Height above the local ground of a shot that has travelled `distance` of its `range`: level for most of the way, then it drops to the ground at the end. `lift` adds an arc.
export const shotAltitude = (distance, range, lift) => SHOT_ALT * (1 - Math.pow(distance / range, 6)) + lift * distance * (1 - distance / range);

export function shotPosition(p0, d, distance, out) {
  const a = distance / R, c = Math.cos(a), s = Math.sin(a);
  out[0] = p0[0] * c + d[0] * s;
  out[1] = p0[1] * c + d[1] * s;
  out[2] = p0[2] * c + d[2] * s;
  return out;
}

export function spreadOf(id, volley, k) {
  let h = Math.imul(id, 374761393) ^ Math.imul(volley, 668265263) ^ Math.imul(k, 2246822519) ^ 7919;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1;
}

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fbm(noise, x, y, z, octaves) {
  let sum = 0, amp = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y, z);
    norm += amp;
    amp *= 0.5;
    x *= 2; y *= 2; z *= 2;
  }
  return sum / norm;
}

const BIOME_NODES = {
  sand: [['palm', 0.55], ['rock', 0.4], ['crag', 0.05]],
  meadow: [['oak', 0.6], ['rock', 0.25], ['elder', 0.09], ['crag', 0.06]],
  forest: [['oak', 0.72], ['elder', 0.16], ['rock', 0.08], ['crag', 0.04]],
  high: [['rock', 0.5], ['crag', 0.28], ['oak', 0.17], ['elder', 0.05]],
  snow: [['crystal', 0.36], ['pine', 0.3], ['rock', 0.22], ['crag', 0.12]],
};

const ramp = (from, to, x) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const units = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) * R;

// Two unit vectors that span the ground at `center`.
function frame(center) {
  const up = Math.abs(center[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [center[1] * up[2] - center[2] * up[1], center[2] * up[0] - center[0] * up[2], center[0] * up[1] - center[1] * up[0]];
  const ul = Math.hypot(u[0], u[1], u[2]);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  return [u, [center[1] * u[2] - center[2] * u[1], center[2] * u[0] - center[0] * u[2], center[0] * u[1] - center[1] * u[0]]];
}

function ringPoint(center, radius, angle) {
  const [u, v] = frame(center);
  const a = radius / R, c = Math.cos(a), s = Math.sin(a), ca = Math.cos(angle), sa = Math.sin(angle);
  return [0, 1, 2].map((i) => center[i] * c + (u[i] * ca + v[i] * sa) * s);
}

// The lava of the volcano: the shore of the crater lake by bearing, and rivers that leave it through a gap in the rim and pool at the foot.
function lavaField(rand, center) {
  const { lake, river } = PLACES.volcano, s = PLACE_SCALE, rim = PLACES.volcano.rim * s, pick = ([low, high]) => low + rand() * (high - low);
  const lobes = lake.lobes.map(([n, size]) => [n, size * s, rand() * Math.PI * 2]);
  const shore = (turn) => lobes.reduce((reach, [n, size, phase]) => reach + size * Math.sin(n * turn + phase), lake.r * s);
  const first = rand() * Math.PI * 2, count = Math.round(pick(river.count));
  const rivers = Array.from({ length: count }, (_, i) => {
    const turn = first + ((i + (rand() - 0.5) * 0.5) / count) * Math.PI * 2, wave = rand() * Math.PI * 2, width = pick(river.width) * s, end = (PLACES.volcano.radius - river.pool - 0.5) * s, path = [];
    const bend = (reach) => (reach > rim ? river.swing * Math.sin(((reach - rim) / s) * 0.55 + wave) * Math.min(1, (reach - rim) / (3 * s)) : 0);
    for (let reach = shore(turn) - 1.2 * s; reach < end - 0.5 * s; reach += river.step * s) path.push({ p: ringPoint(center, reach, turn + bend(reach)), r: width * (1 + river.mouth * Math.max(0, 1 - path.length / 4)) });
    path.push({ p: ringPoint(center, end, turn + bend(end)), r: river.pool * s });
    return { turn, path };
  });
  return { shore, rivers };
}

const config = { water: 0.25, density: 1 };

export function configureWorld({ size, water, resources, day }) {
  R = 54 * size;
  PLACE_SCALE = R / 54;
  DAY_SECONDS = 60 * day;
  config.water = water / 100;
  config.density = size * size * resources;
}

const WATER = {
  seas: { count: 10, radius: [12, 30], spacing: 0.8, warp: 0.4, freq: 1.6, shore: 10, depth: 9 },
  lakes: { count: 3, radius: [8, 13], warp: 0.35, freq: 4, shore: 6, depth: 6 },
  lagoons: { count: 5, length: [18, 32], width: [3, 4.5], bar: [8, 11], shore: 5, depth: 4 },
  rivers: { count: 6, step: 1.6, width: [2.2, 4.6], source: [26, 50], swing: 0.8, wave: 20, drift: 0.4, spacing: 16, steps: 160, shore: 5, depth: 4 },
};
// Land narrower than twice `reach` between two waters floods: a morphological opening of the land on a grid of `cell` units.
const NARROW = { reach: 4, cell: 0.75, slack: 1, flood: 3, shore: 5, depth: 9 };

function unitFrom(rng) {
  const y = rng() * 2 - 1, phi = rng() * Math.PI * 2, s = Math.sqrt(1 - y * y);
  return [s * Math.cos(phi), y, s * Math.sin(phi)];
}

const geodesic = (a, b) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * R;
const rise = (t) => 1 - (1 - Math.min(1, t)) ** 2;
const scaled = (e, f) => e / (e < 0 ? f.depth : f.shore);
const softplus = (x) => (x > 8 ? x : Math.log1p(Math.exp(x)));
const between = (rng, [lo, hi]) => lo + rng() * (hi - lo);
const normalize = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const tangent = (v, p) => {
  const d = v[0] * p[0] + v[1] * p[1] + v[2] * p[2];
  return normalize([v[0] - p[0] * d, v[1] - p[1] * d, v[2] - p[2] * d]);
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const move = (p, dir, units) => normalize([0, 1, 2].map((j) => p[j] + (dir[j] * units) / R));

function channel(path, widths, { shore, depth }) {
  const reach = (Math.max(...widths) + shore) / R;
  return path.slice(1).map((b, i) => {
    const a = path[i], ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return { a, ab, len2: ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], w: widths[i], dw: widths[i + 1] - widths[i], reach, shore, depth };
  });
}

const BEARINGS = 1024;
const HEIGHT_CELL = 0.3;

const SAMPLES = Array.from({ length: 1500 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 1500, s = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
  return [s * Math.cos(a), y, s * Math.sin(a)];
});
const coverage = (wet) => SAMPLES.filter((p) => wet(p)).length / SAMPLES.length;

function cubePoint(face, i, j, cells) {
  const u = (2 * i) / cells - 1, v = (2 * j) / cells - 1, s = face & 1 ? -1 : 1;
  return normalize(face < 2 ? [s, u, v] : face < 4 ? [u, s, v] : [u, v, s]);
}

function cubeSampler(cells, corner) {
  return (x, y, z) => {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let face = 0, u = 0, v = 0;
    if (ax >= ay && ax >= az) {
      face = x > 0 ? 0 : 1;
      u = y / ax;
      v = z / ax;
    } else if (ay >= az) {
      face = y > 0 ? 2 : 3;
      u = x / ay;
      v = z / ay;
    } else {
      face = z > 0 ? 4 : 5;
      u = x / az;
      v = y / az;
    }
    const fu = ((u + 1) * cells) / 2, fv = ((v + 1) * cells) / 2;
    const i = Math.min(cells - 1, Math.floor(fu)), j = Math.min(cells - 1, Math.floor(fv)), s = fu - i, t = fv - j;
    const lo = corner(face, i, j) + (corner(face, i + 1, j) - corner(face, i, j)) * s;
    const hi = corner(face, i, j + 1) + (corner(face, i + 1, j + 1) - corner(face, i, j + 1)) * s;
    return lo + (hi - lo) * t;
  };
}

function narrowLand(gap) {
  const { reach, cell, slack, flood } = NARROW;
  const cells = Math.ceil((2 * R) / cell), side = cells + 1, count = 6 * side * side;
  const pos = new Float32Array(count * 3), toWater = new Float32Array(count), toCore = new Float32Array(count), twins = new Map();
  for (let face = 0, at = 0; face < 6; face++) for (let j = 0; j < side; j++) for (let i = 0; i < side; i++, at++) {
    const p = cubePoint(face, i, j, cells);
    pos.set(p, at * 3);
    toWater[at] = gap(p[0], p[1], p[2]) < 0 ? 0 : Infinity;
    if (i % cells === 0 || j % cells === 0) {
      const k = p.map((c) => Math.round(c * 1e6)).join();
      twins.set(k, [...(twins.get(k) ?? []), at]);
    }
  }
  const seams = [...twins.values()].filter((t) => t.length > 1);
  const step = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]) * R;
  const spread = (d) => {
    for (let pass = 0; pass < 4; pass++) {
      const dir = pass & 1 ? -1 : 1, back = [[-dir, 0], [-dir, -dir], [0, -dir], [dir, -dir]];
      for (let face = 0; face < 6; face++) for (let jj = 0; jj < side; jj++) for (let ii = 0; ii < side; ii++) {
        const i = dir > 0 ? ii : cells - ii, j = dir > 0 ? jj : cells - jj, at = (face * side + j) * side + i;
        for (const [di, dj] of back) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni > cells || nj > cells) continue;
          const nb = (face * side + nj) * side + ni, v = d[nb] + step(at, nb);
          if (v < d[at]) d[at] = v;
        }
      }
      for (const t of seams) {
        const m = Math.min(...t.map((at) => d[at]));
        for (const at of t) d[at] = m;
      }
    }
  };
  spread(toWater);
  for (let at = 0; at < count; at++) toCore[at] = toWater[at] >= reach ? 0 : Infinity;
  spread(toCore);
  return cubeSampler(cells, (face, i, j) => {
    const at = (face * side + j) * side + i;
    return (toWater[at] >= reach ? -toWater[at] : Math.min(flood, toCore[at] - reach)) - slack;
  });
}

function makeWater(seed, keepOut) {
  if (config.water === 0) return () => 1;
  let extras = 0.3 * config.water, built = null;
  for (let pass = 0; pass < 2; pass++) {
    built = buildWater(seed, keepOut, config.water - extras);
    extras = built.total - built.seas;
  }
  const { gap } = built, narrow = narrowLand(gap);
  return (x, y, z) => {
    const f = narrow(x, y, z), g = Math.min(gap(x, y, z), f > 0 ? -f / NARROW.depth : -f / NARROW.shore);
    return g < 0 ? -rise(-g) : rise(g);
  };
}

function buildWater(seed, keepOut, seaShare) {
  const rng = mulberry32(seed * 104729 + 7), warpNoise = createNoise3D(alea(seed + 202));
  const blobs = [], channels = [];
  const blob = (p, r, { warp, freq, shore, depth }) => {
    const u = tangent(Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], p);
    return { p, r, warp, freq, shore, depth, u, v: cross(p, u), warps: null, warpsAt: 0, near: -1, deep: 2 };
  };
  const warpsOf = (b) => {
    if (b.warpsAt !== b.r) {
      b.warps = Array.from({ length: BEARINGS + 1 }, (_, k) => {
        const a = (2 * Math.PI * k) / BEARINGS - Math.PI;
        const q = [0, 1, 2].map((j) => (b.p[j] + ((b.u[j] * Math.cos(a) + b.v[j] * Math.sin(a)) * b.r) / R) * b.freq);
        return fbm(warpNoise, q[0], q[1], q[2], 2);
      });
      b.warpsAt = b.r;
    }
    return b.warps;
  };
  const blobGap = (p, b) => {
    const d = geodesic(p, b.p);
    if (d < 0.01) return -b.r;
    const warps = warpsOf(b), u = b.u, v = b.v;
    const s = ((Math.atan2(p[0] * v[0] + p[1] * v[1] + p[2] * v[2], p[0] * u[0] + p[1] * u[1] + p[2] * u[2]) + Math.PI) / (2 * Math.PI)) * BEARINGS;
    const k = Math.min(Math.floor(s), BEARINGS - 1);
    return d - b.r * (1 + b.warp * (warps[k] + (warps[k + 1] - warps[k]) * (s - k)));
  };
  const gapTo = (p, list) => Math.min(Infinity, ...list.map((b) => blobGap(p, b)));
  const clear = (q, pad) => keepOut.every((k) => geodesic(q, k.p) >= k.r + pad);
  const throwAt = (test) => {
    for (let i = 0; i < 5000; i++) {
      const p = unitFrom(rng);
      if (test(p)) return p;
    }
    return null;
  };

  const { seas, lakes, lagoons, rivers } = WATER;
  const amount = config.water / 0.3, many = (n) => Math.round(n * amount * (R / 54) ** 2);
  const radii = Array.from({ length: seas.count + Math.round(Math.max(0, amount - 1) * 2) }, () => between(rng, seas.radius));
  const capArea = (r) => 2 * Math.PI * R * R * (1 - Math.cos(r / R));
  let k = 1;
  for (let i = 0; i < 30; i++) k *= Math.sqrt((seaShare * 4 * Math.PI * R * R) / radii.reduce((sum, r) => sum + capArea(r * k), 0));
  for (let r of radii.map((r) => r * k).sort((x, y) => y - x)) {
    for (let p = null; !p; r *= 0.9) {
      p = throwAt((q) => clear(q, r) && blobs.every((b) => geodesic(q, b.p) >= seas.spacing * (r + b.r)));
      if (p) blobs.push(blob(p, r, seas));
    }
  }
  const seaBlobs = blobs.slice(), seaGap = (p) => gapTo(p, seaBlobs), base = seaBlobs.map((b) => b.r);
  let lo = 0.3, hi = 3;
  for (let i = 0; i < 12; i++) {
    const scale = (lo + hi) / 2;
    seaBlobs.forEach((b, j) => (b.r = base[j] * scale));
    if (coverage((p) => seaGap(p) < 0) < seaShare) lo = scale;
    else hi = scale;
  }
  seaBlobs.forEach((b, j) => (b.r = (base[j] * (lo + hi)) / 2));
  const seaCover = coverage((p) => seaGap(p) < 0);
  for (let i = 0; i < many(lakes.count); i++) {
    const r = between(rng, lakes.radius);
    const p = throwAt((q) => clear(q, r * (1 + lakes.warp)) && gapTo(q, blobs) > r + 18);
    if (p) blobs.push(blob(p, r, lakes));
  }

  for (let i = 0; i < many(lagoons.count); i++) {
    const width = between(rng, lagoons.width), level = width + between(rng, lagoons.bar), half = between(rng, lagoons.length) / 2;
    const start = throwAt((q) => clear(q, half + width) && Math.abs(seaGap(q) - level) < 0.5);
    if (!start) continue;
    const along = (q) => {
      const g = [0, 1, 2].map((j) => {
        const d = [0, 0, 0];
        d[j] = 0.01;
        return seaGap(normalize([q[0] + d[0], q[1] + d[1], q[2] + d[2]])) - seaGap(normalize([q[0] - d[0], q[1] - d[1], q[2] - d[2]]));
      });
      const down = tangent(g, q);
      return [cross(q, down), down];
    };
    const walk = (sign) => {
      const out = [];
      let q = start;
      for (let s = 0; s < half; s += 1.2) {
        const [dir, down] = along(q);
        q = move(q, dir.map((v) => v * sign), 1.2);
        q = move(q, down, level - seaGap(q));
        out.push(q);
      }
      return out;
    };
    const path = [...walk(-1).reverse(), start, ...walk(1)];
    if (geodesic(path[0], path[path.length - 1]) < half || !path.every((q) => clear(q, width))) continue;
    const widths = path.map((_, j) => 0.6 + width * Math.max(0, Math.sin((Math.PI * j) / (path.length - 1))) ** 0.7);
    channels.push(channel(path, widths, lagoons));
  }

  const riverPaths = [];
  for (let tries = 0; riverPaths.length < many(rivers.count) && tries < 60; tries++) {
    let p = throwAt((q) => {
      const g = seaGap(q);
      return clear(q, rivers.width[1]) && g > rivers.source[0] && g < rivers.source[1];
    });
    if (!p) break;
    const goal = seaBlobs.reduce((a, b) => (geodesic(p, b.p) - b.r < geodesic(p, a.p) - a.r ? b : a)).p;
    let phase = rng() * 2 * Math.PI, drift = 0;
    const path = [p];
    for (let i = 0; i < rivers.steps && seaGap(p) > -1; i++) {
      phase += ((2 * Math.PI * rivers.step) / rivers.wave) * (0.6 + 0.8 * rng());
      drift = Math.max(-rivers.drift, Math.min(rivers.drift, drift + (rng() - 0.5) * 0.15));
      const bend = rivers.swing * Math.sin(phase) + drift;
      const to = tangent([goal[0] - p[0], goal[1] - p[1], goal[2] - p[2]], p), side = cross(p, to);
      p = move(p, [0, 1, 2].map((j) => to[j] * Math.cos(bend) + side[j] * Math.sin(bend)), rivers.step);
      if (!clear(p, rivers.width[1])) break;
      path.push(p);
    }
    if (seaGap(p) > -1) continue;
    const upstream = path.slice(0, Math.ceil(path.length * 0.75));
    if (riverPaths.some((other) => upstream.some((q) => other.some((o) => geodesic(q, o) < rivers.spacing)))) continue;
    riverPaths.push(path);
    channels.push(channel(path, path.map((_, i) => rivers.width[0] + ((rivers.width[1] - rivers.width[0]) * i) / (path.length - 1)), rivers));
  }

  const cell = Math.max(...channels.flat().map((g) => g.reach)) / 3, span = Math.ceil(1 / cell) + 1, side = 2 * span + 1;
  const key = (i, j, k) => ((i + span) * side + j + span) * side + k + span;
  const grid = [];
  for (const g of channels.flat()) {
    const lo = [0, 1, 2].map((j) => Math.floor((Math.min(g.a[j], g.a[j] + g.ab[j]) - g.reach * 1.01) / cell));
    const hi = [0, 1, 2].map((j) => Math.floor((Math.max(g.a[j], g.a[j] + g.ab[j]) + g.reach * 1.01) / cell));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      (grid[key(i, j, k)] ??= []).push(g);
    }
  }
  for (const b of blobs) {
    const warps = warpsOf(b), reach = (w) => b.r * (1 + b.warp * w);
    b.near = Math.cos(Math.min(Math.PI, (reach(Math.max(...warps)) + b.shore) / R));
    b.deep = reach(Math.min(...warps)) > b.depth ? Math.cos((reach(Math.min(...warps)) - b.depth) / R) : 2;
  }

  const gapAt = (x, y, z) => {
    let gap = Infinity;
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i], dot = x * b.p[0] + y * b.p[1] + z * b.p[2];
      if (dot > b.deep) gap = Math.min(gap, -1);
      else if (dot > b.near) gap = Math.min(gap, scaled(blobGap([x, y, z], b), b));
    }
    const near = grid[key(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell))] ?? [];
    for (let i = 0; i < near.length; i++) {
      const g = near[i], px = x - g.a[0], py = y - g.a[1], pz = z - g.a[2];
      const t = Math.min(1, Math.max(0, (px * g.ab[0] + py * g.ab[1] + pz * g.ab[2]) / g.len2));
      const dx = px - g.ab[0] * t, dy = py - g.ab[1] * t, dz = pz - g.ab[2] * t;
      gap = Math.min(gap, scaled(Math.sqrt(dx * dx + dy * dy + dz * dz) * R - (g.w + g.dw * t), g));
    }
    return gap;
  };
  return { gap: gapAt, seas: seaCover, total: coverage((p) => gapAt(p[0], p[1], p[2]) < 0) };
}

export function makeWorld(seed) {
  const terrain = createNoise3D(alea(seed)), moisture = createNoise3D(alea(seed + 101));
  const relief = (x, y, z) => fbm(terrain, x * 2.3, y * 2.3, z * 2.3, 4) * 6.1 + 1.3;

  const rng = mulberry32(seed * 7919 + 13);
  const randomUnit = () => unitFrom(rng);
  const crown = [0, 1, 0];
  const placed = [crown];
  const S = PLACE_SCALE;
  const place = (gap, test) => {
    const want = gap * S;
    for (let tries = 0; tries < 200000; tries++) {
      const p = randomUnit();
      if (Math.abs(p[1]) < 0.6 && placed.every((q) => units(p, q) >= want) && test(p, want)) {
        placed.push(p);
        return p;
      }
    }
    throw new Error(`seed ${seed} has no room for every landmark`);
  };
  const volcano = place(55, (p) => relief(p[0], p[1], p[2]) > 0.5);
  const springs = place(45, (p) => relief(p[0], p[1], p[2]) > 0.3);
  const V = PLACES.volcano, lava = lavaField(mulberry32(seed * 131 + 71), volcano), lavaNear = Math.cos((V.radius * S) / R), cone = frame(volcano);
  const bearing = (x, y, z) => Math.atan2(x * cone[1][0] + y * cone[1][1] + z * cone[1][2], x * cone[0][0] + y * cone[0][1] + z * cone[0][2]);
  const flows = lava.rivers.flatMap((river) => river.path);
  const lavaGap = (x, y, z) => {
    if (x * volcano[0] + y * volcano[1] + z * volcano[2] < lavaNear) return Infinity;
    let gap = Math.sqrt((x - volcano[0]) ** 2 + (y - volcano[1]) ** 2 + (z - volcano[2]) ** 2) * R - lava.shore(bearing(x, y, z));
    for (const pool of flows) gap = Math.min(gap, Math.sqrt((x - pool.p[0]) ** 2 + (y - pool.p[1]) ** 2 + (z - pool.p[2]) ** 2) * R - pool.r);
    return gap;
  };
  const shore = mulberry32(seed * 17 + 3), lobes = [[2, 0.07], [3, 0.06], [5, 0.04]].map(([n, size]) => [n, size, shore() * Math.PI * 2]);
  const springFrame = frame(springs);
  const springReach = (p) => {
    const turn = Math.atan2(p[0] * springFrame[1][0] + p[1] * springFrame[1][1] + p[2] * springFrame[1][2], p[0] * springFrame[0][0] + p[1] * springFrame[0][1] + p[2] * springFrame[0][2]);
    return lobes.reduce((reach, [n, size, phase]) => reach + size * Math.sin(n * turn + phase), 1.08);
  };
  const holeA = place(40, (p, want) => placed.every((q) => units([-p[0], -p[1], -p[2]], q) >= want));
  const holeB = [-holeA[0], -holeA[1], -holeA[2]];
  placed.push(holeB);
  const geysers = [];
  for (let i = 0; i < PLACES.geyser.count; i++) geysers.push(place(24, (p) => relief(p[0], p[1], p[2]) > 0.4));
  const peak = mulberry32(seed * 53 + 29), between = (range, rand) => range[0] + rand() * (range[1] - range[0]), peakTurn = peak() * Math.PI * 2;
  const sentinels = [0, 1, 2, 3].map((i) => ringPoint(crown, between(PLACES.crown.sentinelRing, peak) * S, peakTurn + (i * Math.PI) / 2 + (peak() - 0.5) * 0.5));

  const water = makeWater(seed, [
    { p: crown, r: 24 * S },
    { p: volcano, r: (PLACES.volcano.radius + 4) * S },
    { p: springs, r: 13 * S },
    { p: holeA, r: (PLACES.hole.mound + 4) * S },
    { p: holeB, r: (PLACES.hole.mound + 4) * S },
    ...geysers.map((p) => ({ p, r: 5 })),
  ]);
  const base = (x, y, z) => {
    const level = water(x, y, z);
    return level < 0 ? -SEA_FLOOR * level : (0.35 + softplus(relief(x, y, z) - 0.35)) * level;
  };
  const landmarks = { crown, volcano, springs, holes: [holeA, holeB], geysers, sentinels };

  const exact = (x, y, z) => {
    const p = [x, y, z];
    let h = base(x, y, z);
    let d = units(p, crown);
    if (d < 17 * S) h += (2.4 - h) * ramp(17 * S, 12 * S, d);
    d = units(p, volcano);
    if (d < V.radius * S) {
      const turn = bearing(x, y, z);
      const open = lava.rivers.reduce((most, river) => Math.max(most, Math.exp(-((Math.atan2(Math.sin(turn - river.turn), Math.cos(turn - river.turn)) / V.breach) ** 2))), 0);
      const floor = V.floor * S, lip = floor + (V.lip - V.floor + V.jag * (Math.abs(fbm(terrain, x * 7, y * 7, z * 7, 2)) * 2 - 0.35)) * S * (1 - open);
      if (d > V.rim * S) h += (lip - h) * ramp(V.radius * S, V.rim * S, d);
      else h = floor + (lip - floor) * ramp(V.crater * S, V.rim * S, d);
      h -= V.dig * S * ramp(V.bank * S, 0, lavaGap(x, y, z));
    }
    d = units(p, springs);
    if (d < 13 * S) {
      d /= springReach(p) * S;
      h += (-0.28 - h) * ramp(9, 6, d) + 0.8 * Math.exp(-(((d - 7.4) / 0.9) ** 2));
    }
    for (const hole of landmarks.holes) {
      d = units(p, hole);
      if (d < PLACES.hole.mound * S) h += (1.6 - h) * ramp(PLACES.hole.mound * S, 3.5 * S, d) - 1.3 * ramp(1.8, 0.4, d);
    }
    return Math.max(SEA_FLOOR, h);
  };

  const cells = Math.ceil((2 * R) / HEIGHT_CELL), side = cells + 1, cache = new Float32Array(6 * side * side).fill(NaN);
  const corner = (face, i, j) => {
    const at = (face * side + j) * side + i;
    if (cache[at] !== cache[at]) cache[at] = exact(...cubePoint(face, i, j, cells));
    return cache[at];
  };
  const height = cubeSampler(cells, corner);

  const biome = (x, y, z, h) => {
    const p = [x, y, z];
    const reach = units(p, volcano);
    if (reach < (V.radius - 1) * S) return lavaGap(x, y, z) < 0.9 * S ? 'ember' : reach < (V.crater + 0.6) * S ? 'scorch' : reach > (V.rim + 5) * S ? 'cinder' : 'ash';
    if (landmarks.holes.some((hole) => units(p, hole) < 4 * S)) return 'high';
    if (h < 0.3) return 'sand';
    const m = fbm(moisture, x * 2.9, y * 2.9, z * 2.9, 3);
    if (Math.abs(y) > 0.86 - m * 0.07 || h > 3.4) return 'snow';
    if (h > 2.3) return 'high';
    return m > 0.046 ? 'forest' : 'meadow';
  };

  const clear = (p) => units(p, crown) > 15 * S && units(p, volcano) > (V.radius + 1) * S && units(p, springs) > 11 * S
    && landmarks.holes.every((hole) => units(p, hole) > 5 * S) && geysers.every((g) => units(p, g) > 3);
  const nodes = [];
  const minChord = 3.9 / R;
  const near = new Map();
  const cell = (v) => Math.floor(v / minChord);
  const crowded = (x, y, z) => {
    const cx = cell(x), cy = cell(y), cz = cell(z);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) for (let k = cz - 1; k <= cz + 1; k++) {
      for (const n of near.get(`${i},${j},${k}`) ?? []) if ((n.x - x) ** 2 + (n.y - y) ** 2 + (n.z - z) ** 2 < minChord * minChord) return true;
    }
    return false;
  };
  const keep = (node) => {
    const key = `${cell(node.x)},${cell(node.y)},${cell(node.z)}`;
    if (!near.has(key)) near.set(key, []);
    near.get(key).push(node);
    nodes.push(node);
  };
  const density = config.density;
  for (let attempt = 0; attempt < 14000 * density && nodes.length < 432 * density; attempt++) {
    const p = randomUnit(), pick = rng(), yaw = rng() * Math.PI * 2, scale = 0.85 + rng() * 0.4;
    const [x, y, z] = p;
    const h = height(x, y, z);
    if (h < 0.1 || !clear(p)) continue;
    const b = biome(x, y, z, h);
    if (b === 'sand' && pick > 0.5) continue;
    if (crowded(x, y, z)) continue;
    const table = BIOME_NODES[b];
    let r = b === 'sand' ? pick * 2 : pick, type = table[table.length - 1][0];
    for (const [name, weight] of table) {
      if (r < weight) { type = name; break; }
      r -= weight;
    }
    keep({ id: nodes.length, type, snowy: b === 'snow', x, y, z, h, yaw, scale });
  }
  const special = (type, [x, y, z], scale) => nodes.push({ id: nodes.length, type, snowy: false, x, y, z, h: height(x, y, z), yaw: rng() * Math.PI * 2, scale });
  const scatter = (type, center, ring, count, gap, sizes, rand, ok) => {
    const spots = [];
    for (let tries = 0; tries < 400 && spots.length < count; tries++) {
      const p = ringPoint(center, between(ring, rand) * S, rand() * Math.PI * 2);
      if (spots.every((q) => units(p, q) >= gap) && ok(p)) spots.push(p);
    }
    for (const p of spots) special(type, p, between(sizes, rand));
    return spots;
  };
  for (let attempt = 0, made = 0; attempt < 4000 * density && made < 26 * density; attempt++) {
    const p = randomUnit(), [x, y, z] = p, h = height(x, y, z);
    if (h < 0.3 || !clear(p) || crowded(x, y, z)) continue;
    keep({ id: nodes.length, type: 'boom', snowy: false, x, y, z, h, yaw: rng() * Math.PI * 2, scale: 0.9 + rng() * 0.3 });
    made++;
  }
  const crowd = (n) => Math.round(n * S * S);
  const megas = scatter('mega', crown, PLACES.crown.megaRing, crowd(PLACES.crown.megas), 4.2, [0.8, 1.25], peak, (p) => [...sentinels, crown].every((q) => units(p, q) > 3.5));
  scatter('crystal', crown, [3.5, 14], crowd(PLACES.crown.crystals), 3, [0.8, 1.3], peak, (p) => [...megas, ...sentinels, crown].every((q) => units(p, q) > 3.4));
  const fire = mulberry32(seed * 211 + 5);
  const dry = (gap) => (p) => lavaGap(...p) > gap * S, away = lava.rivers[0].turn + Math.PI / lava.rivers.length;
  const post = (from, fits) => {
    for (let turn = from; ; turn += 0.37) {
      const p = ringPoint(volcano, V.lair.ring * S, turn);
      if (fits(p)) return p;
    }
  };
  const heart = post(away, dry(2));
  special('core', heart, 1);
  scatter('obsidian', volcano, [5.2, V.radius - 2.5], crowd(V.obsidian), 3, [0.7, 1.5], fire, (p) => dry(1.3)(p) && units(p, heart) > 3.5);
  landmarks.lair = Array.from({ length: V.lair.chargers + V.lair.golems }, (_, i) => post(away + ((i + 0.5) / (V.lair.chargers + V.lair.golems)) * Math.PI * 2, (p) => dry(1.5)(p) && units(p, heart) > 3));
  landmarks.lake = Array.from({ length: 48 }, (_, i) => ringPoint(volcano, lava.shore((i / 48) * Math.PI * 2), (i / 48) * Math.PI * 2));
  landmarks.rivers = lava.rivers.map((river) => river.path);
  const rocks = Math.round(30 * S);
  landmarks.springRim = Array.from({ length: rocks }, (_, i) => {
    const turn = (i / rocks) * Math.PI * 2 + (shore() - 0.5) * 0.12;
    const p = [0, 1, 2].map((k) => springFrame[0][k] * Math.cos(turn) + springFrame[1][k] * Math.sin(turn));
    const reach = (5.15 + shore() * 0.3) * S * springReach(p) / R;
    return [0, 1, 2].map((k) => springs[k] * Math.cos(reach) + p[k] * Math.sin(reach));
  });
  nodes.push({ id: nodes.length, type: 'spire', snowy: false, x: crown[0], y: crown[1], z: crown[2], h: height(...crown) - 0.1, yaw: 0, scale: 1 });

  return { seed, height, biome, nodes, landmarks, lavaGap };
}
