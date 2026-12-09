import { EVENTS, R, xpNeed, PLACES, PLACE_SCALE, EVOLVE_LEVELS, LEVEL_CAP, REIGN, SHOT_KIND, ASCEND, JUMP_DODGE, BASE_STATS, CRITTERS, POPULATION } from '../shared/world.js';
import { SETTINGS, CLI } from './config.js';
import { state, players, falling, critters, reign, shots, clock } from './state.js';
import { tangent, advance, dist, pickOne, spawnPoints, randomLand, scatter, unit, r4, nodes, between, r2, lm, PLAIN_NODES, randomTangent, rotate, carry, flip, gapTo, world } from './planet.js';
import {
  hurtPlayer, regrowAt, addZone, runSpeed, marked, isDiving, humanCount, canAscend, untouchable,
  respawn, unDive, relocate,
} from '../server.js';
import { broadcast, rockView, shotView, send, broadcastRoster } from './net.js';
import { scoreOf, gainXp, setProgress, refreshStats } from './progression.js';
import { blast, launch, FIRE_SLACK_MS, addShot, endShot, reachOf } from './shots.js';
import { spawnCritter, removeCritter, onLand, hurtCritter, newWalker, walk, WORLD_CRITTERS, spared } from './critters.js';

const WARDEN_GAP = 3.5;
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
const TIMED = new Set(['gravity', 'eclipse', 'bounty', 'hill', 'flood', 'rush', 'quake', 'shuffle', 'fog', 'potato', 'blackhole', 'giant', 'lavagolem']);
const FIREBALL = { id: 0, name: 'a fireball' };
const FIREBALL_BURN_S = 3;
const FISSURE = { id: 0, name: 'a fissure' };
const POD_WARN_MS = 1000;
const HUNT_PACKS = 3;
const MOON = { id: 0, name: 'the Moon' };
const MOON_ROCK_PIERCE = 99;
const METEOR = { id: 0, name: 'a meteor' };
const WRECK = { id: 0, name: 'the ship' };
export const EVENT_CYCLE = SETTINGS ? SETTINGS.eventList : EVENTS.cycle;
const EVENT_GAP = EVENTS.gap / (SETTINGS ? SETTINGS.events : 1);
export const EVENT_FIRST = EVENTS.firstDelay / (SETTINGS ? SETTINGS.events : 1);
export const events = { wait: EVENT_FIRST, order: [...EVENT_CYCLE], index: 0, active: null, swarmUntil: 0 };
let nextMeteorId = 1;

export const holeStrength = () => Math.max(0, Math.min(1, (EVENTS.blackhole.duration - state.timed.left) / EVENTS.blackhole.grow, state.timed.left / EVENTS.blackhole.grow));

export function holePull(p, speed, dt) {
  const toward = tangent(p, state.timed.p);
  if (!toward) return p;
  return advance(p, toward, Math.min(dist(p, state.timed.p), speed * EVENTS.blackhole.pull * holeStrength() * dt) / R);
}

const randomHuman = () => pickOne([...players.values()].filter((pl) => pl.conn || CLI));

function leader() {
  let best = null, most = 0;
  for (const pl of players.values()) {
    const score = scoreOf(pl);
    if (!pl.dead && score > most) [best, most] = [pl, score];
  }
  return best;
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
  const m = EVENTS.meteor, spit = PLACES.volcano.spit, quake = EVENTS.quake;
  if (kind === 'big') return { r: m.finaleRadius, damage: m.finaleDamage, smash: true, burn: FINALE_BURN_RADIUS, seconds: m.burn, source: METEOR };
  if (kind === 'lava') return { r: EVENTS.lavagolem.bomb.radius, damage: EVENTS.lavagolem.bomb.damage, smash: false, burn: EVENTS.lavagolem.bomb.radius, seconds: EVENTS.lavagolem.bomb.burn, source: LAVA_GOLEM, fire: { source: LAVA_GOLEM } };
  if (kind === 'fire') return { r: spit.radius, damage: spit.damage, smash: false, burn: spit.radius, seconds: FIREBALL_BURN_S, source: FIREBALL };
  if (kind === 'crack') return { r: quake.burst, damage: quake.damage, smash: false, burn: quake.width, seconds: quake.burn, source: FISSURE, jumpable: true, dps: quake.burnDps };
  return { r: m.radius, damage: m.damage, smash: true, burn: m.radius, seconds: m.burn, source: METEOR };
}

