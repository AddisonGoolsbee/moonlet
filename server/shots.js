import { R, EVENTS, SHOT_KIND, ABILITY, arcY, FIRE_CEILING, shotRange, spreadOf, slowPace, AIR_DODGE, shotPosition, critterBase, TICK_MS } from '../shared/world.js';
import { overlaps, altitudeOf, settleClash, CLASH_CELLS, clashIndex, clashKey, SHOT_STEP, QUILL_BARRELS } from '../shared/shots.js';
import { shots, state, players, critters } from './state.js';
import { buildNodeGrid, GRID_REACH, r5, unit, tangent, advance, carry, r2, r4, r3, rotate, cross, flip, nodes, randomTangent, dist, dot, cellOf } from './planet.js';
import { inSprings, swimming, untouchable, shielded, moonFoe, hurtPlayer, heal, hurtNode, addZone } from '../server.js';
import { broadcast, send, shotView } from './net.js';
import { onLand, hurtCritter, gridCritters, critterGrid, CRITTER_N } from './critters.js';
import { moonRocks, hurtBoss } from './events.js';

const FIRE_CEILING_S = 0.2;
export const SHELL_CEILING = 5.4;
export const MAX_SHOTS = 3000;
export const SHOT_LEAD = 0.9;
export const FIRE_SLACK_MS = 40;
const RAMP_HOLD_MS = 500;
const RAMP_RESET_MS = 600;
const CRIT_SCALE = 2;
const PRISM_FAN = 0.35;
const PRISM_DAMAGE = 0.6;
const SHELL_BOUNCE_MIN = 4;

let nextShotId = 1;

export let nodeGrid = buildNodeGrid(GRID_REACH), nodeReach = GRID_REACH;

export function addShot(spec) {
  const shot = {
    lift: 0, h0: 0, split: false, blast: 0, slow: 1, fanned: false, bounced: false, gun: false, tag: 0, ring: null, ...spec, id: nextShotId++, p0: spec.p0.map(r5), d: spec.d.map(r5),
    damage0: spec.damage, hp: r2(spec.damage), dist: 0, reach: 0, from: [0, 0, 0], to: [0, 0, 0], seen: null, done: false, sparked: false,
  };
  shot.u0 = unit(shot.p0);
  shot.u1 = tangent(shot.u0, shot.d);
  shots.set(shot.id, shot);
  return shot;
}

export function launch(origin, dir, lead, spec) {
  return addShot({ ...spec, p0: advance(origin, dir, lead / R), d: carry(origin, dir, lead / R) });
}

export const shipPace = () => EVENTS.ship.speed * (state.ship.rayLeft > 0 ? EVENTS.ship.ray.slow : 1);

export function shipRay(pl, now) {
  const cfg = EVENTS.ship.ray;
  if (now < pl.actAt) return;
  pl.actAt = now + cfg.cooldown * 1000;
  state.ship.rayLeft = cfg.warm + cfg.seconds;
  state.ship.rayIn = cfg.warm;
  broadcast({ t: 'ev', k: 'shipray', dur: cfg.warm + cfg.seconds, warm: cfg.warm });
  if (pl.conn) send(pl.conn, { t: 'act', cd: cfg.cooldown });
}

function shipLaser(pl, aim, e, now) {
  const cfg = EVENTS.ship.laser;
  if (now < pl.fireAt - FIRE_SLACK_MS) return;
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / cfg.rate;
  const rg = r2(Math.max(cfg.near, cfg.range * Math.cos(e)));
  const shot = addShot({
    owner: pl.id, p0: pl.p, d: aim, sp: r2(rg / cfg.delay), rg, r: 0.3,
    t0: now, kind: SHOT_KIND.shell, flags: 1, damage: cfg.damage, pierce: 0, splash: cfg.splash,
  });
  broadcast({ t: 'sh', s: [shotView(shot)] });
}

