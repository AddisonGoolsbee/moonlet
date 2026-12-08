#!/usr/bin/env node
// Throws malformed frames, hostile messages, floods, network stalls, speed hacks and movement cheats at a local server, then checks it still serves everyone.
// node tools/netfuzz.js [--port 8787]    against a server you started yourself; never point it at the live game
import net from 'node:net';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { R, NODE_TYPES, NODE_PAD, BASE_STATS, SWIM, AIR_DODGE, JUMP_GRAVITY, JUMP_COOLDOWN, makeWorld, paceOf, sizeOf } from '../shared/world.js';
import { PLAYER_ROW, PLAYER_FLAG } from '../shared/protocol.js';

os.setPriority(os.constants.priority.PRIORITY_LOW);
const ARGV = process.argv.slice(2);
const PORT = Number(ARGV.includes('--port') ? ARGV[ARGV.indexOf('--port') + 1] : 8787);
const HOST = '127.0.0.1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const gap = (a, b) => R * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tangent = (p, v) => norm(v.map((x, i) => x - p[i] * dot(p, v)));
const advance = (p, d, a) => norm(p.map((x, i) => x * Math.cos(a) + d[i] * Math.sin(a)));
const turn = (p, d, a) => { const side = cross(p, d); return d.map((x, i) => x * Math.cos(a) + side[i] * Math.sin(a)); };
const RUN = BASE_STATS.moveSpeed * paceOf(sizeOf(1));
const AIRTIME = (2 * BASE_STATS.jump) / JUMP_GRAVITY;

function frame(opcode, payload, { fin = true, mask = true, rsv = 0 } = {}) {
  payload = Buffer.from(payload);
  const len = payload.length, m = mask ? 0x80 : 0, b0 = (fin ? 0x80 : 0) | rsv | opcode;
  const head = len < 126 ? Buffer.from([b0, m | len]) : len < 65536 ? Buffer.from([b0, m | 126, len >> 8, len & 255]) : Buffer.concat([Buffer.from([b0, m | 127]), Buffer.from(BigInt(len).toString(16).padStart(16, '0'), 'hex')]);
  if (!mask) return Buffer.concat([head, payload]);
  const key = randomBytes(4);
  return Buffer.concat([head, key, payload.map((byte, i) => byte ^ key[i & 3])]);
}

class Client {
  constructor(origin = `http://${HOST}:${PORT}`) {
    this.msgs = [];
    this.listeners = [];
    this.closed = false;
    this.code = null;
    this.buf = Buffer.alloc(0);
    this.ready = new Promise((resolve, reject) => {
      this.sock = net.connect(PORT, HOST, () => this.sock.write(`GET /ws HTTP/1.1\r\nHost: ${HOST}:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n${origin ? `Origin: ${origin}\r\n` : ''}\r\n`));
      let open = false;
      this.sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!open) {
          const end = this.buf.indexOf('\r\n\r\n');
          if (end < 0) return;
          const status = Number(this.buf.subarray(0, end).toString().split(' ')[1]);
          this.buf = this.buf.subarray(end + 4);
          open = true;
          if (status !== 101) return reject(new Error(`status ${status}`));
          resolve(this);
        }
        this.parse();
      });
      this.sock.on('close', () => { this.closed = true; reject(new Error('closed during handshake')); });
      this.sock.on('error', () => {});
    });
  }
  parse() {
    while (this.buf.length >= 2) {
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) [len, off] = this.buf.length < 4 ? [Infinity, 4] : [this.buf.readUInt16BE(2), 4];
      else if (len === 127) [len, off] = this.buf.length < 10 ? [Infinity, 10] : [Number(this.buf.readBigUInt64BE(2)), 10];
      if (this.buf.length < off + len) return;
      const op = this.buf[0] & 0x0f, body = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(off + len);
      if (op === 1) {
        const msg = JSON.parse(body);
        msg.at = performance.now();
        this.msgs.push(msg);
        for (const listen of [...this.listeners]) listen(msg);
      } else if (op === 8) this.code = body.length >= 2 ? body.readUInt16BE(0) : 0;
      else if (op === 9) this.raw(frame(10, body));
    }
  }
  raw(bytes) { if (!this.sock.destroyed) this.sock.write(bytes); }
  send(msg) { this.raw(frame(1, typeof msg === 'string' ? msg : JSON.stringify(msg))); }
  wait(match, ms = 3000) {
    const hit = this.msgs.find(match);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const listen = (msg) => { if (match(msg)) { clearTimeout(timer); this.listeners.splice(this.listeners.indexOf(listen), 1); resolve(msg); } };
      const timer = setTimeout(() => reject(new Error('no reply')), ms);
      this.listeners.push(listen);
    });
  }
  async join(name) {
    await this.ready;
    this.send({ t: 'join', name });
    this.you = await this.wait((msg) => msg.t === 'you');
    this.p = this.you.p;
    this.listeners.push((msg) => { if (msg.t === 'pos' || (msg.id === this.you.id && ['spawn', 'swap', 'warp'].includes(msg.t))) this.p = msg.p; });
    return this;
  }
  close() { this.sock.destroy(); }
}

