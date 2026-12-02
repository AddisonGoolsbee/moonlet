export const R = 36;
export const SEA_FLOOR = -1.6;
export const WADE_LIMIT = -0.5;
export const TICK_MS = 50;
export const SHOT_ALT = 1.0;
export const JUMP_DODGE = 1.1;
export const PLAYER_RADIUS = 0.6;
export const SELF_HIT_AFTER = 1e9;
export const SELF_HIT_SCALE = 0.5;
export const LEVEL_CAP = 25;
export const PROTECT_MS = 6000;
export const RESPAWN_MS = 3500;
export const DEATH_LEVEL_KEEP = 0.5;
export const RARITY_WEIGHTS = [0.66, 0.26, 0.08];
export const RARITY_NAMES = ['common', 'uncommon', 'rare'];

export const xpNeed = (level) => Math.round(25 + 10 * Math.pow(level, 1.6));
export const xpTotal = (level) => {
  let sum = 0;
  for (let i = 1; i < level; i++) sum += xpNeed(i);
  return sum;
};
export const bounty = (level, crowned) => Math.round((20 + 0.35 * xpTotal(level)) * (crowned ? 1.5 : 1));
export const sizeOf = (level) => 1 + 0.025 * (level - 1);

export const NODE_TYPES = {
  pine: { hp: 30, xp: 6, respawn: 25, radius: 0.5 },
  oak: { hp: 30, xp: 6, respawn: 25, radius: 0.55 },
  palm: { hp: 24, xp: 6, respawn: 25, radius: 0.4 },
  bush: { hp: 15, xp: 4, respawn: 20, radius: 0.6, heal: 25 },
  rock: { hp: 45, xp: 8, respawn: 30, radius: 0.85 },
  iron: { hp: 70, xp: 14, respawn: 45, radius: 0.85 },
  gold: { hp: 110, xp: 24, respawn: 60, radius: 0.85 },
  crystal: { hp: 160, xp: 40, respawn: 80, radius: 0.7 },
};

export const CRITTERS = {
  blob: { hp: 45, speed: 4.6, radius: 0.8, touch: 14, xp: 12, sense: 16, count: 18 },
  hopper: { hp: 20, speed: 6, radius: 0.6, touch: 0, xp: 16, sense: 9, count: 8 },
  golem: { hp: 500, speed: 3.4, radius: 1.6, touch: 40, xp: 200, sense: 18, count: 4 },
  golden: { hp: 60, speed: 9.5, radius: 0.6, touch: 0, xp: 300, sense: 16, count: 0 },
  shard: { hp: 40, speed: 0, radius: 0.9, touch: 0, xp: 80, sense: 0, count: 0 },
};
export const CRITTER_KEYS = Object.keys(CRITTERS);

export const EVENTS = {
  firstDelay: 60,
  gap: 80,
  cycle: ['meteor', 'gold', 'moon'],
  meteor: { duration: 20, every: 0.7, warn: 2.5, radius: 4, damage: 35 },
  moon: { duration: 100, descend: 6, radius: 5, baseHp: 900, hpPerHuman: 500, ringEvery: 3.5, ringShots: 14, shotSpeed: 14, shotRange: 60, shotDamage: 14, shotRadius: 0.7, spawnEvery: 10, speed: 1.2, xp: 600 },
};

export const SHOT_KIND = { normal: 0, mine: 1, boss: 2, pellet: 3 };

export const BASE_STATS = {
  damage: 10, fireRate: 2.5, shotSpeed: 30, laps: 1, shotRadius: 0.35, pierce: 0, barrels: 1, rear: 0, scatter: 0, mineEvery: 0, split: 0,
  maxHp: 100, regen: 1.5, moveSpeed: 7.5, lifesteal: 0, xpGain: 1, jump: 7.5, stomp: 0,
};

export const CARDS = [
  { id: 'heavy', name: 'Heavy Rounds', desc: '+25% damage', rarity: 0, max: 6, apply: (s) => { s.damage *= 1.25; } },
  { id: 'quick', name: 'Quick Hands', desc: '+20% fire rate', rarity: 0, max: 6, apply: (s) => { s.fireRate *= 1.2; } },
  { id: 'legs', name: 'Long Legs', desc: '+10% run speed', rarity: 0, max: 4, apply: (s) => { s.moveSpeed *= 1.1; } },
  { id: 'skin', name: 'Thick Skin', desc: '+30 max health', rarity: 0, max: 6, apply: (s) => { s.maxHp += 30; } },
  { id: 'sling', name: 'Slingshot', desc: '+20% shot speed', rarity: 0, max: 4, apply: (s) => { s.shotSpeed *= 1.2; } },
  { id: 'wind', name: 'Second Wind', desc: '+2 health per second', rarity: 0, max: 4, apply: (s) => { s.regen += 2; } },
  { id: 'big', name: 'Big Shot', desc: 'Bigger shots, +10% damage', rarity: 0, max: 3, apply: (s) => { s.shotRadius *= 1.3; s.damage *= 1.1; } },
  { id: 'twin', name: 'Twin Barrels', desc: '+1 shot per volley, each 20% weaker', rarity: 1, max: 2, apply: (s) => { s.barrels += 1; s.damage *= 0.8; } },
  { id: 'pierce', name: 'Drill Tip', desc: 'Shots pass through one more target', rarity: 1, max: 3, apply: (s) => { s.pierce += 1; } },
  { id: 'orbital', name: 'Orbital', desc: 'Shots fly twice as far', rarity: 1, max: 1, apply: (s) => { s.laps += 1; } },
  { id: 'rear', name: 'Rear Guard', desc: 'Also fire a shot backward', rarity: 1, max: 1, apply: (s) => { s.rear = 1; } },
  { id: 'vampire', name: 'Leech', desc: 'Heal 12% of the damage you deal', rarity: 1, max: 2, apply: (s) => { s.lifesteal += 0.12; } },
  { id: 'scholar', name: 'Stargazer', desc: '+30% experience', rarity: 1, max: 2, apply: (s) => { s.xpGain += 0.3; } },
  { id: 'springs', name: 'Moon Boots', desc: 'Jump higher; landing stomps everything nearby', rarity: 1, max: 2, apply: (s) => { s.jump *= 1.35; s.stomp += 20; } },
  { id: 'glass', name: 'Glass Cannon', desc: '+50% damage, 40% less max health', rarity: 2, max: 1, apply: (s) => { s.damage *= 1.5; s.maxHp *= 0.6; } },
  { id: 'scatter', name: 'Scattergun', desc: 'Fire a fan of 5 short-range pellets', rarity: 2, max: 1, apply: (s) => { s.scatter = 1; } },
  { id: 'mines', name: 'Minelayer', desc: 'Every 4th shot is a mine that waits 20 seconds and hits 3 times as hard', rarity: 2, max: 1, apply: (s) => { s.mineEvery = 4; } },
  { id: 'splitter', name: 'Splitter', desc: 'Shots burst into 3 on their first hit', rarity: 2, max: 1, apply: (s) => { s.split = 1; } },
];
export const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c]));

