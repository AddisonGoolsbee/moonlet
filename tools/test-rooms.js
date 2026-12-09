#!/usr/bin/env node
// End to end test of private games: the HTTP API, WebSocket rooms, limits, idle shutdown, and the start screen in headless Chrome.
// usage: node tools/test-rooms.js [--url http://host:port | --port FIRST] [--shots DIR]
// Without --url it starts its own servers, one of them with short room timeouts. With --url it skips the checks that need those.
// The checks run side by side in independent lanes, each in its own rooms, so the run lasts as long as the slowest lane (about half a minute), not the sum.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { configureWorld, makeWorld, R, NODE_TYPES, NODE_PAD, PLACES, EVENTS } from '../shared/world.js';
import { ROOM_SETTINGS } from '../shared/rooms.js';

const GUARDS = 4 + PLACES.volcano.lair.chargers + PLACES.volcano.lair.golems;

const ROOT = path.join(import.meta.dirname, '..');
os.setPriority(os.constants.priority.PRIORITY_LOW);
const args = process.argv.slice(2);
const flag = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const CHROME = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : path.join(os.homedir(), 'packages/moonlet-browsers/chrome-headless-shell-linux64/chrome-headless-shell'));
const IDLE_MS = 3000;
const MAX_ROOMS = 3;
const CDP_MS = 30000;
const shotsDir = flag('shots') || fs.mkdtempSync(path.join(os.tmpdir(), 'moonlet-rooms-'));
fs.mkdirSync(shotsDir, { recursive: true });
const children = [];
process.on('exit', () => {
  for (const child of children) child.kill();
});
process.on('uncaughtException', (err) => {
  console.error(err);
  process.exit(2);
});
process.on('unhandledRejection', (err) => {
  console.error(err);
  process.exit(2);
});
let shotCount = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

async function freePort() {
  const srv = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

let nextPort = Number(flag('port') ?? 0);
async function startServer(env) {
  const port = nextPort ? nextPort++ : await freePort();
  const server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(server);
  let out = '';
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => {
      if (process.env.VERBOSE) process.stdout.write(d);
      out += d;
      if (out.includes('Moonlet on ')) resolve();
    });
    server.on('exit', (code) => reject(new Error(`server on port ${port} exited with ${code} before listening`)));
  });
  return `http://127.0.0.1:${port}`;
}

const own = !flag('url');
const [base, tight, brief] = own
  ? await Promise.all([
    startServer({ ROOMS_PER_IP: '100' }),
    startServer({ ROOM_IDLE_MS: String(IDLE_MS), MAX_ROOMS: String(MAX_ROOMS), ROOMS_PER_IP: '100' }),
    startServer({ ROOMS_PER_IP: '2' }),
  ])
  : [flag('url')];

const api = (pathname, init = {}, at = base) => fetch(at + pathname, { ...init, headers: { origin: new URL(at).origin, 'content-type': 'application/json', ...init.headers } });
const createRoom = async (settings, at = base) => {
  const res = await api('/api/rooms', { method: 'POST', body: JSON.stringify(settings) }, at);
  return { status: res.status, body: await res.json() };
};

const humansIn = async (code, want, at = base) => {
  let humans = -1;
  for (let i = 0; i < 40 && humans !== want; i++, await sleep(250)) humans = (await (await api(`/api/rooms/${code}`, {}, at)).json()).humans;
  return humans;
};

function stepToward(p, to, size, f) {
  const d = p[0] * to[0] + p[1] * to[1] + p[2] * to[2];
  const ahead = [to[0] - d * p[0], to[1] - d * p[1], to[2] - d * p[2]], len = Math.hypot(...ahead);
  if (len < 1e-6) return { p, f };
  const dir = ahead.map((v) => v / len), a = Math.min(Math.acos(Math.min(1, d)), size);
  return { p: p.map((v, i) => v * Math.cos(a) + dir[i] * Math.sin(a)), f: dir };
}

