#!/usr/bin/env node
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  R, WADE_LIMIT, SWING_MS, REACH, PVP_REACH, BASE_SPEED, BOOT_SPEED, BASE_HP,
  RESOURCES, NODE_TYPES, UPGRADES, makeWorld,
} from '../shared/world.js';

const USAGE = `usage:
  node tools/play.js start --name NAME [--url ws://127.0.0.1:8787/ws] --dir DIR
  node tools/play.js do --dir DIR COMMAND [ARGS...]

commands:
  status
  look [RADIUS]
  mine TYPE_OR_RES [--amount N] [--seconds S]
  goto NODE_ID|bag|PLAYER_NAME [--seconds S]
  attack PLAYER_NAME [--seconds S]
  flee [--seconds S]
  upgrade tool|boots|armor
  wait SECONDS
  quit`;

const KINDS = ['tool', 'boots', 'armor'];
const TICK_MS = 1000 / 30;
const DETOURS = [45, -45, 90, -90, 135, -135];
const MAX_SECONDS = 60;
const BAG_STOP = 0.4;

const now = () => performance.now();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const r1 = (v) => Math.round(v * 10) / 10;
const die = (msg) => { console.error(msg); process.exit(1); };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, s, b, t) => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const dist = (a, b) => R * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const anyTangent = (p) => norm(cross(p, Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
const tangent = (p, q) => {
  const t = mix(q, 1, p, -dot(p, q));
  return Math.hypot(t[0], t[1], t[2]) < 1e-9 ? anyTangent(p) : norm(t);
};
const rotate = (h, p, deg) => {
  const a = (deg * Math.PI) / 180;
  return mix(h, Math.cos(a), cross(p, h), Math.sin(a));
};

function flag(args, name) {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args.splice(i, 2)[1];
}

const [mode, ...argv] = process.argv.slice(2);
if (mode === 'start') await start();
else if (mode === 'do') runCommand();
else die(USAGE);

function runCommand() {
  const dir = flag(argv, 'dir');
  if (!dir || !argv.length) die(USAGE);
  const conn = net.connect(path.join(dir, 'ctl.sock'));
  let reply = '';
  conn.setEncoding('utf8');
  conn.on('connect', () => conn.end(JSON.stringify(argv)));
  conn.on('data', (chunk) => { reply += chunk; });
  conn.on('error', (e) => die(`no session running in ${dir} (${e.code}); start one with: node tools/play.js start --name NAME --dir ${dir}`));
  conn.on('end', () => {
    if (!reply) die(`the session in ${dir} ended before replying`);
    console.log(JSON.stringify(JSON.parse(reply), null, 2));
  });
}

async function start() {
  const name = flag(argv, 'name');
  const dir = flag(argv, 'dir');
  const url = flag(argv, 'url') ?? 'ws://127.0.0.1:8787/ws';
  if (!name || !dir) die(USAGE);

  const sock = path.join(dir, 'ctl.sock');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(sock)) {
    const live = await new Promise((done) => {
      const probe = net.connect(sock);
      probe.on('connect', () => { probe.destroy(); done(true); });
      probe.on('error', () => done(false));
    });
    if (live) die(`a session is already running in ${dir}`);
    fs.rmSync(sock);
  }

  let world, nodes, ready = false, quitting = false;
  let players = new Map();
  let roster = new Map();
  const bags = new Map();
  const deaths = new Map();
  const zeros = () => Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  const me = {
    id: null, p: null, f: null, inv: zeros(), score: 0, tool: 0, boots: 0, armor: 0,
    hp: BASE_HP, maxHp: BASE_HP, dead: false, moved: false, unattributed: 0, joinedAt: 0,
  };
  const tally = { dealt: 0, taken: 0, depleted: 0, bags: 0, gain: zeros() };
  let events = [];
  let gains = {};

  const origin = new URL(url);
  origin.protocol = origin.protocol === 'wss:' ? 'https:' : 'http:';
  const ws = new WebSocket(url, { headers: { Origin: origin.origin } });
  const send = (msg) => ws.send(JSON.stringify(msg));
  ws.onopen = () => send({ t: 'join', name });
  ws.onclose = () => {
    if (quitting) process.exit(0);
    die(ready ? 'server connection closed' : `could not join ${url}`);
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    handlers[msg.t]?.(msg);
    if (!ready && world && me.id !== null) {
      ready = true;
      simulate();
      control.listen(sock, () => console.log(`ready: ${name} joined ${url} as player ${me.id}, control socket ${sock}`));
    }
  };

  const nameOf = (id) => roster.get(id)?.name ?? `player ${id}`;
  const items = (bag) => Object.entries(bag).filter(([, n]) => n > 0).map(([res, n]) => `${n} ${res}`).join(', ');

  function setHp(hp) {
    if (hp < me.hp) {
      tally.taken += me.hp - hp;
      me.unattributed += me.hp - hp;
    }
    me.hp = hp;
  }

  function hitOther(id, hp, by) {
    const other = players.get(id);
    if (!other) return;
    if (by === me.id && hp < other.hp) tally.dealt += other.hp - hp;
    other.hp = hp;
  }

  const handlers = {
    hello(m) {
      world = makeWorld(m.seed);
      nodes = world.nodes.map((n) => ({ id: n.id, type: n.type, def: NODE_TYPES[n.type], v: [n.x, n.y, n.z], hp: NODE_TYPES[n.type].hp }));
      for (const [id, hp] of m.nodes) nodes[id].hp = hp;
      for (const bag of m.bags) bags.set(bag.id, bag);
      roster = new Map(m.roster.map((r) => [r.id, r]));
    },
    you(m) {
      me.id = m.id;
      me.p = norm(m.p);
      me.f = anyTangent(me.p);
      me.joinedAt = now();
    },
    inv(m) {
      for (const k of KINDS) if (m[k] > me[k]) events.push(`bought ${UPGRADES[k].names[m[k]]} (${k} level ${m[k]})`);
      if (m.gain?.res) {
        gains[m.gain.res] = (gains[m.gain.res] ?? 0) + m.gain.n;
        tally.gain[m.gain.res] += m.gain.n;
      }
      if (m.gain?.bag) events.push(`picked up a bag: ${items(m.gain.bag)}`);
      Object.assign(me.inv, m.inv);
      Object.assign(me, { score: m.score, tool: m.tool, boots: m.boots, armor: m.armor, maxHp: m.maxHp });
      setHp(m.hp);
    },
    s(m) {
      players = new Map(m.p.map((row) => [row[0], { p: [row[1], row[2], row[3]], hp: row[10], dead: (row[11] & 1) === 1, safe: (row[11] & 2) === 2 }]));
      const mine = players.get(me.id);
      if (mine) setHp(mine.hp);
    },
    roster(m) {
      const next = new Map(m.r.map((r) => [r.id, r]));
      for (const [id, r] of next) if (!roster.has(id) && id !== me.id) events.push(`${r.name} joined`);
      for (const [id, r] of roster) if (!next.has(id)) events.push(`${r.name} left`);
      roster = next;
    },
    n(m) {
      nodes[m.id].hp = m.hp;
      if (m.hp <= 0 && m.by === me.id) tally.depleted++;
    },
    hurt(m) {
      if (m.id !== me.id) return hitOther(m.id, m.hp, m.by);
      setHp(m.hp);
      const by = nameOf(m.by);
      const last = events.at(-1);
      if (last?.hurtBy === by) last.n += me.unattributed;
      else events.push({ hurtBy: by, n: me.unattributed });
      me.unattributed = 0;
    },
    dead(m) {
      deaths.set(m.id, (deaths.get(m.id) ?? 0) + 1);
      if (m.id === me.id) {
        setHp(0);
        me.dead = true;
        events.push(`knocked out by ${m.byName}`);
        return;
      }
      hitOther(m.id, 0, m.by);
      if (m.by === me.id) events.push(`knocked out ${nameOf(m.id)}`);
    },
    spawn(m) {
      if (m.id !== me.id) return;
      me.p = norm(m.p);
      me.f = anyTangent(me.p);
      if (me.dead) events.push('respawned');
      me.dead = false;
      me.unattributed = 0;
    },
    bag(m) {
      bags.set(m.id, { id: m.id, p: m.p, items: m.items });
    },
    bagx(m) {
      bags.delete(m.id);
      if (m.by === me.id) tally.bags++;
    },
  };

  const waiters = [];
  const tick = () => new Promise((wake) => waiters.push(wake));

  function simulate() {
    let next = now();
    let count = 0;
    const loop = () => {
      const t = now();
      for (const wake of waiters.splice(0)) wake(t);
      if (++count % 2 === 0 && !me.dead) {
        send({ t: 'm', d: [...me.p, ...me.f, 0, me.moved ? 1 : 0] });
        me.moved = false;
      }
      next = Math.max(next + TICK_MS, t);
      setTimeout(loop, Math.max(0, next - now()));
    };
    loop();
  }

  const speed = () => BASE_SPEED * (1 + BOOT_SPEED * me.boots);

  function obstacle(from, to) {
    if (world.height(to[0], to[1], to[2]) < WADE_LIMIT) return 'water';
    for (const n of nodes) {
      if (n.hp <= 0) continue;
      const d = dist(to, n.v);
      if (d < n.def.radius && d < dist(from, n.v)) return 'node';
    }
    return null;
  }

  const walker = () => ({ last: now(), detour: null, side: 1, best: Infinity, bestAt: now(), hindered: false });

  function walk(w, t, heading, maxLen) {
    const dt = Math.min((t - w.last) / 1000, 0.1);
    w.last = t;
    const angle = Math.min(speed() * dt, maxLen) / R;
    const attempt = (deg) => {
      const h = deg ? rotate(heading, me.p, deg) : heading;
      const to = norm(mix(me.p, Math.cos(angle), h, Math.sin(angle)));
      const why = obstacle(me.p, to);
      if (why) return why;
      me.f = norm(mix(h, Math.cos(angle), me.p, -Math.sin(angle)));
      me.p = to;
      me.moved = true;
      return null;
    };
    if (w.detour && t < w.detour.until && !attempt(w.detour.deg)) return false;
    const why = attempt(0);
    if (!why) return true;
    for (const d of DETOURS) {
      const deg = d * w.side;
      if (attempt(deg)) continue;
      w.detour = { deg, until: t + (why === 'water' ? 1000 : 300) };
      w.side = Math.sign(deg);
      break;
    }
    return false;
  }

  function approach(w, t, target, stop) {
    const d = dist(me.p, target);
    if (d <= stop) {
      Object.assign(w, { last: t, best: Infinity, bestAt: t, hindered: false });
      if (d > 0.01) me.f = tangent(me.p, target);
      return 'arrived';
    }
    if (d < w.best - 0.2) Object.assign(w, { best: d, bestAt: t, hindered: false });
    if (!walk(w, t, tangent(me.p, target), d - stop + 0.05)) w.hindered = true;
    return w.hindered && t - w.bestAt >= 10000 ? 'nothing reachable' : 'moving';
  }

  async function travel(target, stop, deadline) {
    const w = walker();
    for (;;) {
      const t = await tick();
      if (me.dead) return 'died';
      const to = target();
      if (!to) return 'target gone';
      const state = approach(w, t, to, stop);
      if (state !== 'moving') return state;
      if (t >= deadline) return 'timeout';
    }
  }

  async function swing(impact) {
    send({ t: 'sw' });
    await sleep(SWING_MS * 0.45);
    if (!me.dead) impact();
    await sleep(SWING_MS * 0.55);
  }

  class Refusal extends Error {}
  const refuse = (msg) => { throw new Refusal(msg); };
  const needAlive = () => { if (me.dead) refuse('knocked out, wait for the respawn'); };

  function parse(args) {
    const pos = [];
    const opt = {};
    for (let i = 0; i < args.length; i++) {
      if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i];
      else pos.push(args[i]);
    }
    return { pos, opt };
  }

  function positive(value, standard, label) {
    const v = value === undefined ? standard : Number(value);
    if (!(v > 0)) refuse(`${label} must be a positive number`);
    return v;
  }
  const seconds = (opt, standard) => Math.min(positive(opt.seconds, standard, '--seconds'), MAX_SECONDS);

  function nearest(list, where) {
    let best, bestD = Infinity;
    for (const item of list) {
      const d = dist(me.p, where(item));
      if (d < bestD) { best = item; bestD = d; }
    }
    return best;
  }

  function findPlayer(wanted) {
    const others = [...roster.values()].filter((r) => r.id !== me.id);
    const who = others.find((r) => r.name.toLowerCase() === wanted.toLowerCase());
    if (!who) refuse(`no player named "${wanted}"; players: ${others.map((r) => r.name).join(', ') || 'none'}`);
    if (!players.has(who.id)) refuse(`${who.name} is not in sight`);
    return who;
  }

  const shortfall = (cost) => Object.fromEntries(Object.entries(cost).filter(([res, n]) => me.inv[res] < n).map(([res, n]) => [res, n - me.inv[res]]));
  const rank = () => 1 + [...roster.values()].filter((r) => r.id !== me.id && r.score > me.score).length;
  const shielded = () => players.get(me.id)?.safe === true;
  const biome = () => world.biome(me.p[0], me.p[1], me.p[2], world.height(me.p[0], me.p[1], me.p[2]));
  const leaderboard = () => [...roster.values()]
    .map((r) => (r.id === me.id ? { ...r, score: me.score } : r))
    .sort((a, b) => b.score - a.score)
    .map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, tool: r.tool, ...(r.id === me.id && { me: true }) }));

  function upgradeInfo(kind) {
    const { names, costs } = UPGRADES[kind];
    const level = me[kind];
    if (level >= costs.length) return { level, name: names[level], max: true };
    const missing = shortfall(costs[level]);
    const affordable = Object.keys(missing).length === 0;
    return { level, name: names[level], next: names[level + 1], cost: costs[level], affordable, ...(!affordable && { missing }) };
  }

  const brief = () => ({
    hp: me.hp, maxHp: me.maxHp, score: me.score, rank: rank(), tool: me.tool, boots: me.boots, armor: me.armor,
    inventory: Object.fromEntries(Object.entries(me.inv).filter(([, n]) => n > 0)),
    ...(me.dead && { dead: true }),
    ...(shielded() && { spawnProtected: true }),
  });

  function drain() {
    const out = [];
    if (Object.keys(gains).length) out.push(`gained ${items(gains)}`);
    for (const e of events) out.push(typeof e === 'string' ? e : `hurt by ${e.hurtBy} for ${e.n}`);
    events = [];
    gains = {};
    return out;
  }

  const commands = {
    status() {
      return {
        ok: true,
        result: {
          name, inventory: { ...me.inv }, score: me.score, rank: rank(), players: roster.size, hp: me.hp, maxHp: me.maxHp,
          upgrades: Object.fromEntries(KINDS.map((k) => [k, upgradeInfo(k)])),
          biome: biome(), secondsPlayed: r1((now() - me.joinedAt) / 1000), spawnProtected: shielded(), dead: me.dead,
        },
      };
    },

    look(args) {
      const radius = positive(args[0], 25, 'RADIUS');
      const near = nodes.filter((n) => n.hp > 0).map((n) => ({ n, d: dist(me.p, n.v) })).filter((e) => e.d <= radius).sort((a, b) => a.d - b.d);
      const byType = {};
      for (const { n, d } of near) {
        byType[n.type] ??= {
          resource: n.def.res, count: 0, nearest: r1(d), minable: n.def.req <= me.tool,
          ...(n.def.req > me.tool && { requires: UPGRADES.tool.names[n.def.req] }),
        };
        byType[n.type].count++;
      }
      const seen = [...players].filter(([id]) => id !== me.id && roster.has(id)).map(([id, o]) => ({
        name: roster.get(id).name, distance: r1(dist(me.p, o.p)), tool: roster.get(id).tool, hp: o.hp, score: roster.get(id).score,
        ...(o.dead && { dead: true }),
        ...(o.safe && { spawnProtected: true }),
      }));
      return {
        ok: true,
        result: {
          radius, biome: biome(),
          nodes: { byType, nearest: near.slice(0, 5).map(({ n, d }) => ({ id: n.id, type: n.type, distance: r1(d), hp: n.hp })) },
          players: seen.filter((o) => o.distance <= radius).sort((a, b) => a.distance - b.distance),
          bags: [...bags.values()].map((b) => ({ id: b.id, distance: r1(dist(me.p, b.p)), items: b.items })).filter((b) => b.distance <= radius).sort((a, b) => a.distance - b.distance),
          leaderboard: leaderboard(),
        },
      };
    },

    async mine(args) {
      const { pos, opt } = parse(args);
      const types = Object.keys(NODE_TYPES).filter((k) => k === pos[0] || NODE_TYPES[k].res === pos[0]);
      if (!types.length) refuse(`usage: mine TYPE_OR_RES [--amount N] [--seconds S]; node types: ${Object.keys(NODE_TYPES).join(', ')}; resources: ${RESOURCES.join(', ')}`);
      const amount = positive(opt.amount, 20, '--amount');
      const limit = seconds(opt, 30);
      needAlive();
      const usable = types.filter((k) => NODE_TYPES[k].req <= me.tool);
      if (!usable.length) {
        const req = Math.min(...types.map((k) => NODE_TYPES[k].req));
        return { ok: false, result: { gained: 0, stopped: 'tool too weak', requires: UPGRADES.tool.names[req], have: UPGRADES.tool.names[me.tool] } };
      }
      const resources = [...new Set(types.map((k) => NODE_TYPES[k].res))];
      const total = () => resources.reduce((sum, res) => sum + tally.gain[res], 0);
      const began = now(), deadline = began + limit * 1000, gain0 = total(), depleted0 = tally.depleted;
      const unreachable = new Set();
      let walkMs = 0, swingMs = 0, swings = 0, stopped;
      while (!stopped) {
        const node = nearest(nodes.filter((n) => n.hp > 0 && usable.includes(n.type) && !unreachable.has(n.id)), (n) => n.v);
        if (!node) { stopped = 'nothing reachable'; break; }
        const reach = node.def.radius + REACH;
        const t0 = now();
        const state = await travel(() => (node.hp > 0 ? node.v : null), node.def.radius + REACH * 0.6, deadline);
        const t1 = now();
        walkMs += t1 - t0;
        if (state === 'nothing reachable') unreachable.add(node.id);
        if (state === 'died' || state === 'timeout') stopped = state;
        if (state !== 'arrived') continue;
        const swinging = () => !me.dead && node.hp > 0 && dist(me.p, node.v) <= reach;
        while (swinging() && total() - gain0 < amount && now() < deadline) {
          swings++;
          await swing(() => { if (swinging()) send({ t: 'hit', n: node.id }); });
        }
        swingMs += now() - t1;
        if (me.dead) stopped = 'died';
        else if (total() - gain0 >= amount) stopped = 'done';
        else if (now() >= deadline) stopped = 'timeout';
      }
      return {
        ok: stopped === 'done' || stopped === 'timeout',
        result: {
          gained: total() - gain0, nodesDepleted: tally.depleted - depleted0, swings,
          walkSeconds: r1(walkMs / 1000), swingSeconds: r1(swingMs / 1000), stopped,
        },
      };
    },

    async goto(args) {
      const { pos, opt } = parse(args);
      const wanted = pos.join(' ');
      if (!wanted) refuse('usage: goto NODE_ID|bag|PLAYER_NAME [--seconds S]');
      const limit = seconds(opt, 30);
      needAlive();
      let label, target, stop = 1.5;
      if (wanted === 'bag') {
        const bag = nearest(bags.values(), (b) => b.p);
        if (!bag) refuse('no loot bags on the planet');
        label = `bag ${bag.id}`;
        target = () => bags.get(bag.id)?.p;
        stop = BAG_STOP;
      } else if (/^\d+$/.test(wanted) && nodes[wanted]) {
        const node = nodes[wanted];
        label = `${node.type} ${node.id}`;
        target = () => node.v;
      } else {
        const who = findPlayer(wanted);
        label = who.name;
        target = () => players.get(who.id)?.p;
      }
      const began = now(), bags0 = tally.bags, startDistance = r1(dist(me.p, target()));
      let stopped = await travel(target, stop, began + limit * 1000);
      if (wanted === 'bag') {
        if (stopped === 'arrived') await sleep(300);
        if (tally.bags > bags0) stopped = 'picked up';
      }
      const at = target();
      return {
        ok: stopped === 'arrived' || stopped === 'picked up',
        result: { target: label, stopped, startDistance, ...(at && { distance: r1(dist(me.p, at)) }), seconds: r1((now() - began) / 1000) },
      };
    },

    async attack(args) {
      const { pos, opt } = parse(args);
      if (!pos.length) refuse('usage: attack PLAYER_NAME [--seconds S]');
      const limit = seconds(opt, 20);
      needAlive();
      const who = findPlayer(pos.join(' '));
      const foe = () => players.get(who.id);
      if (foe().dead) refuse(`${who.name} is already knocked out`);
      const inReach = () => foe() && !foe().dead && dist(me.p, foe().p) <= PVP_REACH;
      const began = now(), dealt0 = tally.dealt, taken0 = tally.taken, deaths0 = deaths.get(who.id) ?? 0;
      const w = walker();
      let stopped, swings = 0, sawShield = false;
      const arm = (async () => {
        while (!stopped) {
          if (!inReach()) { await tick(); continue; }
          swings++;
          await swing(() => { if (!stopped && inReach()) send({ t: 'atk', p: who.id }); });
        }
      })();
      while (!stopped) {
        const t = await tick();
        const target = foe();
        if (me.dead) stopped = 'died';
        else if ((deaths.get(who.id) ?? 0) > deaths0) stopped = 'target knocked out';
        else if (!target || !roster.has(who.id)) stopped = 'target gone';
        else if (t >= began + limit * 1000) stopped = 'timeout';
        else {
          sawShield ||= target.safe;
          if (approach(w, t, target.p, PVP_REACH * 0.5) === 'nothing reachable') stopped = 'nothing reachable';
        }
      }
      await arm;
      return {
        ok: stopped === 'target knocked out' || stopped === 'timeout',
        result: {
          target: who.name, stopped, damageDealt: tally.dealt - dealt0, damageTaken: tally.taken - taken0, swings,
          ...(foe() && { targetHp: foe().hp, distance: r1(dist(me.p, foe().p)) }),
          ...(sawShield && { targetWasSpawnProtected: true }),
          seconds: r1((now() - began) / 1000),
        },
      };
    },

    async flee(args) {
      const limit = seconds(parse(args).opt, 5);
      needAlive();
      const threat = () => nearest([...players].filter(([id, o]) => id !== me.id && !o.dead), ([, o]) => o.p);
      const first = threat();
      if (!first) refuse('no other players in sight');
      const began = now(), startDistance = r1(dist(me.p, first[1].p));
      const w = walker();
      let stopped;
      while (!stopped) {
        const t = await tick();
        const from = threat();
        if (me.dead) stopped = 'died';
        else if (!from) stopped = 'no one in sight';
        else if (t >= began + limit * 1000) stopped = 'timeout';
        else {
          const toward = tangent(me.p, from[1].p);
          walk(w, t, [-toward[0], -toward[1], -toward[2]], Infinity);
        }
      }
      const last = threat();
      return {
        ok: stopped !== 'died',
        result: {
          from: nameOf(first[0]), startDistance, ...(last && { nearest: nameOf(last[0]), endDistance: r1(dist(me.p, last[1].p)) }),
          seconds: r1((now() - began) / 1000), stopped,
        },
      };
    },

    async upgrade(args) {
      const kind = args[0];
      if (!KINDS.includes(kind)) refuse('usage: upgrade tool|boots|armor');
      const info = upgradeInfo(kind);
      if (info.max) refuse(`${kind} is already at its highest level (${info.name})`);
      if (!info.affordable) return { ok: false, result: { error: `cannot afford ${info.next}`, cost: info.cost, missing: info.missing } };
      send({ t: 'up', k: kind });
      const deadline = now() + 2000;
      while (me[kind] === info.level && now() < deadline) await tick();
      if (me[kind] === info.level) refuse(`the server did not confirm the ${kind} upgrade`);
      return { ok: true, result: { bought: info.next, kind, level: me[kind], paid: info.cost } };
    },

    async wait(args) {
      const s = Number(args[0]);
      if (!(s >= 0)) refuse('usage: wait SECONDS');
      await sleep(s * 1000);
      return { ok: true, result: { waited: s } };
    },

    quit() {
      quitting = true;
      return { ok: true, result: { quit: true, secondsPlayed: r1((now() - me.joinedAt) / 1000) } };
    },
  };

  async function exec([command, ...args]) {
    let out;
    try {
      if (!Object.hasOwn(commands, command)) refuse(`unknown command "${command}"; commands: ${Object.keys(commands).join(', ')}`);
      out = await commands[command](args);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      out = { ok: false, result: { error: e.message } };
    }
    return { ...out, events: drain(), me: brief() };
  }

  let queue = Promise.resolve();
  const control = net.createServer({ allowHalfOpen: true }, (conn) => {
    let request = '';
    conn.setEncoding('utf8');
    conn.on('error', () => {});
    conn.on('data', (chunk) => { request += chunk; });
    conn.on('end', () => {
      if (!request) return conn.end();
      queue = queue.then(async () => {
        const reply = await exec(JSON.parse(request));
        conn.end(JSON.stringify(reply), () => {
          if (!quitting) return;
          ws.close();
          setTimeout(() => process.exit(0), 1000);
        });
      });
    });
  });

  process.on('exit', () => fs.rmSync(sock, { force: true }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));
}
