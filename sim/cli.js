import fs from 'node:fs';
import { TICK_MS, CRITTERS, ABILITY, CLASSES, CARD_BY_ID, LEVEL_CAP, EVOLVE_LEVELS, CLASS_KEYS, SWIM, PLACES, PLACE_SCALE, mulberry32, POPULATION } from '../shared/world.js';
import { forward, N_IN, N_LOGITS, N_HEADS, makeNet, setWeights, HEAD_OFFSET, accumulate } from '../brain.js';
import { option, ARGV, SEED, CLI } from '../server/config.js';
import { clock, bump, tally, arena, players, shots, critters, zones, state, falling, reign } from '../server/state.js';
import { tangent, scatter, dist, pickOne, spawnPoints, r2, heightAt, nodes, lm, rollLucky } from '../server/planet.js';
import {
  simulate,
  REWARD, fuses, geyserRest,
} from '../server.js';
import { refreshStats, openOffer, takeCard, setProgress, scoreOf } from '../server/progression.js';
import { RAISABLE, onLand, spawnCritter, populateCritters, critterQueue, posts, slams } from '../server/critters.js';
import { shuffled, events, EVENT_FIRST, EVENT_CYCLE } from '../server/events.js';
import { HOUSE_BRAIN, BOT_SKILL, addBot, BOT_THINK_S, botSense, botClose, sense, book } from '../server/bots.js';
import { runCards } from './cards.js';
import { runThreat } from './threat.js';

const DUEL_SPREAD = [20, 30];
const DUEL_LIMIT_S = 90;
const FFA_BOTS = 10;
// Handicaps for balance runs: aim error in degrees, the share of incoming shots noticed, seconds between decisions,
// and how far off the lead on a moving target and the landing distance of a lob can be. `sharp` is the bots' own aim.
const SKILLS = {
  sharp: BOT_SKILL,
  human: { aim: 8, dodge: 0.3, react: 0.2, lead: 0.5, lob: 0.2 },
  rookie: { aim: 11, dodge: 0.1, react: 0.4, lead: 0.8, lob: 0.3 },
};
export const skillNamed = (name) => {
  if (!Object.hasOwn(SKILLS, name)) throw new Error(`unknown skill ${name}, expected ${Object.keys(SKILLS).join(', ')}`);
  return SKILLS[name];
};
const GAP_PAIRS = [[1, 5], [5, 10], [10, 15], [10, 20], [20, 30], [1, 10], [1, 20]];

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
  state.bubbles = [];
  geyserRest.fill(0);
  state.sea = 0;
  falling.length = 0;
  Object.assign(reign, { id: 0, into: 0, stage: 0, pods: [], woke: false });
  Object.assign(events, { wait: EVENT_FIRST, order: [...EVENT_CYCLE], index: 0, active: null });
  for (const table of Object.values(tally)) for (const key of Object.keys(table)) delete table[key];
}

export function step() {
  clock.ms += TICK_MS;
  simulate(clock.ms, TICK_MS / 1000);
}

// `deck` names cards the bot holds for certain; the rest of its picks stay random.
function outfit(bot, cls, level, cards = true, deck = []) {
  for (const id of deck) if (!Object.hasOwn(CARD_BY_ID, id) || CLASSES[cls].bans?.includes(id)) throw new Error(`${cls} cannot hold ${id}`);
  Object.assign(bot, { cls, level, cards: [...deck], pending: Array(cards ? level - 1 - deck.length : 0).fill(false) });
  refreshStats(bot);
  for (openOffer(bot); bot.offer;) takeCard(bot, Math.floor(Math.random() * bot.offer.length));
  setProgress(bot);
  bot.hp = bot.maxHp;
}

