import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  R, WADE_LIMIT, SWING_MS, REACH, PVP_REACH, BASE_SPEED, BOOT_SPEED, BASE_HP, ARMOR_HP,
  PVP_DAMAGE, BOUNTY_SHARE, RESOURCES, RES_VALUE, NODE_TYPES, UPGRADES, makeWorld,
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
const TICK_MS = 100;

const MOVE_LIMIT = 8;
const MAX_JUMP = 3;
const SWING_GAP_MS = 300;
const COOLDOWN_MS = SWING_MS - 60;
const NODE_SLACK = 1.0;
const PVP_SLACK = 1.2;
const PROTECT_MS = 8000;
const RESPAWN_MS = 3500;
const BAG_MS = 90000;
const BAG_REACH = 1.6;
const REGEN_DELAY_MS = 6000;
const REGEN_PER_S = 3;
const BERRY_HEAL = 4;
const SPAWN_CLEARANCE = 2;

const BOT_NAMES = ['Pip', 'Moss', 'Tavi', 'Biscuit', 'Nori', 'Fenn', 'Olla', 'Rook', 'Mabel', 'Kip', 'Sol', 'Juniper'];
const BOT_SHOPPING = ['tool', 'armor', 'boots'];
const BOT_SPEED = 0.85;
const BOT_BODY = 0.4;
const BOT_NODE_GAP = 0.8;
const BOT_IMPACT_MS = 180;
const BOT_GIVE_UP_MS = 20000;
const BOT_SKIP_MS = 60000;
const BOT_GRUDGE_MS = 8000;
const BOT_DETOUR_MS = 1500;
const BOT_DETOURS = [50, -50, 100, -100].map((deg) => (deg * Math.PI) / 180);

const world = makeWorld(SEED);
const nodes = world.nodes.map((n) => ({
  id: n.id, type: n.type, def: NODE_TYPES[n.type], p: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp, respawnAt: 0,
}));

const conns = new Set();
const players = new Map();
const bags = new Map();
let nextPlayerId = 1;
let nextBagId = 1;
let rosterDirty = false;
let lastTick = performance.now();

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => R * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const r4 = (v) => Math.round(v * 1e4) / 1e4;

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

function randomUnit() {
  const y = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - y * y);
  return [s * Math.cos(phi), y, s * Math.sin(phi)];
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

const spawnPoints = findSpawnPoints();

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
  rebalanceBots(performance.now());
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
  const now = performance.now();
  const pl = conn.player;
  if (msg.t === 'join') {
    if (!pl) join(conn, msg.name, now);
    return;
  }
  if (!pl) return;
  switch (msg.t) {
    case 'm': return onMove(pl, msg.d);
    case 'sw': return onSwing(pl, now);
    case 'hit': return onHit(pl, msg.n, now);
    case 'atk': return onAttack(pl, msg.p, now);
    case 'up': return onBuy(pl, msg.k);
  }
}

