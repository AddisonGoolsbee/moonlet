import path from 'node:path';
import {
  PLACES, PLACE_SCALE, POPULATION, CLASS_KEYS, SHOT_KIND, JUMP_COOLDOWN, SWIM, JUMP_GRAVITY, EVENTS, R, shotPosition, shotRange, LEVEL_CAP, CLASSES, REIGN, STOMP_HOP, ASCEND, ABILITY, MAX_ELEVATION, diveScale, JUMP_DODGE, xpNeed,
} from '../shared/world.js';
import { altitudeOf } from '../shared/shots.js';
import { BOT_DIFFICULTY, ROOM_SETTINGS } from '../shared/rooms.js';
import { N_HEADS, SLOTS, makeNet, readBrain, N_IN, N_LOGITS, HEADS, HEAD, HEAD_OFFSET, decide, MOVES } from '../brain.js';
import { option, SETTINGS, CLI } from './config.js';
import { players, clock, zones, falling, shots, critters, reign, state } from './state.js';
import {
  pickOne, world, lm, dist, waterSpots, waterDepths, nodes, NODE_RATE, NODE_AT, tangent, cross, dot, BOT_BODY, unit, GRID_REACH, buildNodeGrid, COVER_STEP, cellOf, advance, heightAt, rotate, gapTo, nearestOn,
} from './planet.js';
import {
  addPlayer, devBots, removePlayer, REWARD, untouchable, swimming, hotHands, runSpeed, firingPace,
  shielded, isProtected, inSprings, isGiant, eclipsed,
  sizeFor, act, zipStep, fly, fall, canAscend, moonFoe, surface,
} from '../server.js';
import { uniqueName } from './net.js';
import { scoreOf, evolve, takeCard, outfit, classesAt } from './progression.js';
import { reachOf, slowed, shipPace, SHOT_LEAD, fire } from './shots.js';
import { newWalker, walk, pushOutOfNodes, slams } from './critters.js';
import { timedIs, events, holePull, ascend, shuffled } from './events.js';

const BRAIN_DIR = option('brains') || process.env.BOT_BRAINS || path.join(import.meta.dirname, '..', 'brains');
const MAX_BOTS = 9;
const LAVA_MARGIN = 0.9;
const BOT_NAMES = [
  'Bungus', 'Plorpy', 'Bimmle', 'Plumward', 'Wobbins', 'Snorf', 'Gloopy', 'Pibble', 'Muffle', 'Doodlet', 'Bloop', 'Squibby',
  'Fennick', 'Noodle', 'Tumbles', 'Wumpo', 'Puddle', 'Bingle', 'Zibble', 'Flumph', 'Mopsy', 'Pockle', 'Snoot', 'Dibbit', 'Glimby',
].map((name) => `${name} (bot)`);
const DEGREE = Math.PI / 180;
const BOT_MOON_GAP = 12;
const BOT_MOON_NERVE = 0.5;
export const BOT_THINK_S = 0.2;
export const BOT_SKILL = { aim: 3, dodge: 0.3, react: BOT_THINK_S };
const BOT_TIERS = {
  rookie: { brain: 'basic', aim: 11, dodge: 0.1, react: 0.4, sharp: 1, lead: 0.8, lob: 0.3 },
  regular: { brain: 'basic', aim: 8, dodge: 0.3, react: 0.2, sharp: 2, lead: 0.5, lob: 0.2 },
  veteran: { brain: 'veteran', aim: 6, dodge: 0.45, react: 0.25, sharp: 1, lead: 0.25, lob: 0.1 },
  ace: { brain: 'ace', aim: 3.5, dodge: 0.7, react: 0.2, sharp: 1 },
};
const BOT_MIX_NAMES = (SETTINGS ? BOT_DIFFICULTY[SETTINGS.difficulty].mix : process.env.BOT_MIX || BOT_DIFFICULTY[ROOM_SETTINGS.difficulty.value].mix).split(',');
for (const name of BOT_MIX_NAMES) if (!Object.hasOwn(BOT_TIERS, name)) throw new Error(`BOT_MIX names an unknown tier "${name}", expected ${Object.keys(BOT_TIERS).join(', ')}`);
const BOT_MIX = Array.from({ length: SETTINGS ? SETTINGS.bots : MAX_BOTS }, (_, i) => BOT_MIX_NAMES[i % BOT_MIX_NAMES.length]);
const BOT_RANGE = 40;
const BOT_WATER_RANGE = 28;
const BOT_DODGE_S = 0.6;
const BOT_DASH_S = 0.25;
const BOT_DODGE_MARGIN = 0.4;
const BOT_CLEARANCE = 0.15;
const BOT_SHELL_S = 1.2;
const BOT_ARC_PAST = 0.6;
const BOT_HOLE_GAP = 3;
const BOT_SLAM_GAP = 1.5;
const BOT_SIGHT = 45;
const BOT_MENACE_SIGHT = 16;
const BOT_HURT_MS = 2000;
const HEAD_START_MAX = 20;
const HEAD_START_SKEW = 1.7;
const BOT_FAIR_LEVEL = 3;
const BOT_FAIR_GAP = 2;
const BOT_GRUDGE_MS = 10000;
const LAVA_KEEPOUT = PLACES.volcano.rim * PLACE_SCALE;

