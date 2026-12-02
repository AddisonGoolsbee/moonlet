export const R = 36;
export const SEA_FLOOR = -1.6;
export const WADE_LIMIT = -0.5;
export const SWING_MS = 420;
export const REACH = 1.5;
export const PVP_REACH = 2.4;
export const BASE_SPEED = 7.5;
export const BOOT_SPEED = 0.12;
export const BASE_HP = 100;
export const ARMOR_HP = 40;
export const PVP_DAMAGE = [5, 7, 9, 12, 15];
export const BOUNTY_SHARE = 0.15;

export const RESOURCES = ['wood', 'stone', 'berry', 'iron', 'gold', 'crystal'];
export const RES_VALUE = { wood: 1, stone: 1, berry: 1, iron: 3, gold: 6, crystal: 10 };

export const NODE_TYPES = {
  pine: { res: 'wood', hp: 10, req: 0, respawn: 25, radius: 0.5 },
  oak: { res: 'wood', hp: 10, req: 0, respawn: 25, radius: 0.55 },
  palm: { res: 'wood', hp: 8, req: 0, respawn: 25, radius: 0.4 },
  bush: { res: 'berry', hp: 4, req: 0, respawn: 20, radius: 0.6 },
  rock: { res: 'stone', hp: 10, req: 0, respawn: 30, radius: 0.85 },
  iron: { res: 'iron', hp: 8, req: 1, respawn: 45, radius: 0.85 },
  gold: { res: 'gold', hp: 6, req: 2, respawn: 60, radius: 0.85 },
  crystal: { res: 'crystal', hp: 5, req: 3, respawn: 80, radius: 0.7 },
};

export const UPGRADES = {
  tool: {
    names: ['Wooden pick', 'Stone pick', 'Iron pick', 'Gold pick', 'Crystal pick'],
    costs: [
      { wood: 30, stone: 20 },
      { wood: 80, stone: 80, iron: 40 },
      { stone: 150, iron: 120, gold: 60 },
      { iron: 200, gold: 150, crystal: 80 },
    ],
  },
  boots: {
    names: ['Bare feet', 'Sandals', 'Trail boots', 'Comet boots'],
    costs: [
      { wood: 30, berry: 10 },
      { stone: 60, iron: 40 },
      { gold: 60, crystal: 25 },
    ],
  },
  armor: {
    names: ['No armor', 'Padded vest', 'Iron plate', 'Crystal plate'],
    costs: [
      { wood: 25, stone: 40 },
      { iron: 60, berry: 20 },
      { gold: 70, crystal: 30 },
    ],
  },
};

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
