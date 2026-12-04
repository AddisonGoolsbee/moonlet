#!/usr/bin/env node
// Trains bot brains (brain.js) by self-play PPO over pools of simulator workers (server.js --worker), on this machine and over ssh. Progress is measured against a fixed base brain.
import { fork, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { mulberry32 } from '../shared/world.js';
import { HEADS, HEAD_NAMES, N_WEIGHTS, readBrain, seedWeights, writeBrain } from '../brain.js';

const ROOT = path.join(import.meta.dirname, '..');
const SERVER = path.join(ROOT, 'server.js');
const SELF = path.join(ROOT, 'tools', 'train.js');
const [MODE] = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const num = (name, fallback) => Number(arg(name, fallback));
const fixed = (x, n = 3) => Number(x.toFixed(n));
const sum = (list, read = (x) => x) => list.reduce((total, x) => total + read(x), 0);
const STALL_MINUTES = num('stall-minutes', 10);
const GYM_FLAGS = ['focus', 'golems'].flatMap((name) => (arg(name) ? [`--${name}`, arg(name)] : []));

function frames(stream, onFrame) {
  let buf = Buffer.alloc(0);
  stream.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const size = buf.readUInt32LE(0);
      onFrame(v8.deserialize(buf.subarray(4, 4 + size)));
      buf = buf.subarray(4 + size);
    }
  });
}

function writeFrame(stream, msg) {
  const body = v8.serialize(msg), head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  stream.write(head);
  stream.write(body);
}