let failed = 0;
async function check(name, run) {
  let note;
  try {
    note = (await run()) ?? '';
    const probe = await new Client().ready;
    await probe.wait((msg) => msg.t === 'hello');
    probe.close();
  } catch (err) {
    note = `FAIL ${err.message}`;
  }
  const bad = note.startsWith('FAIL ');
  if (bad) failed++;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${name}${note ? `: ${bad ? note.slice(5) : note}` : ''}`);
}
const expect = (ok, text) => (ok ? text : `FAIL ${text}`);

async function rawFrames(...frames) {
  const c = await new Client().ready;
  for (const bytes of frames) c.raw(bytes);
  await sleep(250);
  c.close();
  return c;
}

const watcher = await new Client().join('netfuzz watch');
const position = (c) => {
  const row = watcher.msgs.findLast((msg) => msg.t === 's').p.find((r) => r[PLAYER_ROW.id] === c.you.id);
  return row && row.slice(PLAYER_ROW.p, PLAYER_ROW.p + 3);
};
const rows = (c, since) => watcher.msgs.filter((msg) => msg.t === 's' && msg.at >= since).map((msg) => msg.p.find((r) => r[PLAYER_ROW.id] === c.you.id)).filter(Boolean);
const pathOf = (list) => list.reduce((sum, r, i) => sum + (i ? gap(r.slice(PLAYER_ROW.p, PLAYER_ROW.p + 3), list[i - 1].slice(PLAYER_ROW.p, PLAYER_ROW.p + 3)) : 0), 0);

const world = makeWorld(watcher.msgs.find((msg) => msg.t === 'hello').seed);
const nodeHp = new Map(world.nodes.map((n) => [n.id, NODE_TYPES[n.type].hp]));
for (const [id, hp] of watcher.msgs.find((msg) => msg.t === 'hello').nodes) nodeHp.set(id, hp);
watcher.listeners.push((msg) => { if (msg.t === 'n') nodeHp.set(msg.id, msg.hp); });
const solids = world.nodes.map((n) => ({ id: n.id, type: n.type, p: [n.x, n.y, n.z], r: NODE_TYPES[n.type].radius * n.scale + NODE_PAD }));
const sea = () => watcher.msgs.findLast((msg) => msg.t === 's')?.sea ?? 0;
const wet = (p) => world.height(...p) < SWIM.depth + sea();
const pushOut = (p) => {
  for (const n of solids) {
    const d = p.map((x, i) => x - n.p[i]), len = Math.hypot(...d);
    if (nodeHp.get(n.id) > 0 && len < n.r / R && len > 1e-7) p = norm(n.p.map((x, i) => x + (d[i] * n.r) / R / len));
  }
  return p;
};

// One client tick of honest movement: the client's own speed, slower in water, sliding around solid nodes.
function stride(c, dir, k = 0.92, intent = 0) {
  const step = (RUN * k * (wet(c.p) ? SWIM.speed : 1)) / 15;
  c.p = pushOut(advance(c.p, tangent(c.p, dir), step / R));
  return { t: 'm', d: [...c.p, ...tangent(c.p, dir), intent, 1] };
}

async function goTo(c, to, seconds = 12) {
  let stuck = 0, last = c.p, wobble = 0;
  for (let i = 0; i < seconds * 15 && gap(c.p, to) > 0.8; i++) {
    if (i % 6 === 5) {
      wobble = gap(c.p, last) < 1 ? (++stuck % 2 ? 1.2 : -1.2) : 0;
      last = c.p;
    }
    const dir = turn(c.p, tangent(c.p, to.map((x, j) => x - c.p[j])), wobble);
    c.send(gap(c.p, to) < RUN / 15 ? { t: 'm', d: [...to, ...dir, 0, 1] } : stride(c, dir));
    if (gap(c.p, to) < RUN / 15) c.p = to;
    await sleep(66);
  }
  return gap(c.p, to) <= 0.8;
}

// The nearest open water near p, with water all around it.
function openWater(p) {
  let best = null;
  for (let a = 0; a < 48; a++) {
    const dir = turn(p, tangent(p, Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]), (a / 48) * 2 * Math.PI);
    for (let d = 4; d <= 80; d += 2) {
      const q = advance(p, dir, d / R);
      if (best && d >= best.d) break;
      const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => advance(q, turn(q, tangent(q, dir), (j / 8) * 2 * Math.PI), 7 / R));
      if (wet(q) && ring.every(wet)) best = { q, d, dir: tangent(q, dir) };
    }
  }
  return best;
}

await check('foreign origin refused', async () => {
  const status = await new Client('https://evil.example').ready.then(() => 101, (err) => err.message);
  return expect(status !== 101, String(status));
});
for (const [name, frames, code] of [
  ['binary frame', [frame(2, 'x')], 1003],
  ['unmasked frame', [frame(1, '{}', { mask: false })], 1002],
  ['reserved bits', [frame(1, '{}', { rsv: 0x40 })], 1002],
  ['unknown opcode', [frame(3, 'x')], 1002],
  ['stray continuation', [frame(0, 'x')], 1002],
  ['fragmented ping', [frame(9, 'x', { fin: false })], 1002],
  ['oversized ping', [frame(9, Buffer.alloc(126))], 1002],
  ['oversized message', [frame(1, Buffer.alloc(20000))], 1009],
  ['64-bit length', [frame(1, Buffer.alloc(70000))], 1009],
  ['fragments past the cap', [frame(1, Buffer.alloc(9000), { fin: false }), frame(0, Buffer.alloc(9000))], 1009],
  ['new message inside a fragmented one', [frame(1, 'a', { fin: false }), frame(1, 'b')], 1002],
  ['close frame', [frame(8, Buffer.from([3, 232]))], 1000],
]) await check(name, async () => (await rawFrames(...frames)).code === code ? `closed ${code}` : `FAIL expected close ${code}`);

await check('fragmented join with a ping between', async () => {
  const c = await new Client().ready, text = JSON.stringify({ t: 'join', name: 'frag' });
  c.raw(Buffer.concat([frame(1, text.slice(0, 4), { fin: false }), frame(9, 'hi'), frame(0, text.slice(4))]));
  await c.wait((msg) => msg.t === 'you');
  c.close();
});
await check('one byte at a time', async () => {
  const c = await new Client().ready;
  for (const byte of frame(1, JSON.stringify({ t: 'join', name: 'drip' }))) c.raw(Buffer.from([byte]));
  await c.wait((msg) => msg.t === 'you');
  c.close();
});
await check('random bytes and frames', async () => {
  for (let i = 0; i < 300; i++) {
    const c = await new Client().ready;
    c.raw(i % 2 ? randomBytes(1 + (i % 60)) : frame(i % 16, randomBytes(i * 37 % 300), { fin: i % 3 > 0 }));
    c.close();
  }
  await sleep(300);
});

const VALUES = [null, true, 0, -1, 0.5, 1e308, '', 'x'.repeat(6000), [], {}, [0, 0, 0], [1e308, 1e308, 1e308], [1e-300, 0, 0], ['1', '0', '0'], Array(8).fill(1e308), Array(8).fill(0), Array(2000).fill(1)];
const RAW = ['1e999', '-1e999', '[1e999,0,0]', '{"__proto__":{"x":1}}'];
const TYPES = ['join', 'm', 'fire', 'act', 'respawn', 'pick', 'evolve', 'warp', 'ascend', 'geyser', 'nope', '__proto__', 'constructor', 'toString'];
await check('hostile messages before and after joining', async () => {
  const early = await new Client().ready;
  for (const t of TYPES.filter((type) => type !== 'join')) early.send({ t, d: [1, 0, 0, 0, 1, 0, 0, 1], e: 0, i: 0, c: 'x', p: [1, 0, 0] });
  for (const text of ['', 'null', '[]', '"x"', '{', '{"t":{}}', '{"t":["join"]}']) early.send(text);
  const c = await new Client().join('hostile');
  let sent = 0;
  for (const t of TYPES) for (const field of ['name', 'd', 'e', 'c', 'p', 'i']) {
    for (const v of VALUES) c.send({ t, [field]: v });
    for (const v of RAW) c.send(`{"t":"${t}","${field}":${v}}`);
    sent += VALUES.length + RAW.length;
    await sleep(300);
  }
  const fine = !c.closed;
  early.close();
  c.close();
  return expect(fine, `${sent} messages, connected ${fine}`);
});
await check('double join keeps one player', async () => {
  const c = await new Client().join('twice');
  c.send({ t: 'join', name: 'again' });
  await sleep(300);
  const yous = c.msgs.filter((msg) => msg.t === 'you').length;
  c.close();
  return expect(yous === 1, `${yous} you messages`);
});
await check('flood is dropped', async () => {
  const c = await new Client().join('flood');
  c.raw(Buffer.concat(Array.from({ length: 3000 }, () => frame(1, '{"t":"respawn"}'))));
  await sleep(500);
  return expect(c.closed, `closed ${c.closed}`);
});
await check('burst after a 6 s network stall is kept', async () => {
  const c = await new Client().join('stall'), dir = tangent(c.p, [0, 1, 0]), queue = [];
  for (let i = 0; i < 90; i++) queue.push(stride(c, dir), { t: 'fire', d: [0, 1, 0], e: 0 });
  c.raw(Buffer.concat(queue.map((msg) => frame(1, JSON.stringify(msg)))));
  for (let i = 0; i < 15; i++) {
    c.send(stride(c, dir));
    await sleep(66);
  }
  await sleep(300);
  const here = position(c), off = here ? gap(here, c.p) : Infinity;
  c.close();
  return expect(!c.closed && off < 2, `connected ${!c.closed}, client and server ${off.toFixed(2)} apart`);
});
await check('speed hack is capped', async () => {
  const c = await new Client().join('speedy'), start = c.p, dir = tangent(c.p, [0, 1, 0]);
  for (let i = 0; i < 22; i++) {
    c.p = advance(c.p, tangent(c.p, dir), 7.5 / R);
    c.send({ t: 'm', d: [...c.p, ...tangent(c.p, dir), 0, 1] });
    await sleep(1000 / 70);
  }
  await sleep(300);
  const arc = 2 * R * Math.asin(Math.min(1, gap(position(c), start) / (2 * R)));
  c.close();
  return expect(arc < 80, `asked for ${Math.round(7.5 * 22)} units in 0.3 s, server moved ${arc.toFixed(0)}`);
});
await check('honest walker is never snapped back', async () => {
  const c = await new Client().join('honest'), start = c.p, dir = tangent(c.p, [0, 1, 0]);
  for (let i = 0; i < 75; i++) {
    c.send(stride(c, turn(c.p, tangent(c.p, dir), Math.sin(i / 10))));
    await sleep(66);
  }
  const snaps = c.msgs.filter((msg) => msg.t === 'pos').length;
  c.close();
  return expect(snaps === 0, `${snaps} snaps over ${gap(start, c.p).toFixed(0)} units`);
});
await check('honest jumper and swimmer is never corrected', async () => {
  const c = await new Client().join('hopper'), water = openWater(c.p);
  if (!water) return 'FAIL no open water within 80 units';
  let jumpAt = -Infinity, jumps = 0;
  for (let i = 0; i < 60; i++) {
    const t = performance.now(), jump = !wet(c.p) && t - jumpAt > (AIRTIME + JUMP_COOLDOWN) * 1000 + 50;
    if (jump) [jumpAt, jumps] = [t, jumps + 1];
    c.send(stride(c, turn(c.p, tangent(c.p, water.dir), 2), 0.92, jump ? 1 : 0));
    await sleep(66);
  }
  await sleep(AIRTIME * 1000);
  const reached = await goTo(c, water.q, 20);
  for (let i = 0; i < 30; i++) {
    c.send(stride(c, tangent(c.p, water.dir)));
    await sleep(66);
  }
  const snaps = c.msgs.filter((msg) => msg.t === 'pos').length, fixes = c.msgs.filter((msg) => msg.t === 'air').length;
  c.close();
  return expect(reached && snaps === 0 && fixes === 0, `reached water ${reached}, ${jumps} jumps, ${snaps} snaps, ${fixes} height corrections`);
});
await check('hover immunity', async () => {
  const c = await new Client().join('hover'), since = performance.now(), face = tangent(c.p, [0, 1, 0]);
  for (let i = 0; i < 60; i++) {
    c.send({ t: 'm', d: [...c.p, ...face, 5, 0] });
    await sleep(66);
  }
  const up = rows(c, since).map((r) => r[7] > AIR_DODGE);
  let longest = 0;
  for (let i = 0, run = 0; i < up.length; i++) longest = Math.max(longest, (run = up[i] ? run + 1 : 0));
  const share = up.filter(Boolean).length / up.length;
  c.close();
  return expect(longest * 0.1 <= AIRTIME + 0.25 && share <= AIRTIME / (AIRTIME + JUMP_COOLDOWN) + 0.15, `claimed height 5 for 4 s: above the shots ${(share * 100).toFixed(0)}% of the time, longest ${(longest * 0.1).toFixed(1)} s, one jump is ${AIRTIME.toFixed(2)} s`);
});
await check('stomp spam', async () => {
  const c = await new Client().join('stomper'), since = performance.now(), face = tangent(c.p, [0, 1, 0]);
  for (let i = 0; i < 75; i++) {
    c.send({ t: 'm', d: [...c.p, ...face, i % 2, 0] });
    await sleep(66);
  }
  const ys = rows(c, since).map((r) => r[7]);
  let landings = 0;
  for (let i = 1; i < ys.length; i++) if (ys[i] === 0 && ys[i - 1] > 0) landings++;
  const most = Math.floor(5 / (AIRTIME + JUMP_COOLDOWN - 0.2)) + 1;
  c.close();
  return expect(landings <= most, `${landings} landings in 5 s, an honest jumper lands at most ${most} times`);
});
await check('speed over water', async () => {
  const c = await new Client().join('swimmer'), water = openWater(c.p);
  if (!water) return 'FAIL no open water within 80 units';
  if (!(await goTo(c, water.q, 15))) return 'FAIL could not reach the water';
  const since = performance.now();
  for (let i = 0; i < 60; i++) {
    const dir = Math.floor(i / 10) % 2 ? water.dir.map((x) => -x) : water.dir;
    c.p = advance(c.p, tangent(c.p, dir), RUN / 15 / R);
    c.send({ t: 'm', d: [...c.p, ...tangent(c.p, dir), 0, 1] });
    await sleep(66);
  }
  const moved = pathOf(rows(c, since)), most = SWIM.speed * RUN * 1.15 * 4 + 4;
  c.close();
  return expect(moved <= most, `ran at land speed in water for 4 s: server moved ${moved.toFixed(1)}, a swimmer covers at most ${most.toFixed(1)}`);
});
await check('infinite dive', async () => {
  const c = await new Client().join('diver'), water = openWater(c.p);
  if (!water) return 'FAIL no open water within 80 units';
  if (!(await goTo(c, water.q, 15))) return 'FAIL could not reach the water';
  const since = performance.now();
  for (let i = 0; i < 120; i++) {
    const dir = Math.floor(i / 10) % 2 ? water.dir.map((x) => -x) : water.dir;
    c.p = advance(c.p, tangent(c.p, dir), RUN / 15 / R);
    c.send({ t: 'm', d: [...c.p, ...tangent(c.p, dir), i < 60 ? 2 : -1, 1] });
    await sleep(66);
  }
  const list = rows(c, since);
  let longest = 0, under = [];
  for (let i = 0, run = 0; i < list.length; i++) {
    const diving = list[i][PLAYER_ROW.flags] & PLAYER_FLAG.diving;
    longest = Math.max(longest, (run = diving ? run + 1 : 0));
    if (diving) under.push(list[i]);
  }
  const moved = pathOf(under), most = SWIM.diveSpeed * RUN * 1.15 * under.length * 0.1 + 4;
  c.close();
  return expect(longest * 0.1 <= SWIM.diveTime && moved <= most, `dove for 8 s at land speed: longest dive ${(longest * 0.1).toFixed(1)} s (a dive lasts ${SWIM.diveTime} s), moved ${moved.toFixed(1)} while under, a diver covers at most ${most.toFixed(1)}`);
});
await check('walking through nodes', async () => {
  const c = await new Client().join('ghost');
  const clear = (n, dir) => [-4, -3, -2, -1, 0, 1, 2, 3, 4].every((d) => {
    const q = advance(n.p, dir, d / R);
    return world.height(...q) > SWIM.depth + sea() + 0.4 && solids.every((m) => m === n || gap(m.p, q) > m.r + 1.2);
  });
  let pick = null;
  for (const n of solids.filter((m) => m.r >= 0.9 && nodeHp.get(m.id) > 0 && gap(m.p, c.p) < 45).sort((a, b) => gap(a.p, c.p) - gap(b.p, c.p))) {
    const dir = tangent(n.p, c.p.map((x, i) => n.p[i] - x));
    if (clear(n, dir)) {
      pick = { n, dir };
      break;
    }
  }
  if (!pick) return 'FAIL no clear node within 45 units';
  const { n, dir } = pick, start = advance(n.p, dir, -4 / R);
  if (!(await goTo(c, start, 12))) return 'FAIL could not reach the node';
  const since = performance.now();
  for (let i = 0; i < 16; i++) {
    c.p = advance(c.p, tangent(c.p, dir), 0.55 / R);
    c.send({ t: 'm', d: [...c.p, ...tangent(c.p, dir), 0, 1] });
    await sleep(66);
  }
  await sleep(200);
  const closest = Math.min(...rows(c, since).map((r) => gap(r.slice(PLAYER_ROW.p, PLAYER_ROW.p + 3), n.p))), alive = nodeHp.get(n.id) > 0;
  c.close();
  return expect(!alive || closest >= n.r - 0.25, `walked straight at a ${n.type} of radius ${n.r.toFixed(2)}: server came within ${closest.toFixed(2)} of its middle${alive ? '' : ' (node broke, inconclusive)'}`);
});
await check('connection churn', async () => {
  for (let round = 0; round < 6; round++) {
    const batch = await Promise.all(Array.from({ length: 20 }, (_, i) => new Client().join(`churn${i}`).catch(() => null)));
    await sleep(100);
    for (const c of batch) c?.close();
  }
  await sleep(500);
  const rows = watcher.msgs.findLast((msg) => msg.t === 'roster').r;
  return expect(!rows.some((row) => row.name.startsWith('churn')), `${rows.length} left on the roster`);
});
await check('watcher kept its snapshots', async () => {
  const before = watcher.msgs.filter((msg) => msg.t === 's').length;
  await sleep(1000);
  const n = watcher.msgs.filter((msg) => msg.t === 's').length - before;
  return expect(!watcher.closed && n >= 8, `${n} snapshots in 1 s`);
});
watcher.close();
console.log(failed ? `${failed} checks failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
