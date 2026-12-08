import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import {
  R, TICK_MS, JUMP_DODGE, PLAYER_RADIUS, LEVEL_CAP, EVOLVE_LEVELS, POPULATION, PROTECT_MS, RESPAWN_MS,
  DEATH_LEVEL_KEEP, RARITY_WEIGHTS, UNDERDOG, REIGN, ASCEND, DEATH_SCORE_KEEP, STOMP_RADIUS, STOMP_FALLOFF, STOMP_HOP, SWIM, SPAWN_CLEARANCE, LUCKY, maxHpAt, xpNeed, xpTotal, bounty, sizeOf, paceOf, sunDirection, isNight, NODE_TYPES,
  CRITTERS, CRITTER_KEYS, ENRAGE, ABILITY, PLACES, EVENTS, SHOT_KIND, CLASSES, CLASS_KEYS, evolutionsOf,
  classForLevel, CARDS, deriveStats, MEND, shotRange, shotPosition, spreadOf, MAX_ELEVATION, PLAYER_HEIGHT, JUMP_GRAVITY, GRAVITY, JUMP_COOLDOWN, AIR_DODGE, mulberry32, makeWorld, configureWorld,
  FIRE_CEILING, NODE_PAD, WARP, arc, arcY, arcV, arcLeft, diveY, noSlows, slowPace, critterBase, diveScale,
} from './shared/world.js';
import { ROOM_CODE, ROOM_SETTINGS, BOT_DIFFICULTY } from './shared/rooms.js';
import { PLAYER_FLAG, encodeFlags } from './shared/protocol.js';
import { SHOT_STEP, CLASH_CELLS, clashIndex, clashKey, altitudeOf, overlaps, settleClash } from './shared/shots.js';
import { roomApi, enterRoom } from './rooms.js';
import { N_IN, N_HEADS, N_LOGITS, HEADS, HEAD, HEAD_OFFSET, MOVES, SLOTS, makeNet, setWeights, readBrain, forward, decide, accumulate } from './brain.js';

const ROOM = process.env.MOONLET_ROOM ? JSON.parse(process.env.MOONLET_ROOM) : null;
const SETTINGS = ROOM?.settings;
if (SETTINGS) configureWorld(SETTINGS);

const ROOT = import.meta.dirname;
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const ARGV = process.argv.slice(2);
const option = (name) => (ARGV.includes(`--${name}`) ? ARGV[ARGV.indexOf(`--${name}`) + 1] : undefined);
const CLI = ['duel', 'matrix', 'gap', 'ffa', 'arena', 'worker'].find((mode) => ARGV.includes(`--${mode}`));
const SEED = Number(option('seed') || process.env.SEED || Math.floor(Math.random() * 1e6));
if (CLI) Math.random = mulberry32(SEED);
if (CLI) os.setPriority(os.constants.priority.PRIORITY_LOW);
const TUNE_ROOTS = { classes: CLASSES, ability: ABILITY, critters: CRITTERS };
for (const [key, value] of Object.entries(CLI ? JSON.parse(process.env.MOONLET_TUNE ?? '{}') : {})) {
  const path = key.split('.'), last = path.pop(), at = path.slice(1).reduce((o, k) => o?.[k], TUNE_ROOTS[path[0]]);
  if (!at || (!(last in at) && path.at(-1) !== 'mods')) throw new Error(`unknown tune ${key}`);
  at[last] = value;
}
const clock = { ms: 1e6, now: CLI ? () => clock.ms : () => Date.now() };
const arena = { world: true, wild: false };
const reign = { id: 0, base: 0, stage: 0, huntIn: 0, barrageIn: 0, podIn: 0, pods: [], woke: false };
const falling = [];
const tally = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {}, causes: {}, harm: {} };
const bump = (table, key, n = 1) => {
  table[key] = (table[key] || 0) + n;
};
const XP_SCALE = Number(process.env.XP_SCALE || 1) * (SETTINGS ? SETTINGS.xp : 1);
const TEST_CLASS = process.env.TEST_CLASS;
const BRAIN_DIR = option('brains') || process.env.BOT_BRAINS || path.join(import.meta.dirname, 'brains');

const MAX_PLAYERS = SETTINGS ? SETTINGS.players : 40;
const MAX_SAUCERS = 40;
const MAX_PAYLOAD = 16 * 1024;
const MAX_MESSAGES_PER_S = 80;
const MESSAGE_BURST_S = 10;
const MAX_BACKLOG = 1024 * 1024;
const PING_MS = 15000;
const SILENT_MS = 40000;
const SNAPSHOT_TICKS = Math.round(100 / TICK_MS);
const HAZARD_TICKS = Math.round(500 / TICK_MS);

const MOVE_SLACK = 1.1;
const MOVE_BURST_S = 0.35;
const MOVE_BURST_MIN = 3;
const WALK_STEP = 0.25;
const WALK_REACH = 0.2;
const SNAP_MS = 500;
const GRAPPLE_SLACK = 1.5;
const DIVE_Y = -0.5;
const INTENT_SLACK_MS = 200;
const LAND_SLACK_S = 0.25;
const FIRE_CEILING_S = 0.2;
const MAX_NAME = 14;
const MAX_BOTS = 9;
const NODE_CLEARANCE = 2;
const LAND_MIN = -0.4;
const ASSIST_MS = 15000;
const ME_HP_MS = 250;
const STOMP_GAP_MS = 1000;
const HOLE_REACH = 3;
const HOLE_EXIT = 2.5;
const LAVA_CEILING = 0.8;
const LAVA_MARGIN = 0.9;
const SHELL_CEILING = 5.4;
const HAZARD_S = HAZARD_TICKS * TICK_MS / 1000;

const MAX_SHOTS = 3000;
const SHOT_LEAD = 0.9;
const FIRE_SLACK_MS = 40;
const RAMP_HOLD_MS = 500;
const RAMP_RESET_MS = 600;
const CRIT_SCALE = 2;
const RARE_ONLY = [0, 0, 1];
const PRISM_FAN = 0.35;
const PRISM_DAMAGE = 0.6;
const SHELL_BOUNCE_MIN = 4;
const STOMP_GUARD = 0.5;

const CRITTER_BODY = 0.5;
const CRITTER_RESPAWN_S = [20, 40];
const PACK = [3, 4];
const PACK_SPREAD = 2.5;
const TOUCH_GAP_S = 0.8;
const JINK_S = 0.3;
const BURST_GAP_S = 0.15;
const SPIT_BAND = [10, 16];
const CHARGER_GAP = 0.6;
const MINION_LEASH = 8;
const ROOKIE_LEVEL = 3;
const WARDEN_LEASH = 12;
const WARDEN_GAP = 3.5;
const RAISABLE = new Set(['blob', 'hopper', 'spitter', 'golem', 'sentinel', 'warden', 'popper', 'charger']);
const CRITTER_HABITS = {
  blob: { pace: 0.4, go: [2, 4], rest: [0.5, 2], turn: 1.2, jink: 0 },
  hopper: { pace: 0.75, go: [0.3, 0.7], rest: [0.6, 2.2], turn: Math.PI, jink: 1.15 },
  spitter: { pace: 0.5, go: [2, 4], rest: [1, 2], turn: 1.2, jink: 0 },
  golem: { pace: 0.5, go: [3, 6], rest: [1, 3], turn: 1, jink: 0 },
  warden: { pace: 0.4, go: [2, 4], rest: [1, 2], turn: 1.2, jink: 0 },
  golden: { pace: 0.35, go: [1, 3], rest: [0.5, 1.5], turn: 1.5, jink: 0.35 },
  popper: { pace: 0.5, go: [1, 3], rest: [0.5, 1.5], turn: 1.5, jink: 0 },
  charger: { pace: 0.4, go: [2, 4], rest: [1, 2], turn: 1, jink: 0 },
};

const METEOR_NEAR = 9;
const METEOR_NEAR_SHARE = 0.8;
const FINALE_CROWD = 20;
const FINALE_BURN_RADIUS = 8;
const GOLD_RING = [16.5, 23.5];
const SWARM_SPREAD = 5;
const BOSS_BLOBS = 3;
const BOSS_BLOB_GAP = 1.5;
const BOSS_BLOB_LIFE = 30;
const BOSS_XP_FLOOR = 50;
const TIMED = new Set(['swarm', 'gravity', 'eclipse', 'bounty', 'hill', 'flood', 'rush', 'erupt', 'shuffle', 'fog', 'potato', 'blackhole', 'giant']);
const FIREBALL = { id: 0, name: 'a fireball' };
const FIREBALL_BURN_S = 3;
const FIREBALL_NEAR = 10;
const RUSH_REGROW_MS = 4000;
const POD_WARN_MS = 1000;
const HUNT_PACKS = 3;
const MOON = { id: 0, name: 'the Moon' };
const METEOR = { id: 0, name: 'a meteor' };
const LAVA = { id: 0, name: 'the lava' };
const FIRE = { id: 0, name: 'the fire' };
const WRECK = { id: 0, name: 'the ship' };
const HOLE = { id: 0, name: 'the black hole' };

const BOT_NAMES = [
  'Bungus', 'Plorpy', 'Bimmle', 'Plumward', 'Wobbins', 'Snorf', 'Gloopy', 'Pibble', 'Muffle', 'Doodlet', 'Bloop', 'Squibby',
  'Fennick', 'Noodle', 'Tumbles', 'Wumpo', 'Puddle', 'Bingle', 'Zibble', 'Flumph', 'Mopsy', 'Pockle', 'Snoot', 'Dibbit', 'Glimby',
].map((name) => `${name} (bot)`);
const BOT_BODY = 0.4;
const DEGREE = Math.PI / 180;
const BOT_THINK_S = 0.2;
const BOT_SKILL = { aim: 3, dodge: 0.3, react: BOT_THINK_S };
const BOT_TIERS = {
  rookie: { brain: 'basic', aim: 11, dodge: 0.1, react: 0.4, sharp: 1 },
  regular: { brain: 'basic', aim: 8, dodge: 0.3, react: 0.2, sharp: 2 },
  veteran: { brain: 'veteran', aim: 6, dodge: 0.45, react: 0.25, sharp: 1 },
  ace: { brain: 'ace', aim: 3.5, dodge: 0.7, react: 0.2, sharp: 1 },
};
const BOT_MIX_NAMES = (SETTINGS ? BOT_DIFFICULTY[SETTINGS.difficulty].mix : process.env.BOT_MIX || BOT_DIFFICULTY[ROOM_SETTINGS.difficulty.value].mix).split(',');
for (const name of BOT_MIX_NAMES) if (!Object.hasOwn(BOT_TIERS, name)) throw new Error(`BOT_MIX names an unknown tier "${name}", expected ${Object.keys(BOT_TIERS).join(', ')}`);
const BOT_MIX = Array.from({ length: SETTINGS ? SETTINGS.bots : MAX_BOTS }, (_, i) => BOT_MIX_NAMES[i % BOT_MIX_NAMES.length]);
const BOT_RANGE = 40;
const BOT_WATER_RANGE = 28;
const FIRING_MS = 300;
const BOT_DODGE_S = 0.6;
const BOT_DODGE_MARGIN = 0.4;
const BOT_CLEARANCE = 0.15;
const BOT_SHELL_S = 1.2;
const BOT_ARC_PAST = 0.6;
const BOT_HOLE_GAP = 3;
const BOT_SLAM_GAP = 1.5;
const DUEL_SPREAD = [20, 30];
const DUEL_LIMIT_S = 90;
const FFA_BOTS = 10;
const GAP_PAIRS = [[1, 5], [5, 10], [10, 15], [10, 20], [20, 30], [1, 10], [1, 20]];
const BOT_SIGHT = 45;
const BOT_MENACE_SIGHT = 16;
const BOT_HURT_MS = 2000;
const BOT_FAIR_LEVEL = 3;
const BOT_FAIR_GAP = 2;
const BOT_GRUDGE_MS = 10000;
const REWARD = { xp: 1, xpCap: 3, dealt: 1, taken: 0.5, ko: 3, bully: 0.5, death: 1.5, deathLevel: 0.25, stall: 5 };
const DETOUR_S = 1.5;
const DETOURS = [50, -50, 100, -100].map((deg) => (deg * Math.PI) / 180);
const NAV_STEP = 1.5;
const NAV_LOOK = 16;
const NAV_AHEAD = 3;
const NAV_MS = 1000;

const world = makeWorld(SEED);
const lm = world.landmarks;
const nodes = world.nodes.map((n) => ({
  id: n.id, type: n.type, def: NODE_TYPES[n.type], p: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp, respawnAt: 0,
  top: NODE_TYPES[n.type].height * n.scale, solid: NODE_TYPES[n.type].radius * n.scale + NODE_PAD, lucky: false, fuse: null,
}));
const PLAIN_NODES = new Set(['boom', 'mega', 'obsidian', 'core', 'spire']);
const rollLucky = (node) => !PLAIN_NODES.has(node.type) && Math.random() < LUCKY.chance;
for (const node of nodes) node.lucky = rollLucky(node);
const NODE_AT = Float64Array.from(nodes.flatMap((n) => n.p));
const NODE_RATE = Float64Array.from(nodes, (n) => (n.def.blast ? -1 : n.def.xp / n.def.hp));
const fuses = new Set();
const slams = new Set();
const CROWN_KEEPOUT = PLACES.crown.sentinelRing[1] + CRITTERS.sentinel.sense * Math.min(1, R / 54) + 3;
const LAVA_KEEPOUT = PLACES.volcano.rim;

const conns = new Set();
const players = new Map();
const shots = new Map();
const critters = new Map();
const zones = new Map();
const critterQueue = [];
const EVENT_CYCLE = SETTINGS ? SETTINGS.eventList : EVENTS.cycle;
const EVENT_GAP = EVENTS.gap / (SETTINGS ? SETTINGS.events : 1);
const EVENT_FIRST = EVENTS.firstDelay / (SETTINGS ? SETTINGS.events : 1);
const CRITTER_SHARE = SETTINGS ? SETTINGS.critters * SETTINGS.size ** 2 : 1;
const critterCount = (def) => Math.round(def.count * CRITTER_SHARE);
const events = { wait: EVENT_FIRST, order: [...EVENT_CYCLE], index: 0, active: null };
const sun = [0, 0, 0];
let timed = null;
let meteor = null;
let sea = 0;
let goldenId = 0;
let boss = null;
const mending = new Set();
let moonFreeAt = 0;
const geyserRest = lm.geysers.map(() => 0);
let ship = null;
let nextPlayerId = 1;
let nextVisitorId = 1;
let nextShotId = 1;
let nextCritterId = 1;
let nextMeteorId = 1;
let nextZoneId = 1;
let rosterDirty = false;
let lastTick = clock.now();
let tickCount = 0;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return R * Math.sqrt(dx * dx + dy * dy + dz * dz);
};
const flip = (v) => [-v[0], -v[1], -v[2]];
const r2 = (v) => Math.round(v * 1e2) / 1e2;
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const between = ([lo, hi]) => lo + Math.random() * (hi - lo);
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

function unit(v) {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return l > 1e-9 && Number.isFinite(l) ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

function tangent(p, v) {
  const k = dot(p, v);
  return unit([v[0] - p[0] * k, v[1] - p[1] * k, v[2] - p[2] * k]);
}

function rotate(p, d, angle) {
  const side = cross(p, d), c = Math.cos(angle), s = Math.sin(angle);
  return [d[0] * c + side[0] * s, d[1] * c + side[1] * s, d[2] * c + side[2] * s];
}

function advance(p, d, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return unit([p[0] * c + d[0] * s, p[1] * c + d[1] * s, p[2] * c + d[2] * s]);
}

function carry(p, d, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [d[0] * c - p[0] * s, d[1] * c - p[1] * s, d[2] * c - p[2] * s];
}

function randomUnit() {
  const y = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - y * y);
  return [s * Math.cos(phi), y, s * Math.sin(phi)];
}

function randomTangent(p) {
  for (;;) {
    const t = tangent(p, randomUnit());
    if (t) return t;
  }
}

const heightAt = (p) => world.height(p[0], p[1], p[2]);
const waterSpots = Array.from({ length: 1500 }, randomUnit).filter((p) => heightAt(p) < SWIM.depth - 0.3);
const waterDepths = Float64Array.from(waterSpots, heightAt);
const scatter = (p, radius) => advance(p, randomTangent(p), (radius * Math.sqrt(Math.random())) / R);

function randomLand() {
  for (;;) {
    const p = randomUnit();
    if (heightAt(p) >= LAND_MIN) return p;
  }
}

function awayFromPlaces(p) {
  return dist(p, lm.crown) > CROWN_KEEPOUT && dist(p, lm.volcano) > PLACES.volcano.radius + 2
    && dist(p, lm.springs) > 10 && lm.holes.every((hole) => dist(p, hole) > 7);
}

function findPoints(what, fits) {
  const points = [];
  for (let i = 0; i < 8000; i++) {
    const p = randomUnit();
    if (fits(heightAt(p)) && awayFromPlaces(p) && nodes.every((n) => dist(p, n.p) >= NODE_CLEARANCE)) points.push(p);
  }
  if (!points.length) throw new Error(`seed ${SEED} has no ${what}`);
  return points;
}

const spawnPoints = findPoints('valid spawn point', (h) => h > 0.4 && h < 2.0);
const highPoints = findPoints('land for golems', (h) => h > 0.4).sort((a, b) => heightAt(b) - heightAt(a)).slice(0, Math.ceil(spawnPoints.length / 4));
const CRITTER_HOME = { blob: spawnPoints, hopper: spawnPoints, spitter: spawnPoints, golem: highPoints, popper: spawnPoints, charger: spawnPoints };
const posts = [
  ...lm.sentinels.map((p) => ({ type: 'sentinel', p, wait: CRITTERS.sentinel.respawn, extra: {}, left: 0, critter: null })),
  ...lm.lair.map((p, i) => ({ type: i < PLACES.volcano.lair.chargers ? 'charger' : 'golem', p, wait: PLACES.volcano.lair.respawn, extra: { temp: true, anchor: lm.volcano }, left: 0, critter: null })),
];
const manPost = (post) => { post.critter = spawnCritter(post.type, post.p.slice(), { ...post.extra, post }); };

const GRID_N = 32;
const GRID_REACH = 0.1 + Math.max(
  BOT_BODY,
  ...CLASS_KEYS.map((id) => deriveStats(id, []).shotRadius),
  ...Object.values(CRITTERS).map((def) => def.radius * CRITTER_BODY),
);
const NO_NODES = [];
const gridIndex = (v, n = GRID_N) => Math.min(n - 1, Math.max(0, Math.floor(((v + 1) * n) / 2)));
const cellOf = (p, n = GRID_N) => gridIndex(p[0], n) + n * (gridIndex(p[1], n) + n * gridIndex(p[2], n));

function bucket(cells, n, p, pad, item, touched) {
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

function buildNodeGrid(reach) {
  const cells = new Array(GRID_N ** 3).fill(NO_NODES);
  for (const node of nodes) bucket(cells, GRID_N, node.p, (node.def.radius + reach) / R, node);
  return cells;
}

let nodeGrid = buildNodeGrid(GRID_REACH), nodeReach = GRID_REACH;
const COVER_STEP = (2 * R) / GRID_N;
let coverGrid = null, coverReach = 0, coverStamp = 0;

const CRITTER_N = 16;
const critterGrid = new Array(CRITTER_N ** 3).fill(NO_NODES);
const critterCells = [];
let critterReach = 0, crittersMoved = true;

function gridCritters() {
  for (const i of critterCells) critterGrid[i] = NO_NODES;
  critterCells.length = 0;
  for (const critter of critters.values()) bucket(critterGrid, CRITTER_N, critter.p, (critter.def.radius + critterReach) / R, critter, critterCells);
  crittersMoved = false;
}

const DEV = process.env.MOONLET_DEV === '1';
const BUILD = path.join(ROOT, 'build');
const BUNDLE = { entryPoints: ['public/main.js'], absWorkingDir: ROOT, bundle: true, format: 'esm', splitting: true, minify: true, logLevel: 'warning' };
let STATIC = [];

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end('Not found\n');
}

function onRequest(req, res) {
  const pathname = req.url.split('?')[0];
  if (pathname === '/api/rooms' || pathname.startsWith('/api/rooms/')) return roomApi(req, res, pathname, sameOrigin(req));
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
  const url = req.url;
  const serve = (from) => {
    const i = STATIC.findIndex(([prefix], j) => j >= from && url.startsWith(prefix));
    if (i < 0) return notFound(res);
    req.url = url.slice(STATIC[i][0].length - 1);
    STATIC[i][1](req, res, () => serve(i + 1));
  };
  serve(0);
}

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: { serverMaxWindowBits: 13, zlibDeflateOptions: { memLevel: 6 }, threshold: 256 } });

function sameOrigin(req) {
  const { origin, host } = req.headers;
  return Boolean(origin && host) && URL.canParse(origin) && new URL(origin).host === host.toLowerCase();
}

function onUpgrade(req, socket, head) {
  socket.on('error', () => {});
  const reject = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  if (req.url.split('?')[0] !== '/ws') return reject('404 Not Found');
  const code = new URLSearchParams(req.url.split('?')[1]).get('room');
  if (!ROOM && code !== null) return ROOM_CODE.test(code) && enterRoom(code, req, socket, head) ? undefined : reject('404 Not Found');
  if (!sameOrigin(req)) return reject('403 Forbidden');
  wss.handleUpgrade(req, socket, head, (ws) => {
    const now = performance.now();
    const conn = { ws, player: null, visitor: nextVisitorId++, tour: null, lastSeen: now, lastPing: now, allowance: MAX_MESSAGES_PER_S * MESSAGE_BURST_S, allowedAt: now };
    conns.add(conn);
    ws.on('error', () => {});
    ws.on('close', () => forget(conn));
    ws.on('pong', () => {
      conn.lastSeen = performance.now();
    });
    ws.on('message', (data, binary) => onFrame(conn, data, binary));
    send(conn, { ...helloMessage(), visitor: conn.visitor });
  });
}

function write(conn, text) {
  conn.ws.send(text);
  if (conn.ws.bufferedAmount > MAX_BACKLOG) drop(conn);
}

function send(conn, msg) {
  write(conn, JSON.stringify(msg));
}

function broadcast(msg) {
  if (!conns.size) return;
  const text = JSON.stringify(msg);
  for (const conn of conns) write(conn, text);
}

function forget(conn) {
  if (!conns.delete(conn) || !conn.player) return;
  removePlayer(conn.player);
  rebalanceBots();
  broadcastRoster();
}

function drop(conn) {
  forget(conn);
  conn.ws.terminate();
}

function overRate(conn, now) {
  conn.allowance = Math.min(MAX_MESSAGES_PER_S * MESSAGE_BURST_S, conn.allowance + ((now - conn.allowedAt) / 1000) * MAX_MESSAGES_PER_S);
  conn.allowedAt = now;
  return --conn.allowance < 0;
}

function onFrame(conn, data, binary) {
  if (!conns.has(conn)) return;
  const now = performance.now();
  conn.lastSeen = now;
  if (overRate(conn, now)) return drop(conn);
  if (binary) {
    forget(conn);
    return conn.ws.close(1003);
  }
  onMessage(conn, data.toString('utf8'));
}

function onMessage(conn, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  if (msg === null || typeof msg !== 'object') return;
  const now = clock.now();
  const pl = conn.player;
  if (msg.t === 'join') {
    if (!pl) join(conn, msg.name, now);
    return;
  }
  if (msg.t === 'tour') {
    if (!pl) onTour(conn, msg.d);
    return;
  }
  if (!pl) return;
  if (msg.t === 'leave') return onLeave(conn, pl);
  switch (msg.t) {
    case 'm': return onMove(pl, msg.d, now);
    case 'fire': return onFire(pl, msg.d, msg.e, msg.c, now, msg.h, msg.n);
    case 'respawn': return onRespawn(pl, now);
    case 'pick': return onPick(pl, msg.i);
    case 'evolve': return onEvolve(pl, msg.c);
    case 'act': return act(pl, now, msg.p);
    case 'warp': return warp(pl, now);
    case 'ascend': return ascend(pl, now);
    case 'geyser': return onGeyser(pl, msg.i, now);
  }
}

function onGeyser(pl, i, now) {
  if (!Number.isInteger(i) || i < 0 || i >= lm.geysers.length) return;
  if (pl.dead || pl.piloting || pl.zip || now < geyserRest[i] || dist(pl.p, lm.geysers[i]) > PLACES.geyser.radius + 2 || (pl.air && arcLeft(pl.air, now) > LAND_SLACK_S)) return tellAir(pl, now);
  geyserRest[i] = now + PLACES.geyser.rest * 1000;
  broadcast({ t: 'geyser', i, until: geyserRest[i], by: pl.id });
  if (pl.diveUntil) surface(pl, now, false);
  fly(pl, PLACES.geyser.launch, GRAVITY, now);
}

function onTour(conn, d) {
  if (d === undefined) {
    conn.tour = null;
    return;
  }
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => Number.isFinite(v))) return;
  const p = unit(d);
  if (p) conn.tour = p.map(r4);
}

function cleanName(name) {
  if (typeof name !== 'string') return 'Wanderer';
  const printable = name.replace(/[\p{C}\p{Zl}\p{Zp}<>&"']/gu, '').replace(/\(\s*bot\s*\)/gi, '').trim();
  return [...printable].slice(0, MAX_NAME).join('').trim() || 'Wanderer';
}

function uniqueName(name) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  if (!used.has(name)) return name;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const numbered = [...name].slice(0, MAX_NAME - suffix.length).join('').trimEnd() + suffix;
    if (!used.has(numbered)) return numbered;
  }
}

