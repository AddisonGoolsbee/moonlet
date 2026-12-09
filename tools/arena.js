#!/usr/bin/env node
// Balance suite: runs bot duels and 4-player free-for-alls through server.js --arena across worlds, spawn spots, card builds and setups, then reports per class win rates with 95% intervals.
// node tools/arena.js duel --level 20 --games 48 --out d20.json    every tier-2 pair, 48 games per pair per variant
// node tools/arena.js ffa --level 10 --games 600 --out f10.json    600 four-player free-for-alls of random tier-1 mixes
// node tools/arena.js suite --out all.json                          duels and free-for-alls at levels 10 and 20
// node tools/arena.js report all.json [--vs before.json] [--matrix]
// --only a,b keeps duel pairs that include a listed class; --worlds, --spots, --cards none,random and --setups cold,ideal narrow the grid
// --skills sharp,human,rookie plays every game once per listed handicap (SKILLS in sim/cli.js); --jobs sets how many simulators run at once
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CLASSES, CLASS_KEYS, mulberry32 } from '../shared/world.js';

const [command = 'suite', ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? fallback : rest[i + 1];
};
const has = (name) => rest.includes(`--${name}`);
const list = (name, fallback) => flag(name, fallback).split(',').filter(Boolean);

const WORLDS = list('worlds', '11,23,37,41,53,67').map(Number);
const SPOTS = list('spots', 'open,water,volcano,trees');
const CARDS = list('cards', 'none,random');
const SETUPS = list('setups', 'cold,ideal');
const SKILLS = list('skills', 'human');
const JOBS = Number(flag('jobs', 6));
const ONLY = list('only', '');
const CHUNK = 120;
const FFA_SIZE = 4;
const FFA_LIMIT = 120;
const ROOT = new URL('..', import.meta.url).pathname;

export const tierOf = (level) => (level >= 20 ? 2 : level >= 10 ? 1 : 0);
export const classesAt = (level) => CLASS_KEYS.filter((id) => CLASSES[id].tier === tierOf(level));
const fighter = (cls, level, cards, setup, skill) => ({ cls, level, cards: cards === 'random', ideal: setup === 'ideal', skill });

export function pairGames(level, a, b, perVariant) {
  const games = [];
  for (const skill of SKILLS) {
    for (const cards of CARDS) {
      for (const setup of SETUPS) {
        for (let k = 0; k < perVariant; k++) {
          const pair = k % 2 ? [b, a] : [a, b];
          const world = WORLDS[Math.floor(k / 2) % WORLDS.length], spot = SPOTS[Math.floor(k / (2 * WORLDS.length)) % SPOTS.length];
          games.push({ world, game: { mode: 'duel', level, cards, setup, spot, skill, fighters: pair.map((cls) => fighter(cls, level, cards, setup, skill)) } });
        }
      }
    }
  }
  return games;
}

export function duelGames(level, perVariant) {
  const classes = classesAt(level), games = [];
  for (let i = 0; i < classes.length; i++) {
    for (let j = i + 1; j < classes.length; j++) {
      if (ONLY.length && !ONLY.includes(classes[i]) && !ONLY.includes(classes[j])) continue;
      games.push(...pairGames(level, classes[i], classes[j], perVariant));
    }
  }
  return games;
}

export function ffaGames(level, runs, member) {
  const classes = classesAt(level), random = mulberry32(level * 1000 + runs + (member ? classes.indexOf(member) + 1 : 0) * 7), games = [];
  for (let k = 0; k < runs; k++) {
    const pool = classes.filter((cls) => cls !== member), mix = member ? [member] : [];
    while (mix.length < FFA_SIZE) mix.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    const cards = CARDS[k % CARDS.length], setup = SETUPS[Math.floor(k / CARDS.length) % SETUPS.length];
    const world = WORLDS[Math.floor(k / (CARDS.length * SETUPS.length)) % WORLDS.length];
    const spot = SPOTS[Math.floor(k / (CARDS.length * SETUPS.length * WORLDS.length)) % SPOTS.length];
    for (const skill of SKILLS) games.push({ world, game: { mode: 'ffa', level, cards, setup, spot, skill, wild: true, limit: FFA_LIMIT, fighters: mix.map((cls) => fighter(cls, level, cards, setup, skill)) } });
  }
  return games;
}