// Pushes p out of solid nodes and a little way around them, so a walker heading straight at one goes past it.
function clearOf(p, nodes, radius) {
  for (const n of nodes) {
    const solid = n.solid / radius;
    const d = p[0] * n.x + p[1] * n.y + p[2] * n.z;
    if (Math.acos(Math.min(1, d)) >= solid) continue;
    const away = [p[0] - d * n.x, p[1] - d * n.y, p[2] - d * n.z], len = Math.hypot(...away);
    const out = away.map((v) => v / len), side = [n.y * out[2] - n.z * out[1], n.z * out[0] - n.x * out[2], n.x * out[1] - n.y * out[0]];
    const q = [n.x, n.y, n.z].map((v, i) => v * Math.cos(solid) + out[i] * Math.sin(solid) + side[i] * (0.3 / radius)), size = Math.hypot(...q);
    p = q.map((v) => v / size);
  }
  return p;
}

async function volcanoOf(code) {
  const c = connect(code);
  const hello = await c.next((m) => m.t === 'hello');
  c.close();
  configureWorld(hello.room.settings);
  const world = makeWorld(hello.seed);
  const nodes = world.nodes.map((n) => ({ x: n.x, y: n.y, z: n.z, solid: NODE_TYPES[n.type].radius * n.scale + NODE_PAD + 0.05 }));
  return { volcano: world.landmarks.volcano, nodes, R };
}

function connect(room, at = base) {
  const ws = new WebSocket(`${at.replace('http', 'ws')}/ws${room ? `?room=${room}` : ''}`, { headers: { origin: new URL(at).origin } });
  const inbox = [];
  const waiters = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    inbox.push(m);
    for (const w of [...waiters]) if (w.test(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(m);
    }
  };
  const next = (test, ms = 8000) => {
    const found = inbox.find(test);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const w = { test, resolve };
      waiters.push(w);
      setTimeout(() => {
        if (waiters.includes(w)) reject(new Error('timed out waiting for a message'));
      }, ms);
    });
  };
  const opened = new Promise((resolve) => {
    ws.onopen = () => resolve(true);
    ws.onerror = () => resolve(false);
  });
  const send = (m) => ws.send(JSON.stringify(m));
  return { ws, inbox, next, opened, send, close: () => ws.close() };
}

async function settingsAndWorld() {
  {
    const noOrigin = await fetch(`${base}/api/rooms`, { method: 'POST', body: '{}' });
    check('creating a room needs a same-site origin', noOrigin.status === 403, `status ${noOrigin.status}`);
    const bad = await api('/api/rooms', { method: 'POST', body: '{nope' });
    check('bad JSON is rejected', bad.status === 400, `status ${bad.status}`);
    const big = await api('/api/rooms', { method: 'POST', body: JSON.stringify({ pad: 'x'.repeat(10000) }) }).catch(() => ({ status: 'reset' }));
    check('oversized bodies are refused', big.status !== 201, `status ${big.status}`);
    check('unknown codes are 404', (await api('/api/rooms/ZZZZZ')).status === 404);
    check('malformed codes are 404', (await api('/api/rooms/..%2F..')).status === 404);
  }

  const { status, body: clamped } = await createRoom({ bots: 99, difficulty: 9, size: 0.33, water: 71, xp: 1.1, critters: -5, events: 'lots', eventList: ['fog', 'meteor', 'nope'] });
  check('room created', status === 201, JSON.stringify(clamped));
  const s = clamped.settings;
  check('settings are clamped and snapped', s.bots === 20 && s.difficulty === ROOM_SETTINGS.difficulty.max && s.size === 0.5 && s.water === 70 && s.xp === 1 && s.critters === 0 && s.events === ROOM_SETTINGS.events.value,
    JSON.stringify(s));
  check('event list keeps only real events', JSON.stringify(s.eventList) === '["meteor","fog"]', JSON.stringify(s.eventList));
  check('room is listed', (await api(`/api/rooms/${clamped.code}`)).status === 200);

  // Public world is untouched
  {
    const c = connect();
    const hello = await c.next((m) => m.t === 'hello');
    check('public hello has no room', hello.room === null);
    c.close();
  }

  // Room world: settings reach the client, exact bot count, critter scaling, world generation agrees
  {
    const c = connect(clamped.code);
    const hello = await c.next((m) => m.t === 'hello');
    check('room hello carries the code and settings', hello.room?.code === clamped.code && hello.room.settings.size === 0.5);
    check('critters 0 leaves only the crown sentinels and volcano lair', hello.critters.length === GUARDS, `${hello.critters.length} critters`);
    configureWorld(hello.room.settings);
    const world = makeWorld(hello.seed);
    check('client builds the same small planet', R === 27 && hello.nodes.every(([id]) => id < world.nodes.length), `R ${R}, ${world.nodes.length} nodes`);
    c.send({ t: 'join', name: 'Tester' });
    const you = await c.next((m) => m.t === 'you');
    const roster = await c.next((m) => m.t === 'roster' && m.r.some((p) => p.id === you.id));
    check('room has exactly 20 bots plus the player', roster.r.length === 21, `${roster.r.length} in roster`);
    const pos = Math.hypot(...you.p);
    check('player spawns on the unit sphere', Math.abs(pos - 1) < 1e-3);
    c.close();
  }
}