function join(conn, name, now) {
  if (humanCount() >= MAX_PLAYERS) return send(conn, { t: 'full', max: MAX_PLAYERS });
  const pl = addPlayer(uniqueName(cleanName(name)), conn, now);
  conn.player = pl;
  conn.tour = null;
  rebalanceBots();
  send(conn, { t: 'you', id: pl.id, p: pl.p.map(r4) });
  sendMe(pl, now);
  broadcastRoster();
}

// d is [position, facing, intents, moving]. Intents are 1 jump, 2 dive, 4 slam, each sent once when the client starts it, plus 8 while the glide key is held.
function onMove(pl, d, now) {
  if (pl.dead || !Array.isArray(d) || d.length !== 8 || !d.every((v) => Number.isFinite(v)) || !Number.isInteger(d[6]) || d[6] < 0 || d[6] > 15) return;
  const p = unit([d[0], d[1], d[2]]);
  const f = p && tangent(p, [d[3], d[4], d[5]]);
  if (!f) return;
  const was = pl.p;
  if (pl.zip || stepTo(pl, p, now)) {
    pl.f = tangent(pl.p, f) ?? pl.f;
    pl.mv = d[7] === 0 ? 0 : 1;
  }
  pl.glideHeld = (d[6] & 8) === 8;
  if (d[6] & 1) hop(pl, was, now);
  if (d[6] & 4) slam(pl, now);
  if (d[6] & 2) dive(pl, was, now);
}

const adrenal = (pl) => pl.stats.adrenaline > 0 && pl.hp < ABILITY.adrenaline.below * pl.maxHp;
const firingPace = (pl, now) => (now - pl.firedAt < FIRING_MS ? 1 - (1 - pl.stats.fireSlow) * (pl.stats.ramp ? pl.heat : 1) : 1);

function paceNow(pl, now) {
  const { stats } = pl;
  const run = stats.moveSpeed * paceOf(paceSize(pl)) * slowed(pl, now) * (stats.charge > 0 ? 1 + ABILITY.charge.run : 1) * (adrenal(pl) ? ABILITY.adrenaline.run : 1) * surge(pl);
  const stride = (pl.diveUntil ? SWIM.diveSpeed : !pl.piloting && swimming(pl) ? SWIM.speed : 1) * firingPace(pl, now);
  const pace = pl.piloting === 'moon' ? ASCEND.speed : pl.piloting ? EVENTS.ship.speed : now < pl.dashUntil ? ABILITY.dash.speed : stride;
  return run * (pace + (timedIs('blackhole') && !pl.piloting ? stride * EVENTS.blackhole.pull * holeStrength() : 0));
}

function stepTo(pl, p, now) {
  const rate = paceNow(pl, now) * MOVE_SLACK, cap = Math.max(MOVE_BURST_MIN, rate * MOVE_BURST_S);
  pl.stride = Math.min(Math.max(pl.stride, cap), pl.stride + ((now - pl.strideAt) / 1000) * rate);
  pl.strideAt = now;
  const path = dist(p, pl.p) <= pl.stride ? trace(pl.p, p, pl.stride) : -1;
  if (path < 0) {
    snapBack(pl, now);
    return false;
  }
  pl.stride -= path;
  pl.p = p;
  return true;
}

// Walks from a toward b sliding around solid nodes the way the client does, and returns the length walked, or -1 if b is out of reach within `most`.
function trace(a, b, most) {
  let p = a, len = 0;
  for (let i = Math.ceil((2 * most) / WALK_STEP) + 2; i > 0; i--) {
    const gap = dist(p, b), dir = gap > 1e-6 && tangent(p, [b[0] - p[0], b[1] - p[1], b[2] - p[2]]);
    if (!dir) break;
    const q = slide(advance(p, dir, Math.min(gap, WALK_STEP) / R));
    len += dist(p, q);
    p = q;
    if (len > most) return -1;
  }
  return dist(p, b) <= WALK_REACH ? len : -1;
}

function slide(p) {
  for (const node of nodeGrid[cellOf(p)]) {
    if (node.hp <= 0 || dist(p, node.p) >= node.solid) continue;
    const away = tangent(node.p, p);
    if (away) p = advance(node.p, away, node.solid / R);
  }
  return p;
}

function snapBack(pl, now) {
  if (now < pl.snapAt) return;
  pl.snapAt = now + SNAP_MS;
  send(pl.conn, { t: 'pos', p: pl.p.map(r4) });
}

function tellAir(pl, now) {
  if (!pl.conn) return;
  const flying = pl.air && now >= pl.air.t;
  send(pl.conn, { t: 'air', a: flying ? [r4(pl.y), r4(arcV(pl.air, now)), pl.air.k] : null, dive: pl.diveUntil ? Math.round(pl.diveUntil - now) : 0 });
}

const wetAt = (p) => heightAt(p) < SWIM.depth + sea;

function fly(pl, v, k, at, y = 0) {
  pl.air = arc(y, v, k, at, timedIs('gravity'));
}

function land(pl, now, at = now) {
  pl.air = null;
  pl.y = 0;
  pl.landAt = at;
  stomp(pl, now);
}

function hop(pl, was, now) {
  const dry = !swimming(pl) || !wetAt(was);
  if (!pl.dead && !pl.piloting && !pl.zip && !pl.diveUntil && !pl.air && dry && now - pl.landAt >= JUMP_COOLDOWN * 1000 - INTENT_SLACK_MS) return fly(pl, pl.stats.jump, JUMP_GRAVITY, now);
  tellAir(pl, now);
}

function slam(pl, now) {
  if (!pl.dead && !pl.piloting && pl.stats.pound > 0 && pl.air && now >= pl.air.t) return fly(pl, -ABILITY.pound.slam, pl.air.k || JUMP_GRAVITY, now, Math.max(0, arcY(pl.air, now)));
  tellAir(pl, now);
}

function dive(pl, was, now) {
  const wet = swimming(pl) || wetAt(was);
  if (!pl.dead && !pl.piloting && !pl.zip && !pl.diveUntil && !hotHands(pl) && wet && now - pl.surfacedAt >= SWIM.diveCooldown * 1000 - INTENT_SLACK_MS) {
    Object.assign(pl, { air: null, diveAt: now, diveUntil: now + SWIM.diveTime * 1000 });
    return;
  }
  tellAir(pl, now);
}

function surface(pl, now, pop) {
  Object.assign(pl, { diveUntil: 0, under: false, surfacedAt: now, y: 0 });
  if (pop) fly(pl, SWIM.pop, GRAVITY, now);
}

function unDive(pl, now) {
  if (pl.bot) pl.bot.diving = 0;
  if (!pl.under && !pl.diveUntil) return;
  surface(pl, now, false);
  tellAir(pl, now);
}

function fall(pl, now) {
  if (!pl.air || now < pl.air.t) return;
  const low = timedIs('gravity');
  if (pl.air.g !== pl.air.k * (low ? EVENTS.gravity.scale : 1)) pl.air = arc(arcY(pl.air, now), arcV(pl.air, now), pl.air.k, now, low);
  const gliding = pl.glideHeld && pl.stats.glide > 0 && !pl.piloting;
  if (gliding && pl.air.k !== 0 && arcV(pl.air, now) < -ABILITY.glide.fall) pl.air = arc(arcY(pl.air, now), -ABILITY.glide.fall, 0, now);
  else if (!gliding && pl.air.k === 0) pl.air = arc(arcY(pl.air, now), arcV(pl.air, now), JUMP_GRAVITY, now, low);
  pl.y = Math.max(0, arcY(pl.air, now));
  if (pl.y === 0 && arcV(pl.air, now) <= 0) land(pl, now, now + arcLeft(pl.air, now) * 1000);
}

function bodyTick(pl, now) {
  if (pl.zip) {
    if (!zipStep(pl, now)) return;
    const end = pl.zip.until;
    pl.p = pl.zip.to;
    pl.zip = null;
    return land(pl, now, Math.min(now, end));
  }
  if (pl.diveUntil) {
    if (now < pl.diveUntil && swimming(pl)) {
      pl.y = diveY(now - pl.diveAt, sizeFor(pl));
      pl.under = pl.y < DIVE_Y * diveScale(sizeFor(pl));
      return;
    }
    surface(pl, Math.min(now, pl.diveUntil), true);
  }
  fall(pl, now);
}

function relocate(pl, p, now) {
  pl.p = p;
  pl.zip = null;
  if (pl.diveUntil) surface(pl, now, false);
  pl.y = 0;
  fly(pl, WARP.hop, GRAVITY, now + WARP.pop * 1000);
}

function onFire(pl, d, e, c, now, h, n) {
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => Number.isFinite(v)) || !Number.isFinite(e)) return;
  if ((c !== undefined && !Number.isFinite(c)) || (n !== undefined && !Number.isSafeInteger(n))) return;
  pl.fireN = n;
  const aim = tangent(pl.p, d);
  if (aim) fire(pl, aim, Math.min(MAX_ELEVATION, Math.max(0, e)), now, Math.min(1, Math.max(0, c ?? 0)), h === 1);
}

function onLeave(conn, pl) {
  if (!pl.dead) return;
  conn.player = null;
  removePlayer(pl);
  rebalanceBots();
  broadcastRoster();
}

function onRespawn(pl, now) {
  if (pl.dead && now >= pl.respawnAt) respawn(pl, now);
}

function onPick(pl, i) {
  if (pl.offer && Number.isInteger(i) && i >= 0 && i < pl.offer.length) takeCard(pl, i);
}

function onEvolve(pl, c) {
  if (typeof c === 'string' && pl.evo && pl.evo.includes(c)) evolve(pl, c);
}

const shotView = (s) => [s.id, s.owner, ...s.p0, ...s.d, s.sp, s.rg, s.r, s.t0, s.kind, s.flags, s.lift, s.h0, r2(s.damage)];
const critterView = (c) => [c.id, c.ti, r4(c.p[0]), r4(c.p[1]), r4(c.p[2]), r4(c.f[0]), r4(c.f[1]), r4(c.f[2]), Math.ceil(c.hp), c.owner];
const bossView = () => boss && [boss.state, r4(boss.p[0]), r4(boss.p[1]), r4(boss.p[2]), Math.ceil(boss.hp), boss.maxHp, boss.pilot];
const shipView = () => ship && [ship.state, r4(ship.p[0]), r4(ship.p[1]), r4(ship.p[2]), ship.pilot, Math.ceil(ship.fuel)];
const zoneView = ({ id, p, r, until, kind }) => ({ id, p, r, until, kind });
const rockView = ({ id, p, at, kind }) => ({ id, p: p.map(r4), at, big: kind === 'big' ? 1 : undefined, fire: kind === 'fire' ? 1 : undefined });

function roster() {
  return [...players.values()].map((pl) => {
    const { id, name, hue, level, score, maxHp, cls, stars } = pl;
    return { id, name, hue, level, score, maxHp, cls, size: r3(sizeFor(pl)), stars, dead: pl.dead ? 1 : undefined };
  });
}

const flight = (k, id, left, now) => ({ k, name: players.get(id)?.name, until: Math.round(now + left * 1000) });

function helloMessage() {
  const now = clock.now();
  return {
    t: 'hello',
    now,
    seed: SEED,
    room: ROOM,
    nodes: nodes.filter((n) => n.lucky || n.hp < n.def.hp).map((n) => [n.id, Math.ceil(n.hp), n.lucky ? 1 : 0, n.hp > 0 && n.hp < n.def.hp ? Math.round(now - n.hurtAt) : 0]),
    roster: roster(),
    shots: [...shots.values()].map(shotView),
    critters: [...critters.values()].map(critterView),
    boss: bossView(),
    zones: [...zones.values()].map(zoneView),
    geysers: geyserRest,
    rocks: falling.map(rockView),
    ev: timed && { k: timed.k, id: timed.target, name: timed.name, p: timed.p, until: Math.round(now + timed.left * 1000) },
    flights: [ship?.pilot && flight('ship', ship.pilot, ship.fuel, now), boss?.pilot && flight('ascend', boss.pilot, boss.left, now)].filter(Boolean),
  };
}

function broadcastRoster() {
  rosterDirty = false;
  broadcast({ t: 'roster', r: roster() });
}

function sendMe(pl, now) {
  pl.meDirty = false;
  pl.hpDirty = false;
  pl.meAt = now;
  const { level, xp, score, maxHp, cards, stats, offer, cls, evo } = pl;
  send(pl.conn, { t: 'me', level, xp, need: xpNeed(level), score, hp: Math.ceil(pl.hp), maxHp, cards, stats, offer, picks: pl.pending.length + (offer ? 1 : 0), cls, evo, ascend: canAscend(pl), stand: pl.stats.lastStand > 0 ? (pl.standSpent ? 0 : 1) : undefined });
}

function flushMe(now) {
  for (const pl of players.values()) {
    if (pl.conn && (pl.meDirty || (pl.hpDirty && now - pl.meAt >= ME_HP_MS))) sendMe(pl, now);
  }
}

const swimming = (pl) => wetAt(pl.p);
const isGiant = (pl) => timed !== null && timed.k === 'giant' && timed.target === pl.id;
const paceSize = (pl) => sizeOf(pl.level);
const sizeFor = (pl) => sizeOf(pl.level) * (pl.id === reign.id ? 1 + REIGN.giant * reign.stage : 1) * (isGiant(pl) ? EVENTS.giant.scale : 1);
const hotHands = (pl) => timed !== null && timed.k === 'potato' && timed.target === pl.id;
const marked = (pl) => timed !== null && (timed.k === 'giant' || timed.k === 'potato') && timed.target === pl.id;
const canAscend = (pl) => !moonFreeAt && pl.id === reign.id && reign.stage >= REIGN.stages && !pl.piloting && !pl.dead && !marked(pl) && !(boss && boss.pilot);
const rushing = () => timed !== null && timed.k === 'rush';
const regrowAt = (node, now) => now + (rushing() ? RUSH_REGROW_MS : node.def.respawn * 1000);
const isDiving = (pl) => pl.under && !pl.dead;
const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;
const shielded = (pl, now) => !pl.dead && now < pl.shieldUntil;
const reignBoost = (pl) => (reign.id === pl.id ? REIGN.multiplier[reign.stage] : 1);
const untouchable = (pl, now) => pl.piloting || isDiving(pl, now) || isProtected(pl, now);
const inSprings = (p) => dist(p, lm.springs) <= PLACES.springs.radius;
const eclipsed = () => timed !== null && timed.k === 'eclipse';
const moonFoe = (id) => boss !== null && boss.state === 2 && boss.pilot !== id;

function snapshot(now) {
  const p = [], c = [];
  for (const pl of players.values()) {
    const flags = encodeFlags(PLAYER_FLAG, {
      dead: pl.dead, protected: isProtected(pl, now), diving: isDiving(pl, now), pilot: pl.piloting, healing: regenerating(pl, now),
      shield: shielded(pl, now), chilled: slowPace(pl.slows, now) < 1, stasis: now < pl.stasisUntil, surging: pl.flow >= 1, gliding: pl.air?.k === 0, burning: pl.burn,
    });
    p.push([pl.id, r4(pl.p[0]), r4(pl.p[1]), r4(pl.p[2]), r4(pl.f[0]), r4(pl.f[1]), r4(pl.f[2]), r4(pl.y), pl.mv, Math.ceil(pl.hp), flags]);
  }
  for (const critter of critters.values()) c.push(critterView(critter));
  const v = [];
  for (const conn of conns) if (conn.tour && v.length < MAX_SAUCERS) v.push([conn.visitor, ...conn.tour]);
  return { t: 's', now, p, c, v, b: bossView(), ship: shipView(), sea };
}

function farFromPlayers(points, self) {
  let best = null, bestGap = -1;
  for (let i = 0; i < 12; i++) {
    const p = pickOne(points);
    let gap = Infinity;
    for (const other of players.values()) if (other !== self && !other.dead) gap = Math.min(gap, dist(p, other.p));
    if (gap > bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  return best.slice();
}

function spawnGap(p, self, floor = 0) {
  let gap = Infinity;
  for (const critter of critters.values()) {
    if (critter.owner !== self.id && (critter.def.touch > 0 || critter.def.shoot)) gap = Math.min(gap, dist(p, critter.p));
    if (gap < floor) return gap;
  }
  for (const other of players.values()) {
    if (other !== self && !other.dead) gap = Math.min(gap, dist(p, other.p));
    if (gap < floor) return gap;
  }
  return gap;
}

function spawnPointFor(self) {
  const safe = spawnPoints.filter((p) => spawnGap(p, self, SPAWN_CLEARANCE) >= SPAWN_CLEARANCE);
  if (safe.length) return farFromPlayers(safe, self);
  const gaps = spawnPoints.map((p) => spawnGap(p, self));
  return spawnPoints[gaps.indexOf(Math.max(...gaps))].slice();
}

function place(pl, now) {
  pl.p = spawnPointFor(pl);
  pl.was = pl.p;
  pl.f = tangent(pl.p, Math.abs(pl.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  pl.y = 0;
  pl.mv = 0;
  pl.air = null;
  pl.diveUntil = 0;
  pl.under = false;
  pl.landAt = -Infinity;
  pl.hits = [];
  pl.hp = pl.maxHp;
  pl.dead = false;
  pl.dashing = false;
  pl.flow = 0;
  pl.standSpent = false;
  pl.burn = null;
  pl.slows = noSlows();
  pl.shieldUntil = 0;
  pl.zip = null;
  pl.stasisUntil = 0;
  pl.chilled = 0;
  pl.protectedUntil = now + PROTECT_MS;
  pl.heat = 0;
}

function addPlayer(name, conn, now) {
  const stats = deriveStats('sprout', []);
  const pl = {
    id: nextPlayerId++, name, hue: Math.floor(Math.random() * 360), conn, bot: null,
    cls: 'sprout', evo: null, level: 1, xp: 0, score: 0, radius: PLAYER_RADIUS, tall: PLAYER_HEIGHT, cards: [], stats,
    maxHp: maxHpAt(stats, 1), hp: maxHpAt(stats, 1), offer: null, pending: [],
    p: null, f: null, y: 0, mv: 0, air: null, landAt: -Infinity, dead: false, protectedUntil: 0, respawnAt: 0, hits: [],
    fireAt: 0, firedAt: 0, heat: 0, volleys: 0, lastHurt: -Infinity, lastStomp: -Infinity, flow: 0, standSpent: false,
    zip: null, stasisUntil: 0, chilled: 0, dashUntil: 0, actAt: 0, warpAt: 0,
    stars: 0, drones: [], burn: null, slows: noSlows(), shieldUntil: 0, dashing: false, vel: [0, 0, 0], was: null, frozen: false, dealt: 0, kos: 0, at10: 0, at20: 0, under: false, diveAt: 0, diveUntil: 0, surfacedAt: -Infinity, piloting: false,
    meDirty: false, hpDirty: false, meAt: 0, stride: MOVE_BURST_MIN, strideAt: now, snapAt: 0,
  };
  place(pl, now);
  players.set(pl.id, pl);
  if (conn && TEST_CLASS) {
    pl.level = CLASSES[TEST_CLASS].tier * 10;
    pl.cls = TEST_CLASS;
    refreshStats(pl);
    pl.hp = pl.maxHp;
  }
  return pl;
}

function humanCount() {
  let n = 0;
  for (const pl of players.values()) if (pl.conn) n++;
  return n;
}

function leader() {
  let best = null;
  for (const pl of players.values()) if (!pl.dead && pl.score > 0 && (!best || pl.score > best.score)) best = pl;
  return best;
}

const randomHuman = () => pickOne([...players.values()].filter((pl) => pl.conn || CLI));

function setProgress(pl) {
  pl.radius = PLAYER_RADIUS * sizeFor(pl);
  pl.tall = PLAYER_HEIGHT * sizeFor(pl);
  pl.meDirty = true;
}

function refreshEvo(pl) {
  const gate = EVOLVE_LEVELS[CLASSES[pl.cls].tier];
  if (gate === undefined || pl.level < gate) pl.evo = null;
  else if (!pl.evo || pl.evo.some((id) => CLASSES[id].from !== pl.cls)) {
    pl.evo = evolutionsOf(pl.cls).map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, id]) => id);
  }
  pl.meDirty = true;
}

function lineage(cls) {
  const line = [cls];
  while (CLASSES[line[0]].from) line.unshift(CLASSES[line[0]].from);
  return line;
}

function refreshMaxHp(pl) {
  const before = pl.maxHp;
  pl.maxHp = Math.round(maxHpAt(pl.stats, pl.level) * (1 + ASCEND.starHp * pl.stars) * (isGiant(pl) ? EVENTS.giant.hp : 1));
  if (!pl.dead) pl.hp = Math.min(pl.maxHp, pl.hp + Math.max(0, pl.maxHp - before));
}

function refreshStats(pl) {
  pl.stats = deriveStats(pl.cls, pl.cards);
  if (isGiant(pl)) {
    pl.stats.damage *= EVENTS.giant.damage;
    pl.stats.stompBoost *= EVENTS.giant.damage;
  }
  refreshMaxHp(pl);
  if (pl.drones.length !== pl.stats.drones) {
    pl.drones = Array.from({ length: pl.stats.drones }, (_, i) => ((i + 1) * ABILITY.drone.every) / pl.stats.drones);
  }
  pl.meDirty = true;
  rosterDirty = true;
}

function evolve(pl, cls) {
  pl.cls = cls;
  bump(tally.chosen, cls);
  const banned = (id) => CLASSES[cls].bans?.includes(id), kept = pl.cards.filter((id) => !banned(id));
  pl.pending.push(...Array(pl.cards.length - kept.length).fill(true));
  pl.cards = kept;
  if (pl.offer) pl.offer = pl.offer.map((id) => (banned(id) ? drawCard(pl, pl.offer, RARITY_WEIGHTS) : id));
  refreshStats(pl);
  openOffer(pl);
  refreshEvo(pl);
  broadcastRoster();
}

function gainXp(pl, base, kind, name) {
  if (pl.dead || pl.frozen) return;
  const n = Math.round(kind === 'kill' || kind === 'assist' ? base : base * XP_SCALE * pl.stats.xpGain * (eclipsed() ? EVENTS.eclipse.xp : 1));
  if (n <= 0) return;
  if (pl.bot) pl.bot.rew += REWARD.xp * Math.min(REWARD.xpCap, n / xpNeed(pl.level));
  pl.score += Math.round(n * reignBoost(pl));
  bump(tally.xp, pl.cls, n);
  if (pl.conn) send(pl.conn, { t: 'xp', n, k: kind, name });
  pl.meDirty = true;
  rosterDirty = true;
  if (pl.level >= LEVEL_CAP) return;
  const was = pl.level;
  pl.xp += n;
  while (pl.level < LEVEL_CAP && pl.xp >= xpNeed(pl.level)) {
    pl.xp -= xpNeed(pl.level);
    pl.level++;
    pl.pending.push(false);
  }
  if (pl.level >= LEVEL_CAP) pl.xp = 0;
  if (was < EVOLVE_LEVELS[0] && pl.level >= EVOLVE_LEVELS[0] && !pl.at10) pl.at10 = clock.now();
  if (was < EVOLVE_LEVELS[1] && pl.level >= EVOLVE_LEVELS[1] && !pl.at20) pl.at20 = clock.now();
  if (pl.level === was) return;
  setProgress(pl);
  refreshMaxHp(pl);
  openOffer(pl);
  refreshEvo(pl);
  broadcastRoster();
}

function drawCard(pl, taken, weights) {
  const pools = weights.map(() => []);
  for (const card of CARDS) {
    if (taken.includes(card.id) || CLASSES[pl.cls].bans?.includes(card.id) || pl.cards.filter((id) => id === card.id).length >= card.max) continue;
    pools[card.rarity].push(card.id);
  }
  const open = pools.filter((pool, rarity) => pool.length && weights[rarity] > 0);
  const shares = weights.filter((weight, rarity) => pools[rarity].length && weight > 0);
  let roll = Math.random() * shares.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < open.length; i++) {
    roll -= shares[i];
    if (roll < 0 || i === open.length - 1) return pickOne(open[i]);
  }
  return null;
}

function drawOffer(pl, rare) {
  const offer = [];
  for (let i = 0; i < 3; i++) {
    const id = (rare && drawCard(pl, offer, RARE_ONLY)) || drawCard(pl, offer, RARITY_WEIGHTS);
    if (id) offer.push(id);
  }
  return offer;
}

function openOffer(pl) {
  while (!pl.offer && pl.pending.length) {
    const offer = drawOffer(pl, pl.pending.shift());
    if (offer.length) pl.offer = offer;
  }
  pl.meDirty = true;
}

function takeCard(pl, i) {
  pl.cards.push(pl.offer[i]);
  pl.offer = null;
  refreshStats(pl);
  openOffer(pl);
}

function heal(pl, n) {
  if (pl.dead) return;
  pl.hp = Math.min(pl.maxHp, pl.hp + n);
  pl.hpDirty = true;
}

const regenerating = (pl, now) => !pl.dead && pl.hp < pl.maxHp && now - pl.lastHurt >= pl.stats.regenDelay * 1000;

function regenerate(pl, now, dt) {
  if (regenerating(pl, now)) {
    heal(pl, pl.stats.regenRate * pl.maxHp * dt);
    if (pl.standSpent) {
      pl.standSpent = false;
      pl.meDirty = true;
    }
  }
  if (pl.hp < pl.maxHp && inSprings(pl.p)) heal(pl, PLACES.springs.heal * dt);
}

function underdog(source, victim) {
  const gap = victim.level - source.level;
  if (!(gap > 0 || gap < 0)) return 1;
  return gap > 0 ? Math.min(UNDERDOG.max, 1 + UNDERDOG.perLevel * gap) : Math.max(UNDERDOG.min, 1 + (UNDERDOG.perLevel / 2) * gap);
}

