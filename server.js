import {
  R, TICK_MS, JUMP_DODGE, PLAYER_RADIUS, LEVEL_CAP, EVOLVE_LEVELS, PROTECT_MS, RESPAWN_MS,
  DEATH_LEVEL_KEEP, RARITY_WEIGHTS, REIGN, ASCEND, STOMP_RADIUS, STOMP_FALLOFF, STOMP_HOP, SWIM, SPAWN_CLEARANCE, LUCKY, maxHpAt, xpNeed, xpTotal, bounty, sizeOf, paceOf, sunDirection, isNight,
  DARK_XP, ABILITY, PLACES, EVENTS, SHOT_KIND, CLASSES, evolutionsOf,
  classForLevel, CARDS, deriveStats, MEND, shotRange, shotPosition, spreadOf, MAX_ELEVATION, PLAYER_HEIGHT, JUMP_GRAVITY, GRAVITY, JUMP_COOLDOWN, AIR_DODGE,
  FIRE_CEILING, WARP, arc, arcY, arcV, arcLeft, diveY, noSlows, slowPace, critterBase, diveScale,
} from './shared/world.js';
import { SHOT_STEP, CLASH_CELLS, clashIndex, clashKey, altitudeOf, overlaps, settleClash } from './shared/shots.js';
import { CLI, SETTINGS, ROOM } from './server/config.js';
import { clock, critters, players, reign, state, bump, tally, shots, zones, falling, conns, arena, sun } from './server/state.js';
import {
  lm, spawnPoints, buildNodeGrid, GRID_REACH, dist, unit, tangent, advance, cellOf, r4, heightAt, pickOne, dot, nodes, PLAIN_NODES, rollLucky, r5, carry, r2, r3,
  rotate, cross, flip, randomTangent, world,
} from './server/planet.js';
import { broadcast, send, broadcastRoster, shotView, zoneView, snapshot, flushMe, upkeep, startRoom, startServer } from './server/net.js';
import {
  removeCritter, hurtCritter, spawnCritter, onLand, gridCritters, critterGrid, CRITTER_N, refillCritters, tickCritters, populateCritters, critterQueue, posts,
} from './server/critters.js';
import {
  timedIs, holeStrength, becomeMoon, startShip, events, passPotato, endReign, fellGiant, moonStorm, hurtBoss, moonRocks, tickReign, tickEvents, spitLava, EVENT_FIRST, EVENT_CYCLE,
} from './server/events.js';
import { rebalanceBots, fairGame, botClose, botTick, botSense } from './server/bots.js';

const XP_SCALE = Number(process.env.XP_SCALE || 1) * (SETTINGS ? SETTINGS.xp : 1);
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
const FIRE_CEILING_S = 0.2;
const ASSIST_MS = 15000;
const STOMP_GAP_MS = 1000;
const HOLE_REACH = 3;
const HOLE_EXIT = 2.5;
const LAVA_CEILING = 0.8;
const SHELL_CEILING = 5.4;
const HAZARD_S = HAZARD_TICKS * TICK_MS / 1000;

export const MAX_SHOTS = 3000;
export const SHOT_LEAD = 0.9;
export const FIRE_SLACK_MS = 40;
const RAMP_HOLD_MS = 500;
const RAMP_RESET_MS = 600;
const CRIT_SCALE = 2;
const RARE_ONLY = [0, 0, 1];
const PRISM_FAN = 0.35;
const PRISM_DAMAGE = 0.6;
const SHELL_BOUNCE_MIN = 4;
const STOMP_GUARD = 0.5;

const SPAWN_SUN = 1 / 3;
const RUSH_REGROW_MS = 4000;
const LAVA = { id: 0, name: 'the lava' };
const FIRE = { id: 0, name: 'the fire' };
const HOLE = { id: 0, name: 'the black hole' };

const DEV_SHIP_GAP = 12;
const FIRING_MS = 300;
export const REWARD = { xp: 1, xpCap: 3, dealt: 1, taken: 0.5, ko: 3, bully: 0.5, death: 1.5, deathLevel: 0.25, stall: 5 };

const fuses = new Set();
export const slams = new Set();

const mending = new Set();
export let devBots = Infinity;
export const geyserRest = lm.geysers.map(() => 0);
let nextPlayerId = 1;
let nextShotId = 1;
let nextZoneId = 1;
let lastTick = clock.now();
let tickCount = 0;

export let nodeGrid = buildNodeGrid(GRID_REACH), nodeReach = GRID_REACH;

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
  if (d[6] & 1) hop(pl, was, now);
  if (d[6] & 4) slam(pl, now);
  if (d[6] & 2) dive(pl, was, now);
}

const adrenal = (pl) => pl.stats.adrenaline > 0 && pl.hp < ABILITY.adrenaline.below * pl.maxHp;
export const firingPace = (pl, now) => (now - pl.firedAt < FIRING_MS ? 1 - (1 - pl.stats.fireSlow) * (pl.stats.ramp ? pl.heat : 1) : 1);

function paceNow(pl, now) {
  const { stats } = pl;
  const run = stats.moveSpeed * paceOf(paceSize(pl)) * slowed(pl, now) * (stats.charge > 0 ? 1 + ABILITY.charge.run : 1) * (adrenal(pl) ? ABILITY.adrenaline.run : 1) * surge(pl);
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
  send(pl.conn, { t: 'air', a: flying ? [r4(pl.y), r4(arcV(pl.air, now)), pl.air.k] : null, dive: pl.diveUntil ? Math.round(pl.diveUntil - now) : 0 });
}

