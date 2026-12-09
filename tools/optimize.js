#!/usr/bin/env node
// Tunes class numbers against the duel matchup matrix (tier 1 at level 10, tier 2 at level 20) plus a small FFA term.
// Each iteration plays a random +/- design around the current numbers, fits every pairing's win rate as a linear function of the numbers of its two classes,
// moves all numbers at once to the model's best point inside a trust region, and keeps the move only if a fresh-seed confirmation run agrees.
// node tools/optimize.js run [--state tools/optimize-state.json] [--hours 3]     resumes from the state file if it exists
// node tools/optimize.js report [--state ...]                                    every iteration with predicted and measured results, and the changed values
// node tools/optimize.js prune [--state ...] [--below 0.03]                     undoes changes smaller than 3% if a paired confirmation run shows it costs nothing
// node tools/optimize.js apply [--state ...]                                     writes the current values into shared/world.js
import fs from 'node:fs';
import { CLASSES, ABILITY, CRITTERS, BASE_STATS, mulberry32 } from '../shared/world.js';
import { play, pairGames, ffaGames, classesAt } from './arena.js';

const [command = 'run', ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? fallback : rest[i + 1];
};
const ROOT = new URL('..', import.meta.url).pathname;
const STATE = flag('state', `${ROOT}tools/optimize-state.json`);
const HOURS = Number(flag('hours', 3));
const RUNS = Number(flag('runs', 24));
const GAMES = Number(flag('games', 32));
const CONFIRM = Number(flag('confirm', 128));
const DESIGN_FFAS = Number(flag('design-ffas', 48));
const FFAS = Number(flag('ffas', 240));
const AUDIT_GAMES = Number(flag('audit-games', 192));
const AUDIT_EVERY = 6;
const LEVELS = [10, 20];
const FFA_WEIGHT = 1;
const OUTSIDE = 0.1;
const OUTSIDE_WEIGHT = 3;
const REACH = 1.5;
const RIDGE = 0.002;
const DELTA = { start: 0.12, min: 0.04, shrink: 0.7 };
const PRUNE_SLACK = 0.1;
const MULTIPLIED = new Set(['damage', 'fireRate', 'shotSpeed', 'range', 'shotRadius', 'maxHp', 'moveSpeed', 'jump', 'view']);