let coverGrid = null, coverReach = 0, coverStamp = 0;

export function addBot(now, brain = HOUSE_BRAIN, skill = BOT_SKILL) {
  const used = new Set([...players.values()].map((pl) => pl.name));
  const free = BOT_NAMES.filter((name) => !used.has(name));
  const bot = addPlayer(uniqueName(pickOne(free.length ? free : BOT_NAMES)), null, now);
  bot.bot = {
    walker: newWalker(), diving: 0, brain, skill: { lead: 0, lob: 0, ...skill },
    mind: new Uint8Array(N_HEADS), thinkIn: Math.random() * skill.react, slots: Array(SLOTS).fill(null), focus: null, incoming: null,
    rew: 0, step: -1, kos: 0, deaths: 0,
  };
  return bot;
}

// Spread over the seats so a new world opens mid game, mostly low.
const headStarts = (n) => shuffled(Array.from({ length: n }, (_, i) => 1 + Math.floor(HEAD_START_MAX * ((i + Math.random()) / n) ** HEAD_START_SKEW)));

function headStart(bot, level) {
  outfit(bot, pickOne(classesAt(level)), level);
  bot.xp = Math.floor(Math.random() * xpNeed(level));
}

// Bots hold the first seats of BOT_MIX, so any lobby size keeps the tier shares. Within a tier the lowest scorer leaves first.
export function rebalanceBots(opening = false) {
  const bots = [...players.values()].filter((pl) => pl.bot).sort((a, b) => scoreOf(b) - scoreOf(a));
  const seats = BOT_MIX.slice(0, SETTINGS ? SETTINGS.bots : Math.min(devBots, Math.max(0, POPULATION - (players.size - bots.length))));
  for (const bot of bots) {
    const at = seats.indexOf(bot.bot.tier);
    if (at < 0) removePlayer(bot);
    else seats.splice(at, 1);
  }
  const levels = opening && !SETTINGS ? headStarts(seats.length) : null;
  seats.forEach((tier, i) => {
    const bot = addBot(clock.now(), TIER_BRAINS[tier], BOT_TIERS[tier]);
    bot.bot.tier = tier;
    if (levels) headStart(bot, levels[i]);
  });
}

const houseNets = new Map();

// A brain by tier name from the brains folder, or by file path.
function houseBrain(name, sharp = 1) {
  const file = name.endsWith('.json') ? name : path.join(BRAIN_DIR, `${name}.json`);
  if (!houseNets.has(file)) houseNets.set(file, makeNet(readBrain(file)));
  return { net: houseNets.get(file), record: false, sharp };
}

export const HOUSE_BRAIN = !CLI || CLI === 'worker' ? null : houseBrain(option('brain') || process.env.BOT_BRAIN || 'basic');
const TIER_BRAINS = CLI ? {} : Object.fromEntries(Object.entries(BOT_TIERS).map(([name, tier]) => [name, houseBrain(tier.brain, tier.sharp)]));
const SLOT = { player: 1, menace: 4, farm: 6 };
const PLAYER_IN = 21 + CLASS_KEYS.length, MENACE_IN = 6, FARM_IN = 11;
const CHARGES = [0, 0, 0.5, 1];
export const sense = new Float32Array(N_IN);
const mask = new Uint8Array(N_LOGITS);
export const book = { n: 0, cap: 0 };
const order = { heading: null, allowed: null, target: null, fire: false, charge: 0, jump: false, act: false, dive: false };
const aimScratch = [0, 0, 0];

const grudge = (bot, pl, now) => bot.hits.some((hit) => hit.by === pl.id && now - hit.at < BOT_GRUDGE_MS);
// Hurting a much weaker player who has not hurt the bot first earns nothing and is docked instead.
export const fairGame = (bot, pl, now) => (pl.level >= Math.max(BOT_FAIR_LEVEL, bot.level - BOT_FAIR_GAP) || grudge(bot, pl, now) ? 1 : -REWARD.bully);
const targetable = (pl, now) => !pl.dead && !untouchable(pl, now);
const quarry = (bot) => (timedIs('giant') && state.timed.target !== bot.id ? players.get(state.timed.target) : timedIs('lavagolem') ? critters.get(state.timed.target) : null);
const bossFight = () => timedIs('giant') || timedIs('lavagolem');
const botLive = (thing, now) => (thing.def ? thing.hp > 0 : targetable(thing, now));
const botCanJump = (bot, now) => bot.y === 0 && !bot.air && !bot.bot.diving && !swimming(bot) && now - bot.landAt >= JUMP_COOLDOWN * 1000;
const botCanDive = (bot, now) => swimming(bot) && !bot.bot.diving && !hotHands(bot) && now - bot.surfacedAt >= SWIM.diveCooldown * 1000;
const botClears = (bot, threat) => bot.stats.jump * threat.tau - (JUMP_GRAVITY * threat.tau * threat.tau) / 2 > threat.alt + threat.r + BOT_CLEARANCE;
const powers = new WeakMap();
const critterPower = (def) => {
  if (!powers.has(def)) powers.set(def, Math.max(def.touch, def.shoot?.damage ?? 0, def.charge?.damage ?? 0, def.slam?.damage ?? 0));
  return powers.get(def);
};