// Events: frequency and the chosen list
async function eventFrequency() {
  const { body: single } = await createRoom({ bots: 0, events: 0, critters: 1, size: 1 });
  const one = connect(single.code);
  const wild = (await one.next((m) => m.t === 'hello')).critters.length - GUARDS;
  one.close();
  const { body } = await createRoom({ bots: 0, events: 4, eventList: ['fog'], critters: 2, size: 1 });
  const c = connect(body.code);
  const hello = await c.next((m) => m.t === 'hello');
  check('critters 2x doubles every wild critter', hello.critters.length === wild * 2 + GUARDS, `${hello.critters.length} critters, ${wild} wild at 1x`);
  c.send({ t: 'join', name: 'Eventful' });
  const first = EVENTS.firstDelay / 4;
  const ev = await c.next((m) => m.t === 'ev', (first + 4.5) * 1000).catch(() => null);
  check(`4x events start the first event within ${first} s and only from the list`, ev?.k === 'fog', JSON.stringify(ev));
  c.close();
}

async function eventsOff() {
  const { body } = await createRoom({ bots: 0, events: 0 });
  const c = connect(body.code);
  await c.next((m) => m.t === 'hello');
  c.send({ t: 'join', name: 'Quiet' });
  await sleep(own ? 9000 : 1000);
  check('events off never starts an event', !c.inbox.some((m) => m.t === 'ev'));
  c.close();
}

async function playerLimit() {
  const { body } = await createRoom({ bots: 0, players: 2 });
  const a = connect(body.code), b = connect(body.code), d = connect(body.code);
  for (const [c, name] of [[a, 'A'], [b, 'B']]) {
    await c.next((m) => m.t === 'hello');
    c.send({ t: 'join', name });
    await c.next((m) => m.t === 'you');
  }
  await d.next((m) => m.t === 'hello');
  d.send({ t: 'join', name: 'C' });
  const third = await d.next((m) => m.t === 'you' || m.t === 'full');
  check('a full room turns the extra player away', third.t === 'full' && third.max === 2, JSON.stringify(third));
  d.inbox.length = 0;
  check('the turned away visitor keeps watching', Boolean(await d.next((m) => m.t === 's').catch(() => null)));
  for (const c of [a, b, d]) c.close();
}

