import {
  R, TICK_MS, JUMP_DODGE, PLAYER_RADIUS, EVOLVE_LEVELS, PROTECT_MS, RESPAWN_MS,
  DEATH_LEVEL_KEEP, UNDERDOG, REIGN, ASCEND, STOMP_RADIUS, STOMP_FALLOFF, STOMP_HOP, SWIM, SPAWN_CLEARANCE, LUCKY, maxHpAt, bounty, sizeOf, paceAt, overgrowth,
  ABILITY, PLACES, PLACE_SCALE, EVENTS, SHOT_KIND, CLASSES, evolutionsOf,
  classForLevel, deriveStats, lineage, MEND, MAX_ELEVATION, PLAYER_HEIGHT, JUMP_GRAVITY, GRAVITY, JUMP_COOLDOWN,
  WARP, arc, arcY, arcV, arcLeft, diveY, noSlows, diveScale,
} from './shared/world.js';
import { CLI, ROOM } from './server/config.js';
import { clock, critters, players, reign, state, bump, tally, shots, zones, conns, arena } from './server/state.js';
import {
  lm, spawnPoints, dist, unit, tangent, advance, cellOf, r4, heightAt, pickOne, nodes, PLAIN_NODES, rollLucky,
  world, gapTo,
} from './server/planet.js';
import { broadcast, send, broadcastRoster, shotView, zoneView, snapshot, flushMe, upkeep, startRoom, startServer, logHealth } from './server/net.js';
import { refreshStats, scoreOf, gainXp, setProgress, refreshEvo, openOffer } from './server/progression.js';
import { slowed, shipPace, nodeGrid, fire, MAX_SHOTS, launch, SHOT_LEAD, shipRay, SHELL_CEILING, smoulder, ignite, sweepShots } from './server/shots.js';
import {
  removeCritter, hurtCritter, spawnCritter, refillCritters, tickCritters, populateCritters,
} from './server/critters.js';
import {
  timedIs, holeStrength, becomeMoon, startShip, events, passPotato, endReign, fellGiant, moonStorm, hurtBoss, tickReign, tickEvents, spitLava,
} from './server/events.js';
import { rebalanceBots, fairGame, botClose, botTick, botSense } from './server/bots.js';

const TEST_CLASS = process.env.TEST_CLASS;

const SNAPSHOT_TICKS = Math.round(100 / TICK_MS);
const HAZARD_TICKS = Math.round(500 / TICK_MS);

const MOVE_SLACK = 1.1;
const MOVE_BURST_S = 0.35;
const MOVE_BURST_MIN = 3;
const WALK_STEP = 0.25;
const WALK_REACH = 0.2;
const SNAP_MS = 500;
const GRAPPLE_SLACK = 1.5;
const DIVE_Y = -0.5;
const INTENT_SLACK_MS = 200;
const LAND_SLACK_S = 0.25;
const ASSIST_MS = 15000;
const STOMP_GAP_MS = 1000;
const HOLE_REACH = 3;
const HOLE_EXIT = 2.5;
const LAVA_CEILING = 0.8;
const HAZARD_S = HAZARD_TICKS * TICK_MS / 1000;

const STOMP_GUARD = 0.5;

const RUSH_REGROW_MS = 4000;
const LAVA = { id: 0, name: 'the lava' };
const FIRE = { id: 0, name: 'the fire' };
const HOLE = { id: 0, name: 'the black hole' };

const DEV_SHIP_GAP = 12;
const FIRING_MS = 300;
export const REWARD = { xp: 1, xpCap: 3, dealt: 1, taken: 0.5, ko: 3, bully: 0.5, death: 1.5, deathLevel: 0.25, stall: 5 };

export const fuses = new Set();

const mending = new Set();
export let devBots = Infinity;
export const geyserRest = lm.geysers.map(() => 0);
let nextPlayerId = 1;
let nextZoneId = 1;
let lastTick = clock.now();
let tickCount = 0;

export function onGeyser(pl, i, now) {
  if (!Number.isInteger(i) || i < 0 || i >= lm.geysers.length) return;
  if (pl.dead || pl.piloting || pl.zip || now < geyserRest[i] || dist(pl.p, lm.geysers[i]) > PLACES.geyser.radius + 2 || (pl.air && arcLeft(pl.air, now) > LAND_SLACK_S)) return tellAir(pl, now);
  geyserRest[i] = now + PLACES.geyser.rest * 1000;
  broadcast({ t: 'geyser', i, until: geyserRest[i], by: pl.id });
  if (pl.diveUntil) surface(pl, now, false);
  fly(pl, PLACES.geyser.launch, GRAVITY, now);
}