const botStride = (bot, now) => runSpeed(bot, now) * firingPace(bot, now);

const slamAt = (critter) => critter.smash.to ?? critter.p;
const slamReach = (critter) => critter.def.slam.radius + BOT_SLAM_GAP;

function hazardAt(p) {
  if (world.lavaGap(p[0], p[1], p[2]) < LAVA_MARGIN) return lm.volcano;
  if (timedIs('blackhole') && dist(p, state.timed.p) < EVENTS.blackhole.core + BOT_HOLE_GAP) return state.timed.p;
  for (const zone of zones.values()) if (gapTo(p, zone) < zone.r + 0.5) return zone.p;
  for (const rock of falling) if (!(rock.open > clock.now()) && gapTo(p, rock) < rock.r + 0.5) return rock.p;
  for (const critter of slams) if (dist(p, slamAt(critter)) < slamReach(critter)) return slamAt(critter);
  return null;
}

const anywhere = () => true;
const safeGround = (pos) => !hazardAt(pos);

function nearestPeril(p) {
  let best = null, bestGap = Infinity;
  const weigh = (centre, r) => {
    const gap = dist(p, centre) - r;
    if (gap < bestGap) {
      best = centre;
      bestGap = gap;
    }
  };
  const near = (thing) => (thing.q ? nearestOn(p, thing.p, thing.q) : thing.p);
  for (const zone of zones.values()) weigh(near(zone), zone.r);
  for (const rock of falling) if (!(rock.open > clock.now())) weigh(near(rock), rock.r);
  for (const critter of slams) weigh(slamAt(critter), slamReach(critter));
  return best && [bestGap, best];
}

function nearestWater(p) {
  let best = null, bestGap = BOT_WATER_RANGE;
  for (let i = 0; i < waterSpots.length; i++) {
    const spot = waterSpots[i], dx = p[0] - spot[0], dy = p[1] - spot[1], dz = p[2] - spot[2];
    if ((dx * dx + dy * dy + dz * dz) * R * R > bestGap * bestGap * 1.0001) continue;
    const gap = dist(p, spot);
    if (gap < bestGap && waterDepths[i] < SWIM.depth + state.sea) {
      best = spot;
      bestGap = gap;
    }
  }
  return best;
}

function botIncoming(bot, now) {
  let worst = null;
  for (const shot of shots.values()) {
    if (shot.owner === bot.id || (shot.id * 7 + bot.id) % 10 >= bot.bot.skill.dodge * 10) continue;
    if (shot.splash > 0) {
      const left = (shot.rg - reachOf(shot, now)) / shot.sp;
      if (left > BOT_SHELL_S) continue;
      shotPosition(shot.p0, shot.d, shot.rg, aimScratch);
      if (dist(bot.p, aimScratch) > shot.splash + bot.radius + BOT_DODGE_MARGIN) continue;
      return { tau: left, shell: true, alt: 0, r: 0, away: [bot.p[0] - aimScratch[0], bot.p[1] - aimScratch[1], bot.p[2] - aimScratch[2]] };
    }
    const a = shot.dist / R, c = Math.cos(a), sn = Math.sin(a), { p0, d } = shot;
    const dx = d[0] * c - p0[0] * sn, dy = d[1] * c - p0[1] * sn, dz = d[2] * c - p0[2] * sn;
    const wx = bot.p[0] - p0[0] * c - d[0] * sn, wy = bot.p[1] - p0[1] * c - d[1] * sn, wz = bot.p[2] - p0[2] * c - d[2] * sn;
    const along = (wx * dx + wy * dy + wz * dz) * R;
    if (along <= 0 || along > shot.sp * BOT_DODGE_S || along > shot.rg - shot.dist) continue;
    const up = (wx * (p0[0] * c + d[0] * sn) + wy * (p0[1] * c + d[1] * sn) + wz * (p0[2] * c + d[2] * sn)) * R;
    const reach = shot.r + bot.radius + BOT_DODGE_MARGIN;
    if ((wx * wx + wy * wy + wz * wz) * R * R - along * along - up * up > reach * reach) continue;
    const tau = along / shot.sp, k = along / R;
    if (worst && worst.tau <= tau) continue;
    worst = { tau, shell: false, rock: shot.kind === SHOT_KIND.boulder, alt: altitudeOf(shot, shot.dist + along), r: shot.r, away: [wx - dx * k, wy - dy * k, wz - dz * k] };
  }
  return worst;
}