async function runPool() {
  const n = num('workers'), duels = Math.round(n * num('duel-share', 0.35)), base = num('seed', 1000);
  const workers = Array.from({ length: n }, (_, i) => {
    const kind = i < duels ? 'duel' : 'ffa';
    const worker = fork(SERVER, ['--worker', '--kind', kind, '--seed', String(base + i), ...GYM_FLAGS], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    worker.on('message', (msg) => worker.resolve(msg));
    worker.on('exit', (code) => {
      console.error(`worker ${i} (${kind}) exited ${code}`);
      process.exit(1);
    });
    return worker;
  });
  const ask = (worker, msg) => new Promise((resolve) => {
    worker.resolve = resolve;
    if (msg) worker.send(msg);
  });
  await Promise.all(workers.map((worker) => ask(worker, null)));
  let busy = Promise.resolve();
  frames(process.stdin, ({ id, body }) => {
    busy = busy.then(async () => {
      const replies = await Promise.all(workers.map((worker) => ask(worker, body)));
      if (body.t !== 'grad') return writeFrame(process.stdout, { id, replies });
      const g = new Float64Array(N_WEIGHTS), stats = {};
      for (const reply of replies) {
        for (let i = 0; i < N_WEIGHTS; i++) g[i] += reply.g[i];
        for (const [key, value] of Object.entries(reply.stats)) stats[key] = (stats[key] || 0) + value;
      }
      return writeFrame(process.stdout, { id, g, stats });
    });
  });
  process.stdin.on('end', () => {
    for (const worker of workers) {
      worker.removeAllListeners('exit');
      worker.kill();
    }
    process.exit(0);
  });
  writeFrame(process.stdout, { id: 0, ready: n });
}

function openPools() {
  const specs = arg('pools', `local:${Math.max(1, Math.floor(os.availableParallelism() * 0.75))}`).split(',');
  return Promise.all(specs.map((spec, k) => new Promise((resolve) => {
    const [host, count] = spec.split(':'), flags = ['pool', '--workers', count, '--seed', 1000 * (k + 1), '--duel-share', arg('duel-share', 0.35), ...GYM_FLAGS].join(' ');
    const child = host === 'local'
      ? spawn(process.execPath, [SELF, ...flags.split(' ')], { stdio: ['pipe', 'pipe', 'inherit'] })
      : spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', host, `cd ${arg('remote-dir', '~/packages/moonlet-train')} && exec nice -n 5 node tools/train.js ${flags}`], { stdio: ['pipe', 'pipe', 'inherit'] });
    const waiting = new Map();
    let nextId = 1;
    const pool = {
      host, workers: Number(count),
      ask: (body) => new Promise((done) => {
        const stall = setTimeout(() => {
          console.error(`pool ${host} gave no reply to ${body.t} in ${STALL_MINUTES} minutes, stopping`);
          process.exit(1);
        }, STALL_MINUTES * 60000);
        waiting.set(nextId, (msg) => {
          clearTimeout(stall);
          done(msg);
        });
        writeFrame(child.stdin, { id: nextId++, body });
      }),
      close: () => child.stdin.end(),
    };
    child.on('exit', (code) => {
      if (pool.closing) return;
      console.error(`pool ${host} exited ${code}`);
      process.exit(1);
    });
    frames(child.stdout, (msg) => {
      if (msg.ready) return resolve(pool);
      waiting.get(msg.id)(msg);
      return waiting.delete(msg.id);
    });
  })));
}

const askAll = async (pools, body) => (await Promise.all(pools.map((pool) => pool.ask(body)))).flatMap((msg) => msg.replies);

function closePools(pools) {
  for (const pool of pools) {
    pool.closing = true;
    pool.close();
  }
}

function duelSummary(replies) {
  const levels = {}, classes = {};
  for (const reply of replies) {
    for (const row of reply.rows) {
      const total = (levels[row.level] ??= { wins: 0, losses: 0, draws: 0, seconds: 0 });
      for (const key of Object.keys(total)) total[key] += row[key];
    }
    for (const [cls, row] of Object.entries(reply.classes)) {
      const total = (classes[cls] ??= { wins: 0, losses: 0, draws: 0 });
      for (const key of Object.keys(total)) total[key] += row[key];
    }
  }
  const out = { rate: 0, games: 0, levels: {}, classes: {} };
  for (const [cls, { wins, losses, draws }] of Object.entries(classes)) out.classes[cls] = { rate: fixed((wins + draws / 2) / (wins + losses + draws), 2), games: wins + losses + draws };
  for (const [level, { wins, losses, draws, seconds }] of Object.entries(levels)) {
    const games = wins + losses + draws;
    out.levels[level] = { rate: fixed((wins + draws / 2) / games), draws: fixed(draws / games), seconds: fixed(seconds / games, 1) };
    out.rate += (wins + draws / 2) / games / Object.keys(levels).length;
    out.games += games;
  }
  out.rate = fixed(out.rate);
  return out;
}

function ffaSummary(replies) {
  const logs = replies.map(({ sides }) => Math.log(Math.max(1, sides[0].score) / Math.max(1, sides[1].score)));
  const mean = sum(logs) / logs.length, sd = Math.sqrt(sum(logs, (x) => (x - mean) ** 2) / Math.max(1, logs.length - 1));
  const each = (seat, key) => fixed(sum(replies, (r) => r.sides[seat][key]) / replies.length, 2);
  return {
    matches: replies.length, ratio: fixed(Math.exp(mean)), ratioLow: fixed(Math.exp(mean - (1.96 * sd) / Math.sqrt(logs.length))),
    ratioHigh: fixed(Math.exp(mean + (1.96 * sd) / Math.sqrt(logs.length))), top: fixed(sum(replies, (r) => 1 - r.top) / replies.length),
    level: [each(0, 'level'), each(1, 'level')], kos: [each(0, 'kos'), each(1, 'kos')], deaths: [each(0, 'deaths'), each(1, 'deaths')],
  };
}

async function compare(pools, a, b, { games, minutes, sharps, skills }) {
  const match = { t: 'eval', brains: [a, b], sharps, skills };
  const duel = duelSummary(await askAll(pools, { ...match, kind: 'duel', games }));
  const ffa = minutes > 0 ? ffaSummary(await askAll(pools, { ...match, kind: 'ffa', minutes })) : null;
  return { duel, ffa };
}

async function train() {
  const dir = path.resolve(arg('dir', path.join(ROOT, 'tools', 'brains')));
  const cfg = {
    samples: num('samples', 3000), gamma: num('gamma', 0.995), lambda: num('lambda', 0.95), epochs: num('epochs', 3), mbs: num('mbs', 6),
    lr: num('lr', 5e-4), clip: num('clip', 0.2), entropy: num('entropy', 0.01), valueCoef: num('value-coef', 0.5), maxNorm: num('max-norm', 0.5),
    klStop: num('kl-stop', 0.03), evalEvery: num('eval-every', 10), evalGames: num('eval-games', 6), evalMinutes: num('eval-minutes', 6),
    leagueEvery: num('league-every', 10), leagueSize: num('league-size', 24),
  };
  const iters = num('iters', Infinity);
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'state.bin'), logFile = path.join(dir, 'log.jsonl');
  const state = fs.existsSync(stateFile) ? v8.deserialize(fs.readFileSync(stateFile)) : {
    iter: 0, steps: 0, w: arg('from') ? readBrain(arg('from')) : seedWeights(mulberry32(num('init-seed', 1))), base: readBrain(arg('base')),
    m: new Float64Array(N_WEIGHTS), v: new Float64Array(N_WEIGHTS), samples: 0, league: [], best: -Infinity,
  };
  if (!state.league.length) state.league.push(state.w.slice());
  const { w, m, v } = state;
  const log = (entry) => {
    fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    console.log(JSON.stringify(entry));
  };
  const save = () => {
    fs.writeFileSync(`${stateFile}.tmp`, v8.serialize(state));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
    writeBrain(path.join(dir, 'latest.json'), w, { iter: state.iter, samples: state.samples });
  };
  const pools = await openPools();
  const workers = sum(pools, (pool) => pool.workers);
  console.log(`training in ${dir} from iteration ${state.iter}, ${N_WEIGHTS} weights, ${workers} workers on ${pools.map((pool) => `${pool.host}:${pool.workers}`).join(' ')}, ${JSON.stringify(cfg)}`);
  const check = async () => {
    const began = performance.now();
    const { duel, ffa } = await compare(pools, w, state.base, { games: cfg.evalGames, minutes: cfg.evalMinutes });
    const fitness = duel.rate + (ffa ? 0.25 * Math.log(ffa.ratio) : 0), best = fitness > state.best;
    if (best) {
      state.best = fitness;
      writeBrain(path.join(dir, 'best.json'), w, { iter: state.iter, samples: state.samples, duel, ffa });
    }
    writeBrain(path.join(dir, `iter-${String(state.iter).padStart(5, '0')}.json`), w, { iter: state.iter, samples: state.samples, duel, ffa });
    const twin = Object.values(duelSummary(await askAll(pools, { t: 'eval', kind: 'duel', brains: [w, w], games: cfg.evalGames })).levels);
    const mirror = { draws: fixed(sum(twin, (row) => row.draws) / twin.length), seconds: fixed(sum(twin, (row) => row.seconds) / twin.length, 1) };
    log({ check: state.iter, samples: state.samples, duel, ffa, mirror, fitness: fixed(fitness), best, secs: fixed((performance.now() - began) / 1000, 1) });
  };
  if (state.iter === 0) await check();
  for (let done = 0; done < iters; done++) {
    const began = performance.now(), past = state.league[Math.floor(Math.random() * state.league.length)];
    const rolls = await askAll(pools, { t: 'rollout', w, past, base: state.base, samples: cfg.samples, gamma: cfg.gamma, lambda: cfg.lambda });
    const rolled = performance.now(), total = { n: 0, policy: 0, value: 0, entropy: 0, kl: 0, clipped: 0 };
    let rounds = 0, stop = false, norm = 0;
    for (let epoch = 0; epoch < cfg.epochs && !stop; epoch++) {
      for (let mb = 0; mb < cfg.mbs && !stop; mb++) {
        const parts = await Promise.all(pools.map((pool) => pool.ask({ t: 'grad', w, epoch, mb, mbs: cfg.mbs, cfg: { clip: cfg.clip, entropy: cfg.entropy, valueCoef: cfg.valueCoef } })));
        const n = sum(parts, (part) => part.stats.n), kl = sum(parts, (part) => part.stats.kl) / n;
        for (const part of parts) for (const key of Object.keys(total)) total[key] += part.stats[key];
        if (kl > cfg.klStop) {
          stop = true;
          break;
        }
        let square = 0;
        const g = new Float64Array(N_WEIGHTS);
        for (const part of parts) for (let i = 0; i < N_WEIGHTS; i++) g[i] += part.g[i] / n;
        for (let i = 0; i < N_WEIGHTS; i++) square += g[i] * g[i];
        norm = Math.sqrt(square);
        const shrink = Math.min(1, cfg.maxNorm / (norm + 1e-8)), t = ++state.steps;
        for (let i = 0; i < N_WEIGHTS; i++) {
          const gi = g[i] * shrink;
          m[i] = 0.9 * m[i] + 0.1 * gi;
          v[i] = 0.999 * v[i] + 0.001 * gi * gi;
          w[i] -= (cfg.lr * (m[i] / (1 - 0.9 ** t))) / (Math.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-5);
        }
        rounds++;
      }
    }
    const samples = sum(rolls, (roll) => roll.n), picks = new Float64Array(sum(HEADS));
    for (const roll of rolls) for (let i = 0; i < picks.length; i++) picks[i] += roll.picks[i];
    const kinds = {};
    for (const kind of ['ffa', 'duel']) {
      const mine = rolls.filter((roll) => roll.kind === kind), n = sum(mine, (roll) => roll.n);
      if (n) kinds[kind] = { reward: fixed((1000 * sum(mine, (roll) => roll.reward)) / n, 1), ends: fixed((1000 * sum(mine, (roll) => roll.ends)) / n, 1), simSeconds: Math.round(sum(mine, (roll) => roll.seconds)) };
    }
    const shares = {};
    let off = 0;
    HEADS.forEach((size, h) => {
      shares[HEAD_NAMES[h]] = Array.from(picks.subarray(off, off + size), (count) => fixed(count / samples, 2));
      off += size;
    });
    state.iter++;
    state.samples += samples;
    if (state.iter % cfg.leagueEvery === 0) {
      if (state.league.length >= cfg.leagueSize) state.league.splice(1 + Math.floor(Math.random() * (state.league.length - 1)), 1);
      state.league.push(w.slice());
    }
    log({
      iter: state.iter, samples: state.samples, rollSecs: fixed((rolled - began) / 1000, 1), gradSecs: fixed((performance.now() - rolled) / 1000, 1), rounds,
      kinds, value: fixed(total.value / total.n), returns: fixed(Math.sqrt(sum(rolls, (roll) => roll.returns) / samples)), entropy: fixed(total.entropy / total.n),
      kl: fixed(total.kl / total.n, 4), clipped: fixed(total.clipped / total.n), norm: fixed(norm), shares, at: new Date().toISOString(),
    });
    if (state.iter % cfg.evalEvery === 0) await check();
    if (state.iter % 5 === 0 || done === iters - 1) save();
  }
  save();
  closePools(pools);
}