const causeOf = (source) => (players.has(source.id) ? 'a player' : source.name);

function hurtPlayer(pl, damage, source, now, powered) {
  if (pl.dead || untouchable(pl, now)) return 0;
  if (source.stats?.execute && pl.hp < ABILITY.execute.below * pl.maxHp) damage *= 1 + source.stats.execute;
  if (source.stats) passPotato(source, pl, now);
  let dealt = Math.min(pl.hp, damage * pl.stats.fragile * underdog(source, pl) * (1 - Math.min(pl.stats.resist, 0.5)));
  if (dealt >= pl.hp && pl.stats.lastStand > 0 && !pl.standSpent) {
    dealt = Math.max(0, pl.hp - 1);
    pl.standSpent = true;
    pl.meDirty = true;
    pl.protectedUntil = Math.max(pl.protectedUntil, now + ABILITY.lastStand.protect * 1000);
    broadcast({ t: 'stand', id: pl.id });
  }
  pl.hp -= dealt;
  bump(tally.harm, causeOf(source), dealt / pl.maxHp);
  if (dealt > 0) pl.flow = 0;
  if (source.stats && source !== pl) source.dealt += dealt;
  pl.lastHurt = now;
  if (pl.bot) pl.bot.rew -= (REWARD.taken * dealt) / pl.maxHp;
  const hitter = source.id > 0 && source.id !== pl.id ? players.get(source.id) : null;
  if (hitter?.bot) hitter.bot.rew += (REWARD.dealt * fairGame(hitter, pl, now) * dealt) / pl.maxHp;
  while (pl.hits.length && now - pl.hits[0].at > ASSIST_MS) pl.hits.shift();
  pl.hits.push({ by: source.id, n: dealt, at: now });
  if (isGiant(pl) && source.id > 0 && source.id !== pl.id) timed.hits.set(source.id, (timed.hits.get(source.id) || 0) + dealt);
  broadcast({ t: 'hurt', id: pl.id, by: source.id, hp: Math.ceil(pl.hp), n: Math.round(dealt), c: powered ? 1 : undefined });
  if (pl.hp <= 0) kill(pl, source, now);
  else pl.hpDirty = true;
  return dealt;
}

function kill(victim, source, now) {
  victim.dead = true;
  const fell = victim.level, slayer = source.id !== victim.id ? players.get(source.id) : null;
  if (slayer?.bot) {
    slayer.bot.rew += REWARD.ko * fairGame(slayer, victim, now);
    slayer.bot.kos++;
  }
  bump(tally.deaths, victim.cls);
  bump(tally.causes, causeOf(source));
  if (players.has(source.id)) bump(tally.kills, players.get(source.id).cls);
  if (players.has(source.id) && source.id !== victim.id) players.get(source.id).kos++;
  const marked = timed !== null && timed.k === 'bounty' && timed.target === victim.id;
  const pot = bounty(victim.score, (reign.id === victim.id ? 1.5 : 1) * (marked ? EVENTS.bounty.multiplier : 1));
  const shares = new Map();
  let total = 0;
  for (const { by, n, at } of victim.hits) {
    if (by <= 0 || by === victim.id || now - at > ASSIST_MS) continue;
    shares.set(by, (shares.get(by) || 0) + n);
    total += n;
  }
  for (const [id, n] of shares) {
    const hitter = players.get(id);
    if (hitter) gainXp(hitter, (pot * n) / total, id === source.id ? 'kill' : 'assist', victim.name);
  }
  if (marked) Object.assign(timed, { target: 0, left: 0 });
  if (hotHands(victim)) Object.assign(timed, { target: 0, left: 0 });
  victim.score = Math.floor(victim.score * DEATH_SCORE_KEEP);
  if (victim.id === reign.id) endReign();
  if (isGiant(victim)) fellGiant(victim, source);
  victim.respawnAt = now + RESPAWN_MS;
  victim.mv = 0;
  victim.y = 0;
  victim.hits = [];
  const evolved = CLASSES[victim.cls].tier > 0 ? lineage(victim.cls)[1] : null;
  victim.level = Math.min(victim.level, Math.max(1, Math.floor(victim.level * DEATH_LEVEL_KEEP) + victim.stats.keep));
  victim.xp = 0;
  victim.cls = classForLevel(victim.cls, victim.level);
  if (evolved && CLASSES[victim.cls].tier < 2) {
    victim.level = Math.max(victim.level, EVOLVE_LEVELS[0]);
    victim.cls = CLASSES[evolved].from;
    victim.evo = [evolved, ...evolutionsOf(victim.cls).filter((id) => id !== evolved).sort(() => Math.random() - 0.5).slice(0, 2)];
  }
  victim.cards = victim.cards.slice(0, victim.level - 1);
  victim.offer = null;
  victim.pending = Array(Math.max(0, victim.level - 1 - victim.cards.length)).fill(false);
  refreshStats(victim);
  setProgress(victim);
  refreshEvo(victim);
  openOffer(victim);
  if (victim.bot) {
    victim.bot.rew -= REWARD.death + REWARD.deathLevel * (fell - victim.level);
    victim.bot.deaths++;
    botClose(victim, 1);
  }
  broadcast({ t: 'dead', id: victim.id, by: source.id, byName: source.name, cards: slayer?.cards });
  broadcastRoster();
}

function respawn(pl, now) {
  place(pl, now);
  pl.meDirty = true;
  rosterDirty = true;
  broadcast({ t: 'spawn', id: pl.id, p: pl.p.map(r4) });
}

function stomp(pl, now) {
  if (pl.piloting) return;
  if (isGiant(pl)) broadcast({ t: 'thud', p: pl.p.map(r4) });
  const power = pl.stats.stomp * pl.stats.stompBoost;
  if (power <= 0 || now - pl.lastStomp < STOMP_GAP_MS) return;
  pl.lastStomp = now;
  broadcast({ t: 'stomp', id: pl.id, p: pl.p.map(r4), r: STOMP_RADIUS });
  const at = (gap) => power * (1 - STOMP_FALLOFF * Math.min(1, gap / STOMP_RADIUS));
  for (const critter of critters.values()) {
    const gap = dist(pl.p, critter.p);
    if (critter.owner !== pl.id && gap <= STOMP_RADIUS) hurtCritter(critter, at(gap), pl);
  }
  for (const other of players.values()) {
    const gap = dist(pl.p, other.p);
    if (other === pl || other.dead || gap > STOMP_RADIUS || other.y > STOMP_HOP) continue;
    hurtPlayer(other, at(gap) * (shielded(other, now) ? STOMP_GUARD : 1), pl, now);
  }
  for (const node of nodes) {
    if (node.hp > 0 && dist(pl.p, node.p) <= STOMP_RADIUS + node.def.radius) hurtNode(node, power, pl, now);
  }
}

function nearestFoe(owner, p, range, now) {
  let best = null, bestGap = range;
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || untouchable(pl, now)) continue;
    const gap = dist(p, pl.p);
    if (gap < bestGap) {
      best = pl;
      bestGap = gap;
    }
  }
  for (const critter of critters.values()) {
    if (critter.owner === owner.id) continue;
    const gap = dist(p, critter.p);
    if (gap < bestGap) {
      best = critter;
      bestGap = gap;
    }
  }
  if (moonFoe(owner.id) && dist(p, boss.p) < bestGap) best = boss;
  return best;
}

function nearestNode(p, range) {
  let best = null, bestGap = range;
  for (const node of nodes) {
    if (node.hp <= 0 || node.def.blast) continue;
    const gap = dist(p, node.p);
    if (gap < bestGap) {
      best = node;
      bestGap = gap;
    }
  }
  return best;
}

function droneTick(pl, now, dt) {
  if (pl.piloting || inSprings(pl.p) || swimming(pl)) return;
  const cfg = ABILITY.drone;
  for (let i = 0; i < pl.drones.length; i++) {
    pl.drones[i] -= dt;
    if (pl.drones[i] > 0) continue;
    pl.drones[i] += cfg.every;
    const mark = nearestFoe(pl, pl.p, cfg.range, now) ?? nearestNode(pl.p, cfg.range);
    const aim = mark && tangent(pl.p, mark.p);
    if (!aim || shots.size >= MAX_SHOTS) continue;
    const shot = launch(pl.p, aim, SHOT_LEAD, {
      owner: pl.id, sp: cfg.speed, rg: cfg.range + 4, r: cfg.radius, t0: now,
      kind: SHOT_KIND.ember, flags: 0, damage: cfg.damage * (1 + cfg.perLevel * (pl.level - 1)), pierce: 0, splash: 0,
    });
    broadcast({ t: 'sh', s: [shotView(shot)] });
  }
}

function trimOwned(pl, type, max) {
  const owned = [...critters.values()].filter((c) => c.owner === pl.id && (type === 'turret') === (c.type === 'turret'));
  for (let i = 0; i < owned.length - max; i++) removeCritter(owned[i], 0);
}

function act(pl, now, at) {
  const { stats } = pl;
  if (pl.piloting === 'moon') return moonStorm(pl, now);
  if (pl.piloting === 'ship') return shipRing(pl, now);
  if (pl.dead || pl.piloting || inSprings(pl.p) || (swimming(pl) && !stats.grapple) || now < pl.actAt) return;
  let cd = 0;
  if (stats.dash > 0) {
    pl.dashUntil = now + ABILITY.dash.time * 1000;
    pl.dashing = true;
    cd = ABILITY.dash.cooldown;
  } else if (stats.stasis > 0) {
    pl.stasisUntil = now + ABILITY.stasis.seconds * 1000;
    pl.shieldUntil = now + stats.reflect * 1000;
    cd = ABILITY.stasis.cooldown;
  } else if (stats.reflect > 0) {
    pl.shieldUntil = now + stats.reflect * 1000;
    cd = ABILITY.reflect.cooldown;
  } else if (stats.grapple > 0) {
    const to = Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) && unit(at);
    if (!to || dist(pl.p, to) > ABILITY.grapple.range + GRAPPLE_SLACK || heightAt(to) < SWIM.depth + sea) return;
    const until = now + ABILITY.grapple.time * 1000;
    pl.zip = { from: pl.p, to, at: now, until };
    pl.air = null;
    if (pl.diveUntil) surface(pl, now, false);
    broadcast({ t: 'zip', id: pl.id, to: to.map(r4), ms: ABILITY.grapple.time * 1000 });
    cd = ABILITY.grapple.cooldown;
  } else if (stats.turrets > 0) {
    spawnCritter('turret', pl.p.slice(), { owner: pl.id, life: ABILITY.turret.life });
    trimOwned(pl, 'turret', stats.turrets);
    cd = ABILITY.turret.cooldown;
  } else {
    return;
  }
  pl.actAt = now + cd * 1000;
  if (pl.conn) send(pl.conn, { t: 'act', cd });
}

function warp(pl, now) {
  if (pl.dead || pl.piloting || now < pl.warpAt) return;
  const i = lm.holes.findIndex((hole) => dist(pl.p, hole) <= HOLE_REACH);
  if (i < 0) return;
  const exit = lm.holes[1 - i], dir = tangent(exit, pl.f);
  if (!dir) return;
  pl.warpAt = now + PLACES.hole.cooldown * 1000;
  relocate(pl, advance(exit, dir, HOLE_EXIT / R), now);
  pl.f = tangent(pl.p, dir);
  pl.protectedUntil = Math.max(pl.protectedUntil, now + (WARP.pop + arcLeft(pl.air, now + WARP.pop * 1000) + PLACES.hole.safe) * 1000);
  broadcast({ t: 'warp', id: pl.id, p: pl.p.map(r4) });
}

function hurtNode(node, damage, owner, now) {
  node.hp = Math.max(0, node.hp - damage);
  node.hurtAt = now;
  mending.add(node);
  broadcast({ t: 'n', id: node.id, hp: Math.ceil(node.hp), by: owner.id });
  if (node.hp > 0) return;
  node.respawnAt = regrowAt(node, now);
  gainXp(owner, node.def.xp * (node.lucky ? LUCKY.xp : 1), 'node');
  node.lucky = false;
  if (node.def.blast) detonate(node, owner, now);
}

function mendNodes(now, dt) {
  for (const node of mending) {
    if (node.hp <= 0 || node.hp >= node.def.hp) mending.delete(node);
    else if (now - node.hurtAt >= MEND.delay * 1000) node.hp = Math.min(node.def.hp, node.hp + MEND.rate * node.def.hp * dt);
  }
}

function detonate(pod, owner, now) {
  const { radius, damage, chain } = pod.def.blast;
  broadcast({ t: 'boom', id: pod.id, p: pod.p.map(r4), r: radius });
  for (const node of nodes) {
    if (node.hp <= 0 || dist(pod.p, node.p) > radius) continue;
    if (!node.def.blast) {
      hurtNode(node, damage, owner, now);
    } else if (!node.fuse) {
      node.fuse = { by: owner.id, at: now + chain };
      fuses.add(node);
    }
  }
  for (const critter of critters.values()) {
    if (critter.owner !== owner.id && dist(pod.p, critter.p) <= radius) hurtCritter(critter, damage, owner);
  }
  if (moonFoe(owner.id) && dist(pod.p, boss.p) <= radius + EVENTS.moon.radius) hurtBoss(damage, owner, now);
  for (const pl of players.values()) {
    if (pl === owner || pl.y >= SHELL_CEILING || dist(pod.p, pl.p) > radius) continue;
    hurtPlayer(pl, damage, owner, now);
  }
}

function burnFuses(now) {
  for (const node of fuses) {
    if (now < node.fuse.at) continue;
    const owner = players.get(node.fuse.by);
    fuses.delete(node);
    node.fuse = null;
    if (owner && node.hp > 0) hurtNode(node, node.hp, owner, now);
  }
}

function respawnNodes(now) {
  for (const node of nodes) {
    if (node.hp > 0 || now < node.respawnAt) continue;
    node.hp = node.def.hp;
    node.lucky = rushing() ? !PLAIN_NODES.has(node.type) : rollLucky(node);
    broadcast({ t: 'n', id: node.id, hp: node.hp, by: 0, l: node.lucky ? 1 : undefined });
  }
}

function addShot(spec) {
  const shot = {
    lift: 0, h0: 0, split: false, blast: 0, slow: 1, fanned: false, bounced: false, ...spec, id: nextShotId++, p0: spec.p0.map(r5), d: spec.d.map(r5),
    damage0: spec.damage, dist: 0, reach: 0, from: [0, 0, 0], to: [0, 0, 0], seen: null, done: false,
  };
  shot.u0 = unit(shot.p0);
  shot.u1 = tangent(shot.u0, shot.d);
  shots.set(shot.id, shot);
  return shot;
}

function launch(origin, dir, lead, spec) {
  return addShot({ ...spec, p0: advance(origin, dir, lead / R), d: carry(origin, dir, lead / R) });
}

function shipRing(pl, now) {
  const cfg = EVENTS.ship;
  if (now < pl.actAt) return;
  pl.actAt = now + cfg.ring.cooldown * 1000;
  const made = [];
  for (let i = 0; i < cfg.ring.count && shots.size < MAX_SHOTS; i++) {
    made.push(addShot({
      owner: pl.id, p0: pl.p, d: rotate(pl.p, pl.f, (2 * Math.PI * i) / cfg.ring.count), sp: r2(cfg.ring.range / cfg.strikeDelay), rg: cfg.ring.range,
      r: r3(pl.stats.shotRadius), t0: now, kind: SHOT_KIND.shell, flags: 1, damage: cfg.strikeDamage, pierce: 0, splash: cfg.strikeSplash,
    }));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
  if (pl.conn) send(pl.conn, { t: 'act', cd: cfg.ring.cooldown });
}

function strikeFromOrbit(pl, aim, now) {
  const cfg = EVENTS.ship;
  if (now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / cfg.strikeRate;
  const shot = addShot({
    owner: pl.id, p0: pl.p, d: aim, sp: r2(cfg.strikeRange / cfg.strikeDelay), rg: cfg.strikeRange, r: r3(pl.stats.shotRadius),
    t0: now, kind: SHOT_KIND.shell, flags: 1, damage: cfg.strikeDamage, pierce: 0, splash: cfg.strikeSplash,
  });
  broadcast({ t: 'sh', s: [shotView(shot)] });
}

function fire(pl, aim, e, now, c, spin) {
  const { stats } = pl;
  if (pl.dead || shots.size >= MAX_SHOTS) return;
  if (pl.piloting === 'moon') return moonVolley(pl, aim, now);
  if (pl.piloting) return strikeFromOrbit(pl, aim, now);
  const flat = Math.cos(e), held = stats.charge > 0 ? c : 0;
  if (inSprings(pl.p) || swimming(pl) || now < pl.fireAt - FIRE_SLACK_MS + held * ABILITY.charge.time * 1000) return;
  if (pl.air && Math.min(pl.y, arcY(pl.air, now + FIRE_CEILING_S * 1000)) >= FIRE_CEILING) return;
  if (stats.ramp > 0) {
    const idle = now - pl.firedAt;
    if (!spin || idle > RAMP_RESET_MS) pl.heat = 0;
    else if (idle < RAMP_HOLD_MS) pl.heat = Math.min(1, pl.heat + idle / 1000 / ABILITY.ramp.time);
  }
  const rate = stats.fireRate * (stats.ramp > 0 ? 1 + (stats.ramp - 1) * pl.heat : 1);
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / rate;
  pl.firedAt = now;
  pl.volleys++;
  const charged = stats.overcharge > 0 && pl.volleys % stats.overcharge === 0;
  const count = stats.ring > 0 ? stats.ring : 1;
  const spec = {
    h0: r2(Math.max(0, pl.y)), split: stats.split > 0 && stats.lob === 0, blast: stats.lob > 0 ? 0 : stats.blast,
    owner: pl.id, sp: r2(stats.shotSpeed * (stats.lob > 0 ? ABILITY.lob.speed : flat) * (1 + ABILITY.charge.speed * held)), rg: r2(shotRange(stats) * flat),
    lift: stats.lob > 0 ? 0 : r4(Math.tan(e)),
    r: r3(stats.shotRadius * (1 + ABILITY.charge.size * held)), t0: now, pierce: stats.pierce, splash: stats.lob > 0 ? stats.splash : 0,
    kind: stats.lob > 0 ? SHOT_KIND.shell : stats.boulder > 0 ? SHOT_KIND.boulder : SHOT_KIND.normal,
  };
  const made = [];
  const shoot = (origin, dir) => {
    const lucky = Math.random() < stats.crit;
    made.push(launch(origin, dir, SHOT_LEAD, {
      ...spec, flags: charged || lucky || held >= 0.5 ? 1 : 0,
      damage: stats.damage * (charged ? ABILITY.overcharge.scale : 1) * (lucky ? CRIT_SCALE : 1) * (1 + ABILITY.charge.damage * held),
    }));
  };
  for (let i = 0; i < count; i++) {
    const dir = i === 0 ? aim : rotate(pl.p, aim, (i * 2 * Math.PI) / count);
    const side = cross(pl.p, dir);
    for (let b = 0; b < stats.barrels; b++) {
      const origin = advance(pl.p, side, ((b - (stats.barrels - 1) / 2) * ABILITY.barrels.gap) / R);
      shoot(origin, rotate(origin, tangent(origin, dir), spreadOf(pl.id, pl.volleys, made.length) * stats.spread));
    }
  }
  if (stats.rear > 0) shoot(pl.p, flip(aim));
  broadcast({ t: 'sh', s: made.map(shotView), n: pl.fireN, v: pl.volleys });
}

function endShot(shot, travelled, hit, by) {
  shot.done = true;
  shots.delete(shot.id);
  broadcast({ t: 'sx', id: shot.id, dist: r2(travelled), hit, by: by?.id, left: by && r2(by.damage) });
}

function burst(shot, target, origin, travelled, toward) {
  const { count, damage, range, angle } = ABILITY.split;
  const heading = (toward && tangent(origin, toward.p)) || tangent(origin, carry(shot.p0, shot.d, travelled / R));
  const made = [];
  for (let i = 0; i < count; i++) {
    const child = addShot({
      owner: shot.owner, p0: origin, d: rotate(origin, heading, count > 1 ? angle * ((2 * i) / (count - 1) - 1) : 0),
      sp: shot.sp, slow: shot.slow, rg: range, r: shot.r, t0: timeAt(shot, travelled),
      kind: SHOT_KIND.normal, flags: 0, damage: shot.damage * damage, pierce: shot.pierce, splash: 0, blast: shot.blast,
    });
    child.seen = [target];
    made.push(child);
  }
  const skip = players.get(target.id) === target ? ['p', target.id] : critters.get(target.id) === target ? ['c', target.id] : nodes[target.id] === target ? ['n', target.id] : undefined;
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id, skip });
}

function shove(target, push, n) {
  const dir = tangent(target.p, push);
  if (!dir || (target.def && target.def.speed === 0)) return;
  if (target.conn) {
    target.stride += n;
    return send(target.conn, { t: 'push', d: dir.map(r4), n });
  }
  const to = advance(target.p, dir, n / R);
  if (!onLand(to)) return;
  target.p = to;
  if (target.def) crittersMoved = true;
  if (target.was) target.was = to;
}

function scorch(owner, target, dealt) {
  if (target.hp <= 0 || dealt <= 0) return;
  const each = (dealt * ABILITY.drone.burn) / ABILITY.burn.ticks;
  if (!target.burn || target.burn.each * target.burn.left < each * ABILITY.burn.ticks) {
    target.burn = { by: owner.id, each, left: ABILITY.burn.ticks, in: ABILITY.burn.seconds / ABILITY.burn.ticks };
  }
}

function afflict(owner, target, dealt, push, now) {
  const { burn, slow, knock } = owner.stats;
  if (target.hp <= 0 || dealt <= 0) return;
  if (burn > 0) {
    const each = (dealt * burn) / ABILITY.burn.ticks;
    if (!target.burn || target.burn.each * target.burn.left < each * ABILITY.burn.ticks) {
      target.burn = { by: owner.id, each, left: ABILITY.burn.ticks, in: ABILITY.burn.seconds / ABILITY.burn.ticks };
    }
  }
  if (slow > 0) {
    target.slows.frost = Math.max(target.slows.frost, now + slow * 1000);
    if (target.conn) send(target.conn, { t: 'slow', k: 'frost', ms: target.slows.frost - now });
  }
  if (knock > 0) shove(target, push, knock);
}

function smoulder(target, dt, hurt) {
  const fire = target.burn;
  fire.in -= dt;
  if (fire.in > 0) return;
  fire.in += ABILITY.burn.seconds / ABILITY.burn.ticks;
  if (--fire.left <= 0) target.burn = null;
  const owner = players.get(fire.by);
  if (owner) hurt(owner, fire.each);
}

const slowed = (target, now) => slowPace(target.slows, now);

function bounceShell(shot, pl, owner) {
  const back = tangent(pl.p, owner.p) ?? randomTangent(pl.p), split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: pl.p, sp: shot.sp / shot.slow, rg: r2(Math.min(shot.rg, Math.max(SHELL_BOUNCE_MIN, dist(pl.p, owner.p)))), r: shot.r, t0: timeAt(shot, shot.rg), flags: shot.flags, pierce: 0,
    splash: shot.splash, kind: SHOT_KIND.shell, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1), fanned: shot.fanned || split,
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => launch(pl.p, turn === 0 ? back : rotate(pl.p, back, turn), SHOT_LEAD, spec));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function deflect(shot, pl, pos, travelled) {
  endShot(shot, travelled, 1);
  const origin = unit(pos), back = tangent(origin, flip(carry(shot.p0, shot.d, travelled / R)));
  const split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: origin, sp: shot.sp, slow: shot.slow, rg: shot.rg, r: shot.r, t0: timeAt(shot, travelled), flags: shot.flags, pierce: 0, splash: 0, blast: shot.blast, fanned: shot.fanned || split, bounced: true,
    kind: shot.kind === SHOT_KIND.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1),
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => addShot({ ...spec, d: turn === 0 ? back : rotate(origin, back, turn) }));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function strike(shot, target, pos, travelled, owner, now) {
  const chains = shot.kind === SHOT_KIND.normal && owner.stats?.chain > 0;
  const impact = shot.split || shot.blast > 0 || chains ? unit(pos) : null;
  if (shot.split) {
    shot.split = false;
    burst(shot, target, impact, travelled, chains ? sparkTarget(impact, owner, [target, ...(shot.seen ?? [])], now) : null);
  }
  if (shot.blast > 0) {
    broadcast({ t: 'popcorn', p: impact.map(r4), r: shot.blast });
    blast(impact, shot.blast, shot.damage * ABILITY.blast.damage, owner, now, 0, target);
  }
  if (shot.pierce === 0) {
    endShot(shot, travelled, 1);
    if (chains) spark(shot, target, impact, owner, now);
    return true;
  }
  shot.pierce--;
  (shot.seen ??= []).push(target);
  broadcast({ t: 'sp', id: shot.id, dist: r2(travelled) });
  return false;
}

function sparkTarget(from, owner, skip, now) {
  let best = null, bestGap = ABILITY.chain.range;
  const consider = (target, radius) => {
    const gap = dist(from, target.p) - radius;
    if (gap < bestGap && !skip.includes(target)) {
      best = target;
      bestGap = gap;
    }
  };
  for (const critter of critters.values()) if (critter.owner !== owner.id) consider(critter, critter.def.radius);
  for (const pl of players.values()) if (pl !== owner && !pl.dead && pl.y <= AIR_DODGE && !untouchable(pl, now) && !shielded(pl, now)) consider(pl, pl.radius);
  if (moonFoe(owner.id)) consider(boss, EVENTS.moon.radius);
  return best;
}