// The four things most worth harvesting from here: experience per hit point, discounted by distance.
function botFarms(bot) {
  const best = [], [px, py, pz] = bot.p;
  const weigh = (thing, rate, wild) => {
    if (best.length === 4) {
      const floor = best[3][0] * 0.9999, spare = rate - 6 * floor;
      if (spare <= 0) return;
      const dx = px - thing.p[0], dy = py - thing.p[1], dz = pz - thing.p[2];
      if ((dx * dx + dy * dy + dz * dz) * R * R * floor * floor > spare * spare) return;
    }
    const gap = dist(bot.p, thing.p), worth = rate / (6 + gap);
    if (best.length === 4 && worth <= best[3][0]) return;
    let at = best.length < 4 ? best.length : 3;
    while (at > 0 && best[at - 1][0] < worth) at--;
    best.splice(at, 0, [worth, thing, gap, wild]);
    if (best.length > 4) best.pop();
  };
  for (let i = 0; i < nodes.length; i++) {
    const rate = NODE_RATE[i];
    if (best.length === 4) {
      const floor = best[3][0] * 0.9999, spare = rate - 6 * floor;
      if (spare <= 0) continue;
      const dx = px - NODE_AT[3 * i], dy = py - NODE_AT[3 * i + 1], dz = pz - NODE_AT[3 * i + 2];
      if ((dx * dx + dy * dy + dz * dz) * R * R * floor * floor > spare * spare) continue;
    }
    if (nodes[i].hp > 0) weigh(nodes[i], rate, false);
  }
  for (const critter of critters.values()) if (critter.owner !== bot.id && critter.def.xp > 0) weigh(critter, critter.def.xp / critter.def.hp, true);
  return best;
}

function botAxis(bot, now) {
  const { focus } = bot.bot;
  return (focus && botLive(focus, now) && tangent(bot.p, focus.p)) || tangent(bot.p, lm.springs) || bot.f;
}

