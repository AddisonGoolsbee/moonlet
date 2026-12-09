import { CRITTERS, PLACES, R, PLACE_SCALE, CRITTER_KEYS, noSlows, ABILITY, EVENTS, JUMP_DODGE, SHOT_KIND, ENRAGE } from '../shared/world.js';
import { SETTINGS } from './config.js';
import { critters, state, players, shots } from './state.js';
import {
  spawnPoints, highPoints, lm, NO_NODES, bucket, heightAt, world, LAND_MIN, unit, advance, dist, tangent, rotate, cellOf, randomTangent, scatter, between, flip, CRITTER_BODY, r4, SENTINEL_SENSE,
} from './planet.js';
import {
  farFromPlayers, trimOwned, untouchable, nearestFoe, hurtPlayer, eclipsed,
  trackMotion,
} from '../server.js';
import { broadcast, shotView } from './net.js';
import { gainXp } from './progression.js';
import { nodeGrid, MAX_SHOTS, launch, smoulder, slowed, blast, shove } from './shots.js';
import { hurtBoss, timedIs, holePull, slayLava } from './events.js';

const CRITTER_RESPAWN_S = [20, 40];
const PACK = [3, 4];
const PACK_SPREAD = 2.5;
export const TOUCH_GAP_S = 0.8;
const JINK_S = 0.3;
const BURST_GAP_S = 0.15;
const SPIT_BAND = [10, 16];
const CHARGER_GAP = 0.6;
const MINION_LEASH = 8;
const ROOKIE_LEVEL = 3;
const WARDEN_LEASH = 12;
export const RAISABLE = new Set(['blob', 'hopper', 'spitter', 'golem', 'sentinel', 'warden', 'popper', 'charger']);
const CRITTER_HABITS = {
  blob: { pace: 0.4, go: [2, 4], rest: [0.5, 2], turn: 1.2, jink: 0 },
  hopper: { pace: 0.75, go: [0.3, 0.7], rest: [0.6, 2.2], turn: Math.PI, jink: 1.15 },
  spitter: { pace: 0.5, go: [2, 4], rest: [1, 2], turn: 1.2, jink: 0 },
  golem: { pace: 0.5, go: [3, 6], rest: [1, 3], turn: 1, jink: 0 },
  warden: { pace: 0.4, go: [2, 4], rest: [1, 2], turn: 1.2, jink: 0 },
  golden: { pace: 0.35, go: [1, 3], rest: [0.5, 1.5], turn: 1.5, jink: 0.35 },
  popper: { pace: 0.5, go: [1, 3], rest: [0.5, 1.5], turn: 1.5, jink: 0 },
  charger: { pace: 0.4, go: [2, 4], rest: [1, 2], turn: 1, jink: 0 },
  lavagolem: { pace: 0.5, go: [3, 6], rest: [1, 2], turn: 1, jink: 0 },
};
const DETOUR_S = 1.5;
const DETOURS = [50, -50, 100, -100].map((deg) => (deg * Math.PI) / 180);
const NAV_STEP = 1.5;
const NAV_LOOK = 16;
const NAV_AHEAD = 3;
const NAV_MS = 1000;
export const critterQueue = [];
export const slams = new Set();
const CRITTER_SHARE = SETTINGS ? SETTINGS.critters * SETTINGS.size ** 2 : 1;
const critterCount = (def) => Math.round(def.count * CRITTER_SHARE);
export const WORLD_CRITTERS = Object.values(CRITTERS).reduce((n, def) => n + critterCount(def), 0);
let nextCritterId = 1;

const CRITTER_HOME = { blob: spawnPoints, hopper: spawnPoints, spitter: spawnPoints, golem: highPoints, popper: spawnPoints, charger: spawnPoints };
export const posts = [
  ...lm.sentinels.map((p) => ({ type: 'sentinel', p, wait: CRITTERS.sentinel.respawn, extra: { sense: SENTINEL_SENSE }, left: 0, critter: null })),
  ...lm.lair.map((p, i) => ({ type: i < PLACES.volcano.lair.chargers ? 'charger' : 'golem', p, wait: PLACES.volcano.lair.respawn, extra: { temp: true, anchor: lm.volcano, leash: WARDEN_LEASH * PLACE_SCALE }, left: 0, critter: null })),
];
const manPost = (post) => { post.critter = spawnCritter(post.type, post.p.slice(), { ...post.extra, post }); };