// Every tunable number, its bounds and the classes it touches. A first class's numbers carry into its two evolutions, whose own numbers multiply them,
// so an evolution's bounds start at 1 (it never has less than the class it grew from) except where its card text names the trade.
const KIDS = { longshot: ['skywire', 'orbiter'], sprayer: ['hedgehog', 'gatling'], bruiser: ['comet', 'pogo'], keeper: ['shepherd', 'gardener'], mirror: ['prism', 'stasis'], lobber: ['gloop', 'bertha'] };
const mod = (cls, key, lo, hi, affects = [cls, ...(KIDS[cls] ?? [])]) => ({ key: `classes.${cls}.mods.${key}`, affects, lo, hi });
const shared = (key, affects, lo, hi) => ({ key, affects, lo, hi });
const SPEC = [
  mod('longshot', 'damage', 2, 3.2), mod('longshot', 'fireRate', 0.28, 0.45), mod('longshot', 'maxHp', 0.85, 1.3), mod('longshot', 'range', 1.8, 2.6),
  mod('sprayer', 'damage', 0.5, 0.95), mod('sprayer', 'fireRate', 1.9, 3.2), mod('sprayer', 'maxHp', 0.85, 1.3), mod('sprayer', 'spread', 0.04, 0.14, ['sprayer']),
  mod('bruiser', 'maxHp', 1.1, 1.5), mod('bruiser', 'moveSpeed', 1.05, 1.25), mod('bruiser', 'damage', 0.25, 0.8), mod('bruiser', 'stomp', 30, 72, ['bruiser', 'comet']),
  mod('keeper', 'damage', 0.75, 1.1), mod('keeper', 'maxHp', 0.85, 1.2), shared('ability.drone.damage', ['keeper', 'shepherd', 'gardener'], 8, 30),
  mod('mirror', 'damage', 0.8, 1.3), mod('mirror', 'maxHp', 1, 1.5), mod('mirror', 'reflect', 1.5, 3),
  mod('lobber', 'damage', 2, 3.6), mod('lobber', 'fireRate', 0.2, 0.4), mod('lobber', 'splash', 2, 3.2, ['lobber']), mod('lobber', 'maxHp', 0.8, 1.2),
  mod('skywire', 'maxHp', 1, 1.5), mod('skywire', 'fireRate', 1, 1.25), shared('ability.grapple.cooldown', ['skywire'], 4, 12),
  mod('orbiter', 'damage', 1.1, 1.7), mod('orbiter', 'fireRate', 0.65, 1.1), mod('orbiter', 'maxHp', 1, 1.4),
  mod('hedgehog', 'damage', 1, 1.7), mod('hedgehog', 'fireRate', 0.35, 0.7), mod('hedgehog', 'maxHp', 1, 1.45),
  mod('gatling', 'damage', 0.5, 0.9), mod('gatling', 'fireRate', 0.6, 0.95), mod('gatling', 'maxHp', 1, 1.4), mod('gatling', 'fireSlow', 0.4, 0.9),
  mod('comet', 'maxHp', 1, 1.3), mod('comet', 'damage', 1, 1.6), shared('ability.dash.cooldown', ['comet'], 2.5, 9), shared('ability.dash.slam', ['comet'], 10, 90), shared('ability.dash.sear', ['comet'], 5, 50),
  mod('pogo', 'maxHp', 1, 1.4), mod('pogo', 'stomp', 75, 130), mod('pogo', 'damage', 1, 1.8), mod('pogo', 'jump', 1.4, 2),
  mod('shepherd', 'damage', 1, 1.4), mod('shepherd', 'maxHp', 1, 1.3), shared('ability.minion.life', ['shepherd'], 20, 80),
  mod('gardener', 'damage', 1, 1.4), mod('gardener', 'maxHp', 1, 1.3), shared('critters.turret.shoot.damage', ['gardener'], 0.15, 0.55), shared('critters.turret.hp', ['gardener'], 50, 180),
  mod('prism', 'damage', 1, 1.4), mod('prism', 'maxHp', 1, 1.4),
  mod('stasis', 'damage', 1, 1.4), mod('stasis', 'maxHp', 1, 1.5), mod('stasis', 'stasis', 6, 10), shared('ability.stasis.cooldown', ['stasis'], 4.5, 10),
  mod('gloop', 'maxHp', 1, 1.4), mod('gloop', 'fireRate', 0.9, 1.2), shared('ability.goo.dps', ['gloop'], 3, 18), shared('ability.goo.slow', ['gloop'], 0.25, 0.5),
  mod('bertha', 'damage', 1.2, 2.2), mod('bertha', 'fireRate', 0.4, 0.95), mod('bertha', 'maxHp', 1, 1.5), mod('bertha', 'shotSpeed', 0.45, 0.7), mod('bertha', 'shotRadius', 4, 7),
];

const ROOTS = { classes: CLASSES, ability: ABILITY, critters: CRITTERS };
function initial(key) {
  const path = key.split('.'), last = path.pop(), at = path.slice(1).reduce((o, k) => o[k], ROOTS[path[0]]);
  if (last in at) return at[last];
  if (path.at(-1) !== 'mods') throw new Error(`no ${key} in world.js`);
  return MULTIPLIED.has(last) ? 1 : BASE_STATS[last];
}
const tidy = (v) => Number(v.toPrecision(3));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function loadState() {
  if (fs.existsSync(STATE)) return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  return { iteration: 0, salt: 1, delta: DELTA.start, values: Object.fromEntries(SPEC.map((p) => [p.key, initial(p.key)])), log: [], audits: [] };
}
const save = (state) => fs.writeFileSync(STATE, JSON.stringify(state, null, 1));

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const PAIRS = LEVELS.flatMap((lv) => {
  const cl = classesAt(lv), out = [];
  for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) out.push([lv, cl[i], cl[j]]);
  return out;
});
const CLASSES_TUNED = LEVELS.flatMap((lv) => classesAt(lv));
const touches = (cls) => SPEC.map((p, k) => (p.affects.includes(cls) ? k : -1)).filter((k) => k >= 0);