function spark(shot, hit, pos, owner, now) {
  const seen = [hit, ...(shot.seen ?? [])], points = [pos], damage = shot.damage * ABILITY.chain.damage;
  for (let n = 0, from = pos; n < owner.stats.chain; n++) {
    const target = sparkTarget(from, owner, seen, now);
    if (!target) break;
    seen.push(target);
    points.push(target.p);
    const dealt = target === boss ? hurtBoss(damage, owner, now) : target.def ? hurtCritter(target, damage, owner) : hurtPlayer(target, damage, owner, now);
    leech(owner, dealt);
    if (target !== boss) afflict(owner, target, dealt, tangent(from, target.p) ?? target.p, now);
    from = target.p;
  }
  if (points.length > 1) broadcast({ t: 'zap', p: points.map((p) => p.map(r4)), by: owner.id });
}

const leapShare = (critter, now) => (critter.smash?.up ? (now - critter.smash.at) / (critter.smash.until - critter.smash.at) : 0);
const unseen = (shot, target) => shot.seen === null || !shot.seen.includes(target);

function leech(owner, dealt) {
  if (owner.stats.lifesteal > 0) heal(owner, dealt * owner.stats.lifesteal);
}

function firstTouch(shot, from, to, center, reach, bottom, top) {
  const a = dot(shot.u0, center), b = dot(shot.u1, center), k = 1 - (reach / R) ** 2 / 2;
  if (k > 0 && a * a + b * b < k * k * 0.9999) return -1;
  const c = Math.hypot(a, b);
  if (c <= k) return -1;
  const mid = Math.atan2(b, a) * R, half = Math.acos(k / c) * R, fits = (d) => overlaps(altitudeOf(shot, d), shot.r, bottom, top);
  for (const lap of [0, 2 * Math.PI * R]) {
    const enter = Math.max(from, mid - half + lap), leave = Math.min(to, mid + half + lap);
    if (enter > leave) continue;
    if (fits(enter)) return enter;
    if (!fits(leave)) continue;
    let lo = enter, hi = leave;
    while (hi - lo > 1e-3) {
      const d = (lo + hi) / 2;
      if (fits(d)) hi = d;
      else lo = d;
    }
    return hi;
  }
  return -1;
}

function firstHit(shot, owner, from, to, now) {
  let hit = null;
  const consider = (d, target, kind) => {
    if (d >= 0 && (!hit || d < hit.d)) hit = { d, target, kind };
  };
  const mid = shotPosition(shot.p0, shot.d, (from + to) / 2, [0, 0, 0]), pad = shot.r + (to - from) / 2;
  if (shot.owner > 0 || shot.kind === SHOT_KIND.critter) {
    if (pad > nodeReach) {
      nodeReach = pad + 0.1;
      nodeGrid = buildNodeGrid(nodeReach);
    }
    for (const node of nodeGrid[cellOf(mid)]) {
      if (node.hp > 0 && unseen(shot, node)) consider(firstTouch(shot, from, to, node.p, shot.r + node.def.radius, 0, node.top), node, 'node');
    }
  }
  if (shot.owner > 0) {
    if (pad > critterReach) {
      critterReach = pad + 0.1;
      crittersMoved = true;
    }
    if (crittersMoved) gridCritters();
    for (const critter of critterGrid[cellOf(mid, CRITTER_N)]) {
      if (critters.get(critter.id) !== critter || critter.owner === shot.owner || !unseen(shot, critter)) continue;
      const base = critterBase(critter.def, leapShare(critter, now));
      consider(firstTouch(shot, from, to, critter.p, shot.r + critter.def.radius, base, base + critter.def.height), critter, 'critter');
    }
    if (moonFoe(shot.owner) && unseen(shot, boss)) {
      consider(firstTouch(shot, from, to, boss.p, shot.r + EVENTS.moon.radius, 0, 2 * EVENTS.moon.radius + 3), boss, 'boss');
    }
  }
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || untouchable(pl, now) || pl.y > AIR_DODGE || !unseen(shot, pl)) continue;
    consider(firstTouch(shot, from, to, pl.p, shot.r + pl.radius, pl.y, pl.y + pl.tall), pl, 'player');
  }
  return hit;
}

function impact(shot, owner, { d, target, kind }, now) {
  const pos = shotPosition(shot.p0, shot.d, d, [0, 0, 0]);
  if (kind === 'node') {
    if (shot.owner > 0) hurtNode(target, shot.damage, owner, now);
  } else if (kind === 'boss') leech(owner, hurtBoss(shot.damage, owner, now));
  else if (kind === 'player' && shielded(target, now) && !shot.bounced) {
    deflect(shot, target, pos, d);
    return true;
  } else {
    const dealt = kind === 'critter' ? hurtCritter(target, shot.damage, owner) : hurtPlayer(target, shot.damage, owner, now, shot.flags);
    if (shot.kind === SHOT_KIND.ember) scorch(owner, target, dealt);
    else if (shot.owner > 0) {
      leech(owner, dealt);
      afflict(owner, target, dealt, carry(shot.p0, shot.d, d / R), now);
    }
  }
  return strike(shot, target, pos, d, owner, now);
}

function collide(shot, owner, from, to, now) {
  for (let hit = firstHit(shot, owner, from, to, now); hit; hit = firstHit(shot, owner, hit.d, to, now)) {
    if (impact(shot, owner, hit, now)) return;
  }
}

function blast(pos, reach, damage, owner, now, powered, spared, top = SHELL_CEILING) {
  for (const node of nodes) {
    if (node !== spared && node.hp > 0 && dist(pos, node.p) < reach + node.def.radius) hurtNode(node, damage, owner, now);
  }
  for (const critter of critters.values()) {
    if (critter === spared || critter.owner === owner.id) continue;
    if (dist(pos, critter.p) < reach + critter.def.radius) leech(owner, hurtCritter(critter, damage, owner));
  }
  if (boss !== spared && moonFoe(owner.id) && dist(pos, boss.p) < reach + EVENTS.moon.radius) {
    leech(owner, hurtBoss(damage, owner, now));
  }
  for (const pl of players.values()) {
    if (pl === owner || pl === spared || pl.dead || pl.y >= top) continue;
    if (dist(pos, pl.p) < reach + pl.radius) leech(owner, hurtPlayer(pl, damage, owner, now, powered));
  }
}

const reachOf = (shot, now) => Math.min(shot.rg, (shot.sp * (now - shot.t0)) / 1000);
const timeAt = (shot, travelled) => Math.round(shot.t0 + (travelled / shot.sp) * 1000);
const scratch = [0, 0, 0];

function clash(a, b) {
  const ux = a.from[0] - b.from[0], uy = a.from[1] - b.from[1], uz = a.from[2] - b.from[2];
  const vx = a.to[0] - a.from[0] - b.to[0] + b.from[0], vy = a.to[1] - a.from[1] - b.to[1] + b.from[1], vz = a.to[2] - a.from[2] - b.to[2] + b.from[2];
  const vv = vx * vx + vy * vy + vz * vz;
  const t = vv > 0 ? Math.min(1, Math.max(0, -(ux * vx + uy * vy + uz * vz) / vv)) : 0;
  const cx = ux + vx * t, cy = uy + vy * t, cz = uz + vz * t, reach = (a.r + b.r) / R;
  if (cx * cx + cy * cy + cz * cz > reach * reach) return;
  const da = a.dist + (a.reach - a.dist) * t, db = b.dist + (b.reach - b.dist) * t;
  if (Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) > a.r + b.r) return;
  const settled = settleClash(a, b, da, db);
  if (!settled) return;
  const [lost, dl, won, dw, spent] = settled;
  endShot(lost, dl, 2, won);
  if (spent) endShot(won, dw, 2);
}

const clashCells = new Array(CLASH_CELLS ** 3).fill(null);

function cancelShots(now) {
  const filled = [];
  for (const shot of shots.values()) {
    if (shot.splash > 0) continue;
    shot.reach = reachOf(shot, now);
    shotPosition(shot.p0, shot.d, shot.dist, shot.from);
    shotPosition(shot.p0, shot.d, shot.reach, shot.to);
    shot.cx = clashIndex((shot.from[0] + shot.to[0]) / 2);
    shot.cy = clashIndex((shot.from[1] + shot.to[1]) / 2);
    shot.cz = clashIndex((shot.from[2] + shot.to[2]) / 2);
    const key = clashKey(shot.cx, shot.cy, shot.cz);
    if (!clashCells[key]) {
      clashCells[key] = [];
      filled.push(key);
    }
    clashCells[key].push(shot);
  }
  for (const key of filled) {
    for (const shot of clashCells[key]) {
      for (let x = Math.max(0, shot.cx - 1); x <= Math.min(CLASH_CELLS - 1, shot.cx + 1); x++) {
        for (let y = Math.max(0, shot.cy - 1); y <= Math.min(CLASH_CELLS - 1, shot.cy + 1); y++) {
          for (let z = Math.max(0, shot.cz - 1); z <= Math.min(CLASH_CELLS - 1, shot.cz + 1); z++) {
            const near = clashCells[clashKey(x, y, z)];
            if (!near) continue;
            for (const other of near) {
              if (shot.done) break;
              if (other.id > shot.id && other.owner !== shot.owner && !other.done) clash(shot, other);
            }
          }
        }
      }
    }
  }
  for (const key of filled) clashCells[key] = null;
}

let bubbles = [];

function retime(shot, now, slow) {
  const reach = reachOf(shot, now);
  shot.sp = (shot.sp / shot.slow) * slow;
  shot.slow = slow;
  shot.t0 = now - (reach / shot.sp) * 1000;
  broadcast({ t: 'sw', id: shot.id, at: now, sp: r3(shot.sp) });
}

const bubbleAt = (p, self) => bubbles.find((pl) => pl.id !== self && dist(pl.p, p) <= pl.stats.stasis);

function stasisTick(now) {
  const was = bubbles.length;
  bubbles = [];
  for (const pl of players.values()) if (!pl.dead && now < pl.stasisUntil) bubbles.push(pl);
  if (!was && !bubbles.length) return;
  const slow = ABILITY.stasis.slow;
  for (const shot of shots.values()) {
    const inside = bubbles.length > 0 && bubbleAt(shotPosition(shot.p0, shot.d, reachOf(shot, now), scratch), shot.owner);
    if ((inside ? slow : 1) !== shot.slow) retime(shot, now, inside ? slow : 1);
  }
  for (const pl of players.values()) {
    const bubble = !pl.dead && bubbleAt(pl.p, pl.id), by = bubble ? bubble.id : 0;
    if (by === pl.chilled) continue;
    pl.chilled = by;
    pl.slows.stasis = bubble ? bubble.stasisUntil : 0;
    if (pl.conn) send(pl.conn, { t: 'slow', k: 'stasis', ms: bubble ? bubble.stasisUntil - now : 0 });
  }
  for (const critter of critters.values()) {
    if (bubbleAt(critter.p, critter.owner)) critter.slows.stasis = now + TICK_MS * 2;
  }
}

function sweepShots(now) {
  crittersMoved = true;
  stasisTick(now);
  cancelShots(now);
  for (const shot of shots.values()) {
    const owner = shot.owner > 0 ? players.get(shot.owner) : shot.source;
    const reach = reachOf(shot, now);
    if (!owner) {
      endShot(shot, reach, 0);
      continue;
    }
    if (shot.splash > 0) {
      if (reach < shot.rg) continue;
      endShot(shot, shot.rg, 1);
      const landing = unit(shotPosition(shot.p0, shot.d, shot.rg, scratch));
      const guard = owner.stats && [...players.values()].find((pl) => pl !== owner && pl.stats.reflect > 0 && shielded(pl, now) && dist(pl.p, landing) <= shot.splash + pl.radius);
      if (guard) {
        bounceShell(shot, guard, owner);
        continue;
      }
      blast(landing, shot.splash, shot.damage, owner, now, shot.flags);
      if (owner.stats?.goo > 0) addZone(landing, ABILITY.goo.radius, now, ABILITY.goo.seconds, { kind: 'goo', owner: owner.id });
      continue;
    }
    let travelled = shot.dist;
    while (travelled < reach && !shot.done) {
      const next = Math.min(reach, travelled + SHOT_STEP);
      collide(shot, owner, travelled, next, now);
      travelled = next;
    }
    shot.dist = reach;
    if (!shot.done && reach >= shot.rg) shots.delete(shot.id);
  }
}

const newWalker = () => ({ side: Math.random() < 0.5 ? 1 : -1, detour: 0, detourLeft: 0 });
const above = (floor) => (pos) => heightAt(pos) >= floor && world.lavaGap(pos[0], pos[1], pos[2]) > 0;
const onLand = above(LAND_MIN);

const NAV_N = Math.ceil((Math.PI * R) / (2 * NAV_STEP));
const NAV_M = 6 * NAV_N * NAV_N;
const navCell = (v) => Math.min(NAV_N - 1, Math.max(0, Math.floor(((2 * Math.atan(v)) / Math.PI + 0.5) * NAV_N)));

function navAt(p) {
  const ax = Math.abs(p[0]), ay = Math.abs(p[1]), az = Math.abs(p[2]);
  const k = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2, m = Math.abs(p[k]);
  return ((2 * k + (p[k] < 0 ? 1 : 0)) * NAV_N + navCell(p[(k + 1) % 3] / m)) * NAV_N + navCell(p[(k + 2) % 3] / m);
}

function navPoint(face, i, j) {
  const k = face >> 1, v = [0, 0, 0], at = (n) => Math.tan(((n + 0.5) / NAV_N - 0.5) * (Math.PI / 2));
  v[k] = face & 1 ? -1 : 1;
  v[(k + 1) % 3] = at(i);
  v[(k + 2) % 3] = at(j);
  return unit(v);
}

const navP = [], navNb = new Int32Array(NAV_M * 8).fill(-1), navQueue = new Int32Array(NAV_M);
for (let f = 0; f < 6; f++) for (let i = 0; i < NAV_N; i++) for (let j = 0; j < NAV_N; j++) navP.push(navPoint(f, i, j));
for (let k = 0; k < NAV_M; k++) {
  const f = Math.floor(k / (NAV_N * NAV_N)), i = Math.floor(k / NAV_N) % NAV_N, j = k % NAV_N;
  let s = 0;
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      if (!di && !dj) continue;
      const ii = i + di, jj = j + dj;
      const nb = ii >= 0 && ii < NAV_N && jj >= 0 && jj < NAV_N ? (f * NAV_N + ii) * NAV_N + jj : navAt(navPoint(f, ii, jj));
      if (nb !== k && !navNb.subarray(k * 8, k * 8 + s).includes(nb)) navNb[k * 8 + s] = nb;
      s++;
    }
  }
}
const navH = Float32Array.from(navP, heightAt), navMid = new Float32Array(NAV_M * 8);
for (let e = 0; e < NAV_M * 8; e++) {
  const a = navP[e >> 3], b = navP[navNb[e]];
  navMid[e] = b ? heightAt(unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]])) : -Infinity;
}

function makeNav(floor) {
  const ok = Uint8Array.from(navH, (h) => h >= floor), link = new Uint8Array(NAV_M);
  for (let e = 0; e < NAV_M * 8; e++) if (navMid[e] >= floor && ok[navNb[e]]) link[e >> 3] |= 1 << (e & 7);
  const part = new Int32Array(NAV_M);
  for (let k = 0, n = 0; k < NAV_M; k++) {
    if (!ok[k] || part[k]) continue;
    part[k] = ++n;
    let tail = 0;
    navQueue[tail++] = k;
    for (let head = 0; head < tail; head++) {
      const u = navQueue[head];
      for (let s = 0; s < 8; s++) {
        const v = navNb[u * 8 + s];
        if ((link[u] >> s) & 1 && !part[v]) {
          part[v] = n;
          navQueue[tail++] = v;
        }
      }
    }
  }
  for (let k = 0; k < NAV_M; k++) for (let s = 0; s < 8 && !part[k]; s++) if ((link[k] >> s) & 1) part[k] = part[navNb[k * 8 + s]];
  return { ok, link, part, fields: new Map() };
}

const LAND_NAV = makeNav(LAND_MIN);

function navField(nav, p, now) {
  const at = navAt(p), got = nav.fields.get(at);
  if (got && now - got.at < NAV_MS) return got.d;
  const d = new Uint16Array(NAV_M);
  let tail = 0;
  const reach = (u) => {
    for (let s = 0; s < 8; s++) {
      const v = navNb[u * 8 + s];
      if ((nav.link[u] >> s) & 1 && !d[v]) {
        d[v] = d[u] + 1;
        navQueue[tail++] = v;
      }
    }
  };
  if (nav.ok[at]) {
    d[at] = 1;
    navQueue[tail++] = at;
  } else {
    reach(at);
  }
  for (let head = 0; head < tail; head++) reach(navQueue[head]);
  for (const [k, field] of nav.fields) if (now - field.at >= NAV_MS) nav.fields.delete(k);
  nav.fields.set(at, { d, at: now });
  return d;
}

function navClear(nav, p, line, gap) {
  for (let s = NAV_STEP, end = Math.min(gap - NAV_STEP, NAV_LOOK); s < end; s += NAV_STEP / 2) {
    if (!nav.ok[navAt(advance(p, line, s / R))]) return false;
  }
  return true;
}

function steer(critter, prey, line, now) {
  const nav = LAND_NAV, start = navAt(critter.p);
  if (navClear(nav, critter.p, line, dist(critter.p, prey.p)) || !nav.part[start] || nav.part[start] !== nav.part[navAt(prey.p)]) return line;
  if (critter.trail?.prey !== prey || now >= critter.trail.until) critter.trail = { prey, until: now + NAV_MS, d: navField(nav, prey.p, now) };
  const { d } = critter.trail;
  let at = start;
  for (let hop = 0; hop < NAV_AHEAD; hop++) {
    let best = -1, low = d[at] || Infinity;
    for (let s = 0; s < 8; s++) {
      const v = navNb[at * 8 + s];
      if ((nav.link[at] >> s) & 1 && d[v] && d[v] < low) {
        best = v;
        low = d[v];
      }
    }
    if (best < 0) break;
    at = best;
  }
  return at === start ? line : tangent(critter.p, navP[at]);
}

function walk(walker, p, dir, angle, dt, allowed) {
  walker.detourLeft -= dt;
  for (let i = 0; i <= DETOURS.length; i++) {
    const turn = i > 0 ? DETOURS[i - 1] * walker.side : walker.detourLeft > 0 ? walker.detour : 0;
    const heading = turn === 0 ? dir : rotate(p, dir, turn);
    const pos = advance(p, heading, angle);
    if (!allowed(pos)) continue;
    if (i > 0) {
      walker.detour = turn;
      walker.detourLeft = DETOUR_S;
      walker.side = Math.sign(turn);
    }
    return { pos, dir: heading };
  }
  return null;
}

function pushOutOfNodes(p, body) {
  for (const node of nodeGrid[cellOf(p)]) {
    const min = node.def.radius + body;
    if (node.hp <= 0 || dist(p, node.p) >= min) continue;
    const away = tangent(node.p, p);
    if (away) p = advance(node.p, away, (min * 1.01) / R);
  }
  return p;
}

function spawnCritter(type, p, extra) {
  const def = CRITTERS[type];
  const critter = {
    id: nextCritterId++, type, ti: CRITTER_KEYS.indexOf(type), def, p, f: randomTangent(p), hp: def.hp,
    owner: 0, minion: false, temp: false, frenzy: false, prey: 0, post: null, anchor: null, life: Infinity,
    walker: newWalker(), trail: null, moving: false, phaseLeft: 0, fuseAt: 0, rush: null, rushAt: 0, smash: null, slamAt: 0, leapAt: 0, jink: 0, touchIn: 0, burn: null, slows: noSlows(), hunt: false,
    vel: [0, 0, 0], was: p,
    shootIn: def.shoot ? Math.random() * def.shoot.every : 0, burstLeft: 0, burstIn: 0,
    ...extra,
  };
  critters.set(critter.id, critter);
  crittersMoved = true;
  return critter;
}

function spawnPack(type, n) {
  const home = farFromPlayers(CRITTER_HOME[type]);
  for (let i = 0; i < n; i++) {
    const p = i === 0 ? home : scatter(home, PACK_SPREAD);
    spawnCritter(type, onLand(p) ? p : home.slice());
  }
}

function populateCritters() {
  for (const [type, def] of Object.entries(CRITTERS)) {
    for (let left = critterCount(def); left > 0;) {
      const n = type === 'blob' ? Math.min(left, Math.round(between(PACK))) : 1;
      spawnPack(type, n);
      left -= n;
    }
  }
  for (const post of posts) manPost(post);
}

function removeCritter(critter, by) {
  critter.hp = 0;
  critters.delete(critter.id);
  slams.delete(critter);
  broadcast({ t: 'cx', id: critter.id, by });
  if (critter.post) {
    critter.post.critter = null;
    critter.post.left = critter.post.wait;
    return;
  }
  if (critter.owner !== 0 || critter.temp) return;
  let have = critterQueue.filter((entry) => entry.type === critter.type).length;
  for (const other of critters.values()) if (other.type === critter.type && other.owner === 0 && !other.temp) have++;
  if (have < critterCount(critter.def)) critterQueue.push({ type: critter.type, left: between(CRITTER_RESPAWN_S) });
}

function hurtCritter(critter, damage, owner) {
  if (owner?.stats?.execute && critter.hp < ABILITY.execute.below * critter.def.hp) damage *= 1 + owner.stats.execute;
  const dealt = Math.min(critter.hp, damage);
  critter.hp -= dealt;
  if (owner?.level < ROOKIE_LEVEL) (critter.foes ??= new Set()).add(owner.id);
  if (critter.hp > 0) return dealt;
  removeCritter(critter, owner.id);
  if (critter.id === goldenId) owner.pending.unshift(true);
  gainXp(owner, critter.def.xp * (critter.minion ? 0.5 : 1), 'critter');
  openOffer(owner);
  if (critter.owner === 0 && owner.stats.raise > 0 && RAISABLE.has(critter.type)) {
    spawnCritter(critter.type, critter.p, { owner: owner.id, minion: true, life: ABILITY.minion.life });
    trimOwned(owner, 'minion', owner.stats.raise);
  }
  return dealt;
}

const hostile = (def) => def.touch > 0 || Boolean(def.shoot || def.slam || def.fuse || def.charge);
const spared = (critter, pl) => pl.level < ROOKIE_LEVEL && hostile(critter.def) && !critter.foes?.has(pl.id);

function nearestPlayer(critter, range, now) {
  const p = critter.p, home = LAND_NAV.part[navAt(p)];
  let best = null, bestRank = Infinity;
  for (const pl of players.values()) {
    if (pl.dead || untouchable(pl, now) || spared(critter, pl)) continue;
    const gap = dist(p, pl.p);
    if (gap >= range) continue;
    const rank = onLand(pl.p) && LAND_NAV.part[navAt(pl.p)] === home ? gap : gap + range;
    if (rank < bestRank) {
      best = pl;
      bestRank = rank;
    }
  }
  return best;
}

function preyOf(critter, sense, now) {
  if (critter.owner > 0) return nearestFoe(players.get(critter.owner), critter.p, sense, now);
  if (critter.prey === 0) return nearestPlayer(critter, sense, now);
  const marked = players.get(critter.prey);
  return marked && !marked.dead && !untouchable(marked, now) ? marked : null;
}

const radiusOf = (target) => (target.def ? target.def.radius : target === boss ? EVENTS.moon.radius : target.radius);

function bite(critter, prey, power, now) {
  if (critter.touchIn > 0 || prey.y >= JUMP_DODGE) return;
  critter.touchIn = TOUCH_GAP_S;
  const owner = players.get(critter.owner);
  if (prey.def) hurtCritter(prey, power, owner);
  else if (prey === boss) hurtBoss(power, owner, now);
  else hurtPlayer(prey, power, owner ?? { id: -1, name: `a ${critter.type}` }, now);
}

function critterShot(critter, prey, now) {
  const aim = tangent(critter.p, prey.p), spec = critter.def.shoot, owner = players.get(critter.owner);
  if (!aim || shots.size >= MAX_SHOTS) return;
  critter.f = aim;
  const shot = launch(critter.p, aim, critter.def.radius + 0.3, {
    owner: owner ? owner.id : -1, source: owner ? null : { id: -1, name: `a ${critter.type}` },
    sp: spec.speed, rg: spec.range, r: spec.radius, t0: now, kind: owner ? SHOT_KIND.normal : SHOT_KIND.critter, flags: 0,
    damage: critter.type === 'turret' ? owner.stats.damage * spec.damage : spec.damage, pierce: 0, splash: 0,
  });
  broadcast({ t: 'sh', s: [shotView(shot)] });
}

function shootTick(critter, prey, now, dt) {
  const spec = critter.def.shoot;
  critter.shootIn -= dt;
  critter.burstIn -= dt;
  if (!prey || dist(critter.p, prey.p) > spec.range) {
    critter.burstLeft = 0;
    return;
  }
  if (critter.burstLeft === 0 && critter.shootIn <= 0) {
    critter.shootIn = spec.every;
    critter.burstLeft = spec.burst;
    critter.burstIn = 0;
  }
  if (critter.burstLeft === 0 || critter.burstIn > 0) return;
  critter.burstLeft--;
  critter.burstIn = BURST_GAP_S;
  critterShot(critter, prey, now);
}

