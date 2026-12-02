import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  R, WADE_LIMIT, TICK_MS, JUMP_DODGE, PLAYER_RADIUS, SELF_HIT_AFTER, SELF_HIT_SCALE, LEVEL_CAP, PROTECT_MS,
  RESPAWN_MS, DEATH_LEVEL_KEEP, RARITY_WEIGHTS, xpNeed, xpTotal, bounty, sizeOf, NODE_TYPES, CRITTERS,
  CRITTER_KEYS, EVENTS, SHOT_KIND, CARDS, deriveStats, shotRange, shotPosition, makeWorld,
} from './shared/world.js';

const ROOT = import.meta.dirname;
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const SEED = Number(process.env.SEED || 7);

const MAX_CONNS = 40;
const MAX_PAYLOAD = 16 * 1024;
const MAX_MESSAGES_PER_S = 80;
const MAX_BACKLOG = 1024 * 1024;
const PING_MS = 15000;
const SILENT_MS = 40000;
const SNAPSHOT_TICKS = Math.round(100 / TICK_MS);

const MOVE_LIMIT = 8;
const MAX_JUMP = 12;
const MAX_NAME = 14;
const SPAWN_CLEARANCE = 2;
const BITER_CLEARANCE = 12;
const LAND_MIN = WADE_LIMIT + 0.1;
const REGEN_DELAY_MS = 5000;
const ASSIST_MS = 15000;
const ME_HP_MS = 250;
const STOMP_ARM = 0.5;
const STOMP_RADIUS = 3.5;
const STOMP_GAP_MS = 1000;

const MAX_SHOTS = 3000;
const SHOT_STEP = 0.6;
const SHOT_LEAD = 0.9;
const BARREL_GAP = 0.45;
const FIRE_SLACK_MS = 40;
const PELLETS = 5;
const PELLET_SPREAD = 0.3;
const PELLET_DAMAGE = 0.45;
const MINE_MS = 20000;
const MINE_DAMAGE = 3;
const MINE_RADIUS = 2;
const SPLIT_ANGLES = [-0.5, 0, 0.5];
const SPLIT_DAMAGE = 0.5;
const SPLIT_RANGE = 25;
const RARE_ONLY = [0, 0, 1];

const CRITTER_BODY = 0.5;
const CRITTER_LIFE = { golden: 45, shard: 60 };
const CRITTER_RESPAWN_S = [20, 40];
const GOLEM_FLOOR = 2.2;
const GOLEM_SPAWN_FLOOR = 2.5;
const TOUCH_GAP_S = 0.8;
const JINK_S = 0.3;
const CRITTER_HABITS = {
  blob: { pace: 0.4, go: [2, 4], rest: [0.5, 2], turn: 1.2, jink: 0, floor: LAND_MIN },
  hopper: { pace: 1, go: [0.25, 0.5], rest: [0.3, 1], turn: Math.PI, jink: 0.7, floor: LAND_MIN },
  golem: { pace: 0.5, go: [3, 6], rest: [1, 3], turn: 1, jink: 0, floor: GOLEM_FLOOR },
  golden: { pace: 0.35, go: [1, 3], rest: [0.5, 1.5], turn: 1.5, jink: 0.35, floor: LAND_MIN },
};

const METEOR_NEAR = 12;
const METEOR_NEAR_SHARE = 2 / 3;
const GOLD_RING = [16.5, 23.5];
const BOSS_BLOBS = 3;
const BOSS_BLOB_GAP = 1.5;
const BOSS_XP_FLOOR = 50;
const MOON = { id: 0, name: 'the Moon' };
const METEOR = { id: 0, name: 'a meteor' };

const BOT_NAMES = ['Pip', 'Moss', 'Tavi', 'Biscuit', 'Nori', 'Fenn', 'Olla', 'Rook', 'Mabel', 'Kip', 'Sol', 'Juniper'];
const BOT_SPEED = 0.85;
const BOT_BODY = 0.4;
const BOT_AIM_ERROR = (5 * Math.PI) / 180;
const BOT_RANGE = 16;
const BOT_GRUDGE_S = 10;
const BOT_SCAN_S = 1;
const BOT_AGGRO_RANGE = 18;
const BOT_AGGRO_CHANCE = 0.5;
const BOT_AGGRO_LEVEL = 3;
const BOT_AGGRO_LEVEL_GAP = 2;
const BOT_FLEE_HP = 0.35;
const BOT_GOLEM_LEVEL = 6;
const BOT_RETARGET_S = 8;
const BOT_STRAFE_S = [0.8, 2.4];
const BOT_FARM_BAND = [4, 9];
const BOT_DUEL_BAND = [6, 12];
const BOT_BUSH_BAND = [2, 6];
const DETOUR_S = 1.5;
const DETOURS = [50, -50, 100, -100].map((deg) => (deg * Math.PI) / 180);