async function knockoutAndHome() {
  const { body } = await createRoom({ bots: 0, critters: 0, events: 0, water: -3, resources: 0.25 });
  check('water goes down to 0', body.settings.water === 0, JSON.stringify(body.settings));
  const { volcano, nodes, R: radius } = await volcanoOf(body.code);
  const c = connect(body.code);
  await c.next((m) => m.t === 'hello');
  c.send({ t: 'join', name: 'Diver' });
  const you = await c.next((m) => m.t === 'you');
  c.send({ t: 'leave' });
  check('going home is ignored while alive', (await humansIn(body.code, 1)) === 1 && !c.inbox.some((m) => m.t === 'roster' && !m.r.some((r) => r.id === you.id)));
  let step = { p: you.p, f: null };
  const walk = setInterval(() => {
    const snap = c.inbox.findLast((m) => m.t === 'pos');
    if (snap) {
      c.inbox.splice(c.inbox.indexOf(snap), 1);
      step.p = snap.p;
    }
    step = stepToward(step.p, volcano, 0.8 / radius, step.f);
    step.p = clearOf(step.p, nodes, radius);
    if (step.f) c.send({ t: 'm', d: [...step.p, ...step.f, 0, 1] });
  }, 130);
  // The volcano spits fireballs at anyone in its crater, so a fireball or the fire it leaves can knock the walker out before the lava does. Then it respawns and walks in again.
  const deaths = [];
  let died = null;
  while (deaths.length < 5) {
    died = await c.next((m) => m.t === 'dead' && m.id === you.id, 40000).catch(() => null);
    deaths.push(died);
    if (!['a fireball', 'the fire'].includes(died?.byName)) break;
    c.inbox.splice(c.inbox.indexOf(died), 1);
    const spawned = c.next((m) => m.t === 'spawn' && m.id === you.id);
    const ask = setInterval(() => c.send({ t: 'respawn' }), 250);
    const back = await spawned.catch(() => null);
    clearInterval(ask);
    if (!back) break;
    c.inbox.splice(c.inbox.indexOf(back), 1);
    step = { p: back.p, f: null };
  }
  clearInterval(walk);
  check('walking into the lava knocks the player out', died?.byName === 'the lava', JSON.stringify(deaths));
  c.send({ t: 'leave' });
  const left = await c.next((m) => m.t === 'roster' && !m.r.some((r) => r.id === you.id)).catch(() => null);
  check('going home after a knockout takes the player out of the world', Boolean(left) && (await humansIn(body.code, 0)) === 0);
  c.send({ t: 'join', name: 'Diver' });
  const back = await c.next((m) => m.t === 'you' && m.id !== you.id).catch(() => null);
  check('the same connection can play again', Boolean(back) && (await humansIn(body.code, 1)) === 1);
  c.close();
}

// Anyone can watch the public world, 40 can play
async function publicCap() {
  const crowd = Array.from({ length: 41 }, () => connect());
  const answers = await Promise.all(crowd.map(async (c, i) => {
    await c.next((m) => m.t === 'hello');
    c.send({ t: 'join', name: `Crowd ${i}` });
    return (await c.next((m) => m.t === 'you' || m.t === 'full')).t;
  }));
  check('the public world seats 40 players and turns the 41st away', answers.filter((t) => t === 'you').length === 40 && answers.filter((t) => t === 'full').length === 1, answers.join(' '));
  const watchers = Array.from({ length: 20 }, () => connect());
  check('visitors past the player cap can still connect', (await Promise.all(watchers.map((c) => c.opened))).every(Boolean));
  for (const c of [...crowd, ...watchers]) c.close();
}

async function missingRoom() {
  const c = connect('ZZZZZ');
  check('joining a missing room fails the upgrade', (await c.opened) === false);
}

const closes = async (code, at) => {
  for (const end = Date.now() + 20000; Date.now() < end; await sleep(250)) if ((await api(`/api/rooms/${code}`, {}, at)).status === 404) return true;
  return false;
};

