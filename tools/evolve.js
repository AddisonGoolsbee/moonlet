#!/usr/bin/env node
// Evolves bot brains (brain.js) with antithetic evolution strategies over headless --ffa matches, and pits a brain against the scripted bots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mulberry32 } from '../shared/world.js';
import { N_WEIGHTS, brainFile, readBrain, seedWeights } from '../brain.js';

const ROOT = path.join(import.meta.dirname, '..');
const SERVER = path.join(ROOT, 'server.js');
const [MODE] = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const num = (name, fallback) => Number(arg(name, fallback));
const JOBS = num('jobs', os.availableParallelism());
const LOBBY = 10;
const FITNESS = { score: 1, kos: 0.05, deaths: 0.05, alive: 0.5 };
const TRAIN_SEED = 1e6;
const CHECK_SEED = 9e5;
const EVAL_SEED = 5e5;

function match(lineup, seed, minutes) {
  return new Promise((resolve, reject) => {
    const args = [SERVER, '--ffa', String(minutes), '--runs', '1', '--seed', String(seed), '--lineup', '-', '--json'];
    const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0
      ? resolve(JSON.parse(out.split('\n').find((line) => line.startsWith('{'))).bots)
      : reject(new Error(`match on seed ${seed} exited ${code}`))));
    child.stdin.end(JSON.stringify(lineup));
  });
}

async function pool(tasks) {
  const results = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, tasks.length) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  }));
  return results;
}

function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function gaussians(random, n) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = Math.sqrt(-2 * Math.log(1 - random())), a = 2 * Math.PI * random();
    out[i] = r * Math.cos(a);
    if (i + 1 < n) out[i + 1] = r * Math.sin(a);
  }
  return out;
}

const value = (bot) => (bot.score + bot.earned) / 2;
const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
const sd = (list) => Math.sqrt(list.reduce((sum, x) => sum + (x - mean(list)) ** 2, 0) / (list.length - 1));
const tCrit = (df) => 1.96 + (1.96 ** 3 + 1.96) / (4 * df) + (5 * 1.96 ** 5 + 16 * 1.96 ** 3 + 3 * 1.96) / (96 * df * df);
const fixed = (x, n = 3) => Number(x.toFixed(n));

function wilson(wins, n) {
  const z = 1.96, p = wins / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [mid - half, mid + half];
}

function fitness(bot, refs, minutes) {
  const ref = (key) => mean(refs.map((r) => r[key]));
  const share = (bot.alive - ref('alive')) / (minutes * 60);
  return FITNESS.score * (value(bot) / Math.max(1, mean(refs.map(value)))) + FITNESS.kos * (bot.kos - ref('kos'))
    - FITNESS.deaths * (bot.deaths - ref('deaths')) + FITNESS.alive * share;
}

function centeredRanks(list) {
  const order = list.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), out = new Array(list.length);
  order.forEach(([, i], rank) => { out[i] = rank / (list.length - 1) - 0.5; });
  return out;
}

async function headToHead(a, b, seeds, minutes) {
  const tasks = seeds.map((seed) => async () => {
    const seats = shuffle([...Array(LOBBY / 2).fill(0), ...Array(LOBBY / 2).fill(1)], mulberry32(seed));
    return match({ brains: [a, b], seats }, seed, minutes);
  });
  return (await pool(tasks)).map((bots) => {
    const side = (k) => bots.filter((bot) => bot.seat === k);
    const sum = (k, key) => mean(side(k).map((bot) => bot[key]));
    const top = bots.reduce((best, bot) => (bot.score > best.score ? bot : best));
    return {
      a: mean(side(0).map(value)), b: mean(side(1).map(value)), top: top.seat,
      kosA: sum(0, 'kos'), kosB: sum(1, 'kos'), deathsA: sum(0, 'deaths'), deathsB: sum(1, 'deaths'),
    };
  });
}