export function fire(pl, aim, e, now, c, spin) {
  const { stats } = pl;
  if (pl.dead || shots.size >= MAX_SHOTS) return;
  if (pl.piloting === 'moon') return moonRocks(pl, aim, now);
  if (pl.piloting) return shipLaser(pl, aim, e, now);
  const flat = Math.cos(e), held = stats.charge > 0 ? c : 0;
  if (inSprings(pl) || swimming(pl) || now < pl.fireAt - FIRE_SLACK_MS + held * ABILITY.charge.time * 1000) return;
  if (pl.air && Math.min(pl.y, arcY(pl.air, now + FIRE_CEILING_S * 1000)) >= FIRE_CEILING) return;
  if (stats.ramp > 0) {
    const idle = now - pl.firedAt;
    if (!spin || idle > RAMP_RESET_MS) pl.heat = 0;
    else if (idle < RAMP_HOLD_MS) pl.heat = Math.min(1, pl.heat + idle / 1000 / ABILITY.ramp.time);
  }
  const rate = stats.fireRate * (stats.ramp > 0 ? 1 + (stats.ramp - 1) * pl.heat : 1);
  pl.fireAt = Math.max(pl.fireAt, now - FIRE_SLACK_MS) + 1000 / rate;
  pl.firedAt = now;
  pl.volleys++;
  const charged = stats.overcharge > 0 && pl.volleys % stats.overcharge === 0;
  const count = stats.ring > 0 ? stats.ring : 1;
  const spec = {
    h0: r2(Math.max(0, pl.y)), split: stats.split > 0 && stats.lob === 0, blast: stats.lob > 0 ? 0 : stats.blast, gun: true,
    owner: pl.id, sp: r2(stats.shotSpeed * (stats.lob > 0 ? ABILITY.lob.speed : flat) * (1 + ABILITY.charge.speed * held)), rg: r2(shotRange(stats) * flat),
    lift: stats.lob > 0 ? 0 : r4(Math.tan(e)),
    r: r3(stats.shotRadius * (1 + ABILITY.charge.size * held)), t0: now, pierce: stats.pierce, splash: stats.lob > 0 ? stats.splash : 0,
    kind: stats.lob > 0 ? SHOT_KIND.shell : stats.boulder > 0 ? SHOT_KIND.boulder : SHOT_KIND.normal,
  };
  const made = [], rings = Array.from({ length: stats.barrels }, () => (stats.ring > 0 ? [] : null));
  const shoot = (origin, dir, tag = 0, ring = null) => {
    const lucky = Math.random() < stats.crit;
    made.push(launch(origin, dir, SHOT_LEAD, {
      ...spec, tag, ring, flags: charged || lucky || held >= 0.5 ? 1 : 0,
      damage: stats.damage * (charged ? ABILITY.overcharge.scale : 1) * (lucky ? CRIT_SCALE : 1) * (1 + ABILITY.charge.damage * held),
    }));
  };
  for (let i = 0; i < count; i++) {
    const dir = i === 0 ? aim : rotate(pl.p, aim, (i * 2 * Math.PI) / count);
    const side = cross(pl.p, dir);
    for (let b = 0; b < stats.barrels; b++) {
      const origin = advance(pl.p, side, ((b - (stats.barrels - 1) / 2) * ABILITY.barrels.gap) / R);
      shoot(origin, rotate(origin, tangent(origin, dir), spreadOf(pl.id, pl.volleys, made.length) * stats.spread), stats.ring > 0 ? pl.volleys * QUILL_BARRELS + b + 1 : 0, rings[b]);
    }
  }
  if (stats.rear > 0) shoot(pl.p, flip(aim));
  broadcast({ t: 'sh', s: made.map(shotView), n: pl.fireN, v: pl.volleys });
}

export function endShot(shot, travelled, hit, by) {
  shot.done = true;
  shots.delete(shot.id);
  broadcast({ t: 'sx', id: shot.id, dist: r2(travelled), hit, by: by?.id, left: by && r2(by.hp) });
}

const refOf = (target) => (players.get(target.id) === target ? ['p', target.id] : critters.get(target.id) === target ? ['c', target.id] : nodes[target.id] === target ? ['n', target.id] : null);

// Splitter children skip whatever the parent already hit. A boulder, a shell and a fireball throw small pieces instead of copies of themselves; a fireball's pieces still pass through everything.
function burst(shot, seen, origin, heading, turns, at, sp) {
  const { damage, range, shard } = ABILITY.split, whole = shot.kind === SHOT_KIND.normal, ember = shot.kind === SHOT_KIND.ember;
  const made = turns.map((turn) => {
    const child = addShot({
      owner: shot.owner, p0: origin, d: rotate(origin, heading, turn), sp, slow: shot.slow, rg: range, r: whole ? shot.r : shard, t0: at,
      kind: ember ? SHOT_KIND.ember : SHOT_KIND.normal, flags: 0, damage: shot.damage * damage, pierce: whole || ember ? shot.pierce : 0, splash: 0, blast: shot.blast,
    });
    child.seen = [...seen];
    return child;
  });
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id, skip: seen.map(refOf).filter(Boolean) });
}