// Duel results become the alphabetically first class's win share per pair (draws half); FFA results become each class's share of opponents outlasted.
function tally(results, tag) {
  const pairs = {}, ffa = {};
  for (const r of results) {
    if (r.tag !== tag) continue;
    if (r.mode === 'duel') {
      const [a, b] = r.fighters.map((f) => f.cls), key = pairKey(a, b), first = key.startsWith(`${a}|`) ? 0 : 1;
      const cell = (pairs[key] ??= { w: 0, n: 0 });
      cell.w += 2 - r.places[first];
      cell.n++;
    } else {
      const n = r.fighters.length;
      r.fighters.forEach((f, i) => {
        const cell = (ffa[f.cls] ??= { w: 0, n: 0 });
        cell.w += (n - r.places[i]) / (n - 1);
        cell.n++;
      });
    }
  }
  return { pairs, ffa };
}

const cost = (w) => {
  const d = w - 0.5, out = Math.max(0, Math.abs(d) - OUTSIDE);
  return d * d + OUTSIDE_WEIGHT * out * out;
};
const slope = (w) => {
  const d = w - 0.5, out = Math.max(0, Math.abs(d) - OUTSIDE);
  return 2 * d + 2 * OUTSIDE_WEIGHT * out * Math.sign(d);
};
const rate = (cell) => cell.w / cell.n;

function objective({ pairs, ffa }) {
  let duel = 0, crowd = 0, worst = 0, outside = 0;
  for (const cell of Object.values(pairs)) {
    const w = rate(cell);
    duel += cost(w);
    worst = Math.max(worst, Math.abs(w - 0.5));
    if (Math.abs(w - 0.5) > OUTSIDE) outside++;
  }
  for (const cell of Object.values(ffa)) crowd += FFA_WEIGHT * (rate(cell) - 0.5) ** 2;
  return { total: duel + crowd, duel, crowd, worst, outside };
}

const tuneOf = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, tidy(v)]));
const withTag = (specs, tune, salt, tag) => specs.map((s) => ({ ...s, tune, salt, game: { ...s.game, tag } }));
const duelSpecs = (values, salt, tag, games) => withTag(PAIRS.flatMap(([lv, a, b]) => pairGames(lv, a, b, games / 4)), tuneOf(values), salt, tag);
const ffaSpecs = (values, salt, tag, runs) => withTag(LEVELS.flatMap((lv) => ffaGames(lv, runs / 2)), tuneOf(values), salt, tag);
const fullSpecs = (values, salt, tag, games, runs) => [...duelSpecs(values, salt, tag, games), ...ffaSpecs(values, salt, tag, runs)];
const moved = (values, delta, x) => Object.fromEntries(SPEC.map((p, k) => [p.key, tidy(clamp(values[p.key] * (1 + delta * x[k]), p.lo, p.hi))]));