function summarize(rows) {
  const logs = rows.map((r) => Math.log(Math.max(1, r.a) / Math.max(1, r.b))), n = rows.length;
  const wins = rows.filter((r) => r.a > r.b).length, tops = rows.filter((r) => r.top === 0).length;
  const half = n > 1 ? (tCrit(n - 1) * sd(logs)) / Math.sqrt(n) : Infinity;
  return {
    matches: n, ratio: fixed(Math.exp(mean(logs))), ratioCI: [fixed(Math.exp(mean(logs) - half)), fixed(Math.exp(mean(logs) + half))],
    winRate: fixed(wins / n), winCI: wilson(wins, n).map((x) => fixed(x)), topRate: fixed(tops / n), topCI: wilson(tops, n).map((x) => fixed(x)),
    kos: [fixed(mean(rows.map((r) => r.kosA)), 2), fixed(mean(rows.map((r) => r.kosB)), 2)],
    deaths: [fixed(mean(rows.map((r) => r.deathsA)), 2), fixed(mean(rows.map((r) => r.deathsB)), 2)],
    logEdge: mean(logs),
  };
}

function writeJson(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}

async function train() {
  const dir = path.resolve(arg('dir', path.join(ROOT, 'tools', 'brains')));
  const cfg = {
    pop: num('pop', 48), seeds: num('seeds', 4), minutes: num('minutes', 8), cands: num('cands', 4),
    sigma: num('sigma', 0.1), lr: num('lr', 0.02), decay: num('decay', 0.005), checkEvery: num('check-every', 5), checks: num('checks', 24),
  };
  const gens = num('gens', Infinity);
  if (cfg.pop % 2 || cfg.pop % cfg.cands || cfg.cands > LOBBY - 2) throw new Error('--pop must be even and a multiple of --cands, and --cands at most 8');
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'state.json'), logFile = path.join(dir, 'log.jsonl');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {
    gen: 0, theta: Array.from(arg('from') ? readBrain(arg('from')) : seedWeights(mulberry32(num('init-seed', 1)))),
    m: Array(N_WEIGHTS).fill(0), v: Array(N_WEIGHTS).fill(0), bestEdge: null, bestGen: -1,
  };
  const theta = Float64Array.from(state.theta), m = Float64Array.from(state.m), v = Float64Array.from(state.v);
  const log = (entry) => {
    fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    console.log(JSON.stringify(entry));
  };
  const reserve = LOBBY - cfg.cands, refs = [Math.floor(reserve / 2), Math.ceil(reserve / 2)];
  console.log(`evolving in ${dir} from generation ${state.gen}, ${N_WEIGHTS} weights, ${JOBS} jobs, ${JSON.stringify(cfg)}`);
  const check = async (gen) => {
    const began = performance.now();
    const seeds = Array.from({ length: cfg.checks }, (_, k) => CHECK_SEED + k);
    const s = summarize(await headToHead(Array.from(theta), null, seeds, cfg.minutes));
    const better = state.bestEdge === null || s.logEdge > state.bestEdge;
    if (better) {
      Object.assign(state, { bestEdge: s.logEdge, bestGen: gen });
      writeJson(path.join(dir, 'best.json'), brainFile(theta, { gen, check: s }));
    }
    log({ check: gen, ...s, best: better, secs: fixed((performance.now() - began) / 1000, 1) });
  };
  if (state.gen === 0 && !fs.existsSync(logFile)) await check(0);
  for (let done = 0; done < gens; done++) {
    const gen = state.gen, began = performance.now(), random = mulberry32(gen * 7919 + 13), pairs = cfg.pop / 2;
    const eps = Array.from({ length: pairs }, () => gaussians(random, N_WEIGHTS));
    const cands = eps.flatMap((e) => [1, -1].map((sign) => Array.from(theta, (w, i) => w + sign * cfg.sigma * e[i])));
    const center = Array.from(theta);
    const tasks = [], scores = cands.map(() => []), edges = [];
    for (let k = 0; k < cfg.seeds; k++) {
      const seed = TRAIN_SEED + gen * 1000 + k, order = shuffle(cands.map((_, i) => i), random);
      for (let g = 0; g < order.length; g += cfg.cands) {
        const group = order.slice(g, g + cfg.cands);
        const seats = shuffle([...Array(refs[0]).fill(0), ...Array(refs[1]).fill(1), ...group.map((_, j) => 2 + j)], random);
        tasks.push(async () => {
          const bots = await match({ brains: [null, center, ...group.map((i) => cands[i])], seats }, seed, cfg.minutes);
          const ref = bots.filter((bot) => bot.seat < 2);
          for (const bot of bots) if (bot.seat >= 2) scores[group[bot.seat - 2]].push(fitness(bot, ref, cfg.minutes));
          const side = (k2) => mean(bots.filter((bot) => bot.seat === k2).map(value));
          edges.push(Math.log(Math.max(1, side(1)) / Math.max(1, side(0))));
        });
      }
    }
    await pool(tasks);
    const fits = scores.map(mean), ranks = centeredRanks(fits);
    const grad = new Float64Array(N_WEIGHTS);
    for (let p = 0; p < pairs; p++) {
      const w = ranks[2 * p] - ranks[2 * p + 1];
      for (let i = 0; i < N_WEIGHTS; i++) grad[i] += (w * eps[p][i]) / (pairs * cfg.sigma);
    }
    const t = gen + 1;
    let step = 0;
    for (let i = 0; i < N_WEIGHTS; i++) {
      const g = grad[i] - cfg.decay * theta[i];
      m[i] = 0.9 * m[i] + 0.1 * g;
      v[i] = 0.999 * v[i] + 0.001 * g * g;
      const d = (cfg.lr * (m[i] / (1 - 0.9 ** t))) / (Math.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-8);
      theta[i] += d;
      step += d * d;
    }
    Object.assign(state, { gen: gen + 1, theta: Array.from(theta), m: Array.from(m), v: Array.from(v), cfg });
    writeJson(stateFile, state);
    writeJson(path.join(dir, 'center.json'), brainFile(theta, { gen: gen + 1 }));
    log({
      gen, secs: fixed((performance.now() - began) / 1000, 1), matches: tasks.length, fitMean: fixed(mean(fits)), fitMax: fixed(Math.max(...fits)),
      fitMin: fixed(Math.min(...fits)), centerVsBaseline: fixed(Math.exp(mean(edges))), step: fixed(Math.sqrt(step), 4),
      norm: fixed(Math.sqrt(theta.reduce((sum, w) => sum + w * w, 0)), 2), at: new Date().toISOString(),
    });
    if (cfg.checkEvery > 0 && (gen + 1) % cfg.checkEvery === 0) {
      await check(gen + 1);
      writeJson(stateFile, state);
    }
  }
}