function critterTick(critter, now, dt) {
  critter.life -= dt;
  if (critter.life <= 0 || (critter.owner > 0 && !players.has(critter.owner))) return removeCritter(critter, 0);
  if (critter.burn) smoulder(critter, dt, (owner, n) => hurtCritter(critter, n, owner));
  if (critter.hp <= 0) return;
  if (timedIs('blackhole') && drawIn(critter, now, dt)) return;
  const { def } = critter;
  if (def.sense === 0) return;
  const mad = critter.owner === 0 && (critter.frenzy || eclipsed() || isNight(critter.p, sun));
  critter.touchIn -= dt;
  critter.phaseLeft -= dt;
  const prey = preyOf(critter, critter.prey ? Infinity : def.sense * (mad ? ENRAGE.sense : 1), now);
  if (def.shoot) shootTick(critter, prey, now, dt);
  if (def.speed === 0) return;
  const habits = CRITTER_HABITS[critter.type];
  const line = prey && tangent(critter.p, prey.p);
  let dir = critter.f, speed = def.speed * (mad ? ENRAGE.speed : 1) * slowed(critter, now);
  if (def.fuse && fuse(critter, prey, now)) return;
  if (def.charge && rush(critter, prey, now, dt)) return;
  if (def.slam && smash(critter, prey, now)) return;
  if (line && !onLand(prey.p) && !onLand(advance(critter.p, line, (speed * dt) / R))) {
    critter.f = line;
    return;
  }
  if (line && (def.touch > 0 || def.fuse || def.charge)) {
    const gap = dist(critter.p, prey.p) - def.radius - radiusOf(prey);
    if (def.touch > 0 && gap < 0) {
      critter.f = line;
      return bite(critter, prey, def.touch * (mad ? ENRAGE.touch : 1), now);
    }
    if (def.charge && gap < CHARGER_GAP) {
      critter.f = line;
      if (gap >= 0) return;
    }
    dir = def.charge && gap < 0 ? flip(line) : steer(critter, prey, line, now);
  } else if (line && def.shoot) {
    const gap = dist(critter.p, prey.p);
    critter.f = line;
    if (gap >= SPIT_BAND[0] && gap <= SPIT_BAND[1]) return;
    dir = gap < SPIT_BAND[0] ? flip(line) : steer(critter, prey, line, now);
  } else if (line) {
    if (critter.phaseLeft <= 0) {
      critter.jink = (Math.random() * 2 - 1) * habits.jink;
      critter.phaseLeft = JINK_S;
    }
    dir = rotate(critter.p, line, Math.PI + critter.jink);
  } else {
    const owner = players.get(critter.owner);
    const home = owner && dist(critter.p, owner.p) > MINION_LEASH && tangent(critter.p, owner.p);
    if (home) {
      dir = home;
    } else {
      if (critter.phaseLeft <= 0) {
        critter.moving = !critter.moving;
        critter.phaseLeft = between(critter.moving ? habits.go : habits.rest);
        if (critter.moving) critter.f = rotate(critter.p, critter.f, (Math.random() * 2 - 1) * habits.turn);
      }
      if (!critter.moving) return;
      speed *= habits.pace;
    }
  }
  const step = walk(critter.walker, critter.p, dir, (speed * dt) / R, dt, onLand);
  if (!step || (critter.anchor && dist(step.pos, critter.anchor) > WARDEN_LEASH)) {
    if (!line) critter.f = flip(critter.f);
    return;
  }
  critter.p = pushOutOfNodes(step.pos, def.radius * CRITTER_BODY);
  critter.f = tangent(critter.p, step.dir);
}

const holeStrength = () => Math.max(0, Math.min(1, (EVENTS.blackhole.duration - timed.left) / EVENTS.blackhole.grow, timed.left / EVENTS.blackhole.grow));

function holePull(p, speed, dt) {
  const toward = tangent(p, timed.p);
  if (!toward) return p;
  return advance(p, toward, Math.min(dist(p, timed.p), speed * EVENTS.blackhole.pull * holeStrength() * dt) / R);
}

function drawIn(critter, now, dt) {
  if (dist(critter.p, timed.p) <= EVENTS.blackhole.core) {
    removeCritter(critter, -1);
    return true;
  }
  if (critter.def.speed === 0) return false;
  const to = holePull(critter.p, critter.def.speed * slowed(critter, now), dt);
  if (onLand(to)) critter.p = to;
  return false;
}

function fuse(critter, prey, now) {
  const cfg = critter.def.fuse;
  if (critter.fuseAt) {
    if (now >= critter.fuseAt) explode(critter, now);
    return true;
  }
  if (!prey || dist(critter.p, prey.p) > cfg.range) return false;
  critter.fuseAt = now + cfg.seconds * 1000;
  broadcast({ t: 'warn', id: critter.id, ms: cfg.seconds * 1000 });
  return true;
}

function explode(critter, now) {
  const cfg = critter.def.fuse, owner = players.get(critter.owner);
  broadcast({ t: 'pop', p: critter.p.map(r4), r: cfg.radius });
  removeCritter(critter, 0);
  if (owner) return blast(critter.p, cfg.radius, cfg.damage, owner, now, 0, null, JUMP_DODGE);
  const source = { id: -1, name: 'a popper' };
  for (const pl of players.values()) {
    if (!pl.dead && pl.y < JUMP_DODGE && dist(pl.p, critter.p) <= cfg.radius + pl.radius) hurtPlayer(pl, cfg.damage, source, now);
  }
}

function rush(critter, prey, now, dt) {
  const cfg = critter.def.charge, run = critter.rush;
  if (!run) {
    if (!prey || now < critter.rushAt || dist(critter.p, prey.p) > cfg.range) return false;
    critter.f = tangent(critter.p, prey.p) ?? critter.f;
    critter.rush = { dashing: false, until: now + cfg.wind * 1000, dir: critter.f, hit: new Set() };
    broadcast({ t: 'warn', id: critter.id, ms: cfg.wind * 1000 });
    return true;
  }
  if (!run.dashing) {
    if (now < run.until) return true;
    Object.assign(run, { dashing: true, until: now + cfg.seconds * 1000 });
  }
  const step = now < run.until && walk(critter.walker, critter.p, run.dir, (cfg.speed * dt) / R, dt, onLand);
  if (!step) {
    critter.rush = null;
    critter.rushAt = now + cfg.every * 1000;
    return true;
  }
  critter.p = step.pos;
  critter.f = run.dir = tangent(critter.p, step.dir);
  const owner = players.get(critter.owner), source = owner ?? { id: -1, name: 'a charger' };
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || run.hit.has(pl) || pl.y >= JUMP_DODGE || dist(pl.p, critter.p) > critter.def.radius + pl.radius) continue;
    run.hit.add(pl);
    hurtPlayer(pl, cfg.damage, source, now);
    shove(pl, advance(pl.p, run.dir, 1 / R), cfg.knock);
  }
  if (!owner) return true;
  for (const other of critters.values()) {
    if (other === critter || other.owner === owner.id || run.hit.has(other) || dist(other.p, critter.p) > critter.def.radius + other.def.radius) continue;
    run.hit.add(other);
    hurtCritter(other, cfg.damage, owner);
  }
  return true;
}

function smash(critter, prey, now) {
  const cfg = critter.def.slam, move = critter.smash;
  if (move) {
    if (move.to) {
      if (now < move.at) return true;
      if (!move.up) {
        move.up = true;
        broadcast({ t: 'leap', id: critter.id, ms: cfg.leap.seconds * 1000 });
      }
      critter.p = advance(move.from, move.dir, Math.min(1, (now - move.at) / (cfg.leap.seconds * 1000)) * move.angle);
      crittersMoved = true;
    }
    if (now < move.until) return true;
    critter.smash = null;
    slams.delete(critter);
    critter.slamAt = now + cfg.every * 1000;
    quake(critter, now);
    return true;
  }
  if (!prey || now < critter.slamAt) return false;
  const gap = dist(critter.p, prey.p), line = tangent(critter.p, prey.p);
  if (!line) return false;
  if (gap <= cfg.reach + radiusOf(prey)) {
    critter.f = line;
    critter.smash = { until: now + cfg.wind * 1000 };
    slams.add(critter);
    broadcast({ t: 'warn', id: critter.id, ms: cfg.wind * 1000 });
    return true;
  }
  const { leap } = cfg;
  if (now < critter.leapAt || gap < leap.near || gap > leap.far) return false;
  const to = pushOutOfNodes(advance(critter.p, line, leap.span / R), critter.def.radius * CRITTER_BODY);
  const dir = onLand(to) && tangent(critter.p, to);
  if (!dir) return false;
  const at = now + leap.wind * 1000;
  critter.f = dir;
  critter.leapAt = now + leap.every * 1000;
  critter.smash = { from: critter.p, to, dir, angle: dist(critter.p, to) / R, at, until: at + leap.seconds * 1000, up: false };
  slams.add(critter);
  broadcast({ t: 'warn', id: critter.id, ms: leap.wind * 1000 });
  return true;
}

function quake(critter, now) {
  const cfg = critter.def.slam, owner = players.get(critter.owner);
  broadcast({ t: 'slam', p: critter.p.map(r4), r: cfg.radius });
  if (owner) return blast(critter.p, cfg.radius, cfg.damage, owner, now, 0, critter, JUMP_DODGE);
  const source = { id: -1, name: `a ${critter.type}` };
  for (const pl of players.values()) {
    if (pl.dead || pl.y >= JUMP_DODGE || dist(pl.p, critter.p) > cfg.radius + pl.radius) continue;
    if (!hurtPlayer(pl, cfg.damage, source, now)) continue;
    const away = tangent(critter.p, pl.p);
    if (away) shove(pl, advance(pl.p, away, 1 / R), cfg.knock);
  }
}

function refillCritters(dt) {
  for (const entry of critterQueue) entry.left -= dt;
  for (const entry of critterQueue.filter((entry) => entry.left <= 0)) {
    const at = critterQueue.indexOf(entry);
    if (at < 0) continue;
    critterQueue.splice(at, 1);
    if (entry.type !== 'blob') {
      spawnPack(entry.type, 1);
      continue;
    }
    const mates = critterQueue.filter((other) => other.type === 'blob').slice(0, Math.round(between(PACK)) - 1);
    for (const mate of mates) critterQueue.splice(critterQueue.indexOf(mate), 1);
    spawnPack('blob', mates.length + 1);
  }
  for (const post of posts) {
    if (post.critter) continue;
    post.left -= dt;
    if (post.left <= 0) manPost(post);
  }
}

function tickCritters(now, dt) {
  sunDirection(now, sun);
  for (const critter of critters.values()) {
    trackMotion(critter, dt);
    critterTick(critter, now, dt);
  }
}

function addZone(p, r, now, seconds, extra) {
  const zone = { id: nextZoneId++, p: p.map(r4), r, until: now + seconds * 1000, kind: 'fire', owner: 0, ...extra };
  zones.set(zone.id, zone);
  broadcast({ t: 'zone', ...zoneView(zone) });
}

function hazards(now) {
  for (const zone of zones.values()) if (now >= zone.until) zones.delete(zone.id);
  for (const pl of players.values()) {
    if (pl.dead) continue;
    if (pl.y < LAVA_CEILING && world.lavaGap(pl.p[0], pl.p[1], pl.p[2]) < 0) hurtPlayer(pl, PLACES.volcano.lavaDps * HAZARD_S, LAVA, now);
    if (timedIs('blackhole') && dist(pl.p, timed.p) <= EVENTS.blackhole.core) hurtPlayer(pl, EVENTS.blackhole.dps * HAZARD_S, HOLE, now);
    if (pl.dead || pl.y >= JUMP_DODGE) continue;
    for (const zone of zones.values()) {
      if (zone.kind !== 'fire' || dist(pl.p, zone.p) > zone.r) continue;
      hurtPlayer(pl, EVENTS.meteor.burnDps * HAZARD_S, FIRE, now);
      break;
    }
  }
  goo(now);
}

function gooAt(p, self) {
  for (const zone of zones.values()) {
    if (zone.kind === 'goo' && zone.owner !== self && players.has(zone.owner) && dist(p, zone.p) <= zone.r) return players.get(zone.owner);
  }
  return null;
}

function goo(now) {
  const cfg = ABILITY.goo;
  for (const pl of players.values()) {
    const owner = !pl.dead && pl.y < JUMP_DODGE && gooAt(pl.p, pl.id);
    if (!owner) continue;
    hurtPlayer(pl, cfg.dps * HAZARD_S, owner, now);
    pl.slows.goo = now + HAZARD_S * 2000;
    if (pl.conn) send(pl.conn, { t: 'slow', k: 'goo', ms: HAZARD_S * 2000 });
  }
  for (const critter of critters.values()) {
    const owner = gooAt(critter.p, critter.owner);
    if (!owner) continue;
    critter.slows.goo = now + HAZARD_S * 2000;
    hurtCritter(critter, cfg.dps * HAZARD_S, owner);
  }
}

function spawnPointNear(p, want) {
  let best = null, bestMiss = Infinity;
  for (const point of spawnPoints) {
    const miss = Math.abs(dist(point, p) - want);
    if (miss < bestMiss) {
      best = point;
      bestMiss = miss;
    }
  }
  return best.slice();
}

function meteorTarget() {
  const alive = [...players.values()].filter((pl) => !pl.dead);
  if (!alive.length || Math.random() >= METEOR_NEAR_SHARE) return randomLand();
  const pl = pickOne(alive), { below, share } = EVENTS.meteor.gentle;
  return pl.level < below && Math.random() >= share ? randomLand() : scatter(pl.p, METEOR_NEAR);
}

function crowdSpot() {
  const alive = [...players.values()].filter((pl) => !pl.dead);
  let best = null, bestCount = 0;
  for (const pl of alive) {
    const count = alive.filter((other) => dist(pl.p, other.p) <= FINALE_CROWD).length;
    if (count > bestCount) {
      best = pl.p;
      bestCount = count;
    }
  }
  return best ?? randomLand();
}

function rockSpec(kind) {
  const m = EVENTS.meteor, e = EVENTS.erupt;
  if (kind === 'big') return { r: m.finaleRadius, damage: m.finaleDamage, smash: true, burn: FINALE_BURN_RADIUS, seconds: m.burn, source: METEOR };
  if (kind === 'fire') return { r: e.radius, damage: e.damage, smash: false, burn: e.radius, seconds: FIREBALL_BURN_S, source: FIREBALL };
  return { r: m.radius, damage: m.damage, smash: true, burn: m.radius, seconds: m.burn, source: METEOR };
}

function dropRock(p, warn, kind, now) {
  const rock = { id: nextMeteorId++, p: unit(p.map(r4)), at: now + warn * 1000, kind, r: rockSpec(kind).r };
  falling.push(rock);
  broadcast({ t: 'met', ...rockView(rock) });
}

function meteorImpact(rock, now) {
  const spec = rockSpec(rock.kind);
  for (const pl of players.values()) {
    if (!pl.dead && dist(pl.p, rock.p) <= spec.r) hurtPlayer(pl, spec.damage, spec.source, now);
  }
  for (const node of nodes) {
    if (!spec.smash || node.hp <= 0 || dist(node.p, rock.p) > spec.r) continue;
    node.hp = 0;
    node.lucky = false;
    node.respawnAt = regrowAt(node, now);
    broadcast({ t: 'n', id: node.id, hp: 0, by: 0 });
  }
  addZone(rock.p, spec.burn, now, spec.seconds);
}

function landRocks(now) {
  for (const rock of falling.filter((entry) => now >= entry.at)) {
    falling.splice(falling.indexOf(rock), 1);
    meteorImpact(rock, now);
  }
}

function startMeteor() {
  meteor = { left: EVENTS.meteor.duration, nextIn: 0, finale: false };
  broadcast({ t: 'ev', k: 'meteor', dur: EVENTS.meteor.duration });
}

function runMeteor(now, dt) {
  const cfg = EVENTS.meteor;
  meteor.left -= dt;
  meteor.nextIn -= dt;
  if (meteor.left > 0 && meteor.nextIn <= 0) {
    meteor.nextIn += cfg.every;
    dropRock(meteorTarget(), cfg.warn, 'shower', now);
  }
  if (meteor.left <= 0 && !meteor.finale) {
    meteor.finale = true;
    dropRock(crowdSpot(), cfg.finaleWarn, 'big', now);
  }
  if (!meteor.finale || falling.some((rock) => rock.kind === 'shower' || rock.kind === 'big')) return true;
  meteor = null;
  return false;
}

function startGold() {
  const near = randomHuman().p, p = spawnPointNear(near, between(GOLD_RING));
  goldenId = spawnCritter('golden', p, { life: EVENTS.gold.life, temp: true }).id;
  broadcast({ t: 'ev', k: 'gold', p: p.map(r4) });
}

const runGold = () => critters.has(goldenId);

function startTimed(k, target, extra) {
  timed = { k, name: target ? target.name : undefined, target: target ? target.id : 0, left: EVENTS[k].duration, tickIn: 0, ...extra };
  broadcast({ t: 'ev', k, id: timed.target, name: timed.name, dur: timed.left, ...extra });
}

function tickHill(now, dt) {
  timed.tickIn -= dt;
  if (timed.tickIn > 0) return;
  const cfg = EVENTS.hill;
  timed.tickIn += cfg.every;
  for (const pl of players.values()) {
    if (!pl.dead && dist(pl.p, timed.p) <= cfg.radius) gainXp(pl, Math.max(cfg.xp, cfg.share * xpNeed(pl.level)), 'hill');
  }
}

function tickFlood() {
  const cfg = EVENTS.flood, elapsed = cfg.duration - timed.left;
  sea = r2(cfg.rise * Math.max(0, Math.min(1, elapsed / cfg.swell, timed.left / cfg.swell)));
}

let spitIn = PLACES.volcano.spit.every;
function spitLava(now, dt) {
  spitIn -= dt;
  if (spitIn > 0) return;
  const cfg = PLACES.volcano.spit;
  spitIn = cfg.every;
  const near = [...players.values()].filter((pl) => !pl.dead && !pl.piloting && dist(pl.p, lm.volcano) < PLACES.volcano.crater);
  if (near.length) dropRock(scatter(pickOne(near).p, cfg.near), EVENTS.erupt.warn, 'fire', now);
}

function tickErupt(now, dt) {
  const cfg = EVENTS.erupt;
  timed.tickIn -= dt;
  if (timed.tickIn > 0 || timed.left <= 0) return;
  timed.tickIn += cfg.every;
  const alive = [...players.values()].filter((pl) => !pl.dead);
  dropRock(alive.length && Math.random() < cfg.aimed ? scatter(pickOne(alive).p, FIREBALL_NEAR) : randomLand(), cfg.warn, 'fire', now);
}

function startRush() {
  startTimed('rush', null);
  for (const node of nodes) {
    const lucky = !PLAIN_NODES.has(node.type);
    if (node.hp > 0 && node.lucky === lucky) continue;
    Object.assign(node, { hp: node.hp > 0 ? node.hp : node.def.hp, lucky });
    broadcast({ t: 'n', id: node.id, hp: Math.ceil(node.hp), by: 0, l: lucky ? 1 : undefined });
  }
}

function endSwarm() {
  for (const critter of critters.values()) if (critter.prey && !critter.hunt) removeCritter(critter, 0);
}

const TIMED_TICK = { hill: tickHill, flood: tickFlood, erupt: tickErupt, shuffle: tickShuffle };
const timedIs = (k) => timed !== null && timed.k === k;
const TIMED_END = { swarm: endSwarm, flood: () => { sea = 0; }, potato: endPotato, giant: endGiant };

function runTimed(now, dt) {
  timed.left -= dt;
  if (Object.hasOwn(TIMED_TICK, timed.k)) TIMED_TICK[timed.k](now, dt);
  if (timed.left > 0) return true;
  if (Object.hasOwn(TIMED_END, timed.k)) TIMED_END[timed.k]();
  broadcast({ t: 'ev', k: 'end', what: timed.k });
  timed = null;
  return false;
}

function swarmPack(level) {
  const { pack: [low, high], mix, golem } = EVENTS.swarm;
  const big = level >= EVOLVE_LEVELS[0] && Math.random() < golem ? 1 : 0, small = Math.round(low + ((high - low) * (level - 1)) / (LEVEL_CAP - 1)) - big;
  const shares = mix.map(([type, share]) => [type, share * 2 * Math.random()]);
  const total = shares.reduce((sum, [, share]) => sum + share, 0);
  return [...shares.flatMap(([type, share]) => Array(Math.round((small * share) / total)).fill(type)), ...Array(big).fill('golem')];
}

function startSwarm() {
  for (const pl of players.values()) {
    if (pl.dead) continue;
    const clump = spawnPointNear(pl.p, EVENTS.swarm.near);
    for (const type of swarmPack(pl.level)) {
      const p = scatter(clump, SWARM_SPREAD);
      spawnCritter(type, onLand(p) ? p : clump.slice(), { temp: true, frenzy: true, prey: pl.id });
    }
  }
  startTimed('swarm');
}

function endReign() {
  const old = players.get(reign.id);
  for (const critter of critters.values()) if (critter.hunt) removeCritter(critter, 0);
  if (boss) boss.hunt = 0;
  Object.assign(reign, { id: 0, base: 0, stage: 0, pods: [], woke: false });
  if (old) setProgress(old);
  rosterDirty = true;
  broadcast({ t: 'reign', id: 0 });
}

function huntPack(top, stage) {
  const { near } = REIGN.hunters, clump = spawnPointNear(top.p, near);
  const { blobs, poppers, spitters, chargers, golems } = REIGN.hunters;
  const pack = [['blob', blobs[stage]], ['popper', poppers[stage]], ['spitter', spitters[stage]], ['charger', chargers[stage]], ['golem', golems[stage]]];
  const size = pack.reduce((n, [, count]) => n + count, 0);
  let out = 0;
  for (const critter of critters.values()) if (critter.hunt) out++;
  if (out >= HUNT_PACKS * size) return;
  for (const [type, count] of pack) {
    for (let i = 0; i < count; i++) {
      const p = scatter(clump, SWARM_SPREAD);
      spawnCritter(type, onLand(p) ? p : clump.slice(), { temp: true, frenzy: true, prey: top.id, hunt: true });
    }
  }
}

function dropPods(top, stage, now) {
  const [near, far] = REIGN.pods.gap;
  for (let i = 0; i < REIGN.pods.count[stage]; i++) {
    const spots = Array.from({ length: 8 }, () => advance(top.p, randomTangent(top.p), (near + Math.random() * (far - near)) / R));
    const spot = spots.find(onLand);
    if (!spot) continue;
    const pod = { p: spot, at: now + POD_WARN_MS };
    reign.pods.push(pod);
    broadcast({ t: 'pod', p: pod.p.map(r4), at: pod.at });
  }
}

function landPods(now) {
  while (reign.pods.length && now >= reign.pods[0].at) {
    spawnCritter('sentinel', reign.pods.shift().p, { temp: true, life: REIGN.pods.life });
  }
}

const reignFloor = (stage) => REIGN.steps.slice(0, stage).reduce((sum, step) => sum + step, 0);

function reignStage(gained) {
  let stage = 0;
  while (stage < REIGN.stages && gained >= reignFloor(stage + 1)) stage++;
  return stage;
}

function tickReign(now, dt) {
  const top = leader();
  if ((top ? top.id : 0) !== reign.id) {
    if (reign.id) endReign();
    if (top) Object.assign(reign, { id: top.id, base: top.score, huntIn: REIGN.hunters.every, barrageIn: REIGN.barrage.every, podIn: REIGN.pods.every });
  }
  if (moonFreeAt && now >= moonFreeAt) {
    moonFreeAt = 0;
    if (top) top.meDirty = true;
  }
  if (!top) return;
  const stage = Math.min(moonFreeAt ? REIGN.stages - 1 : REIGN.stages, reignStage(top.score - reign.base));
  if (stage !== reign.stage) {
    reign.stage = stage;
    setProgress(top);
    rosterDirty = true;
  }
  landPods(now);
  if (top.dead || top.piloting) return;
  reign.huntIn -= dt;
  reign.barrageIn -= dt;
  reign.podIn -= dt;
  if (stage >= 1 && reign.huntIn <= 0) {
    reign.huntIn = REIGN.hunters.every;
    huntPack(top, stage);
  }
  if (stage >= 2 && reign.barrageIn <= 0) {
    reign.barrageIn = REIGN.barrage.every;
    const warn = Math.max(EVENTS.meteor.warn, (REIGN.barrage.escape * (EVENTS.meteor.radius + top.radius)) / runSpeed(top, now));
    dropRock(top.p, warn, 'stray', now);
    for (let i = 0; i < REIGN.barrage.rocks[stage]; i++) dropRock(scatter(top.p, REIGN.barrage.spread), warn, 'stray', now);
  }
  if (stage >= 3 && reign.podIn <= 0) {
    reign.podIn = REIGN.pods.every;
    dropPods(top, stage, now);
  }
  if (stage < REIGN.stages) return;
  if (!boss && !reign.woke) startMoon();
  reign.woke = true;
  if (boss && !boss.pilot) boss.hunt = top.id;
}