export function shove(target, push, n) {
  const dir = tangent(target.p, push);
  if (!dir || (target.def && target.def.speed === 0)) return;
  if (target.conn) {
    target.stride += n;
    return send(target.conn, { t: 'push', d: dir.map(r4), n });
  }
  const to = advance(target.p, dir, n / R);
  if (!onLand(to)) return;
  target.p = to;
  if (target.def) state.crittersMoved = true;
  if (target.was) target.was = to;
}

export function ignite(owner, target, total) {
  if (target.hp <= 0 || total <= 0) return;
  const { ticks, seconds } = ABILITY.burn, alight = target.burn ? target.burn.each * target.burn.left : 0;
  target.burn = { by: owner.id, each: (alight + total) / ticks, left: ticks, in: target.burn ? target.burn.in : seconds / ticks };
  if (target.def) broadcast({ t: 'afflict', id: target.id, burn: 1 });
}

function afflict(owner, target, dealt, push, now) {
  const { burn, slow, knock } = owner.stats;
  if (target.hp <= 0 || dealt <= 0) return;
  if (burn > 0) {
    const each = (dealt * burn) / ABILITY.burn.ticks;
    if (!target.burn || target.burn.each * target.burn.left < each * ABILITY.burn.ticks) {
      target.burn = { by: owner.id, each, left: ABILITY.burn.ticks, in: ABILITY.burn.seconds / ABILITY.burn.ticks };
    }
  }
  if (slow > 0) {
    target.slows.frost = Math.max(target.slows.frost, now + slow * 1000);
    if (target.conn) send(target.conn, { t: 'slow', k: 'frost', ms: target.slows.frost - now });
  }
  if (knock > 0) shove(target, push, knock);
  if (target.def && (burn > 0 || slow > 0)) broadcast({ t: 'afflict', id: target.id, burn: burn > 0 ? 1 : undefined, frost: slow > 0 ? slow : undefined });
}

export function smoulder(target, dt, hurt) {
  const fire = target.burn;
  fire.in -= dt;
  if (fire.in > 0) return;
  fire.in += ABILITY.burn.seconds / ABILITY.burn.ticks;
  if (--fire.left <= 0) target.burn = null;
  const owner = players.get(fire.by);
  if (owner) hurt(owner, fire.each);
}

export const slowed = (target, now) => slowPace(target.slows, now);

function bounceShell(shot, pl, owner) {
  const back = tangent(pl.p, owner.p) ?? randomTangent(pl.p), split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: pl.p, sp: shot.sp / shot.slow, rg: r2(Math.min(shot.rg, Math.max(SHELL_BOUNCE_MIN, dist(pl.p, owner.p)))), r: shot.r, t0: timeAt(shot, shot.rg), flags: shot.flags, pierce: 0,
    splash: shot.splash, kind: SHOT_KIND.shell, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1), fanned: shot.fanned || split, gun: shot.gun,
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => launch(pl.p, turn === 0 ? back : rotate(pl.p, back, turn), SHOT_LEAD, spec));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function deflect(shot, pl, pos, travelled) {
  endShot(shot, travelled, 1);
  const origin = unit(pos), back = tangent(origin, flip(carry(shot.p0, shot.d, travelled / R)));
  const split = pl.stats.prism > 0 && !shot.fanned;
  const spec = {
    owner: pl.id, p0: origin, sp: shot.sp, slow: shot.slow, rg: shot.rg, r: shot.r, t0: timeAt(shot, travelled), flags: shot.flags, pierce: 0, splash: 0, blast: shot.blast, fanned: shot.fanned || split, bounced: true,
    kind: shot.kind === SHOT_KIND.boulder ? SHOT_KIND.boulder : SHOT_KIND.normal, damage: shot.damage0 * (split ? PRISM_DAMAGE : 1),
  };
  const made = (split ? [-PRISM_FAN, 0, PRISM_FAN] : [0]).map((turn) => addShot({ ...spec, d: turn === 0 ? back : rotate(origin, back, turn) }));
  broadcast({ t: 'sh', s: made.map(shotView), from: shot.id });
}