function duelist({ cls, level, cards = true, deck = [], ideal = false, brain = HOUSE_BRAIN, skill = BOT_SKILL }, spot) {
  const bot = addBot(clock.ms, brain, skill);
  Object.assign(bot, { p: spot.slice(), frozen: true });
  Object.assign(bot, { was: bot.p, f: tangent(bot.p, Math.abs(bot.p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) });
  outfit(bot, cls, level, cards, deck);
  if (ideal) prepare(bot);
  return bot;
}

const RAISE_MIX = Object.entries(CRITTERS).filter(([type, def]) => RAISABLE.has(type) && def.count > 0);

function prepare(bot) {
  const { stats } = bot, near = () => {
    for (;;) {
      const p = scatter(bot.p, 4);
      if (onLand(p) && dist(p, bot.p) > 1.5) return p;
    }
  };
  for (let i = 0; i < stats.raise; i++) {
    let roll = Math.random() * RAISE_MIX.reduce((sum, [, def]) => sum + def.count, 0), type = RAISE_MIX[0][0];
    for (const [id, def] of RAISE_MIX) {
      roll -= def.count;
      if (roll < 0) {
        type = id;
        break;
      }
    }
    spawnCritter(type, near(), { owner: bot.id, minion: true, life: ABILITY.minion.life });
  }
  for (let i = 0; i < stats.turrets; i++) spawnCritter('turret', near(), { owner: bot.id, life: ABILITY.turret.life });
}

function duelSpots() {
  for (;;) {
    const a = pickOne(spawnPoints);
    const near = spawnPoints.filter((p) => dist(a, p) >= DUEL_SPREAD[0] && dist(a, p) <= DUEL_SPREAD[1]);
    if (near.length) return [a, pickOne(near)];
  }
}

function playDuel(first, second) {
  resetArena();
  const [here, there] = duelSpots();
  const a = duelist(first, here), b = duelist(second, there);
  const start = clock.ms;
  while (!a.dead && !b.dead && clock.ms - start < DUEL_LIMIT_S * 1000) step();
  return { winner: a.dead === b.dead ? null : a.dead ? 1 : 0, seconds: (clock.ms - start) / 1000 };
}

function series(a, b, games) {
  const wins = [0, 0], lengths = [];
  let draws = 0;
  for (let game = 0; game < games; game++) {
    const swap = game % 2 === 1;
    const { winner, seconds } = playDuel(swap ? b : a, swap ? a : b);
    lengths.push(seconds);
    if (winner === null) draws++;
    else wins[swap ? 1 - winner : winner]++;
  }
  lengths.sort((x, y) => x - y);
  const mean = lengths.reduce((sum, x) => sum + x, 0) / games;
  return { wins, draws, rate: (wins[0] + draws / 2) / games, mean: r2(mean), median: lengths[Math.floor(games / 2)] };
}

function fighter(text) {
  const [cls, level] = String(text).split(':');
  if (!Object.hasOwn(CLASSES, cls) || !Number.isInteger(Number(level)) || level < 1 || level > LEVEL_CAP) {
    throw new Error(`expected CLASS:LEVEL with a level from 1 to ${LEVEL_CAP}, got ${text}`);
  }
  return { cls, level: Number(level), skill: skillNamed(option('skill') ?? 'sharp') };
}

function count(name) {
  const n = Number(option(name));
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} needs a whole number above 0`);
  return n;
}

const percent = (rate) => `${Math.round(rate * 100)}%`;
const pad = (text, width) => String(text).padStart(width);

function runDuel() {
  const at = ARGV.indexOf('--duel'), a = fighter(ARGV[at + 1]), b = fighter(ARGV[at + 2]), games = count('games');
  const { wins, draws, mean, median } = series(a, b, games);
  console.log(JSON.stringify({
    a: a.cls, levelA: a.level, b: b.cls, levelB: b.level, games, winsA: wins[0], winsB: wins[1], draws,
    meanSeconds: mean, medianSeconds: median,
  }));
}

function runMatrix() {
  const level = count('matrix'), games = count('games');
  const tier = EVOLVE_LEVELS.filter((gate) => level >= gate).length;
  const classes = CLASS_KEYS.filter((id) => CLASSES[id].tier === tier);
  const half = classes.map(() => []), decided = classes.map(() => []), drawn = classes.map(() => []), odd = [];
  for (let i = 0; i < classes.length; i++) {
    for (let j = i; j < classes.length; j++) {
      const skill = skillNamed(option('skill') ?? 'sharp');
      const { wins, draws, rate, mean } = series({ cls: classes[i], level, skill }, { cls: classes[j], level, skill }, games);
      const fights = wins[0] + wins[1];
      half[i][j] = rate;
      half[j][i] = i === j ? rate : 1 - rate;
      decided[i][j] = fights ? wins[0] / fights : 0.5;
      decided[j][i] = i === j || !fights ? decided[i][j] : wins[1] / fights;
      drawn[i][j] = drawn[j][i] = draws / games;
      if (rate >= 0.4 && rate <= 0.6) continue;
      const [winner, loser, won, lost] = rate > 0.5 ? [i, j, wins[0], wins[1]] : [j, i, wins[1], wins[0]];
      odd.push(`${classes[winner]} beats ${classes[loser]} ${percent(Math.max(rate, 1 - rate))} (${won} wins, ${lost} losses, ${draws} draws, mean fight ${mean} s)`);
    }
  }
  const width = Math.max(...classes.map((id) => id.length)) + 1;
  const table = (title, cells) => {
    console.log(title);
    console.log(pad('', width) + classes.map((id) => pad(id, width)).join(''));
    for (const [i, id] of classes.entries()) console.log(pad(id, width) + cells[i].map((rate) => pad(percent(rate), width)).join(''));
  };
  console.log(`level ${level}, ${games} games per pair, row against column`);
  table('win rate, a draw counting as half a win:', half);
  table('win rate among fights that ended in a knockout:', decided);
  table('share of fights that hit the 90 s limit:', drawn);
  console.log(odd.length ? `outside 40% to 60% (draw as half a win):\n  ${odd.join('\n  ')}` : 'every pair is inside 40% to 60%');
}

function runGap() {
  const cls = option('gap'), games = count('games');
  if (!Object.hasOwn(CLASSES, cls)) throw new Error(`unknown class ${cls}`);
  console.log(`${cls}, ${games} games per pair, win rate of the higher level (a draw counts as half a win)`);
  for (const [low, high] of GAP_PAIRS) {
    const { rate, draws, mean } = series({ cls, level: high }, { cls, level: low }, games);
    console.log(`  level ${pad(high, 2)} v ${pad(low, 2)}: ${pad(percent(rate), 4)}  (draws ${draws}, mean fight ${mean} s)`);
  }
}

function runFfa() {
  const minutes = count('ffa'), runs = count('runs');
  const total = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {}, causes: {}, harm: {} }, ended = {}, led = {};
  for (let run = 0; run < runs; run++) {
    resetArena();
    populateCritters();
    const bots = Array.from({ length: FFA_BOTS }, () => addBot(clock.ms));
    const start = clock.ms;
    while (clock.ms - start < minutes * 60000) {
      step();
      for (const bot of bots) bump(tally.minutes, bot.cls, TICK_MS / 60000);
    }
    for (const [name, table] of Object.entries(tally)) for (const [cls, n] of Object.entries(table)) bump(total[name], cls, n);
    for (const bot of bots) {
      const row = (ended[bot.cls] ??= { bots: 0, level: 0, score: 0, to10: [], to20: [] });
      row.bots++;
      row.level += bot.level;
      row.score += scoreOf(bot);
      if (bot.at10) row.to10.push((bot.at10 - start) / 60000);
      if (bot.at20) row.to20.push((bot.at20 - start) / 60000);
    }
    bump(led, bots.reduce((best, bot) => (scoreOf(bot) > scoreOf(best) ? bot : best)).cls);
  }
  const mean = (list) => (list.length ? (list.reduce((sum, x) => sum + x, 0) / list.length).toFixed(1) : '-');
  const head = ['class', 'chosen', 'ended', 'level', 'score', 'kos', 'deaths', 'xp/min', 'to 10', 'to 20', 'leader'];
  console.log(`${runs} runs of ${minutes} simulated minutes, ${FFA_BOTS} bots, full world`);
  console.log('kos, deaths and xp/min count what happened while a bot was that class; level, score and the minutes to level 10 and 20 are for bots that ended as that class');
  console.log(head.map((text) => pad(text, 9)).join(''));
  for (const cls of CLASS_KEYS) {
    const row = ended[cls] ?? { bots: 0, level: 0, score: 0, to10: [], to20: [] };
    const each = (n) => (row.bots ? (n / row.bots).toFixed(1) : '-');
    console.log([
      cls, total.chosen[cls] || 0, row.bots, each(row.level), row.bots ? Math.round(row.score / row.bots) : '-',
      total.kills[cls] || 0, total.deaths[cls] || 0, total.minutes[cls] ? Math.round((total.xp[cls] || 0) / total.minutes[cls]) : '-',
      mean(row.to10), mean(row.to20), percent((led[cls] || 0) / runs),
    ].map((text) => pad(text, 9)).join(''));
  }
  const tens = Object.values(total.minutes).reduce((sum, n) => sum + n, 0) / 10, rate = (n) => (n / tens).toFixed(2);
  const causes = Object.entries(total.causes).sort((a, b) => b[1] - a[1]), harm = Object.entries(total.harm).sort((a, b) => b[1] - a[1]);
  console.log(`deaths per 10 bot minutes: ${rate(causes.reduce((sum, [, n]) => sum + n, 0))}, by cause: ${causes.map(([cause, n]) => `${cause} ${rate(n)} (${n})`).join(', ')}`);
  console.log(`health bars lost per 10 bot minutes: ${harm.map(([cause, n]) => `${cause} ${rate(n)}`).join(', ')}`);
}

const SPOT_NEAR = [8, 15];
const SPOT_SAMPLES = 24;
let spotKinds = null;

function classifySpots() {
  const rows = spawnPoints.map((p) => {
    let wet = 0, trees = 0;
    for (let i = 0; i < SPOT_SAMPLES; i++) if (heightAt(scatter(p, SPOT_NEAR[1])) < SWIM.depth) wet++;
    for (const node of nodes) if (dist(p, node.p) <= SPOT_NEAR[1]) trees++;
    return { p, wet: wet / SPOT_SAMPLES, trees, hot: dist(p, lm.volcano) <= PLACES.volcano.radius * PLACE_SCALE + SPOT_NEAR[1] };
  });
  const dry = rows.filter((row) => row.wet === 0 && !row.hot), counts = dry.map((row) => row.trees).sort((a, b) => a - b);
  const sparse = counts[Math.floor(counts.length * 0.25)], dense = counts[Math.floor(counts.length * 0.75)];
  return {
    open: { centers: dry.filter((row) => row.trees <= sparse).map((row) => row.p), ring: SPOT_NEAR },
    water: { centers: rows.filter((row) => row.wet >= 0.25 && !row.hot).map((row) => row.p), ring: SPOT_NEAR },
    volcano: { centers: [lm.volcano], ring: [PLACES.volcano.radius * PLACE_SCALE + 2, PLACES.volcano.radius * PLACE_SCALE + 12] },
    trees: { centers: dry.filter((row) => row.trees >= dense).map((row) => row.p), ring: SPOT_NEAR },
  };
}

function arenaSpots(kind, n) {
  spotKinds ??= classifySpots();
  const { centers, ring: [near, far] } = spotKinds[kind];
  if (!centers.length) throw new Error(`seed ${SEED} has no ${kind} spots`);
  for (let tries = 0; tries < 400; tries++) {
    const center = pickOne(centers), ring = spawnPoints.filter((p) => dist(p, center) >= near && dist(p, center) <= far);
    const out = [];
    for (let i = 0; i < 60 && out.length < n; i++) {
      const p = pickOne(ring);
      if (p && out.every((q) => (n === 2 ? dist(p, q) >= DUEL_SPREAD[0] && dist(p, q) <= DUEL_SPREAD[1] : dist(p, q) >= 12))) out.push(p);
    }
    if (out.length === n) return out;
  }
  throw new Error(`seed ${SEED}: could not place ${n} fighters at ${kind}`);
}

function arenaGame({ fighters, spot, wild = false, limit = DUEL_LIMIT_S }) {
  resetArena();
  arena.wild = wild;
  if (wild) populateCritters();
  const bots = arenaSpots(spot, fighters.length).map((p, i) => duelist({ ...fighters[i], skill: skillNamed(fighters[i].skill) }, p));
  const order = [], start = clock.ms;
  while (clock.ms - start < limit * 1000) {
    step();
    for (const bot of bots) {
      if (!bot.dead || order.includes(bot)) continue;
      order.push(bot);
      bot.respawnAt = Infinity;
    }
    if (bots.length - order.length <= 1) break;
  }
  const alive = bots.filter((bot) => !order.includes(bot)), places = bots.map(() => 0);
  order.forEach((bot, i) => { places[bots.indexOf(bot)] = bots.length - i; });
  for (const bot of alive) places[bots.indexOf(bot)] = (1 + alive.length) / 2;
  return { seconds: r2((clock.ms - start) / 1000), places, kos: bots.map((bot) => bot.kos), dealt: bots.map((bot) => Math.round(bot.dealt)), hp: bots.map((bot) => (bot.dead ? 0 : r2(bot.hp / bot.maxHp))) };
}

function runArena() {
  const games = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (option('rng')) Math.random = mulberry32(Number(option('rng')));
  for (const game of games) console.log(JSON.stringify({ ...game, world: SEED, ...arenaGame(game) }));
}

export function runCli() {
  arena.world = CLI === 'ffa' || CLI === 'threat';
  const began = performance.now(), start = clock.ms;
  ({ duel: runDuel, matrix: runMatrix, gap: runGap, ffa: runFfa, arena: runArena, cards: runCards, threat: runThreat })[CLI]();
  const real = (performance.now() - began) / 1000, simulated = (clock.ms - start) / 1000;
  console.log(`seed ${SEED}: ${Math.round(simulated)} simulated seconds in ${real.toFixed(1)} real seconds, ${Math.round(simulated / real)} simulated seconds per real second`);
}

const GYM = {
  ffaRoles: ['learn', 'learn', 'learn', 'learn', 'learn', 'learn', 'past', 'past', 'base', 'base'],
  ffaSeconds: 360,
  headStarts: [1, 1, 1, 4, 8, 12, 16, 22],
  duelLevels: [1, 4, 8, 10, 14, 18, 20, 25, 30],
  duelGaps: [0, 0, 0, 0, -3, 3, -6, 6],
  duelFoes: ['base', 'learn', 'learn', 'past'],
  evalLevels: [6, 14, 24],
  focusShare: 0.5,
};
const gym = { kind: null, endAt: 0, pair: null, gamma: 0.995, brains: null };
const randomSkill = () => ({ aim: 2 + Math.random() * 7, dodge: 0.1 + Math.random() * 0.8, react: BOT_THINK_S + Math.random() * 0.2 });
const classesAt = (level) => CLASS_KEYS.filter((id) => CLASSES[id].tier === EVOLVE_LEVELS.filter((gate) => level >= gate).length);
const FOCUS = (option('focus') ?? '').split(',').filter(Boolean);
for (const id of FOCUS) if (!Object.hasOwn(CLASSES, id)) throw new Error(`unknown class ${id}`);
const FOCUS_LEVELS = GYM.duelLevels.filter((level) => classesAt(level).some((id) => FOCUS.includes(id)));
const gymFocused = () => FOCUS.length > 0 && Math.random() < GYM.focusShare;
const gymClass = (level, focused) => {
  const all = classesAt(level), mine = focused ? all.filter((id) => FOCUS.includes(id)) : [];
  return pickOne(mine.length ? mine : all);
};

function gymTruncate() {
  for (const bot of players.values()) {
    if (!bot.bot || bot.bot.step < 0) continue;
    const { slots, focus } = bot.bot, held = slots.slice();
    botSense(bot, clock.ms);
    held.forEach((thing, i) => {
      slots[i] = thing;
    });
    bot.bot.focus = focus;
    botClose(bot, 1, gym.gamma * forward(bot.bot.brain.net, sense));
  }
}

function gymFfa() {
  arena.world = true;
  resetArena();
  populateCritters();
  for (const role of shuffled(GYM.ffaRoles)) {
    const bot = addBot(clock.ms, gym.brains[role], randomSkill()), level = pickOne(GYM.headStarts);
    if (level === 1) continue;
    outfit(bot, gymClass(level, role === 'learn' && gymFocused()), level);
  }
  gym.endAt = clock.ms + GYM.ffaSeconds * 1000;
}

function gymDuel() {
  arena.world = false;
  resetArena();
  const focused = gymFocused(), level = pickOne(focused ? FOCUS_LEVELS : GYM.duelLevels), other = Math.max(1, Math.min(LEVEL_CAP, level + pickOne(GYM.duelGaps)));
  const [here, there] = duelSpots();
  const a = duelist({ cls: gymClass(level, focused), level, brain: gym.brains.learn, skill: randomSkill() }, here);
  const b = duelist({ cls: pickOne(classesAt(other)), level: other, brain: gym.brains[pickOne(GYM.duelFoes)], skill: randomSkill() }, there);
  gym.pair = [a, b];
  gym.endAt = clock.ms + DUEL_LIMIT_S * 1000;
}

function bookRoom(cap) {
  book.n = 0;
  if (book.cap >= cap) return;
  Object.assign(book, {
    cap, obs: new Float32Array(cap * N_IN), mask: new Uint8Array(cap * N_LOGITS), acts: new Uint8Array(cap * N_HEADS),
    logp: new Float32Array(cap), val: new Float32Array(cap), rew: new Float32Array(cap), done: new Uint8Array(cap), next: new Int32Array(cap),
    adv: new Float32Array(cap), ret: new Float32Array(cap),
  });
}

function gymRollout({ w, past, base, samples, gamma, lambda }, kind) {
  gym.brains ??= { learn: { net: makeNet(w), record: true, sharp: 1 }, past: { net: makeNet(past), record: false, sharp: 1 }, base: { net: makeNet(base), record: false, sharp: 1 } };
  setWeights(gym.brains.learn.net, w);
  setWeights(gym.brains.past.net, past);
  gym.gamma = gamma;
  bookRoom(samples + 2 * POPULATION);
  const began = clock.ms;
  if (gym.kind !== kind) {
    gym.kind = kind;
    if (kind === 'ffa') gymFfa();
    else gymDuel();
  }
  for (const bot of players.values()) Object.assign(bot.bot, { rew: 0, step: -1 });
  while (book.n < samples) {
    if (kind === 'ffa' && clock.ms >= gym.endAt) {
      gymTruncate();
      gymFfa();
    } else if (kind === 'duel' && (gym.pair[0].dead || gym.pair[1].dead || clock.ms >= gym.endAt)) {
      const stalled = !gym.pair[0].dead && !gym.pair[1].dead;
      for (const bot of gym.pair) botClose(bot, 1, stalled ? -REWARD.stall : 0);
      gymDuel();
    }
    step();
  }
  gymTruncate();
  const { n, rew, val, done, next, adv, ret, acts } = book;
  let reward = 0, ends = 0, mean = 0, spread = 0;
  for (let i = n - 1; i >= 0; i--) {
    const j = done[i] ? -1 : next[i];
    adv[i] = rew[i] + (j < 0 ? 0 : gamma * val[j]) - val[i] + (j < 0 ? 0 : gamma * lambda * adv[j]);
    ret[i] = adv[i] + val[i];
    reward += rew[i];
    ends += done[i];
    mean += adv[i] / n;
  }
  for (let i = 0; i < n; i++) spread += (adv[i] - mean) ** 2 / n;
  const scale = 1 / (Math.sqrt(spread) + 1e-8);
  for (let i = 0; i < n; i++) adv[i] = (adv[i] - mean) * scale;
  const picks = new Float64Array(N_LOGITS);
  for (let i = 0; i < n; i++) for (let h = 0; h < N_HEADS; h++) picks[HEAD_OFFSET[h] + acts[i * N_HEADS + h]]++;
  let returns = 0;
  for (let i = 0; i < n; i++) returns += ret[i] * ret[i];
  return { kind, n, reward, ends, returns, picks, seconds: (clock.ms - began) / 1000 };
}

function gymGrad({ w, epoch, mb, mbs, cfg }) {
  const { net } = gym.brains.learn, g = new Float64Array(net.w.length);
  const stats = { n: 0, policy: 0, value: 0, entropy: 0, kl: 0, clipped: 0 };
  setWeights(net, w);
  for (let i = 0; i < book.n; i++) {
    if ((Math.imul(i + epoch * 7919, 2654435761) >>> 16) % mbs !== mb) continue;
    accumulate(net, g, book.obs.subarray(i * N_IN, (i + 1) * N_IN), book.mask, i * N_LOGITS, book.acts, i * N_HEADS, book.logp[i], book.adv[i], book.ret[i], cfg, stats);
  }
  return { g: Float32Array.from(g), stats };
}

// `brains` lists weight sets; a side or seat names one by index.
function gymEval({ brains, kind, games, minutes, sides = [0, 1], sharps = [1, 1], skills = [BOT_SKILL, BOT_SKILL], seats }) {
  const nets = brains.map((w) => makeNet(w));
  const brain = (at, sharp) => ({ net: nets[at], record: false, sharp });
  gym.kind = null;
  if (kind === 'duel') {
    const levels = FOCUS.length ? GYM.evalLevels.filter((level) => classesAt(level).some((id) => FOCUS.includes(id))) : GYM.evalLevels;
    const rows = levels.map((level) => ({ level, wins: 0, losses: 0, draws: 0, seconds: 0 })), classes = {};
    arena.world = false;
    for (let game = 0; game < games; game++) {
      const row = rows[game % rows.length], cls = gymClass(row.level, FOCUS.length > 0), swap = game % 2;
      const spec = (k) => ({ cls, level: row.level, brain: brain(sides[k], sharps[k]), skill: skills[k] });
      const { winner, seconds } = playDuel(spec(swap), spec(1 - swap)), tally = (classes[cls] ??= { wins: 0, losses: 0, draws: 0 });
      const key = winner === null ? 'draws' : winner === swap ? 'wins' : 'losses';
      row.seconds += seconds;
      row[key]++;
      tally[key]++;
    }
    return { kind, rows, classes };
  }
  arena.world = true;
  resetArena();
  populateCritters();
  const mixed = kind === 'mix';
  const chairs = shuffled(mixed ? seats : Array.from({ length: FFA_BOTS }, (_, i) => i % 2));
  const bots = chairs.map((seat) => (mixed ? addBot(clock.ms, brain(seat.brain, seat.sharp), seat) : addBot(clock.ms, brain(sides[seat], sharps[seat]), skills[seat])));
  bots.forEach((bot) => Object.assign(bot.bot, { kos: 0, deaths: 0 }));
  for (const start = clock.ms; clock.ms - start < minutes * 60000;) step();
  const top = bots.reduce((best, bot) => (scoreOf(bot) > scoreOf(best) ? bot : best));
  const tally = (bot) => ({ n: 1, score: scoreOf(bot), level: bot.level, kos: bot.bot.kos, deaths: bot.bot.deaths, top: bot === top ? 1 : 0 });
  if (mixed) return { kind, rows: bots.map((bot, i) => ({ name: chairs[i].name, ...tally(bot) })) };
  const total = (seat, key) => bots.reduce((sum, bot, i) => sum + (chairs[i] === seat ? tally(bot)[key] : 0), 0) / (FFA_BOTS / 2);
  return { kind, top: chairs[bots.indexOf(top)], sides: [0, 1].map((seat) => ({ score: total(seat, 'score'), level: total(seat, 'level'), kos: total(seat, 'kos'), deaths: total(seat, 'deaths') })) };
}

export function runWorker() {
  const kind = option('kind');
  process.on('message', (msg) => {
    if (msg.t === 'rollout') process.send(gymRollout(msg, kind));
    else if (msg.t === 'grad') process.send(gymGrad(msg));
    else if (msg.t === 'eval') process.send(gymEval(msg));
    else if (msg.t === 'quit') process.exit(0);
  });
  process.send({ ready: true });
}