const wetAt = (p) => heightAt(p) < SWIM.depth + state.sea;

export function fly(pl, v, k, at, y = 0) {
  pl.air = arc(y, v, k, at, timedIs('gravity'));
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
  if (!pl.dead && !pl.piloting && !pl.zip && !pl.diveUntil && !hotHands(pl) && wet && now - pl.surfacedAt >= SWIM.diveCooldown * 1000 - INTENT_SLACK_MS) {
    Object.assign(pl, { air: null, diveAt: now, diveUntil: now + SWIM.diveTime * 1000 });
    return;
  }
  tellAir(pl, now);
}

function surface(pl, now, pop) {
  Object.assign(pl, { diveUntil: 0, under: false, surfacedAt: now, y: 0 });
  if (pop) fly(pl, SWIM.pop, GRAVITY, now);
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
    Object.assign(pl, { level: msg.n, cls: msg.cls ?? pl.cls, cards: msg.cards ?? pl.cards });
    refreshStats(pl);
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

export function onPick(pl, i) {
  const open = pl.evo || pl.offer;
  if (!open || !Number.isInteger(i) || i < 0 || i >= open.length) return;
  if (pl.evo) evolve(pl, pl.evo[i]);
  else takeCard(pl, i);
}

export const swimming = (pl) => wetAt(pl.p);
export const isGiant = (pl) => state.timed !== null && state.timed.k === 'giant' && state.timed.target === pl.id;
const paceSize = (pl) => sizeOf(pl.level);
export const sizeFor = (pl) => sizeOf(pl.level) * (pl.id === reign.id ? 1 + REIGN.giant * reign.stage : 1) * (isGiant(pl) ? EVENTS.giant.scale : 1);
export const hotHands = (pl) => state.timed !== null && state.timed.k === 'potato' && state.timed.target === pl.id;
export const marked = (pl) => state.timed !== null && (state.timed.k === 'giant' || state.timed.k === 'potato') && state.timed.target === pl.id;
export const canAscend = (pl) => !state.moonFreeAt && pl.id === reign.id && reign.stage >= REIGN.stages && !pl.piloting && !pl.dead && !marked(pl) && !(state.boss && state.boss.pilot);
const rushing = () => state.timed !== null && state.timed.k === 'rush';
export const regrowAt = (node, now) => now + (rushing() ? RUSH_REGROW_MS : node.def.respawn * 1000);
export const isDiving = (pl) => pl.under && !pl.dead;
export const isProtected = (pl, now) => !pl.dead && now < pl.protectedUntil;
export const shielded = (pl, now) => !pl.dead && now < pl.shieldUntil;
export const scoreOf = (pl) => xpTotal(pl.level) + pl.xp;
export const untouchable = (pl, now) => pl.piloting || isDiving(pl, now) || isProtected(pl, now);
export const inSprings = (p) => dist(p, lm.springs) <= PLACES.springs.radius;
export const eclipsed = () => state.timed !== null && state.timed.k === 'eclipse';
export const dark = (p) => eclipsed() || isNight(p, sun);
const moonFoe = (id) => state.boss !== null && state.boss.state === 2 && state.boss.pilot !== id;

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

function spawnPointFor(self, now) {
  sunDirection(now, sun);
  const sunny = [...spawnPoints].sort((a, b) => dot(b, sun) - dot(a, sun)).slice(0, Math.ceil(spawnPoints.length * SPAWN_SUN));
  const safe = sunny.filter((p) => spawnGap(p, self, SPAWN_CLEARANCE) >= SPAWN_CLEARANCE);
  if (safe.length) return farFromPlayers(safe, self);
  const gaps = sunny.map((p) => spawnGap(p, self));
  return sunny[gaps.indexOf(Math.max(...gaps))].slice();
}

function place(pl, now) {
  pl.p = spawnPointFor(pl, now);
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
    stars: 0, drones: [], burn: null, slows: noSlows(), shieldUntil: 0, dashing: false, vel: [0, 0, 0], was: null, frozen: false, dealt: 0, kos: 0, at10: 0, at20: 0, under: false, diveAt: 0, diveUntil: 0, surfacedAt: -Infinity, piloting: false,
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

export function setProgress(pl) {
  pl.radius = PLAYER_RADIUS * sizeFor(pl);
  pl.tall = PLAYER_HEIGHT * sizeFor(pl);
  pl.meDirty = true;
}

function refreshEvo(pl) {
  const gate = EVOLVE_LEVELS[CLASSES[pl.cls].tier];
  if (gate === undefined || pl.level < gate) pl.evo = null;
  else if (!pl.evo || pl.evo.some((id) => CLASSES[id].from !== pl.cls)) {
    pl.evo = evolutionsOf(pl.cls).map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, id]) => id);
  }
  pl.meDirty = true;
}

function lineage(cls) {
  const line = [cls];
  while (CLASSES[line[0]].from) line.unshift(CLASSES[line[0]].from);
  return line;
}

function refreshMaxHp(pl) {
  const before = pl.maxHp;
  pl.maxHp = Math.round(maxHpAt(pl.stats, pl.level) * (1 + ASCEND.starHp * pl.stars) * (isGiant(pl) ? EVENTS.giant.hp : 1));
  if (!pl.dead) pl.hp = Math.min(pl.maxHp, pl.hp + Math.max(0, pl.maxHp - before));
}

