import { CRITTERS, EVENTS, TICK_MS, R, xpNeed } from '../shared/world.js';
import { option } from '../server/config.js';
import { arena, clock, critters, players, tally } from '../server/state.js';
import { nodes, spawnPoints, pickOne, advance, randomTangent, SENTINEL_SENSE } from '../server/planet.js';
import { spawnCritter, populateCritters, onLand, TOUCH_GAP_S } from '../server/critters.js';
import { classesAt } from '../server/progression.js';
import { HOUSE_BRAIN, addBot } from '../server/bots.js';
import { resetArena, step, skillNamed, duelist } from './cli.js';

// Turrets only ever belong to a player, and shards are never spawned.
const SKIPPED = ['turret', 'shard'];
const TYPES = Object.keys(CRITTERS).filter((type) => !SKIPPED.includes(type));
const SETUP = {
  sentinel: () => ({ sense: SENTINEL_SENSE }),
  warden: (p) => ({ temp: true, anchor: p }),
  golden: () => ({ temp: true, life: EVENTS.gold.life }),
};
const FIGHT_LIMIT_S = 90;
const WORLD_BOTS = 10;
// Hostile critters leave players below level 3 alone until hit, so threat averages the levels from 3 up.
const ARMED = 3;

function attacks(def) {
  const out = [];
  if (def.touch) out.push({ hit: def.touch, every: TOUCH_GAP_S });
  if (def.shoot) out.push({ hit: def.shoot.damage, every: def.shoot.every, burst: def.shoot.burst });
  if (def.slam) out.push({ hit: def.slam.damage, every: def.slam.every + def.slam.wind });
  if (def.charge) out.push({ hit: def.charge.damage, every: def.charge.every + def.charge.wind + def.charge.seconds });
  if (def.fuse) out.push({ hit: def.fuse.damage, every: Infinity });
  return out;
}
const biggestHit = (def) => Math.max(0, ...attacks(def).map((a) => a.hit));
const peakDps = (def) => Math.max(0, ...attacks(def).map((a) => (a.hit * (a.burst ?? 1)) / a.every));

function spots(gap) {
  for (;;) {
    const here = pickOne(spawnPoints), there = advance(here, randomTangent(here), gap / R);
    if (onLand(there)) return [here, there];
  }
}

function fight(type, level, skill, gap) {
  resetArena();
  arena.world = false;
  for (const node of nodes) Object.assign(node, { hp: 0, respawnAt: Infinity });
  const [here, there] = spots(gap);
  const bot = duelist({ cls: pickOne(classesAt(level)), level, skill }, here);
  const critter = spawnCritter(type, there, SETUP[type]?.(there) ?? {}), start = clock.ms;
  while (!bot.dead && critters.has(critter.id) && clock.ms - start < FIGHT_LIMIT_S * 1000) step();
  return {
    died: bot.dead, killed: critter.by === bot.id, popped: critter.by === 0 && critter.fuseAt > 0,
    seconds: (clock.ms - start) / 1000, bars: tally.harm[`a ${type}`] || 0, xp: CRITTERS[type].xp * bot.stats.xpGain,
  };
}

function headToHead(types, levels, runs, skill, gap) {
  const out = {};
  for (const type of types) {
    out[type] = {};
    for (const level of levels) {
      const sum = { died: 0, killed: 0, popped: 0, bars: 0, killSeconds: 0, xp: 0 };
      for (let run = 0; run < runs; run++) {
        const r = fight(type, level, skill, gap);
        sum.died += r.died;
        sum.killed += r.killed;
        sum.popped += r.popped;
        sum.bars += r.bars;
        sum.xp += r.xp;
        if (r.killed) sum.killSeconds += r.seconds;
      }
      out[type][level] = {
        died: sum.died / runs, killed: sum.killed / runs, popped: sum.popped / runs, bars: sum.bars / runs,
        killSeconds: sum.killed ? sum.killSeconds / sum.killed : NaN, xp: sum.xp / runs, share: sum.xp / runs / xpNeed(level),
      };
    }
  }
  return out;
}

