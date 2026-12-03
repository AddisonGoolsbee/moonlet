import { fork } from 'node:child_process';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import { cleanSettings, ROOM_CODE } from './shared/rooms.js';

const SERVER = path.join(import.meta.dirname, 'server.js');
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 12);
const IDLE_MS = Number(process.env.ROOM_IDLE_MS || 10 * 60 * 1000);
const START_MS = 20000;
const ROOM_HEAP_MB = Number(process.env.ROOM_HEAP_MB || 192);
const MAX_BODY = 4096;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rooms = new Map();

function newCode() {
  for (;;) {
    const code = Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (!rooms.has(code)) return code;
  }
}

function idle(room) {
  clearTimeout(room.idle);
  room.idle = room.humans ? null : setTimeout(() => room.child.kill(), IDLE_MS);
}

function openRoom(settings) {
  const code = newCode();
  const env = { ...process.env, MOONLET_ROOM: JSON.stringify({ code, settings }) };
  delete env.SEED;
  const child = fork(SERVER, [], { env, execArgv: [`--max-old-space-size=${ROOM_HEAP_MB}`], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const room = { code, settings, child, humans: 0, live: false, idle: null };
  rooms.set(code, room);
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => child.kill(), START_MS);
    child.on('message', (m) => {
      if (m.t === 'ready') {
        clearTimeout(late);
        room.live = true;
        idle(room);
        console.log(`room ${code} open (seed ${m.seed}, ${rooms.size} rooms)`);
        resolve(room);
      } else if (m.t === 'humans') {
        room.humans = m.n;
        idle(room);
      }
    });
    child.on('exit', (status, signal) => {
      clearTimeout(late);
      clearTimeout(room.idle);
      rooms.delete(code);
      console.log(`room ${code} closed (${signal || `exit ${status}`}, ${rooms.size} rooms)`);
      reject(new Error(`room ${code} stopped before it opened`));
    });
  });
}

function reply(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

const describe = (room) => ({ code: room.code, settings: room.settings, humans: room.humans });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else {
        parts.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

async function create(req, res, sameOrigin) {
  if (!sameOrigin) return reply(res, 403, { error: 'Private games can only be made from this site.' });
  let raw;
  try {
    raw = JSON.parse(await readBody(req));
  } catch {
    return reply(res, 400, { error: 'Those settings did not make sense.' });
  }
  if ([...rooms.values()].length >= MAX_ROOMS) return reply(res, 503, { error: 'Every private world is taken right now. Try again in a few minutes.' });
  try {
    const room = await openRoom(cleanSettings(raw));
    reply(res, 201, describe(room));
  } catch (err) {
    console.log(err.message);
    reply(res, 500, { error: 'That world failed to start. Try again.' });
  }
}

export function roomApi(req, res, pathname, sameOrigin) {
  if (pathname === '/api/rooms' && req.method === 'POST') return create(req, res, sameOrigin);
  const code = pathname.slice('/api/rooms/'.length);
  const room = req.method === 'GET' && ROOM_CODE.test(code) && rooms.get(code);
  if (room && room.live) return reply(res, 200, describe(room));
  reply(res, 404, { error: 'No private game has that code.' });
}

export function enterRoom(code, req, socket, head) {
  const room = rooms.get(code);
  if (!room || !room.live || !room.child.connected) return false;
  room.child.send({ t: 'upgrade', url: req.url, headers: req.headers, head: head.toString('base64') }, socket);
  return true;
}