export function botSense(bot, now) {
  const s = bot.bot, { stats } = bot, { slots } = s, x = sense;
  const near = [], menaces = [], farms = botFarms(bot), hunt = quarry(bot);
  for (const pl of players.values()) {
    if (pl === bot || !targetable(pl, now)) continue;
    const gap = dist(bot.p, pl.p);
    if (gap < BOT_SIGHT || pl === hunt) near.push([gap, pl]);
  }
  near.sort((a, b) => (b[1] === hunt) - (a[1] === hunt) || a[0] - b[0]);
  for (const critter of critters.values()) {
    if (critter.owner === bot.id) continue;
    const power = critterPower(critter.def);
    if (power === 0) continue;
    const gap = dist(bot.p, critter.p) - critter.def.radius;
    if (gap < BOT_MENACE_SIGHT || critter === hunt) menaces.push([gap, critter, power]);
  }
  menaces.sort((a, b) => (b[1] === hunt) - (a[1] === hunt) || a[0] - b[0]);
  slots.fill(null);
  for (let i = 0; i < 3 && i < near.length; i++) slots[SLOT.player + i] = near[i][1];
  for (let i = 0; i < 2 && i < menaces.length; i++) slots[SLOT.menace + i] = menaces[i][1];
  for (let i = 0; i < farms.length; i++) slots[SLOT.farm + i] = farms[i][1];
  s.focus = slots[SLOT.player] ?? slots[SLOT.farm];
  const ax = botAxis(bot, now), side = cross(bot.p, ax), reach = shotRange(stats), inReach = Math.min(BOT_RANGE, reach) * 0.95;
  let k = 0;
  const put = (v) => {
    x[k++] = v;
  };
  const flag = (on) => {
    x[k++] = on ? 1 : 0;
  };
  const aim = (v) => {
    const t = v && tangent(bot.p, v);
    x[k++] = t ? dot(t, ax) : 0;
    x[k++] = t ? dot(t, side) : 0;
  };
  const skip = (n) => {
    x.fill(0, k, k + n);
    k += n;
  };
  const hot = (n, on) => {
    x.fill(0, k, k + n);
    x[k + on] = 1;
    k += n;
  };
  const clamp = (v) => Math.max(-1, Math.min(1, v));

  let hurt = 0, ahead = 0;
  const mine = scoreOf(bot);
  for (const hit of bot.hits) if (now - hit.at < BOT_HURT_MS) hurt += hit.n;
  for (const pl of players.values()) if (scoreOf(pl) > mine) ahead++;
  const able = stats.dash > 0 || stats.reflect > 0 || stats.turrets > 0 || stats.grapple > 0 || stats.stasis > 0;
  put(bot.hp / bot.maxHp);
  put(bot.level / LEVEL_CAP);
  put(CLASSES[bot.cls].tier / 2);
  put(Math.min(1, reach / 60));
  put(Math.min(2, (stats.damage * stats.barrels) / 100));
  put(Math.min(2, stats.fireRate / 6));
  put(Math.min(2, stats.shotSpeed / 60));
  put(botStride(bot, now) / 15);
  put(Math.min(2, bot.maxHp / 1000));
  hot(CLASS_KEYS.length, CLASS_KEYS.indexOf(bot.cls));
  flag(stats.stomp > 0);
  flag(stats.dash > 0);
  flag(stats.reflect > 0);
  flag(stats.turrets > 0);
  flag(stats.drones > 0);
  flag(stats.lob > 0);
  flag(stats.grapple > 0);
  flag(stats.charge > 0);
  put(able ? (now >= bot.actAt ? 1 : -1) : 0);
  flag(botCanJump(bot, now));
  flag(bot.y > 0);
  flag(swimming(bot));
  flag(s.diving);
  flag(botCanDive(bot, now));
  flag(shielded(bot, now));
  flag(isProtected(bot, now));
  put(1 - slowed(bot, now));
  flag(bot.burn);
  flag(inSprings(bot));
  put(Math.min(1, (now - bot.lastHurt) / 1000 / stats.regenDelay));
  put(Math.min(1, hurt / bot.maxHp));
  flag(now < bot.stasisUntil);
  put(bot.heat);
  put(Math.max(0, Math.min(1, (bot.fireAt - now) / 500)));
  flag(now < bot.dashUntil);
  put(s.skill.aim / 10);
  put(s.skill.dodge);
  put(s.skill.react / 0.5);
  flag(reign.id === bot.id);
  put(reign.id === bot.id ? reign.stage / REIGN.stages : 0);
  put(ahead / Math.max(1, players.size - 1));
  hot(HEADS[HEAD.move], s.mind[HEAD.move]);
  hot(HEADS[HEAD.target], s.mind[HEAD.target]);
  flag(s.mind[HEAD.fire] > 0);
  flag(bot.piloting);

  for (let i = 0; i < 3; i++) {
    if (i >= near.length) {
      skip(PLAYER_IN);
      continue;
    }
    const [gap, pl] = near[i], to = tangent(bot.p, pl.p), back = tangent(pl.p, bot.p);
    const rel = [pl.vel[0] - bot.vel[0], pl.vel[1] - bot.vel[1], pl.vel[2] - bot.vel[2]];
    flag(true);
    put(Math.min(1, gap / BOT_SIGHT));
    aim(pl.p);
    put(pl.hp / pl.maxHp);
    put(Math.tanh(Math.log(pl.maxHp / bot.maxHp)));
    put(Math.tanh((pl.level - bot.level) / 5));
    put(Math.min(1, shotRange(pl.stats) / 60));
    put(Math.min(2, (pl.stats.damage * pl.stats.barrels) / 100));
    put(Math.min(2, pl.stats.fireRate / 6));
    put(botStride(pl, now) / 15);
    flag(shielded(pl, now));
    flag(now - pl.firedAt < 500);
    put(back && pl.f ? dot(pl.f, back) : 0);
    flag(pl.y > STOMP_HOP);
    flag(swimming(pl));
    flag(pl.id === reign.id || isGiant(pl) || (timedIs('bounty') && state.timed.target === pl.id));
    put(to ? clamp((-R * dot(rel, to)) / 15) : 0);
    put(to ? clamp((R * dot(rel, cross(bot.p, to))) / 15) : 0);
    flag(gap <= inReach);
    hot(CLASS_KEYS.length, CLASS_KEYS.indexOf(pl.cls));
    flag(grudge(bot, pl, now));
  }

  for (let i = 0; i < 2; i++) {
    if (i >= menaces.length) {
      skip(MENACE_IN);
      continue;
    }
    const [gap, critter, power] = menaces[i];
    flag(true);
    put(Math.min(1, gap / BOT_MENACE_SIGHT));
    aim(critter.p);
    put(Math.min(2, power / 60));
    put(Math.min(1, critter.hp / 800));
  }

  for (let i = 0; i < 4; i++) {
    if (i >= farms.length) {
      skip(FARM_IN);
      continue;
    }
    const [, thing, gap, wild] = farms[i], { def } = thing;
    flag(true);
    put(Math.min(1.5, gap / 40));
    aim(thing.p);
    put(thing.hp / def.hp);
    put(Math.min(1, def.xp / 400));
    put(Math.min(2, def.xp / def.hp));
    flag(wild);
    put(wild ? Math.min(2, critterPower(def) / 60) : 0);
    flag(gap <= inReach);
    flag(wild && thing.id === state.goldenId);
  }

  const shot = s.incoming;
  flag(shot);
  put(shot ? Math.min(1, shot.tau / BOT_SHELL_S) : 0);
  aim(shot && shot.away);
  flag(shot && shot.shell);
  flag(shot && !shot.shell && botClears(bot, shot));

  const water = nearestWater(bot.p), peril = nearestPeril(bot.p);
  flag(water);
  put(water ? dist(bot.p, water) / BOT_WATER_RANGE : 1);
  aim(water);
  put(dist(bot.p, lm.springs) / (2 * R));
  aim(lm.springs);
  put(Math.min(1, dist(bot.p, lm.crown) / (40 * PLACE_SCALE)));
  aim(lm.crown);
  put(Math.min(1, Math.max(0, dist(bot.p, lm.volcano) - LAVA_KEEPOUT) / (20 * PLACE_SCALE)));
  aim(lm.volcano);
  flag(peril);
  put(peril ? Math.max(0, Math.min(1, peril[0] / 10)) : 1);
  aim(peril && peril[1]);
  flag(hazardAt(bot.p));

  const hill = timedIs('hill'), hole = timedIs('blackhole'), docked = state.ship && state.ship.state === 2, golden = critters.get(state.goldenId);
  flag(hill);
  flag(hill && dist(bot.p, state.timed.p) <= EVENTS.hill.radius * PLACE_SCALE);
  put(hill ? dist(bot.p, state.timed.p) / (2 * R) : 0);
  aim(hill && state.timed.p);
  flag(hole);
  put(hole ? Math.min(1, dist(bot.p, state.timed.p) / 60) : 0);
  aim(hole && state.timed.p);
  flag(docked);
  put(docked ? dist(bot.p, state.ship.p) / (2 * R) : 0);
  aim(docked && state.ship.p);
  flag(golden);
  put(golden ? dist(bot.p, golden.p) / (2 * R) : 0);
  aim(golden && golden.p);
  flag(timedIs('bounty') && state.timed.target === bot.id);
  flag(timedIs('potato') && state.timed.target === bot.id);
  flag(isGiant(bot));
  flag(timedIs('giant') && state.timed.target !== bot.id);
  flag(timedIs('flood'));
  flag(eclipsed());
  skip(1);
  flag(timedIs('fog'));
  flag(events.active === 'meteor' || timedIs('quake') || clock.now() < events.swarmUntil);
  flag(state.boss);
  if (k !== N_IN) throw new Error(`bot senses fill ${k} inputs, the brain expects ${N_IN}`);

  const armed = slots.some(Boolean) && (bot.piloting || (!inSprings(bot) && !swimming(bot)));
  mask.fill(1);
  for (let i = 1; i < SLOTS; i++) mask[HEAD_OFFSET[HEAD.target] + i] = slots[i] && !(bossFight() && i >= SLOT.farm) ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.fire] + 1] = armed ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.fire] + 2] = mask[HEAD_OFFSET[HEAD.fire] + 3] = armed && stats.charge > 0 ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.jump] + 1] = botCanJump(bot, now) ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.act] + 1] = able && now >= bot.actAt && !inSprings(bot) && (!swimming(bot) || stats.grapple > 0) && !s.diving && !bot.piloting ? 1 : 0;
  mask[HEAD_OFFSET[HEAD.dive] + 1] = botCanDive(bot, now) ? 1 : 0;
}