function strike(shot, target, pos, travelled, owner, now) {
  const chains = !shot.sparked && (shot.kind === SHOT_KIND.normal || shot.kind === SHOT_KIND.boulder) && owner.stats?.chain > 0;
  const impact = shot.split || shot.blast > 0 || chains ? unit(pos) : null;
  if (shot.split) {
    shot.split = false;
    const toward = chains ? sparkTarget(impact, owner, [target, ...(shot.seen ?? [])], now) : null, { count, angle } = ABILITY.split;
    const heading = (toward && tangent(impact, toward.p)) || tangent(impact, carry(shot.p0, shot.d, travelled / R));
    burst(shot, [target], impact, heading, Array.from({ length: count }, (_, i) => (count > 1 ? angle * ((2 * i) / (count - 1) - 1) : 0)), timeAt(shot, travelled), shot.sp);
  }
  if (shot.blast > 0) {
    broadcast({ t: 'popcorn', p: impact.map(r4), r: shot.blast });
    blast(impact, shot.blast, shot.damage * ABILITY.blast.damage, owner, now, 0, target);
  }
  if (chains) {
    shot.sparked = true;
    spark(shot.damage, [target, ...(shot.seen ?? [])], impact, owner, now);
  }
  if (shot.pierce === 0) {
    endShot(shot, travelled, 1);
    return true;
  }
  shot.pierce--;
  (shot.seen ??= []).push(target);
  broadcast({ t: 'sp', id: shot.id, dist: r2(travelled) });
  return false;
}

function sparkTarget(from, owner, skip, now) {
  let best = null, bestGap = ABILITY.chain.range;
  const consider = (target, radius) => {
    const gap = dist(from, target.p) - radius;
    if (gap < bestGap && !skip.includes(target)) {
      best = target;
      bestGap = gap;
    }
  };
  for (const critter of critters.values()) if (critter.owner !== owner.id) consider(critter, critter.def.radius);
  for (const pl of players.values()) if (pl !== owner && !pl.dead && pl.y <= AIR_DODGE && !pl.dashing && !untouchable(pl, now) && !shielded(pl, now)) consider(pl, pl.radius);
  if (moonFoe(owner.id)) consider(state.boss, EVENTS.moon.radius);
  if (best) return best;
  for (const node of nodes) if (node.hp > 0 && !node.def.blast) consider(node, node.def.radius);
  return best;
}

// A spark jumps to an enemy in reach before it settles for a tree or a rock.
function spark(power, struck, pos, owner, now) {
  const seen = [...struck], points = [pos], damage = power * ABILITY.chain.damage;
  for (let n = 0, from = pos; n < owner.stats.chain; n++) {
    const target = sparkTarget(from, owner, seen, now);
    if (!target) break;
    seen.push(target);
    points.push(target.p);
    if (nodes[target.id] === target) {
      hurtNode(target, damage, owner, now);
    } else {
      const dealt = target === state.boss ? hurtBoss(damage, owner, now) : target.def ? hurtCritter(target, damage, owner) : hurtPlayer(target, damage, owner, now);
      leech(owner, dealt);
      if (target !== state.boss) afflict(owner, target, dealt, tangent(from, target.p) ?? target.p, now);
    }
    from = target.p;
  }
  if (points.length > 1) broadcast({ t: 'zap', p: points.map((p) => p.map(r4)), by: owner.id });
}

const leapShare = (critter, now) => (critter.smash?.up ? (now - critter.smash.at) / (critter.smash.until - critter.smash.at) : 0);
// One volley of a ring hurts a target once per barrel, however many of its quills reach it.
const unseen = (shot, target) => (shot.seen === null || !shot.seen.includes(target)) && (shot.ring === null || !shot.ring.includes(target));

function leech(owner, dealt) {
  if (owner.stats.lifesteal > 0) heal(owner, dealt * owner.stats.lifesteal);
}