export function refreshStats(pl) {
  pl.stats = deriveStats(pl.cls, pl.cards);
  if (isGiant(pl)) {
    pl.stats.damage *= EVENTS.giant.damage;
    pl.stats.stompBoost *= EVENTS.giant.damage;
  }
  refreshMaxHp(pl);
  if (pl.drones.length !== pl.stats.drones) {
    pl.drones = Array.from({ length: pl.stats.drones }, (_, i) => ((i + 1) * ABILITY.drone.every) / pl.stats.drones);
  }
  pl.meDirty = true;
  state.rosterDirty = true;
}

export function evolve(pl, cls) {
  pl.cls = cls;
  bump(tally.chosen, cls);
  const banned = (id) => CLASSES[cls].bans?.includes(id), kept = pl.cards.filter((id) => !banned(id));
  pl.pending.push(...Array(pl.cards.length - kept.length).fill(true));
  pl.cards = kept;
  if (pl.offer) pl.offer = pl.offer.map((id) => (banned(id) ? drawCard(pl, pl.offer, RARITY_WEIGHTS) : id));
  refreshStats(pl);
  openOffer(pl);
  refreshEvo(pl);
  broadcastRoster();
}

export function gainXp(pl, base, kind, name) {
  if (pl.dead || pl.frozen) return;
  const n = Math.round(kind === 'kill' || kind === 'assist' ? base : base * XP_SCALE * pl.stats.xpGain * (dark(pl.p) ? DARK_XP : 1));
  if (n <= 0) return;
  if (pl.bot) pl.bot.rew += REWARD.xp * Math.min(REWARD.xpCap, n / xpNeed(pl.level));
  if (pl.id === reign.id && reign.stage < REIGN.stages) reign.into = Math.min(REIGN.steps[reign.stage], reign.into + n);
  bump(tally.xp, pl.cls, n);
  if (pl.conn) send(pl.conn, { t: 'xp', n, k: kind, name });
  pl.meDirty = true;
  state.rosterDirty = true;
  const was = pl.level;
  pl.xp += n;
  while (pl.level < LEVEL_CAP && pl.xp >= xpNeed(pl.level)) {
    pl.xp -= xpNeed(pl.level);
    pl.level++;
    pl.pending.push(false);
  }
  if (was < EVOLVE_LEVELS[0] && pl.level >= EVOLVE_LEVELS[0] && !pl.at10) pl.at10 = clock.now();
  if (was < EVOLVE_LEVELS[1] && pl.level >= EVOLVE_LEVELS[1] && !pl.at20) pl.at20 = clock.now();
  if (pl.level === was) return;
  setProgress(pl);
  refreshMaxHp(pl);
  openOffer(pl);
  refreshEvo(pl);
  broadcastRoster();
}