function farthestSpawnPoint() {
  let best = null, bestGap = -1;
  for (const p of spawnPoints) {
    let gap = Infinity;
    for (const pl of players.values()) gap = Math.min(gap, dist(p, pl.p));
    if (gap > bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  return best.slice();
}

function startShip() {
  const p = farthestSpawnPoint();
  const post = advance(p, randomTangent(p), WARDEN_GAP / R);
  ship = {
    state: 1, p, pilot: 0, left: EVENTS.ship.wait, fuel: 0,
    warden: spawnCritter('warden', onLand(post) ? post : p.slice(), { temp: true, anchor: p }),
  };
  broadcast({ t: 'ev', k: 'ship', p: p.map(r4) });
}

function boardShip(now) {
  for (const pl of players.values()) {
    if (pl.dead || pl.piloting || marked(pl) || isDiving(pl, now) || dist(pl.p, ship.p) > EVENTS.ship.board) continue;
    ship.state = 3;
    ship.pilot = pl.id;
    ship.fuel = EVENTS.ship.fuel;
    pl.piloting = 'ship';
    pl.fireAt = 0;
    pl.actAt = 0;
    broadcast({ t: 'ev', k: 'shipfly', name: pl.name, dur: EVENTS.ship.fuel });
    return;
  }
}

function crashShip(pilot, now) {
  const cfg = EVENTS.ship, source = pilot ?? WRECK;
  broadcast({ t: 'ev', k: 'shipcrash', p: ship.p.map(r4) });
  if (pilot) {
    pilot.piloting = false;
    pilot.fireAt = 0;
  }
  for (const pl of players.values()) {
    if (pl === pilot || pl.dead || dist(pl.p, ship.p) > cfg.crashRadius) continue;
    hurtPlayer(pl, cfg.crashDamage, source, now);
  }
  if (pilot) {
    for (const critter of critters.values()) {
      if (critter.owner !== pilot.id && dist(critter.p, ship.p) <= cfg.crashRadius) hurtCritter(critter, cfg.crashDamage, pilot);
    }
  }
  addZone(ship.p, cfg.crashRadius, now, EVENTS.meteor.burn);
  ship = null;
}

function runShip(now, dt) {
  if (ship.state === 3) {
    const pilot = players.get(ship.pilot);
    if (pilot) ship.p = pilot.p;
    ship.fuel -= dt;
    if (pilot && ship.fuel > 0) return true;
    crashShip(pilot, now);
    return false;
  }
  ship.left -= dt;
  if (ship.state === 1 && !critters.has(ship.warden.id)) ship.state = 2;
  if (ship.state === 2) boardShip(now);
  if (ship.state === 3 || ship.left > 0) return true;
  if (critters.has(ship.warden.id)) removeCritter(ship.warden, 0);
  ship = null;
  broadcast({ t: 'ev', k: 'shipgone' });
  return false;
}

function startMoon() {
  const cfg = EVENTS.moon, p = farthestSpawnPoint();
  const maxHp = cfg.baseHp + cfg.hpPerHuman * humanCount();
  boss = {
    state: 1, p, dir: randomTangent(p), hp: maxHp, maxHp, left: cfg.descend, pilot: 0, hunt: 0,
    ringIn: cfg.ringEvery, spawnIn: cfg.spawnEvery, hits: new Map(), walker: newWalker(),
  };
  broadcast({ t: 'ev', k: 'moon' });
}

function bossRing(owner, count, now) {
  const cfg = EVENTS.moon;
  const spec = {
    owner: owner.id, source: owner === MOON ? MOON : null, sp: cfg.shotSpeed, rg: cfg.shotRange, r: cfg.shotRadius, t0: now,
    kind: SHOT_KIND.boss, flags: 0, damage: cfg.shotDamage, pierce: 0, splash: 0,
  };
  const first = randomTangent(boss.p), made = [];
  for (let i = 0; i < count; i++) {
    made.push(launch(boss.p, rotate(boss.p, first, (i * 2 * Math.PI) / count), cfg.radius, spec));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function bossBlobs() {
  for (let i = 0; i < BOSS_BLOBS; i++) {
    const p = advance(boss.p, randomTangent(boss.p), (EVENTS.moon.radius + BOSS_BLOB_GAP) / R);
    if (onLand(p)) spawnCritter('blob', p, { temp: true, life: BOSS_BLOB_LIFE });
  }
}

function driveBoss(now, dt) {
  const cfg = EVENTS.moon, prey = players.get(boss.hunt);
  const chase = prey && !prey.dead ? tangent(boss.p, prey.p) : null;
  const angle = (cfg.speed * (chase ? 2 : 1) * dt) / R;
  const step = chase ? { pos: advance(boss.p, chase, angle), dir: chase } : walk(boss.walker, boss.p, boss.dir, angle, dt, onLand);
  boss.walker.detourLeft = 0;
  if (step) {
    boss.dir = carry(boss.p, step.dir, angle);
    boss.p = step.pos;
  } else {
    boss.dir = flip(boss.dir);
  }
  boss.ringIn -= dt;
  if (boss.ringIn <= 0) {
    boss.ringIn += cfg.ringEvery;
    bossRing(MOON, cfg.ringShots, now);
  }
  boss.spawnIn -= dt;
  if (boss.spawnIn <= 0) {
    boss.spawnIn += cfg.spawnEvery;
    bossBlobs();
  }
}

function moonVolley(pl, aim, now) {
  const cfg = ASCEND.volley;
  if (now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / cfg.rate;
  const made = [];
  for (let i = 0; i < cfg.shots; i++) {
    made.push(addShot({
      owner: pl.id, p0: pl.p, d: rotate(pl.p, aim, (i - (cfg.shots - 1) / 2) * cfg.spread), sp: r2(cfg.range / EVENTS.ship.strikeDelay), rg: cfg.range,
      r: 0.8, t0: now, kind: SHOT_KIND.shell, flags: 1, damage: cfg.damage, pierce: 0, splash: cfg.splash,
    }));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function moonStorm(pl, now) {
  const cfg = ASCEND.storm;
  if (now < pl.actAt) return;
  pl.actAt = now + cfg.every * 1000;
  for (let i = 0; i < cfg.rocks; i++) dropRock(scatter(pl.p, cfg.near), EVENTS.meteor.warn, 'shower', now);
  bossBlobs();
  if (pl.conn) send(pl.conn, { t: 'act', cd: cfg.every });
}

function ascend(pl, now) {
  if (!canAscend(pl)) return;
  const maxHp = ASCEND.hp + ASCEND.hpPerPlayer * (players.size - 1);
  boss = {
    state: 2, p: pl.p, dir: pl.f, hp: maxHp, maxHp, left: ASCEND.duration, pilot: pl.id, name: pl.name, hunt: 0,
    ringIn: 0, spawnIn: 0, ringAt: now + ASCEND.ringEvery * 1000, hits: new Map(), walker: newWalker(),
  };
  Object.assign(pl, { piloting: 'moon', fireAt: 0, actAt: 0, meDirty: true });
  broadcast({ t: 'ev', k: 'ascend', name: pl.name, dur: ASCEND.duration });
}

function descend(now, survived) {
  const { hits, maxHp, name } = boss, pilot = players.get(boss.pilot);
  boss = null;
  moonFreeAt = now + ASCEND.cooldown * 1000;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  broadcast({ t: 'ev', k: 'descend', name, byName: top ? top.pl.name : null, survived: survived ? 1 : undefined });
  if (top) top.pl.pending.unshift(true);
  for (const { pl, dealt } of present) gainXp(pl, (ASCEND.xp * dealt) / maxHp, 'boss');
  if (top) openOffer(top.pl);
  if (!pilot) return;
  Object.assign(pilot, {
    piloting: false, level: 1, xp: 0, score: 0, cls: 'sprout', cards: [], offer: null, pending: [], evo: null,
    stars: Math.min(ASCEND.maxStars, pilot.stars + (survived ? ASCEND.surviveStars : 1)),
  });
  refreshStats(pilot);
  setProgress(pilot);
  respawn(pilot, now);
  broadcastRoster();
}

function flyMoon(now, dt) {
  const pilot = players.get(boss.pilot);
  boss.left -= dt;
  if (pilot) boss.p = pilot.p;
  if (pilot && now >= boss.ringAt) {
    boss.ringAt = now + ASCEND.ringEvery * 1000;
    bossRing(pilot, ASCEND.ringShots, now);
  }
  if (!pilot || boss.left <= 0) descend(now, Boolean(pilot));
}

function runMoon(now, dt) {
  if (!boss) return false;
  if (boss.pilot) return flyMoon(now, dt);
  boss.left -= dt;
  if (boss.state === 2) driveBoss(now, dt);
  if (boss.left > 0) return true;
  if (boss.state < 3) {
    boss.left = boss.state === 1 ? EVENTS.moon.duration : EVENTS.moon.descend;
    boss.state++;
    return true;
  }
  boss = null;
  broadcast({ t: 'ev', k: 'moongone' });
  return false;
}

function hurtBoss(damage, owner, now) {
  const dealt = Math.min(boss.hp, damage);
  boss.hp -= dealt;
  boss.hits.set(owner.id, (boss.hits.get(owner.id) || 0) + dealt);
  if (boss.hp > 0) return dealt;
  if (boss.pilot) descend(now);
  else slayBoss(now);
  return dealt;
}

function slayBoss(now) {
  const { hits, maxHp } = boss;
  boss = null;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  broadcast({ t: 'ev', k: 'moondead', byName: top ? top.pl.name : null });
  for (const shot of shots.values()) if (shot.owner === 0) endShot(shot, reachOf(shot, now), 0);
  if (top) top.pl.pending.unshift(true);
  for (const { pl, dealt } of present) gainXp(pl, Math.max(BOSS_XP_FLOOR, (EVENTS.moon.xp * dealt) / maxHp), 'boss');
  if (top) openOffer(top.pl);
}

const EVENT_START = {
  meteor: startMeteor,
  swarm: startSwarm,
  ship: startShip,
  gold: startGold,
  gravity: () => startTimed('gravity', null),
  moon: startMoon,
  hill: () => startTimed('hill', null, { p: pickOne(spawnPoints).map(r4) }),
  flood: () => startTimed('flood', null, { rise: EVENTS.flood.rise }),
  rush: startRush,
  erupt: () => startTimed('erupt', null),
  eclipse: () => startTimed('eclipse', null),
  bounty: () => startTimed('bounty', leader() ?? randomHuman()),
  shuffle: () => startTimed('shuffle', null, { tickIn: EVENTS.shuffle.delay }),
  fog: () => startTimed('fog', null),
  potato: startPotato,
  blackhole: () => startTimed('blackhole', null, { p: spawnPointNear(crowdSpot(), EVENTS.blackhole.near).map(r4) }),
  giant: startGiant,
};

function startGiant() {
  const alive = [...players.values()].filter((pl) => !pl.dead && !pl.piloting);
  if (!alive.length) return startTimed('giant', null);
  const giant = pickOne(alive);
  startTimed('giant', giant);
  timed.hits = new Map();
  refreshStats(giant);
  setProgress(giant);
  broadcastRoster();
}

function fellGiant(giant, source) {
  const top = [...timed.hits].reduce((best, entry) => (best && best[1] >= entry[1] ? best : entry), null);
  const most = top && players.get(top[0]);
  Object.assign(timed, { target: 0, left: 0 });
  broadcast({ t: 'ev', k: 'giantdown', name: giant.name, byName: source.name, topName: most ? most.name : null });
  for (const pl of new Set([players.get(source.id), most])) if (pl && pl !== giant) gainXp(pl, EVENTS.giant.xp, 'boss');
}

function endGiant() {
  const giant = players.get(timed.target);
  if (!giant) return;
  const share = giant.hp / giant.maxHp;
  timed.target = 0;
  refreshStats(giant);
  giant.hp = Math.max(1, Math.round(share * giant.maxHp));
  giant.hpDirty = true;
  setProgress(giant);
  broadcastRoster();
  broadcast({ t: 'ev', k: 'giantkept', name: giant.name });
  gainXp(giant, EVENTS.giant.survive, 'boss');
}

function startPotato() {
  const alive = [...players.values()].filter((pl) => !pl.dead && !pl.piloting);
  if (!alive.length) return startTimed('potato', null);
  const holder = pickOne(alive);
  startTimed('potato', holder, { passAt: 0 });
  holder.meDirty = true;
  broadcast({ t: 'potato', id: holder.id, name: holder.name });
}

function passPotato(from, to, now) {
  if (!timedIs('potato') || timed.target !== from.id || to.dead || to.piloting || now < timed.passAt) return;
  Object.assign(timed, { target: to.id, name: to.name, passAt: now + EVENTS.potato.pass * 1000 });
  from.meDirty = to.meDirty = true;
  broadcast({ t: 'potato', id: to.id, name: to.name, from: from.id });
}

function endPotato() {
  const holder = players.get(timed.target), now = clock.now();
  broadcast({ t: 'potato', id: 0 });
  if (!holder || holder.dead) return;
  const cfg = EVENTS.potato, potato = { id: -2, name: 'the hot potato' };
  broadcast({ t: 'pop', p: holder.p.map(r4), r: cfg.near, big: 1 });
  for (const pl of players.values()) {
    if (pl === holder || pl.dead || dist(pl.p, holder.p) > cfg.near) continue;
    hurtPlayer(pl, cfg.blast, potato, now);
  }
  holder.protectedUntil = 0;
  holder.standSpent = true;
  unDive(holder, now);
  hurtPlayer(holder, holder.maxHp * 10, potato, now);
}

function tickShuffle(now, dt) {
  if (timed.tickIn <= 0) return;
  timed.tickIn -= dt;
  if (timed.tickIn > 0) return;
  const movers = [...players.values()].filter((pl) => !pl.dead && !pl.piloting);
  if (movers.length < 2) return;
  const spots = movers.map((pl) => pl.p);
  const shift = 1 + Math.floor(Math.random() * (movers.length - 1));
  const order = shuffled(movers);
  order.forEach((pl, i) => {
    relocate(pl, spots[movers.indexOf(order[(i + shift) % order.length])], now);
    pl.warpAt = now + PLACES.hole.cooldown * 1000;
  });
  for (const pl of order) broadcast({ t: 'swap', id: pl.id, p: pl.p.map(r4) });
}
const EVENT_RUN = { meteor: runMeteor, gold: runGold };
const SIDE_EVENTS = { ship: () => ship !== null, moon: () => boss !== null };

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function nextEvent() {
  for (let tries = 0; tries < EVENT_CYCLE.length; tries++) {
    if (events.index === events.order.length) {
      events.order = shuffled(EVENT_CYCLE);
      events.index = 0;
    }
    const name = events.order[events.index++];
    if (!(Object.hasOwn(SIDE_EVENTS, name) && SIDE_EVENTS[name]())) return name;
  }
  return null;
}

function tickEvents(now, dt) {
  landRocks(now);
  if (ship) runShip(now, dt);
  if (boss) runMoon(now, dt);
  if (events.active) {
    if ((TIMED.has(events.active) ? runTimed : EVENT_RUN[events.active])(now, dt)) return;
    events.active = null;
    events.wait = EVENT_GAP;
    return;
  }
  if (!CLI && !humanCount()) return;
  events.wait -= dt;
  if (events.wait > 0) return;
  const name = nextEvent();
  if (name) EVENT_START[name]();
  if (!name || Object.hasOwn(SIDE_EVENTS, name)) events.wait = EVENT_GAP;
  else events.active = name;
}

function trackMotion(pl, dt) {
  if (dt <= 0) return;
  const k = 0.3 / dt;
  for (let i = 0; i < 3; i++) pl.vel[i] = pl.vel[i] * 0.7 + (pl.p[i] - pl.was[i]) * k;
  pl.was = pl.p;
}

function addBot(now, brain = HOUSE_BRAIN, skill = BOT_SKILL) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  const free = BOT_NAMES.filter((name) => !used.has(name));
  const bot = addPlayer(uniqueName(pickOne(free.length ? free : BOT_NAMES)), null, now);
  bot.bot = {
    walker: newWalker(), diving: 0, brain, skill,
    mind: new Uint8Array(N_HEADS), thinkIn: Math.random() * skill.react, slots: Array(SLOTS).fill(null), focus: null, incoming: null,
    rew: 0, step: -1, kos: 0, deaths: 0,
  };
  return bot;
}

// Bots hold the first seats of BOT_MIX, so any lobby size keeps the tier shares. Within a tier the lowest scorer leaves first.
function rebalanceBots() {
  const bots = [...players.values()].filter((pl) => pl.bot).sort((a, b) => b.score - a.score);
  const seats = BOT_MIX.slice(0, SETTINGS ? SETTINGS.bots : Math.max(0, POPULATION - (players.size - bots.length)));
  for (const bot of bots) {
    const at = seats.indexOf(bot.bot.tier);
    if (at < 0) removePlayer(bot);
    else seats.splice(at, 1);
  }
  for (const tier of seats) addBot(clock.now(), TIER_BRAINS[tier], BOT_TIERS[tier]).bot.tier = tier;
}

function removePlayer(pl) {
  players.delete(pl.id);
  if (!timed || timed.target !== pl.id) return;
  const heir = timed.k === 'potato' && pickOne([...players.values()].filter((other) => !other.dead && !other.piloting));
  if (!heir) {
    timed.left = 0;
    return;
  }
  Object.assign(timed, { target: heir.id, name: heir.name });
  broadcast({ t: 'potato', id: heir.id, name: heir.name });
}

const houseNets = new Map();

// A brain by tier name from the brains folder, or by file path.
function houseBrain(name, sharp = 1) {
  const file = name.endsWith('.json') ? name : path.join(BRAIN_DIR, `${name}.json`);
  if (!houseNets.has(file)) houseNets.set(file, makeNet(readBrain(file)));
  return { net: houseNets.get(file), record: false, sharp };
}

const HOUSE_BRAIN = !CLI || CLI === 'worker' ? null : houseBrain(option('brain') || process.env.BOT_BRAIN || 'basic');
const TIER_BRAINS = CLI ? {} : Object.fromEntries(Object.entries(BOT_TIERS).map(([name, tier]) => [name, houseBrain(tier.brain, tier.sharp)]));
const SLOT = { player: 1, menace: 4, farm: 6 };
const PLAYER_IN = 21 + CLASS_KEYS.length, MENACE_IN = 6, FARM_IN = 11;
const CHARGES = [0, 0, 0.5, 1];
const sense = new Float32Array(N_IN);
const mask = new Uint8Array(N_LOGITS);
const book = { n: 0, cap: 0 };
const order = { heading: null, allowed: null, target: null, fire: false, charge: 0, jump: false, act: false, dive: false };
const aimScratch = [0, 0, 0];

const grudge = (bot, pl, now) => bot.hits.some((hit) => hit.by === pl.id && now - hit.at < BOT_GRUDGE_MS);
// Hurting a much weaker player who has not hurt the bot first earns nothing and is docked instead.
const fairGame = (bot, pl, now) => (pl.level >= Math.max(BOT_FAIR_LEVEL, bot.level - BOT_FAIR_GAP) || grudge(bot, pl, now) ? 1 : -REWARD.bully);
const targetable = (pl, now) => !pl.dead && !untouchable(pl, now);
const botLive = (thing, now) => (thing.def ? thing.hp > 0 : targetable(thing, now));
const botCanJump = (bot, now) => bot.y === 0 && !bot.air && !bot.bot.diving && now - bot.landAt >= JUMP_COOLDOWN * 1000;
const botCanDive = (bot, now) => swimming(bot) && !bot.bot.diving && !hotHands(bot) && now - bot.surfacedAt >= SWIM.diveCooldown * 1000;
const botClears = (bot, threat) => bot.stats.jump * threat.tau - (JUMP_GRAVITY * threat.tau * threat.tau) / 2 > threat.alt + threat.r + BOT_CLEARANCE;
const powers = new WeakMap();
const critterPower = (def) => {
  if (!powers.has(def)) powers.set(def, Math.max(def.touch, def.shoot?.damage ?? 0, def.fuse?.damage ?? 0, def.charge?.damage ?? 0, def.slam?.damage ?? 0));
  return powers.get(def);
};
const surge = (pl) => 1 + pl.stats.momentum * pl.flow;
const runSpeed = (pl, now) => pl.stats.moveSpeed * paceOf(paceSize(pl)) * slowed(pl, now) * surge(pl) * (swimming(pl) ? SWIM.speed : 1);
const botStride = (bot, now) => runSpeed(bot, now) * firingPace(bot, now);

// The bot's body: what it can sense and how an order turns into movement, jumps and shots. Every choice comes from its brain.

const slamAt = (critter) => critter.smash.to ?? critter.p;
const slamReach = (critter) => critter.def.slam.radius + BOT_SLAM_GAP;

function hazardAt(p) {
  if (world.lavaGap(p[0], p[1], p[2]) < LAVA_MARGIN) return lm.volcano;
  if (timedIs('blackhole') && dist(p, timed.p) < EVENTS.blackhole.core + BOT_HOLE_GAP) return timed.p;
  for (const zone of zones.values()) if (dist(p, zone.p) < zone.r + 0.5) return zone.p;
  for (const rock of falling) if (dist(p, rock.p) < rock.r + 0.5) return rock.p;
  for (const critter of slams) if (dist(p, slamAt(critter)) < slamReach(critter)) return slamAt(critter);
  return null;
}

const anywhere = () => true;
const safeGround = (pos) => !hazardAt(pos);

function nearestPeril(p) {
  let best = null, bestGap = Infinity;
  const weigh = (centre, r) => {
    const gap = dist(p, centre) - r;
    if (gap < bestGap) {
      best = centre;
      bestGap = gap;
    }
  };
  for (const zone of zones.values()) weigh(zone.p, zone.r);
  for (const rock of falling) weigh(rock.p, rock.r);
  for (const critter of slams) weigh(slamAt(critter), slamReach(critter));
  return best && [bestGap, best];
}

function nearestWater(p) {
  let best = null, bestGap = BOT_WATER_RANGE;
  for (let i = 0; i < waterSpots.length; i++) {
    const spot = waterSpots[i], dx = p[0] - spot[0], dy = p[1] - spot[1], dz = p[2] - spot[2];
    if ((dx * dx + dy * dy + dz * dz) * R * R > bestGap * bestGap * 1.0001) continue;
    const gap = dist(p, spot);
    if (gap < bestGap && waterDepths[i] < SWIM.depth + sea) {
      best = spot;
      bestGap = gap;
    }
  }
  return best;
}

function botIncoming(bot, now) {
  let worst = null;
  for (const shot of shots.values()) {
    if (shot.owner === bot.id || (shot.id * 7 + bot.id) % 10 >= bot.bot.skill.dodge * 10) continue;
    if (shot.splash > 0) {
      const left = (shot.rg - reachOf(shot, now)) / shot.sp;
      if (left > BOT_SHELL_S) continue;
      shotPosition(shot.p0, shot.d, shot.rg, aimScratch);
      if (dist(bot.p, aimScratch) > shot.splash + bot.radius + BOT_DODGE_MARGIN) continue;
      return { tau: left, shell: true, alt: 0, r: 0, away: [bot.p[0] - aimScratch[0], bot.p[1] - aimScratch[1], bot.p[2] - aimScratch[2]] };
    }
    const a = shot.dist / R, c = Math.cos(a), sn = Math.sin(a), { p0, d } = shot;
    const dx = d[0] * c - p0[0] * sn, dy = d[1] * c - p0[1] * sn, dz = d[2] * c - p0[2] * sn;
    const wx = bot.p[0] - p0[0] * c - d[0] * sn, wy = bot.p[1] - p0[1] * c - d[1] * sn, wz = bot.p[2] - p0[2] * c - d[2] * sn;
    const along = (wx * dx + wy * dy + wz * dz) * R;
    if (along <= 0 || along > shot.sp * BOT_DODGE_S || along > shot.rg - shot.dist) continue;
    const up = (wx * (p0[0] * c + d[0] * sn) + wy * (p0[1] * c + d[1] * sn) + wz * (p0[2] * c + d[2] * sn)) * R;
    const reach = shot.r + bot.radius + BOT_DODGE_MARGIN;
    if ((wx * wx + wy * wy + wz * wz) * R * R - along * along - up * up > reach * reach) continue;
    const tau = along / shot.sp, k = along / R;
    if (worst && worst.tau <= tau) continue;
    worst = { tau, shell: false, alt: altitudeOf(shot, shot.dist + along), r: shot.r, away: [wx - dx * k, wy - dy * k, wz - dz * k] };
  }
  return worst;
}

// The four things most worth harvesting from here: experience per hit point, discounted by distance.
function botFarms(bot) {
  const best = [], [px, py, pz] = bot.p;
  const weigh = (thing, rate, wild) => {
    if (best.length === 4) {
      const floor = best[3][0] * 0.9999, spare = rate - 6 * floor;
      if (spare <= 0) return;
      const dx = px - thing.p[0], dy = py - thing.p[1], dz = pz - thing.p[2];
      if ((dx * dx + dy * dy + dz * dz) * R * R * floor * floor > spare * spare) return;
    }
    const gap = dist(bot.p, thing.p), worth = rate / (6 + gap);
    if (best.length === 4 && worth <= best[3][0]) return;
    let at = best.length < 4 ? best.length : 3;
    while (at > 0 && best[at - 1][0] < worth) at--;
    best.splice(at, 0, [worth, thing, gap, wild]);
    if (best.length > 4) best.pop();
  };
  for (let i = 0; i < nodes.length; i++) {
    const rate = NODE_RATE[i];
    if (rate < 0) continue;
    if (best.length === 4) {
      const floor = best[3][0] * 0.9999, spare = rate - 6 * floor;
      if (spare <= 0) continue;
      const dx = px - NODE_AT[3 * i], dy = py - NODE_AT[3 * i + 1], dz = pz - NODE_AT[3 * i + 2];
      if ((dx * dx + dy * dy + dz * dz) * R * R * floor * floor > spare * spare) continue;
    }
    if (nodes[i].hp > 0) weigh(nodes[i], rate, false);
  }
  for (const critter of critters.values()) if (critter.owner !== bot.id && critter.def.xp > 0) weigh(critter, critter.def.xp / critter.def.hp, true);
  return best;
}

function botAxis(bot, now) {
  const { focus } = bot.bot;
  return (focus && botLive(focus, now) && tangent(bot.p, focus.p)) || tangent(bot.p, lm.springs) || bot.f;
}

function botSense(bot, now) {
  const s = bot.bot, { stats } = bot, { slots } = s, x = sense;
  const near = [], menaces = [], farms = botFarms(bot);
  for (const pl of players.values()) {
    if (pl === bot || !targetable(pl, now)) continue;
    const gap = dist(bot.p, pl.p);
    if (gap < BOT_SIGHT) near.push([gap, pl]);
  }
  near.sort((a, b) => a[0] - b[0]);
  for (const critter of critters.values()) {
    if (critter.owner === bot.id) continue;
    const power = critterPower(critter.def);
    if (power === 0) continue;
    const gap = dist(bot.p, critter.p) - critter.def.radius;
    if (gap < BOT_MENACE_SIGHT) menaces.push([gap, critter, power]);
  }
  menaces.sort((a, b) => a[0] - b[0]);
  slots.fill(null);
  for (let i = 0; i < 3 && i < near.length; i++) slots[SLOT.player + i] = near[i][1];
  for (let i = 0; i < 2 && i < menaces.length; i++) slots[SLOT.menace + i] = menaces[i][1];
  for (let i = 0; i < farms.length; i++) slots[SLOT.farm + i] = farms[i][1];
  s.focus = slots[SLOT.player] ?? slots[SLOT.farm];
  const ax = botAxis(bot, now), side = cross(bot.p, ax), reach = shotRange(stats), inReach = Math.min(BOT_RANGE, reach) * 0.95;
  let k = 0;
  const put = (v) => {
    x[k++] = v;
  };
  const flag = (on) => {
    x[k++] = on ? 1 : 0;
  };
  const aim = (v) => {
    const t = v && tangent(bot.p, v);
    x[k++] = t ? dot(t, ax) : 0;
    x[k++] = t ? dot(t, side) : 0;
  };
  const skip = (n) => {
    x.fill(0, k, k + n);
    k += n;
  };
  const hot = (n, on) => {
    x.fill(0, k, k + n);
    x[k + on] = 1;
    k += n;
  };
  const clamp = (v) => Math.max(-1, Math.min(1, v));

  let hurt = 0, ahead = 0;
  for (const hit of bot.hits) if (now - hit.at < BOT_HURT_MS) hurt += hit.n;
  for (const pl of players.values()) if (pl.score > bot.score) ahead++;
  const able = stats.dash > 0 || stats.reflect > 0 || stats.turrets > 0 || stats.grapple > 0 || stats.stasis > 0;
  put(bot.hp / bot.maxHp);
  put(bot.level / LEVEL_CAP);
  put(CLASSES[bot.cls].tier / 2);
  put(Math.min(1, reach / 60));
  put(Math.min(2, (stats.damage * stats.barrels) / 100));
  put(Math.min(2, stats.fireRate / 6));
  put(Math.min(2, stats.shotSpeed / 60));
  put(botStride(bot, now) / 15);
  put(Math.min(2, bot.maxHp / 1000));
  hot(CLASS_KEYS.length, CLASS_KEYS.indexOf(bot.cls));
  flag(stats.stomp > 0);
  flag(stats.dash > 0);
  flag(stats.reflect > 0);
  flag(stats.turrets > 0);
  flag(stats.drones > 0);
  flag(stats.lob > 0);
  flag(stats.grapple > 0);
  flag(stats.charge > 0);
  put(able ? (now >= bot.actAt ? 1 : -1) : 0);
  flag(botCanJump(bot, now));
  flag(bot.y > 0);
  flag(swimming(bot));
  flag(s.diving);
  flag(botCanDive(bot, now));
  flag(shielded(bot, now));
  flag(isProtected(bot, now));
  put(1 - slowed(bot, now));
  flag(bot.burn);
  flag(inSprings(bot.p));
  put(Math.min(1, (now - bot.lastHurt) / 1000 / stats.regenDelay));
  put(Math.min(1, hurt / bot.maxHp));
  flag(now < bot.stasisUntil);
  put(bot.heat);
  put(Math.max(0, Math.min(1, (bot.fireAt - now) / 500)));
  flag(now < bot.dashUntil);
  put(s.skill.aim / 10);
  put(s.skill.dodge);
  put(s.skill.react / 0.5);
  flag(reign.id === bot.id);
  put(reign.id === bot.id ? reign.stage / REIGN.stages : 0);
  put(ahead / Math.max(1, players.size - 1));
  hot(HEADS[HEAD.move], s.mind[HEAD.move]);
  hot(HEADS[HEAD.target], s.mind[HEAD.target]);
  flag(s.mind[HEAD.fire] > 0);
  flag(bot.piloting);

  for (let i = 0; i < 3; i++) {
    if (i >= near.length) {
      skip(PLAYER_IN);
      continue;
    }
    const [gap, pl] = near[i], to = tangent(bot.p, pl.p), back = tangent(pl.p, bot.p);
    const rel = [pl.vel[0] - bot.vel[0], pl.vel[1] - bot.vel[1], pl.vel[2] - bot.vel[2]];
    flag(true);
    put(gap / BOT_SIGHT);
    aim(pl.p);
    put(pl.hp / pl.maxHp);
    put(Math.tanh(Math.log(pl.maxHp / bot.maxHp)));
    put(Math.tanh((pl.level - bot.level) / 5));
    put(Math.min(1, shotRange(pl.stats) / 60));
    put(Math.min(2, (pl.stats.damage * pl.stats.barrels) / 100));
    put(Math.min(2, pl.stats.fireRate / 6));
    put(botStride(pl, now) / 15);
    flag(shielded(pl, now));
    flag(now - pl.firedAt < 500);
    put(back && pl.f ? dot(pl.f, back) : 0);
    flag(pl.y > STOMP_HOP);
    flag(swimming(pl));
    flag(pl.id === reign.id || isGiant(pl) || (timedIs('bounty') && timed.target === pl.id));
    put(to ? clamp((-R * dot(rel, to)) / 15) : 0);
    put(to ? clamp((R * dot(rel, cross(bot.p, to))) / 15) : 0);
    flag(gap <= inReach);
    hot(CLASS_KEYS.length, CLASS_KEYS.indexOf(pl.cls));
    flag(grudge(bot, pl, now));
  }

  for (let i = 0; i < 2; i++) {
    if (i >= menaces.length) {
      skip(MENACE_IN);
      continue;
    }
    const [gap, critter, power] = menaces[i];
    flag(true);
    put(gap / BOT_MENACE_SIGHT);
    aim(critter.p);
    put(Math.min(2, power / 60));
    put(Math.min(1, critter.hp / 800));
  }

  for (let i = 0; i < 4; i++) {
    if (i >= farms.length) {
      skip(FARM_IN);
      continue;
    }
    const [, thing, gap, wild] = farms[i], { def } = thing;
    flag(true);
    put(Math.min(1.5, gap / 40));
    aim(thing.p);
    put(thing.hp / def.hp);
    put(Math.min(1, def.xp / 400));
    put(Math.min(2, def.xp / def.hp));
    flag(wild);
    put(wild ? Math.min(2, critterPower(def) / 60) : 0);
    flag(gap <= inReach);
    flag(wild && thing.id === goldenId);
  }

  const shot = s.incoming;
  flag(shot);
  put(shot ? Math.min(1, shot.tau / BOT_SHELL_S) : 0);
  aim(shot && shot.away);
  flag(shot && shot.shell);
  flag(shot && !shot.shell && botClears(bot, shot));

  const water = nearestWater(bot.p), peril = nearestPeril(bot.p);
  flag(water);
  put(water ? dist(bot.p, water) / BOT_WATER_RANGE : 1);
  aim(water);
  put(dist(bot.p, lm.springs) / (2 * R));
  aim(lm.springs);
  put(Math.min(1, dist(bot.p, lm.crown) / 40));
  aim(lm.crown);
  put(Math.min(1, Math.max(0, dist(bot.p, lm.volcano) - LAVA_KEEPOUT) / 20));
  aim(lm.volcano);
  flag(peril);
  put(peril ? Math.max(0, Math.min(1, peril[0] / 10)) : 1);
  aim(peril && peril[1]);
  flag(hazardAt(bot.p));

  const hill = timedIs('hill'), hole = timedIs('blackhole'), docked = ship && ship.state === 2, golden = critters.get(goldenId);
  flag(hill);
  flag(hill && dist(bot.p, timed.p) <= EVENTS.hill.radius);
  put(hill ? dist(bot.p, timed.p) / (2 * R) : 0);
  aim(hill && timed.p);
  flag(hole);
  put(hole ? Math.min(1, dist(bot.p, timed.p) / 60) : 0);
  aim(hole && timed.p);
  flag(docked);
  put(docked ? dist(bot.p, ship.p) / (2 * R) : 0);
  aim(docked && ship.p);
  flag(golden);
  put(golden ? dist(bot.p, golden.p) / (2 * R) : 0);
  aim(golden && golden.p);
  flag(timedIs('bounty') && timed.target === bot.id);
  flag(timedIs('potato') && timed.target === bot.id);
  flag(isGiant(bot));
  flag(timedIs('giant') && timed.target !== bot.id);
  flag(timedIs('flood'));
  flag(eclipsed());
  skip(1);
  flag(timedIs('fog'));
  flag(events.active === 'meteor' || timedIs('erupt') || timedIs('swarm'));
  flag(boss);
  if (k !== N_IN) throw new Error(`bot senses fill ${k} inputs, the brain expects ${N_IN}`);

  const armed = slots.some(Boolean) && (bot.piloting || (!inSprings(bot.p) && !swimming(bot)));
  mask.fill(1);
  for (let i = 1; i < SLOTS; i++) mask[HEAD_OFFSET[HEAD.target] + i] = slots[i] ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.fire] + 1] = armed ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.fire] + 2] = mask[HEAD_OFFSET[HEAD.fire] + 3] = armed && stats.charge > 0 ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.jump] + 1] = botCanJump(bot, now) ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.act] + 1] = able && now >= bot.actAt && !inSprings(bot.p) && (!swimming(bot) || stats.grapple > 0) && !s.diving && !bot.piloting ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.dive] + 1] = botCanDive(bot, now) ? 1 : 0;
}