// Weighted least squares of a share on an intercept and the given design columns; returns coefficients, standard errors and the intercept.
function fit(rows, cols) {
  const m = cols.length + 1, A = Array.from({ length: m }, () => new Array(m).fill(0)), b = new Array(m).fill(0);
  let w = 0, n = 0;
  for (const { y, n: weight, u } of rows) {
    const x = [1, ...cols.map((k) => u[k])];
    for (let i = 0; i < m; i++) {
      b[i] += weight * x[i] * y;
      for (let j = 0; j < m; j++) A[i][j] += weight * x[i] * x[j];
    }
    w += weight * y;
    n += weight;
  }
  for (let i = 1; i < m; i++) A[i][i] += 1;
  const inv = invert(A), coef = inv.map((row) => row.reduce((s, v, j) => s + v * b[j], 0)), p = clamp(w / n, 0.05, 0.95);
  return { a: coef[0], c: coef.slice(1), se: cols.map((_, i) => Math.sqrt(p * (1 - p) * inv[i + 1][i + 1])) };
}

function invert(A) {
  const m = A.length, M = A.map((row, i) => [...row, ...Array.from({ length: m }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < m; i++) {
    let pivot = i;
    for (let r = i + 1; r < m; r++) if (Math.abs(M[r][i]) > Math.abs(M[pivot][i])) pivot = r;
    [M[i], M[pivot]] = [M[pivot], M[i]];
    const d = M[i][i];
    for (let j = 0; j < 2 * m; j++) M[i][j] /= d;
    for (let r = 0; r < m; r++) {
      if (r === i) continue;
      const f = M[r][i];
      for (let j = 0; j < 2 * m; j++) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((row) => row.slice(m));
}

// Positive-part James-Stein shrink per coefficient, so noise-sized effects barely move the plan.
const shrink = (c, se) => c * Math.max(0, 1 - (se * se) / (c * c || 1e-12));

function model(design, center) {
  const rows = (pick) => design.map((d) => ({ ...pick(d), u: d.u })).filter((r) => r.n > 0);
  const pairs = PAIRS.map(([, a, b]) => {
    const key = pairKey(a, b), cols = [...new Set([...touches(a), ...touches(b)])];
    const f = fit(rows((d) => ({ y: rate(d.got.pairs[key]), n: d.got.pairs[key].n })), cols);
    return { key, a: f.a, cols, c: f.c.map((c, i) => shrink(c, f.se[i])), raw: f.c, se: f.se };
  });
  const ffa = CLASSES_TUNED.filter((cls) => design.some((d) => d.got.ffa[cls])).map((cls) => {
    const cols = touches(cls), f = fit(rows((d) => ({ y: d.got.ffa[cls] ? rate(d.got.ffa[cls]) : 0, n: d.got.ffa[cls]?.n ?? 0 })), cols);
    return { cls, a: f.a, cols, c: f.c.map((c, i) => shrink(c, f.se[i])) };
  });
  const box = SPEC.map((p) => [Math.max(-REACH, (p.lo / center[p.key] - 1) / design.delta), Math.min(REACH, (p.hi / center[p.key] - 1) / design.delta)]);
  return { pairs, ffa, box };
}

function predict(m, x) {
  let total = 0;
  const grad = new Array(SPEC.length).fill(0);
  for (const t of m.pairs) {
    const w = t.a + t.cols.reduce((s, k, i) => s + t.c[i] * x[k], 0), g = slope(w);
    total += cost(w);
    t.cols.forEach((k, i) => { grad[k] += g * t.c[i]; });
  }
  for (const t of m.ffa) {
    const f = t.a + t.cols.reduce((s, k, i) => s + t.c[i] * x[k], 0) - 0.5;
    total += FFA_WEIGHT * f * f;
    t.cols.forEach((k, i) => { grad[k] += 2 * FFA_WEIGHT * f * t.c[i]; });
  }
  return { total, grad };
}

function plan(m) {
  let x = new Array(SPEC.length).fill(0), rate0 = 0.5;
  const score = (v) => predict(m, v).total + RIDGE * v.reduce((s, e) => s + e * e, 0);
  for (let it = 0; it < 4000; it++) {
    const { grad } = predict(m, x), step = x.map((v, k) => clamp(v - rate0 * (grad[k] + 2 * RIDGE * v), m.box[k][0], m.box[k][1]));
    if (score(step) <= score(x)) {
      x = step;
      rate0 *= 1.1;
    } else {
      rate0 *= 0.5;
    }
  }
  return { x, from: predict(m, new Array(SPEC.length).fill(0)).total, to: predict(m, x).total };
}

const say = (text) => console.log(`[${new Date().toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false })}] ${text}`);
const fmt = (o) => `total ${o.total.toFixed(3)} (duel ${o.duel.toFixed(3)}, ffa ${o.crowd.toFixed(3)}), outside 40-60 ${o.outside}/${PAIRS.length}, worst ${(50 + 100 * o.worst).toFixed(0)}%`;
const keep = (got) => ({ pairs: Object.fromEntries(Object.entries(got.pairs).map(([k, c]) => [k, [c.w, c.n]])), ffa: Object.fromEntries(Object.entries(got.ffa).map(([k, c]) => [k, [c.w, c.n]])) });

async function iterate(state) {
  const center = state.values, delta = state.delta, random = mulberry32(state.salt * 7919 + 3), runs = [];
  for (let r = 0; r < RUNS; r++) {
    const signs = SPEC.map(() => (random() < 0.5 ? -1 : 1)), values = moved(center, delta, signs);
    runs.push({ tag: `d${r}`, values, u: SPEC.map((p) => (values[p.key] / center[p.key] - 1) / delta) });
  }
  const results = await play(runs.flatMap((d, r) => fullSpecs(d.values, state.salt * 100 + r, d.tag, GAMES, DESIGN_FFAS)), true);
  const design = runs.map((d) => ({ ...d, got: tally(results, d.tag) }));
  design.delta = delta;
  const m = model(design, center), best = plan(m), proposal = moved(center, delta, best.x);
  const changes = SPEC.filter((p) => proposal[p.key] !== tidy(center[p.key])).map((p) => ({ key: p.key, from: tidy(center[p.key]), to: proposal[p.key] }));
  const salt = state.salt + 1;
  const both = await play([...fullSpecs(center, salt * 100 + 99, 'now', CONFIRM, FFAS), ...fullSpecs(proposal, salt * 100 + 99, 'next', CONFIRM, FFAS)], true);
  const before = objective(tally(both, 'now')), after = objective(tally(both, 'next'));
  const accepted = changes.length > 0 && after.total < before.total;
  state.log.push({ iteration: state.iteration, delta, predicted: { from: best.from, to: best.to }, before, after, accepted, changes, games: results.length + both.length });
  say(`iteration ${state.iteration} (step ${(delta * 100).toFixed(0)}%, ${results.length + both.length} games): model ${best.from.toFixed(3)} -> ${best.to.toFixed(3)}; measured ${fmt(before)} -> ${fmt(after)}: ${accepted ? 'accepted' : 'rejected'}`);
  if (accepted) {
    for (const c of changes) say(`  ${c.key} ${c.from} -> ${c.to}`);
    state.values = proposal;
  } else {
    state.delta = Math.max(DELTA.min, delta * DELTA.shrink);
  }
  state.iteration++;
  state.salt = salt;
}

async function audit(state) {
  const got = tally(await play(fullSpecs(state.values, 9000 + state.iteration, 'audit', AUDIT_GAMES, FFAS), true), 'audit');
  state.audits.push({ iteration: state.iteration, values: tuneOf(state.values), objective: objective(got), ...keep(got) });
  say(`audit at iteration ${state.iteration} (${AUDIT_GAMES} duels per pair, ${FFAS} free-for-alls): ${fmt(objective(got))}`);
}

if (command === 'run') {
  const state = loadState(), budget = HOURS * 3600e3, began = Date.now();
  say(`state ${STATE}, iteration ${state.iteration}, ${SPEC.length} parameters, ${RUNS} design runs of ${GAMES} duels per pair`);
  if (!state.audits.length) await audit(state);
  save(state);
  while (Date.now() - began < budget) {
    await iterate(state);
    if (state.iteration % AUDIT_EVERY === 0) await audit(state);
    save(state);
  }
  if (state.audits.at(-1).iteration !== state.iteration) await audit(state);
  save(state);
} else if (command === 'prune') {
  const state = loadState(), below = Number(flag('below', 0.03)), salt = 7000 + state.iteration;
  const pruned = Object.fromEntries(SPEC.map((p) => [p.key, Math.abs(state.values[p.key] / initial(p.key) - 1) < below ? initial(p.key) : state.values[p.key]]));
  const both = await play([...fullSpecs(state.values, salt, 'full', AUDIT_GAMES, FFAS), ...fullSpecs(pruned, salt, 'pruned', AUDIT_GAMES, FFAS)], true);
  const full = objective(tally(both, 'full')), lean = objective(tally(both, 'pruned')), reverted = SPEC.filter((p) => pruned[p.key] !== state.values[p.key]).length;
  const keepLean = lean.total <= full.total + PRUNE_SLACK;
  say(`prune ${reverted} changes under ${below * 100}%: full ${fmt(full)}; pruned ${fmt(lean)}: ${keepLean ? 'kept pruned' : 'kept full'}`);
  state.log.push({ iteration: state.iteration, kind: 'prune', reverted, full, lean, kept: keepLean ? 'pruned' : 'full' });
  if (keepLean) state.values = pruned;
  save(state);
} else if (command === 'report') {
  const state = loadState();
  for (const e of state.log) {
    if (e.kind === 'prune') {
      console.log(`prune: reverted ${e.reverted} small changes, full ${fmt(e.full)}, pruned ${fmt(e.lean)}, kept ${e.kept}`);
      continue;
    }
    console.log(`iteration ${e.iteration} step ${(e.delta * 100).toFixed(0)}% ${e.accepted ? 'accepted' : 'rejected'}: model ${e.predicted.from.toFixed(3)} -> ${e.predicted.to.toFixed(3)}, measured ${fmt(e.before)} -> ${fmt(e.after)}`);
    if (e.accepted) for (const c of e.changes) console.log(`  ${c.key} ${c.from} -> ${c.to}`);
  }
  for (const a of state.audits) console.log(`audit at iteration ${a.iteration}: ${fmt(a.objective)}`);
  console.log('changed values:');
  for (const p of SPEC) if (tidy(state.values[p.key]) !== tidy(initial(p.key))) console.log(`  ${p.key} ${initial(p.key)} -> ${tidy(state.values[p.key])}`);
} else if (command === 'apply') {
  const state = loadState(), file = `${ROOT}shared/world.js`;
  let text = fs.readFileSync(file, 'utf8');
  for (const p of SPEC) {
    const value = tidy(state.values[p.key]);
    if (value === tidy(initial(p.key))) continue;
    const [root, name, ...rest2] = p.key.split('.'), last = rest2.pop();
    const block = { classes: 'export const CLASSES = {', ability: 'export const ABILITY = {', critters: 'export const CRITTERS = {' }[root];
    const start = text.indexOf(block), lineStart = text.indexOf(`\n  ${name}: {`, start) + 1, lineEnd = text.indexOf('\n', lineStart);
    let line = text.slice(lineStart, lineEnd);
    const scope = rest2.includes('mods') ? line.indexOf('mods: {') : rest2.includes('shoot') ? line.indexOf('shoot: {') : line.indexOf('{');
    const head = line.slice(0, scope), tail = line.slice(scope), field = new RegExp(`([{ ])${last}: [0-9.]+`);
    line = head + (field.test(tail) ? tail.replace(field, `$1${last}: ${value}`) : tail.replace('mods: { ', `mods: { ${last}: ${value}, `));
    text = text.slice(0, lineStart) + line + text.slice(lineEnd);
  }
  fs.writeFileSync(file, text);
  console.log('wrote shared/world.js');
} else {
  throw new Error(`unknown command ${command}: use run, report or apply`);
}