function drawCard(pl, taken, weights) {
  const pools = weights.map(() => []);
  for (const card of CARDS) {
    if (taken.includes(card.id) || CLASSES[pl.cls].bans?.includes(card.id) || pl.cards.filter((id) => id === card.id).length >= card.max) continue;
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

export function openOffer(pl) {
  while (!pl.offer && pl.pending.length) {
    const offer = drawOffer(pl, pl.pending.shift());
    if (offer.length) pl.offer = offer;
  }
  pl.meDirty = true;
}

export function takeCard(pl, i) {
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

export const regenerating = (pl, now) => !pl.dead && pl.hp < pl.maxHp && now - pl.lastHurt >= pl.stats.regenDelay * 1000;

function regenerate(pl, now, dt) {
  if (regenerating(pl, now)) {
    heal(pl, pl.stats.regenRate * pl.maxHp * dt);
    if (pl.standSpent) {
      pl.standSpent = false;
      pl.meDirty = true;
    }
  }
  if (pl.hp < pl.maxHp && inSprings(pl.p)) heal(pl, PLACES.springs.heal * dt);
}

const causeOf = (source) => (players.has(source.id) ? 'a player' : source.name);

export function hurtPlayer(pl, damage, source, now, powered) {
  if (pl.dead || untouchable(pl, now)) return 0;
  if (source.stats?.execute && pl.hp < ABILITY.execute.below * pl.maxHp) damage *= 1 + source.stats.execute;
  if (source.stats) passPotato(source, pl, now);
  let dealt = Math.min(pl.hp, damage * pl.stats.fragile * (1 - Math.min(pl.stats.resist, 0.5)));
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
  const pot = bounty(scoreOf(victim), (reign.id === victim.id ? 1.5 : 1) * (marked ? EVENTS.bounty.multiplier : 1));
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
  if (hotHands(victim)) Object.assign(state.timed, { target: 0, left: 0 });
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

function stomp(pl, now) {
  if (pl.piloting) return;
  if (isGiant(pl)) broadcast({ t: 'thud', p: pl.p.map(r4) });
  const power = pl.stats.stomp * pl.stats.stompBoost;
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
  if (pl.piloting || inSprings(pl.p) || swimming(pl)) return;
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
      kind: SHOT_KIND.ember, flags: 0, damage: cfg.damage * (1 + cfg.perLevel * (pl.level - 1)), pierce: 0, splash: 0,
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
  if (pl.dead || pl.piloting || inSprings(pl.p) || (swimming(pl) && !stats.grapple) || now < pl.actAt) return;
  let cd = 0;
  if (stats.dash > 0) {
    pl.dashUntil = now + ABILITY.dash.time * 1000;
    pl.dashing = true;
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
  if (pl.dead || pl.piloting || now < pl.warpAt) return;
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

function hurtNode(node, damage, owner, now) {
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

export function addShot(spec) {
  const shot = {
    lift: 0, h0: 0, split: false, blast: 0, slow: 1, fanned: false, bounced: false, ...spec, id: nextShotId++, p0: spec.p0.map(r5), d: spec.d.map(r5),
    damage0: spec.damage, dist: 0, reach: 0, from: [0, 0, 0], to: [0, 0, 0], seen: null, done: false,
  };
  shot.u0 = unit(shot.p0);
  shot.u1 = tangent(shot.u0, shot.d);
  shots.set(shot.id, shot);
  return shot;
}

export function launch(origin, dir, lead, spec) {
  return addShot({ ...spec, p0: advance(origin, dir, lead / R), d: carry(origin, dir, lead / R) });
}

export const shipPace = () => EVENTS.ship.speed * (state.ship.rayLeft > 0 ? EVENTS.ship.ray.slow : 1);

function shipRay(pl, now) {
  const cfg = EVENTS.ship.ray;
  if (now < pl.actAt) return;
  pl.actAt = now + cfg.cooldown * 1000;
  state.ship.rayLeft = cfg.warm + cfg.seconds;
  state.ship.rayIn = cfg.warm;
  broadcast({ t: 'ev', k: 'shipray', dur: cfg.warm + cfg.seconds, warm: cfg.warm });
  if (pl.conn) send(pl.conn, { t: 'act', cd: cfg.cooldown });
}

function shipLaser(pl, aim, e, now) {
  const cfg = EVENTS.ship.laser;
  if (now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / cfg.rate;
  const rg = r2(Math.max(cfg.near, cfg.range * Math.cos(e)));
  const shot = addShot({
    owner: pl.id, p0: pl.p, d: aim, sp: r2(rg / cfg.delay), rg, r: 0.3,
    t0: now, kind: SHOT_KIND.shell, flags: 1, damage: cfg.damage, pierce: 0, splash: cfg.splash,
  });
  broadcast({ t: 'sh', s: [shotView(shot)] });
}

export function fire(pl, aim, e, now, c, spin) {
  const { stats } = pl;
  if (pl.dead || shots.size >= MAX_SHOTS) return;
  if (pl.piloting === 'moon') return moonRocks(pl, aim, now);
  if (pl.piloting) return shipLaser(pl, aim, e, now);
  const flat = Math.cos(e), held = stats.charge > 0 ? c : 0;
  if (inSprings(pl.p) || swimming(pl) || now < pl.fireAt - FIRE_SLACK_MS + held * ABILITY.charge.time * 1000) return;
  if (pl.air && Math.min(pl.y, arcY(pl.air, now + FIRE_CEILING_S * 1000)) >= FIRE_CEILING) return;
  if (stats.ramp > 0) {
    const idle = now - pl.firedAt;
    if (!spin || idle > RAMP_RESET_MS) pl.heat = 0;
    else if (idle < RAMP_HOLD_MS) pl.heat = Math.min(1, pl.heat + idle / 1000 / ABILITY.ramp.time);
  }
  const rate = stats.fireRate * (stats.ramp > 0 ? 1 + (stats.ramp - 1) * pl.heat : 1);
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / rate;
  pl.firedAt = now;
  pl.volleys++;
  const charged = stats.overcharge > 0 && pl.volleys % stats.overcharge === 0;
  const count = stats.ring > 0 ? stats.ring : 1;
  const spec = {
    h0: r2(Math.max(0, pl.y)), split: stats.split > 0 && stats.lob === 0, blast: stats.lob > 0 ? 0 : stats.blast,
    owner: pl.id, sp: r2(stats.shotSpeed * (stats.lob > 0 ? ABILITY.lob.speed : flat) * (1 + ABILITY.charge.speed * held)), rg: r2(shotRange(stats) * flat),
    lift: stats.lob > 0 ? 0 : r4(Math.tan(e)),
    r: r3(stats.shotRadius * (1 + ABILITY.charge.size * held)), t0: now, pierce: stats.pierce, splash: stats.lob > 0 ? stats.splash : 0,
    kind: stats.lob > 0 ? SHOT_KIND.shell : stats.boulder > 0 ? SHOT_KIND.boulder : SHOT_KIND.normal,
  };
  const made = [];
  const shoot = (origin, dir) => {
    const lucky = Math.random() < stats.crit;
    made.push(launch(origin, dir, SHOT_LEAD, {
      ...spec, flags: charged || lucky || held >= 0.5 ? 1 : 0,
      damage: stats.damage * (charged ? ABILITY.overcharge.scale : 1) * (lucky ? CRIT_SCALE : 1) * (1 + ABILITY.charge.damage * held),
    }));
  };
  for (let i = 0; i < count; i++) {
    const dir = i === 0 ? aim : rotate(pl.p, aim, (i * 2 * Math.PI) / count);
    const side = cross(pl.p, dir);
    for (let b = 0; b < stats.barrels; b++) {
      const origin = advance(pl.p, side, ((b - (stats.barrels - 1) / 2) * ABILITY.barrels.gap) / R);
      shoot(origin, rotate(origin, tangent(origin, dir), spreadOf(pl.id, pl.volleys, made.length) * stats.spread));
    }
  }
  if (stats.rear > 0) shoot(pl.p, flip(aim));
  broadcast({ t: 'sh', s: made.map(shotView), n: pl.fireN, v: pl.volleys });
}

export function endShot(shot, travelled, hit, by) {
  shot.done = true;
  shots.delete(shot.id);
  broadcast({ t: 'sx', id: shot.id, dist: r2(travelled), hit, by: by?.id, left: by && r2(by.damage) });
}

function burst(shot, target, origin, travelled, toward) {
  const { count, damage, range, angle } = ABILITY.split;
  const heading = (toward && tangent(origin, toward.p)) || tangent(origin, carry(shot.p0, shot.d, travelled / R));
  const made = [];
  for (let i = 0; i < count; i++) {
    const child = addShot({
      owner: shot.owner, p0: origin, d: rotate(origin, heading, count > 1 ? angle * ((2 * i) / (count - 1) - 1) : 0),
      sp: shot.sp, slow: shot.slow, rg: range, r: shot.r, t0: timeAt(shot, travelled),
      kind: SHOT_KIND.normal, flags: 0, damage: shot.damage * damage, pierce: shot.pierce, splash: 0, blast: shot.blast,
    });
    child.seen = [target];
    made.push(child);
  }
  const skip = players.get(target.id) === target ? ['p', target.id] : critters.get(target.id) === target ? ['c', target.id] : nodes[target.id] === target ? ['n', target.id] : undefined;
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id, skip });
}

export function shove(target, push, n) {
  const dir = tangent(target.p, push);
  if (!dir || (target.def && target.def.speed === 0)) return;
  if (target.conn) {
    target.stride += n;
    return send(target.conn, { t: 'push', d: dir.map(r4), n });
  }
  const to = advance(target.p, dir, n / R);
  if (!onLand(to)) return;
  target.p = to;
  if (target.def) state.crittersMoved = true;
  if (target.was) target.was = to;
}

function scorch(owner, target, dealt) {
  if (target.hp <= 0 || dealt <= 0) return;
  const each = (dealt * ABILITY.drone.burn) / ABILITY.burn.ticks;
  if (!target.burn || target.burn.each * target.burn.left < each * ABILITY.burn.ticks) {
    target.burn = { by: owner.id, each, left: ABILITY.burn.ticks, in: ABILITY.burn.seconds / ABILITY.burn.ticks };
  }
}

function afflict(owner, target, dealt, push, now) {
  const { burn, slow, knock } = owner.stats;
  if (target.hp <= 0 || dealt <= 0) return;
  if (burn > 0) {
    const each = (dealt * burn) / ABILITY.burn.ticks;
    if (!target.burn || target.burn.each * target.burn.left < each * ABILITY.burn.ticks) {
      target.burn = { by: owner.id, each, left: ABILITY.burn.ticks, in: ABILITY.burn.seconds / ABILITY.burn.ticks };
    }
  }
  if (slow > 0) {
    target.slows.frost = Math.max(target.slows.frost, now + slow * 1000);
    if (target.conn) send(target.conn, { t: 'slow', k: 'frost', ms: target.slows.frost - now });
  }
  if (knock > 0) shove(target, push, knock);
}

export function smoulder(target, dt, hurt) {
  const fire = target.burn;
  fire.in -= dt;
  if (fire.in > 0) return;
  fire.in += ABILITY.burn.seconds / ABILITY.burn.ticks;
  if (--fire.left <= 0) target.burn = null;
  const owner = players.get(fire.by);
  if (owner) hurt(owner, fire.each);
}

export const slowed = (target, now) => slowPace(target.slows, now);

function bounceShell(shot, pl, owner) {
  const back = tangent(pl.p, owner.p) ?? randomTangent(pl.p), split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: pl.p, sp: shot.sp / shot.slow, rg: r2(Math.min(shot.rg, Math.max(SHELL_BOUNCE_MIN, dist(pl.p, owner.p)))), r: shot.r, t0: timeAt(shot, shot.rg), flags: shot.flags, pierce: 0,
    splash: shot.splash, kind: SHOT_KIND.shell, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1), fanned: shot.fanned || split,
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => launch(pl.p, turn === 0 ? back : rotate(pl.p, back, turn), SHOT_LEAD, spec));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function deflect(shot, pl, pos, travelled) {
  endShot(shot, travelled, 1);
  const origin = unit(pos), back = tangent(origin, flip(carry(shot.p0, shot.d, travelled / R)));
  const split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: origin, sp: shot.sp, slow: shot.slow, rg: shot.rg, r: shot.r, t0: timeAt(shot, travelled), flags: shot.flags, pierce: 0, splash: 0, blast: shot.blast, fanned: shot.fanned || split, bounced: true,
    kind: shot.kind === SHOT_KIND.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1),
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => addShot({ ...spec, d: turn === 0 ? back : rotate(origin, back, turn) }));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function strike(shot, target, pos, travelled, owner, now) {
  const chains = shot.kind === SHOT_KIND.normal && owner.stats?.chain > 0;
  const impact = shot.split || shot.blast > 0 || chains ? unit(pos) : null;
  if (shot.split) {
    shot.split = false;
    burst(shot, target, impact, travelled, chains ? sparkTarget(impact, owner, [target, ...(shot.seen ?? [])], now) : null);
  }
  if (shot.blast > 0) {
    broadcast({ t: 'popcorn', p: impact.map(r4), r: shot.blast });
    blast(impact, shot.blast, shot.damage * ABILITY.blast.damage, owner, now, 0, target);
  }
  if (shot.pierce === 0) {
    endShot(shot, travelled, 1);
    if (chains) spark(shot, target, impact, owner, now);
    return true;
  }
  shot.pierce--;
  (shot.seen ??= []).push(target);
  broadcast({ t: 'sp', id: shot.id, dist: r2(travelled) });
  return false;
}

function sparkTarget(from, owner, skip, now) {
  let best = null, bestGap = ABILITY.chain.range;
  const consider = (target, radius) => {
    const gap = dist(from, target.p) - radius;
    if (gap < bestGap && !skip.includes(target)) {
      best = target;
      bestGap = gap;
    }
  };
  for (const critter of critters.values()) if (critter.owner !== owner.id) consider(critter, critter.def.radius);
  for (const pl of players.values()) if (pl !== owner && !pl.dead && pl.y <= AIR_DODGE && !untouchable(pl, now) && !shielded(pl, now)) consider(pl, pl.radius);
  if (moonFoe(owner.id)) consider(state.boss, EVENTS.moon.radius);
  return best;
}

function spark(shot, hit, pos, owner, now) {
  const seen = [hit, ...(shot.seen ?? [])], points = [pos], damage = shot.damage * ABILITY.chain.damage;
  for (let n = 0, from = pos; n < owner.stats.chain; n++) {
    const target = sparkTarget(from, owner, seen, now);
    if (!target) break;
    seen.push(target);
    points.push(target.p);
    const dealt = target === state.boss ? hurtBoss(damage, owner, now) : target.def ? hurtCritter(target, damage, owner) : hurtPlayer(target, damage, owner, now);
    leech(owner, dealt);
    if (target !== state.boss) afflict(owner, target, dealt, tangent(from, target.p) ?? target.p, now);
    from = target.p;
  }
  if (points.length > 1) broadcast({ t: 'zap', p: points.map((p) => p.map(r4)), by: owner.id });
}

const leapShare = (critter, now) => (critter.smash?.up ? (now - critter.smash.at) / (critter.smash.until - critter.smash.at) : 0);
const unseen = (shot, target) => shot.seen === null || !shot.seen.includes(target);

function leech(owner, dealt) {
  if (owner.stats.lifesteal > 0) heal(owner, dealt * owner.stats.lifesteal);
}

function firstTouch(shot, from, to, center, reach, bottom, top) {
  const a = dot(shot.u0, center), b = dot(shot.u1, center), k = 1 - (reach / R) ** 2 / 2;
  if (k > 0 && a * a + b * b < k * k * 0.9999) return -1;
  const c = Math.hypot(a, b);
  if (c <= k) return -1;
  const mid = Math.atan2(b, a) * R, half = Math.acos(k / c) * R, fits = (d) => overlaps(altitudeOf(shot, d), shot.r, bottom, top);
  for (const lap of [0, 2 * Math.PI * R]) {
    const enter = Math.max(from, mid - half + lap), leave = Math.min(to, mid + half + lap);
    if (enter > leave) continue;
    if (fits(enter)) return enter;
    if (!fits(leave)) continue;
    let lo = enter, hi = leave;
    while (hi - lo > 1e-3) {
      const d = (lo + hi) / 2;
      if (fits(d)) hi = d;
      else lo = d;
    }
    return hi;
  }
  return -1;
}

function firstHit(shot, owner, from, to, now) {
  let hit = null;
  const consider = (d, target, kind) => {
    if (d >= 0 && (!hit || d < hit.d)) hit = { d, target, kind };
  };
  const mid = shotPosition(shot.p0, shot.d, (from + to) / 2, [0, 0, 0]), pad = shot.r + (to - from) / 2;
  if (shot.owner > 0 || shot.kind === SHOT_KIND.critter || shot.kind === SHOT_KIND.ray) {
    if (pad > nodeReach) {
      nodeReach = pad + 0.1;
      nodeGrid = buildNodeGrid(nodeReach);
    }
    for (const node of nodeGrid[cellOf(mid)]) {
      if (node.hp > 0 && unseen(shot, node)) consider(firstTouch(shot, from, to, node.p, shot.r + node.def.radius, 0, node.top), node, 'node');
    }
  }
  if (shot.owner > 0) {
    if (pad > state.critterReach) {
      state.critterReach = pad + 0.1;
      state.crittersMoved = true;
    }
    if (state.crittersMoved) gridCritters();
    for (const critter of critterGrid[cellOf(mid, CRITTER_N)]) {
      if (critters.get(critter.id) !== critter || critter.owner === shot.owner || !unseen(shot, critter)) continue;
      const base = critterBase(critter.def, leapShare(critter, now));
      consider(firstTouch(shot, from, to, critter.p, shot.r + critter.def.radius, base, base + critter.def.height), critter, 'critter');
    }
    if (moonFoe(shot.owner) && unseen(shot, state.boss)) {
      consider(firstTouch(shot, from, to, state.boss.p, shot.r + EVENTS.moon.radius, 0, 2 * EVENTS.moon.radius + 3), state.boss, 'boss');
    }
  }
  for (const pl of players.values()) {
    if (pl === owner || pl.dead || untouchable(pl, now) || pl.y > AIR_DODGE || !unseen(shot, pl)) continue;
    consider(firstTouch(shot, from, to, pl.p, shot.r + pl.radius, pl.y, pl.y + pl.tall), pl, 'player');
  }
  return hit;
}

function impact(shot, owner, { d, target, kind }, now) {
  const pos = shotPosition(shot.p0, shot.d, d, [0, 0, 0]);
  if (kind === 'node') {
    if (shot.owner > 0) hurtNode(target, shot.damage, owner, now);
  } else if (kind === 'boss') leech(owner, hurtBoss(shot.damage, owner, now));
  else if (kind === 'player' && shielded(target, now) && !shot.bounced) {
    deflect(shot, target, pos, d);
    return true;
  } else {
    const dealt = kind === 'critter' ? hurtCritter(target, shot.damage, owner) : hurtPlayer(target, shot.damage, owner, now, shot.flags);
    if (shot.kind === SHOT_KIND.ember) scorch(owner, target, dealt);
    else if (shot.owner > 0) {
      leech(owner, dealt);
      afflict(owner, target, dealt, carry(shot.p0, shot.d, d / R), now);
    }
  }
  return strike(shot, target, pos, d, owner, now);
}

function collide(shot, owner, from, to, now) {
  for (let hit = firstHit(shot, owner, from, to, now); hit; hit = firstHit(shot, owner, hit.d, to, now)) {
    if (impact(shot, owner, hit, now)) return;
  }
}

export function blast(pos, reach, damage, owner, now, powered, spared, top = SHELL_CEILING) {
  for (const node of nodes) {
    if (node !== spared && node.hp > 0 && dist(pos, node.p) < reach + node.def.radius) hurtNode(node, damage, owner, now);
  }
  for (const critter of critters.values()) {
    if (critter === spared || critter.owner === owner.id) continue;
    if (dist(pos, critter.p) < reach + critter.def.radius) leech(owner, hurtCritter(critter, damage, owner));
  }
  if (state.boss !== spared && moonFoe(owner.id) && dist(pos, state.boss.p) < reach + EVENTS.moon.radius) {
    leech(owner, hurtBoss(damage, owner, now));
  }
  for (const pl of players.values()) {
    if (pl === owner || pl === spared || pl.dead || pl.y >= top) continue;
    if (dist(pos, pl.p) < reach + pl.radius) leech(owner, hurtPlayer(pl, damage, owner, now, powered));
  }
}

export const reachOf = (shot, now) => Math.min(shot.rg, (shot.sp * (now - shot.t0)) / 1000);
const timeAt = (shot, travelled) => Math.round(shot.t0 + (travelled / shot.sp) * 1000);
const scratch = [0, 0, 0];

function clash(a, b) {
  const ux = a.from[0] - b.from[0], uy = a.from[1] - b.from[1], uz = a.from[2] - b.from[2];
  const vx = a.to[0] - a.from[0] - b.to[0] + b.from[0], vy = a.to[1] - a.from[1] - b.to[1] + b.from[1], vz = a.to[2] - a.from[2] - b.to[2] + b.from[2];
  const vv = vx * vx + vy * vy + vz * vz;
  const t = vv > 0 ? Math.min(1, Math.max(0, -(ux * vx + uy * vy + uz * vz) / vv)) : 0;
  const cx = ux + vx * t, cy = uy + vy * t, cz = uz + vz * t, reach = (a.r + b.r) / R;
  if (cx * cx + cy * cy + cz * cz > reach * reach) return;
  const da = a.dist + (a.reach - a.dist) * t, db = b.dist + (b.reach - b.dist) * t;
  if (Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) > a.r + b.r) return;
  const settled = settleClash(a, b, da, db);
  if (!settled) return;
  const [lost, dl, won, dw, spent] = settled;
  endShot(lost, dl, 2, won);
  if (spent) endShot(won, dw, 2);
}

const clashCells = new Array(CLASH_CELLS ** 3).fill(null);

function cancelShots(now) {
  const filled = [];
  for (const shot of shots.values()) {
    if (shot.splash > 0) continue;
    shot.reach = reachOf(shot, now);
    shotPosition(shot.p0, shot.d, shot.dist, shot.from);
    shotPosition(shot.p0, shot.d, shot.reach, shot.to);
    shot.cx = clashIndex((shot.from[0] + shot.to[0]) / 2);
    shot.cy = clashIndex((shot.from[1] + shot.to[1]) / 2);
    shot.cz = clashIndex((shot.from[2] + shot.to[2]) / 2);
    const key = clashKey(shot.cx, shot.cy, shot.cz);
    if (!clashCells[key]) {
      clashCells[key] = [];
      filled.push(key);
    }
    clashCells[key].push(shot);
  }
  for (const key of filled) {
    for (const shot of clashCells[key]) {
      for (let x = Math.max(0, shot.cx - 1); x <= Math.min(CLASH_CELLS - 1, shot.cx + 1); x++) {
        for (let y = Math.max(0, shot.cy - 1); y <= Math.min(CLASH_CELLS - 1, shot.cy + 1); y++) {
          for (let z = Math.max(0, shot.cz - 1); z <= Math.min(CLASH_CELLS - 1, shot.cz + 1); z++) {
            const near = clashCells[clashKey(x, y, z)];
            if (!near) continue;
            for (const other of near) {
              if (shot.done) break;
              if (other.id > shot.id && other.owner !== shot.owner && !other.done) clash(shot, other);
            }
          }
        }
      }
    }
  }
  for (const key of filled) clashCells[key] = null;
}

let bubbles = [];

function retime(shot, now, slow) {
  const reach = reachOf(shot, now);
  shot.sp = (shot.sp / shot.slow) * slow;
  shot.slow = slow;
  shot.t0 = now - (reach / shot.sp) * 1000;
  broadcast({ t: 'sw', id: shot.id, at: now, sp: r3(shot.sp) });
}

const bubbleAt = (p, self) => bubbles.find((pl) => pl.id !== self && dist(pl.p, p) <= pl.stats.stasis);

function stasisTick(now) {
  const was = bubbles.length;
  bubbles = [];
  for (const pl of players.values()) if (!pl.dead && now < pl.stasisUntil) bubbles.push(pl);
  if (!was && !bubbles.length) return;
  const slow = ABILITY.stasis.slow;
  for (const shot of shots.values()) {
    const inside = bubbles.length > 0 && bubbleAt(shotPosition(shot.p0, shot.d, reachOf(shot, now), scratch), shot.owner);
    if ((inside ? slow : 1) !== shot.slow) retime(shot, now, inside ? slow : 1);
  }
  for (const pl of players.values()) {
    const bubble = !pl.dead && bubbleAt(pl.p, pl.id), by = bubble ? bubble.id : 0;
    if (by === pl.chilled) continue;
    pl.chilled = by;
    pl.slows.stasis = bubble ? bubble.stasisUntil : 0;
    if (pl.conn) send(pl.conn, { t: 'slow', k: 'stasis', ms: bubble ? bubble.stasisUntil - now : 0 });
  }
  for (const critter of critters.values()) {
    if (bubbleAt(critter.p, critter.owner)) critter.slows.stasis = now + TICK_MS * 2;
  }
}

function sweepShots(now) {
  state.crittersMoved = true;
  stasisTick(now);
  cancelShots(now);
  for (const shot of shots.values()) {
    const owner = shot.owner > 0 ? players.get(shot.owner) : shot.source;
    const reach = reachOf(shot, now);
    if (!owner) {
      endShot(shot, reach, 0);
      continue;
    }
    if (shot.splash > 0) {
      if (reach < shot.rg) continue;
      endShot(shot, shot.rg, 1);
      const landing = unit(shotPosition(shot.p0, shot.d, shot.rg, scratch));
      const guard = owner.stats && [...players.values()].find((pl) => pl !== owner && pl.stats.reflect > 0 && shielded(pl, now) && dist(pl.p, landing) <= shot.splash + pl.radius);
      if (guard) {
        bounceShell(shot, guard, owner);
        continue;
      }
      blast(landing, shot.splash, shot.damage, owner, now, shot.flags);
      if (owner.stats?.goo > 0) addZone(landing, ABILITY.goo.radius, now, ABILITY.goo.seconds, { kind: 'goo', owner: owner.id });
      continue;
    }
    let travelled = shot.dist;
    while (travelled < reach && !shot.done) {
      const next = Math.min(reach, travelled + SHOT_STEP);
      collide(shot, owner, travelled, next, now);
      travelled = next;
    }
    shot.dist = reach;
    if (!shot.done && reach >= shot.rg) shots.delete(shot.id);
  }
}

export function addZone(p, r, now, seconds, extra) {
  const zone = { id: nextZoneId++, p: p.map(r4), r, until: now + seconds * 1000, kind: 'fire', owner: 0, ...extra };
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
      if (zone.kind !== 'fire' || dist(pl.p, zone.p) > zone.r) continue;
      hurtPlayer(pl, EVENTS.meteor.burnDps * HAZARD_S, FIRE, now);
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
  if (!state.timed || state.timed.target !== pl.id) return;
  const heir = state.timed.k === 'potato' && pickOne([...players.values()].filter((other) => !other.dead && !other.piloting));
  if (!heir) {
    state.timed.left = 0;
    return;
  }
  Object.assign(state.timed, { target: heir.id, name: heir.name });
  broadcast({ t: 'potato', id: heir.id, name: heir.name });
}

const surge = (pl) => 1 + pl.stats.momentum * pl.flow;
export const runSpeed = (pl, now) => pl.stats.moveSpeed * paceOf(paceSize(pl)) * slowed(pl, now) * surge(pl) * (swimming(pl) ? SWIM.speed : 1);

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
      stomp(pl, now);
    }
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

function tick() {
  const now = clock.now();
  const dt = Math.min(0.25, (now - lastTick) / 1000);
  lastTick = now;
  // ws has no public cork, so batch each tick's sends into one write per socket through its underlying socket.
  const sockets = [...conns].map((conn) => conn.ws._socket);
  for (const socket of sockets) socket.cork();
  simulate(now, dt);
  for (const socket of sockets) socket.uncork();
}

export function startWorld() {
  rebalanceBots();
  const firstBot = players.values().next().value;
  if (firstBot) botSense(firstBot, clock.now());
  populateCritters();
  setInterval(tick, TICK_MS);
  setInterval(upkeep, 1000);
}

export function resetArena() {
  players.clear();
  shots.clear();
  critters.clear();
  slams.clear();
  zones.clear();
  fuses.clear();
  critterQueue.length = 0;
  for (const post of posts) Object.assign(post, { critter: null, left: 0 });
  for (const node of nodes) Object.assign(node, { hp: node.def.hp, lucky: arena.world && rollLucky(node), fuse: null, respawnAt: 0 });
  state.boss = null;
  state.moonFreeAt = 0;
  state.ship = null;
  state.meteor = null;
  state.timed = null;
  state.goldenId = 0;
  bubbles = [];
  geyserRest.fill(0);
  state.sea = 0;
  falling.length = 0;
  Object.assign(reign, { id: 0, into: 0, stage: 0, pods: [], woke: false });
  Object.assign(events, { wait: EVENT_FIRST, order: [...EVENT_CYCLE], index: 0, active: null });
  for (const table of Object.values(tally)) for (const key of Object.keys(table)) delete table[key];
}

if (CLI) import('./sim/cli.js').then((cli) => (CLI === 'worker' ? cli.runWorker() : cli.runCli()));
else if (ROOM) startRoom();
else startServer();