function firstTouch(shot, from, to, center, reach, bottom, top) {
  const a = dot(shot.u0, center), b = dot(shot.u1, center), k = 1 - (reach / R) ** 2 / 2;
  if (k > 0 && a * a + b * b < k * k * 0.9999) return -1;
  const c = Math.hypot(a, b);
  if (c <= k) return -1;
  const mid = Math.atan2(b, a) * R, half = Math.acos(k / c) * R, fits = (d) => overlaps(altitudeOf(shot, d), shot.r, bottom, top);
  for (const lap of [0, 2 * Math.PI * R]) {
    const enter = Math.max(from, mid - half + lap), leave = Math.min(to, mid + half + lap);
    if (enter > leave) continue;
    if (fits(enter)) return enter;
    if (!fits(leave)) continue;
    let lo = enter, hi = leave;
    while (hi - lo > 1e-3) {
      const d = (lo + hi) / 2;
      if (fits(d)) hi = d;
      else lo = d;
    }
    return hi;
  }
  return -1;
}

function firstHit(shot, owner, from, to, now) {
  let hit = null;
  const consider = (d, target, kind) => {
    if (d >= 0 && (!hit || d < hit.d)) hit = { d, target, kind };
  };
  const mid = shotPosition(shot.p0, shot.d, (from + to) / 2, [0, 0, 0]), pad = shot.r + (to - from) / 2;
  if (shot.owner > 0 || shot.kind === SHOT_KIND.critter || shot.kind === SHOT_KIND.ray) {
    if (pad > nodeReach) {
      nodeReach = pad + 0.1;
      nodeGrid = buildNodeGrid(nodeReach);
    }
    for (const node of nodeGrid[cellOf(mid)]) {
      if (node.hp > 0 && unseen(shot, node)) consider(firstTouch(shot, from, to, node.p, shot.r + node.def.radius, 0, node.top), node, 'node');
    }
  }
  if (shot.owner > 0) {
    if (pad > state.critterReach) {
      state.critterReach = pad + 0.1;
      state.crittersMoved = true;
    }
    if (state.crittersMoved) gridCritters();
    for (const critter of critterGrid[cellOf(mid, CRITTER_N)]) {
      if (critters.get(critter.id) !== critter || critter.owner === shot.owner || !unseen(shot, critter)) continue;
      const base = critterBase(critter.def, leapShare(critter, now));
      consider(firstTouch(shot, from, to, critter.p, shot.r + critter.def.radius, base, base + critter.def.height), critter, 'critter');
    }
    if (moonFoe(shot.owner) && unseen(shot, state.boss)) {
      consider(firstTouch(shot, from, to, state.boss.p, shot.r + EVENTS.moon.radius, 0, 2 * EVENTS.moon.radius + 3), state.boss, 'boss');
    }
  }
  for (const pl of players.values()) {
    const rock = shot.kind === SHOT_KIND.boulder;
    if (pl === owner || pl.dead || untouchable(pl, now) || (!rock && (pl.dashing || pl.y > AIR_DODGE)) || !unseen(shot, pl)) continue;
    consider(firstTouch(shot, from, to, pl.p, shot.r + pl.radius, pl.y, pl.y + pl.tall), pl, 'player');
  }
  return hit;
}

function impact(shot, owner, { d, target, kind }, now) {
  const pos = shotPosition(shot.p0, shot.d, d, [0, 0, 0]);
  if (kind === 'node') {
    if (shot.owner > 0) hurtNode(target, shot.damage, owner, now);
  } else if (kind === 'boss') leech(owner, hurtBoss(shot.damage, owner, now));
  else if (kind === 'player' && shielded(target, now) && !shot.bounced) {
    deflect(shot, target, pos, d);
    return true;
  } else {
    const dealt = kind === 'critter' ? hurtCritter(target, shot.damage, owner) : hurtPlayer(target, shot.damage, owner, now, shot.flags);
    if (shot.kind === SHOT_KIND.ember) ignite(owner, target, dealt * ABILITY.drone.burn);
    else if (shot.owner > 0 && shot.kind !== SHOT_KIND.moon) {
      leech(owner, dealt);
      afflict(owner, target, dealt, carry(shot.p0, shot.d, d / R), now);
    }
  }
  if (kind !== 'node' && shot.ring !== null) shot.ring.push(target);
  return strike(shot, target, pos, d, owner, now);
}