function botThink(bot, now) {
  const s = bot.bot, { brain } = s;
  botSense(bot, now);
  if (!brain.record) {
    decide(brain.net, sense, mask, 0, s.mind, Math.random, brain.sharp);
    return;
  }
  const i = book.n++;
  book.obs.set(sense, i * N_IN);
  book.mask.set(mask, i * N_LOGITS);
  book.logp[i] = decide(brain.net, sense, mask, 0, s.mind, Math.random);
  book.acts.set(s.mind, i * N_HEADS);
  book.val[i] = brain.net.value;
  book.next[i] = -1;
  book.done[i] = 0;
  if (s.step >= 0) {
    book.rew[s.step] = s.rew;
    book.next[s.step] = i;
  }
  s.rew = 0;
  s.step = i;
}

function botClose(bot, done, bonus = 0) {
  const s = bot.bot;
  if (s.step < 0) return;
  book.rew[s.step] = s.rew + bonus;
  book.done[s.step] = done;
  s.step = -1;
  s.rew = 0;
}

function botMove(bot, heading, dt, now, allowed) {
  const speed = botStride(bot, now) * (now < bot.dashUntil ? ABILITY.dash.speed : 1);
  const step = heading && walk(bot.bot.walker, bot.p, heading, (speed * dt) / R, dt, allowed);
  bot.mv = step ? 1 : 0;
  if (!step) return;
  bot.p = pushOutOfNodes(step.pos, BOT_BODY);
}

function leadPoint(bot, target, speed) {
  if (!target.vel) return target.p;
  let at = target.p;
  for (let i = 0; i < 2; i++) {
    const t = dist(bot.p, at) / speed;
    at = unit([target.p[0] + target.vel[0] * t, target.p[1] + target.vel[1] * t, target.p[2] + target.vel[2] * t]) ?? target.p;
  }
  return at;
}

function coverBetween(from, line, gap, r) {
  if (r > coverReach) {
    coverReach = Math.max(GRID_REACH, r + 0.1);
    coverGrid = buildNodeGrid(coverReach + COVER_STEP / 2);
  }
  const stamp = ++coverStamp, end = R * Math.asin(Math.min(1, gap / R));
  for (let s = 0; s < end + COVER_STEP; s += COVER_STEP) {
    for (const node of coverGrid[cellOf(advance(from, line, s / R))]) {
      if (node.coverStamp === stamp || node.hp <= 0) continue;
      node.coverStamp = stamp;
      const wx = node.p[0] - from[0], wy = node.p[1] - from[1], wz = node.p[2] - from[2];
      const along = (wx * line[0] + wy * line[1] + wz * line[2]) * R;
      if (along < SHOT_LEAD || along > gap - 1) continue;
      const up = (wx * from[0] + wy * from[1] + wz * from[2]) * R, reach = node.def.radius + r;
      if ((wx * wx + wy * wy + wz * wz) * R * R - along * along - up * up < reach * reach) return true;
    }
  }
  return false;
}

function botArc(bot, at) {
  const { stats } = bot, reach = shotRange(stats);
  const line = tangent(bot.p, at), gap = dist(bot.p, at);
  if (!line || !coverBetween(bot.p, line, gap, stats.shotRadius)) return 0;
  const flat = (gap - SHOT_LEAD + BOT_ARC_PAST) / reach;
  return flat >= Math.cos(MAX_ELEVATION) && flat < 1 ? Math.acos(flat) : 0;
}

// The gun sight: the direction and elevation that land a shot on a moving target.
function botAim(bot, target) {
  const { stats } = bot, reach = shotRange(stats);
  if (stats.lob > 0) {
    const at = leadPoint(bot, target, stats.shotSpeed * ABILITY.lob.speed), line = tangent(bot.p, at);
    const wanted = (dist(bot.p, at) - SHOT_LEAD) / reach, flat = Math.min(1, Math.max(Math.cos(MAX_ELEVATION), wanted));
    return line && { line, e: Math.acos(flat) };
  }
  let at = leadPoint(bot, target, stats.shotSpeed), e = botArc(bot, at);
  if (e > 0) {
    at = leadPoint(bot, target, stats.shotSpeed * Math.cos(e));
    e = Math.acos(Math.min(1, Math.max(Math.cos(MAX_ELEVATION), (dist(bot.p, at) - SHOT_LEAD + BOT_ARC_PAST) / reach)));
  }
  const line = tangent(bot.p, at);
  return line && { line, e };
}

function botDive(bot, now, wanted) {
  const s = bot.bot;
  if (s.diving) {
    if (now < s.diving && swimming(bot)) return;
    s.diving = 0;
    Object.assign(bot, { y: 0, under: false, surfacedAt: now });
    return;
  }
  if (!wanted || !botCanDive(bot, now)) return;
  s.diving = now + SWIM.diveTime * 1000;
  Object.assign(bot, { y: SWIM.diveDepth * diveScale(sizeFor(bot)), under: true, air: null });
}

const GRAPPLE_REACH = [0.95, 0.7, 0.45];

// The farthest safe landing along the bot's heading, or toward its target when it stands still.
function grappleSpot(bot) {
  const line = order.heading ?? (order.target && tangent(bot.p, order.target.p));
  if (!line) return null;
  for (const share of GRAPPLE_REACH) {
    const p = advance(bot.p, line, (share * ABILITY.grapple.range) / R);
    if (heightAt(p) >= SWIM.depth + sea + 0.1 && !hazardAt(p)) return p;
  }
  return null;
}

function botAct(bot, now) {
  if (bot.stats.grapple === 0) return act(bot, now);
  const spot = grappleSpot(bot);
  if (spot) act(bot, now, spot);
}

function zipStep(pl, now) {
  const { zip } = pl, t = Math.min(1, (now - zip.at) / (zip.until - zip.at)), line = tangent(zip.from, zip.to);
  pl.p = line ? advance(zip.from, line, (t * dist(zip.from, zip.to)) / R) : zip.to;
  pl.y = 4 * ABILITY.grapple.height * t * (1 - t);
  pl.mv = 1;
  return t >= 1;
}

function botZip(bot, now) {
  if (!zipStep(bot, now)) return;
  bot.p = pushOutOfNodes(bot.zip.to, BOT_BODY);
  bot.y = 0;
  bot.zip = null;
}

function botBody(bot, now, dt) {
  const s = bot.bot;
  if (bot.zip) {
    botZip(bot, now);
  } else {
    botDive(bot, now, order.dive);
    if (order.jump && botCanJump(bot, now)) fly(bot, bot.stats.jump, JUMP_GRAVITY, now);
    if (order.act) botAct(bot, now);
    if (!bot.zip) botMove(bot, order.heading, dt, now, order.allowed);
  }
  const sight = order.target && botAim(bot, order.target);
  if (sight) {
    bot.f = rotate(bot.p, sight.line, (Math.random() * 2 - 1) * s.skill.aim * DEGREE);
    if (order.fire) fire(bot, bot.f, sight.e, now, order.charge, dist(bot.p, order.target.p) < shotRange(bot.stats));
  } else if (order.heading) {
    bot.f = order.heading;
  }
}

function mindOrder(bot, now) {
  const s = bot.bot, m = s.mind, slot = s.slots[m[HEAD.target]];
  order.heading = m[HEAD.move] > 0 ? rotate(bot.p, botAxis(bot, now), ((m[HEAD.move] - 1) * 2 * Math.PI) / MOVES) : null;
  order.allowed = hazardAt(bot.p) ? anywhere : safeGround;
  order.target = slot && botLive(slot, now) ? slot : null;
  order.fire = m[HEAD.fire] > 0;
  order.charge = CHARGES[m[HEAD.fire]];
  order.jump = m[HEAD.jump] === 1;
  order.act = m[HEAD.act] === 1;
  order.dive = m[HEAD.dive] === 1;
}

// Inside a golem's slam circle the body runs straight out, and jumps over the quake when it cannot get out in time.
function botBrace(bot, now) {
  if (bot.piloting) return;
  for (const critter of slams) {
    if (critter.owner === bot.id) continue;
    const at = slamAt(critter), out = critter.def.slam.radius + bot.radius - dist(bot.p, at), toward = tangent(bot.p, at);
    if (out + BOT_SLAM_GAP <= 0 || !toward) continue;
    const tau = (critter.smash.until - now) / 1000;
    order.heading = [-toward[0], -toward[1], -toward[2]];
    order.allowed = anywhere;
    if (out > botStride(bot, now) * tau && botCanJump(bot, now) && tau <= bot.stats.jump / JUMP_GRAVITY && botClears(bot, { tau, alt: JUMP_DODGE, r: 0 })) order.jump = true;
    return;
  }
}

function botTick(bot, now, dt) {
  const s = bot.bot;
  if (timedIs('blackhole') && !bot.piloting) bot.p = pushOutOfNodes(holePull(bot.p, botStride(bot, now), dt), BOT_BODY);
  if (!bot.zip && !s.diving) fall(bot, now);
  if (canAscend(bot)) ascend(bot, now);
  if (bot.piloting === 'moon') act(bot, now);
  if (bot.evo) evolve(bot, pickOne(bot.evo));
  if (bot.offer) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  s.incoming = botIncoming(bot, now);
  if ((s.thinkIn -= dt) <= 0) {
    s.thinkIn += s.skill.react;
    botThink(bot, now);
  }
  mindOrder(bot, now);
  botBrace(bot, now);
  botBody(bot, now, dt);
}

function simulate(now, dt) {
  respawnNodes(now);
  mendNodes(now, dt);
  burnFuses(now);
  for (const pl of players.values()) {
    if (pl.dead && pl.bot && now >= pl.respawnAt) {
      respawn(pl, now);
      Object.assign(pl.bot, { diving: 0, thinkIn: 0 });
      pl.bot.mind.fill(0);
    }
    regenerate(pl, now, dt);
    pl.flow = pl.stats.momentum > 0 && pl.mv && !pl.piloting && !pl.dead ? Math.min(1, pl.flow + dt / ABILITY.momentum.build) : 0;
    if (pl.burn && !pl.dead) smoulder(pl, dt, (owner, n) => hurtPlayer(pl, n, owner, now));
    if (pl.dead) continue;
    if (!pl.bot) bodyTick(pl, now);
    trackMotion(pl, dt);
    if (pl.bot && (CLI || conns.size)) botTick(pl, now, dt);
    if (pl.dashing && now >= pl.dashUntil) {
      pl.dashing = false;
      stomp(pl, now);
    }
    if (pl.drones.length) droneTick(pl, now, dt);
  }
  if (arena.world && (CLI || conns.size)) {
    tickReign(now, dt);
    refillCritters(dt);
    tickCritters(now, dt);
    tickEvents(now, dt);
    spitLava(now, dt);
  } else if (CLI) {
    if (arena.wild) refillCritters(dt);
    tickCritters(now, dt);
  }
  sweepShots(now);
  if (++tickCount % HAZARD_TICKS === 0) hazards(now);
  if (conns.size && tickCount % SNAPSHOT_TICKS === 0) broadcast(snapshot(now));
  flushMe(now);
}

function tick() {
  const now = clock.now();
  const dt = Math.min(0.25, (now - lastTick) / 1000);
  lastTick = now;
  // ws has no public cork, so batch each tick's sends into one write per socket through its underlying socket.
  const sockets = [...conns].map((conn) => conn.ws._socket);
  for (const socket of sockets) socket.cork();
  simulate(now, dt);
  for (const socket of sockets) socket.uncork();
}

function upkeep() {
  const now = performance.now();
  for (const conn of conns) {
    if (now - conn.lastSeen > SILENT_MS) {
      drop(conn);
    } else if (now - conn.lastPing >= PING_MS) {
      conn.lastPing = now;
      conn.ws.ping();
    }
  }
  if (rosterDirty) broadcastRoster();
  const top = players.get(reign.id);
  if (top) {
    const step = REIGN.steps[Math.min(reign.stage, REIGN.stages - 1)];
    const into = Math.min(step, top.score - reign.base - reignFloor(reign.stage));
    const moonIn = moonFreeAt ? Math.ceil((moonFreeAt - clock.now()) / 1000) : undefined;
    broadcast({ t: 'reign', id: top.id, name: top.name, stage: reign.stage, into, step, moonIn });
  }
}

function countByType(things) {
  const counts = {};
  for (const thing of things) counts[thing.type] = (counts[thing.type] || 0) + 1;
  return Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(', ');
}

function startWorld() {
  rebalanceBots();
  const firstBot = players.values().next().value;
  if (firstBot) botSense(firstBot, clock.now());
  populateCritters();
  setInterval(tick, TICK_MS);
  setInterval(upkeep, 1000);
}

function pack(file, data) {
  fs.writeFileSync(file, data);
  fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }));
  fs.writeFileSync(`${file}.gz`, zlib.gzipSync(data, { level: 9 }));
}