function botThink(bot, now) {
  const s = bot.bot, { brain } = s;
  botSense(bot, now);
  if (!brain.record) {
    decide(brain.net, sense, mask, 0, s.mind, Math.random, brain.sharp);
    return;
  }
  const i = book.n++;
  book.obs.set(sense, i * N_IN);
  book.mask.set(mask, i * N_LOGITS);
  book.logp[i] = decide(brain.net, sense, mask, 0, s.mind, Math.random);
  book.acts.set(s.mind, i * N_HEADS);
  book.val[i] = brain.net.value;
  book.next[i] = -1;
  book.done[i] = 0;
  if (s.step >= 0) {
    book.rew[s.step] = s.rew;
    book.next[s.step] = i;
  }
  s.rew = 0;
  s.step = i;
}

export function botClose(bot, done, bonus = 0) {
  const s = bot.bot;
  if (s.step < 0) return;
  book.rew[s.step] = s.rew + bonus;
  book.done[s.step] = done;
  s.step = -1;
  s.rew = 0;
}

function botMove(bot, heading, dt, now, allowed) {
  const speed = botStride(bot, now) * (bot.piloting === 'moon' ? ASCEND.speed : bot.piloting ? shipPace() : now < bot.dashUntil ? ABILITY.dash.speed : 1);
  const step = heading && walk(bot.bot.walker, bot.p, heading, (speed * dt) / R, dt, allowed);
  bot.mv = step ? 1 : 0;
  if (!step) return;
  bot.p = pushOutOfNodes(step.pos, BOT_BODY);
}

const misjudge = (share) => (share > 0 ? 1 + (Math.random() * 2 - 1) * share : 1);

function leadPoint(bot, target, speed) {
  if (!target.vel) return target.p;
  const slip = misjudge(bot.bot.skill.lead);
  let at = target.p;
  for (let i = 0; i < 2; i++) {
    const t = (dist(bot.p, at) / speed) * slip;
    at = unit([target.p[0] + target.vel[0] * t, target.p[1] + target.vel[1] * t, target.p[2] + target.vel[2] * t]) ?? target.p;
  }
  return at;
}

function coverBetween(from, line, gap, r) {
  if (r > coverReach) {
    coverReach = Math.max(GRID_REACH, r + 0.1);
    coverGrid = buildNodeGrid(coverReach + COVER_STEP / 2);
  }
  const stamp = ++coverStamp, end = R * Math.asin(Math.min(1, gap / R));
  for (let s = 0; s < end + COVER_STEP; s += COVER_STEP) {
    for (const node of coverGrid[cellOf(advance(from, line, s / R))]) {
      if (node.coverStamp === stamp || node.hp <= 0) continue;
      node.coverStamp = stamp;
      const wx = node.p[0] - from[0], wy = node.p[1] - from[1], wz = node.p[2] - from[2];
      const along = (wx * line[0] + wy * line[1] + wz * line[2]) * R;
      if (along < SHOT_LEAD || along > gap - 1) continue;
      const up = (wx * from[0] + wy * from[1] + wz * from[2]) * R, reach = node.def.radius + r;
      if ((wx * wx + wy * wy + wz * wz) * R * R - along * along - up * up < reach * reach) return true;
    }
  }
  return false;
}

