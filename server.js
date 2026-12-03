import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  R, TICK_MS, JUMP_DODGE, PLAYER_RADIUS, LEVEL_CAP, EVOLVE_LEVELS, POPULATION, PROTECT_MS, RESPAWN_MS,
  DEATH_LEVEL_KEEP, RARITY_WEIGHTS, UNDERDOG, SHOT_CANCEL, REIGN, ASCEND, DEATH_SCORE_KEEP, STOMP_RADIUS, STOMP_FALLOFF, STOMP_HOP, SWIM, SPAWN_CLEARANCE, LUCKY, maxHpAt, xpNeed, xpTotal, bounty, sizeOf, paceOf, sunDirection, isNight, NODE_TYPES,
  CRITTERS, CRITTER_KEYS, ENRAGE, ABILITY, PLACES, EVENTS, SHOT_KIND, CLASSES, CLASS_KEYS, evolutionsOf,
  classForLevel, CARDS, deriveStats, shotRange, shotPosition, shotAltitude, LAUNCH_FADE, MAX_ELEVATION, PLAYER_HEIGHT, GRAVITY, JUMP_COOLDOWN, AIR_DODGE, mulberry32, makeWorld,
} from './shared/world.js';
import { N_IN, N_HEADS, N_LOGITS, HEADS, HEAD, HEAD_OFFSET, MOVES, SLOTS, NO_LABEL, makeNet, readBrain, forward, decide, accumulate, imitate } from './brain.js';

const ROOT = import.meta.dirname;
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const ARGV = process.argv.slice(2);
const option = (name) => (ARGV.includes(`--${name}`) ? ARGV[ARGV.indexOf(`--${name}`) + 1] : undefined);
const CLI = ['duel', 'matrix', 'gap', 'ffa', 'worker'].find((mode) => ARGV.includes(`--${mode}`));
const SEED = Number(option('seed') || process.env.SEED || Math.floor(Math.random() * 1e6));
if (CLI) Math.random = mulberry32(SEED);
const clock = { ms: 1e6, now: CLI ? () => clock.ms : () => Date.now() };
const arena = { world: true };
const reign = { id: 0, base: 0, stage: 0, huntIn: 0, barrageIn: 0, podIn: 0, pods: [], woke: false };
const falling = [];
const tally = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {} };
const bump = (table, key, n = 1) => {
  table[key] = (table[key] || 0) + n;
};
const XP_SCALE = Number(process.env.XP_SCALE || 1);
const TEST_CLASS = process.env.TEST_CLASS;
const BRAIN_FILE = option('brain') || process.env.BOT_BRAIN;

const MAX_CONNS = 40;
const MAX_PAYLOAD = 16 * 1024;
const MAX_MESSAGES_PER_S = 80;
const MAX_BACKLOG = 1024 * 1024;
const PING_MS = 15000;
const SILENT_MS = 40000;
const SNAPSHOT_TICKS = Math.round(100 / TICK_MS);
const HAZARD_TICKS = Math.round(500 / TICK_MS);

const MOVE_LIMIT = 8;
const DASH_MOVE_LIMIT = 12;
const PILOT_MOVE_LIMIT = 14;
const MIN_JUMP = -1;
const DIVE_Y = -0.5;
const DIVE_SLACK_S = 0.3;
const MAX_JUMP = 40;
const MAX_NAME = 14;
const MAX_BOTS = 9;
const NODE_CLEARANCE = 2;
const LAND_MIN = -0.4;
const ASSIST_MS = 15000;
const ME_HP_MS = 250;
const STOMP_ARM = 0.5;
const STOMP_GAP_MS = 1000;
const STILL_SLACK = 0.2;
const HOLE_REACH = 3;
const HOLE_EXIT = 2.5;
const LAVA_CEILING = 2;
const SHELL_CEILING = 3;
const HAZARD_S = HAZARD_TICKS * TICK_MS / 1000;

const MAX_SHOTS = 3000;
const CLASH_CELLS = Math.floor((2 * R) / 9);
const SHOT_STEP = 0.6;
const SHOT_LEAD = 0.9;
const FIRE_SLACK_MS = 40;
const RAMP_HOLD_MS = 500;
const RAMP_RESET_MS = 600;
const CRIT_SCALE = 2;
const RARE_ONLY = [0, 0, 1];
const PRISM_FAN = 0.35;
const PRISM_DAMAGE = 0.6;
const SLOW_FLOOR = 0.2;

