import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { xpNeed, slowPace, REIGN } from '../shared/world.js';
import { ROOM_CODE } from '../shared/rooms.js';
import { faultFields } from '../shared/diagnostics.js';
import { encodeFlags, PLAYER_FLAG } from '../shared/protocol.js';
import { roomApi, enterRoom } from '../rooms.js';
import { SETTINGS, ROOM, SEED } from './config.js';
import { conns, clock, players, shots, critters, zones, falling, state, reign } from './state.js';
import { unit, r4, r2, r3, nodes } from './planet.js';
import {
  removePlayer, onMove, onFire, onRespawn, act, warp, onGeyser, onDev, humanCount, addPlayer, sizeFor, geyserRest,
  canAscend, isProtected, isDiving, regenerating, shielded, startWorld,
} from '../server.js';
import { onPick, scoreOf } from './progression.js';
import { ascend } from './events.js';
import { rebalanceBots } from './bots.js';

const ROOT = path.join(import.meta.dirname, '..');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const MAX_PLAYERS = SETTINGS ? SETTINGS.players : 40;
const MAX_SAUCERS = 40;
const MAX_PAYLOAD = 16 * 1024;
const MAX_MESSAGES_PER_S = 80;
const MESSAGE_BURST_S = 10;
const MAX_BACKLOG = 1024 * 1024;
const PING_MS = 15000;
const SILENT_MS = 40000;
const MAX_NAME = 14;
const ME_HP_MS = 250;
let nextVisitorId = 1;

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

export function send(conn, msg) {
  write(conn, JSON.stringify(msg));
}

export function broadcast(msg) {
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

export function onMessage(conn, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  if (msg === null || typeof msg !== 'object') return;
  const now = clock.now();
  const pl = conn.player;
  if (msg.t === 'client-fault') return recordClientFault(conn, msg);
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
    case 'act': return act(pl, now, msg.p);
    case 'warp': return warp(pl, now);
    case 'ascend': return ascend(pl, now);
    case 'geyser': return onGeyser(pl, msg.i, now);
    case 'dev': return DEV ? onDev(pl, msg, now) : undefined;
  }
}

let clientWindow = 0, clientLogs = 0;
function recordClientFault(conn, msg) {
  const now = performance.now();
  if (now < (conn.nextFault ?? 0)) return;
  if (now >= clientWindow) {
    clientWindow = now + 60000;
    clientLogs = 0;
  }
  if (clientLogs >= 30) return;
  const fields = faultFields(msg);
  if (!fields) return;
  conn.nextFault = now + 1000;
  clientLogs++;
  logHealth('client-fault', { visitor: conn.visitor, ...fields });
}