function worldRun(minutes, skill, total) {
  resetArena();
  arena.world = true;
  populateCritters();
  const bots = Array.from({ length: WORLD_BOTS }, () => addBot(clock.ms, HOUSE_BRAIN, skill));
  const live = new Map(), start = clock.ms, dt = TICK_MS / 1000, row = (type) => (total.types[type] ??= { spawned: 0, minutes: 0, killed: 0, popped: 0, gone: 0 });
  let levelMinutes = 0;
  while (clock.ms - start < minutes * 60000) {
    step();
    for (const critter of critters.values()) {
      if (critter.owner !== 0) continue;
      if (!live.has(critter.id)) {
        live.set(critter.id, critter);
        row(critter.type).spawned++;
      }
      row(critter.type).minutes += dt / 60;
    }
    for (const [id, critter] of live) {
      if (critters.has(id)) continue;
      live.delete(id);
      const r = row(critter.type);
      if (critter.by > 0 && players.has(critter.by)) r.killed++;
      else if (critter.by === 0 && critter.fuseAt > 0) r.popped++;
      else r.gone++;
    }
    for (const bot of bots) levelMinutes += (bot.level * dt) / 60;
  }
  for (const type of Object.keys(total.types)) {
    total.harm[type] = (total.harm[type] || 0) + (tally.harm[`a ${type}`] || 0);
    total.deaths[type] = (total.deaths[type] || 0) + (tally.causes[`a ${type}`] || 0);
  }
  total.botMinutes += WORLD_BOTS * minutes;
  total.levelMinutes += levelMinutes;
  total.allDeaths += Object.values(tally.causes).reduce((sum, n) => sum + n, 0);
  total.allHarm += Object.values(tally.harm).reduce((sum, n) => sum + n, 0);
}

const fixed = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '-');
const pct = (n) => (Number.isFinite(n) ? `${Math.round(n * 100)}%` : '-');
const cols = (cells, widths) => cells.map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i]) : String(cell).padStart(widths[i]))).join(' ');