// d is [position, facing, intents, moving]. Intents are 1 jump, 2 dive, 4 slam, each sent once when the client starts it, plus 8 while the glide key is held.
export function onMove(pl, d, now) {
  if (pl.dead || !Array.isArray(d) || d.length !== 8 || !d.every((v) => Number.isFinite(v)) || !Number.isInteger(d[6]) || d[6] < 0 || d[6] > 15) return;
  const p = unit([d[0], d[1], d[2]]);
  const f = p && tangent(p, [d[3], d[4], d[5]]);
  if (!f) return;
  const was = pl.p;
  if (pl.zip || stepTo(pl, p, now)) {
    pl.f = tangent(pl.p, f) ?? pl.f;
    pl.mv = d[7] === 0 ? 0 : 1;
  }
  pl.glideHeld = (d[6] & 8) === 8;
  fall(pl, now);
  if (d[6] & 1) hop(pl, was, now);
  if (d[6] & 4) slam(pl, now);
  if (d[6] & 2) dive(pl, was, now);
}

const adrenal = (pl) => pl.stats.adrenaline > 0 && pl.hp < ABILITY.adrenaline.below * pl.maxHp;
export const firingPace = (pl, now) => (now - pl.firedAt < FIRING_MS ? 1 - (1 - pl.stats.fireSlow) * (pl.stats.ramp ? pl.heat : 1) : 1);

function paceNow(pl, now) {
  const { stats } = pl;
  const run = stats.moveSpeed * paceAt(pl.level) * slowed(pl, now) * (stats.charge > 0 ? 1 + ABILITY.charge.run : 1) * (adrenal(pl) ? ABILITY.adrenaline.run : 1) * surge(pl);
  const stride = (pl.diveUntil ? SWIM.diveSpeed : !pl.piloting && swimming(pl) ? SWIM.speed : 1) * firingPace(pl, now);
  const pace = pl.piloting === 'moon' ? ASCEND.speed : pl.piloting ? shipPace() : now < pl.dashUntil ? ABILITY.dash.speed : stride;
  return run * (pace + (timedIs('blackhole') && !pl.piloting ? stride * EVENTS.blackhole.pull * holeStrength() : 0));
}

function stepTo(pl, p, now) {
  const rate = paceNow(pl, now) * MOVE_SLACK, cap = Math.max(MOVE_BURST_MIN, rate * MOVE_BURST_S);
  pl.stride = Math.min(Math.max(pl.stride, cap), pl.stride + ((now - pl.strideAt) / 1000) * rate);
  pl.strideAt = now;
  const path = dist(p, pl.p) <= pl.stride ? trace(pl.p, p, pl.stride) : -1;
  if (path < 0) {
    snapBack(pl, now);
    return false;
  }
  pl.stride -= path;
  pl.p = p;
  return true;
}

// Walks from a toward b sliding around solid nodes the way the client does, and returns the length walked, or -1 if b is out of reach within `most`.
function trace(a, b, most) {
  let p = a, len = 0;
  for (let i = Math.ceil((2 * most) / WALK_STEP) + 2; i > 0; i--) {
    const gap = dist(p, b), dir = gap > 1e-6 && tangent(p, [b[0] - p[0], b[1] - p[1], b[2] - p[2]]);
    if (!dir) break;
    const q = slide(advance(p, dir, Math.min(gap, WALK_STEP) / R));
    len += dist(p, q);
    p = q;
    if (len > most) return -1;
  }
  return dist(p, b) <= WALK_REACH ? len : -1;
}

function slide(p) {
  for (const node of nodeGrid[cellOf(p)]) {
    if (node.hp <= 0 || dist(p, node.p) >= node.solid) continue;
    const away = tangent(node.p, p);
    if (away) p = advance(node.p, away, node.solid / R);
  }
  return p;
}

function snapBack(pl, now) {
  if (now < pl.snapAt) return;
  pl.snapAt = now + SNAP_MS;
  send(pl.conn, { t: 'pos', p: pl.p.map(r4) });
}

function tellAir(pl, now) {
  if (!pl.conn) return;
  const flying = pl.air && now >= pl.air.t;
  send(pl.conn, { t: 'air', a: flying ? [r4(pl.y), r4(arcV(pl.air, now)), pl.air.k] : null, pop: flying && pl.popping, dive: pl.diveUntil ? Math.round(pl.diveUntil - now) : 0 });
}

const wetAt = (p) => heightAt(p) < SWIM.depth + state.sea;

export function fly(pl, v, k, at, y = 0) {
  pl.air = arc(y, v, k, at, timedIs('gravity'));
  pl.popping = false;
}

function land(pl, now, at = now) {
  pl.air = null;
  pl.y = 0;
  pl.landAt = at;
  stomp(pl, now);
}

function hop(pl, was, now) {
  const dry = !swimming(pl) || !wetAt(was);
  if (!pl.dead && !pl.piloting && !pl.zip && !pl.diveUntil && !pl.air && dry && now - pl.landAt >= JUMP_COOLDOWN * 1000 - INTENT_SLACK_MS) return fly(pl, pl.stats.jump, JUMP_GRAVITY, now);
  tellAir(pl, now);
}