function botArc(bot, at) {
  const { stats } = bot, reach = shotRange(stats);
  const line = tangent(bot.p, at), gap = dist(bot.p, at);
  if (!line || !coverBetween(bot.p, line, gap, stats.shotRadius)) return 0;
  const flat = (gap - SHOT_LEAD + BOT_ARC_PAST) / reach;
  return flat >= Math.cos(MAX_ELEVATION) && flat < 1 ? Math.acos(flat) : 0;
}

// The gun sight: the direction and elevation that land a shot on a moving target.
function botAim(bot, target) {
  const { stats } = bot, reach = shotRange(stats);
  if (stats.lob > 0) {
    const at = leadPoint(bot, target, stats.shotSpeed * ABILITY.lob.speed), line = tangent(bot.p, at);
    const wanted = ((dist(bot.p, at) - SHOT_LEAD) * misjudge(bot.bot.skill.lob)) / reach, flat = Math.min(1, Math.max(Math.cos(MAX_ELEVATION), wanted));
    return line && { line, e: Math.acos(flat) };
  }
  let at = leadPoint(bot, target, stats.shotSpeed), e = botArc(bot, at);
  if (e > 0) {
    at = leadPoint(bot, target, stats.shotSpeed * Math.cos(e));
    e = Math.acos(Math.min(1, Math.max(Math.cos(MAX_ELEVATION), (dist(bot.p, at) - SHOT_LEAD + BOT_ARC_PAST) / reach)));
  }
  const line = tangent(bot.p, at);
  return line && { line, e };
}

function botDive(bot, now, wanted) {
  const s = bot.bot;
  if (s.diving) {
    if (now < s.diving && swimming(bot)) return;
    s.diving = 0;
    surface(bot, now, true);
    return;
  }
  if (!wanted || !botCanDive(bot, now)) return;
  s.diving = now + SWIM.diveTime * 1000;
  Object.assign(bot, { y: SWIM.diveDepth * diveScale(sizeFor(bot)), under: true, air: null });
}

const GRAPPLE_REACH = [0.95, 0.7, 0.45];

// The farthest safe landing along the bot's heading, or toward its target when it stands still.
function grappleSpot(bot) {
  const line = order.heading ?? (order.target && tangent(bot.p, order.target.p));
  if (!line) return null;
  for (const share of GRAPPLE_REACH) {
    const p = advance(bot.p, line, (share * ABILITY.grapple.range) / R);
    if (heightAt(p) >= SWIM.depth + state.sea + 0.1 && !hazardAt(p)) return p;
  }
  return null;
}

function botAct(bot, now) {
  if (bot.stats.grapple === 0) return act(bot, now);
  const spot = grappleSpot(bot);
  if (spot) act(bot, now, spot);
}

function botZip(bot, now) {
  if (!zipStep(bot, now)) return;
  bot.p = pushOutOfNodes(bot.zip.to, BOT_BODY);
  bot.y = 0;
  bot.zip = null;
}

function botPilot(bot, now, dt) {
  const moon = bot.piloting === 'moon', ray = EVENTS.ship.ray, laser = EVENTS.ship.laser;
  const prey = [...players.values()].filter((pl) => pl !== bot && targetable(pl, now)).reduce((best, pl) => (best && dist(bot.p, best.p) <= dist(bot.p, pl.p) ? best : pl), null);
  if (!prey) return;
  const at = moon ? leadPoint(bot, prey, ASCEND.rocks.speed) : unit(prey.p.map((v, i) => v + prey.vel[i] * laser.delay)), gap = dist(bot.p, at);
  const line = tangent(bot.p, at) ?? bot.f;
  if (gap > (moon ? BOT_MOON_GAP : ray.radius / 2)) botMove(bot, line, dt, now, anywhere);
  bot.f = rotate(bot.p, line, (Math.random() * 2 - 1) * bot.bot.skill.aim * DEGREE);
  if (moon) act(bot, now);
  else if (dist(bot.p, prey.p) < ray.radius) act(bot, now);
  if (gap < (moon ? ASCEND.rocks.range : laser.range)) fire(bot, bot.f, Math.acos(Math.min(1, gap / laser.range)), now, 0, false);
}

function botBody(bot, now, dt) {
  const s = bot.bot;
  if (bot.piloting) return botPilot(bot, now, dt);
  if (bot.zip) {
    botZip(bot, now);
  } else {
    botDive(bot, now, order.dive);
    if (order.jump && botCanJump(bot, now)) fly(bot, bot.stats.jump, JUMP_GRAVITY, now);
    if (order.act) botAct(bot, now);
    if (!bot.zip) botMove(bot, order.heading, dt, now, order.allowed);
  }
  const sight = order.target && botAim(bot, order.target);
  if (sight) {
    bot.f = rotate(bot.p, sight.line, (Math.random() * 2 - 1) * s.skill.aim * DEGREE);
    if (order.fire) fire(bot, bot.f, sight.e, now, order.charge, dist(bot.p, order.target.p) < shotRange(bot.stats));
  } else if (order.heading) {
    bot.f = order.heading;
  }
}