function dropRock(p, warn, kind, now, extra) {
  const rock = { id: nextMeteorId++, p: unit(p.map(r4)), at: now + warn * 1000, kind, r: rockSpec(kind).r, ...extra };
  falling.push(rock);
  broadcast({ t: 'met', ...rockView(rock) });
}

function meteorImpact(rock, now) {
  const spec = rockSpec(rock.kind);
  for (const pl of players.values()) {
    if (!pl.dead && !(spec.jumpable && pl.y >= JUMP_DODGE) && gapTo(pl.p, rock) <= spec.r) hurtPlayer(pl, spec.damage, spec.source, now);
  }
  for (const node of nodes) {
    if (!spec.smash || node.hp <= 0 || dist(node.p, rock.p) > spec.r) continue;
    node.hp = 0;
    node.lucky = false;
    node.respawnAt = regrowAt(node, now);
    broadcast({ t: 'n', id: node.id, hp: 0, by: 0 });
  }
  addZone(rock.p, spec.burn, now, spec.seconds, rock.q ? { q: rock.q, dps: spec.dps, source: spec.source } : spec.fire);
}

function landRocks(now) {
  for (const rock of falling.filter((entry) => now >= entry.at)) {
    falling.splice(falling.indexOf(rock), 1);
    meteorImpact(rock, now);
  }
}

function startMeteor() {
  state.meteor = { left: EVENTS.meteor.duration, nextIn: 0, finale: false };
  broadcast({ t: 'ev', k: 'meteor', dur: EVENTS.meteor.duration });
}

function runMeteor(now, dt) {
  const cfg = EVENTS.meteor;
  state.meteor.left -= dt;
  state.meteor.nextIn -= dt;
  if (state.meteor.left > 0 && state.meteor.nextIn <= 0) {
    state.meteor.nextIn += cfg.every;
    dropRock(meteorTarget(), cfg.warn, 'shower', now);
  }
  if (state.meteor.left <= 0 && !state.meteor.finale) {
    state.meteor.finale = true;
    dropRock(crowdSpot(), cfg.finaleWarn, 'big', now);
  }
  if (!state.meteor.finale || falling.some((rock) => rock.kind === 'shower' || rock.kind === 'big')) return true;
  state.meteor = null;
  return false;
}

function startGold() {
  const near = randomHuman().p, p = spawnPointNear(near, between(GOLD_RING));
  state.goldenId = spawnCritter('golden', p, { life: EVENTS.gold.life, temp: true }).id;
  broadcast({ t: 'ev', k: 'gold', p: p.map(r4) });
}

const runGold = () => critters.has(state.goldenId);

function startTimed(k, target, extra) {
  state.timed = { k, name: target ? target.name : undefined, target: target ? target.id : 0, left: EVENTS[k].duration, tickIn: 0, ...extra };
  broadcast({ t: 'ev', k, id: state.timed.target, name: state.timed.name, dur: state.timed.left, ...extra });
}

function tickHill(now, dt) {
  state.timed.tickIn -= dt;
  if (state.timed.tickIn > 0) return;
  const cfg = EVENTS.hill;
  state.timed.tickIn += cfg.every;
  for (const pl of players.values()) {
    if (!pl.dead && dist(pl.p, state.timed.p) <= cfg.radius * PLACE_SCALE) gainXp(pl, Math.max(cfg.xp, cfg.share * xpNeed(pl.level)), 'hill');
  }
}

function tickFlood() {
  const cfg = EVENTS.flood, elapsed = cfg.duration - state.timed.left;
  state.sea = r2(cfg.rise * Math.max(0, Math.min(1, elapsed / cfg.swell, state.timed.left / cfg.swell)));
}

let spitIn = PLACES.volcano.spit.every;
export function spitLava(now, dt) {
  spitIn -= dt;
  if (spitIn > 0) return;
  const cfg = PLACES.volcano.spit;
  spitIn = cfg.every;
  const near = [...players.values()].filter((pl) => !pl.dead && !pl.piloting && dist(pl.p, lm.volcano) < PLACES.volcano.crater * PLACE_SCALE);
  if (near.length) dropRock(scatter(pickOne(near).p, cfg.near), cfg.warn, 'fire', now);
}