const CRITTER_BODY = 0.5;
const CRITTER_RESPAWN_S = [20, 40];
const SHARD_LIFE = 60;
const PACK = [3, 4];
const PACK_SPREAD = 2.5;
const GOLEM_FLOOR = 2.2;
const GOLEM_SPAWN_FLOOR = 2.5;
const TOUCH_GAP_S = 0.8;
const JINK_S = 0.3;
const BURST_GAP_S = 0.15;
const SPIT_BAND = [10, 16];
const MINION_LEASH = 8;
const WARDEN_LEASH = 12;
const WARDEN_GAP = 3.5;
const RAISABLE = new Set(['blob', 'hopper', 'spitter', 'golem', 'sentinel', 'warden', 'popper', 'charger']);
const CRITTER_HABITS = {
  blob: { pace: 0.4, go: [2, 4], rest: [0.5, 2], turn: 1.2, jink: 0 },
  hopper: { pace: 1, go: [0.25, 0.5], rest: [0.3, 1], turn: Math.PI, jink: 0.7 },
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
const BOSS_XP_FLOOR = 50;
const TIMED = new Set(['swarm', 'gravity', 'eclipse', 'bounty', 'hill', 'flood', 'rush', 'erupt', 'tiny', 'shuffle', 'fog', 'potato', 'blackhole', 'giant']);
const FIREBALL = { id: 0, name: 'a fireball' };
const FIREBALL_BURN_S = 3;
const FIREBALL_NEAR = 10;
const RUSH_REGROW_MS = 4000;
const POD_WARN_MS = 1000;
const HUNT_PACKS = 3;
const BOT_ERRAND_RANGE = 120;
const BOT_VANISH_GAP = 12;
const MOON = { id: 0, name: 'the Moon' };
const METEOR = { id: 0, name: 'a meteor' };
const LAVA = { id: 0, name: 'the lava' };
const FIRE = { id: 0, name: 'the fire' };
const WRECK = { id: 0, name: 'the ship' };
const HOLE = { id: 0, name: 'the black hole' };

const BOT_NAMES = Array.from('ABCDEFGHIJKLMNOPQRSTUVWX', (letter) => `Explorer ${letter}`);
const BOT_THREAT_RANGE = 6;
const BOT_BODY = 0.4;
const DEGREE = Math.PI / 180;
const BOT_THINK_S = 0.2;
const BOT_SKILL = { aim: CLI ? 3 : 8, dodge: 0.3, react: BOT_THINK_S };
const BOT_TIERS = {
  rookie: { aim: 11, dodge: 0.1, react: 0.4, sharp: 1, brain: false },
  regular: { aim: 8, dodge: 0.3, react: 0.3, sharp: 1, brain: false },
  veteran: { aim: 6, dodge: 0.45, react: 0.25, sharp: 1, brain: true },
  ace: { aim: 3.5, dodge: 0.7, react: 0.2, sharp: 1, brain: true },
};
const BOT_MIX = (process.env.BOT_MIX || 'regular,rookie,veteran,regular,ace,rookie,veteran,regular,rookie').split(',');
const BOT_RANGE = 40;
const BOT_GRUDGE_S = 10;
const BOT_SCAN_S = 1;
const BOT_AGGRO_RANGE = 18;
const BOT_AGGRO_CHANCE = 0.5;
const BOT_AGGRO_LEVEL = 3;
const BOT_AGGRO_LEVEL_GAP = 2;
const BOT_FLEE_HP = 0.35;
const BOT_RESTED_HP = 0.8;
const BOT_GOLEM_LEVEL = 6;
const BOT_SENTINEL_LEVEL = 10;
const BOT_STOMP_MIN = CLASSES.bruiser.mods.stomp;
const BOT_DASH_RANGE = [5, 12];
const BOT_DUEL_SHARE = [0.3, 0.5];
const BOT_FLEE_RANGE = 30;
const BOT_WATER_RANGE = 28;
const BOT_DIVE_SCARE_MS = 700;
const BOT_FIRING_MS = 300;
const BOT_DODGE_S = 0.6;
const BOT_DODGE_MARGIN = 0.4;
const BOT_CLEARANCE = 0.15;
const BOT_SHELL_S = 1.2;
const BOT_WOBBLE = 0.5;
const BOT_ARC_PAST = 0.6;
const BOT_CHARGE_CHANCE = 0.3;
const BOT_GIANT_RANGE = 70;
const BOT_HOLE_GAP = 3;
const DUEL_SPREAD = [20, 30];
const DUEL_LIMIT_S = 90;
const FFA_BOTS = 10;
const GAP_PAIRS = [[1, 5], [5, 10], [10, 15], [10, 20], [20, 30], [1, 10], [1, 20]];
const BOT_RETARGET_S = 8;
const BOT_STRAFE_S = [0.6, 2];
const BOT_FARM_BAND = [4, 9];
const BOT_KITE_BAND = [10, 14];
const BOT_STOMP_BAND = [0, 2];
const BOT_SIGHT = 45;
const BOT_MENACE_SIGHT = 16;
const BOT_HURT_MS = 2000;
const REWARD = { xp: 1, xpCap: 3, dealt: 0.5, taken: 0.5, ko: 1.5, death: 1.5, deathLevel: 0.25 };
const DETOUR_S = 1.5;
const DETOURS = [50, -50, 100, -100].map((deg) => (deg * Math.PI) / 180);

const world = makeWorld(SEED);
const lm = world.landmarks;
const nodes = world.nodes.map((n) => ({
  id: n.id, type: n.type, def: NODE_TYPES[n.type], p: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp, respawnAt: 0,
  top: NODE_TYPES[n.type].height * n.scale, lucky: false, fuse: null,
}));
const PLAIN_NODES = new Set(['boom', 'mega', 'obsidian', 'spire']);
const rollLucky = (node) => !PLAIN_NODES.has(node.type) && Math.random() < LUCKY.chance;
for (const node of nodes) node.lucky = rollLucky(node);
const fuses = new Set();
const CROWN_KEEPOUT = PLACES.crown.sentinelRing + CRITTERS.sentinel.sense + 3;
const LAVA_KEEPOUT = PLACES.volcano.crater + 1.5;

const conns = new Set();
const players = new Map();
const shots = new Map();
const critters = new Map();
const zones = new Map();
const critterQueue = [];
const events = { wait: EVENTS.firstDelay, order: [...EVENTS.cycle], index: 0, active: null };
const sun = [0, 0, 0];
let timed = null;
let meteor = null;
let sea = 0;
let goldenId = 0;
let boss = null;
let moonFreeAt = 0;
let shrink = 1;
const geyserRest = lm.geysers.map(() => 0);
let ship = null;
let nextPlayerId = 1;
let nextShotId = 1;
let nextCritterId = 1;
let nextMeteorId = 1;
let nextZoneId = 1;
let rosterDirty = false;
let lastTick = clock.now();
let tickCount = 0;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => R * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const flip = (v) => [-v[0], -v[1], -v[2]];
const r2 = (v) => Math.round(v * 1e2) / 1e2;
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const between = ([lo, hi]) => lo + Math.random() * (hi - lo);
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

function unit(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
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
const highPoints = findPoints('high ground for golems', (h) => h > GOLEM_SPAWN_FLOOR);
const CRITTER_HOME = { blob: spawnPoints, hopper: spawnPoints, spitter: spawnPoints, golem: highPoints, popper: spawnPoints, charger: spawnPoints };
const sentinelPosts = lm.sentinels.map((p) => ({ p, left: 0, critter: null }));

const GRID_N = 32;
const GRID_REACH = 0.1 + Math.max(
  BOT_BODY,
  ...CLASS_KEYS.map((id) => deriveStats(id, []).shotRadius),
  ...Object.values(CRITTERS).map((def) => def.radius * CRITTER_BODY),
);
const NO_NODES = [];
const gridIndex = (v) => Math.min(GRID_N - 1, Math.max(0, Math.floor(((v + 1) * GRID_N) / 2)));
const cellOf = (p) => gridIndex(p[0]) + GRID_N * (gridIndex(p[1]) + GRID_N * gridIndex(p[2]));

function buildNodeGrid() {
  const cells = new Array(GRID_N ** 3).fill(NO_NODES);
  for (const node of nodes) {
    const pad = (node.def.radius + GRID_REACH) / R;
    const lo = node.p.map((v) => gridIndex(v - pad)), hi = node.p.map((v) => gridIndex(v + pad));
    for (let x = lo[0]; x <= hi[0]; x++) {
      for (let y = lo[1]; y <= hi[1]; y++) {
        for (let z = lo[2]; z <= hi[2]; z++) {
          const i = x + GRID_N * (y + GRID_N * z);
          if (cells[i] === NO_NODES) cells[i] = [];
          cells[i].push(node);
        }
      }
    }
  }
  return cells;
}

const nodeGrid = buildNodeGrid();

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function buildRoutes() {
  const routes = new Map();
  const add = (url, file) => {
    const type = CONTENT_TYPES[path.extname(file).toLowerCase()];
    if (type) routes.set(url, { file, type });
    else console.log(`not serving ${url}: unknown content type`);
  };
  const pub = path.join(ROOT, 'public');
  for (const entry of fs.readdirSync(pub, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    add('/' + path.relative(pub, file).split(path.sep).join('/'), file);
  }
  add('/shared/world.js', path.join(ROOT, 'shared', 'world.js'));
  return routes;
}

const routes = buildRoutes();

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end('Not found\n');
}

function onRequest(req, res) {
  const pathname = req.url.split('?')[0];
  const route = (req.method === 'GET' || req.method === 'HEAD') && routes.get(pathname === '/' ? '/index.html' : pathname);
  if (!route) return notFound(res);
  fs.readFile(route.file, (err, data) => {
    if (err) return notFound(res);
    res.writeHead(200, {
      'Content-Type': route.type,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_KEY = /^[A-Za-z0-9+/]{22}==$/;
const OP_CONTINUATION = 0, OP_TEXT = 1, OP_BINARY = 2, OP_CLOSE = 8, OP_PING = 9, OP_PONG = 10;
const EMPTY = Buffer.alloc(0);

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    head = Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

const textFrame = (msg) => encodeFrame(OP_TEXT, Buffer.from(JSON.stringify(msg)));
const PING_FRAME = encodeFrame(OP_PING, EMPTY);

function decodeFrame(buf, off) {
  if (buf.length - off < 2) return null;
  const b0 = buf[off], b1 = buf[off + 1];
  if (b0 & 0x70 || !(b1 & 0x80)) return { fail: 1002 };
  let len = b1 & 0x7f, head = 2;
  if (len === 127) return { fail: 1009 };
  if (len === 126) {
    if (buf.length - off < 4) return null;
    len = buf.readUInt16BE(off + 2);
    head = 4;
  }
  if (len > MAX_PAYLOAD) return { fail: 1009 };
  const mask = off + head, start = mask + 4;
  if (buf.length < start + len) return null;
  const payload = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) payload[i] = buf[start + i] ^ buf[mask + (i & 3)];
  return { fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload, end: start + len };
}

function sameOrigin(req) {
  const { origin, host } = req.headers;
  return Boolean(origin && host) && URL.canParse(origin) && new URL(origin).host === host.toLowerCase();
}

function onUpgrade(req, socket, head) {
  socket.on('error', () => {});
  const reject = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  const key = req.headers['sec-websocket-key'];
  if (req.url.split('?')[0] !== '/ws') return reject('404 Not Found');
  if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket'
    || req.headers['sec-websocket-version'] !== '13' || !WS_KEY.test(key ?? '')) return reject('400 Bad Request');
  if (!sameOrigin(req)) return reject('403 Forbidden');
  if (conns.size >= MAX_CONNS) return reject('503 Service Unavailable');

  const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const now = performance.now();
  const conn = {
    socket, buf: EMPTY, parts: null, partsSize: 0, player: null,
    lastSeen: now, lastPing: now, windowStart: now, windowCount: 0,
  };
  conns.add(conn);
  socket.on('data', (chunk) => onData(conn, chunk));
  socket.on('close', () => forget(conn));
  send(conn, helloMessage());
  if (head.length) onData(conn, head);
}

function write(conn, frame) {
  conn.socket.write(frame);
  if (conn.socket.writableLength > MAX_BACKLOG) drop(conn);
}

function send(conn, msg) {
  write(conn, textFrame(msg));
}

function broadcast(msg) {
  if (!conns.size) return;
  const frame = textFrame(msg);
  for (const conn of conns) write(conn, frame);
}

function forget(conn) {
  if (!conns.delete(conn) || !conn.player) return;
  players.delete(conn.player.id);
  rebalanceBots();
  broadcastRoster();
}

function drop(conn) {
  forget(conn);
  conn.socket.destroy();
}

function closeConn(conn, code) {
  forget(conn);
  const body = Buffer.alloc(2);
  body.writeUInt16BE(code);
  conn.socket.write(encodeFrame(OP_CLOSE, body));
  conn.socket.destroySoon();
  setTimeout(() => conn.socket.destroy(), 2000);
}

function overRate(conn, now) {
  if (now - conn.windowStart >= 1000) {
    conn.windowStart = now;
    conn.windowCount = 0;
  }
  return ++conn.windowCount > MAX_MESSAGES_PER_S;
}

function onData(conn, chunk) {
  if (!conns.has(conn)) return;
  const now = performance.now();
  conn.lastSeen = now;
  const buf = conn.buf.length ? Buffer.concat([conn.buf, chunk]) : chunk;
  let off = 0;
  while (conns.has(conn)) {
    const frame = decodeFrame(buf, off);
    if (!frame) break;
    if (frame.fail) return closeConn(conn, frame.fail);
    if (overRate(conn, now)) return drop(conn);
    off = frame.end;
    onFrame(conn, frame);
  }
  conn.buf = buf.subarray(off);
}

function onFrame(conn, { fin, opcode, payload }) {
  if (opcode >= OP_CLOSE) {
    if (!fin || payload.length > 125) return closeConn(conn, 1002);
    if (opcode === OP_CLOSE) return closeConn(conn, 1000);
    if (opcode === OP_PING) return write(conn, encodeFrame(OP_PONG, payload));
    if (opcode === OP_PONG) return;
    return closeConn(conn, 1002);
  }
  if (opcode === OP_BINARY) return closeConn(conn, 1003);
  if (opcode === OP_TEXT && !conn.parts) {
    conn.parts = [];
    conn.partsSize = 0;
  } else if (opcode !== OP_CONTINUATION || !conn.parts) {
    return closeConn(conn, 1002);
  }
  conn.parts.push(payload);
  conn.partsSize += payload.length;
  if (conn.partsSize > MAX_PAYLOAD) return closeConn(conn, 1009);
  if (!fin) return;
  const text = Buffer.concat(conn.parts).toString('utf8');
  conn.parts = null;
  onMessage(conn, text);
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
  if (!pl) return;
  switch (msg.t) {
    case 'm': return onMove(pl, msg.d, now);
    case 'fire': return onFire(pl, msg.d, msg.e, msg.c, now);
    case 'respawn': return onRespawn(pl, now);
    case 'pick': return onPick(pl, msg.i);
    case 'evolve': return onEvolve(pl, msg.c);
    case 'act': return act(pl, now);
    case 'warp': return warp(pl, now);
    case 'ascend': return ascend(pl, now);
    case 'geyser': return onGeyser(pl, msg.i, now);
  }
}

function onGeyser(pl, i, now) {
  if (!Number.isInteger(i) || i < 0 || i >= lm.geysers.length || pl.dead || pl.piloting || now < geyserRest[i]) return;
  if (dist(pl.p, lm.geysers[i]) > PLACES.geyser.radius + 2) return;
  geyserRest[i] = now + PLACES.geyser.rest * 1000;
  broadcast({ t: 'geyser', i, until: geyserRest[i], by: pl.id });
}

function cleanName(name) {
  if (typeof name !== 'string') return 'Wanderer';
  const printable = name.replace(/[\p{C}\p{Zl}\p{Zp}<>&"']/gu, '').trim();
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
  const pl = addPlayer(uniqueName(cleanName(name)), conn, now);
  conn.player = pl;
  rebalanceBots();
  send(conn, { t: 'you', id: pl.id, p: pl.p.map(r4) });
  sendMe(pl, now);
  broadcastRoster();
}

function onMove(pl, d, now) {
  if (pl.dead || !Array.isArray(d) || d.length !== 8 || !d.every((v) => Number.isFinite(v))) return;
  const p = unit([d[0], d[1], d[2]]);
  const f = p && tangent(p, [d[3], d[4], d[5]]);
  if (!f || dist(p, pl.p) > (pl.piloting === 'moon' ? MOVE_LIMIT * ASCEND.speed : pl.piloting ? PILOT_MOVE_LIMIT : now < pl.dashUntil ? DASH_MOVE_LIMIT : MOVE_LIMIT)) return;
  pl.p = p;
  pl.f = f;
  pl.y = Math.min(MAX_JUMP, Math.max(MIN_JUMP, d[6]));
  pl.mv = d[7] === 0 ? 0 : 1;
  const under = pl.y < DIVE_Y && swimming(pl);
  if (under && !pl.under) {
    pl.diveAt = now;
    pl.diveOk = now - pl.surfacedAt >= SWIM.diveCooldown * 1000;
  } else if (!under && pl.under && pl.diveOk) {
    pl.surfacedAt = now;
  }
  pl.under = under;
  if (dist(p, pl.stillAt) > STILL_SLACK) {
    pl.stillAt = p;
    pl.stillSince = now;
  }
  if (pl.y > STOMP_ARM) {
    pl.airborne = true;
  } else if (pl.y === 0 && pl.airborne) {
    pl.airborne = false;
    stomp(pl, now);
  }
}

function onFire(pl, d, e, c, now) {
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => Number.isFinite(v)) || !Number.isFinite(e)) return;
  if (c !== undefined && !Number.isFinite(c)) return;
  const aim = tangent(pl.p, d);
  if (aim) fire(pl, aim, Math.min(MAX_ELEVATION, Math.max(0, e)), now, Math.min(1, Math.max(0, c ?? 0)));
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

const shotView = (s) => [s.id, s.owner, ...s.p0, ...s.d, s.sp, s.rg, s.r, s.t0, s.kind, s.flags, s.lift, s.h0];
const critterView = (c) => [c.id, c.ti, r4(c.p[0]), r4(c.p[1]), r4(c.p[2]), r4(c.f[0]), r4(c.f[1]), r4(c.f[2]), Math.ceil(c.hp), c.owner];
const bossView = () => boss && [boss.state, r4(boss.p[0]), r4(boss.p[1]), r4(boss.p[2]), Math.ceil(boss.hp), boss.maxHp, boss.pilot];
const shipView = () => ship && [ship.state, r4(ship.p[0]), r4(ship.p[1]), r4(ship.p[2]), ship.pilot, Math.ceil(ship.fuel)];
const zoneView = ({ id, p, r, until, kind }) => ({ id, p, r, until, kind });

function roster() {
  return [...players.values()].map((pl) => {
    const { id, name, hue, level, score, maxHp, cls, stars } = pl;
    return { id, name, hue, level, score, maxHp, cls, size: r3(sizeFor(pl)), stars };
  });
}

function helloMessage() {
  const now = clock.now();
  return {
    t: 'hello',
    now,
    seed: SEED,
    nodes: nodes.filter((n) => n.lucky || n.hp < n.def.hp).map((n) => [n.id, Math.ceil(n.hp), n.lucky ? 1 : 0]),
    roster: roster(),
    shots: [...shots.values()].map(shotView),
    critters: [...critters.values()].map(critterView),
    boss: bossView(),
    zones: [...zones.values()].map(zoneView),
    geysers: geyserRest,
    ev: timed && { k: timed.k, id: timed.target, name: timed.name, p: timed.p, until: Math.round(now + timed.left * 1000) },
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
  send(pl.conn, { t: 'me', level, xp, need: xpNeed(level), score, hp: Math.ceil(pl.hp), maxHp, cards, stats, offer, picks: pl.pending.length + (offer ? 1 : 0), cls, evo, ascend: canAscend(pl) });
}

function flushMe(now) {
  for (const pl of players.values()) {
    if (pl.conn && (pl.meDirty || (pl.hpDirty && now - pl.meAt >= ME_HP_MS))) sendMe(pl, now);
  }
}

const isHidden = (pl, now) => pl.stats.stealth > 0 && !pl.dead && now >= pl.revealUntil
  && now - pl.stillSince >= ABILITY.stealth.still * 1000;
const swimming = (pl) => heightAt(pl.p) < SWIM.depth + sea;
const isGiant = (pl) => timed !== null && timed.k === 'giant' && timed.target === pl.id;
const paceSize = (pl) => sizeOf(pl.level) * (pl.id === reign.id ? 1 + REIGN.giant * reign.stage : 1);
const sizeFor = (pl) => sizeOf(pl.level) * shrink * (pl.id === reign.id ? 1 + REIGN.giant * reign.stage : 1) * (isGiant(pl) ? EVENTS.giant.scale : 1);
const canAscend = (pl) => !moonFreeAt && pl.id === reign.id && reign.stage >= REIGN.stages && !pl.piloting && !pl.dead && !(boss && boss.pilot);
const rushing = () => timed !== null && timed.k === 'rush';
const regrowAt = (node, now) => now + (rushing() ? RUSH_REGROW_MS : node.def.respawn * 1000);
const isDiving = (pl, now) => pl.under && pl.diveOk && !pl.dead && now - pl.diveAt <= (SWIM.diveTime + DIVE_SLACK_S) * 1000;
const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;
const shielded = (pl, now) => !pl.dead && now < pl.shieldUntil;
const reignBoost = (pl) => (reign.id === pl.id ? REIGN.multiplier[reign.stage] : 1);
const untouchable = (pl, now) => pl.piloting || isDiving(pl, now) || isProtected(pl, now);
const inSprings = (p) => dist(p, lm.springs) <= PLACES.springs.radius;
const eclipsed = () => timed !== null && timed.k === 'eclipse';

function reveal(pl, now) {
  pl.revealUntil = now + ABILITY.stealth.reveal * 1000;
}

function snapshot(now) {
  const p = [], c = [];
  for (const pl of players.values()) {
    const flags = (pl.dead ? 1 : 0) | (isProtected(pl, now) ? 2 : 0) | (isHidden(pl, now) ? 4 : 0)
      | (isDiving(pl, now) ? 8 : 0) | (pl.piloting ? 16 : 0) | (regenerating(pl, now) ? 32 : 0)
      | (shielded(pl, now) ? 64 : 0) | (now < pl.slowUntil ? 128 : 0);
    p.push([pl.id, r4(pl.p[0]), r4(pl.p[1]), r4(pl.p[2]), r4(pl.f[0]), r4(pl.f[1]), r4(pl.f[2]), r4(pl.y), pl.mv, Math.ceil(pl.hp), flags]);
  }
  for (const critter of critters.values()) c.push(critterView(critter));
  return { t: 's', now, p, c, b: bossView(), ship: shipView(), sea };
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

function spawnGap(p, self) {
  let gap = Infinity;
  for (const critter of critters.values()) {
    if (critter.owner !== self.id && (critter.def.touch > 0 || critter.def.shoot)) gap = Math.min(gap, dist(p, critter.p));
  }
  for (const other of players.values()) if (other !== self && !other.dead) gap = Math.min(gap, dist(p, other.p));
  return gap;
}

function spawnPointFor(self) {
  const gaps = spawnPoints.map((p) => spawnGap(p, self));
  const safe = spawnPoints.filter((p, i) => gaps[i] >= SPAWN_CLEARANCE);
  return safe.length ? farFromPlayers(safe, self) : spawnPoints[gaps.indexOf(Math.max(...gaps))].slice();
}

function place(pl, now) {
  pl.p = spawnPointFor(pl);
  pl.was = pl.p;
  pl.f = tangent(pl.p, Math.abs(pl.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  pl.y = 0;
  pl.mv = 0;
  pl.airborne = false;
  pl.hits = [];
  pl.hp = pl.maxHp;
  pl.dead = false;
  pl.dashing = false;
  pl.burn = null;
  pl.slowUntil = 0;
  pl.shieldUntil = 0;
  pl.protectedUntil = now + PROTECT_MS;
  pl.stillAt = pl.p;
  pl.stillSince = now;
  pl.heat = 0;
}

function addPlayer(name, conn, now) {
  const stats = deriveStats('sprout', []);
  const pl = {
    id: nextPlayerId++, name, hue: Math.floor(Math.random() * 360), conn, bot: null,
    cls: 'sprout', evo: null, level: 1, xp: 0, score: 0, radius: PLAYER_RADIUS, tall: PLAYER_HEIGHT, cards: [], stats,
    maxHp: maxHpAt(stats, 1), hp: maxHpAt(stats, 1), offer: null, pending: [],
    p: null, f: null, y: 0, mv: 0, airborne: false, dead: false, protectedUntil: 0, respawnAt: 0, hits: [],
    fireAt: 0, firedAt: 0, heat: 0, volleys: 0, lastHurt: -Infinity, lastStomp: -Infinity,
    stillAt: null, stillSince: now, revealUntil: 0, dashUntil: 0, actAt: 0, warpAt: 0,
    stars: 0, drones: [], burn: null, slowBy: 0, slowUntil: 0, shieldUntil: 0, dashing: false, vel: [0, 0, 0], was: null, frozen: false, at10: 0, at20: 0, under: false, diveOk: false, diveAt: 0, surfacedAt: -Infinity, piloting: false,
    meDirty: false, hpDirty: false, meAt: 0,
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
  for (const pl of players.values()) if (pl.score > 0 && (!best || pl.score > best.score)) best = pl;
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
  refreshStats(pl);
  refreshEvo(pl);
  broadcastRoster();
}

function gainXp(pl, base, kind, name) {
  if (pl.dead || pl.frozen) return;
  const n = Math.round(kind === 'kill' ? base : base * XP_SCALE * pl.stats.xpGain * (eclipsed() ? EVENTS.eclipse.xp : 1));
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
    if (taken.includes(card.id) || pl.cards.filter((id) => id === card.id).length >= card.max) continue;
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
  if (regenerating(pl, now)) heal(pl, pl.stats.regenRate * pl.maxHp * dt);
  if (pl.hp < pl.maxHp && inSprings(pl.p)) heal(pl, PLACES.springs.heal * dt);
}

function underdog(source, victim) {
  const gap = victim.level - source.level;
  if (!(gap > 0 || gap < 0)) return 1;
  return gap > 0 ? Math.min(UNDERDOG.max, 1 + UNDERDOG.perLevel * gap) : Math.max(UNDERDOG.min, 1 + (UNDERDOG.perLevel / 2) * gap);
}

function hurtPlayer(pl, damage, source, now, powered) {
  if (pl.dead || untouchable(pl, now)) return 0;
  if (source.id === -1 && timedIs('tiny')) damage *= EVENTS.tiny.damage;
  if (source.stats?.execute && pl.hp < ABILITY.execute.below * pl.maxHp) damage *= 1 + source.stats.execute;
  if (source.stats) passPotato(source, pl, now);
  const dealt = Math.min(pl.hp, damage * pl.stats.fragile * underdog(source, pl) * (1 - Math.min(pl.stats.resist, 0.5)));
  pl.hp -= dealt;
  pl.lastHurt = now;
  if (pl.bot) pl.bot.rew -= (REWARD.taken * dealt) / pl.maxHp;
  const hitter = source.id > 0 && source.id !== pl.id ? players.get(source.id) : null;
  if (hitter?.bot) hitter.bot.rew += (REWARD.dealt * dealt) / pl.maxHp;
  reveal(pl, now);
  while (pl.hits.length && now - pl.hits[0].at > ASSIST_MS) pl.hits.shift();
  pl.hits.push({ by: source.id, n: dealt, at: now });
  if (isGiant(pl) && source.id > 0 && source.id !== pl.id) timed.hits.set(source.id, (timed.hits.get(source.id) || 0) + dealt);
  if (pl.bot?.coach && source.id > 0 && source.id !== pl.id) {
    pl.bot.coach.foe = source.id;
    pl.bot.coach.foeLeft = BOT_GRUDGE_S;
  }
  broadcast({ t: 'hurt', id: pl.id, by: source.id, hp: Math.ceil(pl.hp), n: Math.round(dealt), c: powered ? 1 : undefined });
  if (pl.hp <= 0) kill(pl, source, now);
  else pl.hpDirty = true;
  return dealt;
}

function kill(victim, source, now) {
  victim.dead = true;
  const fell = victim.level, slayer = source.id !== victim.id ? players.get(source.id) : null;
  if (slayer?.bot) {
    slayer.bot.rew += REWARD.ko;
    slayer.bot.kos++;
  }
  bump(tally.deaths, victim.cls);
  if (players.has(source.id)) bump(tally.kills, players.get(source.id).cls);
  const marked = timed !== null && timed.k === 'bounty' && timed.target === victim.id;
  const pot = bounty(victim.score, (leader() === victim ? 1.5 : 1) * (marked ? EVENTS.bounty.multiplier : 1));
  const shares = new Map();
  let total = 0;
  for (const { by, n, at } of victim.hits) {
    if (by <= 0 || by === victim.id || now - at > ASSIST_MS) continue;
    shares.set(by, (shares.get(by) || 0) + n);
    total += n;
  }
  for (const [id, n] of shares) {
    const hitter = players.get(id);
    if (hitter) gainXp(hitter, (pot * n) / total, 'kill', victim.name);
  }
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
  broadcast({ t: 'dead', id: victim.id, by: source.id, byName: source.name });
  broadcastRoster();
}

function respawn(pl, now) {
  place(pl, now);
  pl.meDirty = true;
  broadcast({ t: 'spawn', id: pl.id, p: pl.p.map(r4) });
}

function stomp(pl, now) {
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
    hurtPlayer(other, at(gap), pl, now);
  }
  for (const node of nodes) {
    if (node.hp > 0 && dist(pl.p, node.p) <= STOMP_RADIUS + node.def.radius) hurtNode(node, power, pl, now);
  }
}

function nearestFoe(owner, p, range, now) {
  let best = null, bestGap = range;
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || isHidden(pl, now) || untouchable(pl, now)) continue;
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
  if (boss && boss.state === 2 && dist(p, boss.p) < bestGap) best = boss;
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
  if (pl.piloting || inSprings(pl.p)) return;
  const { stats } = pl;
  for (let i = 0; i < pl.drones.length; i++) {
    pl.drones[i] -= dt;
    if (pl.drones[i] > 0) continue;
    pl.drones[i] += ABILITY.drone.every;
    const mark = nearestFoe(pl, pl.p, ABILITY.drone.range, now) ?? nearestNode(pl.p, ABILITY.drone.range);
    const aim = mark && tangent(pl.p, mark.p);
    if (!aim || shots.size >= MAX_SHOTS) continue;
    const shot = launch(pl.p, aim, SHOT_LEAD, {
      owner: pl.id, sp: r2(stats.shotSpeed), rg: ABILITY.drone.range + 4, r: r3(stats.shotRadius), t0: now,
      kind: SHOT_KIND.normal, flags: 0, damage: stats.damage * ABILITY.drone.damage, pierce: 0, splash: 0,
    });
    broadcast({ t: 'sh', s: [shotView(shot)] });
  }
}

function trimOwned(pl, type, max) {
  const owned = [...critters.values()].filter((c) => c.owner === pl.id && (type === 'turret') === (c.type === 'turret'));
  for (let i = 0; i < owned.length - max; i++) removeCritter(owned[i], 0);
}

function act(pl, now) {
  const { stats } = pl;
  if (pl.piloting === 'moon') return moonStorm(pl, now);
  if (pl.dead || pl.piloting || inSprings(pl.p) || swimming(pl) || now < pl.actAt) return;
  let cd = 0;
  if (stats.dash > 0) {
    pl.dashUntil = now + ABILITY.dash.time * 1000;
    pl.dashing = true;
    cd = ABILITY.dash.cooldown;
  } else if (stats.reflect > 0) {
    pl.shieldUntil = now + stats.reflect * 1000;
    cd = ABILITY.reflect.cooldown;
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
  if (pl.dead || now < pl.warpAt) return;
  const i = lm.holes.findIndex((hole) => dist(pl.p, hole) <= HOLE_REACH);
  if (i < 0) return;
  const exit = lm.holes[1 - i], dir = tangent(exit, pl.f);
  if (!dir) return;
  pl.warpAt = now + PLACES.hole.cooldown * 1000;
  pl.p = advance(exit, dir, HOLE_EXIT / R);
  pl.f = tangent(pl.p, dir);
  pl.stillAt = pl.p;
  pl.stillSince = now;
  broadcast({ t: 'warp', id: pl.id, p: pl.p.map(r4) });
}

function hurtNode(node, damage, owner, now) {
  node.hp = Math.max(0, node.hp - damage);
  broadcast({ t: 'n', id: node.id, hp: Math.ceil(node.hp), by: owner.id });
  if (node.hp > 0) return;
  node.respawnAt = regrowAt(node, now);
  gainXp(owner, node.def.xp * (node.lucky ? LUCKY.xp : 1), 'node');
  node.lucky = false;
  if (node.def.blast) detonate(node, owner, now);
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
    if (dist(pod.p, critter.p) <= radius) hurtCritter(critter, damage, owner);
  }
  if (boss && boss.state === 2 && dist(pod.p, boss.p) <= radius + EVENTS.moon.radius) hurtBoss(damage, owner, now);
  for (const pl of players.values()) {
    if (pl.y >= SHELL_CEILING || dist(pod.p, pl.p) > radius) continue;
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
    lift: 0, h0: 0, split: false, blast: 0, fanned: false, ...spec, id: nextShotId++, p0: spec.p0.map(r5), d: spec.d.map(r5),
    damage0: spec.damage, dist: 0, reach: 0, from: [0, 0, 0], to: [0, 0, 0], seen: null, done: false,
  };
  shots.set(shot.id, shot);
  return shot;
}

function launch(origin, dir, lead, spec) {
  return addShot({ ...spec, p0: advance(origin, dir, lead / R), d: carry(origin, dir, lead / R) });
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

function fire(pl, aim, e, now, c) {
  const { stats } = pl;
  if (pl.dead || shots.size >= MAX_SHOTS) return;
  if (pl.piloting === 'moon') return moonVolley(pl, aim, now);
  if (pl.piloting) return strikeFromOrbit(pl, aim, now);
  const flat = Math.cos(e), held = stats.charge > 0 ? c : 0;
  if (inSprings(pl.p) || swimming(pl) || now < pl.fireAt - FIRE_SLACK_MS + held * ABILITY.charge.time * 1000) return;
  if (stats.ramp > 0) {
    const idle = now - pl.firedAt;
    if (idle > RAMP_RESET_MS) pl.heat = 0;
    else if (idle < RAMP_HOLD_MS) pl.heat = Math.min(1, pl.heat + idle / 1000 / ABILITY.ramp.time);
  }
  const rate = stats.fireRate * (stats.ramp > 0 ? 1 + (stats.ramp - 1) * pl.heat : 1);
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / rate;
  pl.firedAt = now;
  pl.stillSince = now;
  reveal(pl, now);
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
      shoot(origin, rotate(origin, tangent(origin, dir), (Math.random() * 2 - 1) * stats.spread));
    }
  }
  if (stats.rear > 0) shoot(pl.p, flip(aim));
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function endShot(shot, travelled, hit) {
  shot.done = true;
  shots.delete(shot.id);
  broadcast({ t: 'sx', id: shot.id, dist: r2(travelled), hit });
}

function burst(shot, target, origin, travelled) {
  const { count, damage, range, angle } = ABILITY.split;
  const heading = tangent(origin, carry(shot.p0, shot.d, travelled / R));
  const made = [];
  for (let i = 0; i < count; i++) {
    const child = addShot({
      owner: shot.owner, p0: origin, d: rotate(origin, heading, count > 1 ? angle * ((2 * i) / (count - 1) - 1) : 0),
      sp: shot.sp, rg: range, r: shot.r, t0: Math.round(shot.t0 + (travelled / shot.sp) * 1000),
      kind: SHOT_KIND.normal, flags: 0, damage: shot.damage * damage, pierce: shot.pierce, splash: 0, blast: shot.blast,
    });
    child.seen = [target];
    made.push(child);
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function shove(target, push, n) {
  const dir = tangent(target.p, push);
  if (!dir || (target.def && target.def.speed === 0)) return;
  if (target.conn) return send(target.conn, { t: 'push', d: dir.map(r4), n });
  const to = advance(target.p, dir, n / R);
  if (!onLand(to)) return;
  target.p = to;
  if (target.was) target.was = to;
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
    target.slowBy = slow;
    target.slowUntil = now + ABILITY.slow.seconds * 1000;
    if (target.conn) send(target.conn, { t: 'slow', v: slow, ms: ABILITY.slow.seconds * 1000 });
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

const slowed = (target, now) => (now < target.slowUntil ? Math.max(SLOW_FLOOR, 1 - target.slowBy) : 1);

function deflect(shot, pl, pos, travelled, now) {
  endShot(shot, travelled, 1);
  const origin = unit(pos), back = tangent(origin, flip(carry(shot.p0, shot.d, travelled / R)));
  const split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: origin, sp: shot.sp, rg: shot.rg, r: shot.r, t0: now, flags: shot.flags, pierce: 0, splash: 0, blast: shot.blast, fanned: shot.fanned || split,
    kind: shot.kind === SHOT_KIND.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1),
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => addShot({ ...spec, d: turn === 0 ? back : rotate(origin, back, turn) }));
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function underDome(p, owner, now) {
  for (const pl of players.values()) {
    if (pl !== owner && pl.stats.dome > 0 && shielded(pl, now) && dist(p, pl.p) <= pl.stats.dome) return true;
  }
  return false;
}

function strike(shot, target, pos, travelled, owner, now) {
  const impact = shot.split || shot.blast > 0 ? unit(pos) : null;
  if (shot.split) {
    shot.split = false;
    burst(shot, target, impact, travelled);
  }
  if (shot.blast > 0) {
    broadcast({ t: 'boom', p: impact.map(r4), r: shot.blast });
    blast(impact, shot.blast, shot.damage * ABILITY.blast.damage, owner, now, 0, target);
  }
  if (shot.pierce === 0) {
    endShot(shot, travelled, 1);
    return true;
  }
  shot.pierce--;
  (shot.seen ??= []).push(target);
  broadcast({ t: 'sp', id: shot.id, dist: r2(travelled) });
  return false;
}

function touches(a, b, reach) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2], chord = reach / R;
  return dx * dx + dy * dy + dz * dz < chord * chord;
}

const altitudeOf = (shot, travelled) => shotAltitude(travelled, shot.rg, shot.lift) + shot.h0 * Math.max(0, 1 - travelled / LAUNCH_FADE);
const unseen = (shot, target) => shot.seen === null || !shot.seen.includes(target);
const level = (shot, alt, bottom, top) => alt - shot.r <= top && alt + shot.r >= bottom;

function leech(owner, dealt) {
  if (owner.stats.lifesteal > 0) heal(owner, dealt * owner.stats.lifesteal);
}

function collideWorld(shot, owner, pos, travelled, alt, now) {
  for (const node of nodeGrid[cellOf(pos)]) {
    if (node.hp <= 0 || !level(shot, alt, 0, node.top)) continue;
    if (!touches(pos, node.p, shot.r + node.def.radius) || !unseen(shot, node)) continue;
    hurtNode(node, shot.damage, owner, now);
    if (strike(shot, node, pos, travelled, owner, now)) return true;
  }
  for (const critter of critters.values()) {
    if (critter.owner === shot.owner || !level(shot, alt, 0, critter.def.height)) continue;
    if (!touches(pos, critter.p, shot.r + critter.def.radius) || !unseen(shot, critter)) continue;
    const dealt = hurtCritter(critter, shot.damage, owner);
    leech(owner, dealt);
    afflict(owner, critter, dealt, carry(shot.p0, shot.d, travelled / R), now);
    if (strike(shot, critter, pos, travelled, owner, now)) return true;
  }
  const moon = boss;
  if (moon && moon.state === 2 && moon.pilot !== shot.owner && level(shot, alt, 0, 2 * EVENTS.moon.radius + 3)
    && touches(pos, moon.p, shot.r + EVENTS.moon.radius) && unseen(shot, moon)) {
    leech(owner, hurtBoss(shot.damage, owner, now));
    if (strike(shot, moon, pos, travelled, owner, now)) return true;
  }
  return false;
}

function collide(shot, owner, pos, travelled, now) {
  const alt = altitudeOf(shot, travelled);
  if (shot.owner > 0 && collideWorld(shot, owner, pos, travelled, alt, now)) return;
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || untouchable(pl, now) || pl.y > AIR_DODGE) continue;
    const guard = shielded(pl, now);
    if (guard && pl.stats.dome > 0 && touches(pos, pl.p, pl.stats.dome)) return endShot(shot, travelled, 1);
    if (!level(shot, alt, pl.y, pl.y + pl.tall) || !touches(pos, pl.p, shot.r + pl.radius) || !unseen(shot, pl)) continue;
    if (guard && pl.stats.dome === 0) return deflect(shot, pl, pos, travelled, now);
    const dealt = hurtPlayer(pl, shot.damage, owner, now, shot.flags);
    if (shot.owner > 0) {
      leech(owner, dealt);
      afflict(owner, pl, dealt, carry(shot.p0, shot.d, travelled / R), now);
    }
    if (strike(shot, pl, pos, travelled, owner, now)) return;
  }
}

function blast(pos, reach, damage, owner, now, powered, spared) {
  for (const node of nodes) {
    if (node !== spared && node.hp > 0 && dist(pos, node.p) < reach + node.def.radius) hurtNode(node, damage, owner, now);
  }
  for (const critter of critters.values()) {
    if (critter === spared || critter.owner === owner.id) continue;
    if (dist(pos, critter.p) < reach + critter.def.radius) leech(owner, hurtCritter(critter, damage, owner));
  }
  if (boss && boss !== spared && boss.state === 2 && dist(pos, boss.p) < reach + EVENTS.moon.radius) {
    leech(owner, hurtBoss(damage, owner, now));
  }
  for (const pl of players.values()) {
    if (pl === owner || pl === spared || pl.dead || pl.y >= SHELL_CEILING) continue;
    if (dist(pos, pl.p) < reach + pl.radius) leech(owner, hurtPlayer(pl, damage, owner, now, powered));
  }
}

const reachOf = (shot, now) => Math.min(shot.rg, (shot.sp * (now - shot.t0)) / 1000);
const scratch = [0, 0, 0];

const clashIndex = (v) => Math.min(CLASH_CELLS - 1, Math.max(0, Math.floor(((v + 1) * CLASH_CELLS) / 2)));

function clash(a, b) {
  const ux = a.from[0] - b.from[0], uy = a.from[1] - b.from[1], uz = a.from[2] - b.from[2];
  const vx = a.to[0] - a.from[0] - b.to[0] + b.from[0], vy = a.to[1] - a.from[1] - b.to[1] + b.from[1], vz = a.to[2] - a.from[2] - b.to[2] + b.from[2];
  const vv = vx * vx + vy * vy + vz * vz;
  const t = vv > 0 ? Math.min(1, Math.max(0, -(ux * vx + uy * vy + uz * vz) / vv)) : 0;
  const cx = ux + vx * t, cy = uy + vy * t, cz = uz + vz * t, reach = (a.r + b.r) / R;
  if (cx * cx + cy * cy + cz * cz > reach * reach) return;
  const da = a.dist + (a.reach - a.dist) * t, db = b.dist + (b.reach - b.dist) * t;
  if (Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) > a.r + b.r) return;
  const rockA = a.kind === SHOT_KIND.boulder, rockB = b.kind === SHOT_KIND.boulder;
  if (rockA && rockB) return;
  if (rockA || rockB) return endShot(rockA ? b : a, rockA ? db : da, 1);
  const [weak, dw, strong, ds] = a.damage <= b.damage ? [a, da, b, db] : [b, db, a, da];
  if (strong.damage < SHOT_CANCEL.ratio * weak.damage) return;
  strong.damage -= weak.damage;
  endShot(weak, dw, 1);
  if (strong.damage <= 0 || strong.damage < SHOT_CANCEL.survive * strong.damage0) endShot(strong, ds, 1);
}

function cancelShots(now) {
  const cells = new Map();
  for (const shot of shots.values()) {
    if (shot.splash > 0) continue;
    shot.reach = reachOf(shot, now);
    shotPosition(shot.p0, shot.d, shot.dist, shot.from);
    shotPosition(shot.p0, shot.d, shot.reach, shot.to);
    shot.cx = clashIndex((shot.from[0] + shot.to[0]) / 2);
    shot.cy = clashIndex((shot.from[1] + shot.to[1]) / 2);
    shot.cz = clashIndex((shot.from[2] + shot.to[2]) / 2);
    const key = shot.cx + CLASH_CELLS * (shot.cy + CLASH_CELLS * shot.cz);
    const cell = cells.get(key);
    if (cell) cell.push(shot);
    else cells.set(key, [shot]);
  }
  for (const group of cells.values()) {
    for (const shot of group) {
      for (let x = shot.cx - 1; x <= shot.cx + 1; x++) {
        for (let y = shot.cy - 1; y <= shot.cy + 1; y++) {
          for (let z = shot.cz - 1; z <= shot.cz + 1; z++) {
            const near = cells.get(x + CLASH_CELLS * (y + CLASH_CELLS * z));
            if (!near || x < 0 || y < 0 || z < 0 || x >= CLASH_CELLS || y >= CLASH_CELLS || z >= CLASH_CELLS) continue;
            for (const other of near) {
              if (shot.done) break;
              if (other.id > shot.id && other.owner !== shot.owner && !other.done) clash(shot, other);
            }
          }
        }
      }
    }
  }
}

function sweepShots(now) {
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
      if (!underDome(landing, owner, now)) blast(landing, shot.splash, shot.damage, owner, now, shot.flags);
      if (owner.stats?.goo > 0) addZone(landing, ABILITY.goo.radius, now, ABILITY.goo.seconds, { kind: 'goo', owner: owner.id });
      continue;
    }
    let travelled = shot.dist;
    while (travelled < reach && !shot.done) {
      travelled = Math.min(reach, travelled + SHOT_STEP);
      collide(shot, owner, shotPosition(shot.p0, shot.d, travelled, scratch), travelled, now);
    }
    shot.dist = reach;
    if (!shot.done && reach >= shot.rg) shots.delete(shot.id);
  }
}

const newWalker = () => ({ side: Math.random() < 0.5 ? 1 : -1, detour: 0, detourLeft: 0 });
const above = (floor) => (pos) => heightAt(pos) >= floor;
const onLand = above(LAND_MIN);
const onHighGround = above(GOLEM_FLOOR);
const footing = (critter) => (critter.type === 'golem' && critter.owner === 0 ? onHighGround : onLand);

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
    walker: newWalker(), moving: false, phaseLeft: 0, fuseAt: 0, rush: null, rushAt: 0, jink: 0, touchIn: 0, burn: null, slowBy: 0, slowUntil: 0, hunt: false,
    vel: [0, 0, 0], was: p,
    shootIn: def.shoot ? Math.random() * def.shoot.every : 0, burstLeft: 0, burstIn: 0,
    ...extra,
  };
  critters.set(critter.id, critter);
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
    for (let left = def.count; left > 0;) {
      const n = type === 'blob' ? Math.min(left, Math.round(between(PACK))) : 1;
      spawnPack(type, n);
      left -= n;
    }
  }
  for (const post of sentinelPosts) post.critter = spawnCritter('sentinel', post.p.slice(), { post });
}

function removeCritter(critter, by) {
  critter.hp = 0;
  critters.delete(critter.id);
  broadcast({ t: 'cx', id: critter.id, by });
  if (critter.post) {
    critter.post.critter = null;
    critter.post.left = critter.def.respawn;
    return;
  }
  if (critter.owner !== 0 || critter.temp) return;
  let have = critterQueue.filter((entry) => entry.type === critter.type).length;
  for (const other of critters.values()) if (other.type === critter.type && other.owner === 0 && !other.temp) have++;
  if (have < critter.def.count) critterQueue.push({ type: critter.type, left: between(CRITTER_RESPAWN_S) });
}

function hurtCritter(critter, damage, owner) {
  if (owner?.stats?.execute && critter.hp < ABILITY.execute.below * critter.def.hp) damage *= 1 + owner.stats.execute;
  const dealt = Math.min(critter.hp, damage);
  critter.hp -= dealt;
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

function nearestPlayer(p, range, now) {
  let best = null, bestGap = range;
  for (const pl of players.values()) {
    if (pl.dead || isHidden(pl, now) || untouchable(pl, now)) continue;
    const gap = dist(p, pl.p);
    if (gap < bestGap) {
      best = pl;
      bestGap = gap;
    }
  }
  return best;
}

function preyOf(critter, sense, now) {
  if (critter.owner > 0) return nearestFoe(players.get(critter.owner), critter.p, sense, now);
  if (critter.prey === 0) return nearestPlayer(critter.p, sense, now);
  const marked = players.get(critter.prey);
  return marked && !marked.dead && !isHidden(marked, now) && !untouchable(marked, now) ? marked : null;
}

const radiusOf = (target) => (target.def ? target.def.radius : target === boss ? EVENTS.moon.radius : target.radius);

function bite(critter, prey, power, now) {
  if (critter.touchIn > 0) return;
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
  if (line && (def.touch > 0 || def.fuse || def.charge)) {
    if (def.touch > 0 && dist(critter.p, prey.p) < def.radius + radiusOf(prey)) {
      critter.f = line;
      return bite(critter, prey, def.touch * (mad ? ENRAGE.touch : 1), now);
    }
    dir = line;
  } else if (line && def.shoot) {
    const gap = dist(critter.p, prey.p);
    critter.f = line;
    if (gap >= SPIT_BAND[0] && gap <= SPIT_BAND[1]) return;
    dir = gap < SPIT_BAND[0] ? flip(line) : line;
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
  const step = walk(critter.walker, critter.p, dir, (speed * dt) / R, dt, footing(critter));
  if (!step || (critter.anchor && dist(step.pos, critter.anchor) > WARDEN_LEASH)) {
    if (!line) critter.f = flip(critter.f);
    return;
  }
  critter.p = pushOutOfNodes(step.pos, def.radius * CRITTER_BODY);
  critter.f = tangent(critter.p, step.dir);
}

function holePull(p, speed, dt) {
  const cfg = EVENTS.blackhole, toward = tangent(p, timed.p);
  if (!toward) return p;
  const strength = Math.max(0, Math.min(1, (cfg.duration - timed.left) / cfg.grow, timed.left / cfg.grow));
  return advance(p, toward, Math.min(dist(p, timed.p), speed * cfg.pull * strength * dt) / R);
}

function drawIn(critter, now, dt) {
  if (dist(critter.p, timed.p) <= EVENTS.blackhole.core) {
    removeCritter(critter, -1);
    return true;
  }
  if (critter.def.speed === 0) return false;
  const to = holePull(critter.p, critter.def.speed * slowed(critter, now), dt);
  if (footing(critter)(to)) critter.p = to;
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
  if (owner) return blast(critter.p, cfg.radius, cfg.damage, owner, now, 0);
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

function refillCritters(dt) {
  for (let i = critterQueue.length - 1; i >= 0; i--) {
    const entry = critterQueue[i];
    entry.left -= dt;
    if (entry.left > 0) continue;
    critterQueue.splice(i, 1);
    if (entry.type !== 'blob') {
      spawnPack(entry.type, 1);
      continue;
    }
    const mates = critterQueue.filter((other) => other.type === 'blob').slice(0, Math.round(between(PACK)) - 1);
    for (const mate of mates) critterQueue.splice(critterQueue.indexOf(mate), 1);
    spawnPack('blob', mates.length + 1);
    i = critterQueue.length;
  }
  for (const post of sentinelPosts) {
    if (post.critter) continue;
    post.left -= dt;
    if (post.left <= 0) post.critter = spawnCritter('sentinel', post.p.slice(), { post });
  }
}

function tickCritters(now, dt) {
  refillCritters(dt);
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
    if (pl.y < LAVA_CEILING && dist(pl.p, lm.volcano) <= PLACES.volcano.crater) {
      hurtPlayer(pl, PLACES.volcano.lavaDps * HAZARD_S, LAVA, now);
    }
    if (timedIs('blackhole') && dist(pl.p, timed.p) <= EVENTS.blackhole.core) hurtPlayer(pl, EVENTS.blackhole.dps * HAZARD_S, HOLE, now);
    if (pl.dead || pl.y >= JUMP_DODGE) continue;
    for (const zone of zones.values()) {
      if (zone.kind !== 'fire' || dist(pl.p, zone.p) > zone.r) continue;
      hurtPlayer(pl, EVENTS.meteor.burnDps * HAZARD_S, FIRE, now);
      break;
    }
  }
  for (const zone of zones.values()) if (zone.kind === 'goo') goo(zone, now);
}

function goo(zone, now) {
  const owner = players.get(zone.owner), cfg = ABILITY.goo;
  if (!owner) return;
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || pl.y >= JUMP_DODGE || dist(pl.p, zone.p) > zone.r) continue;
    hurtPlayer(pl, cfg.dps * HAZARD_S, owner, now);
    Object.assign(pl, { slowBy: cfg.slow, slowUntil: now + HAZARD_S * 2000 });
    if (pl.conn) send(pl.conn, { t: 'slow', v: cfg.slow, ms: HAZARD_S * 2000 });
  }
  for (const critter of critters.values()) {
    if (critter.owner === owner.id || dist(critter.p, zone.p) > zone.r) continue;
    Object.assign(critter, { slowBy: cfg.slow, slowUntil: now + HAZARD_S * 2000 });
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
  return scatter(pickOne(alive).p, METEOR_NEAR);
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
  if (kind === 'big') return { r: m.finaleRadius, damage: m.finaleDamage, shards: m.finaleShards, burn: FINALE_BURN_RADIUS, seconds: m.burn, source: METEOR };
  if (kind === 'fire') return { r: e.radius, damage: e.damage, shards: 0, burn: e.radius, seconds: FIREBALL_BURN_S, source: FIREBALL };
  return { r: m.radius, damage: m.damage, shards: 1, burn: m.radius, seconds: m.burn, source: METEOR };
}

function dropRock(p, warn, kind, now) {
  const rock = { id: nextMeteorId++, p: unit(p.map(r4)), at: now + warn * 1000, kind, r: rockSpec(kind).r };
  falling.push(rock);
  broadcast({ t: 'met', id: rock.id, p: rock.p.map(r4), at: rock.at, big: kind === 'big' ? 1 : undefined, fire: kind === 'fire' ? 1 : undefined });
}

function meteorImpact(rock, now) {
  const spec = rockSpec(rock.kind);
  for (const pl of players.values()) {
    if (!pl.dead && dist(pl.p, rock.p) <= spec.r) hurtPlayer(pl, spec.damage, spec.source, now);
  }
  for (const node of nodes) {
    if (spec.shards === 0 || node.hp <= 0 || dist(node.p, rock.p) > spec.r) continue;
    node.hp = 0;
    node.lucky = false;
    node.respawnAt = regrowAt(node, now);
    broadcast({ t: 'n', id: node.id, hp: 0, by: 0 });
  }
  for (let i = 0; i < spec.shards; i++) {
    const p = spec.shards > 1 ? scatter(rock.p, spec.r * 0.8) : rock.p;
    if (onLand(p)) spawnCritter('shard', p, { life: SHARD_LIFE, temp: true });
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
  timed.tickIn += 1;
  for (const pl of players.values()) {
    if (!pl.dead && dist(pl.p, timed.p) <= EVENTS.hill.radius) gainXp(pl, EVENTS.hill.xp, 'hill');
  }
}

function tickFlood() {
  const cfg = EVENTS.flood, elapsed = cfg.duration - timed.left;
  sea = r2(cfg.rise * Math.max(0, Math.min(1, elapsed / cfg.swell, timed.left / cfg.swell)));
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
const TIMED_END = { swarm: endSwarm, flood: () => { sea = 0; }, tiny: () => resize(1), potato: endPotato, giant: endGiant };

function runTimed(now, dt) {
  timed.left -= dt;
  if (Object.hasOwn(TIMED_TICK, timed.k)) TIMED_TICK[timed.k](now, dt);
  if (timed.left > 0) return true;
  if (Object.hasOwn(TIMED_END, timed.k)) TIMED_END[timed.k]();
  broadcast({ t: 'ev', k: 'end', what: timed.k });
  timed = null;
  return false;
}

function swarmType() {
  let roll = Math.random();
  for (const [type, share] of EVENTS.swarm.mix) {
    roll -= share;
    if (roll < 0) return type;
  }
  return EVENTS.swarm.mix[0][0];
}

function startSwarm() {
  const target = leader() ?? randomHuman();
  const clump = spawnPointNear(target.p, EVENTS.swarm.near);
  for (let i = 0; i < EVENTS.swarm.count; i++) {
    const p = scatter(clump, SWARM_SPREAD);
    spawnCritter(swarmType(), onLand(p) ? p : clump.slice(), { temp: true, frenzy: true, prey: target.id });
  }
  startTimed('swarm', target);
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
  for (let i = 0; i < REIGN.pods.count[stage]; i++) {
    const spot = scatter(top.p, REIGN.pods.near), pod = { p: onLand(spot) ? spot : top.p.slice(), at: now + POD_WARN_MS };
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
    dropRock(top.p, EVENTS.meteor.warn, 'stray', now);
    for (let i = 0; i < REIGN.barrage.rocks[stage]; i++) dropRock(scatter(top.p, REIGN.barrage.spread), EVENTS.meteor.warn, 'stray', now);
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
    if (pl.dead || pl.piloting || isDiving(pl, now) || dist(pl.p, ship.p) > EVENTS.ship.board) continue;
    ship.state = 3;
    ship.pilot = pl.id;
    ship.fuel = EVENTS.ship.fuel;
    pl.piloting = 'ship';
    pl.fireAt = 0;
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
    if (onLand(p)) spawnCritter('blob', p, { temp: true });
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
    state: 2, p: pl.p, dir: pl.f, hp: maxHp, maxHp, left: ASCEND.duration, pilot: pl.id, hunt: 0,
    ringIn: 0, spawnIn: 0, ringAt: now + ASCEND.ringEvery * 1000, hits: new Map(), walker: newWalker(),
  };
  Object.assign(pl, { piloting: 'moon', fireAt: 0, actAt: 0, meDirty: true });
  broadcast({ t: 'ev', k: 'ascend', name: pl.name, dur: ASCEND.duration });
}

function descend(now, survived) {
  const { hits, maxHp } = boss, pilot = players.get(boss.pilot);
  boss = null;
  moonFreeAt = now + ASCEND.cooldown * 1000;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  broadcast({ t: 'ev', k: 'descend', name: pilot ? pilot.name : null, byName: top ? top.pl.name : null, survived: survived ? 1 : undefined });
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
  tiny: () => {
    startTimed('tiny', null);
    resize(EVENTS.tiny.scale);
    const until = clock.now() + EVENTS.tiny.shield * 1000;
    for (const pl of players.values()) if (!pl.dead) pl.protectedUntil = Math.max(pl.protectedUntil, until);
  },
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
  broadcast({ t: 'potato', id: holder.id, name: holder.name });
}

function passPotato(from, to, now) {
  if (!timedIs('potato') || timed.target !== from.id || to.dead || to.piloting || now < timed.passAt) return;
  Object.assign(timed, { target: to.id, name: to.name, passAt: now + EVENTS.potato.pass * 1000 });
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
  hurtPlayer(holder, holder.maxHp * 10, potato, now);
}

function resize(scale) {
  shrink = scale;
  for (const pl of players.values()) setProgress(pl);
  rosterDirty = true;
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
    pl.p = spots[movers.indexOf(order[(i + shift) % order.length])];
    pl.stillAt = pl.p;
    pl.stillSince = now;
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
  for (let tries = 0; tries < EVENTS.cycle.length; tries++) {
    if (events.index === events.order.length) {
      events.order = shuffled(EVENTS.cycle);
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
    events.wait = EVENTS.gap;
    return;
  }
  if (!CLI && !humanCount()) return;
  events.wait -= dt;
  if (events.wait > 0) return;
  const name = nextEvent();
  if (name) EVENT_START[name]();
  if (!name || Object.hasOwn(SIDE_EVENTS, name)) events.wait = EVENTS.gap;
  else events.active = name;
}

function trackMotion(pl, dt) {
  if (dt <= 0) return;
  const k = 0.3 / dt;
  for (let i = 0; i < 3; i++) pl.vel[i] = pl.vel[i] * 0.7 + (pl.p[i] - pl.was[i]) * k;
  pl.was = pl.p;
}

function addBot(now, brain = HOUSE_BRAIN, skill = BOT_SKILL, coached = !brain) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  const free = BOT_NAMES.filter((name) => !used.has(name));
  const bot = addPlayer(uniqueName(pickOne(free.length ? free : BOT_NAMES)), null, now);
  bot.bot = {
    walker: newWalker(), vy: 0, jumpAt: 0, diving: 0, brain, skill, coach: coached ? newCoach() : null, lesson: false,
    mind: new Uint8Array(N_HEADS), thinkIn: Math.random() * skill.react, slots: Array(SLOTS).fill(null), focus: null, incoming: null,
    rew: 0, step: -1, kos: 0, deaths: 0,
  };
  return bot;
}

function rebalanceBots() {
  const bots = [...players.values()].filter((pl) => pl.bot).sort((a, b) => a.score - b.score);
  const want = Math.min(MAX_BOTS, Math.max(0, POPULATION - (players.size - bots.length)));
  for (let i = bots.length; i < want; i++) {
    const held = bots.map((bot) => bot.bot.tier);
    const tier = BOT_MIX.find((name) => {
      const at = held.indexOf(name);
      if (at < 0) return true;
      held.splice(at, 1);
      return false;
    }) ?? BOT_MIX[0];
    const bot = addBot(clock.now(), TIER_BRAINS[tier], BOT_TIERS[tier]);
    bot.bot.tier = tier;
    bots.push(bot);
  }
  for (let i = 0; i < bots.length - want; i++) players.delete(bots[i].id);
}

const HOUSE_NET = BRAIN_FILE ? makeNet(readBrain(BRAIN_FILE)) : null;
const HOUSE_BRAIN = HOUSE_NET ? { net: HOUSE_NET, record: false, sharp: Number(process.env.BOT_SHARP || 1) } : null;
const TIER_BRAINS = Object.fromEntries(Object.entries(BOT_TIERS).map(([name, tier]) => [name, HOUSE_NET && tier.brain ? { net: HOUSE_NET, record: false, sharp: tier.sharp } : null]));
const SLOT = { player: 1, menace: 4, farm: 6 };
const PLAYER_IN = 20 + CLASS_KEYS.length, MENACE_IN = 6, FARM_IN = 11;
const CHARGES = [0, 0, 0.5, 1];
const sense = new Float32Array(N_IN);
const mask = new Uint8Array(N_LOGITS);
const labels = new Uint8Array(N_HEADS);
const book = { n: 0, cap: 0 };
const order = { heading: null, allowed: null, target: null, fire: false, charge: 0, jump: false, act: false, dive: false, face: null };
const wish = { dir: null, swim: false, brave: false, moving: false, face: null, target: null, fire: false, charge: 0, jump: false, act: false, dive: false };
const aimScratch = [0, 0, 0];

const targetable = (pl, now) => !pl.dead && !isHidden(pl, now) && !untouchable(pl, now);
const botLive = (thing, now) => (thing.def ? thing.hp > 0 : targetable(thing, now));
const botCanJump = (bot, now) => bot.y === 0 && bot.bot.vy === 0 && !bot.bot.diving && now >= bot.bot.jumpAt;
const botCanDive = (bot, now) => swimming(bot) && !bot.bot.diving && now - bot.surfacedAt >= SWIM.diveCooldown * 1000;
const botClears = (bot, threat) => bot.stats.jump * threat.tau - (GRAVITY * threat.tau * threat.tau) / 2 > threat.alt + threat.r + BOT_CLEARANCE;
const critterPower = (def) => Math.max(def.touch, def.shoot?.damage ?? 0, def.fuse?.damage ?? 0, def.charge?.damage ?? 0);
const botStride = (bot, now) => bot.stats.moveSpeed * paceOf(paceSize(bot)) * slowed(bot, now) * (swimming(bot) ? SWIM.speed : 1)
  * (now - bot.firedAt < BOT_FIRING_MS ? 1 - (1 - bot.stats.fireSlow) * (bot.stats.ramp ? bot.heat : 1) : 1);

// The bot's body: what it can sense and how an order turns into movement, jumps and shots. Every choice comes from the mind (a brain) or, for coached bots, from the coach.

function hazardAt(p) {
  if (dist(p, lm.volcano) < LAVA_KEEPOUT) return lm.volcano;
  if (timedIs('blackhole') && dist(p, timed.p) < EVENTS.blackhole.core + BOT_HOLE_GAP) return timed.p;
  for (const zone of zones.values()) if (dist(p, zone.p) < zone.r + 0.5) return zone.p;
  for (const rock of falling) if (dist(p, rock.p) < rock.r + 0.5) return rock.p;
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
  return best && [bestGap, best];
}

function nearestWater(p) {
  let best = null, bestGap = BOT_WATER_RANGE;
  for (const spot of waterSpots) {
    const gap = dist(p, spot);
    if (gap < bestGap && heightAt(spot) < SWIM.depth + sea) {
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
      return { tau: left, shell: true, alt: 0, r: 0, dir: null, away: [bot.p[0] - aimScratch[0], bot.p[1] - aimScratch[1], bot.p[2] - aimScratch[2]] };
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
    worst = { tau, shell: false, alt: altitudeOf(shot, shot.dist + along), r: shot.r, dir: [dx, dy, dz], away: [wx - dx * k, wy - dy * k, wz - dz * k] };
  }
  return worst;
}

// The four things most worth harvesting from here: experience per hit point, discounted by distance.
function botFarms(bot) {
  const best = [];
  const weigh = (thing, wild) => {
    const gap = dist(bot.p, thing.p), worth = thing.def.xp / thing.def.hp / (6 + gap);
    if (best.length === 4 && worth <= best[3][0]) return;
    let at = best.length < 4 ? best.length : 3;
    while (at > 0 && best[at - 1][0] < worth) at--;
    best.splice(at, 0, [worth, thing, gap, wild]);
    if (best.length > 4) best.pop();
  };
  for (const node of nodes) if (node.hp > 0 && !node.def.blast) weigh(node, false);
  for (const critter of critters.values()) if (critter.owner !== bot.id && critter.def.xp > 0) weigh(critter, true);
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
  const able = stats.dash > 0 || stats.reflect > 0 || stats.turrets > 0;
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
  flag(stats.stealth > 0);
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
  flag(isHidden(bot, now));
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
  flag(timedIs('tiny'));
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
  mask[HEAD_OFFSET[HEAD.act] + 1] = able && now >= bot.actAt && !inSprings(bot.p) && !swimming(bot) && !bot.piloting ? 1 : 0;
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
  if (s.coach) {
    coachLabel(bot, now);
    book.lab.set(labels, i * N_HEADS);
    if (s.lesson) for (let h = 0; h < N_HEADS; h++) s.mind[h] = labels[h] === NO_LABEL ? 0 : labels[h];
  }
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
  if (!step) return false;
  bot.p = pushOutOfNodes(step.pos, BOT_BODY);
  bot.stillSince = now;
  return true;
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
  for (const node of nodes) {
    if (node.hp <= 0) continue;
    const wx = node.p[0] - from[0], wy = node.p[1] - from[1], wz = node.p[2] - from[2];
    const along = (wx * line[0] + wy * line[1] + wz * line[2]) * R;
    if (along < SHOT_LEAD || along > gap - 1) continue;
    const up = (wx * from[0] + wy * from[1] + wz * from[2]) * R, reach = node.def.radius + r;
    if ((wx * wx + wy * wy + wz * wz) * R * R - along * along - up * up < reach * reach) return true;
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

// The gun sight: the direction and elevation that land a shot on a moving target, and whether the target is within reach.
function botAim(bot, target) {
  const { stats } = bot, reach = shotRange(stats);
  if (stats.lob > 0) {
    const at = leadPoint(bot, target, stats.shotSpeed * ABILITY.lob.speed), line = tangent(bot.p, at);
    const wanted = (dist(bot.p, at) - SHOT_LEAD) / reach, flat = Math.min(1, Math.max(Math.cos(MAX_ELEVATION), wanted));
    return line && { line, e: Math.acos(flat), sure: Math.abs(flat - wanted) * reach <= stats.splash };
  }
  let at = leadPoint(bot, target, stats.shotSpeed), e = botArc(bot, at);
  if (e > 0) {
    at = leadPoint(bot, target, stats.shotSpeed * Math.cos(e));
    e = Math.acos(Math.min(1, Math.max(Math.cos(MAX_ELEVATION), (dist(bot.p, at) - SHOT_LEAD + BOT_ARC_PAST) / reach)));
  }
  const line = tangent(bot.p, at);
  return line && { line, e, sure: dist(bot.p, at) <= Math.min(BOT_RANGE, reach) * 0.95 };
}

function botAir(bot, now, dt) {
  const s = bot.bot;
  if (s.diving || (s.vy === 0 && bot.y === 0)) return;
  bot.y += s.vy * dt;
  s.vy -= GRAVITY * dt;
  if (bot.y > 0) return;
  bot.y = 0;
  s.vy = 0;
  s.jumpAt = now + JUMP_COOLDOWN * 1000;
  stomp(bot, now);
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
  s.vy = 0;
  Object.assign(bot, { y: SWIM.diveDepth, under: true, diveOk: true, diveAt: now });
}

function botBody(bot, now, dt) {
  const s = bot.bot;
  botDive(bot, now, order.dive);
  if (order.jump && botCanJump(bot, now)) s.vy = bot.stats.jump;
  if (order.act) act(bot, now);
  const moved = botMove(bot, order.heading, dt, now, order.allowed);
  const sight = order.target && botAim(bot, order.target);
  if (sight) {
    bot.f = rotate(bot.p, sight.line, (Math.random() * 2 - 1) * s.skill.aim * DEGREE);
    if (order.fire) fire(bot, bot.f, sight.e, now, order.charge);
  } else if (order.face) {
    bot.f = order.face;
  }
  return moved;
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
  order.face = order.heading;
}

function botTick(bot, now, dt) {
  const s = bot.bot;
  if (bot.dead) {
    s.vy = 0;
    if (s.coach) Object.assign(s.coach, { target: null, foe: 0, resting: false });
    return;
  }
  if (timedIs('blackhole') && !bot.piloting) bot.p = pushOutOfNodes(holePull(bot.p, botStride(bot, now), dt), BOT_BODY);
  botAir(bot, now, dt);
  if (canAscend(bot)) ascend(bot, now);
  if (bot.piloting === 'moon') act(bot, now);
  if (bot.evo) evolve(bot, pickOne(bot.evo));
  if (bot.offer) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  s.incoming = botIncoming(bot, now);
  if (s.coach) coach(bot, now, dt);
  if (s.brain && (s.thinkIn -= dt) <= 0) {
    s.thinkIn += s.skill.react;
    botThink(bot, now);
  }
  if (s.brain) mindOrder(bot, now);
  else coachOrder(bot);
  const moved = botBody(bot, now, dt);
  if (s.coach && (s.lesson || !s.brain) && wish.moving && !moved) s.coach.strafe = -s.coach.strafe;
}

// The coach: the hand-written bot. It plays the scripted bots and teaches a new brain by saying what it would do in the brain's place. Nothing here runs for a bot that has only a brain.

const newCoach = () => ({
  target: null, retargetIn: 0, foe: 0, foeLeft: 0, rival: 0, resting: false, scanIn: Math.random() * BOT_SCAN_S,
  strafe: 1, strafeLeft: 0, wobble: 0, evade: null, chargedFor: -1, charge: 0,
});

const dangerAt = (p, bot) => hazardAt(p) ?? (bot.level < BOT_SENTINEL_LEVEL && dist(p, lm.crown) < CROWN_KEEPOUT - 3 ? lm.crown : null);

function pit(a, b) {
  if (a.bot.coach) a.bot.coach.rival = b.id;
  if (b.bot.coach) b.bot.coach.rival = a.id;
}

function coachFoe(bot, now) {
  const c = bot.bot.coach;
  const rival = players.get(c.rival);
  if (rival) return rival.dead || isHidden(rival, now) || untouchable(rival, now) ? null : rival;
  const giant = timedIs('giant') ? players.get(timed.target) : null;
  if (giant && giant !== bot && !giant.dead && !isHidden(giant, now) && !untouchable(giant, now) && dist(bot.p, giant.p) < BOT_GIANT_RANGE) return giant;
  const foe = players.get(c.foe);
  if (foe && !foe.dead && c.foeLeft > 0 && !isHidden(foe, now) && !untouchable(foe, now)) return foe;
  c.foe = 0;
  if (c.scanIn > 0) return null;
  c.scanIn = BOT_SCAN_S;
  let nearest = null, nearestGap = BOT_AGGRO_RANGE;
  for (const pl of players.values()) {
    if (pl === bot || pl.dead || isHidden(pl, now) || pl.level < BOT_AGGRO_LEVEL) continue;
    if (pl.level < bot.level - BOT_AGGRO_LEVEL_GAP || untouchable(pl, now)) continue;
    const gap = dist(bot.p, pl.p);
    if (gap <= nearestGap) {
      nearest = pl;
      nearestGap = gap;
    }
  }
  if (!nearest || Math.random() >= BOT_AGGRO_CHANCE) return null;
  c.foe = nearest.id;
  c.foeLeft = BOT_GRUDGE_S;
  return nearest;
}

function coachTarget(bot) {
  const veteran = bot.level >= BOT_SENTINEL_LEVEL;
  let best = null, bestWeight = 0;
  const weigh = (thing) => {
    if (!veteran && dist(thing.p, lm.crown) < CROWN_KEEPOUT) return;
    const weight = (thing.def.xp / thing.def.hp / (6 + dist(bot.p, thing.p))) * (0.5 + Math.random());
    if (weight > bestWeight) {
      best = thing;
      bestWeight = weight;
    }
  };
  for (const node of nodes) if (node.hp > 0 && !node.def.blast) weigh(node);
  for (const critter of critters.values()) {
    if (critter.owner === bot.id || (critter.type === 'golem' && bot.level < BOT_GOLEM_LEVEL)) continue;
    if ((critter.type === 'warden' || critter.type === 'sentinel') && !veteran) continue;
    weigh(critter);
  }
  return best;
}

function coachThreat(bot) {
  let nearest = null, nearestGap = BOT_THREAT_RANGE;
  for (const critter of critters.values()) {
    if (critter.def.touch === 0 || critter.owner === bot.id) continue;
    const gap = dist(bot.p, critter.p) - critter.def.radius;
    if (gap < nearestGap) {
      nearest = critter;
      nearestGap = gap;
    }
  }
  return nearest;
}

function coachBand(bot, target) {
  const { stats } = bot, duel = target.radius !== undefined;
  if (stats.lob > 0) return [shotRange(stats) * 0.55 + SHOT_LEAD, shotRange(stats) * 0.9 + SHOT_LEAD];
  if (duel && stats.stomp >= BOT_STOMP_MIN) return BOT_STOMP_BAND;
  const reach = Math.min(BOT_RANGE, shotRange(stats));
  if (!duel) return [Math.min(BOT_FARM_BAND[0], reach * 0.3), Math.min(BOT_FARM_BAND[1], reach * 0.8)];
  if (stats.drones > 0) return [Math.min(BOT_KITE_BAND[0], reach * 0.5), Math.min(ABILITY.drone.range - 3, reach * 0.8)];
  return [reach * BOT_DUEL_SHARE[0], reach * BOT_DUEL_SHARE[1]];
}

function coachCharge(bot) {
  const c = bot.bot.coach;
  if (bot.stats.charge === 0) return 0;
  if (c.chargedFor !== bot.volleys) {
    c.chargedFor = bot.volleys;
    c.charge = Math.random() < BOT_CHARGE_CHANCE ? 0.5 + Math.random() * 0.5 : 0;
  }
  return c.charge;
}

function coachMove(dir, swim = false) {
  wish.dir = dir;
  wish.swim = swim;
  wish.moving = true;
}

function coachShoot(bot, target) {
  wish.target = target;
  wish.fire = Boolean(botAim(bot, target)?.sure);
  wish.charge = wish.fire ? coachCharge(bot) : 0;
}

function coachDodge(bot, now) {
  const c = bot.bot.coach, threat = bot.bot.incoming;
  c.evade = null;
  if (!threat || shielded(bot, now)) return;
  if (bot.stats.reflect > 0 && now >= bot.actAt) {
    wish.act = true;
    return;
  }
  if (!threat.shell && botCanJump(bot, now) && botClears(bot, threat)) {
    wish.jump = true;
    return;
  }
  c.evade = tangent(bot.p, threat.away) ?? (threat.dir ? tangent(bot.p, cross(bot.p, threat.dir).map((v) => v * c.strafe)) : null);
}

function coachEngage(bot, target, now) {
  const c = bot.bot.coach, { stats } = bot;
  const toward = tangent(bot.p, target.p);
  if (!toward) return;
  const gap = dist(bot.p, target.p), duel = target.radius !== undefined;
  const [near, far] = coachBand(bot, target);
  const stomper = duel && stats.stomp >= BOT_STOMP_MIN;
  if (duel && ((stats.dash > 0 && gap >= BOT_DASH_RANGE[0] && gap <= BOT_DASH_RANGE[1]) || stats.turrets > 0)) wish.act = true;
  if (stomper && botCanJump(bot, now)) {
    const air = (2 * stats.jump) / GRAVITY;
    if (gap - stats.moveSpeed * paceOf(paceSize(bot)) * air * 0.8 <= STOMP_RADIUS - 1 && now + air * 1000 - bot.lastStomp >= STOMP_GAP_MS) wish.jump = true;
  }
  const rushing = now < bot.dashUntil || (stomper && bot.y > 0);
  if (rushing) c.evade = null;
  const lean = rushing ? 0 : gap > far ? (stomper ? 0.25 : 0.5) : gap < near ? 2.5 : Math.PI / 2 + c.wobble;
  coachMove(rotate(bot.p, toward, c.strafe * lean), (duel && swimming(target)) || gap > far * 1.3);
  coachShoot(bot, target);
}

function coachBackOff(bot, threat) {
  const toward = tangent(bot.p, threat.p);
  if (!toward) return;
  coachMove(rotate(bot.p, toward, Math.PI + bot.bot.coach.strafe * 0.4), true);
  coachShoot(bot, threat);
}

function coachErrand(bot) {
  if (ship && ship.state === 2 && dist(bot.p, ship.p) < BOT_ERRAND_RANGE) return { p: ship.p, hold: 0 };
  if (timed && timed.k === 'hill' && dist(bot.p, timed.p) < BOT_ERRAND_RANGE) return { p: timed.p, hold: EVENTS.hill.radius * 0.6 };
  return null;
}

function coachGoTo(bot, errand) {
  const toward = tangent(bot.p, errand.p);
  if (!toward) return;
  const inside = dist(bot.p, errand.p) <= errand.hold;
  coachMove(rotate(bot.p, toward, inside ? (bot.bot.coach.strafe * Math.PI) / 2 : 0), true);
  wish.face = toward;
}

function coachRest(bot, foe) {
  const c = bot.bot.coach;
  if (bot.stats.stealth > 0 && (!foe || dist(bot.p, foe.p) > BOT_VANISH_GAP)) return;
  const chaser = foe && dist(bot.p, foe.p) < BOT_FLEE_RANGE ? tangent(bot.p, foe.p) : null;
  if (chaser) {
    const water = !swimming(bot) && nearestWater(bot.p);
    const away = water ? tangent(bot.p, water) : rotate(bot.p, chaser, Math.PI + c.strafe * BOT_WOBBLE);
    if (away) coachMove(away, true);
    coachShoot(bot, foe);
    return;
  }
  const toward = tangent(bot.p, lm.springs);
  if (!toward) return;
  const inside = dist(bot.p, lm.springs) < PLACES.springs.radius - 1.5;
  coachMove(rotate(bot.p, toward, inside ? (c.strafe * Math.PI) / 2 : 0));
  wish.face = toward;
}

function coachFarm(bot, now) {
  const c = bot.bot.coach, errand = coachErrand(bot), golden = critters.get(goldenId);
  if (errand) return coachGoTo(bot, errand);
  if (golden && dist(bot.p, golden.p) < BOT_ERRAND_RANGE) c.target = golden;
  if (!c.target || c.target.hp <= 0 || c.retargetIn <= 0) {
    c.target = coachTarget(bot);
    c.retargetIn = BOT_RETARGET_S;
  }
  if (c.target) coachEngage(bot, c.target, now);
}

function coach(bot, now, dt) {
  const c = bot.bot.coach;
  Object.assign(wish, { dir: null, swim: false, brave: false, moving: false, face: null, target: null, fire: false, charge: 0, jump: false, act: false });
  c.foeLeft -= dt;
  c.scanIn -= dt;
  c.retargetIn -= dt;
  c.strafeLeft -= dt;
  if (c.strafeLeft <= 0) {
    c.strafe = -c.strafe;
    c.strafeLeft = between(BOT_STRAFE_S);
    c.wobble = (Math.random() * 2 - 1) * BOT_WOBBLE;
  }
  if (bot.hp < BOT_FLEE_HP * bot.maxHp) c.resting = true;
  else if (bot.hp > BOT_RESTED_HP * bot.maxHp) c.resting = false;
  wish.dive = bot.hp < BOT_FLEE_HP * bot.maxHp || now - bot.lastHurt <= BOT_DIVE_SCARE_MS;
  const foe = coachFoe(bot, now), threat = coachThreat(bot);
  coachDodge(bot, now);
  if (threat) coachBackOff(bot, threat);
  else if (c.resting) coachRest(bot, foe);
  else if (foe) coachEngage(bot, foe, now);
  else coachFarm(bot, now);
  if (!wish.moving) return;
  const danger = dangerAt(bot.p, bot), escape = danger && tangent(danger, bot.p);
  wish.brave = Boolean(escape);
  wish.dir = escape ? tangent(bot.p, escape) : c.evade ?? wish.dir;
}

function coachOrder(bot) {
  const afloat = swimming(bot), { swim, brave } = wish;
  order.heading = wish.dir;
  order.allowed = (pos) => (swim || afloat || heightAt(pos) >= SWIM.depth + sea) && (brave || !dangerAt(pos, bot));
  order.target = wish.target;
  order.fire = wish.fire;
  order.charge = wish.charge;
  order.jump = wish.jump;
  order.act = wish.act;
  order.dive = wish.dive;
  order.face = wish.face;
}

// What the coach wants, said in the brain's own words: one option per head, or NO_LABEL where the brain has no way to say it.
function coachLabel(bot, now) {
  const s = bot.bot, ax = botAxis(bot, now), side = cross(bot.p, ax);
  const turn = wish.dir ? Math.round(Math.atan2(dot(wish.dir, side), dot(wish.dir, ax)) / ((2 * Math.PI) / MOVES)) : 0;
  const at = wish.target ? s.slots.indexOf(wish.target) : 0;
  labels[HEAD.move] = wish.dir ? 1 + ((turn + MOVES) % MOVES) : 0;
  labels[HEAD.target] = at < 0 ? NO_LABEL : at;
  labels[HEAD.fire] = !wish.fire ? 0 : wish.charge <= 0 ? 1 : wish.charge < 0.75 ? 2 : 3;
  labels[HEAD.jump] = wish.jump ? 1 : 0;
  labels[HEAD.act] = wish.act ? 1 : 0;
  labels[HEAD.dive] = wish.dive ? 1 : 0;
}

function simulate(now, dt) {
  respawnNodes(now);
  burnFuses(now);
  for (const pl of players.values()) {
    if (pl.dead && pl.bot && now >= pl.respawnAt) respawn(pl, now);
    regenerate(pl, now, dt);
    if (pl.burn && !pl.dead) smoulder(pl, dt, (owner, n) => hurtPlayer(pl, n, owner, now));
    if (pl.dead) continue;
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
    tickCritters(now, dt);
    tickEvents(now, dt);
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
  const sockets = [...conns].map((conn) => conn.socket);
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
      write(conn, PING_FRAME);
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

function startServer() {
  rebalanceBots();
  populateCritters();
  const server = http.createServer(onRequest);
  server.on('upgrade', onUpgrade);
  server.listen(PORT, HOST, () => {
    console.log(`Moonlet on http://${HOST}:${PORT} (seed ${SEED})`);
    console.log(`${nodes.length} nodes: ${countByType(nodes)}`);
    console.log(`${critters.size} critters: ${countByType(critters.values())}`);
    setInterval(tick, TICK_MS);
    setInterval(upkeep, 1000);
  });
}

function resetArena() {
  players.clear();
  shots.clear();
  critters.clear();
  zones.clear();
  fuses.clear();
  critterQueue.length = 0;
  for (const post of sentinelPosts) Object.assign(post, { critter: null, left: 0 });
  for (const node of nodes) Object.assign(node, { hp: node.def.hp, lucky: arena.world && rollLucky(node), fuse: null, respawnAt: 0 });
  boss = null;
  ship = null;
  meteor = null;
  timed = null;
  goldenId = 0;
  sea = 0;
  falling.length = 0;
  Object.assign(reign, { id: 0, base: 0, stage: 0, pods: [], woke: false });
  Object.assign(events, { wait: EVENTS.firstDelay, order: [...EVENTS.cycle], index: 0, active: null });
  for (const table of Object.values(tally)) for (const key of Object.keys(table)) delete table[key];
}

function step() {
  clock.ms += TICK_MS;
  simulate(clock.ms, TICK_MS / 1000);
}

function outfit(bot, cls, level) {
  Object.assign(bot, { cls, level, pending: Array(level - 1).fill(false) });
  refreshStats(bot);
  for (openOffer(bot); bot.offer;) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  setProgress(bot);
  bot.hp = bot.maxHp;
}

function duelist({ cls, level, brain = HOUSE_BRAIN, skill = BOT_SKILL, coached = !brain }, spot) {
  const bot = addBot(clock.ms, brain, skill, coached);
  Object.assign(bot, { p: spot.slice(), frozen: true });
  Object.assign(bot, { was: bot.p, stillAt: bot.p, f: tangent(bot.p, Math.abs(bot.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) });
  outfit(bot, cls, level);
  return bot;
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
  pit(a, b);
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
  const total = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {} }, ended = {}, led = {};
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
}

function runCli() {
  arena.world = CLI === 'ffa';
  const began = performance.now(), start = clock.ms;
  ({ duel: runDuel, matrix: runMatrix, gap: runGap, ffa: runFfa })[CLI]();
  const real = (performance.now() - began) / 1000, simulated = (clock.ms - start) / 1000;
  console.log(`seed ${SEED}: ${Math.round(simulated)} simulated seconds in ${real.toFixed(1)} real seconds, ${Math.round(simulated / real)} simulated seconds per real second`);
}

const GYM = {
  ffaRoles: ['learn', 'learn', 'learn', 'learn', 'learn', 'learn', 'past', 'past', 'script', 'script'],
  ffaSeconds: 360,
  headStarts: [1, 1, 1, 4, 8, 12, 16, 22],
  duelLevels: [1, 4, 8, 10, 14, 18, 20, 25, 30],
  duelGaps: [0, 0, 0, 0, -3, 3, -6, 6],
  duelFoes: ['script', 'script', 'learn', 'past'],
  evalLevels: [6, 14, 24],
};
const gym = { kind: null, endAt: 0, pair: null, gamma: 0.995, clone: false, beta: 0, brains: { learn: null, past: null } };
const randomSkill = () => ({ aim: 2 + Math.random() * 7, dodge: 0.1 + Math.random() * 0.8, react: BOT_THINK_S + Math.random() * 0.2 });
const classesAt = (level) => CLASS_KEYS.filter((id) => CLASSES[id].tier === EVOLVE_LEVELS.filter((gate) => level >= gate).length);

// While cloning, every brain seat is a learner the coach labels, and a `beta` share of them also act out the coach's labels.
function gymCast(role) {
  const learn = role === 'learn' || (gym.clone && role === 'past');
  return {
    brain: learn ? gym.brains.learn : role === 'past' ? gym.brains.past : null,
    coached: role === 'script' || (learn && gym.clone), lesson: learn && gym.clone && Math.random() < gym.beta,
  };
}

function gymTruncate() {
  for (const bot of players.values()) {
    if (!bot.bot || bot.bot.step < 0) continue;
    botSense(bot, clock.ms);
    botClose(bot, 1, gym.gamma * forward(bot.bot.brain.net, sense));
  }
}

function gymFfa() {
  arena.world = true;
  resetArena();
  populateCritters();
  for (const role of shuffled(GYM.ffaRoles)) {
    const part = gymCast(role), bot = addBot(clock.ms, part.brain, randomSkill(), part.coached), level = pickOne(GYM.headStarts);
    bot.bot.lesson = part.lesson;
    if (level === 1) continue;
    outfit(bot, pickOne(classesAt(level)), level);
    bot.score = xpTotal(level);
  }
  gym.endAt = clock.ms + GYM.ffaSeconds * 1000;
}

function gymDuel() {
  arena.world = false;
  resetArena();
  const level = pickOne(GYM.duelLevels), other = Math.max(1, Math.min(LEVEL_CAP, level + pickOne(GYM.duelGaps)));
  const [here, there] = duelSpots(), mine = gymCast('learn'), theirs = gymCast(pickOne(GYM.duelFoes));
  const a = duelist({ cls: pickOne(classesAt(level)), level, brain: mine.brain, skill: randomSkill(), coached: mine.coached }, here);
  const b = duelist({ cls: pickOne(classesAt(other)), level: other, brain: theirs.brain, skill: randomSkill(), coached: theirs.coached }, there);
  a.bot.lesson = mine.lesson;
  b.bot.lesson = theirs.lesson;
  pit(a, b);
  gym.pair = [a, b];
  gym.endAt = clock.ms + DUEL_LIMIT_S * 1000;
}

function bookRoom(cap) {
  book.n = 0;
  if (book.cap >= cap) return;
  Object.assign(book, {
    cap, obs: new Float32Array(cap * N_IN), mask: new Uint8Array(cap * N_LOGITS), acts: new Uint8Array(cap * N_HEADS), lab: new Uint8Array(cap * N_HEADS),
    logp: new Float32Array(cap), val: new Float32Array(cap), rew: new Float32Array(cap), done: new Uint8Array(cap), next: new Int32Array(cap),
    adv: new Float32Array(cap), ret: new Float32Array(cap),
  });
}

function gymRollout({ w, past, samples, gamma, lambda, clone = false, beta = 0 }, kind) {
  gym.brains.learn.net.w.set(w);
  gym.brains.past.net.w.set(past);
  gym.gamma = gamma;
  gym.beta = beta;
  bookRoom(samples + 2 * POPULATION);
  const began = clock.ms;
  if (gym.kind !== kind || gym.clone !== clone) {
    gym.kind = kind;
    gym.clone = clone;
    if (kind === 'ffa') gymFfa();
    else gymDuel();
  }
  for (const bot of players.values()) Object.assign(bot.bot, { rew: 0, step: -1 });
  while (book.n < samples) {
    if (kind === 'ffa' && clock.ms >= gym.endAt) {
      gymTruncate();
      gymFfa();
    } else if (kind === 'duel' && (gym.pair[0].dead || gym.pair[1].dead || clock.ms >= gym.endAt)) {
      for (const bot of gym.pair) botClose(bot, 1);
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
  const stats = { n: 0, policy: 0, value: 0, entropy: 0, kl: 0, clipped: 0, heads: 0, agree: 0 };
  net.w.set(w);
  for (let i = 0; i < book.n; i++) {
    if ((i + epoch * 7919) % mbs !== mb) continue;
    const x = book.obs.subarray(i * N_IN, (i + 1) * N_IN);
    if (cfg.clone) imitate(net, g, x, book.mask, i * N_LOGITS, book.lab, i * N_HEADS, book.ret[i], cfg, stats);
    else accumulate(net, g, x, book.mask, i * N_LOGITS, book.acts, i * N_HEADS, book.logp[i], book.adv[i], book.ret[i], cfg, stats);
  }
  return { g: Float32Array.from(g), stats };
}

// `brains` lists weight sets; a side or seat names one by index, or -1 for the coach.
function gymEval({ brains, kind, games, minutes, sides = [0, -1], sharps = [1, 1], skills = [BOT_SKILL, BOT_SKILL], seats }) {
  const nets = brains.map((w) => makeNet(w));
  const brain = (at, sharp) => (at < 0 ? null : { net: nets[at], record: false, sharp });
  gym.kind = null;
  if (kind === 'duel') {
    const rows = GYM.evalLevels.map((level) => ({ level, wins: 0, losses: 0, draws: 0, seconds: 0 })), classes = {};
    arena.world = false;
    for (let game = 0; game < games; game++) {
      const row = rows[game % rows.length], cls = pickOne(classesAt(row.level)), swap = game % 2;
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
  process.on('message', (msg) => {
    if (msg.t === 'rollout') {
      if (!gym.brains.learn) {
        gym.brains.learn = { net: makeNet(msg.w), record: true, sharp: 1 };
        gym.brains.past = { net: makeNet(msg.past), record: false, sharp: 1 };
      }
      process.send(gymRollout(msg, kind));
    } else if (msg.t === 'grad') process.send(gymGrad(msg));
    else if (msg.t === 'eval') process.send(gymEval(msg));
    else if (msg.t === 'quit') process.exit(0);
  });
  process.send({ ready: true });
}

if (CLI === 'worker') runWorker();
else if (CLI) runCli();
else startServer();