function cleanName(name) {
  if (typeof name !== 'string') return 'Wanderer';
  const printable = name.replace(/[\p{C}\p{Zl}\p{Zp}<>&"']/gu, '').trim();
  return [...printable].slice(0, 14).join('').trim() || 'Wanderer';
}

function join(conn, name, now) {
  const pl = addPlayer(cleanName(name), conn, now);
  conn.player = pl;
  rebalanceBots(now);
  send(conn, { t: 'you', id: pl.id, p: pl.p.map(r4) });
  sendInv(pl);
  broadcastRoster();
}

function onMove(pl, d) {
  if (pl.dead || !Array.isArray(d) || d.length !== 8 || !d.every((v) => Number.isFinite(v))) return;
  const p = unit([d[0], d[1], d[2]]);
  const f = p && tangent(p, [d[3], d[4], d[5]]);
  if (!f || dist(p, pl.p) > MOVE_LIMIT) return;
  pl.p = p;
  pl.f = f;
  pl.y = Math.min(MAX_JUMP, Math.max(0, d[6]));
  pl.mv = d[7] === 0 ? 0 : 1;
}

function onSwing(pl, now) {
  if (pl.dead || now - pl.lastSwing < SWING_GAP_MS) return;
  pl.lastSwing = now;
  pl.sw = (pl.sw + 1) % 1024;
}

function onHit(pl, n, now) {
  if (Number.isInteger(n) && n >= 0 && n < nodes.length) hitNode(pl, nodes[n], now);
}

function onAttack(pl, id, now) {
  const target = Number.isInteger(id) ? players.get(id) : undefined;
  if (target) attack(pl, target, now);
}

function onBuy(pl, k) {
  if (typeof k === 'string' && Object.hasOwn(UPGRADES, k)) upgrade(pl, k);
}

const bagView = ({ id, p, items }) => ({ id, p, items });

function roster() {
  return [...players.values()].map(({ id, name, hue, tool, boots, armor, score, maxHp }) => (
    { id, name, hue, tool, boots, armor, score, maxHp }
  ));
}

function helloMessage() {
  return {
    t: 'hello',
    seed: SEED,
    nodes: nodes.filter((n) => n.hp < n.def.hp).map((n) => [n.id, n.hp]),
    bags: [...bags.values()].map(bagView),
    roster: roster(),
  };
}

function broadcastRoster() {
  rosterDirty = false;
  broadcast({ t: 'roster', r: roster() });
}

function sendInv(pl, gain) {
  if (!pl.conn) return;
  const { inv, score, tool, boots, armor, hp, maxHp } = pl;
  send(pl.conn, { t: 'inv', inv, score, tool, boots, armor, hp, maxHp, gain });
}

const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;

function snapshot(now) {
  const p = [];
  for (const pl of players.values()) {
    const flags = (pl.dead ? 1 : 0) | (isProtected(pl, now) ? 2 : 0);
    p.push([pl.id, ...pl.p.map(r4), ...pl.f.map(r4), r4(pl.y), pl.mv, pl.sw, pl.hp, flags]);
  }
  return { t: 's', p };
}

function place(pl, now) {
  let best = null, bestGap = -1;
  for (let i = 0; i < 12; i++) {
    const p = spawnPoints[Math.floor(Math.random() * spawnPoints.length)];
    let gap = Infinity;
    for (const other of players.values()) if (other !== pl && !other.dead) gap = Math.min(gap, dist(p, other.p));
    if (gap > bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  pl.p = best.slice();
  pl.hits = new Map();
  pl.f = tangent(pl.p, Math.abs(pl.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  pl.y = 0;
  pl.mv = 0;
  pl.hp = pl.maxHp;
  pl.dead = false;
  pl.protectedUntil = now + PROTECT_MS;
}

function addPlayer(name, conn, now) {
  const pl = {
    id: nextPlayerId++, name, hue: Math.floor(Math.random() * 360), conn, bot: null,
    inv: Object.fromEntries(RESOURCES.map((r) => [r, 0])),
    tool: 0, boots: 0, armor: 0, score: 0, hp: BASE_HP, maxHp: BASE_HP,
    p: null, f: null, y: 0, mv: 0, sw: 0, dead: false, protectedUntil: 0, respawnAt: 0,
    lastAction: -Infinity, lastSwing: -Infinity, lastHurt: -Infinity, regen: 0,
  };
  place(pl, now);
  players.set(pl.id, pl);
  return pl;
}

function gained(pl, gain) {
  rosterDirty = true;
  sendInv(pl, gain);
  if (pl.bot) botShop(pl);
}

function hitNode(pl, node, now) {
  const { def } = node;
  if (pl.dead || node.hp <= 0 || pl.tool < def.req) return false;
  if (now - pl.lastAction < COOLDOWN_MS) return false;
  if (dist(pl.p, node.p) > REACH + def.radius + NODE_SLACK) return false;
  pl.lastAction = now;
  const damage = Math.min(node.hp, pl.tool + 1);
  node.hp -= damage;
  if (node.hp === 0) node.respawnAt = now + def.respawn * 1000;
  pl.inv[def.res] += damage;
  pl.score += damage * RES_VALUE[def.res];
  if (def.res === 'berry') pl.hp = Math.min(pl.maxHp, pl.hp + BERRY_HEAL * damage);
  broadcast({ t: 'n', id: node.id, hp: node.hp, by: pl.id });
  gained(pl, { res: def.res, n: damage });
  return true;
}

function attack(attacker, target, now) {
  if (attacker.dead || target === attacker || target.dead || isProtected(target, now)) return false;
  if (now - attacker.lastAction < COOLDOWN_MS) return false;
  if (dist(attacker.p, target.p) > PVP_REACH + PVP_SLACK) return false;
  attacker.lastAction = now;
  attacker.protectedUntil = 0;
  const dealt = Math.min(target.hp, PVP_DAMAGE[attacker.tool]);
  if (now - target.lastHurt > 15000) target.hits.clear();
  target.hits.set(attacker.id, (target.hits.get(attacker.id) || 0) + dealt);
  target.hp -= dealt;
  target.lastHurt = now;
  target.regen = 0;
  if (target.bot) {
    target.bot.foe = attacker.id;
    target.bot.foeUntil = now + BOT_GRUDGE_MS;
  }
  broadcast({ t: 'hurt', id: target.id, by: attacker.id, hp: target.hp });
  if (target.hp === 0) kill(target, attacker, now);
  else sendInv(target);
  return true;
}

function kill(victim, killer, now) {
  victim.dead = true;
  victim.respawnAt = now + RESPAWN_MS;
  victim.mv = 0;
  victim.y = 0;
  const items = {};
  for (const r of RESOURCES) {
    const n = Math.floor(victim.inv[r] / 2);
    if (n === 0) continue;
    items[r] = n;
    victim.inv[r] -= n;
  }
  const bounty = Math.floor(victim.score * BOUNTY_SHARE);
  victim.score -= bounty;
  let total = 0;
  for (const n of victim.hits.values()) total += n;
  for (const [id, n] of victim.hits) {
    const hitter = players.get(id);
    if (!hitter) continue;
    hitter.score += Math.floor((bounty * n) / total);
    sendInv(hitter);
  }
  victim.hits.clear();
  broadcast({ t: 'dead', id: victim.id, by: killer.id, byName: killer.name });
  if (Object.keys(items).length) dropBag(victim.p, items, now);
  sendInv(victim);
  broadcastRoster();
}

function respawn(pl, now) {
  place(pl, now);
  broadcast({ t: 'spawn', id: pl.id, p: pl.p.map(r4) });
  sendInv(pl);
}

function dropBag(p, items, now) {
  const bag = { id: nextBagId++, p: p.map(r4), items, expires: now + BAG_MS };
  bags.set(bag.id, bag);
  broadcast({ t: 'bag', ...bagView(bag) });
}

function removeBag(bag, by) {
  bags.delete(bag.id);
  broadcast({ t: 'bagx', id: bag.id, by });
}

function pickUp(pl, bag) {
  removeBag(bag, pl.id);
  for (const [r, n] of Object.entries(bag.items)) pl.inv[r] += n;
  gained(pl, { bag: bag.items });
}

function upgrade(pl, k) {
  const cost = UPGRADES[k].costs[pl[k]];
  if (!cost || !Object.entries(cost).every(([r, n]) => pl.inv[r] >= n)) return false;
  for (const [r, n] of Object.entries(cost)) pl.inv[r] -= n;
  pl[k]++;
  if (k === 'armor') {
    pl.maxHp += ARMOR_HP;
    if (!pl.dead) pl.hp += ARMOR_HP;
  }
  sendInv(pl);
  broadcastRoster();
  return true;
}

function regenerate(pl, now, dt) {
  if (pl.dead || pl.hp >= pl.maxHp || now - pl.lastHurt < REGEN_DELAY_MS) return;
  pl.regen += REGEN_PER_S * dt;
  const whole = Math.floor(pl.regen);
  if (whole === 0) return;
  pl.regen -= whole;
  pl.hp = Math.min(pl.maxHp, pl.hp + whole);
  sendInv(pl);
}

function respawnNodes(now) {
  for (const node of nodes) {
    if (node.hp > 0 || now < node.respawnAt) continue;
    node.hp = node.def.hp;
    broadcast({ t: 'n', id: node.id, hp: node.hp, by: 0 });
  }
}

function sweepBags(now) {
  for (const bag of bags.values()) {
    if (now >= bag.expires) {
      removeBag(bag, 0);
      continue;
    }
    for (const pl of players.values()) {
      if (pl.dead || dist(pl.p, bag.p) > BAG_REACH) continue;
      pickUp(pl, bag);
      break;
    }
  }
}

function addBot(now) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  const free = BOT_NAMES.filter((name) => !used.has(name));
  const bot = addPlayer(free[Math.floor(Math.random() * free.length)], null, now);
  bot.bot = {
    node: null, nodeSince: 0, skip: new Map(), side: 1, detour: 0, detourUntil: 0,
    foe: 0, foeUntil: 0, nextSwing: 0, impact: null,
  };
}

function rebalanceBots(now) {
  const bots = [...players.values()].filter((pl) => pl.bot).sort((a, b) => a.score - b.score);
  const want = Math.min(4, Math.max(0, 6 - (players.size - bots.length)));
  for (let i = bots.length; i < want; i++) addBot(now);
  for (let i = 0; i < bots.length - want; i++) players.delete(bots[i].id);
}

function botShop(bot) {
  for (const k of BOT_SHOPPING) while (upgrade(bot, k));
}

function pickNode(bot, now) {
  const s = bot.bot;
  const taken = new Set();
  for (const other of players.values()) if (other.bot && other !== bot) taken.add(other.bot.node);
  let best = null, bestWeight = 0;
  for (const node of nodes) {
    if (node.hp <= 0 || node.def.req > bot.tool || taken.has(node) || s.skip.get(node.id) > now) continue;
    const weight = ((1 + RES_VALUE[node.def.res]) / (4 + dist(bot.p, node.p))) * (0.5 + Math.random());
    if (weight > bestWeight) {
      best = node;
      bestWeight = weight;
    }
  }
  s.node = best;
  s.nodeSince = now;
  s.side = Math.random() < 0.5 ? 1 : -1;
  s.detourUntil = 0;
}

function abandonNode(bot, now) {
  bot.bot.skip.set(bot.bot.node.id, now + BOT_SKIP_MS);
  bot.bot.node = null;
}

function botStep(bot, direct, angle, now) {
  const s = bot.bot;
  const turns = [now < s.detourUntil ? s.detour : 0, ...BOT_DETOURS.map((a) => a * s.side)];
  for (const [i, turn] of turns.entries()) {
    const dir = rotate(bot.p, direct, turn);
    const pos = advance(bot.p, dir, angle);
    if (world.height(pos[0], pos[1], pos[2]) < WADE_LIMIT + 0.1) continue;
    if (i > 0) {
      s.detour = turn;
      s.detourUntil = now + BOT_DETOUR_MS;
      s.side = Math.sign(turn);
    }
    return { pos, dir };
  }
  return null;
}

function pushOutOfNodes(p) {
  for (const node of nodes) {
    const min = node.def.radius + BOT_BODY;
    if (node.hp <= 0 || dist(p, node.p) >= min) continue;
    const away = tangent(node.p, p);
    if (away) p = advance(node.p, away, (min * 1.01) / R);
  }
  return p;
}

function botWalk(bot, goal, stop, now, dt) {
  const direct = tangent(bot.p, goal);
  bot.mv = 0;
  if (dist(bot.p, goal) <= stop) {
    if (direct) bot.f = direct;
    return 'arrived';
  }
  if (!direct) return 'blocked';
  const speed = BOT_SPEED * BASE_SPEED * (1 + BOOT_SPEED * bot.boots);
  const step = botStep(bot, direct, (speed * dt) / R, now);
  if (!step) return 'blocked';
  bot.p = pushOutOfNodes(step.pos);
  bot.f = tangent(bot.p, step.dir);
  bot.mv = 1;
  return 'moving';
}

function botSwing(bot, now, target) {
  const s = bot.bot;
  if (now < s.nextSwing) return;
  s.nextSwing = Math.max(s.nextSwing, now - TICK_MS) + SWING_MS;
  bot.sw = (bot.sw + 1) % 1024;
  s.impact = { at: now + BOT_IMPACT_MS, ...target };
}

function botImpact(bot, now) {
  const { node, foe } = bot.bot.impact;
  bot.bot.impact = null;
  if (node) {
    if (hitNode(bot, node, now)) bot.bot.nodeSince = now;
    return;
  }
  const target = players.get(foe);
  if (target) attack(bot, target, now);
}

function botFoe(bot, now) {
  const s = bot.bot;
  const foe = players.get(s.foe);
  if (foe && !foe.dead && now < s.foeUntil) return foe;
  s.foe = 0;
  return null;
}

function botMine(bot, now, dt) {
  const s = bot.bot;
  if (s.node && s.node.hp > 0 && now - s.nodeSince > BOT_GIVE_UP_MS) abandonNode(bot, now);
  if (!s.node || s.node.hp <= 0) pickNode(bot, now);
  if (!s.node) {
    bot.mv = 0;
    return;
  }
  const state = botWalk(bot, s.node.p, s.node.def.radius + BOT_NODE_GAP, now, dt);
  if (state === 'arrived') botSwing(bot, now, { node: s.node });
  if (state === 'blocked') abandonNode(bot, now);
}

function botFight(bot, foe, now, dt) {
  bot.bot.node = null;
  if (botWalk(bot, foe.p, PVP_REACH * 0.8, now, dt) === 'arrived') botSwing(bot, now, { foe: foe.id });
}

function botTick(bot, now, dt) {
  const s = bot.bot;
  if (bot.dead) {
    s.node = null;
    s.foe = 0;
    s.impact = null;
    return;
  }
  if (s.impact && now >= s.impact.at) botImpact(bot, now);
  const foe = botFoe(bot, now);
  if (foe) botFight(bot, foe, now, dt);
  else botMine(bot, now, dt);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.25, (now - lastTick) / 1000);
  lastTick = now;
  respawnNodes(now);
  for (const pl of players.values()) {
    if (pl.dead && now >= pl.respawnAt) respawn(pl, now);
    regenerate(pl, now, dt);
    if (pl.bot && conns.size) botTick(pl, now, dt);
  }
  sweepBags(now);
  if (conns.size) broadcast(snapshot(now));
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

function nodeCounts() {
  const counts = {};
  for (const node of nodes) counts[node.type] = (counts[node.type] || 0) + 1;
  return Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(', ');
}

rebalanceBots(performance.now());

const server = http.createServer(onRequest);
server.on('upgrade', onUpgrade);
server.listen(PORT, HOST, () => {
  console.log(`Moonlet on http://${HOST}:${PORT} (seed ${SEED})`);
  console.log(`${nodes.length} nodes: ${nodeCounts()}`);
  setInterval(tick, TICK_MS);
  setInterval(upkeep, 1000);
});