export function logHealth(event, details) {
  console.log(JSON.stringify({ event, at: new Date().toISOString(), pid: process.pid, seed: SEED, world: ROOM ? 'private' : 'public',
    humans: humanCount(), connections: conns.size, shots: shots.size, critters: critters.size, ...details }));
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

export function uniqueName(name) {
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

function onLeave(conn, pl) {
  if (!pl.dead) return;
  conn.player = null;
  removePlayer(pl);
  rebalanceBots();
  broadcastRoster();
}

export const shotView = (s) => [s.id, s.owner, ...s.p0, ...s.d, s.sp, s.rg, s.r, s.t0, s.kind, s.flags, s.lift, s.h0, r2(s.damage), s.splash || 0, s.tag];
const critterView = (c) => [c.id, c.ti, r4(c.p[0]), r4(c.p[1]), r4(c.p[2]), r4(c.f[0]), r4(c.f[1]), r4(c.f[2]), Math.ceil(c.hp), c.owner];
const bossView = () => state.boss && [state.boss.state, r4(state.boss.p[0]), r4(state.boss.p[1]), r4(state.boss.p[2]), Math.ceil(state.boss.hp), state.boss.maxHp, state.boss.pilot];
const shipView = () => state.ship && [state.ship.state, r4(state.ship.p[0]), r4(state.ship.p[1]), r4(state.ship.p[2]), state.ship.pilot, Math.ceil(state.ship.fuel)];
export const zoneView = ({ id, p, q, r, until, kind }) => ({ id, p, q, r, until, kind });
export const rockView = ({ id, p, q, at, open, kind, from }) => ({ id, p: p.map(r4), q: q && q.map(r4), at, o: open, big: kind === 'big' ? 1 : undefined, fire: kind === 'fire' ? 1 : undefined, from: from?.map(r4) });

function roster() {
  return [...players.values()].map((pl) => {
    const { id, name, hue, level, maxHp, cls, stars } = pl;
    return { id, name, hue, level, score: scoreOf(pl), maxHp, cls, size: r3(sizeFor(pl)), stars, dead: pl.dead ? 1 : undefined };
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
    worn: [...shots.values()].filter((s) => s.hp < r2(s.damage)).map((s) => [s.id, s.hp]),
    critters: [...critters.values()].map(critterView),
    boss: bossView(),
    zones: [...zones.values()].map(zoneView),
    geysers: geyserRest,
    rocks: falling.map(rockView),
    ev: state.timed && { k: state.timed.k, id: state.timed.target, name: state.timed.name, p: state.timed.p, hp: state.timed.hp, until: Math.round(now + state.timed.left * 1000) },
    flights: [state.ship?.pilot && flight('ship', state.ship.pilot, state.ship.fuel, now), state.boss?.pilot && flight('ascend', state.boss.pilot, state.boss.left, now)].filter(Boolean),
  };
}

export function broadcastRoster() {
  state.rosterDirty = false;
  broadcast({ t: 'roster', r: roster() });
}

function sendMe(pl, now) {
  pl.meDirty = false;
  pl.hpDirty = false;
  pl.meAt = now;
  const { level, xp, maxHp, cards, stats, offer, cls, evo } = pl;
  send(pl.conn, { t: 'me', level, xp, need: xpNeed(level), score: scoreOf(pl), hp: Math.ceil(pl.hp), maxHp, cards, stats, offer, picks: pl.pending.length + (offer ? 1 : 0) + (evo ? 1 : 0), cls, evo, ascend: canAscend(pl), stand: pl.stats.lastStand > 0 ? (pl.standSpent ? 0 : 1) : undefined });
}

export function flushMe(now) {
  for (const pl of players.values()) {
    if (pl.conn && (pl.meDirty || (pl.hpDirty && now - pl.meAt >= ME_HP_MS))) sendMe(pl, now);
  }
}

export function snapshot(now) {
  const p = [], c = [];
  for (const pl of players.values()) {
    const flags = encodeFlags(PLAYER_FLAG, {
      dead: pl.dead, protected: isProtected(pl, now), diving: isDiving(pl, now), pilot: pl.piloting, healing: regenerating(pl, now),
      shield: shielded(pl, now), chilled: slowPace(pl.slows, now) < 1, stasis: now < pl.stasisUntil, surging: pl.flow >= 1, gliding: pl.air?.k === 0, burning: pl.burn, dashing: pl.dashing,
    });
    p.push([pl.id, r4(pl.p[0]), r4(pl.p[1]), r4(pl.p[2]), r4(pl.f[0]), r4(pl.f[1]), r4(pl.f[2]), r4(pl.y), pl.mv, Math.ceil(pl.hp), flags]);
  }
  for (const critter of critters.values()) c.push(critterView(critter));
  const v = [];
  for (const conn of conns) if (conn.tour && v.length < MAX_SAUCERS) v.push([conn.visitor, ...conn.tour]);
  return { t: 's', now, p, c, v, b: bossView(), ship: shipView(), sea: state.sea };
}

export function upkeep() {
  const now = performance.now();
  for (const conn of conns) {
    if (now - conn.lastSeen > SILENT_MS) {
      drop(conn);
    } else if (now - conn.lastPing >= PING_MS) {
      conn.lastPing = now;
      conn.ws.ping();
    }
  }
  if (state.rosterDirty) broadcastRoster();
  const top = players.get(reign.id);
  if (top) {
    const step = REIGN.steps[Math.min(reign.stage, REIGN.stages - 1)];
    const moonIn = state.moonFreeAt ? Math.ceil((state.moonFreeAt - clock.now()) / 1000) : undefined;
    broadcast({ t: 'reign', id: top.id, name: top.name, stage: reign.stage, into: reign.into, step, moonIn });
  }
}

function countByType(things) {
  const counts = {};
  for (const thing of things) counts[thing.type] = (counts[thing.type] || 0) + 1;
  return Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(', ');
}

function pack(file, data) {
  fs.writeFileSync(file, data);
  if (process.env.MOONLET_PRECOMPRESS === '0') return;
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

export async function startServer() {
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

export function startRoom() {
  let reported = '';
  process.on('message', (m, socket) => {
    if (m.t === 'upgrade' && socket) onUpgrade({ method: 'GET', url: m.url, headers: m.headers }, socket, Buffer.from(m.head, 'base64'));
  });
  process.on('disconnect', () => process.exit(0));
  startWorld();
  setInterval(() => {
    const n = humanCount(), here = conns.size, key = `${n} ${here}`;
    if (key === reported) return;
    reported = key;
    process.send({ t: 'humans', n, here });
  }, 1000);
  process.send({ t: 'ready', seed: SEED });
}