const skillOf = (aim, dodge, react) => ({ aim: Number(aim), dodge: Number(dodge), react: Number(react) });
const told = (skill) => `aim error ${skill.aim} degrees, notices ${skill.dodge * 100}% of shots, thinks every ${skill.react * 1000} ms`;

async function evaluate() {
  const a = readBrain(arg('a')), b = readBrain(arg('b'));
  const skill = skillOf(arg('aim', 3), arg('dodge', 0.3), arg('react', 0.2)), other = skillOf(arg('aim-b', skill.aim), arg('dodge-b', skill.dodge), arg('react-b', skill.react));
  const sharps = [num('sharp', 1), num('sharp-b', 1)];
  const pools = await openPools();
  const began = performance.now();
  const { duel, ffa } = await compare(pools, a, b, { games: num('games', 12), minutes: num('minutes', 8), sharps, skills: [skill, other] });
  console.log(`${arg('a')} (A, ${told(skill)}, sharpness ${sharps[0]}) against ${arg('b')} (B, ${told(other)}, sharpness ${sharps[1]})`);
  console.log(`mirror duels, same class and level each side, ${duel.games} games: A wins ${Math.round(duel.rate * 100)}% (a draw counts as half)`);
  for (const [level, row] of Object.entries(duel.levels)) console.log(`  level ${level}: ${Math.round(row.rate * 100)}%, draws ${Math.round(row.draws * 100)}%, mean fight ${row.seconds} s`);
  console.log(`  by class: ${Object.entries(duel.classes).sort((x, y) => x[1].rate - y[1].rate).map(([cls, row]) => `${cls} ${Math.round(row.rate * 100)}%`).join(', ')}`);
  if (ffa) {
    console.log(`free for all, 5 a side, ${ffa.matches} matches: A's score is ${ffa.ratio}x B's (95% CI ${ffa.ratioLow} to ${ffa.ratioHigh}), A has the top scorer in ${Math.round(ffa.top * 100)}%`);
    console.log(`  per bot: final level A ${ffa.level[0]} B ${ffa.level[1]}, knockouts A ${ffa.kos[0]} B ${ffa.kos[1]}, deaths A ${ffa.deaths[0]} B ${ffa.deaths[1]}`);
  }
  console.log(`${((performance.now() - began) / 1000).toFixed(1)} s`);
  closePools(pools);
}

