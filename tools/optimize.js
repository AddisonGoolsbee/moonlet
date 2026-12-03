#!/usr/bin/env node
// Tunes class numbers against the duel matchup matrix (tier 1 at level 10, tier 2 at level 20) with a small FFA term, using paired-seed screening and fresh-seed confirmation.
// node tools/optimize.js run [--state tools/optimize-state.json] [--hours 3] [--games 48]    resumes from the state file if it exists
// node tools/optimize.js report [--state ...]                                               accepted changes and the current values
// node tools/optimize.js apply [--state ...]                                                writes the current values into shared/world.js
import fs from 'node:fs';
import { CLASSES, ABILITY, CRITTERS, BASE_STATS } from '../shared/world.js';
import { play, pairGames, ffaGames, classesAt } from './arena.js';

const [command = 'run', ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? fallback : rest[i + 1];
};
const ROOT = new URL('..', import.meta.url).pathname;
const STATE = flag('state', `${ROOT}tools/optimize-state.json`);
const HOURS = Number(flag('hours', 3));
const GAMES = Number(flag('games', 48));
const FFAS = Number(flag('ffas', 240));
const LEVELS = [10, 20];
const FFA_WEIGHT = 1;
const OUTSIDE = 0.1;
const OUTSIDE_WEIGHT = 3;
const SCREEN_Z = 1;
const STEP = { start: 0.12, min: 0.03, max: 0.25, grow: 1.25, shrink: 0.6 };
const AUDIT_EVERY = 8;
const MULTIPLIED = new Set(['damage', 'fireRate', 'shotSpeed', 'range', 'shotRadius', 'maxHp', 'moveSpeed', 'jump', 'view']);

// Every tunable number, its bounds and the classes it touches. Bounds keep each line's identity: Longshot line slow and far, Sprayer line fast and short, Bruiser line close and tanky, Keeper line pet-driven, Mirror line shield-driven, Lobber line heavy and arcing.
const mod = (cls, key, lo, hi) => ({ key: `classes.${cls}.mods.${key}`, affects: [cls], lo, hi });
const shared = (key, affects, lo, hi) => ({ key, affects, lo, hi });
const SPEC = [
  mod('longshot', 'damage', 2, 3.2), mod('longshot', 'fireRate', 0.28, 0.45), mod('longshot', 'maxHp', 0.85, 1.2), mod('longshot', 'range', 1.8, 2.6),
  mod('sprayer', 'damage', 0.5, 0.85), mod('sprayer', 'fireRate', 1.9, 3), mod('sprayer', 'maxHp', 0.85, 1.2), mod('sprayer', 'spread', 0.04, 0.14),
  mod('bruiser', 'maxHp', 1, 1.5), mod('bruiser', 'moveSpeed', 0.95, 1.2), mod('bruiser', 'damage', 0.45, 0.8), mod('bruiser', 'stomp', 40, 90),
  mod('keeper', 'damage', 0.75, 1.1), mod('keeper', 'maxHp', 0.85, 1.2), shared('ability.drone.damage', ['keeper', 'shepherd', 'gardener'], 20, 46),
  mod('mirror', 'damage', 0.8, 1.15), mod('mirror', 'maxHp', 1, 1.4), mod('mirror', 'reflect', 1.5, 2.6),
  mod('lobber', 'damage', 1, 1.6), mod('lobber', 'fireRate', 0.32, 0.5), mod('lobber', 'splash', 2.2, 3.2), mod('lobber', 'maxHp', 0.85, 1.2),
  mod('skywire', 'damage', 1.9, 3), mod('skywire', 'fireRate', 0.3, 0.42), mod('skywire', 'maxHp', 0.85, 1.25), shared('ability.grapple.cooldown', ['skywire'], 5, 12),
  mod('orbiter', 'damage', 2.6, 3.6), mod('orbiter', 'fireRate', 0.16, 0.28), mod('orbiter', 'maxHp', 0.85, 1.25),
  mod('hedgehog', 'damage', 0.9, 1.4), mod('hedgehog', 'fireRate', 1, 1.6), mod('hedgehog', 'maxHp', 0.9, 1.35), mod('hedgehog', 'range', 0.55, 0.85),
  mod('gatling', 'damage', 0.45, 0.8), mod('gatling', 'fireRate', 1.6, 2.4), mod('gatling', 'maxHp', 0.85, 1.3), mod('gatling', 'fireSlow', 0.4, 0.8),
  mod('comet', 'maxHp', 1.1, 1.6), mod('comet', 'moveSpeed', 0.95, 1.2), mod('comet', 'stomp', 55, 100), mod('comet', 'damage', 0.4, 0.7), shared('ability.dash.cooldown', ['comet'], 2.5, 6),
  mod('pogo', 'maxHp', 1.1, 1.6), mod('pogo', 'stomp', 55, 110), mod('pogo', 'damage', 0.45, 0.8), mod('pogo', 'jump', 1.8, 2.6),
  mod('shepherd', 'damage', 0.8, 1.25), mod('shepherd', 'maxHp', 0.9, 1.3), shared('ability.minion.life', ['shepherd'], 35, 80),
  mod('gardener', 'damage', 0.75, 1.15), mod('gardener', 'maxHp', 0.85, 1.3), shared('critters.turret.shoot.damage', ['gardener'], 0.22, 0.55), shared('critters.turret.hp', ['gardener'], 70, 180),
  mod('prism', 'damage', 0.85, 1.3), mod('prism', 'maxHp', 1, 1.45), mod('prism', 'reflect', 2, 3.4),
  mod('stasis', 'damage', 0.95, 1.45), mod('stasis', 'maxHp', 1, 1.45), mod('stasis', 'stasis', 6, 10), shared('ability.stasis.cooldown', ['stasis'], 5, 10),
  mod('gloop', 'damage', 0.85, 1.3), mod('gloop', 'fireRate', 0.35, 0.55), shared('ability.goo.dps', ['gloop'], 4, 14), shared('ability.goo.slow', ['gloop'], 0.08, 0.35),
  mod('bertha', 'damage', 2.8, 4.2), mod('bertha', 'fireRate', 0.24, 0.36), mod('bertha', 'maxHp', 0.9, 1.3), mod('bertha', 'shotSpeed', 0.45, 0.7),
];