function collide(shot, owner, from, to, now) {
  for (let hit = firstHit(shot, owner, from, to, now); hit; hit = firstHit(shot, owner, hit.d, to, now)) {
    if (impact(shot, owner, hit, now)) return;
  }
}

export function blast(pos, reach, damage, owner, now, powered, spared, top = SHELL_CEILING, push) {
  const struck = [];
  for (const node of nodes) {
    if (node === spared || node.hp <= 0 || dist(pos, node.p) >= reach + node.def.radius) continue;
    hurtNode(node, damage, owner, now);
    struck.push(node);
  }
  for (const critter of critters.values()) {
    if (critter === spared || critter.owner === owner.id || dist(pos, critter.p) >= reach + critter.def.radius) continue;
    const dealt = hurtCritter(critter, damage, owner);
    leech(owner, dealt);
    if (push) afflict(owner, critter, dealt, push, now);
    struck.push(critter);
  }
  const boss = state.boss;
  if (boss !== spared && moonFoe(owner.id) && dist(pos, boss.p) < reach + EVENTS.moon.radius) {
    leech(owner, hurtBoss(damage, owner, now));
    struck.push(boss);
  }
  for (const pl of players.values()) {
    if (pl === owner || pl === spared || pl.dead || pl.y >= top || dist(pos, pl.p) >= reach + pl.radius) continue;
    const dealt = hurtPlayer(pl, damage, owner, now, powered);
    leech(owner, dealt);
    if (push) afflict(owner, pl, dealt, push, now);
    struck.push(pl);
  }
  return struck;
}

export const reachOf = (shot, now) => Math.min(shot.rg, (shot.sp * (now - shot.t0)) / 1000);
const timeAt = (shot, travelled) => Math.round(shot.t0 + (travelled / shot.sp) * 1000);
const scratch = [0, 0, 0];

function clash(a, b) {
  const ux = a.from[0] - b.from[0], uy = a.from[1] - b.from[1], uz = a.from[2] - b.from[2];
  const vx = a.to[0] - a.from[0] - b.to[0] + b.from[0], vy = a.to[1] - a.from[1] - b.to[1] + b.from[1], vz = a.to[2] - a.from[2] - b.to[2] + b.from[2];
  const vv = vx * vx + vy * vy + vz * vz;
  const t = vv > 0 ? Math.min(1, Math.max(0, -(ux * vx + uy * vy + uz * vz) / vv)) : 0;
  const cx = ux + vx * t, cy = uy + vy * t, cz = uz + vz * t, reach = (a.r + b.r) / R;
  if (cx * cx + cy * cy + cz * cz > reach * reach) return;
  const da = a.dist + (a.reach - a.dist) * t, db = b.dist + (b.reach - b.dist) * t;
  if (Math.abs(altitudeOf(a, da) - altitudeOf(b, db)) > a.r + b.r) return;
  const settled = settleClash(a, b, da, db);
  if (!settled) return;
  const [lost, dl, won, dw, spent] = settled;
  endShot(lost, dl, 2, won);
  if (spent) endShot(won, dw, 2);
}

const clashCells = new Array(CLASH_CELLS ** 3).fill(null);

function cancelShots(now) {
  const filled = [];
  for (const shot of shots.values()) {
    if (shot.splash > 0) continue;
    shot.reach = reachOf(shot, now);
    shotPosition(shot.p0, shot.d, shot.dist, shot.from);
    shotPosition(shot.p0, shot.d, shot.reach, shot.to);
    shot.cx = clashIndex((shot.from[0] + shot.to[0]) / 2);
    shot.cy = clashIndex((shot.from[1] + shot.to[1]) / 2);
    shot.cz = clashIndex((shot.from[2] + shot.to[2]) / 2);
    const key = clashKey(shot.cx, shot.cy, shot.cz);
    if (!clashCells[key]) {
      clashCells[key] = [];
      filled.push(key);
    }
    clashCells[key].push(shot);
  }
  for (const key of filled) {
    for (const shot of clashCells[key]) {
      for (let x = Math.max(0, shot.cx - 1); x <= Math.min(CLASH_CELLS - 1, shot.cx + 1); x++) {
        for (let y = Math.max(0, shot.cy - 1); y <= Math.min(CLASH_CELLS - 1, shot.cy + 1); y++) {
          for (let z = Math.max(0, shot.cz - 1); z <= Math.min(CLASH_CELLS - 1, shot.cz + 1); z++) {
            const near = clashCells[clashKey(x, y, z)];
            if (!near) continue;
            for (const other of near) {
              if (shot.done) break;
              if (other.id > shot.id && other.owner !== shot.owner && !other.done) clash(shot, other);
            }
          }
        }
      }
    }
  }
  for (const key of filled) clashCells[key] = null;
}