// A crack from `from` that zigzags to `to`, runs on past it and stops.
function crackPath(from, to) {
  const cfg = EVENTS.quake, pts = [from];
  let p = from, heading = tangent(from, to), side = Math.random() < 0.5 ? 1 : -1, run = 0, past = Infinity;
  while (run < cfg.reach && past > 0) {
    if (past === Infinity && dist(p, to) < cfg.step) past = cfg.past;
    if (past === Infinity) heading = tangent(p, to) ?? heading;
    const len = cfg.step * (0.7 + 0.6 * Math.random()), next = advance(p, rotate(p, heading, side * cfg.zig * (0.5 + Math.random())), len / R);
    heading = tangent(next, heading) ?? heading;
    side = -side;
    pts.push(next);
    p = next;
    run += len;
    if (past !== Infinity) past -= len;
  }
  return pts;
}

// Each crack reaches for the player farthest from every crack so far, from the crater rim or the nearest point of an earlier crack.
function openCrack(alive, now) {
  const cfg = EVENTS.quake, { forks } = state.timed;
  const near = (p) => forks.reduce((best, fork) => (dist(p, fork) < dist(p, best) ? fork : best), advance(lm.volcano, tangent(lm.volcano, p) ?? randomTangent(lm.volcano), (PLACES.volcano.crater * PLACE_SCALE) / R));
  const target = alive.reduce((best, pl) => (dist(pl.p, near(pl.p)) > dist(best.p, near(best.p)) ? pl : best));
  const pts = crackPath(near(target.p), target.p);
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], open = now + (run / cfg.speed) * 1000;
    run += dist(a, b);
    if (onLand(a) || onLand(b)) dropRock(a, run / cfg.speed + cfg.warn, 'crack', now, { q: unit(b.map(r4)), open: Math.round(open) });
  }
  forks.push(...pts);
}