// Plays lobbies seated like --mix and prints how each tier fares. A --tiers entry is name:aim:dodge:react:sharp:brain, where brain is a file.
async function tiers() {
  const files = [], table = Object.fromEntries(arg('tiers').split(',').map((text) => {
    const [name, aim, dodge, react, sharp, file] = text.split(':');
    if (!files.includes(file)) files.push(file);
    return [name, { name, ...skillOf(aim, dodge, react), sharp: Number(sharp), brain: files.indexOf(file) }];
  }));
  const brains = files.map((file) => readBrain(file)), seats = arg('mix').split(',').map((name) => table[name]);
  const pools = await openPools();
  const totals = {};
  for (const { rows } of await askAll(pools, { t: 'eval', kind: 'mix', brains, seats, minutes: num('minutes', 8) })) {
    for (const row of rows) {
      const total = (totals[row.name] ??= { n: 0, score: 0, level: 0, kos: 0, deaths: 0, top: 0 });
      for (const key of Object.keys(total)) total[key] += row[key];
    }
  }
  const lobbies = sum(Object.values(totals), (total) => total.top);
  console.log(`${lobbies} lobbies of ${seats.length} bots for ${num('minutes', 8)} minutes`);
  for (const [name, total] of Object.entries(totals)) {
    const each = (key) => (total[key] / total.n).toFixed(key === 'score' ? 0 : 2), tier = table[name];
    console.log(`  ${name.padEnd(8)} ${files[tier.brain]}, ${told(tier)}, sharpness ${tier.sharp}: score ${each('score')}, level ${each('level')}, knockouts ${each('kos')}, deaths ${each('deaths')}, top of the lobby ${((100 * total.top) / lobbies).toFixed(0)}% (${((100 * seats.filter((seat) => seat === tier).length) / seats.length).toFixed(0)}% of seats)`);
  }
  if (num('games', 0) > 0) {
    const base = table[arg('base')];
    for (const tier of Object.values(table)) {
      if (tier === base) continue;
      const duel = duelSummary(await askAll(pools, { t: 'eval', kind: 'duel', brains, sides: [tier.brain, base.brain], sharps: [tier.sharp, base.sharp], skills: [tier, base], games: num('games') }));
      console.log(`  ${tier.name} against ${base.name} in mirror duels: ${Math.round(duel.rate * 100)}% (${Object.entries(duel.levels).map(([level, row]) => `level ${level} ${Math.round(row.rate * 100)}%`).join(', ')})`);
    }
  }
  closePools(pools);
}

if (MODE === 'pool') await runPool();
else if (MODE === 'tiers') await tiers();
else if (MODE === 'run') await train();
else if (MODE === 'eval') await evaluate();
else {
  console.log('usage: node tools/train.js run --base brain.json [--from brain.json] [--dir tools/brains] [--pools local:48,host:48] [--iters n] [--samples 3000] [--focus class,class] [--golems n]');
  console.log('       node tools/train.js eval --a brain.json --b other.json [--pools ...] [--games 12] [--minutes 8] [--sharp 1] [--aim 3] [--dodge 0.3] [--react 0.2] [--sharp-b 1] [--aim-b 3] [--dodge-b 0.3] [--react-b 0.2] [--focus class,class]');
  console.log('       node tools/train.js tiers --tiers name:aim:dodge:react:sharp:brain.json,... --mix name,name,... [--base name --games 12] [--minutes 8]');
  process.exit(1);
}