function mindOrder(bot, now) {
  const s = bot.bot, m = s.mind, slot = s.slots[m[HEAD.target]];
  order.heading = m[HEAD.move] > 0 ? rotate(bot.p, botAxis(bot, now), ((m[HEAD.move] - 1) * 2 * Math.PI) / MOVES) : null;
  order.allowed = hazardAt(bot.p) ? anywhere : safeGround;
  order.target = slot && botLive(slot, now) ? slot : null;
  order.fire = m[HEAD.fire] > 0;
  order.charge = CHARGES[m[HEAD.fire]];
  order.jump = m[HEAD.jump] === 1;
  order.act = m[HEAD.act] === 1;
  order.dive = m[HEAD.dive] === 1;
}

// Inside a golem's slam circle the body runs straight out, and jumps over the quake when it cannot get out in time.
function botBrace(bot, now) {
  if (bot.piloting) return;
  for (const critter of slams) {
    if (critter.owner === bot.id) continue;
    const at = slamAt(critter), out = critter.def.slam.radius + bot.radius - dist(bot.p, at), toward = tangent(bot.p, at);
    if (out + BOT_SLAM_GAP <= 0 || !toward) continue;
    const tau = (critter.smash.until - now) / 1000;
    order.heading = [-toward[0], -toward[1], -toward[2]];
    order.allowed = anywhere;
    if (out > botStride(bot, now) * tau && botCanJump(bot, now) && tau <= bot.stats.jump / JUMP_GRAVITY && botClears(bot, { tau, alt: JUMP_DODGE, r: 0 })) order.jump = true;
    return;
  }
}

// During the giant and lava golem events the body walks toward the quarry until it is in range, as the guide arrow leads people.
function botHunt(bot, now) {
  const prey = quarry(bot);
  if (!prey || !botLive(prey, now) || dist(bot.p, prey.p) < shotRange(bot.stats) * 0.9) return;
  order.heading = tangent(bot.p, prey.p);
  order.allowed = hazardAt(bot.p) ? anywhere : safeGround;
}

// The Moon is no slot the brain can pick, so the body walks into reach of it and shoots it, unless the bot is hurt.
function botMoon(bot) {
  if (bot.piloting || !moonFoe(bot.id) || inSprings(bot) || swimming(bot)) return;
  const moon = players.get(state.boss.pilot) ?? state.boss;
  if (dist(bot.p, moon.p) <= shotRange(bot.stats) + EVENTS.moon.radius) {
    order.target = moon;
    order.fire = true;
  } else if (bot.hp >= bot.maxHp * BOT_MOON_NERVE && !hazardAt(bot.p)) {
    order.heading = tangent(bot.p, moon.p) ?? order.heading;
  }
}

// A dash bot dashes through the player or critter it is fighting once the dash reaches it, and a stomp bot jumps when it can land on one, steering onto it, the way people play them.
function botStrike(bot, now) {
  const prey = order.target;
  if (bot.piloting || bot.zip || bot.bot.diving || !prey || (players.get(prey.id) !== prey && critters.get(prey.id) !== prey)) return;
  const toward = tangent(bot.p, prey.p), gap = dist(bot.p, prey.p), stride = botStride(bot, now);
  if (!toward) return;
  if (bot.stats.dash > 0 && now < bot.dashUntil) {
    order.heading = toward;
    return;
  }
  if (bot.stats.dash > 0 && now >= bot.actAt && !swimming(bot) && gap <= stride * ABILITY.dash.speed * ABILITY.dash.time) {
    order.act = true;
    order.heading = toward;
    return;
  }
  if (bot.stats.stomp <= 0) return;
  if (bot.air) order.heading = toward;
  else if (botCanJump(bot, now) && gap <= (stride * 2 * bot.stats.jump) / JUMP_GRAVITY) {
    order.jump = true;
    order.heading = toward;
  }
}

function botEvade(bot, now) {
  const shot = bot.bot.incoming;
  if (bot.stats.dash > 0 && !bot.piloting && shot && !shot.shell && !shot.rock && shot.tau <= BOT_DASH_S && now >= bot.actAt) order.act = true;
}

export function botTick(bot, now, dt) {
  const s = bot.bot;
  if (timedIs('blackhole') && !bot.piloting) bot.p = pushOutOfNodes(holePull(bot.p, botStride(bot, now), dt), BOT_BODY);
  if (!bot.zip && !s.diving) fall(bot, now);
  if (canAscend(bot)) ascend(bot, now);
  if (bot.evo) evolve(bot, pickOne(bot.evo));
  if (bot.offer) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  s.incoming = botIncoming(bot, now);
  if ((s.thinkIn -= dt) <= 0) {
    s.thinkIn += s.skill.react;
    botThink(bot, now);
  }
  mindOrder(bot, now);
  botHunt(bot, now);
  botMoon(bot);
  botStrike(bot, now);
  botBrace(bot, now);
  botEvade(bot, now);
  botBody(bot, now, dt);
}
