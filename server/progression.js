import {
  xpTotal, PLAYER_RADIUS, PLAYER_HEIGHT, EVOLVE_LEVELS, CLASSES, evolutionsOf, maxHpAt, ASCEND, EVENTS, deriveStats, ABILITY, RARITY_WEIGHTS, xpNeed, REIGN, LEVEL_CAP, CARDS, CARD_BY_ID, CLASS_KEYS,
} from '../shared/world.js';
import { SETTINGS } from './config.js';
import { state, bump, tally, reign, clock } from './state.js';
import { pickOne } from './planet.js';
import { sizeFor, isGiant, eclipsed, REWARD } from '../server.js';
import { broadcastRoster, send } from './net.js';

const XP_SCALE = Number(process.env.XP_SCALE || 1) * (SETTINGS ? SETTINGS.xp : 1);
const RARE_ONLY = [0, 0, 1];

export const scoreOf = (pl) => xpTotal(pl.level) + pl.xp;

export function setProgress(pl) {
  pl.radius = PLAYER_RADIUS * sizeFor(pl);
  pl.tall = PLAYER_HEIGHT * sizeFor(pl);
  pl.meDirty = true;
}

export function refreshEvo(pl) {
  const gate = EVOLVE_LEVELS[CLASSES[pl.cls].tier];
  if (gate === undefined || pl.level < gate) pl.evo = null;
  else if (!pl.evo || pl.evo.some((id) => CLASSES[id].from !== pl.cls)) {
    pl.evo = evolutionsOf(pl.cls).map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, id]) => id);
  }
  pl.meDirty = true;
}

export function lineage(cls) {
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
  const n = Math.round(kind === 'kill' || kind === 'assist' ? base : base * XP_SCALE * pl.stats.xpGain * (eclipsed() ? EVENTS.eclipse.xp : 1));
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
  if (pl.level === was) {
    if (pl.level >= LEVEL_CAP) setProgress(pl);
    return;
  }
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

export const classesAt = (level) => CLASS_KEYS.filter((id) => CLASSES[id].tier === EVOLVE_LEVELS.filter((gate) => level >= gate).length);

// `deck` names cards the player holds for certain; the rest of its picks stay random.
export function outfit(pl, cls, level, cards = true, deck = []) {
  for (const id of deck) if (!Object.hasOwn(CARD_BY_ID, id) || CLASSES[cls].bans?.includes(id)) throw new Error(`${cls} cannot hold ${id}`);
  Object.assign(pl, { cls, level, cards: [...deck], pending: Array(cards ? level - 1 - deck.length : 0).fill(false) });
  refreshStats(pl);
  for (openOffer(pl); pl.offer;) takeCard(pl, Math.floor(Math.random() * pl.offer.length));
  setProgress(pl);
  pl.hp = pl.maxHp;
}

export function onPick(pl, i) {
  const open = pl.evo || pl.offer;
  if (!open || !Number.isInteger(i) || i < 0 || i >= open.length) return;
  if (pl.evo) evolve(pl, pl.evo[i]);
  else takeCard(pl, i);
}
