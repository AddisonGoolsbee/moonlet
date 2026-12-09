import { EVENTS, TICK_MS } from '../shared/world.js';
import { option } from '../server/config.js';
import { clock, players, state, tally, critters } from '../server/state.js';
import { populateCritters } from '../server/critters.js';
import { events, becomeMoon } from '../server/events.js';
import { HOUSE_BRAIN, addBot } from '../server/bots.js';
import { resetArena, step, skillNamed } from './cli.js';

const BOTS = 10;
const WARMUP_MIN = 6;
const LIMIT_S = 180;
const BASELINE_S = 60;
const PILOT = 'the pilot';
const GIANT = 'the giant';

function board(bot) {
  state.ship = { state: 3, p: bot.p, pilot: bot.id, left: 0, fuel: EVENTS.ship.fuel, rayLeft: 0, rayIn: 0, warden: null };
  Object.assign(bot, { piloting: 'ship', air: null, y: 0, fireAt: 0, actAt: 0 });
}

const queue = (name) => () => Object.assign(events, { order: [name], index: 0, wait: 0 });

const SCENARIOS = {
  none: { start() {}, running: (t) => t < BASELINE_S },
  swarm: { start: queue('swarm'), running: (t) => t < BASELINE_S },
  ufo: { start: (bot) => board(bot), running: () => state.ship !== null },
  ascend: { start: (bot) => becomeMoon(bot, clock.ms), running: () => state.boss !== null },
};
for (const name of EVENTS.cycle) {
  SCENARIOS[name] ??= {
    start: queue(name),
    running: (t) => t < TICK_MS / 1000 * 2 || events.active === name || (name === 'ship' && state.ship !== null) || (name === 'moon' && state.boss !== null),
  };
}

function trial(name, skill) {
  resetArena();
  populateCritters();
  const bots = Array.from({ length: BOTS }, () => addBot(clock.ms, HOUSE_BRAIN, skill));
  events.wait = Infinity;
  const warm = clock.ms;
  while (clock.ms - warm < WARMUP_MIN * 60000) step();
  const scenario = SCENARIOS[name], pilot = bots.find((bot) => !bot.dead) ?? bots[0];
  const before = { harm: { ...tally.harm }, causes: { ...tally.causes } }, seen = new WeakSet();
  for (const pl of players.values()) for (const hit of pl.hits) seen.add(hit);
  const harm = {}, deaths = {}, start = clock.ms, pilotKos = pilot.kos;
  const hurtBy = new Set();
  let level = 0;
  for (const bot of bots) level += bot.level;
  scenario.start(pilot);
  const flying = () => pilot.piloting;
  let flew = 0, boss = null, giant = null, giantKos = 0, giantFell = false, lava = null, lavaHp = 0;
  while (scenario.running((clock.ms - start) / 1000) && clock.ms - start < LIMIT_S * 1000) {
    const wasFlying = flying();
    boss = state.boss ?? boss;
    step();
    if (!giant && state.timed?.k === 'giant' && state.timed.target) {
      giant = players.get(state.timed.target);
      giantKos = giant.kos;
    }
    if (giant && giant.dead && state.timed?.k === 'giant') giantFell = true;
    if (!lava && state.timed?.k === 'lavagolem') {
      lava = critters.get(state.timed.target);
      lavaHp = state.timed.hp;
    }
    if (wasFlying) flew += TICK_MS / 1000;
    for (const pl of players.values()) {
      for (const hit of pl.hits) {
        if (seen.has(hit)) continue;
        seen.add(hit);
        if (hit.by === pilot.id && wasFlying) {
          harm[PILOT] = (harm[PILOT] || 0) + hit.n / pl.maxHp;
          hurtBy.add(pl.id);
        }
      }
    }
  }
  const seconds = (clock.ms - start) / 1000;
  for (const [cause, n] of Object.entries(tally.harm)) harm[cause] = (harm[cause] || 0) + n - (before.harm[cause] || 0);
  for (const [cause, n] of Object.entries(tally.causes)) deaths[cause] = (deaths[cause] || 0) + n - (before.causes[cause] || 0);
  if (flew) {
    deaths[PILOT] = pilot.kos - pilotKos;
    deaths['a player'] -= deaths[PILOT];
  }
  if (harm[PILOT]) harm['a player'] -= harm[PILOT];
  if (giant) {
    deaths[GIANT] = giant.kos - giantKos;
    deaths['a player'] -= deaths[GIANT];
  }
  const lavaFell = lava !== null && lavaHp - [...lava.hits.values()].reduce((sum, n) => sum + n, 0) < 1;
  return { seconds, harm, deaths, level: level / BOTS, flew, hurt: hurtBy.size, moonLeft: boss && Math.max(0, boss.hp) / boss.maxHp, giantFell, lavaFell };
}