const world = makeWorld(SEED);
const nodes = world.nodes.map((n) => ({
  id: n.id, type: n.type, def: NODE_TYPES[n.type], p: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp, respawnAt: 0,
}));
const bushes = nodes.filter((n) => n.type === 'bush');

const conns = new Set();
const players = new Map();
const shots = new Map();
const critters = new Map();
const critterQueue = [];
const events = { wait: EVENTS.firstDelay, index: 0, active: null };
let meteor = null;
let goldenId = 0;
let boss = null;
let nextPlayerId = 1;
let nextShotId = 1;
let nextCritterId = 1;
let nextMeteorId = 1;
let rosterDirty = false;
let lastTick = Date.now();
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

function randomLand() {
  for (;;) {
    const p = randomUnit();
    if (heightAt(p) >= LAND_MIN) return p;
  }
}

function findSpawnPoints() {
  const points = [];
  for (let i = 0; i < 6000; i++) {
    const p = randomUnit();
    const h = world.height(p[0], p[1], p[2]);
    if (h > 0.4 && h < 2.0 && nodes.every((n) => dist(p, n.p) >= SPAWN_CLEARANCE)) points.push(p);
  }
  if (!points.length) throw new Error(`seed ${SEED} has no valid spawn point`);
  return points;
}

function findHighPoints() {
  const points = [];
  for (let i = 0; i < 6000; i++) {
    const p = randomUnit();
    if (heightAt(p) > GOLEM_SPAWN_FLOOR && nodes.every((n) => dist(p, n.p) >= SPAWN_CLEARANCE)) points.push(p);
  }
  if (!points.length) throw new Error(`seed ${SEED} has no high ground for golems`);
  return points;
}

const spawnPoints = findSpawnPoints();
const CRITTER_HOME = { blob: spawnPoints, hopper: spawnPoints, golem: findHighPoints() };

const GRID_N = 24;
const GRID_REACH = 0.1 + Math.max(
  deriveStats(CARDS.flatMap((card) => Array(card.max).fill(card.id))).shotRadius * MINE_RADIUS,
  BOT_BODY,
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
  const now = Date.now();
  const pl = conn.player;
  if (msg.t === 'join') {
    if (!pl) join(conn, msg.name, now);
    return;
  }
  if (!pl) return;
  switch (msg.t) {
    case 'm': return onMove(pl, msg.d, now);
    case 'fire': return onFire(pl, msg.d, now);
    case 'pick': return onPick(pl, msg.i);
  }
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
  if (!f || dist(p, pl.p) > MOVE_LIMIT) return;
  pl.p = p;
  pl.f = f;
  pl.y = Math.min(MAX_JUMP, Math.max(0, d[6]));
  pl.mv = d[7] === 0 ? 0 : 1;
  if (pl.y > STOMP_ARM) {
    pl.airborne = true;
  } else if (pl.y === 0 && pl.airborne) {
    pl.airborne = false;
    stomp(pl, now);
  }
}

function onFire(pl, d, now) {
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => Number.isFinite(v))) return;
  const aim = tangent(pl.p, d);
  if (aim) fire(pl, aim, now);
}

function onPick(pl, i) {
  if (pl.offer && Number.isInteger(i) && i >= 0 && i < pl.offer.length) takeCard(pl, i);
}

const shotView = (s) => [s.id, s.owner, ...s.p0, ...s.d, s.sp, s.rg, s.r, s.t0, s.kind];
const critterView = (c) => [c.id, c.ti, r4(c.p[0]), r4(c.p[1]), r4(c.p[2]), r4(c.f[0]), r4(c.f[1]), r4(c.f[2]), Math.ceil(c.hp)];
const bossView = () => boss && [boss.state, r4(boss.p[0]), r4(boss.p[1]), r4(boss.p[2]), Math.ceil(boss.hp), boss.maxHp];

function roster() {
  return [...players.values()].map(({ id, name, hue, level, score, maxHp }) => ({ id, name, hue, level, score, maxHp }));
}