export const CRITTER_N = 16;
export const critterGrid = new Array(CRITTER_N ** 3).fill(NO_NODES);
const critterCells = [];

export function gridCritters() {
  for (const i of critterCells) critterGrid[i] = NO_NODES;
  critterCells.length = 0;
  for (const critter of critters.values()) bucket(critterGrid, CRITTER_N, critter.p, (critter.def.radius + state.critterReach) / R, critter, critterCells);
  state.crittersMoved = false;
}

export const newWalker = () => ({ side: Math.random() < 0.5 ? 1 : -1, detour: 0, detourLeft: 0 });
const above = (floor) => (pos) => heightAt(pos) >= floor && world.lavaGap(pos[0], pos[1], pos[2]) > 0;
export const onLand = above(LAND_MIN);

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

export function walk(walker, p, dir, angle, dt, allowed) {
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

export function pushOutOfNodes(p, body) {
  for (const node of nodeGrid[cellOf(p)]) {
    const min = node.def.radius + body;
    if (node.hp <= 0 || dist(p, node.p) >= min) continue;
    const away = tangent(node.p, p);
    if (away) p = advance(node.p, away, (min * 1.01) / R);
  }
  return p;
}

export function spawnCritter(type, p, extra) {
  const def = CRITTERS[type];
  const critter = {
    id: nextCritterId++, type, ti: CRITTER_KEYS.indexOf(type), def, p, f: randomTangent(p), hp: def.hp,
    owner: 0, minion: false, temp: false, frenzy: false, prey: 0, post: null, anchor: null, leash: WARDEN_LEASH, sense: def.sense, life: Infinity, rage: 0, harm: 1,
    walker: newWalker(), trail: null, moving: false, phaseLeft: 0, fuseAt: 0, rush: null, rushAt: 0, smash: null, slamAt: 0, leapAt: 0, wakeAt: 0, hits: null, jink: 0, touchIn: 0, burn: null, slows: noSlows(), hunt: false,
    vel: [0, 0, 0], was: p,
    shootIn: def.shoot ? Math.random() * def.shoot.every : 0, burstLeft: 0, burstIn: 0,
    ...extra,
  };
  critters.set(critter.id, critter);
  state.crittersMoved = true;
  return critter;
}

function spawnPack(type, n) {
  const home = farFromPlayers(CRITTER_HOME[type]);
  for (let i = 0; i < n; i++) {
    const p = i === 0 ? home : scatter(home, PACK_SPREAD);
    spawnCritter(type, onLand(p) ? p : home.slice());
  }
}

export function populateCritters() {
  for (const [type, def] of Object.entries(CRITTERS)) {
    for (let left = critterCount(def); left > 0;) {
      const n = type === 'blob' ? Math.min(left, Math.round(between(PACK))) : 1;
      spawnPack(type, n);
      left -= n;
    }
  }
  for (const post of posts) manPost(post);
}

export function removeCritter(critter, by) {
  critter.hp = 0;
  critter.by = by;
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

export function hurtCritter(critter, damage, owner) {
  if (owner?.stats?.execute && critter.hp < ABILITY.execute.below * critter.def.hp) damage *= 1 + owner.stats.execute;
  const dealt = Math.min(critter.hp, damage);
  critter.hp -= dealt;
  if (owner?.level < ROOKIE_LEVEL) (critter.foes ??= new Set()).add(owner.id);
  if (critter.hits) critter.hits.set(owner.id, (critter.hits.get(owner.id) || 0) + dealt);
  if (critter.hp > 0) return dealt;
  removeCritter(critter, owner.id);
  if (critter.hits) {
    slayLava(critter);
    return dealt;
  }
  gainXp(owner, critter.def.xp * (critter.minion ? 0.5 : 1), 'critter');
  if (critter.owner === 0 && owner.stats.raise > 0 && RAISABLE.has(critter.type)) {
    const minion = spawnCritter(critter.type, critter.p, { owner: owner.id, minion: true, life: ABILITY.minion.life });
    trimOwned(owner, 'minion', owner.stats.raise);
    broadcast({ t: 'raise', id: minion.id, k: minion.ti, p: critter.p.map(r4), by: owner.id });
  }
  return dealt;
}

const foeOf = (critter) => ({ id: -1, name: critter.def.name ?? `a ${critter.type}` });
const hostile = (def) => def.touch > 0 || Boolean(def.shoot || def.slam || def.fuse || def.charge);
export const spared = (critter, pl) => pl.level < ROOKIE_LEVEL && hostile(critter.def) && !critter.foes?.has(pl.id);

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

const radiusOf = (target) => (target.def ? target.def.radius : target === state.boss ? EVENTS.moon.radius : target.radius);

function bite(critter, prey, power, now) {
  if (critter.touchIn > 0 || prey.y >= JUMP_DODGE) return;
  critter.touchIn = TOUCH_GAP_S;
  const owner = players.get(critter.owner);
  if (prey.def) hurtCritter(prey, power, owner);
  else if (prey === state.boss) hurtBoss(power, owner, now);
  else hurtPlayer(prey, power, owner ?? foeOf(critter), now);
}

function critterShot(critter, prey, now) {
  const aim = tangent(critter.p, prey.p), spec = critter.def.shoot, owner = players.get(critter.owner);
  if (!aim || shots.size >= MAX_SHOTS) return;
  critter.f = aim;
  const shot = launch(critter.p, aim, critter.def.radius + 0.3, {
    owner: owner ? owner.id : -1, source: owner ? null : { id: -1, name: `a ${critter.type}` },
    sp: spec.speed, rg: spec.range, r: spec.radius, t0: now, kind: owner ? SHOT_KIND.normal : critter.type === 'warden' ? SHOT_KIND.ray : SHOT_KIND.critter, flags: 0,
    damage: critter.type === 'turret' ? owner.stats.damage * spec.damage : spec.damage * critter.harm, pierce: 0, splash: 0,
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
  if (critter.rage > 0 && (critter.rage -= dt) <= 0) Object.assign(critter, { frenzy: false, prey: 0, harm: 1 });
  if (timedIs('blackhole') && drawIn(critter, now, dt)) return;
  const { def } = critter;
  if (def.sense === 0 || now < critter.wakeAt) return;
  const mad = critter.owner === 0 && (critter.frenzy || eclipsed());
  critter.touchIn -= dt;
  critter.phaseLeft -= dt;
  const prey = preyOf(critter, critter.prey ? Infinity : critter.sense * (mad ? ENRAGE.sense : 1), now);
  if (def.shoot) shootTick(critter, prey, now, dt);
  if (def.speed === 0) return;
  const habits = CRITTER_HABITS[critter.type];
  const line = prey && tangent(critter.p, prey.p);
  let dir = critter.f, speed = def.speed * (mad ? ENRAGE.speed : 1) * (critter.rage > 0 ? EVENTS.swarm.haste : 1) * slowed(critter, now);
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
      return bite(critter, prey, def.touch * (mad ? ENRAGE.touch : 1) * critter.harm, now);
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
  if (!step || (critter.anchor && dist(step.pos, critter.anchor) > critter.leash)) {
    if (!line) critter.f = flip(critter.f);
    return;
  }
  critter.p = pushOutOfNodes(step.pos, def.radius * CRITTER_BODY);
  critter.f = tangent(critter.p, step.dir);
}

function drawIn(critter, now, dt) {
  if (dist(critter.p, state.timed.p) <= EVENTS.blackhole.core) {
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
    if (!pl.dead && pl.y < JUMP_DODGE && dist(pl.p, critter.p) <= cfg.radius + pl.radius) hurtPlayer(pl, cfg.damage * critter.harm, source, now);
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
    hurtPlayer(pl, cfg.damage * critter.harm, source, now);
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
      state.crittersMoved = true;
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
  broadcast({ t: 'warn', id: critter.id, ms: leap.wind * 1000, to: to.map(r4), air: leap.seconds * 1000 });
  return true;
}

function quake(critter, now) {
  const cfg = critter.def.slam, owner = players.get(critter.owner);
  broadcast({ t: 'slam', p: critter.p.map(r4), r: cfg.radius, k: critter.ti });
  if (owner) return blast(critter.p, cfg.radius, cfg.damage, owner, now, 0, critter, JUMP_DODGE);
  const source = foeOf(critter);
  for (const pl of players.values()) {
    if (pl.dead || pl.y >= JUMP_DODGE || dist(pl.p, critter.p) > cfg.radius + pl.radius) continue;
    if (!hurtPlayer(pl, cfg.damage * critter.harm, source, now)) continue;
    const away = tangent(critter.p, pl.p);
    if (away) shove(pl, advance(pl.p, away, 1 / R), cfg.knock);
  }
}

export function refillCritters(dt) {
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

export function tickCritters(now, dt) {
  for (const critter of critters.values()) {
    trackMotion(critter, dt);
    critterTick(critter, now, dt);
  }
}