// Players get hashed, precompressed files from build/www and build/root; source maps go to build/maps, which is never served.
async function bundle(esbuild) {
  const [www, root, maps] = ['www', 'root', 'maps'].map((dir) => path.join(BUILD, dir));
  for (const dir of [www, root, maps]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  const { outputFiles, metafile } = await esbuild.build({ ...BUNDLE, outdir: www, entryNames: '[name]-[hash]', sourcemap: 'external', write: false, metafile: true });
  await esbuild.stop();
  for (const file of outputFiles) {
    if (file.path.endsWith('.map')) fs.writeFileSync(path.join(maps, path.basename(file.path)), file.contents);
    else pack(file.path, file.contents);
  }
  const entry = Object.keys(metafile.outputs).find((out) => metafile.outputs[out].entryPoint === 'public/main.js');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  if (!page.includes('"/build/main.js"')) throw new Error('public/index.html no longer loads /build/main.js');
  const preloads = metafile.outputs[entry].imports.filter((dep) => dep.kind === 'import-statement').map((dep) => `<link rel="modulepreload" href="/build/${path.basename(dep.path)}">`);
  pack(path.join(root, 'index.html'), Buffer.from(page.replace('"/build/main.js"', `"/build/${path.basename(entry)}"`).replace('</head>', `${preloads.join('')}</head>`)));
  pack(path.join(root, 'style.css'), fs.readFileSync(path.join(ROOT, 'public', 'style.css')));
}

async function startServer() {
  const [{ default: esbuild }, { default: sirv }] = await Promise.all([import('esbuild'), import('sirv')]);
  if (DEV) await (await esbuild.context({ ...BUNDLE, outdir: path.join(BUILD, 'dev'), sourcemap: 'linked' })).watch();
  else await bundle(esbuild);
  const serve = (dir, options = {}) => sirv(path.join(ROOT, dir), {
    etag: true, ...(DEV ? { dev: true } : { brotli: true, gzip: true, maxAge: 0 }), ...options, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });
  STATIC = [
    ['/build/', DEV ? serve('build/dev') : serve('build/www', { maxAge: 31536000, immutable: true })],
    ['/vendor/fonts/', serve('node_modules/@fontsource-variable/dynapuff/files')],
    ['/vendor/fonts/', serve('node_modules/@fontsource-variable/nunito/files')],
    ['/shared/', serve('shared')],
    ...(DEV ? [] : [['/', serve('build/root')]]),
    ['/', serve('public')],
  ];
  const server = http.createServer(onRequest);
  server.on('upgrade', onUpgrade);
  server.listen(PORT, HOST, () => {
    console.log(`Moonlet on http://${HOST}:${PORT} (seed ${SEED})`);
    console.log(`${nodes.length} nodes: ${countByType(nodes)}`);
    startWorld();
    console.log(`${critters.size} critters: ${countByType(critters.values())}`);
  });
}

function startRoom() {
  let reported = 0;
  process.on('message', (m, socket) => {
    if (m.t === 'upgrade' && socket) onUpgrade({ method: 'GET', url: m.url, headers: m.headers }, socket, Buffer.from(m.head, 'base64'));
    if (m.t === 'closing') broadcast({ t: 'closing', s: Math.round(m.ms / 1000) });
  });
  process.on('disconnect', () => process.exit(0));
  startWorld();
  setInterval(() => {
    const n = humanCount();
    if (n !== reported) process.send({ t: 'humans', n: (reported = n) });
  }, 1000);
  process.send({ t: 'ready', seed: SEED });
}

function resetArena() {
  players.clear();
  shots.clear();
  critters.clear();
  slams.clear();
  zones.clear();
  fuses.clear();
  critterQueue.length = 0;
  for (const post of posts) Object.assign(post, { critter: null, left: 0 });
  for (const node of nodes) Object.assign(node, { hp: node.def.hp, lucky: arena.world && rollLucky(node), fuse: null, respawnAt: 0 });
  boss = null;
  moonFreeAt = 0;
  ship = null;
  meteor = null;
  timed = null;
  goldenId = 0;
  bubbles = [];
  geyserRest.fill(0);
  sea = 0;
  falling.length = 0;
  Object.assign(reign, { id: 0, base: 0, stage: 0, pods: [], woke: false });
  Object.assign(events, { wait: EVENT_FIRST, order: [...EVENT_CYCLE], index: 0, active: null });
  for (const table of Object.values(tally)) for (const key of Object.keys(table)) delete table[key];
}

function step() {
  clock.ms += TICK_MS;
  simulate(clock.ms, TICK_MS / 1000);
}

function outfit(bot, cls, level, cards = true) {
  Object.assign(bot, { cls, level, pending: Array(cards ? level - 1 : 0).fill(false) });
  refreshStats(bot);
  for (openOffer(bot); bot.offer;) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  setProgress(bot);
  bot.hp = bot.maxHp;
}

function duelist({ cls, level, cards = true, ideal = false, brain = HOUSE_BRAIN, skill = BOT_SKILL }, spot) {
  const bot = addBot(clock.ms, brain, skill);
  Object.assign(bot, { p: spot.slice(), frozen: true });
  Object.assign(bot, { was: bot.p, f: tangent(bot.p, Math.abs(bot.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) });
  outfit(bot, cls, level, cards);
  if (ideal) prepare(bot);
  return bot;
}

const RAISE_MIX = Object.entries(CRITTERS).filter(([type, def]) => RAISABLE.has(type) && def.count > 0);

function prepare(bot) {
  const { stats } = bot, near = () => {
    for (;;) {
      const p = scatter(bot.p, 4);
      if (onLand(p) && dist(p, bot.p) > 1.5) return p;
    }
  };
  for (let i = 0; i < stats.raise; i++) {
    let roll = Math.random() * RAISE_MIX.reduce((sum, [, def]) => sum + def.count, 0), type = RAISE_MIX[0][0];
    for (const [id, def] of RAISE_MIX) {
      roll -= def.count;
      if (roll < 0) {
        type = id;
        break;
      }
    }
    spawnCritter(type, near(), { owner: bot.id, minion: true, life: ABILITY.minion.life });
  }
  for (let i = 0; i < stats.turrets; i++) spawnCritter('turret', near(), { owner: bot.id, life: ABILITY.turret.life });
}

function duelSpots() {
  for (;;) {
    const a = pickOne(spawnPoints);
    const near = spawnPoints.filter((p) => dist(a, p) >= DUEL_SPREAD[0] && dist(a, p) <= DUEL_SPREAD[1]);
    if (near.length) return [a, pickOne(near)];
  }
}

function playDuel(first, second) {
  resetArena();
  const [here, there] = duelSpots();
  const a = duelist(first, here), b = duelist(second, there);
  const start = clock.ms;
  while (!a.dead && !b.dead && clock.ms - start < DUEL_LIMIT_S * 1000) step();
  return { winner: a.dead === b.dead ? null : a.dead ? 1 : 0, seconds: (clock.ms - start) / 1000 };
}

function series(a, b, games) {
  const wins = [0, 0], lengths = [];
  let draws = 0;
  for (let game = 0; game < games; game++) {
    const swap = game % 2 === 1;
    const { winner, seconds } = playDuel(swap ? b : a, swap ? a : b);
    lengths.push(seconds);
    if (winner === null) draws++;
    else wins[swap ? 1 - winner : winner]++;
  }
  lengths.sort((x, y) => x - y);
  const mean = lengths.reduce((sum, x) => sum + x, 0) / games;
  return { wins, draws, rate: (wins[0] + draws / 2) / games, mean: r2(mean), median: lengths[Math.floor(games / 2)] };
}

function fighter(text) {
  const [cls, level] = String(text).split(':');
  if (!Object.hasOwn(CLASSES, cls) || !Number.isInteger(Number(level)) || level < 1 || level > LEVEL_CAP) {
    throw new Error(`expected CLASS:LEVEL with a level from 1 to ${LEVEL_CAP}, got ${text}`);
  }
  return { cls, level: Number(level) };
}

function count(name) {
  const n = Number(option(name));
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} needs a whole number above 0`);
  return n;
}

const percent = (rate) => `${Math.round(rate * 100)}%`;
const pad = (text, width) => String(text).padStart(width);

function runDuel() {
  const at = ARGV.indexOf('--duel'), a = fighter(ARGV[at + 1]), b = fighter(ARGV[at + 2]), games = count('games');
  const { wins, draws, mean, median } = series(a, b, games);
  console.log(JSON.stringify({
    a: a.cls, levelA: a.level, b: b.cls, levelB: b.level, games, winsA: wins[0], winsB: wins[1], draws,
    meanSeconds: mean, medianSeconds: median,
  }));
}

function runMatrix() {
  const level = count('matrix'), games = count('games');
  const tier = EVOLVE_LEVELS.filter((gate) => level >= gate).length;
  const classes = CLASS_KEYS.filter((id) => CLASSES[id].tier === tier);
  const half = classes.map(() => []), decided = classes.map(() => []), drawn = classes.map(() => []), odd = [];
  for (let i = 0; i < classes.length; i++) {
    for (let j = i; j < classes.length; j++) {
      const { wins, draws, rate, mean } = series({ cls: classes[i], level }, { cls: classes[j], level }, games);
      const fights = wins[0] + wins[1];
      half[i][j] = rate;
      half[j][i] = i === j ? rate : 1 - rate;
      decided[i][j] = fights ? wins[0] / fights : 0.5;
      decided[j][i] = i === j || !fights ? decided[i][j] : wins[1] / fights;
      drawn[i][j] = drawn[j][i] = draws / games;
      if (rate >= 0.4 && rate <= 0.6) continue;
      const [winner, loser, won, lost] = rate > 0.5 ? [i, j, wins[0], wins[1]] : [j, i, wins[1], wins[0]];
      odd.push(`${classes[winner]} beats ${classes[loser]} ${percent(Math.max(rate, 1 - rate))} (${won} wins, ${lost} losses, ${draws} draws, mean fight ${mean} s)`);
    }
  }
  const width = Math.max(...classes.map((id) => id.length)) + 1;
  const table = (title, cells) => {
    console.log(title);
    console.log(pad('', width) + classes.map((id) => pad(id, width)).join(''));
    for (const [i, id] of classes.entries()) console.log(pad(id, width) + cells[i].map((rate) => pad(percent(rate), width)).join(''));
  };
  console.log(`level ${level}, ${games} games per pair, row against column`);
  table('win rate, a draw counting as half a win:', half);
  table('win rate among fights that ended in a knockout:', decided);
  table('share of fights that hit the 90 s limit:', drawn);
  console.log(odd.length ? `outside 40% to 60% (draw as half a win):\n  ${odd.join('\n  ')}` : 'every pair is inside 40% to 60%');
}

function runGap() {
  const cls = option('gap'), games = count('games');
  if (!Object.hasOwn(CLASSES, cls)) throw new Error(`unknown class ${cls}`);
  console.log(`${cls}, ${games} games per pair, win rate of the higher level (a draw counts as half a win)`);
  for (const [low, high] of GAP_PAIRS) {
    const { rate, draws, mean } = series({ cls, level: high }, { cls, level: low }, games);
    console.log(`  level ${pad(high, 2)} v ${pad(low, 2)}: ${pad(percent(rate), 4)}  (draws ${draws}, mean fight ${mean} s)`);
  }
}

function runFfa() {
  const minutes = count('ffa'), runs = count('runs');
  const total = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {}, causes: {}, harm: {} }, ended = {}, led = {};
  for (let run = 0; run < runs; run++) {
    resetArena();
    populateCritters();
    const bots = Array.from({ length: FFA_BOTS }, () => addBot(clock.ms));
    const start = clock.ms;
    while (clock.ms - start < minutes * 60000) {
      step();
      for (const bot of bots) bump(tally.minutes, bot.cls, TICK_MS / 60000);
    }
    for (const [name, table] of Object.entries(tally)) for (const [cls, n] of Object.entries(table)) bump(total[name], cls, n);
    for (const bot of bots) {
      const row = (ended[bot.cls] ??= { bots: 0, level: 0, score: 0, to10: [], to20: [] });
      row.bots++;
      row.level += bot.level;
      row.score += bot.score;
      if (bot.at10) row.to10.push((bot.at10 - start) / 60000);
      if (bot.at20) row.to20.push((bot.at20 - start) / 60000);
    }
    bump(led, bots.reduce((best, bot) => (bot.score > best.score ? bot : best)).cls);
  }
  const mean = (list) => (list.length ? (list.reduce((sum, x) => sum + x, 0) / list.length).toFixed(1) : '-');
  const head = ['class', 'chosen', 'ended', 'level', 'score', 'kos', 'deaths', 'xp/min', 'to 10', 'to 20', 'leader'];
  console.log(`${runs} runs of ${minutes} simulated minutes, ${FFA_BOTS} bots, full world`);
  console.log('kos, deaths and xp/min count what happened while a bot was that class; level, score and the minutes to level 10 and 20 are for bots that ended as that class');
  console.log(head.map((text) => pad(text, 9)).join(''));
  for (const cls of CLASS_KEYS) {
    const row = ended[cls] ?? { bots: 0, level: 0, score: 0, to10: [], to20: [] };
    const each = (n) => (row.bots ? (n / row.bots).toFixed(1) : '-');
    console.log([
      cls, total.chosen[cls] || 0, row.bots, each(row.level), row.bots ? Math.round(row.score / row.bots) : '-',
      total.kills[cls] || 0, total.deaths[cls] || 0, total.minutes[cls] ? Math.round((total.xp[cls] || 0) / total.minutes[cls]) : '-',
      mean(row.to10), mean(row.to20), percent((led[cls] || 0) / runs),
    ].map((text) => pad(text, 9)).join(''));
  }
  const tens = Object.values(total.minutes).reduce((sum, n) => sum + n, 0) / 10, rate = (n) => (n / tens).toFixed(2);
  const causes = Object.entries(total.causes).sort((a, b) => b[1] - a[1]), harm = Object.entries(total.harm).sort((a, b) => b[1] - a[1]);
  console.log(`deaths per 10 bot minutes: ${rate(causes.reduce((sum, [, n]) => sum + n, 0))}, by cause: ${causes.map(([cause, n]) => `${cause} ${rate(n)} (${n})`).join(', ')}`);
  console.log(`health bars lost per 10 bot minutes: ${harm.map(([cause, n]) => `${cause} ${rate(n)}`).join(', ')}`);
}

const SPOT_NEAR = [8, 15];
const SPOT_SAMPLES = 24;
let spotKinds = null;

function classifySpots() {
  const rows = spawnPoints.map((p) => {
    let wet = 0, trees = 0;
    for (let i = 0; i < SPOT_SAMPLES; i++) if (heightAt(scatter(p, SPOT_NEAR[1])) < SWIM.depth) wet++;
    for (const node of nodes) if (dist(p, node.p) <= SPOT_NEAR[1]) trees++;
    return { p, wet: wet / SPOT_SAMPLES, trees, hot: dist(p, lm.volcano) <= PLACES.volcano.radius + SPOT_NEAR[1] };
  });
  const dry = rows.filter((row) => row.wet === 0 && !row.hot), counts = dry.map((row) => row.trees).sort((a, b) => a - b);
  const sparse = counts[Math.floor(counts.length * 0.25)], dense = counts[Math.floor(counts.length * 0.75)];
  return {
    open: { centers: dry.filter((row) => row.trees <= sparse).map((row) => row.p), ring: SPOT_NEAR },
    water: { centers: rows.filter((row) => row.wet >= 0.25 && !row.hot).map((row) => row.p), ring: SPOT_NEAR },
    volcano: { centers: [lm.volcano], ring: [PLACES.volcano.radius + 2, PLACES.volcano.radius + 12] },
    trees: { centers: dry.filter((row) => row.trees >= dense).map((row) => row.p), ring: SPOT_NEAR },
  };
}

function arenaSpots(kind, n) {
  spotKinds ??= classifySpots();
  const { centers, ring: [near, far] } = spotKinds[kind];
  if (!centers.length) throw new Error(`seed ${SEED} has no ${kind} spots`);
  for (let tries = 0; tries < 400; tries++) {
    const center = pickOne(centers), ring = spawnPoints.filter((p) => dist(p, center) >= near && dist(p, center) <= far);
    const out = [];
    for (let i = 0; i < 60 && out.length < n; i++) {
      const p = pickOne(ring);
      if (p && out.every((q) => (n === 2 ? dist(p, q) >= DUEL_SPREAD[0] && dist(p, q) <= DUEL_SPREAD[1] : dist(p, q) >= 12))) out.push(p);
    }
    if (out.length === n) return out;
  }
  throw new Error(`seed ${SEED}: could not place ${n} fighters at ${kind}`);
}

function arenaGame({ fighters, spot, wild = false, limit = DUEL_LIMIT_S }) {
  resetArena();
  arena.wild = wild;
  if (wild) populateCritters();
  const bots = arenaSpots(spot, fighters.length).map((p, i) => duelist(fighters[i], p));
  const order = [], start = clock.ms;
  while (clock.ms - start < limit * 1000) {
    step();
    for (const bot of bots) {
      if (!bot.dead || order.includes(bot)) continue;
      order.push(bot);
      bot.respawnAt = Infinity;
    }
    if (bots.length - order.length <= 1) break;
  }
  const alive = bots.filter((bot) => !order.includes(bot)), places = bots.map(() => 0);
  order.forEach((bot, i) => { places[bots.indexOf(bot)] = bots.length - i; });
  for (const bot of alive) places[bots.indexOf(bot)] = (1 + alive.length) / 2;
  return { seconds: r2((clock.ms - start) / 1000), places, kos: bots.map((bot) => bot.kos), dealt: bots.map((bot) => Math.round(bot.dealt)), hp: bots.map((bot) => (bot.dead ? 0 : r2(bot.hp / bot.maxHp))) };
}

function runArena() {
  const games = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (option('rng')) Math.random = mulberry32(Number(option('rng')));
  for (const game of games) console.log(JSON.stringify({ ...game, world: SEED, ...arenaGame(game) }));
}

function runCli() {
  arena.world = CLI === 'ffa';
  const began = performance.now(), start = clock.ms;
  ({ duel: runDuel, matrix: runMatrix, gap: runGap, ffa: runFfa, arena: runArena })[CLI]();
  const real = (performance.now() - began) / 1000, simulated = (clock.ms - start) / 1000;
  console.log(`seed ${SEED}: ${Math.round(simulated)} simulated seconds in ${real.toFixed(1)} real seconds, ${Math.round(simulated / real)} simulated seconds per real second`);
}

const GYM = {
  ffaRoles: ['learn', 'learn', 'learn', 'learn', 'learn', 'learn', 'past', 'past', 'base', 'base'],
  ffaSeconds: 360,
  headStarts: [1, 1, 1, 4, 8, 12, 16, 22],
  duelLevels: [1, 4, 8, 10, 14, 18, 20, 25, 30],
  duelGaps: [0, 0, 0, 0, -3, 3, -6, 6],
  duelFoes: ['base', 'learn', 'learn', 'past'],
  evalLevels: [6, 14, 24],
  focusShare: 0.5,
};
const gym = { kind: null, endAt: 0, pair: null, gamma: 0.995, brains: null };
const randomSkill = () => ({ aim: 2 + Math.random() * 7, dodge: 0.1 + Math.random() * 0.8, react: BOT_THINK_S + Math.random() * 0.2 });
const classesAt = (level) => CLASS_KEYS.filter((id) => CLASSES[id].tier === EVOLVE_LEVELS.filter((gate) => level >= gate).length);
const FOCUS = (option('focus') ?? '').split(',').filter(Boolean);
for (const id of FOCUS) if (!Object.hasOwn(CLASSES, id)) throw new Error(`unknown class ${id}`);
const FOCUS_LEVELS = GYM.duelLevels.filter((level) => classesAt(level).some((id) => FOCUS.includes(id)));
const gymFocused = () => FOCUS.length > 0 && Math.random() < GYM.focusShare;
const gymClass = (level, focused) => {
  const all = classesAt(level), mine = focused ? all.filter((id) => FOCUS.includes(id)) : [];
  return pickOne(mine.length ? mine : all);
};

function gymTruncate() {
  for (const bot of players.values()) {
    if (!bot.bot || bot.bot.step < 0) continue;
    const { slots, focus } = bot.bot, held = slots.slice();
    botSense(bot, clock.ms);
    held.forEach((thing, i) => {
      slots[i] = thing;
    });
    bot.bot.focus = focus;
    botClose(bot, 1, gym.gamma * forward(bot.bot.brain.net, sense));
  }
}

function gymFfa() {
  arena.world = true;
  resetArena();
  populateCritters();
  for (const role of shuffled(GYM.ffaRoles)) {
    const bot = addBot(clock.ms, gym.brains[role], randomSkill()), level = pickOne(GYM.headStarts);
    if (level === 1) continue;
    outfit(bot, gymClass(level, role === 'learn' && gymFocused()), level);
    bot.score = xpTotal(level);
  }
  gym.endAt = clock.ms + GYM.ffaSeconds * 1000;
}

function gymDuel() {
  arena.world = false;
  resetArena();
  const focused = gymFocused(), level = pickOne(focused ? FOCUS_LEVELS : GYM.duelLevels), other = Math.max(1, Math.min(LEVEL_CAP, level + pickOne(GYM.duelGaps)));
  const [here, there] = duelSpots();
  const a = duelist({ cls: gymClass(level, focused), level, brain: gym.brains.learn, skill: randomSkill() }, here);
  const b = duelist({ cls: pickOne(classesAt(other)), level: other, brain: gym.brains[pickOne(GYM.duelFoes)], skill: randomSkill() }, there);
  gym.pair = [a, b];
  gym.endAt = clock.ms + DUEL_LIMIT_S * 1000;
}

function bookRoom(cap) {
  book.n = 0;
  if (book.cap >= cap) return;
  Object.assign(book, {
    cap, obs: new Float32Array(cap * N_IN), mask: new Uint8Array(cap * N_LOGITS), acts: new Uint8Array(cap * N_HEADS),
    logp: new Float32Array(cap), val: new Float32Array(cap), rew: new Float32Array(cap), done: new Uint8Array(cap), next: new Int32Array(cap),
    adv: new Float32Array(cap), ret: new Float32Array(cap),
  });
}

function gymRollout({ w, past, base, samples, gamma, lambda }, kind) {
  gym.brains ??= { learn: { net: makeNet(w), record: true, sharp: 1 }, past: { net: makeNet(past), record: false, sharp: 1 }, base: { net: makeNet(base), record: false, sharp: 1 } };
  setWeights(gym.brains.learn.net, w);
  setWeights(gym.brains.past.net, past);
  gym.gamma = gamma;
  bookRoom(samples + 2 * POPULATION);
  const began = clock.ms;
  if (gym.kind !== kind) {
    gym.kind = kind;
    if (kind === 'ffa') gymFfa();
    else gymDuel();
  }
  for (const bot of players.values()) Object.assign(bot.bot, { rew: 0, step: -1 });
  while (book.n < samples) {
    if (kind === 'ffa' && clock.ms >= gym.endAt) {
      gymTruncate();
      gymFfa();
    } else if (kind === 'duel' && (gym.pair[0].dead || gym.pair[1].dead || clock.ms >= gym.endAt)) {
      const stalled = !gym.pair[0].dead && !gym.pair[1].dead;
      for (const bot of gym.pair) botClose(bot, 1, stalled ? -REWARD.stall : 0);
      gymDuel();
    }
    step();
  }
  gymTruncate();
  const { n, rew, val, done, next, adv, ret, acts } = book;
  let reward = 0, ends = 0, mean = 0, spread = 0;
  for (let i = n - 1; i >= 0; i--) {
    const j = done[i] ? -1 : next[i];
    adv[i] = rew[i] + (j < 0 ? 0 : gamma * val[j]) - val[i] + (j < 0 ? 0 : gamma * lambda * adv[j]);
    ret[i] = adv[i] + val[i];
    reward += rew[i];
    ends += done[i];
    mean += adv[i] / n;
  }
  for (let i = 0; i < n; i++) spread += (adv[i] - mean) ** 2 / n;
  const scale = 1 / (Math.sqrt(spread) + 1e-8);
  for (let i = 0; i < n; i++) adv[i] = (adv[i] - mean) * scale;
  const picks = new Float64Array(N_LOGITS);
  for (let i = 0; i < n; i++) for (let h = 0; h < N_HEADS; h++) picks[HEAD_OFFSET[h] + acts[i * N_HEADS + h]]++;
  let returns = 0;
  for (let i = 0; i < n; i++) returns += ret[i] * ret[i];
  return { kind, n, reward, ends, returns, picks, seconds: (clock.ms - began) / 1000 };
}

function gymGrad({ w, epoch, mb, mbs, cfg }) {
  const { net } = gym.brains.learn, g = new Float64Array(net.w.length);
  const stats = { n: 0, policy: 0, value: 0, entropy: 0, kl: 0, clipped: 0 };
  setWeights(net, w);
  for (let i = 0; i < book.n; i++) {
    if ((Math.imul(i + epoch * 7919, 2654435761) >>> 16) % mbs !== mb) continue;
    accumulate(net, g, book.obs.subarray(i * N_IN, (i + 1) * N_IN), book.mask, i * N_LOGITS, book.acts, i * N_HEADS, book.logp[i], book.adv[i], book.ret[i], cfg, stats);
  }
  return { g: Float32Array.from(g), stats };
}

// `brains` lists weight sets; a side or seat names one by index.
function gymEval({ brains, kind, games, minutes, sides = [0, 1], sharps = [1, 1], skills = [BOT_SKILL, BOT_SKILL], seats }) {
  const nets = brains.map((w) => makeNet(w));
  const brain = (at, sharp) => ({ net: nets[at], record: false, sharp });
  gym.kind = null;
  if (kind === 'duel') {
    const levels = FOCUS.length ? GYM.evalLevels.filter((level) => classesAt(level).some((id) => FOCUS.includes(id))) : GYM.evalLevels;
    const rows = levels.map((level) => ({ level, wins: 0, losses: 0, draws: 0, seconds: 0 })), classes = {};
    arena.world = false;
    for (let game = 0; game < games; game++) {
      const row = rows[game % rows.length], cls = gymClass(row.level, FOCUS.length > 0), swap = game % 2;
      const spec = (k) => ({ cls, level: row.level, brain: brain(sides[k], sharps[k]), skill: skills[k] });
      const { winner, seconds } = playDuel(spec(swap), spec(1 - swap)), tally = (classes[cls] ??= { wins: 0, losses: 0, draws: 0 });
      const key = winner === null ? 'draws' : winner === swap ? 'wins' : 'losses';
      row.seconds += seconds;
      row[key]++;
      tally[key]++;
    }
    return { kind, rows, classes };
  }
  arena.world = true;
  resetArena();
  populateCritters();
  const mixed = kind === 'mix';
  const chairs = shuffled(mixed ? seats : Array.from({ length: FFA_BOTS }, (_, i) => i % 2));
  const bots = chairs.map((seat) => (mixed ? addBot(clock.ms, brain(seat.brain, seat.sharp), seat) : addBot(clock.ms, brain(sides[seat], sharps[seat]), skills[seat])));
  bots.forEach((bot) => Object.assign(bot.bot, { kos: 0, deaths: 0 }));
  for (const start = clock.ms; clock.ms - start < minutes * 60000;) step();
  const top = bots.reduce((best, bot) => (bot.score > best.score ? bot : best));
  const tally = (bot) => ({ n: 1, score: bot.score, level: bot.level, kos: bot.bot.kos, deaths: bot.bot.deaths, top: bot === top ? 1 : 0 });
  if (mixed) return { kind, rows: bots.map((bot, i) => ({ name: chairs[i].name, ...tally(bot) })) };
  const total = (seat, key) => bots.reduce((sum, bot, i) => sum + (chairs[i] === seat ? tally(bot)[key] : 0), 0) / (FFA_BOTS / 2);
  return { kind, top: chairs[bots.indexOf(top)], sides: [0, 1].map((seat) => ({ score: total(seat, 'score'), level: total(seat, 'level'), kos: total(seat, 'kos'), deaths: total(seat, 'deaths') })) };
}

function runWorker() {
  const kind = option('kind');
  if (option('golems')) CRITTERS.golem.count = Number(option('golems'));
  process.on('message', (msg) => {
    if (msg.t === 'rollout') process.send(gymRollout(msg, kind));
    else if (msg.t === 'grad') process.send(gymGrad(msg));
    else if (msg.t === 'eval') process.send(gymEval(msg));
    else if (msg.t === 'quit') process.exit(0);
  });
  process.send({ ready: true });
}

if (CLI === 'worker') runWorker();
else if (CLI) runCli();
else if (ROOM) startRoom();
else startServer();