const ROOTS = { classes: CLASSES, ability: ABILITY, critters: CRITTERS };
function initial(key) {
  const path = key.split('.'), last = path.pop(), at = path.slice(1).reduce((o, k) => o[k], ROOTS[path[0]]);
  if (last in at) return at[last];
  if (path.at(-1) !== 'mods') throw new Error(`no ${key} in world.js`);
  return MULTIPLIED.has(last) ? 1 : BASE_STATS[last];
}
const tidy = (v) => Number(v.toPrecision(3));
const levelOf = (cls) => LEVELS.find((lv) => classesAt(lv).includes(cls));

function loadState() {
  if (fs.existsSync(STATE)) return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  return {
    round: 0, salt: 1, spent: 0, values: Object.fromEntries(SPEC.map((p) => [p.key, initial(p.key)])),
    step: Object.fromEntries(SPEC.map((p) => [p.key, STEP.start])), base: null, log: [], audits: [],
  };
}
const save = (state) => fs.writeFileSync(STATE, JSON.stringify(state, null, 1));
const tuneOf = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, tidy(v)]));

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
function allPairs() {
  const out = [];
  for (const lv of LEVELS) {
    const cl = classesAt(lv);
    for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) out.push([lv, cl[i], cl[j]]);
  }
  return out;
}
const PAIRS = allPairs();