async function evaluate() {
  const a = readBrain(arg('brain')), b = arg('vs') ? readBrain(arg('vs')) : null;
  const matches = num('matches', 64), minutes = num('minutes', 10), base = num('seed', EVAL_SEED);
  const began = performance.now();
  const s = summarize(await headToHead(a, b, Array.from({ length: matches }, (_, k) => base + k), minutes));
  const pct = (x) => `${Math.round(x * 100)}%`, them = arg('vs') ?? 'scripted bots';
  console.log(`${arg('brain')} (A) v ${them} (B): ${matches} matches of ${minutes} simulated minutes, 5 bots a side, seeds ${base} to ${base + matches - 1}`);
  console.log(`A out-scores B on average in ${pct(s.winRate)} of matches (95% CI ${pct(s.winCI[0])} to ${pct(s.winCI[1])})`);
  console.log(`A has the top scorer in ${pct(s.topRate)} of matches (95% CI ${pct(s.topCI[0])} to ${pct(s.topCI[1])})`);
  console.log(`A's score is ${s.ratio}x B's, geometric mean over matches (95% CI ${s.ratioCI[0]} to ${s.ratioCI[1]})`);
  console.log(`per bot per match: knockouts A ${s.kos[0]} B ${s.kos[1]}, deaths A ${s.deaths[0]} B ${s.deaths[1]}`);
  console.log(`${((performance.now() - began) / 1000).toFixed(1)} s with ${JOBS} jobs`);
}

if (MODE === 'run') await train();
else if (MODE === 'eval') await evaluate();
else {
  console.log('usage: node tools/evolve.js run [--dir tools/brains] [--gens n] [--pop 48] [--seeds 4] [--minutes 8] [--cands 4] [--sigma 0.1] [--lr 0.02] [--check-every 5] [--checks 24] [--from brain.json] [--jobs n]');
  console.log('       node tools/evolve.js eval --brain file.json [--vs other.json] [--matches 64] [--minutes 10] [--seed 500000] [--jobs n]');
  process.exit(1);
}