function slam(pl, now) {
  if (!pl.dead && !pl.piloting && pl.stats.pound > 0 && pl.air && now >= pl.air.t) return fly(pl, -ABILITY.pound.slam, pl.air.k || JUMP_GRAVITY, now, Math.max(0, arcY(pl.air, now)));
  tellAir(pl, now);
}

function dive(pl, was, now) {
  const wet = swimming(pl) || wetAt(was);
  if (!pl.dead && !pl.piloting && !pl.zip && !pl.diveUntil && !pl.air && !hotHands(pl) && wet && now - pl.surfacedAt >= SWIM.diveCooldown * 1000 - INTENT_SLACK_MS) {
    Object.assign(pl, { air: null, diveAt: now, diveUntil: now + SWIM.diveTime * 1000 });
    return;
  }
  tellAir(pl, now);
}

function surface(pl, now, pop) {
  Object.assign(pl, { diveUntil: 0, under: false, surfacedAt: now, y: 0 });
  if (!pop) return;
  fly(pl, SWIM.pop, GRAVITY, now);
  pl.popping = true;
}

export function unDive(pl, now) {
  if (pl.bot) pl.bot.diving = 0;
  if (!pl.under && !pl.diveUntil) return;
  surface(pl, now, false);
  tellAir(pl, now);
}

export function fall(pl, now) {
  if (!pl.air || now < pl.air.t) return;
  const low = timedIs('gravity');
  if (pl.air.g !== pl.air.k * (low ? EVENTS.gravity.scale : 1)) pl.air = arc(arcY(pl.air, now), arcV(pl.air, now), pl.air.k, now, low);
  const gliding = pl.glideHeld && pl.stats.glide > 0 && !pl.piloting;
  if (gliding && pl.air.k !== 0 && arcV(pl.air, now) < -ABILITY.glide.fall) pl.air = arc(arcY(pl.air, now), -ABILITY.glide.fall, 0, now);
  else if (!gliding && pl.air.k === 0) pl.air = arc(arcY(pl.air, now), arcV(pl.air, now), JUMP_GRAVITY, now, low);
  pl.y = Math.max(0, arcY(pl.air, now));
  if (pl.y === 0 && arcV(pl.air, now) <= 0) land(pl, now, now + arcLeft(pl.air, now) * 1000);
}

function bodyTick(pl, now) {
  if (pl.zip) {
    if (!zipStep(pl, now)) return;
    const end = pl.zip.until;
    pl.p = pl.zip.to;
    pl.zip = null;
    return land(pl, now, Math.min(now, end));
  }
  if (pl.diveUntil) {
    if (now < pl.diveUntil && swimming(pl)) {
      pl.y = diveY(now - pl.diveAt, sizeFor(pl));
      pl.under = pl.y < DIVE_Y * diveScale(sizeFor(pl));
      return;
    }
    surface(pl, Math.min(now, pl.diveUntil), true);
  }
  fall(pl, now);
}

export function relocate(pl, p, now) {
  pl.p = p;
  pl.zip = null;
  if (pl.diveUntil) surface(pl, now, false);
  pl.y = 0;
  fly(pl, WARP.hop, GRAVITY, now + WARP.pop * 1000);
}

export function onFire(pl, d, e, c, now, h, n) {
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => Number.isFinite(v)) || !Number.isFinite(e)) return;
  if ((c !== undefined && !Number.isFinite(c)) || (n !== undefined && !Number.isSafeInteger(n))) return;
  pl.fireN = n;
  const aim = tangent(pl.p, d);
  if (aim) fire(pl, aim, Math.min(MAX_ELEVATION, Math.max(0, e)), now, Math.min(1, Math.max(0, c ?? 0)), h === 1);
}

// Test controls, only with MOONLET_DEV=1. `id` picks another player.
export function onDev(sender, msg, now) {
  const pl = msg.id ? players.get(msg.id) : sender;
  if (!pl) return;
  if (msg.k === 'level') {
    Object.assign(pl, { level: msg.n, xp: msg.xp ?? pl.xp, cls: msg.cls ?? pl.cls, cards: msg.cards ?? pl.cards });
    refreshStats(pl);
    setProgress(pl);
    pl.hp = pl.maxHp;
    pl.meDirty = true;
    broadcastRoster();
  } else if (msg.k === 'go') {
    const p = Array.isArray(msg.p) && msg.p.length === 3 && msg.p.every(Number.isFinite) ? unit(msg.p) : null;
    if (!p) return;
    pl.p = p;
    if (pl.conn) send(pl.conn, { t: 'pos', p: pl.p.map(r4) });
  } else if (msg.k === 'moon') {
    becomeMoon(pl, now);
  } else if (msg.k === 'ship') {
    if (state.ship) return;
    startShip(advance(pl.p, pl.f, DEV_SHIP_GAP / R));
    if (msg.board) removeCritter(state.ship.warden, 0);
  } else if (msg.k === 'calm') {
    events.wait = Infinity;
    devBots = msg.bots;
    rebalanceBots();
    broadcastRoster();
  }
}