// A room takes longer to start under load than the idle timeout, so the cap requests go out together and each room gets its visitor the moment it opens.
async function roomCapAndIdle() {
  const opened = [];
  const statuses = await Promise.all(Array.from({ length: MAX_ROOMS + 1 }, async () => {
    const room = await createRoom({ bots: 0 }, tight);
    if (room.status === 201 && opened.push(room.body) <= 2) room.body.visitor = connect(room.body.code, tight);
    return room.status;
  }));
  check(`room cap of ${MAX_ROOMS} refuses another room`, statuses.sort().join(' ') === '201 201 201 503', statuses.join(' '));
  const [played, watched, empty] = opened;
  const kept = played.visitor, watcher = watched.visitor;
  await kept.next((m) => m.t === 'hello');
  kept.send({ t: 'join', name: 'Stayer' });
  await kept.next((m) => m.t === 'you');
  await watcher.next((m) => m.t === 'hello');
  await humansIn(played.code, 1, tight);
  const [emptyClosed] = await Promise.all([closes(empty.code, tight), sleep(IDLE_MS + 1000)]);
  check('an empty room shuts down after the idle timeout', emptyClosed);
  check('a room with a player stays open', (await api(`/api/rooms/${played.code}`, {}, tight)).status === 200);
  check('a room with only a watcher stays open', (await api(`/api/rooms/${watched.code}`, {}, tight)).status === 200);
  const { status: again } = await createRoom({ bots: 0 }, tight);
  check('closed rooms free their slot', again === 201, `status ${again}`);
  kept.close();
  watcher.close();
  check('a room closes once its last visitor leaves', await closes(played.code, tight));
}

async function addressLimit() {
  const first = await createRoom({ bots: 0 }, brief);
  const second = await createRoom({ bots: 0 }, brief);
  const res = await api('/api/rooms', { method: 'POST', body: '{}' }, brief);
  const refused = await res.json();
  check('one address can make only so many rooms', first.status === 201 && second.status === 201 && res.status === 429 && Number(res.headers.get('retry-after')) > 0 && /Try again in \d+ min/.test(refused.error),
    `${first.status} ${second.status} ${res.status} ${res.headers.get('retry-after')} ${refused.error}`);
}