function tickQuake(now, dt) {
  const cfg = EVENTS.quake;
  state.timed.tickIn -= dt;
  if (state.timed.tickIn > 0 || state.timed.left <= cfg.stop) return;
  const alive = [...players.values()].filter((pl) => !pl.dead && !pl.piloting);
  state.timed.tickIn += cfg.every / Math.max(1, alive.length);
  if (alive.length) openCrack(alive, now);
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

const TIMED_TICK = { hill: tickHill, flood: tickFlood, quake: tickQuake, shuffle: tickShuffle, lavagolem: tickLava };
export const timedIs = (k) => state.timed !== null && state.timed.k === k;
const TIMED_END = { flood: () => { state.sea = 0; }, potato: endPotato, giant: endGiant, lavagolem: endLava };

function runTimed(now, dt) {
  state.timed.left -= dt;
  if (Object.hasOwn(TIMED_TICK, state.timed.k)) TIMED_TICK[state.timed.k](now, dt);
  if (state.timed.left > 0) return true;
  if (Object.hasOwn(TIMED_END, state.timed.k)) TIMED_END[state.timed.k]();
  broadcast({ t: 'ev', k: 'end', what: state.timed.k });
  state.timed = null;
  return false;
}

function swarmPack(pl) {
  const { power, mix } = EVENTS.swarm;
  const kinds = Object.entries(mix).filter(([type]) => type !== 'golem' || pl.level >= EVOLVE_LEVELS[0]);
  const weight = kinds.reduce((sum, [, [share]]) => sum + share, 0), pack = [];
  for (let left = power * (pl.level / LEVEL_CAP) * Math.sqrt(pl.maxHp / BASE_STATS.maxHp); left > 0;) {
    let roll = Math.random() * weight, i = 0;
    while (roll >= kinds[i][1][0] && i < kinds.length - 1) roll -= kinds[i++][1][0];
    pack.push(kinds[i][0]);
    left -= kinds[i][1][1];
  }
  return pack;
}

function startSwarm() {
  const { near, rage, fury: harm, life } = EVENTS.swarm;
  const hunted = [...players.values()].filter((pl) => !pl.dead && !pl.piloting), packs = hunted.map(swarmPack);
  const share = Math.min(1, WORLD_CRITTERS / packs.reduce((n, pack) => n + pack.length, 0));
  hunted.forEach((pl, i) => {
    const clump = spawnPointNear(pl.p, near[1]);
    for (const type of packs[i].slice(0, Math.max(1, Math.round(packs[i].length * share)))) {
      const p = advance(pl.p, randomTangent(pl.p), between(near) / R);
      spawnCritter(type, onLand(p) ? p : clump.slice(), { temp: true, frenzy: true, prey: pl.id, rage, harm, life });
    }
  });
  events.swarmUntil = clock.now() + rage * 1000;
  broadcast({ t: 'ev', k: 'swarm', dur: rage });
}

export function endReign() {
  const old = players.get(reign.id);
  for (const critter of critters.values()) if (critter.hunt) removeCritter(critter, 0);
  if (state.boss) state.boss.hunt = 0;
  Object.assign(reign, { id: 0, into: 0, stage: 0, pods: [], woke: false });
  if (old) setProgress(old);
  state.rosterDirty = true;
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

export function tickReign(now, dt) {
  const top = leader();
  if ((top ? top.id : 0) !== reign.id) {
    if (reign.id) endReign();
    if (top) Object.assign(reign, { id: top.id, huntIn: REIGN.hunters.every, barrageIn: REIGN.barrage.every, podIn: REIGN.pods.every });
  }
  if (state.moonFreeAt && now >= state.moonFreeAt) {
    state.moonFreeAt = 0;
    if (top) top.meDirty = true;
  }
  if (!top) return;
  const stage = Math.min(state.moonFreeAt ? REIGN.stages - 1 : REIGN.stages, reign.stage + (reign.into >= REIGN.steps[reign.stage] ? 1 : 0));
  if (stage !== reign.stage) {
    reign.into = stage > reign.stage ? 0 : REIGN.steps[stage];
    reign.stage = stage;
    setProgress(top);
    state.rosterDirty = true;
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
  if (!state.boss && !reign.woke) startMoon();
  reign.woke = true;
  if (state.boss && !state.boss.pilot) state.boss.hunt = top.id;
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

export function startShip(p = farthestSpawnPoint()) {
  const post = advance(p, randomTangent(p), WARDEN_GAP / R);
  state.ship = {
    state: 1, p, pilot: 0, left: EVENTS.ship.wait, fuel: 0, rayLeft: 0, rayIn: 0,
    warden: spawnCritter('warden', onLand(post) ? post : p.slice(), { temp: true, anchor: p }),
  };
  broadcast({ t: 'ev', k: 'ship', p: p.map(r4) });
}

function boardShip(now) {
  for (const pl of players.values()) {
    if (pl.dead || pl.piloting || marked(pl) || isDiving(pl, now) || dist(pl.p, state.ship.p) > EVENTS.ship.board) continue;
    state.ship.state = 3;
    state.ship.pilot = pl.id;
    state.ship.fuel = EVENTS.ship.fuel;
    pl.piloting = 'ship';
    pl.air = null;
    pl.y = 0;
    pl.fireAt = 0;
    pl.actAt = 0;
    broadcast({ t: 'ev', k: 'shipfly', name: pl.name, dur: EVENTS.ship.fuel });
    return;
  }
}

function crashShip(pilot, now) {
  const cfg = EVENTS.ship, source = pilot ?? WRECK;
  broadcast({ t: 'ev', k: 'shipcrash', p: state.ship.p.map(r4) });
  if (pilot) {
    pilot.piloting = false;
    pilot.fireAt = 0;
  }
  for (const pl of players.values()) {
    if (pl === pilot || pl.dead || dist(pl.p, state.ship.p) > cfg.crashRadius) continue;
    hurtPlayer(pl, cfg.crashDamage, source, now);
  }
  if (pilot) {
    for (const critter of critters.values()) {
      if (critter.owner !== pilot.id && dist(critter.p, state.ship.p) <= cfg.crashRadius) hurtCritter(critter, cfg.crashDamage, pilot);
    }
  }
  addZone(state.ship.p, cfg.crashRadius, now, EVENTS.meteor.burn);
  state.ship = null;
}

function burnRay(pilot, now, dt) {
  const cfg = EVENTS.ship.ray;
  state.ship.rayLeft -= dt;
  state.ship.rayIn -= dt;
  if (state.ship.rayIn > 0) return;
  state.ship.rayIn += cfg.every;
  blast(state.ship.p, cfg.radius, cfg.dps * cfg.every, pilot, now, 0);
}

function runShip(now, dt) {
  if (state.ship.state === 3) {
    const pilot = players.get(state.ship.pilot);
    if (pilot) state.ship.p = pilot.p;
    state.ship.fuel -= dt;
    if (pilot && state.ship.rayLeft > 0) burnRay(pilot, now, dt);
    if (pilot && state.ship.fuel > 0) return true;
    crashShip(pilot, now);
    return false;
  }
  state.ship.left -= dt;
  if (state.ship.state === 1 && !critters.has(state.ship.warden.id)) state.ship.state = 2;
  if (state.ship.state === 2) boardShip(now);
  if (state.ship.state === 3 || state.ship.left > 0) return true;
  if (critters.has(state.ship.warden.id)) removeCritter(state.ship.warden, 0);
  state.ship = null;
  broadcast({ t: 'ev', k: 'shipgone' });
  return false;
}

function startMoon() {
  const cfg = EVENTS.moon, p = farthestSpawnPoint();
  const maxHp = cfg.hp + cfg.hpPerPlayer * players.size;
  state.boss = {
    state: 1, p, dir: randomTangent(p), hp: maxHp, maxHp, left: cfg.descend, pilot: 0, hunt: 0,
    ringIn: cfg.ringEvery, rockIn: cfg.rockEvery, stormIn: cfg.storm.every, hits: new Map(), walker: newWalker(),
  };
  broadcast({ t: 'ev', k: 'moon' });
}

function bossRing(owner, count, now) {
  const cfg = EVENTS.moon;
  const spec = {
    owner: owner.id, source: owner === MOON ? MOON : null, sp: cfg.shotSpeed, rg: cfg.shotRange, r: cfg.shotRadius, t0: now,
    kind: SHOT_KIND.boss, flags: 0, damage: cfg.shotDamage, pierce: 0, splash: 0,
  };
  const first = randomTangent(state.boss.p), made = [];
  for (let i = 0; i < count; i++) {
    made.push(launch(state.boss.p, rotate(state.boss.p, first, (i * 2 * Math.PI) / count), cfg.radius, spec));
  }
  broadcast({ t: 'sh', s: made.map(shotView) });
}

function bossBlobs() {
  for (let i = 0; i < BOSS_BLOBS; i++) {
    const p = advance(state.boss.p, randomTangent(state.boss.p), (EVENTS.moon.radius + BOSS_BLOB_GAP) / R);
    if (onLand(p)) spawnCritter('blob', p, { temp: true, life: BOSS_BLOB_LIFE });
  }
}

function throwRock(owner, aim, now) {
  const cfg = ASCEND.rocks;
  const rock = addShot({
    owner: owner.id, source: owner === MOON ? MOON : null, p0: state.boss.p, d: aim, sp: cfg.speed, rg: cfg.range,
    r: cfg.radius, t0: now, kind: SHOT_KIND.moon, flags: 0, damage: cfg.damage, pierce: MOON_ROCK_PIERCE, splash: 0,
  });
  broadcast({ t: 'sh', s: [shotView(rock)] });
}

// Rocks fall on everyone within reach of the Moon: on their feet, then where they are running, then close by.
function rockStorm(cfg, spare, now) {
  const warn = EVENTS.meteor.warn;
  for (const prey of players.values()) {
    if (prey === spare || prey.dead || dist(prey.p, state.boss.p) > cfg.reach) continue;
    dropRock(prey.p, warn, 'shower', now);
    if (cfg.rocks > 1) dropRock(prey.p.map((v, i) => v + prey.vel[i] * warn), warn, 'shower', now);
    if (cfg.rocks > 2) dropRock(scatter(prey.p, cfg.near), warn, 'shower', now);
  }
  bossBlobs();
}

function nearestPrey(from, reach, now) {
  let best = null, bestGap = reach;
  for (const pl of players.values()) {
    if (pl.dead || untouchable(pl, now)) continue;
    const gap = dist(from, pl.p);
    if (gap < bestGap) [best, bestGap] = [pl, gap];
  }
  return best;
}

function bossRock(now) {
  const prey = nearestPrey(state.boss.p, ASCEND.rocks.range, now);
  if (!prey) return;
  const lead = dist(state.boss.p, prey.p) / ASCEND.rocks.speed;
  const aim = tangent(state.boss.p, unit(prey.p.map((v, i) => v + prey.vel[i] * lead)) ?? prey.p);
  if (aim) throwRock(MOON, aim, now);
}

function driveBoss(now, dt) {
  const cfg = EVENTS.moon, prey = players.get(state.boss.hunt);
  const chase = prey && !prey.dead ? tangent(state.boss.p, prey.p) : null;
  const angle = (cfg.speed * (chase ? 2 : 1) * dt) / R;
  const step = chase ? { pos: advance(state.boss.p, chase, angle), dir: chase } : walk(state.boss.walker, state.boss.p, state.boss.dir, angle, dt, onLand);
  state.boss.walker.detourLeft = 0;
  if (step) {
    state.boss.dir = carry(state.boss.p, step.dir, angle);
    state.boss.p = step.pos;
  } else {
    state.boss.dir = flip(state.boss.dir);
  }
  if ((state.boss.ringIn -= dt) <= 0) {
    state.boss.ringIn += cfg.ringEvery;
    bossRing(MOON, cfg.ringShots, now);
  }
  if ((state.boss.rockIn -= dt) <= 0) {
    state.boss.rockIn += cfg.rockEvery;
    bossRock(now);
  }
  if ((state.boss.stormIn -= dt) <= 0) {
    state.boss.stormIn += cfg.storm.every;
    rockStorm(cfg.storm, null, now);
  }
}

export function moonRocks(pl, aim, now) {
  if (now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / ASCEND.rocks.rate;
  throwRock(pl, aim, now);
}

export function moonStorm(pl, now) {
  if (now < pl.actAt) return;
  pl.actAt = now + ASCEND.storm.every * 1000;
  rockStorm(ASCEND.storm, pl, now);
  if (pl.conn) send(pl.conn, { t: 'act', cd: ASCEND.storm.every });
}

export function ascend(pl, now) {
  if (canAscend(pl)) becomeMoon(pl, now);
}

export function becomeMoon(pl, now) {
  const maxHp = ASCEND.hp + ASCEND.hpPerPlayer * (players.size - 1);
  state.boss = {
    state: 2, p: pl.p, dir: pl.f, hp: maxHp, maxHp, left: ASCEND.duration, pilot: pl.id, name: pl.name, hunt: 0,
    ringAt: now + ASCEND.ringEvery * 1000, hits: new Map(), walker: newWalker(),
  };
  Object.assign(pl, { piloting: 'moon', air: null, y: 0, fireAt: 0, actAt: 0, meDirty: true });
  broadcast({ t: 'ev', k: 'ascend', name: pl.name, dur: ASCEND.duration });
}

function descend(now, survived) {
  const { hits, maxHp, name } = state.boss, pilot = players.get(state.boss.pilot);
  state.boss = null;
  state.moonFreeAt = now + ASCEND.cooldown * 1000;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  broadcast({ t: 'ev', k: 'descend', name, byName: top ? top.pl.name : null, survived: survived ? 1 : undefined });
  for (const { pl, dealt } of present) gainXp(pl, (ASCEND.xp * dealt) / maxHp, 'boss');
  if (!pilot) return;
  Object.assign(pilot, {
    piloting: false, level: 1, xp: 0, cls: 'sprout', cards: [], offer: null, pending: [], evo: null,
    stars: Math.min(ASCEND.maxStars, pilot.stars + (survived ? ASCEND.surviveStars : 1)),
  });
  refreshStats(pilot);
  setProgress(pilot);
  respawn(pilot, now);
  broadcastRoster();
}

function flyMoon(now, dt) {
  const pilot = players.get(state.boss.pilot);
  state.boss.left -= dt;
  if (pilot) state.boss.p = pilot.p;
  if (pilot && now >= state.boss.ringAt) {
    state.boss.ringAt = now + ASCEND.ringEvery * 1000;
    bossRing(pilot, ASCEND.ringShots, now);
  }
  if (!pilot || state.boss.left <= 0) descend(now, Boolean(pilot));
}

function runMoon(now, dt) {
  if (!state.boss) return false;
  if (state.boss.pilot) return flyMoon(now, dt);
  state.boss.left -= dt;
  if (state.boss.state === 2) driveBoss(now, dt);
  if (state.boss.left > 0) return true;
  if (state.boss.state < 3) {
    state.boss.left = state.boss.state === 1 ? EVENTS.moon.duration : EVENTS.moon.descend;
    state.boss.state++;
    return true;
  }
  state.boss = null;
  broadcast({ t: 'ev', k: 'moongone' });
  return false;
}

export function hurtBoss(damage, owner, now) {
  const dealt = Math.min(state.boss.hp, damage);
  state.boss.hp -= dealt;
  state.boss.hits.set(owner.id, (state.boss.hits.get(owner.id) || 0) + dealt);
  if (state.boss.hp > 0) return dealt;
  if (state.boss.pilot) descend(now);
  else slayBoss(now);
  return dealt;
}

function slayBoss(now) {
  const { hits, maxHp } = state.boss;
  state.boss = null;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  broadcast({ t: 'ev', k: 'moondead', byName: top ? top.pl.name : null });
  for (const shot of shots.values()) if (shot.owner === 0) endShot(shot, reachOf(shot, now), 0);
  for (const { pl, dealt } of present) gainXp(pl, Math.max(BOSS_XP_FLOOR, (EVENTS.moon.xp * dealt) / maxHp), 'boss');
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
  quake: startQuake,
  eclipse: () => startTimed('eclipse', null),
  bounty: () => startTimed('bounty', leader() ?? randomHuman()),
  shuffle: () => startTimed('shuffle', null, { tickIn: EVENTS.shuffle.delay }),
  fog: () => startTimed('fog', null),
  potato: startPotato,
  blackhole: () => startTimed('blackhole', null, { p: spawnPointNear(crowdSpot(), EVENTS.blackhole.near).map(r4) }),
  giant: startGiant,
  lavagolem: startLava,
};

const LAVA_SHORE = 0.5;
const LAVA_GOLEM = { id: -1, name: CRITTERS.lavagolem.name };

function craterShore() {
  for (const turn of shuffled(Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2))) {
    const out = rotate(lm.volcano, randomTangent(lm.volcano), turn);
    for (let d = 1; d < PLACES.volcano.crater * PLACE_SCALE; d += 0.5) {
      const p = advance(lm.volcano, out, d / R);
      if (onLand(p) && world.lavaGap(...p) > LAVA_SHORE) return p;
    }
  }
  return null;
}

function startLava() {
  const cfg = EVENTS.lavagolem, def = CRITTERS.lavagolem, now = clock.now(), p = craterShore();
  const hp = Math.round((def.hp * players.size) / POPULATION);
  const golem = spawnCritter('lavagolem', p, { temp: true, hp, f: tangent(lm.volcano, p), wakeAt: now + cfg.climb * 1000, hits: new Map() });
  startTimed('lavagolem', golem, { hp, wake: golem.wakeAt });
  Object.assign(state.timed, { stepFrom: p, side: 1, throwIn: EVENTS.lavagolem.bomb.every });
}

function hurlLava(golem, now) {
  const { bomb } = EVENTS.lavagolem;
  const prey = [...players.values()].filter((pl) => !pl.dead && !untouchable(pl, now) && !spared(golem, pl) && dist(pl.p, golem.p) >= bomb.near && dist(pl.p, golem.p) < bomb.far);
  if (!prey.length) return;
  for (let i = 0; i < bomb.count; i++) {
    const pl = pickOne(prey);
    dropRock(scatter(unit(pl.p.map((v, k) => v + (pl.vel[k] * bomb.warn) / 2)), bomb.spread), bomb.warn, 'lava', now, { from: golem.p });
  }
}

function tickLava(now, dt) {
  const cfg = EVENTS.lavagolem, golem = critters.get(state.timed.target);
  if (!golem) {
    state.timed.left = 0;
    return;
  }
  if (now < golem.wakeAt) return;
  state.timed.throwIn -= dt;
  if (state.timed.throwIn <= 0 && !golem.smash) {
    state.timed.throwIn = cfg.bomb.every;
    hurlLava(golem, now);
  }
  if (golem.smash?.to) {
    state.timed.stepFrom = golem.smash.to;
    return;
  }
  if (dist(golem.p, state.timed.stepFrom) < cfg.stride) return;
  const line = tangent(state.timed.stepFrom, golem.p);
  state.timed.stepFrom = golem.p;
  state.timed.side = -state.timed.side;
  const print = line ? advance(golem.p, rotate(golem.p, line, (state.timed.side * Math.PI) / 2), (golem.def.radius * 0.45) / R) : golem.p;
  addZone(print, cfg.print, now, cfg.burn, { source: LAVA_GOLEM });
}

function endLava() {
  const golem = critters.get(state.timed.target);
  if (!golem) return;
  removeCritter(golem, 0);
  broadcast({ t: 'ev', k: 'lavagone', p: golem.p.map(r4) });
}

export function slayLava(golem) {
  const { hits } = golem, { hp } = state.timed;
  const present = [...hits].map(([id, dealt]) => ({ pl: players.get(id), dealt })).filter((entry) => entry.pl);
  const top = present.reduce((best, entry) => (best && best.dealt >= entry.dealt ? best : entry), null);
  state.timed.left = 0;
  broadcast({ t: 'ev', k: 'lavadown', p: golem.p.map(r4), byName: top ? top.pl.name : null });
  for (const { pl, dealt } of present) gainXp(pl, Math.max(BOSS_XP_FLOOR, (golem.def.xp * dealt) / hp), 'boss');
}

function startQuake() {
  startTimed('quake', null, { tickIn: EVENTS.quake.delay });
  state.timed.forks = [];
}

function startGiant() {
  const alive = [...players.values()].filter((pl) => !pl.dead && !pl.piloting);
  if (!alive.length) return startTimed('giant', null);
  const giant = pickOne(alive);
  startTimed('giant', giant);
  state.timed.hits = new Map();
  refreshStats(giant);
  setProgress(giant);
  broadcastRoster();
}

export function fellGiant(giant, source) {
  const top = [...state.timed.hits].reduce((best, entry) => (best && best[1] >= entry[1] ? best : entry), null);
  const most = top && players.get(top[0]);
  Object.assign(state.timed, { target: 0, left: 0 });
  broadcast({ t: 'ev', k: 'giantdown', name: giant.name, byName: source.name, topName: most ? most.name : null });
  for (const pl of new Set([players.get(source.id), most])) if (pl && pl !== giant) gainXp(pl, EVENTS.giant.xp, 'boss');
}

function endGiant() {
  const giant = players.get(state.timed.target);
  if (!giant) return;
  const share = giant.hp / giant.maxHp;
  state.timed.target = 0;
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

export function passPotato(from, to, now) {
  if (!timedIs('potato') || state.timed.target !== from.id || to.dead || to.piloting || now < state.timed.passAt) return;
  Object.assign(state.timed, { target: to.id, name: to.name, passAt: now + EVENTS.potato.pass * 1000 });
  from.meDirty = to.meDirty = true;
  broadcast({ t: 'potato', id: to.id, name: to.name, from: from.id });
}

function endPotato() {
  const holder = players.get(state.timed.target), now = clock.now();
  broadcast({ t: 'potato', id: 0 });
  if (!holder || holder.dead) return;
  const cfg = EVENTS.potato, potato = { id: -2, name: 'the hot potato' };
  broadcast({ t: 'pop', p: holder.p.map(r4), r: cfg.near, big: 1 });
  for (const pl of players.values()) {
    if (pl === holder || pl.dead || dist(pl.p, holder.p) > cfg.near) continue;
    hurtPlayer(pl, cfg.blast, potato, now);
  }
  state.timed.target = 0;
  holder.protectedUntil = 0;
  holder.standSpent = true;
  unDive(holder, now);
  hurtPlayer(holder, holder.maxHp * 10, potato, now);
}

function tickShuffle(now, dt) {
  if (state.timed.tickIn <= 0) return;
  state.timed.tickIn -= dt;
  if (state.timed.tickIn > 0) return;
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
const EVENT_RUN = { meteor: runMeteor, gold: runGold, swarm: () => false };
const SIDE_EVENTS = { ship: () => state.ship !== null, moon: () => state.boss !== null };

export function shuffled(list) {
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

export function tickEvents(now, dt) {
  landRocks(now);
  if (state.ship) runShip(now, dt);
  if (state.boss) runMoon(now, dt);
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