export function onRespawn(pl, now) {
  if (pl.dead && now >= pl.respawnAt) respawn(pl, now);
}

export const swimming = (pl) => (!pl.air || pl.popping) && wetAt(pl.p);
export const isGiant = (pl) => state.timed !== null && state.timed.k === 'giant' && state.timed.target === pl.id;
export const sizeFor = (pl) => (sizeOf(pl.level) + overgrowth(pl.level, pl.xp)) * (pl.id === reign.id ? 1 + REIGN.giant * reign.stage : 1) * (isGiant(pl) ? EVENTS.giant.scale : 1);
export const hotHands = (pl) => state.timed !== null && state.timed.k === 'potato' && state.timed.target === pl.id;
export const marked = (pl) => state.timed !== null && (state.timed.k === 'giant' || state.timed.k === 'potato') && state.timed.target === pl.id;
export const canAscend = (pl) => !state.moonFreeAt && pl.id === reign.id && reign.stage >= REIGN.stages && !pl.piloting && !pl.dead && !marked(pl) && !(state.boss && state.boss.pilot);
const rushing = () => state.timed !== null && state.timed.k === 'rush';
export const regrowAt = (node, now) => now + (rushing() ? RUSH_REGROW_MS : node.def.respawn * 1000);
export const isDiving = (pl) => pl.under && !pl.dead;
export const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;
export const shielded = (pl, now) => !pl.dead && now < pl.shieldUntil;
export const untouchable = (pl, now) => pl.piloting || isDiving(pl, now) || isProtected(pl, now);
export const inSprings = (pl) => !pl.air && dist(pl.p, lm.springs) <= PLACES.springs.radius * PLACE_SCALE;
export const eclipsed = () => state.timed !== null && state.timed.k === 'eclipse';
export const moonFoe = (id) => state.boss !== null && state.boss.state === 2 && state.boss.pilot !== id;

