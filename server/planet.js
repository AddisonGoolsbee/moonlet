import { makeWorld, NODE_TYPES, NODE_PAD, LUCKY, PLACES, CRITTERS, R, PLACE_SCALE, SWIM, CLASS_KEYS, deriveStats } from '../shared/world.js';
import { SEED } from './config.js';

const NODE_CLEARANCE = 2;
const SPAWN_SAMPLES = 8000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const LAND_MIN = -0.4;
export const CRITTER_BODY = 0.5;
export const BOT_BODY = 0.4;

export const world = makeWorld(SEED);
export const lm = world.landmarks;
export const nodes = world.nodes.map((n) => ({
  id: n.id, type: n.type, def: NODE_TYPES[n.type], p: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp, respawnAt: 0,
  top: NODE_TYPES[n.type].height * n.scale, solid: NODE_TYPES[n.type].radius * n.scale + NODE_PAD, lucky: false, fuse: null,
}));
export const PLAIN_NODES = new Set(['boom', 'mega', 'obsidian', 'core', 'spire']);
export const rollLucky = (node) => !PLAIN_NODES.has(node.type) && Math.random() < LUCKY.chance;
for (const node of nodes) node.lucky = rollLucky(node);
export const NODE_AT = Float64Array.from(nodes.flatMap((n) => n.p));
export const NODE_RATE = Float64Array.from(nodes, (n) => (n.def.blast ? -1 : n.def.xp / n.def.hp));

export const SENTINEL_SENSE = CRITTERS.sentinel.sense * Math.min(1, PLACE_SCALE);
const CROWN_KEEPOUT = (PLACES.crown.sentinelRing[1] + 3) * PLACE_SCALE + SENTINEL_SENSE;

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dist = (a, b) => {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return R * Math.sqrt(dx * dx + dy * dy + dz * dz);
};
export const flip = (v) => [-v[0], -v[1], -v[2]];
export const r2 = (v) => Math.round(v * 1e2) / 1e2;
export const r3 = (v) => Math.round(v * 1e3) / 1e3;
export const r4 = (v) => Math.round(v * 1e4) / 1e4;
export const r5 = (v) => Math.round(v * 1e5) / 1e5;
export const between = ([lo, hi]) => lo + Math.random() * (hi - lo);
export const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

export function unit(v) {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return l > 1e-9 && Number.isFinite(l) ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

export function tangent(p, v) {
  const k = dot(p, v);
  return unit([v[0] - p[0] * k, v[1] - p[1] * k, v[2] - p[2] * k]);
}

export function rotate(p, d, angle) {
  const side = cross(p, d), c = Math.cos(angle), s = Math.sin(angle);
  return [d[0] * c + side[0] * s, d[1] * c + side[1] * s, d[2] * c + side[2] * s];
}

export function advance(p, d, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return unit([p[0] * c + d[0] * s, p[1] * c + d[1] * s, p[2] * c + d[2] * s]);
}

// The point of the short arc from a to b nearest to p.
export function nearestOn(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], k = Math.max(0, Math.min(1, (dot(p, ab) - dot(a, ab)) / dot(ab, ab)));
  return unit([a[0] + ab[0] * k, a[1] + ab[1] * k, a[2] + ab[2] * k]);
}

// How far p is from a hazard: its centre, or for one laid along a crack, the nearest point of the crack.
export const gapTo = (p, thing) => dist(p, thing.q ? nearestOn(p, thing.p, thing.q) : thing.p);

export function carry(p, d, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [d[0] * c - p[0] * s, d[1] * c - p[1] * s, d[2] * c - p[2] * s];
}

function randomUnit() {
  const y = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - y * y);
  return [s * Math.cos(phi), y, s * Math.sin(phi)];
}

export function randomTangent(p) {
  for (;;) {
    const t = tangent(p, randomUnit());
    if (t) return t;
  }
}

export const heightAt = (p) => world.height(p[0], p[1], p[2]);
export const waterSpots = Array.from({ length: 1500 }, randomUnit).filter((p) => heightAt(p) < SWIM.depth - 0.3);
export const waterDepths = Float64Array.from(waterSpots, heightAt);
export const scatter = (p, radius) => advance(p, randomTangent(p), (radius * Math.sqrt(Math.random())) / R);

export function randomLand() {
  for (;;) {
    const p = randomUnit();
    if (heightAt(p) >= LAND_MIN) return p;
  }
}

function awayFromPlaces(p) {
  return dist(p, lm.crown) > CROWN_KEEPOUT && dist(p, lm.volcano) > (PLACES.volcano.radius + 2) * PLACE_SCALE
    && dist(p, lm.springs) > 10 * PLACE_SCALE && lm.holes.every((hole) => dist(p, hole) > 7 * PLACE_SCALE);
}

function findPoints(what, fits) {
  const points = [];
  for (let i = 0; i < SPAWN_SAMPLES; i++) {
    const y = 1 - (2 * i + 1) / SPAWN_SAMPLES, s = Math.sqrt(1 - y * y), a = i * GOLDEN_ANGLE;
    const p = [s * Math.cos(a), y, s * Math.sin(a)];
    if (fits(heightAt(p)) && awayFromPlaces(p) && nodes.every((n) => dist(p, n.p) >= NODE_CLEARANCE)) points.push(p);
  }
  if (!points.length) throw new Error(`seed ${SEED} has no ${what}`);
  return points;
}

export const spawnPoints = findPoints('spawn ground', (h) => h > 0.4 && h < 2.0);
export const highPoints = spawnPoints.toSorted((a, b) => heightAt(b) - heightAt(a)).slice(0, Math.ceil(spawnPoints.length / 4));

const GRID_N = 32;
export const GRID_REACH = 0.1 + Math.max(
  BOT_BODY,
  ...CLASS_KEYS.map((id) => deriveStats(id, []).shotRadius),
  ...Object.values(CRITTERS).map((def) => def.radius * CRITTER_BODY),
);
export const NO_NODES = [];
const gridIndex = (v, n = GRID_N) => Math.min(n - 1, Math.max(0, Math.floor(((v + 1) * n) / 2)));
export const cellOf = (p, n = GRID_N) => gridIndex(p[0], n) + n * (gridIndex(p[1], n) + n * gridIndex(p[2], n));

export function bucket(cells, n, p, pad, item, touched) {
  const x1 = gridIndex(p[0] + pad, n), y0 = gridIndex(p[1] - pad, n), y1 = gridIndex(p[1] + pad, n), z0 = gridIndex(p[2] - pad, n), z1 = gridIndex(p[2] + pad, n);
  for (let x = gridIndex(p[0] - pad, n); x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        const i = x + n * (y + n * z);
        if (cells[i] === NO_NODES) {
          cells[i] = [];
          touched?.push(i);
        }
        cells[i].push(item);
      }
    }
  }
}

export function buildNodeGrid(reach) {
  const cells = new Array(GRID_N ** 3).fill(NO_NODES);
  for (const node of nodes) bucket(cells, GRID_N, node.p, (node.def.radius + reach) / R, node);
  return cells;
}

export const COVER_STEP = (2 * R) / GRID_N;