function runChunk(world, rng, games, tune) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, MOONLET_TUNE: JSON.stringify(tune) };
    const child = spawn(process.execPath, ['server.js', '--arena', '--seed', String(world), '--rng', String(rng)], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', (code) => (code === 0 ? resolve(out.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line))) : reject(new Error(`world ${world} chunk exited ${code}`))));
    child.stdin.end(JSON.stringify(games));
  });
}

// specs carry an optional tune (parameter overrides) and salt (reseeds the games); games with the same tune share chunks.
export async function play(specs, quiet = false) {
  const groups = new Map();
  for (const { world, game, tune = {}, salt = 0 } of specs) {
    const key = `${world}|${salt}|${JSON.stringify(tune)}`;
    if (!groups.has(key)) groups.set(key, { world, salt, tune, games: [] });
    groups.get(key).games.push(game);
  }
  const chunks = [];
  for (const { world, salt, tune, games } of groups.values()) {
    for (let i = 0; i < games.length; i += CHUNK) chunks.push([world, world * 7919 + i + salt * 104729, games.slice(i, i + CHUNK), tune]);
  }
  const results = [];
  let next = 0, done = 0;
  const began = Date.now();
  await Promise.all(Array.from({ length: Math.min(JOBS, chunks.length) }, async () => {
    while (next < chunks.length) {
      const [world, rng, games, tune] = chunks[next++];
      results.push(...(await runChunk(world, rng, games, tune)));
      if (!quiet) process.stderr.write(`\r${++done}/${chunks.length} chunks, ${results.length} games, ${Math.round((Date.now() - began) / 1000)} s`);
    }
  }));
  if (!quiet) process.stderr.write('\n');
  return results;
}

const wilson = (p, n) => {
  if (!n) return [0, 0];
  const z = 1.96, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
};
const pct = (x) => `${Math.round(x * 100)}`;
const pad = (text, n) => String(text).padStart(n);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

// One record per fighter per game: score is the share of opponents it outlasted (a duel win is 1, a draw 0.5).
function records(results) {
  const out = [];
  for (const r of results) {
    const n = r.fighters.length;
    r.fighters.forEach((f, i) => {
      out.push({
        cls: f.cls, level: r.level, mode: r.mode, cards: r.cards, setup: r.setup, spot: r.spot, skill: r.skill, world: r.world,
        score: (n - r.places[i]) / (n - 1), first: r.places[i] === 1 ? 1 : 0, won: r.places[i] === 1 && r.mode === 'duel' && r.hp[1 - i] === 0,
        seconds: r.seconds, kos: r.kos[i], dealt: r.dealt[i], foes: r.fighters.filter((_, j) => j !== i).map((g) => g.cls),
      });
    });
  }
  return out;
}

function stat(rows) {
  const p = mean(rows.map((r) => r.score)), [lo, hi] = wilson(p, rows.length);
  const kills = rows.filter((r) => r.won);
  return { n: rows.length, p, lo, hi, ttk: mean(kills.map((r) => r.seconds)), kos: mean(rows.map((r) => r.kos)), dealt: mean(rows.map((r) => r.dealt)), first: mean(rows.map((r) => r.first)) };
}

const cell = (s) => (s.n ? `${pad(pct(s.p), 3)} ±${pad(pct((s.hi - s.lo) / 2), 2)}` : pad('-', 7));