const fixed = (n, d = 2) => n.toFixed(d);

export function runThreat() {
  const runs = Number(option('runs') ?? 100), skill = skillNamed(option('skill') ?? 'human');
  const names = (option('only') ?? Object.keys(SCENARIOS).join(',')).split(',');
  for (const name of names) if (!Object.hasOwn(SCENARIOS, name)) throw new Error(`unknown scenario ${name}, expected ${Object.keys(SCENARIOS).join(', ')}`);
  console.log(`${runs} runs per scenario, ${BOTS} bots at ${option('skill') ?? 'human'} skill, ${WARMUP_MIN} minutes of play before each scenario`);
  console.log('per run: seconds the scenario lasted, deaths and health bars lost by cause (summed over all bots)');
  for (const name of names) {
    const sum = { seconds: 0, harm: {}, deaths: {}, level: 0, flew: 0, hurt: 0, downed: 0, fell: 0, moonLeft: 0 };
    for (let run = 0; run < runs; run++) {
      const r = trial(name, skill);
      sum.seconds += r.seconds;
      sum.level += r.level;
      sum.flew += r.flew;
      sum.hurt += r.hurt;
      if (r.moonLeft !== null) sum.moonLeft += r.moonLeft;
      if (r.moonLeft === 0) sum.downed++;
      if (r.giantFell || r.lavaFell) sum.fell++;
      for (const key of ['harm', 'deaths']) for (const [cause, n] of Object.entries(r[key])) sum[key][cause] = (sum[key][cause] || 0) + n;
    }
    const causes = [...new Set([...Object.keys(sum.harm), ...Object.keys(sum.deaths)])]
      .map((cause) => [cause, (sum.deaths[cause] || 0) / runs, (sum.harm[cause] || 0) / runs])
      .filter(([, d, h]) => d > 0.005 || h > 0.005)
      .sort((a, b) => b[2] - a[2]);
    const extra = [
      name === 'ufo' || name === 'ascend' ? `, flew ${fixed(sum.flew / runs, 1)} s, pilot hurt ${fixed(sum.hurt / runs, 1)} bots` : '',
      name === 'ascend' || name === 'moon' ? `, players brought the moon down in ${sum.downed} of ${runs} runs and left it ${fixed((100 * sum.moonLeft) / runs, 0)}% health on average` : '',
      name === 'giant' ? `, the giant fell in ${sum.fell} of ${runs} runs` : '',
      name === 'lavagolem' ? `, players brought the lava golem down in ${sum.fell} of ${runs} runs` : '',
    ].join('');
    console.log(`\n${name}: ${fixed(sum.seconds / runs, 1)} s, mean level ${fixed(sum.level / runs, 1)}${extra}`);
    for (const [cause, d, h] of causes) console.log(`  ${cause.padEnd(18)} deaths ${fixed(d).padStart(6)}   bars ${fixed(h).padStart(6)}   deaths/min ${fixed((d * 60) / (sum.seconds / runs)).padStart(6)}`);
  }
}
