#!/usr/bin/env node
// Fans the server's --duel mode out across cores and prints a win-rate table with every cell outside the band.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { CLASSES, CLASS_KEYS } from '../shared/world.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const level = Number(arg('level', 10)), games = Number(arg('games', 200)), seed = Number(arg('seed', 11));
const jobs = Number(arg('jobs', Math.max(2, Math.floor(os.cpus().length / 3))));
const skip = new Set(arg('skip', '').split(',').filter(Boolean));
const [lo, hi] = [0.4, 0.6];
const tier = level >= 20 ? 2 : level >= 10 ? 1 : 0;
const classes = CLASS_KEYS.filter((id) => CLASSES[id].tier === tier && !skip.has(id));

const duel = (a, b) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['server.js', '--duel', `${a}:${level}`, `${b}:${level}`, '--games', String(games), '--seed', String(seed)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('exit', (code) => (code === 0 ? resolve(JSON.parse(out.split('\n').find((line) => line.startsWith('{')))) : reject(new Error(`duel ${a} v ${b} exited ${code}`))));
});

const pairs = [];
for (let i = 0; i < classes.length; i++) for (let j = i; j < classes.length; j++) pairs.push([classes[i], classes[j]]);
const results = new Map();
let next = 0;
await Promise.all(Array.from({ length: Math.min(jobs, pairs.length) }, async () => {
  while (next < pairs.length) {
    const [a, b] = pairs[next++];
    results.set(`${a}|${b}`, await duel(a, b));
  }
}));

const rate = (a, b) => {
  const flip = !results.has(`${a}|${b}`), r = results.get(flip ? `${b}|${a}` : `${a}|${b}`);
  const share = (r.winsA + r.draws / 2) / r.games;
  return { win: flip ? 1 - share : share, draws: r.draws / r.games, seconds: r.meanSeconds };
};
const pad = (text, n) => String(text).padStart(n);
console.log(`level ${level}, ${games} games per pair, row against column (a draw counts as half a win)`);
console.log(pad('', 10) + classes.map((c) => pad(c, 9)).join('') + pad('average', 9));
const out = [], strength = [];
for (const a of classes) {
  let sum = 0;
  const row = classes.map((b) => {
    const r = rate(a, b);
    if (a !== b) sum += r.win;
    if (a < b && (r.win < lo || r.win > hi)) out.push(`${a} v ${b}: ${Math.round(r.win * 100)}%`);
    return pad(`${Math.round(r.win * 100)}%`, 9);
  });
  const mean = sum / (classes.length - 1);
  strength.push([a, mean]);
  console.log(pad(a, 10) + row.join('') + pad(`${Math.round(mean * 100)}%`, 9));
}
let draws = 0, seconds = 0;
for (const [a, b] of pairs) {
  const r = rate(a, b);
  draws += r.draws;
  seconds += r.seconds;
}
console.log(`\ndraws ${Math.round((draws / pairs.length) * 100)}% of fights, mean fight ${(seconds / pairs.length).toFixed(1)} s`);
console.log(`outside ${lo * 100} to ${hi * 100}%: ${out.length} of ${(classes.length * (classes.length - 1)) / 2} pairs`);
console.log(`class averages: ${strength.sort((x, y) => y[1] - x[1]).map(([c, m]) => `${c} ${Math.round(m * 100)}%`).join(', ')}`);
if (out.length) console.log(out.join('\n'));