function report(results, before) {
  const rows = records(results), old = before && records(before);
  const levels = [...new Set(rows.map((r) => r.level))].sort((a, b) => a - b);
  for (const level of levels) {
    const at = rows.filter((r) => r.level === level), was = old?.filter((r) => r.level === level);
    const classes = classesAt(level).filter((cls) => at.some((r) => r.cls === cls));
    const columns = [];
    for (const mode of ['duel', 'ffa']) {
      for (const cards of CARDS) {
        for (const setup of SETUPS) {
          const pick = (r) => r.mode === mode && r.cards === cards && r.setup === setup;
          if (at.some(pick)) columns.push({ name: `${mode} ${cards === 'none' ? 'bare' : 'cards'} ${setup}`, pick });
        }
      }
    }
    const games = new Set(results.filter((r) => r.level === level).map((r) => `${r.mode}`));
    console.log(`\nLevel ${level} (tier ${tierOf(level)}): win rate % ±95% half-width. Duel: share of games won, draw = half. FFA (${FFA_SIZE} players): share of opponents outlasted. ${[...games].map((m) => `${m} games ${results.filter((r) => r.level === level && r.mode === m).length}`).join(', ')}`);
    console.log(pad('class', 10) + columns.map((c) => pad(c.name, 18)).join('') + pad('combined', 10) + (was ? pad('before', 8) + pad('delta', 7) : '') + pad('duel TTK', 10) + pad('FFA 1st', 9) + pad('FFA KOs', 9));
    const combined = (set, cls) => mean(columns.map((c) => stat(set.filter((r) => r.cls === cls && c.pick(r))).p).filter((x) => !Number.isNaN(x)));
    for (const cls of classes) {
      const mine = at.filter((r) => r.cls === cls), now = combined(at, cls), then = was && combined(was, cls);
      const duel = stat(mine.filter((r) => r.mode === 'duel')), ffa = stat(mine.filter((r) => r.mode === 'ffa'));
      const flagged = now < 0.42 || now > 0.58 ? ' !' : '  ';
      console.log(pad(cls, 10) + columns.map((c) => pad(cell(stat(mine.filter(c.pick))), 18)).join('') + pad(pct(now) + flagged, 10)
        + (was ? pad(then === undefined || Number.isNaN(then) ? '-' : pct(then), 8) + pad(Number.isNaN(then) ? '' : `${now - then >= 0 ? '+' : ''}${pct(now - then)}`, 7) : '')
        + pad(Number.isNaN(duel.ttk) ? '-' : `${duel.ttk.toFixed(1)}s`, 10) + pad(ffa.n ? pct(ffa.first) : '-', 9) + pad(ffa.n ? ffa.kos.toFixed(2) : '-', 9));
    }
    const duels = at.filter((r) => r.mode === 'duel');
    if (duels.length) {
      console.log(`  duels by spot (all builds and setups pooled): ${SPOTS.map((s) => s.padStart(8)).join('')}   draws ${pct(results.filter((r) => r.level === level && r.mode === 'duel' && r.places[0] === 1.5).length / (duels.length / 2))}%`);
      for (const cls of classes) console.log(`  ${pad(cls, 10)}${' '.repeat(36)}${SPOTS.map((s) => pad(pct(stat(duels.filter((r) => r.cls === cls && r.spot === s)).p), 8)).join('')}`);
    }
    const skills = [...new Set(duels.map((r) => r.skill))];
    if (skills.length > 1) {
      console.log(`  duels by skill (all builds, setups and spots pooled): ${skills.map((s) => s.padStart(8)).join('')}`);
      for (const cls of classes) console.log(`  ${pad(cls, 10)}${' '.repeat(37)}${skills.map((s) => pad(pct(stat(duels.filter((r) => r.cls === cls && r.skill === s)).p), 8)).join('')}`);
    }
    if (has('matrix') && duels.length) {
      console.log(`  duel matrix, row vs column, all builds pooled (games per pair ${Math.round(duels.length / ((classes.length * (classes.length - 1)) / 2) / 2)}):`);
      console.log('  ' + pad('', 10) + classes.map((c) => pad(c.slice(0, 7), 8)).join(''));
      const off = [];
      for (const a of classes) {
        console.log('  ' + pad(a, 10) + classes.map((b) => {
          if (a === b) return pad('', 8);
          const s = stat(duels.filter((r) => r.cls === a && r.foes[0] === b));
          if (a < b && (s.p < 0.4 || s.p > 0.6)) off.push(`${a} v ${b} ${pct(s.p)}% (${s.n} games)`);
          return pad(pct(s.p), 8);
        }).join(''));
      }
      console.log(`  pairs outside 40-60: ${off.length} of ${(classes.length * (classes.length - 1)) / 2}${off.length ? `: ${off.join(', ')}` : ''}`);
    }
  }
}

const main = import.meta.url === pathToFileURL(process.argv[1]).href;
if (main && command === 'report') {
  const load = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  report(load(rest[0]), flag('vs') && load(flag('vs')));
} else if (main) {
  const level = Number(flag('level', 20)), games = Number(flag('games', command === 'ffa' ? 480 : 48));
  const specs = command === 'duel' ? duelGames(level, games)
    : command === 'ffa' ? ffaGames(level, games)
      : command === 'suite' ? [10, 20].flatMap((lv) => [...duelGames(lv, Number(flag('duels', 48))), ...ffaGames(lv, Number(flag('ffas', 480)))])
        : null;
  if (!specs) throw new Error(`unknown command ${command}: use duel, ffa, suite or report`);
  const results = await play(specs);
  if (flag('out')) fs.writeFileSync(flag('out'), JSON.stringify(results));
  report(results, flag('vs') && JSON.parse(fs.readFileSync(flag('vs'), 'utf8')));
}