export function runCritters() {
  const runs = Number(option('runs') ?? 100), worlds = Number(option('worlds') ?? 100), minutes = Number(option('minutes') ?? 15);
  const levels = (option('levels') ?? '1,5,10,20').split(',').map(Number), gap = Number(option('near') ?? 12);
  const skillName = option('skill') ?? 'human', skill = skillNamed(skillName), part = option('part') ?? 'both';
  const types = (option('only') ?? TYPES.join(',')).split(',');
  for (const type of types) if (!TYPES.includes(type)) throw new Error(`unknown critter ${type}, expected ${TYPES.join(', ')}`);
  if (!['both', 'fights', 'world'].includes(part)) throw new Error('--part takes both, fights or world');
  console.log(`critters measured: ${types.join(', ')}; skipped: ${SKIPPED.join(', ')} (player owned or never spawned)`);

  let h2h = null;
  if (part !== 'world') {
    h2h = headToHead(types, levels, runs, skill, gap);
    console.log(`\nhead to head: one bot at ${skillName} skill, random legal class and cards, against one critter ${gap} units away on open ground (trees and rocks cleared), ${runs} fights per cell, ${FIGHT_LIMIT_S} s limit`);
    console.log('died: the critter knocked the bot out; killed: the bot killed it; bars: health bars the bot lost per fight; ttk: mean seconds to kill when it did; xp: share of a level the kill pays');
    const w = [9, 5, 6, 7, 7, 6, 6, 6];
    console.log(cols(['critter', 'level', 'died', 'killed', 'popped', 'bars', 'ttk', 'xp'], w));
    for (const type of types) {
      for (const level of levels) {
        const c = h2h[type][level];
        console.log(cols([type, level, pct(c.died), pct(c.killed), CRITTERS[type].fuse ? pct(c.popped) : '', fixed(c.bars), fixed(c.killSeconds, 1), pct(c.share)], w));
      }
    }
  }

  let world = null;
  if (part !== 'fights') {
    world = { types: {}, harm: {}, deaths: {}, botMinutes: 0, levelMinutes: 0, allDeaths: 0, allHarm: 0 };
    for (let run = 0; run < worlds; run++) worldRun(minutes, skill, world);
    console.log(`\nworld: ${worlds} runs of ${minutes} minutes, ${WORLD_BOTS} bots at ${skillName} skill from level 1 (mean level ${fixed(world.levelMinutes / world.botMinutes, 1)}), events on`);
    console.log(`all causes: ${fixed((world.allDeaths * 10) / world.botMinutes)} deaths and ${fixed((world.allHarm * 10) / world.botMinutes)} health bars lost per 10 bot minutes`);
    console.log('per critter: spawned per run, mean minutes alive, health bars dealt per critter minute and per critter, player deaths per 100 spawned, and how they left');
    console.log('xp/bar: base experience players took from killing it per health bar it dealt; bars/10m and kos/10m: health bars and deaths it costs each bot per 10 minutes');
    const w = [9, 8, 6, 9, 8, 9, 7, 7, 7, 8, 9, 8];
    console.log(cols(['critter', 'spawned', 'life', 'bars/min', 'bars/ea', 'kos/100', 'killed', 'popped', 'gone', 'xp/bar', 'bars/10m', 'kos/10m'], w));
    for (const type of types) {
      const r = world.types[type];
      if (!r) {
        console.log(cols([type, 0, '-', '-', '-', '-', '-', '-', '-', '-'], w));
        continue;
      }
      const left = r.killed + r.popped + r.gone;
      console.log(cols([
        type, fixed(r.spawned / worlds, 1), fixed(r.minutes / r.spawned, 1), fixed(world.harm[type] / r.minutes, 3), fixed(world.harm[type] / r.spawned, 3),
        fixed((100 * world.deaths[type]) / r.spawned), pct(r.killed / left), CRITTERS[type].fuse ? pct(r.popped / left) : '', pct(r.gone / left),
        world.harm[type] > 0.005 ? Math.round((r.killed * CRITTERS[type].xp) / world.harm[type]) : '-', fixed((world.harm[type] * 10) / world.botMinutes, 3), fixed((world.deaths[type] * 10) / world.botMinutes, 3),
      ], w));
    }
  }

  const armed = levels.filter((level) => level >= ARMED);
  const threat = (type) => (h2h && armed.length ? armed.reduce((sum, level) => sum + h2h[type][level].bars, 0) / armed.length : NaN);
  const rows = types.map((type) => {
    const def = CRITTERS[type], t = threat(type), r = world?.types[type];
    const ttk = h2h && armed.length ? armed.reduce((sum, level) => sum + (h2h[type][level].killSeconds || 0), 0) / armed.length : NaN;
    return {
      type, def, t, ttk, dps: peakDps(def), hit: biggestHit(def),
      perMin: r ? world.harm[type] / r.minutes : NaN, kos: r ? (100 * world.deaths[type]) / r.spawned : NaN,
    };
  }).sort((a, b) => (Number.isFinite(a.t) ? b.t - a.t : b.perMin - a.perMin));
  console.log(`\nsummary, ranked by threat: health bars a bot loses fighting one alone, mean over levels ${armed.join(', ') || '-'}`);
  console.log('dps: damage per second if every attack lands; xp/bar: experience per health bar of threat; bars/khp: threat per 1000 hit points; xp/s: experience per second spent killing it');
  const w = [9, 5, 4, 6, 6, 6, 7, 7, 7, 8, 8, 9, 6];
  console.log(cols(['critter', 'hp', 'hit', 'dps', 'speed', 'xp', 'threat', 'ttk', 'xp/bar', 'bars/khp', 'xp/s', 'bars/min', 'kos'], w));
  for (const { type, def, t, ttk, dps, hit, perMin, kos } of rows) {
    console.log(cols([
      type, def.hp, hit, fixed(dps, 1), def.speed, def.xp, fixed(t), fixed(ttk, 1), t > 0.005 ? Math.round(def.xp / t) : '-', fixed((1000 * t) / def.hp), fixed(def.xp / ttk, 1),
      fixed(perMin, 3), fixed(kos),
    ], w));
  }
}