export function farFromPlayers(points, self) {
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

function spawnGap(p, self, floor = 0) {
  let gap = Infinity;
  for (const critter of critters.values()) {
    if (critter.owner !== self.id && (critter.def.touch > 0 || critter.def.shoot)) gap = Math.min(gap, dist(p, critter.p));
    if (gap < floor) return gap;
  }
  for (const other of players.values()) {
    if (other !== self && !other.dead) gap = Math.min(gap, dist(p, other.p));
    if (gap < floor) return gap;
  }
  return gap;
}

function spawnPointFor(self) {
  const safe = spawnPoints.filter((p) => spawnGap(p, self, SPAWN_CLEARANCE) >= SPAWN_CLEARANCE);
  if (safe.length) return farFromPlayers(safe, self);
  const gaps = spawnPoints.map((p) => spawnGap(p, self));
  return spawnPoints[gaps.indexOf(Math.max(...gaps))].slice();
}

function place(pl, now) {
  pl.p = spawnPointFor(pl);
  pl.was = pl.p;
  pl.f = tangent(pl.p, Math.abs(pl.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  pl.y = 0;
  pl.mv = 0;
  pl.air = null;
  pl.diveUntil = 0;
  pl.under = false;
  pl.landAt = -Infinity;
  pl.hits = [];
  pl.hp = pl.maxHp;
  pl.dead = false;
  pl.dashing = false;
  pl.flow = 0;
  pl.standSpent = false;
  pl.burn = null;
  pl.slows = noSlows();
  pl.shieldUntil = 0;
  pl.zip = null;
  pl.stasisUntil = 0;
  pl.chilled = 0;
  pl.protectedUntil = now + PROTECT_MS;
  pl.heat = 0;
}

export function addPlayer(name, conn, now) {
  const stats = deriveStats('sprout', []);
  const pl = {
    id: nextPlayerId++, name, hue: Math.floor(Math.random() * 360), conn, bot: null,
    cls: 'sprout', evo: null, level: 1, xp: 0, radius: PLAYER_RADIUS, tall: PLAYER_HEIGHT, cards: [], stats,
    maxHp: maxHpAt(stats, 1), hp: maxHpAt(stats, 1), offer: null, pending: [],
    p: null, f: null, y: 0, mv: 0, air: null, landAt: -Infinity, dead: false, protectedUntil: 0, respawnAt: 0, hits: [],
    fireAt: 0, firedAt: 0, heat: 0, volleys: 0, lastHurt: -Infinity, lastStomp: -Infinity, flow: 0, standSpent: false,
    zip: null, stasisUntil: 0, chilled: 0, dashUntil: 0, actAt: 0, warpAt: 0,
    stars: 0, drones: [], burn: null, slows: noSlows(), shieldUntil: 0, dashing: false, vel: [0, 0, 0], was: null, frozen: false, dealt: 0, kos: 0, at10: 0, at20: 0, under: false, diveAt: 0, diveUntil: 0, surfacedAt: -Infinity, popping: false, piloting: false,
    meDirty: false, hpDirty: false, meAt: 0, stride: MOVE_BURST_MIN, strideAt: now, snapAt: 0,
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

export function humanCount() {
  let n = 0;
  for (const pl of players.values()) if (pl.conn) n++;
  return n;
}

export function heal(pl, n) {
  if (pl.dead) return;
  pl.hp = Math.min(pl.maxHp, pl.hp + n);
  pl.hpDirty = true;
  if (pl.standSpent) {
    pl.standSpent = false;
    pl.meDirty = true;
  }
}

export const regenerating = (pl, now) => !pl.dead && pl.hp < pl.maxHp && now - pl.lastHurt >= pl.stats.regenDelay * 1000;

function regenerate(pl, now, dt) {
  if (regenerating(pl, now)) heal(pl, pl.stats.regenRate * pl.maxHp * dt);
  if (pl.hp < pl.maxHp && inSprings(pl)) heal(pl, PLACES.springs.heal * dt);
}

const causeOf = (source) => (players.has(source.id) ? 'a player' : source.name);

function underdog(source, victim) {
  const gap = victim.level - source.level;
  if (!(gap > 0 || gap < 0)) return 1;
  return gap > 0 ? Math.min(UNDERDOG.max, 1 + UNDERDOG.perLevel * gap) : Math.max(UNDERDOG.min, 1 + (UNDERDOG.perLevel / 2) * gap);
}

export function hurtPlayer(pl, damage, source, now, powered) {
  if (pl.dead || untouchable(pl, now)) return 0;
  if (source.stats?.execute && pl.hp < ABILITY.execute.below * pl.maxHp) damage *= 1 + source.stats.execute;
  if (source.stats) passPotato(source, pl, now);
  let dealt = Math.min(pl.hp, damage * pl.stats.fragile * underdog(source, pl) * (1 - Math.min(pl.stats.resist, 0.5)));
  if (dealt >= pl.hp && pl.stats.lastStand > 0 && !pl.standSpent) {
    dealt = Math.max(0, pl.hp - 1);
    pl.standSpent = true;
    pl.meDirty = true;
    pl.protectedUntil = Math.max(pl.protectedUntil, now + ABILITY.lastStand.protect * 1000);
    broadcast({ t: 'stand', id: pl.id });
  }
  pl.hp -= dealt;
  bump(tally.harm, causeOf(source), dealt / pl.maxHp);
  if (dealt > 0) pl.flow = 0;
  if (source.stats && source !== pl) source.dealt += dealt;
  pl.lastHurt = now;
  if (pl.bot) pl.bot.rew -= (REWARD.taken * dealt) / pl.maxHp;
  const hitter = source.id > 0 && source.id !== pl.id ? players.get(source.id) : null;
  if (hitter?.bot) hitter.bot.rew += (REWARD.dealt * fairGame(hitter, pl, now) * dealt) / pl.maxHp;
  while (pl.hits.length && now - pl.hits[0].at > ASSIST_MS) pl.hits.shift();
  pl.hits.push({ by: source.id, n: dealt, at: now });
  if (isGiant(pl) && source.id > 0 && source.id !== pl.id) state.timed.hits.set(source.id, (state.timed.hits.get(source.id) || 0) + dealt);
  broadcast({ t: 'hurt', id: pl.id, by: source.id, hp: Math.ceil(pl.hp), n: Math.round(dealt), c: powered ? 1 : undefined });
  if (pl.hp <= 0) kill(pl, source, now);
  else pl.hpDirty = true;
  return dealt;
}

function kill(victim, source, now) {
  victim.dead = true;
  const fell = victim.level, slayer = source.id !== victim.id ? players.get(source.id) : null;
  if (slayer?.bot) {
    slayer.bot.rew += REWARD.ko * fairGame(slayer, victim, now);
    slayer.bot.kos++;
  }
  bump(tally.deaths, victim.cls);
  bump(tally.causes, causeOf(source));
  if (players.has(source.id)) bump(tally.kills, players.get(source.id).cls);
  if (players.has(source.id) && source.id !== victim.id) players.get(source.id).kos++;
  const marked = state.timed !== null && state.timed.k === 'bounty' && state.timed.target === victim.id;
  const pot = bounty(scoreOf(victim), marked ? EVENTS.bounty.multiplier : 1);
  const shares = new Map();
  let total = 0;
  for (const { by, n, at } of victim.hits) {
    if (by <= 0 || by === victim.id || now - at > ASSIST_MS) continue;
    shares.set(by, (shares.get(by) || 0) + n);
    total += n;
  }
  for (const [id, n] of shares) {
    const hitter = players.get(id);
    if (hitter) gainXp(hitter, (pot * n) / total, id === source.id ? 'kill' : 'assist', victim.name);
  }
  if (marked) Object.assign(state.timed, { target: 0, left: 0 });
  if (hotHands(victim)) passOn(victim);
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
  broadcast({ t: 'dead', id: victim.id, by: source.id, byName: source.name, cards: slayer?.cards });
  broadcastRoster();
}

export function respawn(pl, now) {
  place(pl, now);
  pl.meDirty = true;
  state.rosterDirty = true;
  broadcast({ t: 'spawn', id: pl.id, p: pl.p.map(r4) });
}

function stomp(pl, now, force = pl.stats.stomp) {
  if (pl.piloting) return;
  if (isGiant(pl)) broadcast({ t: 'thud', p: pl.p.map(r4) });
  const power = force * pl.stats.stompBoost;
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
    hurtPlayer(other, at(gap) * (shielded(other, now) ? STOMP_GUARD : 1), pl, now);
  }
  for (const node of nodes) {
    if (node.hp > 0 && dist(pl.p, node.p) <= STOMP_RADIUS + node.def.radius) hurtNode(node, power, pl, now);
  }
}

function sear(pl, now) {
  const { sear: power, reach, burn } = ABILITY.dash, hit = power * pl.stats.stompBoost;
  const touched = (target, radius) => !pl.seared.has(target) && dist(pl.p, target.p) <= pl.radius + reach + radius && pl.seared.add(target);
  for (const critter of critters.values()) if (critter.owner !== pl.id && touched(critter, critter.def.radius)) ignite(pl, critter, hurtCritter(critter, hit, pl) * burn);
  for (const other of players.values()) {
    if (other === pl || other.dead || untouchable(other, now) || other.y > STOMP_HOP || !touched(other, other.radius)) continue;
    ignite(pl, other, hurtPlayer(other, hit * (shielded(other, now) ? STOMP_GUARD : 1), pl, now) * burn);
  }
  for (const node of nodes) if (node.hp > 0 && touched(node, node.def.radius)) hurtNode(node, hit, pl, now);
}

export function nearestFoe(owner, p, range, now) {
  let best = null, bestGap = range;
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || untouchable(pl, now)) continue;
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
  if (moonFoe(owner.id) && dist(p, state.boss.p) < bestGap) best = state.boss;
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
  if (pl.piloting || inSprings(pl) || swimming(pl)) return;
  const cfg = ABILITY.drone;
  for (let i = 0; i < pl.drones.length; i++) {
    pl.drones[i] -= dt;
    if (pl.drones[i] > 0) continue;
    pl.drones[i] += cfg.every;
    const mark = nearestFoe(pl, pl.p, cfg.range, now) ?? nearestNode(pl.p, cfg.range);
    const aim = mark && tangent(pl.p, mark.p);
    if (!aim || shots.size >= MAX_SHOTS) continue;
    const shot = launch(pl.p, aim, SHOT_LEAD, {
      owner: pl.id, sp: cfg.speed, rg: cfg.range + 4, r: cfg.radius, t0: now,
      kind: SHOT_KIND.ember, flags: 0, damage: cfg.damage * (1 + cfg.perLevel * (pl.level - 1)), pierce: cfg.pierce, splash: 0, split: pl.stats.split > 0,
    });
    broadcast({ t: 'sh', s: [shotView(shot)] });
  }
}

export function trimOwned(pl, type, max) {
  const owned = [...critters.values()].filter((c) => c.owner === pl.id && (type === 'turret') === (c.type === 'turret'));
  for (let i = 0; i < owned.length - max; i++) removeCritter(owned[i], 0);
}

export function act(pl, now, at) {
  const { stats } = pl;
  if (pl.piloting === 'moon') return moonStorm(pl, now);
  if (pl.piloting === 'ship') return shipRay(pl, now);
  if (pl.dead || pl.piloting || inSprings(pl) || (swimming(pl) && !stats.grapple) || now < pl.actAt) return;
  let cd = 0;
  if (stats.dash > 0) {
    pl.dashUntil = now + ABILITY.dash.time * 1000;
    pl.dashing = true;
    pl.seared = new Set();
    cd = ABILITY.dash.cooldown;
  } else if (stats.stasis > 0) {
    pl.stasisUntil = now + ABILITY.stasis.seconds * 1000;
    pl.shieldUntil = now + stats.reflect * 1000;
    cd = ABILITY.stasis.cooldown;
  } else if (stats.reflect > 0) {
    pl.shieldUntil = now + stats.reflect * 1000;
    cd = ABILITY.reflect.cooldown;
  } else if (stats.grapple > 0) {
    const to = Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) && unit(at);
    if (!to || dist(pl.p, to) > ABILITY.grapple.range + GRAPPLE_SLACK || heightAt(to) < SWIM.depth + state.sea) return;
    const until = now + ABILITY.grapple.time * 1000;
    pl.zip = { from: pl.p, to, at: now, until };
    pl.air = null;
    if (pl.diveUntil) surface(pl, now, false);
    broadcast({ t: 'zip', id: pl.id, to: to.map(r4), ms: ABILITY.grapple.time * 1000 });
    cd = ABILITY.grapple.cooldown;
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

export function warp(pl, now) {
  fall(pl, now);
  if (pl.dead || pl.piloting || now < pl.warpAt || (pl.air && arcLeft(pl.air, now) > LAND_SLACK_S)) return;
  const i = lm.holes.findIndex((hole) => dist(pl.p, hole) <= HOLE_REACH);
  if (i < 0) return;
  const exit = lm.holes[1 - i], dir = tangent(exit, pl.f);
  if (!dir) return;
  pl.warpAt = now + PLACES.hole.cooldown * 1000;
  relocate(pl, advance(exit, dir, HOLE_EXIT / R), now);
  pl.f = tangent(pl.p, dir);
  pl.protectedUntil = Math.max(pl.protectedUntil, now + (WARP.pop + arcLeft(pl.air, now + WARP.pop * 1000) + PLACES.hole.safe) * 1000);
  broadcast({ t: 'warp', id: pl.id, p: pl.p.map(r4) });
}

export function hurtNode(node, damage, owner, now) {
  node.hp = Math.max(0, node.hp - damage);
  node.hurtAt = now;
  mending.add(node);
  broadcast({ t: 'n', id: node.id, hp: Math.ceil(node.hp), by: owner.id });
  if (node.hp > 0) return;
  node.respawnAt = regrowAt(node, now);
  gainXp(owner, node.def.xp * (node.lucky ? LUCKY.xp : 1), 'node');
  node.lucky = false;
  if (node.def.blast) detonate(node, owner, now);
}

function mendNodes(now, dt) {
  for (const node of mending) {
    if (node.hp <= 0 || node.hp >= node.def.hp) mending.delete(node);
    else if (now - node.hurtAt >= MEND.delay * 1000) node.hp = Math.min(node.def.hp, node.hp + MEND.rate * node.def.hp * dt);
  }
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
    if (critter.owner !== owner.id && dist(pod.p, critter.p) <= radius) hurtCritter(critter, damage, owner);
  }
  if (moonFoe(owner.id) && dist(pod.p, state.boss.p) <= radius + EVENTS.moon.radius) hurtBoss(damage, owner, now);
  for (const pl of players.values()) {
    if (pl === owner || pl.y >= SHELL_CEILING || dist(pod.p, pl.p) > radius) continue;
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

export function addZone(p, r, now, seconds, extra) {
  const zone = { id: nextZoneId++, p: p.map(r4), r, until: now + seconds * 1000, kind: 'fire', owner: 0, dps: EVENTS.meteor.burnDps, source: FIRE, ...extra };
  zones.set(zone.id, zone);
  broadcast({ t: 'zone', ...zoneView(zone) });
}

function hazards(now) {
  for (const zone of zones.values()) if (now >= zone.until) zones.delete(zone.id);
  for (const pl of players.values()) {
    if (pl.dead) continue;
    if (pl.y < LAVA_CEILING && world.lavaGap(pl.p[0], pl.p[1], pl.p[2]) < 0) hurtPlayer(pl, PLACES.volcano.lavaDps * HAZARD_S, LAVA, now);
    if (timedIs('blackhole') && dist(pl.p, state.timed.p) <= EVENTS.blackhole.core) hurtPlayer(pl, EVENTS.blackhole.dps * HAZARD_S, HOLE, now);
    if (pl.dead || pl.y >= JUMP_DODGE) continue;
    for (const zone of zones.values()) {
      if (zone.kind !== 'fire' || gapTo(pl.p, zone) > zone.r) continue;
      hurtPlayer(pl, zone.dps * HAZARD_S, zone.source, now);
      break;
    }
  }
  goo(now);
}

function gooAt(p, self) {
  for (const zone of zones.values()) {
    if (zone.kind === 'goo' && zone.owner !== self && players.has(zone.owner) && dist(p, zone.p) <= zone.r) return players.get(zone.owner);
  }
  return null;
}

function goo(now) {
  const cfg = ABILITY.goo;
  for (const pl of players.values()) {
    const owner = !pl.dead && pl.y < JUMP_DODGE && gooAt(pl.p, pl.id);
    if (!owner) continue;
    hurtPlayer(pl, cfg.dps * HAZARD_S, owner, now);
    pl.slows.goo = now + HAZARD_S * 2000;
    if (pl.conn) send(pl.conn, { t: 'slow', k: 'goo', ms: HAZARD_S * 2000 });
  }
  for (const critter of critters.values()) {
    const owner = gooAt(critter.p, critter.owner);
    if (!owner) continue;
    critter.slows.goo = now + HAZARD_S * 2000;
    hurtCritter(critter, cfg.dps * HAZARD_S, owner);
  }
}

export function trackMotion(pl, dt) {
  if (dt <= 0) return;
  const k = 0.3 / dt;
  for (let i = 0; i < 3; i++) pl.vel[i] = pl.vel[i] * 0.7 + (pl.p[i] - pl.was[i]) * k;
  pl.was = pl.p;
}

export function removePlayer(pl) {
  players.delete(pl.id);
  if (state.timed && state.timed.target === pl.id) passOn(pl);
}

function passOn(pl) {
  const heir = state.timed.k === 'potato' && pickOne([...players.values()].filter((other) => other !== pl && !other.dead && !other.piloting));
  if (!heir) {
    state.timed.left = 0;
    return;
  }
  Object.assign(state.timed, { target: heir.id, name: heir.name });
  broadcast({ t: 'potato', id: heir.id, name: heir.name });
}

const surge = (pl) => 1 + pl.stats.momentum * pl.flow;
export const runSpeed = (pl, now) => pl.stats.moveSpeed * paceAt(pl.level) * slowed(pl, now) * surge(pl) * (swimming(pl) ? SWIM.speed : 1);

// The bot's body: what it can sense and how an order turns into movement, jumps and shots. Every choice comes from its brain.

export function zipStep(pl, now) {
  const { zip } = pl, t = Math.min(1, (now - zip.at) / (zip.until - zip.at)), line = tangent(zip.from, zip.to);
  pl.p = line ? advance(zip.from, line, (t * dist(zip.from, zip.to)) / R) : zip.to;
  pl.y = 4 * ABILITY.grapple.height * t * (1 - t);
  pl.mv = 1;
  return t >= 1;
}

export function simulate(now, dt) {
  respawnNodes(now);
  mendNodes(now, dt);
  burnFuses(now);
  for (const pl of players.values()) {
    if (pl.dead && pl.bot && now >= pl.respawnAt) {
      respawn(pl, now);
      Object.assign(pl.bot, { diving: 0, thinkIn: 0 });
      pl.bot.mind.fill(0);
    }
    regenerate(pl, now, dt);
    pl.flow = pl.stats.momentum > 0 && pl.mv && !pl.piloting && !pl.dead ? Math.min(1, pl.flow + dt / ABILITY.momentum.build) : 0;
    if (pl.burn && !pl.dead) smoulder(pl, dt, (owner, n) => hurtPlayer(pl, n, owner, now));
    if (pl.dead) continue;
    if (!pl.bot) bodyTick(pl, now);
    trackMotion(pl, dt);
    if (pl.bot && (CLI || conns.size)) botTick(pl, now, dt);
    if (pl.dashing && now >= pl.dashUntil) {
      pl.dashing = false;
      if (!pl.air) stomp(pl, now, ABILITY.dash.slam);
    } else if (pl.dashing && !pl.piloting) sear(pl, now);
    if (pl.drones.length) droneTick(pl, now, dt);
  }
  if (arena.world && (CLI || conns.size)) {
    tickReign(now, dt);
    refillCritters(dt);
    tickCritters(now, dt);
    tickEvents(now, dt);
    spitLava(now, dt);
  } else if (CLI) {
    if (arena.wild) refillCritters(dt);
    tickCritters(now, dt);
  }
  sweepShots(now);
  if (++tickCount % HAZARD_TICKS === 0) hazards(now);
  if (conns.size && tickCount % SNAPSHOT_TICKS === 0) broadcast(snapshot(now));
  flushMe(now);
}

let lastStart = 0, nextHealth = 0, nextStall = 0, worstGap = 0, worstTick = 0;
function tick() {
  const now = clock.now();
  const start = performance.now(), gap = start - lastStart;
  lastStart = start;
  const dt = Math.max(0, Math.min(0.25, (now - lastTick) / 1000));
  lastTick = now;
  // ws has no public cork, so batch each tick's sends into one write per socket through its underlying socket.
  const sockets = [...conns].map((conn) => conn.ws._socket);
  for (const socket of sockets) socket.cork();
  try {
    simulate(now, dt);
  } finally {
    for (const socket of sockets) socket.uncork();
  }
  if (!sockets.length) return;
  const cost = Math.round(performance.now() - start);
  worstGap = Math.max(worstGap, Math.round(gap));
  worstTick = Math.max(worstTick, cost);
  if (start >= nextStall && Math.max(gap, cost) >= 500) {
    logHealth('tick-stall', { gapMs: Math.round(gap), tickMs: cost });
    nextStall = start + 15000;
  }
  if (start >= nextHealth) {
    logHealth('world-health', { maxGapMs: worstGap, maxTickMs: worstTick, rssMiB: Math.round(process.memoryUsage.rss() / 1048576) });
    nextHealth = start + 60000;
    worstGap = worstTick = 0;
  }
}

export function startWorld() {
  rebalanceBots(true);
  const firstBot = players.values().next().value;
  if (firstBot) botSense(firstBot, clock.now());
  populateCritters();
  lastTick = clock.now();
  lastStart = performance.now();
  process.on('uncaughtExceptionMonitor', (_error, origin) => logHealth('world-crash', { origin }));
  setInterval(tick, TICK_MS);
  setInterval(upkeep, 1000);
}

if (CLI) import('./sim/cli.js').then((cli) => (CLI === 'worker' ? cli.runWorker() : cli.runCli()));
else if (ROOM) startRoom();
else startServer();