async function browser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'moonlet-chrome-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--hide-scrollbars', '--mute-audio', '--no-first-run', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  const stopGroup = () => {
    try {
      process.kill(-chrome.pid);
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
  };
  process.on('exit', stopGroup);
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    chrome.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) resolve(Number(m[1]));
    });
    chrome.on('exit', () => reject(new Error('chrome exited before opening its debugging port')));
  });

  async function page(width = 1280, height = 800, mobile = false) {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    };
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const call = ++id;
      pending.set(call, { resolve, reject });
      ws.send(JSON.stringify({ id: call, method, params }));
      setTimeout(() => {
        if (pending.delete(call)) reject(new Error(`${method} got no answer in ${CDP_MS / 1000} s ${JSON.stringify(params).slice(0, 120)}`));
      }, CDP_MS);
    });
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    if (mobile) await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    const run = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression, ms = 15000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await run(expression).catch(() => false)) return true;
        await sleep(150);
      }
      return false;
    };
    const go = async (url) => {
      await cdp('Page.navigate', { url });
      await sleep(400);
    };
    const shot = async (name) => {
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      const file = path.join(shotsDir, `${String(++shotCount).padStart(2, '0')}-${name}.png`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };
    const made = { cdp, run, until, go, shot, errors, close: () => cdp('Page.close').catch(() => {}) };
    pages.push(made);
    return made;
  }

  const pages = [];
  await hostAndGuest();
  await fullRoom();
  await missingRoomPage();
  for (const p of pages) check(`no page errors`, p.errors.length === 0, p.errors.join(' | '));
  const closed = new Promise((r) => chrome.once('exit', r));
  stopGroup();
  await closed;
  // The group is already stopped, and signalling it again at exit can fail with EPERM on macOS.
  process.off('exit', stopGroup);
  fs.rmSync(profile, { recursive: true, force: true });

  async function hostAndGuest() {
    const host = await page();
    await host.go(`${base}/?lite`);
    check('home loads the public world', await host.until(`document.querySelectorAll('#private-sliders input').length > 0 && !['', 'Connecting…'].includes(document.querySelector('#status').textContent)`));
    check('home shows the private game button', await host.run(`getComputedStyle(document.querySelector('#private-open')).display !== 'none'`));
    await host.shot('home');
    await host.run(`document.querySelector('#private-open').click()`);
    check('creator opens and hides the join form', await host.until(`!document.querySelector('#private').hidden && getComputedStyle(document.querySelector('#play-form')).display === 'none'`));
    await host.run(`(() => {
      const set = (k, v) => { const i = document.querySelector('[data-setting="' + k + '"]'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
      set('bots', 3); set('size', 0.6); set('water', 50); set('xp', 2);
      document.querySelector('[data-event="meteor"]').click();
    })()`);
    check('slider labels follow the value', await host.run(`document.querySelector('[data-setting="size"]').previousElementSibling.textContent === '60%'`));
    check('event chips toggle off', await host.run(`document.querySelector('[data-event="meteor"]').getAttribute('aria-pressed') === 'false'`));
    await host.shot('creator');
    await host.run(`document.querySelector('#private-create').click()`);
    check('create navigates into the room', await host.until(`/[?&]room=[A-Z2-9]{5}/.test(location.search) && document.querySelector('#room-code').textContent.length === 5`));
    const code = await host.run(`document.querySelector('#room-code').textContent`);
    check('room bar shows the settings', await host.run(`document.querySelector('#room-summary').textContent.includes('Bots 3') && document.querySelector('#room-summary').textContent.includes('World size 60%')`),
      await host.run(`location.search + ' ' + document.querySelector('#room-summary').textContent`));
    check('room hides the make-a-game button', await host.run(`getComputedStyle(document.querySelector('#private-open')).display === 'none'`));
    const roomInfo = await (await api(`/api/rooms/${code}`)).json();
    check('server got the browser settings', roomInfo.settings.bots === 3 && roomInfo.settings.size === 0.6 && roomInfo.settings.water === 50 && !roomInfo.settings.eventList.includes('meteor'), JSON.stringify(roomInfo.settings));
    check('browser planet uses the room radius', await host.run('window.__moonlet.R') === 54 * 0.6);
    await host.shot('room-start');
    await host.run(`(() => { const i = document.querySelector('#name'); i.value = 'Host'; document.querySelector('.play').click(); })()`);
    check('host joins and plays', await host.until(`document.body.classList.contains('is-playing')`));
    check('leaderboard has the host and 3 bots', await host.until(`document.querySelectorAll('#board li').length === 4`), await host.run(`document.querySelectorAll('#board li').length`));
    check('leaderboard title shows the code', await host.run(`document.querySelector('.board__title').textContent.includes('${code}')`));
    await sleep(1500);
    await host.shot('room-playing');

    const { volcano, nodes, R: radius } = await volcanoOf(code);
    await host.run(`(() => {
      const stepToward = ${stepToward};
      const clearOf = ${clearOf};
      const send = WebSocket.prototype.send;
      let step = null;
      WebSocket.prototype.send = function (data) {
        if (JSON.parse(data).t !== 'm') return send.call(this, data);
        if (step) return;
        const d = JSON.parse(data).d;
        step = { p: d.slice(0, 3), f: d.slice(3, 6) };
        const timer = setInterval(() => {
          step = stepToward(step.p, ${JSON.stringify(volcano)}, ${0.8 / radius}, step.f);
          step.p = clearOf(step.p, ${JSON.stringify(nodes)}, ${radius});
          send.call(this, JSON.stringify({ t: 'm', d: [...step.p, ...step.f, 0, 1] }));
        }, 130);
        window.stopWalk = () => { clearInterval(timer); WebSocket.prototype.send = send; };
      };
    })()`);
    check('host is knocked out', await host.until(`document.querySelector('#death').classList.contains('is-open')`, 40000));
    await host.run(`window.stopWalk()`);
    await host.shot('death');
    await host.run(`document.querySelector('#death-home').click()`);
    check('Home leaves the death screen for the start screen', await host.until(`document.querySelector('#start').classList.contains('is-open') && !document.body.classList.contains('is-playing') && !document.querySelector('#death').classList.contains('is-open')`));
    check('Home keeps the nickname', await host.run(`document.querySelector('#name').value`) === 'Host');
    check('Home stays in the room', await host.run(`location.search.includes('room=${code}') && !document.querySelector('#room-bar').hidden`));
    check('Home frees the player slot', (await humansIn(code, 0)) === 0);
    await host.shot('death-home');
    await host.run(`document.querySelector('.play').click()`);
    check('host plays again from the start screen', await host.until(`document.body.classList.contains('is-playing')`) && (await humansIn(code, 1)) === 1);

    const guest = await page(844, 390, true);
    await guest.go(`${base}/?lite`);
    await guest.until(`document.querySelectorAll('#private-sliders input').length > 0`);
    await guest.run(`(() => { const i = document.querySelector('#code-input'); i.value = 'zzzzz'; i.dispatchEvent(new Event('input')); document.querySelector('#code-form').requestSubmit(); })()`);
    check('a wrong code says so', await guest.until(`document.querySelector('#code-status').textContent === 'No game has that code'`),
      await guest.run(`JSON.stringify([document.querySelector('#code-status').textContent, document.querySelector('#code-input').value, location.href])`));
    await guest.run(`(() => { const i = document.querySelector('#code-input'); i.value = '${code.toLowerCase()}'; i.dispatchEvent(new Event('input')); document.querySelector('#code-form').requestSubmit(); })()`);
    check('the code form joins the room', await guest.until(`location.search.includes('room=${code}') && document.querySelector('#room-code').textContent === '${code}'`));
    await guest.shot('guest-phone-start');
    await guest.run(`(() => { const i = document.querySelector('#name'); i.value = 'Guest'; document.querySelector('.play').click(); })()`);
    const humans = await humansIn(code, 2);
    check('guest joins the same world', humans === 2, `${humans} players in the room`);
    check('guest plays on a phone', await guest.until(`document.body.classList.contains('is-playing')`));
    await sleep(1500);
    await guest.shot('guest-phone-playing');
    await guest.go(`${base}/?lite`);
    await guest.run(`document.querySelector('#private-open').click()`);
    await sleep(300);
    check('creator fits a phone screen', await guest.run(`(() => { const r = document.querySelector('#private').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`),
      await guest.run(`JSON.stringify(document.querySelector('#private').getBoundingClientRect())`));
    await guest.shot('creator-phone');
  }

  async function fullRoom() {
    const { body: tiny } = await createRoom({ bots: 0, players: 2 });
    const seated = [connect(tiny.code), connect(tiny.code)];
    for (const [i, c] of seated.entries()) {
      await c.next((m) => m.t === 'hello');
      c.send({ t: 'join', name: `Seat ${i}` });
      await c.next((m) => m.t === 'you');
    }
    const late = await page();
    await late.go(`${base}/?room=${tiny.code}&lite`);
    await late.until(`document.querySelector('#room-code').textContent === '${tiny.code}'`);
    await late.run(`(() => { const i = document.querySelector('#name'); i.value = 'Late'; document.querySelector('.play').click(); })()`);
    check('a full game says so and keeps the visitor on the start screen', await late.until(`document.querySelector('#status').textContent.includes('is full (2 players)')`)
      && await late.run(`document.querySelector('#start').classList.contains('is-open') && !document.body.classList.contains('is-playing')`), await late.run(`document.querySelector('#status').textContent`));
    await late.shot('room-full');
    await late.run(`document.querySelector('#tour').click()`);
    check('a turned away visitor can take the tour', await late.until(`document.body.classList.contains('is-touring')`));
    for (const c of seated) c.close();
  }

  async function missingRoomPage() {
    const lost = await page();
    await lost.go(`${base}/?room=QQQQQ&lite`);
    check('a missing room shows the ended notice', await lost.until(`document.querySelector('.start__stack').classList.contains('is-gone')`));
    await lost.shot('room-gone');
  }
}

await Promise.all([
  settingsAndWorld(), eventFrequency(), eventsOff(), playerLimit(), knockoutAndHome(), publicCap(), missingRoom(),
  ...(own ? [roomCapAndIdle(), addressLimit()] : []),
  ...(args.includes('--no-browser') ? [] : [browser()]),
]);

console.log(`\n${failures ? `${failures} FAILED` : 'all passed'}; screenshots in ${shotsDir}`);
process.exit(failures ? 1 : 0);