export function deriveStats(cardIds) {
  const s = { ...BASE_STATS };
  for (const id of cardIds) CARD_BY_ID[id].apply(s);
  s.maxHp = Math.round(s.maxHp);
  return s;
}

export const shotRange = (stats) => 34 * stats.laps * (stats.scatter ? 0.5 : 1);

export function shotPosition(p0, d, distance, out) {
  const a = distance / R, c = Math.cos(a), s = Math.sin(a);
  out[0] = p0[0] * c + d[0] * s;
  out[1] = p0[1] * c + d[1] * s;
  out[2] = p0[2] * c + d[2] * s;
  return out;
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

function hash3(x, y, z, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1540483477) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const c000 = hash3(xi, yi, zi, seed), c100 = hash3(xi + 1, yi, zi, seed);
  const c010 = hash3(xi, yi + 1, zi, seed), c110 = hash3(xi + 1, yi + 1, zi, seed);
  const c001 = hash3(xi, yi, zi + 1, seed), c101 = hash3(xi + 1, yi, zi + 1, seed);
  const c011 = hash3(xi, yi + 1, zi + 1, seed), c111 = hash3(xi + 1, yi + 1, zi + 1, seed);
  const x00 = c000 + (c100 - c000) * fx, x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx, x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy, y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function fbm(x, y, z, seed, octaves) {
  let sum = 0, amp = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (valueNoise(x, y, z, seed + i * 17) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    x *= 2; y *= 2; z *= 2;
  }
  return sum / norm;
}

const BIOME_NODES = {
  sand: [['palm', 0.45], ['rock', 0.3], ['bush', 0.25]],
  meadow: [['oak', 0.34], ['bush', 0.2], ['rock', 0.24], ['iron', 0.14], ['pine', 0.08]],
  forest: [['pine', 0.42], ['oak', 0.3], ['bush', 0.1], ['rock', 0.08], ['iron', 0.1]],
  high: [['rock', 0.3], ['iron', 0.3], ['gold', 0.28], ['pine', 0.12]],
  snow: [['crystal', 0.36], ['pine', 0.26], ['gold', 0.18], ['rock', 0.2]],
};

export function makeWorld(seed) {
  const height = (x, y, z) => Math.max(SEA_FLOOR, fbm(x * 1.7, y * 1.7, z * 1.7, seed, 4) * 7 + 0.9);

  const biome = (x, y, z, h) => {
    if (h < 0.3) return 'sand';
    const m = fbm(x * 2.3 + 11.3, y * 2.3 - 4.7, z * 2.3 + 7.9, seed + 101, 3);
    if (Math.abs(y) > 0.84 - m * 0.1 || h > 3.4) return 'snow';
    if (h > 2.3) return 'high';
    return m > 0.04 ? 'forest' : 'meadow';
  };

  const rng = mulberry32(seed * 7919 + 13);
  const nodes = [];
  const minChord = 2.6 / R;
  for (let attempt = 0; attempt < 6000 && nodes.length < 320; attempt++) {
    const y = rng() * 2 - 1, phi = rng() * Math.PI * 2, pick = rng(), yaw = rng() * Math.PI * 2, scale = 0.85 + rng() * 0.4;
    const s = Math.sqrt(1 - y * y), x = s * Math.cos(phi), z = s * Math.sin(phi);
    const h = height(x, y, z);
    if (h < 0.1) continue;
    const b = biome(x, y, z, h);
    if (b === 'sand' && pick > 0.5) continue;
    let crowded = false;
    for (const n of nodes) {
      const dx = n.x - x, dy = n.y - y, dz = n.z - z;
      if (dx * dx + dy * dy + dz * dz < minChord * minChord) { crowded = true; break; }
    }
    if (crowded) continue;
    const table = BIOME_NODES[b];
    let r = b === 'sand' ? pick * 2 : pick, type = table[table.length - 1][0];
    for (const [name, weight] of table) {
      if (r < weight) { type = name; break; }
      r -= weight;
    }
    nodes.push({ id: nodes.length, type, snowy: b === 'snow', x, y, z, h, yaw, scale });
  }

  return { seed, height, biome, nodes };
}