// Duel results become the first-named class's win share per pair (draws half); FFA results become each class's share of opponents outlasted.
function tally(results, tag) {
  const pairs = {}, ffa = {};
  for (const r of results) {
    if (r.tag !== tag) continue;
    if (r.mode === 'duel') {
      const [a, b] = r.fighters.map((f) => f.cls), key = pairKey(a, b), first = key.startsWith(`${a}|`) ? 0 : 1;
      const cell = (pairs[key] ??= { w: 0, n: 0 });
      cell.w += (2 - r.places[first]);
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

function objective({ pairs, ffa }, keys) {
  let duel = 0, crowd = 0, worst = 0, outside = 0;
  for (const key of keys ?? Object.keys(pairs)) {
    const w = rate(pairs[key]);
    duel += cost(w);
    worst = Math.max(worst, Math.abs(w - 0.5));
    if (Math.abs(w - 0.5) > OUTSIDE) outside++;
  }
  for (const cell of Object.values(ffa)) crowd += FFA_WEIGHT * (rate(cell) - 0.5) ** 2;
  return { total: duel + crowd, duel, crowd, worst, outside };
}

// Standard error of the change in duel cost between two independent-ish estimates of the same pairs.
function noise(a, b, keys) {
  let v = 0;
  for (const key of keys) {
    const w = rate(a.pairs[key]), g = slope(w), p = Math.min(0.95, Math.max(0.05, w));
    v += g * g * (p * (1 - p) / a.pairs[key].n + p * (1 - p) / b.pairs[key].n);
  }
  return Math.sqrt(v);
}

const touching = (affects) => PAIRS.filter(([, a, b]) => affects.includes(a) || affects.includes(b));
const duelSpecs = (pairs, tune, salt, tag) => pairs.flatMap(([lv, a, b]) => pairGames(lv, a, b, GAMES / 4).map((s) => ({ ...s, tune, salt, game: { ...s.game, tag } })));
const ffaSpecs = (tune, salt, tag) => LEVELS.flatMap((lv) => ffaGames(lv, FFAS / 2).map((s) => ({ ...s, tune, salt, game: { ...s.game, tag } })));

function pickRound(state) {
  const order = SPEC.map((p, i) => SPEC[(i + state.round * 7) % SPEC.length]), used = new Set(), picks = [];
  for (const p of order) {
    if (p.affects.some((c) => used.has(c))) continue;
    p.affects.forEach((c) => used.add(c));
    picks.push(p);
  }
  return picks;
}

function moved(values, p, dir, step) {
  const v = values[p.key], next = tidy(Math.min(p.hi, Math.max(p.lo, v * (1 + dir * step))));
  return next === tidy(v) ? null : { ...values, [p.key]: next };
}

const say = (text) => console.log(`[${new Date().toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false })}] ${text}`);
const fmt = (o) => `total ${o.total.toFixed(3)} (duel ${o.duel.toFixed(3)}, ffa ${o.crowd.toFixed(3)}), outside 40-60 ${o.outside}/${PAIRS.length}, worst ${(50 + 100 * o.worst).toFixed(0)}%`;

const fullSpecs = (values, salt, tag) => [...duelSpecs(PAIRS, tuneOf(values), salt, tag), ...ffaSpecs(tuneOf(values), salt, tag)];

async function evaluateFull(values, salt, tag) {
  return tally(await play(fullSpecs(values, salt, tag), true), tag);
}

async function round(state) {
  const salt = state.salt;
  if (!state.base) {
    say('evaluating the starting point');
    state.base = await evaluateFull(state.values, salt, 'base');
    state.log.push({ round: state.round, kind: 'start', objective: objective(state.base) });
    say(`start: ${fmt(objective(state.base))}`);
    save(state);
  }
  const picks = pickRound(state), trials = [];
  const specs = [];
  for (const p of picks) {
    for (const dir of [1, -1]) {
      const values = moved(state.values, p, dir, state.step[p.key]);
      if (!values) continue;
      const tag = `${p.key}|${dir}`, pairs = touching(p.affects);
      trials.push({ p, dir, values, tag, keys: pairs.map(([, a, b]) => pairKey(a, b)) });
      specs.push(...duelSpecs(pairs, tuneOf(values), salt, tag));
    }
  }
  const results = await play(specs, true);
  const chosen = [];
  for (const p of picks) {
    const options = trials.filter((t) => t.p === p).map((t) => {
      const got = tally(results, t.tag), delta = objective(got, t.keys).duel - objective(state.base, t.keys).duel;
      return { ...t, got, delta, se: noise(state.base, got, t.keys) };
    });
    const best = options.sort((x, y) => x.delta - y.delta)[0];
    if (best && best.delta < -SCREEN_Z * best.se) chosen.push(best);
    else state.step[p.key] = Math.max(STEP.min, state.step[p.key] * STEP.shrink);
  }
  if (!chosen.length) {
    say(`round ${state.round}: no candidate passed screening (${picks.length} params tried)`);
    state.round++;
    state.salt++;
    state.base = await evaluateFull(state.values, state.salt, 'base');
    return;
  }
  const proposal = { ...state.values };
  for (const c of chosen) proposal[c.p.key] = c.values[c.p.key];
  const fresh = state.salt + 1;
  const both = await play([...fullSpecs(state.values, fresh, 'now'), ...fullSpecs(proposal, fresh, 'next')], true);
  const now = tally(both, 'now'), next = tally(both, 'next');
  const before = objective(now), after = objective(next);
  const changes = chosen.map((c) => ({ key: c.p.key, from: state.values[c.p.key], to: proposal[c.p.key], screen: Number(c.delta.toFixed(4)), se: Number(c.se.toFixed(4)) }));
  if (after.total < before.total) {
    for (const c of chosen) state.step[c.p.key] = Math.min(STEP.max, state.step[c.p.key] * STEP.grow);
    state.values = proposal;
    state.base = next;
    state.log.push({ round: state.round, kind: 'accept', changes, before, after });
    say(`round ${state.round}: accepted ${changes.length} changes, ${fmt(before)} -> ${fmt(after)}`);
    for (const c of changes) say(`  ${c.key} ${c.from} -> ${c.to} (screen ${c.screen} ± ${c.se})`);
  } else {
    for (const c of chosen) state.step[c.p.key] = Math.max(STEP.min, state.step[c.p.key] * STEP.shrink);
    state.base = now;
    state.log.push({ round: state.round, kind: 'reject', changes, before, after });
    say(`round ${state.round}: rejected ${changes.length} changes, ${fmt(before)} vs ${fmt(after)}`);
  }
  state.round++;
  state.salt = fresh;
}

async function audit(state) {
  const big = await play([...PAIRS.flatMap(([lv, a, b]) => pairGames(lv, a, b, 48).map((s) => ({ ...s, tune: tuneOf(state.values), salt: 9000 + state.round, game: { ...s.game, tag: 'audit' } }))), ...ffaSpecs(tuneOf(state.values), 9000 + state.round, 'audit')], true);
  const got = tally(big, 'audit');
  state.audits.push({ round: state.round, objective: objective(got), pairs: Object.fromEntries(Object.entries(got.pairs).map(([k, c]) => [k, [c.w, c.n]])), ffa: Object.fromEntries(Object.entries(got.ffa).map(([k, c]) => [k, [c.w, c.n]])) });
  say(`audit at round ${state.round} (192 duels per pair): ${fmt(objective(got))}`);
}

if (command === 'run') {
  const state = loadState(), budget = HOURS * 3600e3;
  say(`state ${STATE}, round ${state.round}, ${SPEC.length} parameters, ${GAMES} duels per pair per evaluation`);
  if (!state.audits.length) await audit(state);
  save(state);
  const began = Date.now();
  while (Date.now() - began < budget) {
    const t0 = Date.now();
    await round(state);
    state.spent += (Date.now() - t0) / 1000;
    if (state.round % AUDIT_EVERY === 0) await audit(state);
    save(state);
  }
  await audit(state);
  save(state);
} else if (command === 'report') {
  const state = loadState();
  for (const entry of state.log.filter((e) => e.kind === 'accept')) {
    console.log(`round ${entry.round}: ${fmt(entry.before)} -> ${fmt(entry.after)}`);
    for (const c of entry.changes) console.log(`  ${c.key} ${c.from} -> ${c.to}`);
  }
  for (const a of state.audits) console.log(`audit round ${a.round}: ${fmt(a.objective)}`);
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