function retime(shot, now, slow) {
  const reach = reachOf(shot, now);
  shot.sp = (shot.sp / shot.slow) * slow;
  shot.slow = slow;
  shot.t0 = now - (reach / shot.sp) * 1000;
  broadcast({ t: 'sw', id: shot.id, at: now, sp: r3(shot.sp) });
}

const bubbleAt = (p, self) => state.bubbles.find((pl) => pl.id !== self && dist(pl.p, p) <= pl.stats.stasis);

function stasisTick(now) {
  const was = state.bubbles.length;
  state.bubbles = [];
  for (const pl of players.values()) if (!pl.dead && now < pl.stasisUntil) state.bubbles.push(pl);
  if (!was && !state.bubbles.length) return;
  const slow = ABILITY.stasis.slow;
  for (const shot of shots.values()) {
    const inside = state.bubbles.length > 0 && bubbleAt(shotPosition(shot.p0, shot.d, reachOf(shot, now), scratch), shot.owner);
    if ((inside ? slow : 1) !== shot.slow) retime(shot, now, inside ? slow : 1);
  }
  for (const pl of players.values()) {
    const bubble = !pl.dead && bubbleAt(pl.p, pl.id), by = bubble ? bubble.id : 0;
    if (by === pl.chilled) continue;
    pl.chilled = by;
    pl.slows.stasis = bubble ? bubble.stasisUntil : 0;
    if (pl.conn) send(pl.conn, { t: 'slow', k: 'stasis', ms: bubble ? bubble.stasisUntil - now : 0 });
  }
  for (const critter of critters.values()) {
    if (bubbleAt(critter.p, critter.owner)) critter.slows.stasis = now + TICK_MS * 2;
  }
}

export function sweepShots(now) {
  state.crittersMoved = true;
  stasisTick(now);
  cancelShots(now);
  for (const shot of shots.values()) {
    const owner = shot.owner > 0 ? players.get(shot.owner) : shot.source;
    const reach = reachOf(shot, now);
    if (!owner) {
      endShot(shot, reach, 0);
      continue;
    }
    if (shot.splash > 0) {
      if (reach < shot.rg) continue;
      endShot(shot, shot.rg, 1);
      const landing = unit(shotPosition(shot.p0, shot.d, shot.rg, scratch));
      const guard = owner.stats && [...players.values()].find((pl) => pl !== owner && pl.stats.reflect > 0 && shielded(pl, now) && dist(pl.p, landing) <= shot.splash + pl.radius);
      if (guard) {
        bounceShell(shot, guard, owner);
        continue;
      }
      const struck = blast(landing, shot.splash, shot.damage, owner, now, shot.flags, null, SHELL_CEILING, shot.gun && carry(shot.p0, shot.d, shot.rg / R));
      if (struck.length && shot.gun && owner.stats.chain > 0) spark(shot.damage, struck, landing, owner, now);
      if (shot.gun && owner.stats.split > 0) {
        const { count } = ABILITY.split, heading = tangent(landing, carry(shot.p0, shot.d, shot.rg / R));
        burst(shot, struck, landing, heading, Array.from({ length: count }, (_, i) => (i * 2 * Math.PI) / count), now, owner.stats.shotSpeed * shot.slow);
      }
      if (shot.gun && owner.stats.goo > 0) addZone(landing, ABILITY.goo.radius, now, ABILITY.goo.seconds, { kind: 'goo', owner: owner.id });
      continue;
    }
    let travelled = shot.dist;
    while (travelled < reach && !shot.done) {
      const next = Math.min(reach, travelled + SHOT_STEP);
      collide(shot, owner, travelled, next, now);
      travelled = next;
    }
    shot.dist = reach;
    if (!shot.done && reach >= shot.rg) shots.delete(shot.id);
  }
}