function helloMessage() {
  return {
    t: 'hello',
    now: Date.now(),
    seed: SEED,
    nodes: nodes.filter((n) => n.hp < n.def.hp).map((n) => [n.id, Math.ceil(n.hp)]),
    roster: roster(),
    shots: [...shots.values()].map(shotView),
    critters: [...critters.values()].map(critterView),
    boss: bossView(),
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
  const { level, xp, score, maxHp, cards, stats, offer } = pl;
  send(pl.conn, { t: 'me', level, xp, need: xpNeed(level), score, hp: Math.ceil(pl.hp), maxHp, cards, stats, offer });
}

function flushMe(now) {
  for (const pl of players.values()) {
    if (pl.conn && (pl.meDirty || (pl.hpDirty && now - pl.meAt >= ME_HP_MS))) sendMe(pl, now);
  }
}

const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;

function snapshot(now) {
  const p = [], c = [];
  for (const pl of players.values()) {
    const flags = (pl.dead ? 1 : 0) | (isProtected(pl, now) ? 2 : 0);
    p.push([pl.id, r4(pl.p[0]), r4(pl.p[1]), r4(pl.p[2]), r4(pl.f[0]), r4(pl.f[1]), r4(pl.f[2]), r4(pl.y), pl.mv, Math.ceil(pl.hp), flags]);
  }
  for (const critter of critters.values()) c.push(critterView(critter));
  return { t: 's', now, p, c, b: bossView() };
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

function biterGap(p) {
  let gap = Infinity;
  for (const critter of critters.values()) if (critter.def.touch > 0) gap = Math.min(gap, dist(p, critter.p));
  return gap;
}

function safeSpawnPoints() {
  const gaps = spawnPoints.map(biterGap);
  const safe = spawnPoints.filter((p, i) => gaps[i] >= BITER_CLEARANCE);
  return safe.length ? safe : [spawnPoints[gaps.indexOf(Math.max(...gaps))]];
}

function place(pl, now) {
  pl.p = farFromPlayers(safeSpawnPoints(), pl);
  pl.f = tangent(pl.p, Math.abs(pl.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  pl.y = 0;
  pl.mv = 0;
  pl.airborne = false;
  pl.hits = [];
  pl.hp = pl.maxHp;
  pl.dead = false;
  pl.protectedUntil = now + PROTECT_MS;
}

function addPlayer(name, conn, now) {
  const stats = deriveStats([]);
  const pl = {
    id: nextPlayerId++, name, hue: Math.floor(Math.random() * 360), conn, bot: null,
    level: 1, xp: 0, score: 0, radius: PLAYER_RADIUS, cards: [], stats, maxHp: stats.maxHp, hp: stats.maxHp,
    offer: null, pending: [],
    p: null, f: null, y: 0, mv: 0, airborne: false, dead: false, protectedUntil: 0, respawnAt: 0, hits: [],
    fireAt: 0, volleys: 0, lastHurt: -Infinity, lastStomp: -Infinity,
    meDirty: false, hpDirty: false, meAt: 0,
  };
  place(pl, now);
  players.set(pl.id, pl);
  return pl;
}

function humanCount() {
  let n = 0;
  for (const pl of players.values()) if (pl.conn) n++;
  return n;
}

function setProgress(pl) {
  pl.score = xpTotal(pl.level) + pl.xp;
  pl.radius = PLAYER_RADIUS * sizeOf(pl.level);
  pl.meDirty = true;
}

function gainXp(pl, base, kind) {
  const n = Math.round(base * pl.stats.xpGain);
  if (n <= 0) return;
  const was = pl.level;
  pl.xp += n;
  while (pl.level < LEVEL_CAP && pl.xp >= xpNeed(pl.level)) {
    pl.xp -= xpNeed(pl.level);
    pl.level++;
    pl.pending.push(false);
  }
  setProgress(pl);
  if (pl.conn) send(pl.conn, { t: 'xp', n, k: kind });
  if (pl.level === was) {
    rosterDirty = true;
    return;
  }
  openOffer(pl);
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

function refreshStats(pl) {
  const before = pl.maxHp;
  pl.stats = deriveStats(pl.cards);
  pl.maxHp = pl.stats.maxHp;
  if (!pl.dead) pl.hp = Math.min(pl.maxHp, pl.hp + Math.max(0, pl.maxHp - before));
  pl.meDirty = true;
  rosterDirty = true;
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

function regenerate(pl, now, dt) {
  if (pl.hp < pl.maxHp && now - pl.lastHurt >= REGEN_DELAY_MS) heal(pl, pl.stats.regen * dt);
}

function hurtPlayer(pl, damage, source, now) {
  const dealt = Math.min(pl.hp, damage);
  pl.hp -= dealt;
  pl.lastHurt = now;
  while (pl.hits.length && now - pl.hits[0].at > ASSIST_MS) pl.hits.shift();
  pl.hits.push({ by: source.id, n: dealt, at: now });
  if (pl.bot && source.id > 0 && source.id !== pl.id) {
    pl.bot.foe = source.id;
    pl.bot.foeLeft = BOT_GRUDGE_S;
  }
  broadcast({ t: 'hurt', id: pl.id, by: source.id, hp: Math.ceil(pl.hp), n: Math.round(dealt) });
  if (pl.hp <= 0) kill(pl, source, now);
  else pl.hpDirty = true;
  return dealt;
}

function isLeader(pl) {
  if (pl.score <= 0) return false;
  for (const other of players.values()) if (other.score > pl.score) return false;
  return true;
}

function kill(victim, source, now) {
  const pot = bounty(victim.level, isLeader(victim));
  const shares = new Map();
  let total = 0;
  for (const { by, n, at } of victim.hits) {
    if (by <= 0 || by === victim.id || now - at > ASSIST_MS) continue;
    shares.set(by, (shares.get(by) || 0) + n);
    total += n;
  }
  victim.dead = true;
  victim.respawnAt = now + RESPAWN_MS;
  victim.mv = 0;
  victim.y = 0;
  victim.hits = [];
  victim.level = Math.max(1, Math.floor(victim.level * DEATH_LEVEL_KEEP));
  victim.xp = 0;
  victim.cards.length = Math.min(victim.cards.length, victim.level - 1);
  victim.offer = null;
  victim.pending = [];
  refreshStats(victim);
  setProgress(victim);
  broadcast({ t: 'dead', id: victim.id, by: source.id, byName: source.name });
  for (const [id, n] of shares) {
    const hitter = players.get(id);
    if (hitter) gainXp(hitter, (pot * n) / total, 'kill');
  }
  broadcastRoster();
}

function respawn(pl, now) {
  place(pl, now);
  pl.meDirty = true;
  broadcast({ t: 'spawn', id: pl.id, p: pl.p.map(r4) });
}

function stomp(pl, now) {
  const power = pl.stats.stomp;
  if (power <= 0 || now - pl.lastStomp < STOMP_GAP_MS) return;
  pl.lastStomp = now;
  for (const critter of critters.values()) {
    if (dist(pl.p, critter.p) <= STOMP_RADIUS) hurtCritter(critter, power, pl);
  }
  for (const other of players.values()) {
    if (other === pl || other.dead || isProtected(other, now) || dist(pl.p, other.p) > STOMP_RADIUS) continue;
    hurtPlayer(other, power, pl, now);
  }
}

function hurtNode(node, damage, owner, now) {
  node.hp = Math.max(0, node.hp - damage);
  broadcast({ t: 'n', id: node.id, hp: Math.ceil(node.hp), by: owner.id });
  if (node.hp > 0) return;
  node.respawnAt = now + node.def.respawn * 1000;
  gainXp(owner, node.def.xp, 'node');
  if (node.def.heal) heal(owner, node.def.heal);
}

function respawnNodes(now) {
  for (const node of nodes) {
    if (node.hp > 0 || now < node.respawnAt) continue;
    node.hp = node.def.hp;
    broadcast({ t: 'n', id: node.id, hp: node.hp, by: 0 });
  }
}

function addShot(spec) {
  const shot = { ...spec, id: nextShotId++, p0: spec.p0.map(r5), d: spec.d.map(r5), dist: 0, seen: null, done: false };
  shots.set(shot.id, shot);
  return shot;
}

function launch(origin, dir, lead, spec) {
  return addShot({ ...spec, p0: advance(origin, dir, lead / R), d: carry(origin, dir, lead / R) });
}

function fire(pl, aim, now) {
  const { stats } = pl;
  if (pl.dead || shots.size >= MAX_SHOTS || now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / stats.fireRate;
  pl.protectedUntil = 0;
  pl.volleys++;
  const base = {
    owner: pl.id, sp: r2(stats.shotSpeed), rg: r2(shotRange(stats)), r: r3(stats.shotRadius), t0: now,
    kind: SHOT_KIND.normal, damage: stats.damage, pierce: stats.pierce, split: stats.split > 0,
  };
  const made = [];
  if (stats.mineEvery > 0 && pl.volleys % stats.mineEvery === 0) {
    made.push(addShot({
      ...base, p0: pl.p, d: aim, sp: 0, rg: 0, r: r3(stats.shotRadius * MINE_RADIUS),
      kind: SHOT_KIND.mine, damage: stats.damage * MINE_DAMAGE, split: false,
    }));
  } else {
    if (stats.scatter > 0) {
      const pellet = { ...base, kind: SHOT_KIND.pellet, damage: stats.damage * PELLET_DAMAGE, split: false };
      for (let i = 0; i < PELLETS; i++) {
        made.push(launch(pl.p, rotate(pl.p, aim, PELLET_SPREAD * ((2 * i) / (PELLETS - 1) - 1)), SHOT_LEAD, pellet));
      }
    } else {
      const side = cross(pl.p, aim);
      for (let i = 0; i < stats.barrels; i++) {
        const origin = advance(pl.p, side, ((i - (stats.barrels - 1) / 2) * BARREL_GAP) / R);
        made.push(launch(origin, tangent(origin, aim), SHOT_LEAD, base));
      }
    }
    if (stats.rear > 0) made.push(launch(pl.p, flip(aim), SHOT_LEAD, base));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function endShot(shot, travelled, hit) {
  shot.done = true;
  shots.delete(shot.id);
  broadcast({ t: 'sx', id: shot.id, dist: r2(travelled), hit });
}

function burst(shot, target, pos, travelled) {
  const origin = unit(pos);
  const heading = tangent(origin, carry(shot.p0, shot.d, travelled / R));
  const spec = {
    owner: shot.owner, p0: origin, sp: shot.sp, rg: SPLIT_RANGE, r: shot.r,
    t0: Math.round(shot.t0 + (travelled / shot.sp) * 1000),
    kind: SHOT_KIND.normal, damage: shot.damage * SPLIT_DAMAGE, pierce: shot.pierce, split: false,
  };
  const made = SPLIT_ANGLES.map((angle) => {
    const child = addShot({ ...spec, d: rotate(origin, heading, angle) });
    child.seen = [target];
    return child;
  });
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function strike(shot, target, pos, travelled) {
  if (shot.split) {
    shot.split = false;
    burst(shot, target, pos, travelled);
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

const unseen = (shot, target) => shot.seen === null || !shot.seen.includes(target);

function leech(owner, dealt) {
  if (owner.stats.lifesteal > 0) heal(owner, dealt * owner.stats.lifesteal);
}

function collideWorld(shot, owner, pos, travelled, now) {
  for (const node of nodeGrid[cellOf(pos)]) {
    if (node.hp <= 0 || !touches(pos, node.p, shot.r + node.def.radius) || !unseen(shot, node)) continue;
    hurtNode(node, shot.damage, owner, now);
    if (strike(shot, node, pos, travelled)) return true;
  }
  for (const critter of critters.values()) {
    if (!touches(pos, critter.p, shot.r + critter.def.radius) || !unseen(shot, critter)) continue;
    leech(owner, hurtCritter(critter, shot.damage, owner));
    if (strike(shot, critter, pos, travelled)) return true;
  }
  const moon = boss;
  if (moon && moon.state === 2 && touches(pos, moon.p, shot.r + EVENTS.moon.radius) && unseen(shot, moon)) {
    leech(owner, hurtBoss(shot.damage, owner, now));
    if (strike(shot, moon, pos, travelled)) return true;
  }
  return false;
}

function collide(shot, owner, pos, travelled, now) {
  if (owner !== MOON && collideWorld(shot, owner, pos, travelled, now)) return;
  for (const pl of players.values()) {
    if (pl.dead || pl.y >= JUMP_DODGE || now < pl.protectedUntil) continue;
    if (pl === owner && travelled < SELF_HIT_AFTER) continue;
    if (!touches(pos, pl.p, shot.r + pl.radius) || !unseen(shot, pl)) continue;
    if (pl === owner) hurtPlayer(pl, shot.damage * SELF_HIT_SCALE, owner, now);
    else if (owner === MOON) hurtPlayer(pl, shot.damage, owner, now);
    else leech(owner, hurtPlayer(pl, shot.damage, owner, now));
    if (strike(shot, pl, pos, travelled)) return;
  }
}

const reachOf = (shot, now) => Math.min(shot.rg, (shot.sp * (now - shot.t0)) / 1000);
const scratch = [0, 0, 0];

function sweepShots(now) {
  for (const shot of shots.values()) {
    const owner = shot.owner === 0 ? MOON : players.get(shot.owner);
    if (!owner) {
      endShot(shot, reachOf(shot, now), 0);
      continue;
    }
    if (shot.sp === 0) {
      if (now - shot.t0 >= MINE_MS) shots.delete(shot.id);
      else collide(shot, owner, shot.p0, 0, now);
      continue;
    }
    const reach = reachOf(shot, now);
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

function walk(walker, p, dir, angle, dt, floor) {
  walker.detourLeft -= dt;
  for (let i = 0; i <= DETOURS.length; i++) {
    const turn = i > 0 ? DETOURS[i - 1] * walker.side : walker.detourLeft > 0 ? walker.detour : 0;
    const heading = turn === 0 ? dir : rotate(p, dir, turn);
    const pos = advance(p, heading, angle);
    if (heightAt(pos) < floor) continue;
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

function spawnCritter(type, p) {
  const critter = {
    id: nextCritterId++, type, ti: CRITTER_KEYS.indexOf(type), def: CRITTERS[type], p, f: randomTangent(p),
    hp: CRITTERS[type].hp, life: CRITTER_LIFE[type] ?? Infinity,
    walker: newWalker(), moving: false, phaseLeft: 0, jink: 0, touchIn: 0,
  };
  critters.set(critter.id, critter);
  return critter;
}

function populateCritters() {
  for (const [type, def] of Object.entries(CRITTERS)) {
    for (let i = 0; i < def.count; i++) spawnCritter(type, farFromPlayers(CRITTER_HOME[type]));
  }
}

function removeCritter(critter, by) {
  critter.hp = 0;
  critters.delete(critter.id);
  broadcast({ t: 'cx', id: critter.id, by });
  let have = critterQueue.filter((entry) => entry.type === critter.type).length;
  for (const other of critters.values()) if (other.type === critter.type) have++;
  if (have < critter.def.count) critterQueue.push({ type: critter.type, left: between(CRITTER_RESPAWN_S) });
}

function hurtCritter(critter, damage, owner) {
  const dealt = Math.min(critter.hp, damage);
  critter.hp -= dealt;
  if (critter.hp > 0) return dealt;
  removeCritter(critter, owner.id);
  gainXp(owner, critter.def.xp, 'critter');
  return dealt;
}

function nearestPlayer(p, range) {
  let best = null, bestGap = range;
  for (const pl of players.values()) {
    if (pl.dead) continue;
    const gap = dist(p, pl.p);
    if (gap < bestGap) {
      best = pl;
      bestGap = gap;
    }
  }
  return best;
}

function bite(critter, prey, now) {
  if (critter.touchIn > 0 || isProtected(prey, now)) return;
  critter.touchIn = TOUCH_GAP_S;
  hurtPlayer(prey, critter.def.touch, { id: -1, name: `a ${critter.type}` }, now);
}

function critterTick(critter, now, dt) {
  critter.life -= dt;
  if (critter.life <= 0) return removeCritter(critter, 0);
  const { def } = critter;
  if (def.speed === 0) return;
  const habits = CRITTER_HABITS[critter.type];
  critter.touchIn -= dt;
  critter.phaseLeft -= dt;
  const prey = nearestPlayer(critter.p, def.sense);
  const line = prey && tangent(critter.p, prey.p);
  let dir = critter.f, speed = 0;
  if (line && def.touch > 0) {
    if (dist(critter.p, prey.p) < def.radius + prey.radius) {
      critter.f = line;
      return bite(critter, prey, now);
    }
    dir = line;
    speed = def.speed;
  } else if (line) {
    if (critter.phaseLeft <= 0) {
      critter.jink = (Math.random() * 2 - 1) * habits.jink;
      critter.phaseLeft = JINK_S;
    }
    dir = rotate(critter.p, line, Math.PI + critter.jink);
    speed = def.speed;
  } else {
    if (critter.phaseLeft <= 0) {
      critter.moving = !critter.moving;
      critter.phaseLeft = between(critter.moving ? habits.go : habits.rest);
      if (critter.moving) critter.f = rotate(critter.p, critter.f, (Math.random() * 2 - 1) * habits.turn);
    }
    if (!critter.moving) return;
    speed = def.speed * habits.pace;
  }
  const step = walk(critter.walker, critter.p, dir, (speed * dt) / R, dt, habits.floor);
  if (!step) {
    if (!line) critter.f = flip(critter.f);
    return;
  }
  critter.p = pushOutOfNodes(step.pos, def.radius * CRITTER_BODY);
  critter.f = tangent(critter.p, step.dir);
}

function tickCritters(now, dt) {
  for (let i = critterQueue.length - 1; i >= 0; i--) {
    const entry = critterQueue[i];
    entry.left -= dt;
    if (entry.left > 0) continue;
    critterQueue.splice(i, 1);
    spawnCritter(entry.type, farFromPlayers(CRITTER_HOME[entry.type]));
  }
  for (const critter of critters.values()) critterTick(critter, now, dt);
}

function meteorTarget() {
  const alive = [...players.values()].filter((pl) => !pl.dead);
  if (!alive.length || Math.random() >= METEOR_NEAR_SHARE) return randomLand();
  const near = pickOne(alive).p;
  return advance(near, randomTangent(near), (METEOR_NEAR * Math.sqrt(Math.random())) / R);
}

function meteorImpact(rock, now) {
  const { radius, damage } = EVENTS.meteor;
  for (const pl of players.values()) {
    if (!pl.dead && !isProtected(pl, now) && dist(pl.p, rock.p) <= radius) hurtPlayer(pl, damage, METEOR, now);
  }
  if (heightAt(rock.p) >= LAND_MIN) spawnCritter('shard', rock.p);
}

function startMeteor() {
  meteor = { left: EVENTS.meteor.duration, nextIn: 0, falling: [] };
  broadcast({ t: 'ev', k: 'meteor', dur: EVENTS.meteor.duration });
}

function runMeteor(now, dt) {
  meteor.left -= dt;
  meteor.nextIn -= dt;
  if (meteor.left > 0 && meteor.nextIn <= 0) {
    meteor.nextIn += EVENTS.meteor.every;
    const rock = { id: nextMeteorId++, p: unit(meteorTarget().map(r4)), at: now + EVENTS.meteor.warn * 1000 };
    meteor.falling.push(rock);
    broadcast({ t: 'met', id: rock.id, p: rock.p.map(r4), at: rock.at });
  }
  while (meteor.falling.length && now >= meteor.falling[0].at) meteorImpact(meteor.falling.shift(), now);
  if (meteor.left > 0 || meteor.falling.length) return true;
  meteor = null;
  return false;
}

function startGold() {
  const near = pickOne([...players.values()].filter((pl) => pl.conn)).p;
  const want = between(GOLD_RING);
  let best = null, bestMiss = Infinity;
  for (const p of spawnPoints) {
    const miss = Math.abs(dist(p, near) - want);
    if (miss < bestMiss) {
      best = p;
      bestMiss = miss;
    }
  }
  goldenId = spawnCritter('golden', best.slice()).id;
  broadcast({ t: 'ev', k: 'gold' });
}

const runGold = () => critters.has(goldenId);

function startMoon() {
  const cfg = EVENTS.moon;
  let best = null, bestGap = -1;
  for (const p of spawnPoints) {
    let gap = Infinity;
    for (const pl of players.values()) gap = Math.min(gap, dist(p, pl.p));
    if (gap > bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  const maxHp = cfg.baseHp + cfg.hpPerHuman * humanCount();
  boss = {
    state: 1, p: best.slice(), dir: randomTangent(best), hp: maxHp, maxHp, left: cfg.descend,
    ringIn: cfg.ringEvery, spawnIn: cfg.spawnEvery, hits: new Map(), walker: newWalker(),
  };
  broadcast({ t: 'ev', k: 'moon' });
}

function bossRing(now) {
  const cfg = EVENTS.moon;
  const spec = {
    owner: 0, sp: cfg.shotSpeed, rg: cfg.shotRange, r: cfg.shotRadius, t0: now,
    kind: SHOT_KIND.boss, damage: cfg.shotDamage, pierce: 0, split: false,
  };
  const first = randomTangent(boss.p), made = [];
  for (let i = 0; i < cfg.ringShots; i++) {
    made.push(launch(boss.p, rotate(boss.p, first, (i * 2 * Math.PI) / cfg.ringShots), cfg.radius, spec));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function bossBlobs() {
  for (let i = 0; i < BOSS_BLOBS; i++) {
    const p = advance(boss.p, randomTangent(boss.p), (EVENTS.moon.radius + BOSS_BLOB_GAP) / R);
    if (heightAt(p) >= LAND_MIN) spawnCritter('blob', p);
  }
}

function driveBoss(now, dt) {
  const cfg = EVENTS.moon, angle = (cfg.speed * dt) / R;
  const step = walk(boss.walker, boss.p, boss.dir, angle, dt, LAND_MIN);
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
    bossRing(now);
  }
  boss.spawnIn -= dt;
  if (boss.spawnIn <= 0) {
    boss.spawnIn += cfg.spawnEvery;
    bossBlobs();
  }
}

function runMoon(now, dt) {
  if (!boss) return false;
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
  if (boss.hp <= 0) slayBoss(now);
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

const EVENT_START = { meteor: startMeteor, gold: startGold, moon: startMoon };
const EVENT_RUN = { meteor: runMeteor, gold: runGold, moon: runMoon };

function tickEvents(now, dt) {
  if (events.active) {
    if (EVENT_RUN[events.active](now, dt)) return;
    events.active = null;
    events.wait = EVENTS.gap;
    return;
  }
  if (!humanCount()) return;
  events.wait -= dt;
  if (events.wait > 0) return;
  events.active = EVENTS.cycle[events.index];
  events.index = (events.index + 1) % EVENTS.cycle.length;
  EVENT_START[events.active]();
}

function addBot(now) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  const bot = addPlayer(pickOne(BOT_NAMES.filter((name) => !used.has(name))), null, now);
  bot.bot = {
    walker: newWalker(), target: null, retargetIn: 0, foe: 0, foeLeft: 0,
    scanIn: Math.random() * BOT_SCAN_S, strafe: 1, strafeLeft: 0,
  };
}

function rebalanceBots() {
  const bots = [...players.values()].filter((pl) => pl.bot).sort((a, b) => a.score - b.score);
  const want = Math.min(9, Math.max(0, 10 - (players.size - bots.length)));
  for (let i = bots.length; i < want; i++) addBot(Date.now());
  for (let i = 0; i < bots.length - want; i++) players.delete(bots[i].id);
}

function botFoe(bot, now) {
  const s = bot.bot;
  const foe = players.get(s.foe);
  if (foe && !foe.dead && s.foeLeft > 0) return foe;
  s.foe = 0;
  if (s.scanIn > 0) return null;
  s.scanIn = BOT_SCAN_S;
  let nearest = null, nearestGap = BOT_AGGRO_RANGE;
  for (const pl of players.values()) {
    if (pl === bot || pl.dead || isProtected(pl, now) || pl.level < BOT_AGGRO_LEVEL) continue;
    if (pl.level < bot.level - BOT_AGGRO_LEVEL_GAP) continue;
    const gap = dist(bot.p, pl.p);
    if (gap <= nearestGap) {
      nearest = pl;
      nearestGap = gap;
    }
  }
  if (!nearest || Math.random() >= BOT_AGGRO_CHANCE) return null;
  s.foe = nearest.id;
  s.foeLeft = BOT_GRUDGE_S;
  return nearest;
}

function botTarget(bot) {
  let best = null, bestWeight = 0;
  const weigh = (thing) => {
    const weight = (thing.def.xp / thing.def.hp / (6 + dist(bot.p, thing.p))) * (0.5 + Math.random());
    if (weight > bestWeight) {
      best = thing;
      bestWeight = weight;
    }
  };
  for (const node of nodes) if (node.hp > 0) weigh(node);
  for (const critter of critters.values()) if (critter.type !== 'golem' || bot.level >= BOT_GOLEM_LEVEL) weigh(critter);
  return best;
}

function botRefuge(bot, foe) {
  let best = null, bestWeight = -Infinity;
  for (const bush of bushes) {
    const weight = dist(foe.p, bush.p) - 2 * dist(bot.p, bush.p);
    if (bush.hp > 0 && weight > bestWeight) {
      best = bush;
      bestWeight = weight;
    }
  }
  return best;
}

function botMove(bot, dir, dt) {
  const s = bot.bot;
  const step = walk(s.walker, bot.p, dir, (BOT_SPEED * bot.stats.moveSpeed * dt) / R, dt, LAND_MIN);
  bot.mv = step ? 1 : 0;
  if (step) bot.p = pushOutOfNodes(step.pos, BOT_BODY);
  else s.strafe = -s.strafe;
}

function botEngage(bot, goal, [near, far], now, dt) {
  const toward = tangent(bot.p, goal);
  if (!toward) return;
  const gap = dist(bot.p, goal);
  const lean = gap > far ? 0.4 : gap < near ? 2.6 : Math.PI / 2;
  botMove(bot, rotate(bot.p, toward, bot.bot.strafe * lean), dt);
  const line = tangent(bot.p, goal);
  if (!line) return;
  bot.f = rotate(bot.p, line, (Math.random() * 2 - 1) * BOT_AIM_ERROR);
  if (gap <= BOT_RANGE) fire(bot, bot.f, now);
}

function botFlee(bot, foe, now, dt) {
  const bush = botRefuge(bot, foe);
  if (bush) return botEngage(bot, bush.p, BOT_BUSH_BAND, now, dt);
  const toward = tangent(bot.p, foe.p);
  if (toward) botMove(bot, flip(toward), dt);
}

function botFarm(bot, now, dt) {
  const s = bot.bot;
  if (!s.target || s.target.hp <= 0 || s.retargetIn <= 0) {
    s.target = botTarget(bot);
    s.retargetIn = BOT_RETARGET_S;
  }
  if (s.target) botEngage(bot, s.target.p, BOT_FARM_BAND, now, dt);
}

function botTick(bot, now, dt) {
  const s = bot.bot;
  if (bot.dead) {
    s.target = null;
    s.foe = 0;
    return;
  }
  if (bot.offer) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  s.foeLeft -= dt;
  s.scanIn -= dt;
  s.retargetIn -= dt;
  s.strafeLeft -= dt;
  if (s.strafeLeft <= 0) {
    s.strafe = -s.strafe;
    s.strafeLeft = between(BOT_STRAFE_S);
  }
  const foe = botFoe(bot, now);
  if (!foe) botFarm(bot, now, dt);
  else if (bot.hp < BOT_FLEE_HP * bot.maxHp) botFlee(bot, foe, now, dt);
  else botEngage(bot, foe.p, BOT_DUEL_BAND, now, dt);
}

function simulate(now, dt) {
  respawnNodes(now);
  for (const pl of players.values()) {
    if (pl.dead && now >= pl.respawnAt) respawn(pl, now);
    regenerate(pl, now, dt);
    if (pl.bot && conns.size) botTick(pl, now, dt);
  }
  if (conns.size) {
    tickCritters(now, dt);
    tickEvents(now, dt);
  }
  sweepShots(now);
  if (conns.size && ++tickCount % SNAPSHOT_TICKS === 0) broadcast(snapshot(now));
  flushMe(now);
}

function tick() {
  const now = Date.now();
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
}

function countByType(things) {
  const counts = {};
  for (const thing of things) counts[thing.type] = (counts[thing.type] || 0) + 1;
  return Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(', ');
}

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
